// Guida la macchina e ne ricava la Vista. Non conosce né il DOM né il worker, quindi si prova da Node.
import type { InfoFunzione, Opzioni } from '../contratti/ir.ts';
import { NESSUNA, TUTTE } from '../contratti/ir.ts';
import type { Structs, Tipo } from '../contratti/lingua.ts';
import { dimTipo, testoTipo } from '../contratti/lingua.ts';
import type { ConfigTempi, ModelloTempi } from '../contratti/tempi.ts';
import { CONFIG_TEMPI } from '../contratti/tempi.ts';
import type { Evento } from '../contratti/macchina.ts';
import { NOMI_REG, RAM_BASE } from '../contratti/macchina.ts';
import type { Compilato } from '../compilatore/compila.ts';
import { compila } from '../compilatore/compila.ts';
import { Macchina } from '../cpu/macchina.ts';
import { creaTempi } from '../microarch/tempi.ts';
import { ambienteNudo } from './ambiente.ts';
import type { RigaConfronto, Unita, Variabile, Vista } from './protocollo.ts';

export const CAUSE: Record<number, string> = {
  0: 'salto a un indirizzo non multiplo di 4', 1: 'esecuzione fuori dalla memoria', 2: 'istruzione illegale', 3: 'breakpoint',
  4: 'lettura di una parola a un indirizzo non multiplo di 4', 5: 'lettura fuori dalla memoria', 6: 'scrittura di una parola a un indirizzo non multiplo di 4',
  7: 'scrittura fuori dalla memoria', 8: 'chiamata di sistema dal modo utente', 11: 'chiamata di sistema dal modo macchina',
  12: 'page fault in esecuzione', 13: 'page fault in lettura', 15: 'page fault in scrittura', [0x80000007 | 0]: 'interruzione del timer',
};
const PASSI_MAX = 2_000_000; // un singolo «avanti» non può bloccare il worker

export class Motore {
  m = new Macchina();
  unita: Record<string, Compilato>;
  protected tempi: ModelloTempi | null = null;
  protected config: ConfigTempi;
  protected ultimo: Evento | null = null;
  protected pila: { ritorno: number; da: number }[] = [];
  protected fermate = new Set<number>();
  protected ingressi: { a: number; testo: string }[] = []; // per poter rifare la storia identica
  protected daCapo = true;
  protected scritto = '';                                 // uscita già consegnata: serve se si torna indietro senza rifare tutto
  memoria = RAM_BASE;

  constructor(unita: Record<string, Compilato>, config: ConfigTempi = CONFIG_TEMPI, disco?: Uint8Array) {
    this.unita = unita; this.config = config; this.avvia(disco);
  }
  /** Porta la macchina all'istante zero. Le sottoclassi cambiano solo questo. */
  protected avvia(_disco?: Uint8Array): void {
    this.m = new Macchina();
    this.m.ambiente = ambienteNudo;
    this.m.carica(this.unita.programma!.programma);
    this.tempi = creaTempi(this.config);
    this.ultimo = null; this.pila = []; this.daCapo = true; this.scritto = '';
  }
  /** Solo per il sistema operativo: un programma nudo misura sempre. */
  misura(_attiva: boolean): void {}
  azzera(): void { this.ingressi = []; this.avvia(); }
  imposta(config: ConfigTempi): void { this.config = config; this.rifai(this.m.istruzioni); }
  ingresso(testo: string): void { this.ingressi.push({ a: this.m.istruzioni, testo }); this.m.metti(testo); }
  get viva(): boolean { return this.m.esito !== 'spenta' && this.m.esito !== 'guasto'; }

  protected osserva(e: Evento): void { this.tempi?.osserva(e); }
  /** Una istruzione, osservata dal modello dei tempi e dalla pila delle chiamate. */
  passo(): Evento {
    const e = this.ultimo = this.m.passo(), i = e.istr;
    this.osserva(e);
    if (!e.trap) {
      if ((i.m === 'jal' || i.m === 'jalr') && i.rd === 1) this.pila.push({ ritorno: e.pc + 4, da: e.pc });
      else if (i.m === 'jalr' && i.rd === 0 && i.rs1 === 1) this.pila.pop();
    }
    return e;
  }
  riga(pc = this.m.pc): number | null {
    const c = this.unita[this.nomeUnita()], n = c?.programma.righe.get(pc);
    return n === undefined ? null : c!.origini[n - 1]?.pos?.riga ?? null;
  }
  protected nomeUnita(): string { return 'programma'; }

