// Generatore casuale di IR con seme fisso. I programmi terminano sempre (cicli con contatore decrescente),
// non escono mai dalle zone di memoria previste (slot e globale) e stampano i valori dei registri,
// così ogni differenza di comportamento tra un'ottimizzazione e l'originale si vede nell'uscita.
import type { DatoGlobale, FineIR, FunzioneIR, IstrIR, ModuloIR, OpConfronto, OpIR, Operando, Slot, Vreg } from '../../src/contratti/ir.ts';
import { C, V } from '../../src/contratti/ir.ts';
import { INT } from '../../src/contratti/lingua.ts';

type SenzaId<T> = T extends unknown ? Omit<T, 'id' | 'pos'> : never;
type Blk = { id: number; istr: IstrIR[]; fine: FineIR | null };

const OPS: OpIR[] = ['add', 'sub', 'mul', 'div', 'rem', 'and', 'or', 'xor', 'shl', 'sar', 'lt', 'le', 'gt', 'ge', 'ltu', 'leu', 'gtu', 'geu', 'eq', 'ne'];
const CONFRONTI: OpConfronto[] = ['lt', 'le', 'gt', 'ge', 'ltu', 'leu', 'gtu', 'geu', 'eq', 'ne'];
// Costanti ai confini: dove un calcolo sbaglia di solito (zero, -1, MIN/MAX, scorrimenti di 31, 32 e 33, potenze di due).
const LIMITI = [0, 1, -1, 2, 3, 4, 5, 7, 8, 15, 16, 31, 32, 33, 63, 255, 256, -256, 65535, 65536,
  2147483647, -2147483648, -2147483647, 1 << 30, -(1 << 30), 0x55555555];

