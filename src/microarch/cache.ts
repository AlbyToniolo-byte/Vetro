// Cache a insiemi con classificazione dei miss nelle 3C: obbligatori, di capacità, di conflitto.
// Conta e ricorda, senza sapere di tempo: quanto costa ogni miss lo decide il modello in tempi.ts.

import type { ConfigCache, LineaCache, StatoCache, TipoMiss } from '../contratti/tempi.ts';

// Seme fisso: la politica casuale resta deterministica, così due esecuzioni danno gli stessi numeri
const SEME_INIZIALE = 0x2545f491;

function potenzaDiDue(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function valida(c: ConfigCache): void {
  if (!potenzaDiDue(c.dimensione) || !potenzaDiDue(c.linea) || !potenzaDiDue(c.vie))
    throw new Error('Cache: dimensione, linea e vie devono essere potenze di due');
  // Linee sotto 4 byte non reggono un'istruzione allineata; il limite evita linee di un solo byte
  if (c.linea < 4) throw new Error('Cache: la linea deve avere almeno 4 byte');
  if (c.dimensione < c.linea * c.vie) throw new Error('Cache: la dimensione deve contenere almeno una linea per via');
}

export class Cache {
  readonly linea: number;
  readonly stato: StatoCache;
  private readonly c: ConfigCache;
  private readonly nInsiemi: number;
  private readonly nLinee: number;
  // Linee già viste: senza questo insieme non si distingue un miss obbligatorio. Cresce solo con le linee distinte.
  private readonly visti = new Set<number>();
  // Cache ombra: LRU completamente associativa con la stessa capacità. Un miss che l'ombra evita è di conflitto.
  // Map conserva l'ordine di inserimento: il primo elemento è il meno recente, quindi l'espulsione costa O(1).
  private readonly ombra = new Map<number, boolean>();
  private seme = SEME_INIZIALE;
  private t = 0; // orologio degli accessi: serve a LRU (ultimo uso) e FIFO (ingresso)

  constructor(c: ConfigCache) {
    valida(c);
    this.c = c;
    this.linea = c.linea;
    this.nInsiemi = c.dimensione / (c.linea * c.vie);
    this.nLinee = c.dimensione / c.linea;
    const insiemi: LineaCache[][] = [];
    for (let i = 0; i < this.nInsiemi; i++) {
      const insieme: LineaCache[] = [];
      for (let v = 0; v < c.vie; v++)
        insieme.push({ valida: false, sporca: false, tag: 0, indirizzo: 0, ultimoUso: 0, ingresso: 0 });
      insiemi.push(insieme);
    }
    this.stato = {
      insiemi, ultimo: null, accessi: 0, hit: 0,
      miss: { obbligato: 0, capacita: 0, conflitto: 0 }, scrittureRam: 0, lettureRam: 0,
    };
  }

  /** Un accesso a una linea. letture/scritture = linee lette da / scritte in RAM per questo accesso. */
  accedi(indirizzoFisico: number, scrive: boolean): { miss: boolean; letture: number; scritture: number } {
    // Cache spenta = memoria ideale: nessun miss e nessun conteggio
    if (!this.c.attiva) return { miss: false, letture: 0, scritture: 0 };
    const st = this.stato;
    const retro = this.c.scrittura === 'back';
    const ln = Math.floor(indirizzoFisico / this.linea); // numero di linea nella memoria
    const iIns = ln % this.nInsiemi;
    const tag = Math.floor(ln / this.nInsiemi);
    const insieme = st.insiemi[iIns];
    this.t++;
    st.accessi++;

    let via = -1;
    for (let i = 0; i < insieme.length; i++) {
      if (insieme[i].valida && insieme[i].tag === tag) { via = i; break; }
    }

    if (via >= 0) {
      st.hit++;
      const l = insieme[via];
      l.ultimoUso = this.t;
      let scritture = 0;
      if (scrive) {
        // Write-back: la RAM si aggiorna solo quando la linea sporca viene espulsa
        if (retro) l.sporca = true;
        // Write-through: ogni scrittura va in RAM
        else { scritture = 1; st.scrittureRam++; }
      }
      this.tocca(ln);
      st.ultimo = { ind: indirizzoFisico, insieme: iIns, via, esito: 'hit', espulso: null };
      return { miss: false, letture: 0, scritture };
    }

    // Miss: si classifica PRIMA di aggiornare visti e ombra, altrimenti ogni miss sembrerebbe già visto
    const esito: TipoMiss = !this.visti.has(ln) ? 'obbligato' : this.ombra.has(ln) ? 'conflitto' : 'capacita';
    st.miss[esito]++;

    if (scrive && !retro) {
      // Write-through senza allocazione: la scrittura va in RAM (il buffer la assorbe) ma non porta
      // la linea in cache, quindi non la segna come vista né entra nell'ombra.
      st.scrittureRam++;
      st.ultimo = { ind: indirizzoFisico, insieme: iIns, via: -1, esito, espulso: null };
      return { miss: true, letture: 0, scritture: 1 };
    }

    this.visti.add(ln);
    this.tocca(ln);
    // Prima una via libera; se non c'è, la politica sceglie la vittima
    let v = insieme.findIndex(l => !l.valida);
    if (v < 0) v = this.vittima(insieme);
    const l = insieme[v];
    let espulso: number | null = null;
    let scritture = 0;
    if (l.valida) {
      espulso = l.indirizzo;
      // Write-back: la linea sporca torna in RAM ora, e questo ferma la pipeline
      if (l.sporca) { scritture = 1; st.scrittureRam++; }
    }
    // Write-allocate: il miss in scrittura porta la linea in cache, poi la sporca
    l.valida = true;
    l.sporca = scrive && retro;
    l.tag = tag;
    l.indirizzo = ln * this.linea;
    l.ultimoUso = this.t;
    l.ingresso = this.t;
    st.lettureRam++;
    st.ultimo = { ind: indirizzoFisico, insieme: iIns, via: v, esito, espulso };
    return { miss: true, letture: 1, scritture };
  }

  private vittima(insieme: LineaCache[]): number {
    if (this.c.politica === 'casuale') {
      this.seme = (Math.imul(this.seme, 1103515245) + 12345) >>> 0;
      // I bit alti del generatore sono quelli più casuali: i bassi alternano con periodo breve
      return (this.seme >>> 16) % insieme.length;
    }
    // LRU sceglie la via usata meno di recente; FIFO la caricata per prima (non conta quanto è usata)
    const chiave = (l: LineaCache) => (this.c.politica === 'fifo' ? l.ingresso : l.ultimoUso);
    let v = 0;
    for (let i = 1; i < insieme.length; i++) if (chiave(insieme[i]) < chiave(insieme[v])) v = i;
    return v;
  }

  // Aggiorna la cache ombra: la linea diventa la più recente, e se l'ombra è piena esce la meno recente
  private tocca(ln: number): void {
    if (this.ombra.has(ln)) this.ombra.delete(ln);
    else if (this.ombra.size >= this.nLinee) this.ombra.delete(this.ombra.keys().next().value as number);
    this.ombra.set(ln, true);
  }
}