  avanti(unita: Unita): void {
    if (!this.viva) return;
    const riga = this.riga(), prof = this.pila.length;
    this.passo();
    if (unita === 'istruzione') return;
    // Una riga può contenere più istruzioni e un ciclo può tornarci sopra: ci si ferma quando la riga cambia, oppure quando si torna al suo inizio.
    for (let n = 0; n < PASSI_MAX && this.viva; n++) {
      const r = this.riga();
      if ((unita === 'riga' || this.pila.length <= prof) && r !== null && (r !== riga || this.pila.length !== prof)) return;
      this.passo();
      if (this.fermate.has(this.m.pc)) return;
    }
  }
  /** Tornare indietro è rifare tutto fino a un'istruzione prima: la macchina è deterministica. */
  indietro(unita: Unita): void {
    const n = this.m.istruzioni;
    if (n === 0) return;
    if (unita === 'istruzione') { this.rifai(n - 1); return; }
    // Si cercano gli istanti in cui comincia una riga, e si sceglie l'ultimo prima di adesso.
    const limite = unita === 'scavalca' ? this.pila.length : Infinity;
    let riga: number | null = null, prof = -1;
    this.ripeti(this.inizioRicerca(n));
    let scelto = this.m.istruzioni;
    while (this.m.istruzioni < n && this.viva) {
      const r = this.riga();
      if (r !== null && this.pila.length <= limite && (r !== riga || this.pila.length !== prof)) { scelto = this.m.istruzioni; riga = r; prof = this.pila.length; }
      this.passoConIngressi();
    }
    this.rifai(scelto);
  }
  protected inizioRicerca(_n: number): number { return 0; }
  protected prossimoIngresso = 0;
  /** Riscrive i tasti già premuti a questo punto della storia; restituisce quando arriveranno i prossimi. */
  protected ridaiIngressi(): number {
    while (this.prossimoIngresso < this.ingressi.length && this.ingressi[this.prossimoIngresso]!.a <= this.m.istruzioni) this.m.metti(this.ingressi[this.prossimoIngresso++]!.testo);
    return this.ingressi[this.prossimoIngresso]?.a ?? Infinity;
  }
  protected passoConIngressi(): void { this.ridaiIngressi(); this.passo(); }
  private ripeti(n: number): void {
    this.riparti(n);
    this.percorri(n);
  }
  /** Riporta la macchina a un istante noto non successivo a n: qui l'inizio, perché un programma nudo è breve. */
  protected riparti(_n: number): void { this.avvia(); this.prossimoIngresso = 0; }
  protected percorri(n: number): void { while (this.m.istruzioni < n && this.viva) this.passoConIngressi(); }
  protected rifai(n: number): void {
    this.ripeti(n);
    // Tornando indietro, ciò che è stato scritto dopo quell'istante non è ancora successo.
    this.ingressi = this.ingressi.filter(x => x.a <= n);
    while (this.prossimoIngresso < this.ingressi.length) this.m.metti(this.ingressi[this.prossimoIngresso++]!.testo);
  }
  mettiFermate(righe: number[]): void {
    this.fermate = new Set();
    const c = this.unita.programma; if (!c) return;
    for (const r of righe) { const i = indirizzoDiRiga(c, r); if (i !== null) this.fermate.add(i); }
  }
  /** Esegue per un budget di tempo o di istruzioni. Falso se si è fermata. */
  esegui(ms: number, max = Infinity): boolean {
    const fine = performance.now() + ms;
    for (let n = 0; n < max && this.viva; n++) {
      this.passo();
      if (this.fermate.size && this.fermate.has(this.m.pc)) return false;
      if ((n & 1023) === 1023 && performance.now() > fine) break;
    }
    return this.viva;
  }

  protected leggi(ind: number, dim: 1 | 4): number | null { return this.m.leggiFisico(ind >>> 0, dim); }
  protected funzioneA(pc: number, c = this.unita[this.nomeUnita()]): InfoFunzione | null { return c?.funzioni.find(f => pc >= f.inizio && pc < f.fine) ?? null; }

  private variabili(): Variabile[] {
    const c = this.unita[this.nomeUnita()], f = this.funzioneA(this.m.pc);
    if (!c || !f) return [];
    const s = c.albero.structs, sp = this.m.regs[2]!;
    return f.variabili.map(v => {
      if (v.luogo.k === 'reg') return { nome: v.nome, tipo: testoTipo(v.tipo), luogo: NOMI_REG[v.luogo.n]!, indirizzo: null, valore: scalare(this.m.regs[v.luogo.n]!, v.tipo) };
      const ind = (sp + v.luogo.offset) >>> 0;
      return { nome: v.nome, tipo: testoTipo(v.tipo), luogo: `sp+${v.luogo.offset}`, indirizzo: ind, valore: this.valore(ind, v.tipo, s) };
    });
  }
  private valore(ind: number, t: Tipo, s: Structs, prof = 0): string {
    if (t.k === 'array') {
      if (t.di.k === 'char') {
        let x = '';
        for (let i = 0; i < Math.min(t.n, 24); i++) { const b = this.leggi(ind + i, 1); if (!b) break; x += b >= 32 && b < 127 ? String.fromCharCode(b) : '·'; }
        return `"${x}"`;
      }
      const n = Math.min(t.n, prof ? 4 : 10), d = dimTipo(t.di, s);
      return `[${Array.from({ length: n }, (_, i) => this.valore(ind + i * d, t.di, s, prof + 1)).join(', ')}${n < t.n ? ', …' : ''}]`;
    }
    if (t.k === 'struct') return `{${s.get(t.nome)!.campi.map(c => `${c.nome}: ${prof > 1 ? '…' : this.valore(ind + c.offset, c.tipo, s, prof + 1)}`).join(', ')}}`;
    const v = this.leggi(ind, t.k === 'char' ? 1 : 4);
    return v === null ? '?' : scalare(t.k === 'char' ? v & 255 : v | 0, t);
  }