export function generaModulo(seme: number): ModuloIR {
  // mulberry32: generatore piccolo e deterministico, così ogni seme dà sempre lo stesso programma.
  let stato = seme >>> 0;
  const r = (): number => {
    stato = (stato + 0x6d2b79f5) >>> 0;
    let t = stato;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const intero = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
  const scegli = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const prob = (p: number): boolean => r() < p;
  const costante = (): number => (prob(0.6) ? scegli(LIMITI) : intero(-40, 40));

  const pos = { riga: 1, col: 1, inizio: 0, fine: 0 };

  function costruisci(nome: string, nParam: number, puoChiamare: boolean, profMax: number): FunzioneIR {
    let nVreg = 0;
    const nuovoVreg = (): Vreg => nVreg++;
    const parametri: Vreg[] = [];
    for (let k = 0; k < nParam; k++) parametri.push(nuovoVreg());
    // Il pool contiene le «variabili»: i loro valori cambiano di continuo. Il registro «parziale» non viene mai
    // inizializzato all'ingresso: legge un valore non definito su alcuni cammini, come una variabile non inizializzata.
    const pool: Vreg[] = [...parametri];
    for (let k = intero(3, 6); k > 0; k--) pool.push(nuovoVreg());
    const parziale = nuovoVreg();
    pool.push(parziale);

    const blocchi: Blk[] = [];
    let id = 0;
    const nuovo = (): Blk => { const b: Blk = { id: blocchi.length, istr: [], fine: null }; blocchi.push(b); return b; };
    let cur: Blk = nuovo(); // l'ingresso è il blocco 0
    const emetti = (i: SenzaId<IstrIR>): void => { cur.istr.push({ ...i, id: id++, pos } as IstrIR); };
    const chiudi = (f: SenzaId<FineIR>): void => { cur.fine = { ...f, id: id++, pos } as FineIR; };
    const vai = (b: Blk): void => chiudi({ k: 'salta', a: b.id });
    const apri = (b: Blk): void => { cur = b; };

    const operando = (): Operando => (prob(0.55) ? V(scegli(pool)) : C(costante()));
    const cicli: { esce: Blk; continua: Blk }[] = [];

    // Indirizzi di zone di 16 byte (slot o globale): i registri che li contengono non cambiano mai.
    const indirizzi: { v: Vreg; dim: number }[] = [];
    const slot: Slot[] = [
      { id: 0, nome: 's0', dim: 16, allin: 4, tipo: INT },
      { id: 1, nome: 's1', dim: 8, allin: 4, tipo: INT },
    ];

    function assegnaBin(): void {
      const a = operando();
      emetti({ k: 'bin', dst: scegli(pool), op: scegli(OPS), a, b: prob(0.08) ? a : operando() });
    }
    function memoria(): void {
      const z = scegli(indirizzi);
      const dim: 1 | 4 = prob(0.5) ? 1 : 4;
      const tot = intero(0, z.dim - dim); // ultimo byte coperto: resta dentro la zona
      let base: Operando = V(z.v), off = tot;
      if (prob(0.5)) { // indirizzo calcolato in un registro temporaneo: la forma p + c + offset che si fonde
        const k = intero(0, tot), t = nuovoVreg();
        emetti({ k: 'bin', dst: t, op: 'add', a: V(z.v), b: C(k) });
        base = V(t); off = tot - k;
      }
      if (prob(0.5)) emetti({ k: 'carica', dst: scegli(pool), base, offset: off, dim });
      else emetti({ k: 'salva', base, offset: off, val: dim === 1 && prob(0.5) ? C(intero(-5, 300)) : operando(), dim });
    }
    function stampa(): void {
      const q = r();
      if (q < 0.45) emetti({ k: 'sistema', dst: null, numero: 2, args: [operando()] });
      else if (q < 0.7) emetti({ k: 'sistema', dst: null, numero: 3, args: [operando()] });
      else if (q < 0.85) { // stampa_testo di un messaggio terminato da zero
        const t = nuovoVreg();
        emetti({ k: 'indGlobale', dst: t, nome: '.S0' });
        emetti({ k: 'sistema', dst: null, numero: 4, args: [V(t)] });
      } else emetti({ k: 'sistema', dst: scegli(pool), numero: 5, args: [] }); // leggi_car senza ingresso: -1
    }
    function chiamata(): void {
      emetti({ k: 'chiama', dst: prob(0.2) ? null : scegli(pool), nome: 'aiuto', args: [operando(), operando()] });
    }
    function se(prof: number): void {
      const alloraB = nuovo(), altroB = prob(0.5) ? nuovo() : null, fine = nuovo();
      const a = operando();
      chiudi({ k: 'ramifica', op: scegli(CONFRONTI), a, b: prob(0.1) ? a : operando(), vero: alloraB.id, falso: altroB ? altroB.id : fine.id });
      apri(alloraB); blocco(prof - 1); vai(fine);
      if (altroB) { apri(altroB); blocco(prof - 1); vai(fine); }
      apri(fine);
    }
    function ciclo(prof: number): void {
      // Il contatore non è nel pool: nessuna istruzione lo tocca salvo il decremento in «passo».
      const c = nuovoVreg();
      emetti({ k: 'copia', dst: c, a: C(intero(0, 3)) });
      const testa = nuovo(), corpo = nuovo(), passo = nuovo(), esce = nuovo();
      vai(testa); apri(testa);
      chiudi({ k: 'ramifica', op: 'gt', a: V(c), b: C(0), vero: corpo.id, falso: esce.id });
      apri(corpo);
      cicli.push({ esce, continua: passo });
      blocco(prof - 1);
      cicli.pop();
      vai(passo); apri(passo);
      emetti({ k: 'bin', dst: c, op: 'sub', a: V(c), b: C(1) });
      vai(testa); apri(esce);
    }
    function uscitaCiclo(): void {
      const b = scegli(cicli), dove = prob(0.5) ? b.esce : b.continua;
      const dentro = nuovo(), oltre = nuovo();
      chiudi({ k: 'ramifica', op: scegli(CONFRONTI), a: operando(), b: operando(), vero: dentro.id, falso: oltre.id });
      apri(dentro); vai(dove); apri(oltre);
    }
    function ritorno(): void {
      chiudi({ k: 'ritorna', val: operando() });
      apri(nuovo());
    }
    function blocco(prof: number): void {
      for (let k = intero(1, 4); k > 0; k--) istruzione(prof);
    }
    function istruzione(prof: number): void {
      const s = r();
      if (prof > 0 && s < 0.10) return se(prof);
      if (prof > 0 && s < 0.18) return ciclo(prof);
      if (cicli.length > 0 && s < 0.22) return uscitaCiclo();
      if (s < 0.25) return ritorno();
      if (s < 0.31) return copiaVar();
      if (s < 0.50) return memoria();
      if (s < 0.58) return stampa();
      if (s < 0.62 && puoChiamare) return chiamata();
      assegnaBin();
    }
    function copiaVar(): void { emetti({ k: 'copia', dst: scegli(pool), a: operando() }); }

    // Ingresso: indirizzi delle zone, poi i valori iniziali delle variabili (salvo i parametri e il parziale).
    const sl0 = nuovoVreg(); emetti({ k: 'indLocale', dst: sl0, slot: 0 }); indirizzi.push({ v: sl0, dim: 16 });
    const sl1 = nuovoVreg(); emetti({ k: 'indLocale', dst: sl1, slot: 1 }); indirizzi.push({ v: sl1, dim: 8 });
    const gl = nuovoVreg(); emetti({ k: 'indGlobale', dst: gl, nome: 'g' }); indirizzi.push({ v: gl, dim: 16 });
    for (const v of pool) if (!parametri.includes(v) && v !== parziale) emetti({ k: 'copia', dst: v, a: C(costante()) });

    for (let k = intero(8, 18); k > 0; k--) istruzione(profMax);

    if (nome === 'main') {
      for (const v of pool) emetti({ k: 'sistema', dst: null, numero: 2, args: [V(v)] });
      emetti({ k: 'sistema', dst: null, numero: 3, args: [C(10)] });
    }
    chiudi({ k: 'ritorna', val: V(scegli(pool)) });

    const blocchiFinali = blocchi.map((b): { id: number; istr: IstrIR[]; fine: FineIR } => {
      if (!b.fine) throw new Error(`blocco ${b.id} lasciato aperto`);
      return { id: b.id, istr: b.istr, fine: b.fine };
    });
    return { nome, parametri, blocchi: blocchiFinali, slot, nVreg, nomi: new Map(), prossimoId: id };
  }

  const aiuto = costruisci('aiuto', 2, false, 2);
  const main = costruisci('main', 0, true, 2);
  const g: DatoGlobale = { nome: 'g', allin: 4, dim: 16, byte: Uint8Array.from({ length: 16 }, () => intero(0, 255)), puntatori: [], costante: false, tipo: null };
  const messaggio: DatoGlobale = { nome: '.S0', allin: 1, dim: 4, byte: Uint8Array.from([111, 107, 10, 0]), puntatori: [], costante: true, tipo: null };
  return { funzioni: [aiuto, main], dati: [g, messaggio] };
}