  vista(inCorso: boolean): Vista {
    const m = this.m, daCapo = this.daCapo, nuova = m.prendiUscita();
    this.daCapo = false;
    this.scritto = (this.scritto + nuova).slice(-60_000);
    const inizio = this.memoria >>> 0, byte = new Uint8Array(256);
    for (let i = 0; i < 256; i++) byte[i] = this.leggi(inizio + i, 1) ?? 0;
    const t = this.tempi;
    return {
      esito: m.esito, codiceUscita: m.codiceUscita, inCorso, istruzioni: m.istruzioni, pc: m.pc, modo: m.modo,
      guasto: m.guasto && `${CAUSE[m.guasto.causa] ?? `trap ${m.guasto.causa}`} (indirizzo ${esa(m.guasto.valore)}, istruzione a ${esa(m.guasto.pc)})`,
      regs: [...m.regs], evento: this.ultimo, uscita: daCapo ? this.scritto : nuova, uscitaDaCapo: daCapo,
      pila: [...this.pila.map((p, n) => ({ nome: this.funzioneA(p.da)?.nome ?? '_start', chiamataDa: n ? this.pila[n - 1]!.da : null })),
        { nome: this.funzioneA(m.pc)?.nome ?? '_start', chiamataDa: this.pila.at(-1)?.da ?? null }],
      variabili: this.variabili(), memoria: { inizio, byte },
      tempi: t && { righe: t.righe.slice(-24), contatori: t.contatori, cacheI: t.cacheI, cacheD: t.cacheD },
      unita: this.nomeUnita(), sistema: null,
    };
  }
}
/** Prima istruzione della riga; se la riga non ha codice (una graffa, un commento) vale la prima riga seguente che ne ha. */
export function indirizzoDiRiga(c: Compilato, riga: number): number | null {
  let migliore = Infinity, dove: number | null = null;
  for (const [ind, asm] of c.programma.righe) {
    const r = c.origini[asm - 1]?.pos?.riga;
    if (r !== undefined && r >= riga && r < migliore) { migliore = r; dove = ind; }
  }
  return dove;
}
export const esa = (n: number): string => '0x' + (n >>> 0).toString(16).padStart(8, '0');
function scalare(v: number, t: Tipo): string {
  if (t.k === 'punt') return v === 0 ? 'NULL' : esa(v);
  if (t.k === 'char') return v >= 32 && v < 127 ? `${v} '${String.fromCharCode(v)}'` : String(v);
  return String(v);
}

/** Stesso programma con ottimizzazioni diverse: serve al pannello «prima e dopo» e ai test. */
export function confronta(sorgente: string, config = CONFIG_TEMPI, max = 3_000_000): RigaConfronto[] {
  const casi: [string, Opzioni][] = [
    ['nessuna', NESSUNA],
    ['solo costanti', { ...NESSUNA, costanti: true }],
    ['solo sottoespressioni', { ...NESSUNA, sottoespressioni: true }],
    ['solo codice morto', { ...NESSUNA, codiceMorto: true }],
    ['solo registri', { ...NESSUNA, registri: true }],
    ['tutte', TUTTE],
  ];
  return casi.map(([nome, ottimizzazioni]) => {
    const c = compila(sorgente, { ottimizzazioni }), m = new Macchina(), t = creaTempi(config);
    m.ambiente = ambienteNudo; m.carica(c.programma);
    let accessi = 0;
    while (m.istruzioni < max && (m.esito === 'pronta' || m.esito === 'attesa')) { const e = m.passo(); t.osserva(e); if (e.mem) accessi++; }
    return { nome, ottimizzazioni, statiche: c.programma.righe.size, istruzioni: m.istruzioni, cicli: t.contatori.cicli, accessi,
      uscita: m.prendiUscita(), codice: m.codiceUscita, finito: m.esito === 'spenta' };
  });
}
