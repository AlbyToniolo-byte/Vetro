// Costruttori di IR a mano per i test: gli id delle istruzioni li assegna funzione() nell'ordine di scrittura.
import type { Blocco, FineIR, FunzioneIR, IstrIR, OpConfronto, OpIR, Operando, Slot, Vreg } from '../../src/contratti/ir.ts';
import { C, V, testoIR } from '../../src/contratti/ir.ts';
import type { Pos } from '../../src/contratti/lingua.ts';
import { INT } from '../../src/contratti/lingua.ts';
import { definito, successori, usi } from '../../src/compilatore/analisi.ts';

export { C, V };
const P: Pos = { riga: 1, col: 1, inizio: 0, fine: 0 };

export const bin = (dst: Vreg, op: OpIR, a: Operando, b: Operando): IstrIR => ({ id: 0, pos: P, k: 'bin', dst, op, a, b });
export const copia = (dst: Vreg, a: Operando): IstrIR => ({ id: 0, pos: P, k: 'copia', dst, a });
export const carica = (dst: Vreg, base: Operando, offset: number, dim: 1 | 4): IstrIR => ({ id: 0, pos: P, k: 'carica', dst, base, offset, dim });
export const salva = (base: Operando, offset: number, val: Operando, dim: 1 | 4): IstrIR => ({ id: 0, pos: P, k: 'salva', base, offset, val, dim });
export const indLocale = (dst: Vreg, slot: number): IstrIR => ({ id: 0, pos: P, k: 'indLocale', dst, slot });
export const indGlobale = (dst: Vreg, nome: string): IstrIR => ({ id: 0, pos: P, k: 'indGlobale', dst, nome });
export const chiama = (dst: Vreg | null, nome: string, args: Operando[]): IstrIR => ({ id: 0, pos: P, k: 'chiama', dst, nome, args });
export const sistema = (dst: Vreg | null, numero: number, args: Operando[]): IstrIR => ({ id: 0, pos: P, k: 'sistema', dst, numero, args });
export const salta = (a: number): FineIR => ({ id: 0, pos: P, k: 'salta', a });
export const ramifica = (op: OpConfronto, a: Operando, b: Operando, vero: number, falso: number): FineIR =>
  ({ id: 0, pos: P, k: 'ramifica', op, a, b, vero, falso });
export const ritorna = (val: Operando | null): FineIR => ({ id: 0, pos: P, k: 'ritorna', val });
export const blocco = (id: number, istr: IstrIR[], fine: FineIR): Blocco => ({ id, istr, fine });
export const slotDi = (nome: string, dim: number): Slot => ({ id: 0, nome, dim, allin: 4, tipo: INT });

/** Funzione con id progressivi e nVreg calcolato dai registri usati. Gli slot ricevono id = posizione. */
export function funzione(nome: string, parametri: Vreg[], blocchi: Blocco[], slot: Slot[] = []): FunzioneIR {
  let n = 0;
  const bl = blocchi.map((b): Blocco => ({
    id: b.id,
    istr: b.istr.map((i): IstrIR => ({ ...i, id: n++ }) as IstrIR),
    fine: { ...b.fine, id: n++ } as FineIR,
  }));
  let massimo = Math.max(-1, ...parametri);
  for (const b of bl) {
    for (const i of b.istr) { const d = definito(i); massimo = Math.max(massimo, d ?? -1, ...usi(i)); }
    massimo = Math.max(massimo, ...usi(b.fine));
  }
  return {
    nome, parametri, blocchi: bl,
    slot: slot.map((s, k) => ({ ...s, id: k })),
    nVreg: massimo + 1, nomi: new Map(), prossimoId: n,
  };
}

/** Controlla che la funzione sia ben formata: id di blocco unici, salti verso blocchi esistenti, vreg nel range. */
export function verificaIR(f: FunzioneIR): void {
  const ids = new Set(f.blocchi.map(b => b.id));
  if (ids.size !== f.blocchi.length) throw new Error(`${f.nome}: id di blocco ripetuti`);
  if (!ids.has(f.blocchi[0]!.id)) throw new Error(`${f.nome}: ingresso mancante`);
  const vreg = (v: number) => { if (!(v >= 0 && v < f.nVreg)) throw new Error(`${f.nome}: vreg ${v} fuori da nVreg=${f.nVreg}`); };
  const idIstr = new Set<number>();
  for (const b of f.blocchi) {
    for (const i of [...b.istr, b.fine]) {
      if (idIstr.has(i.id)) throw new Error(`${f.nome}: id ${i.id} ripetuto`);
      idIstr.add(i.id);
      // definito() vale solo per le istruzioni: un terminatore non ha destinazione.
      if (i.k !== 'salta' && i.k !== 'ramifica' && i.k !== 'ritorna') { const d = definito(i); if (d !== null) vreg(d); }
      for (const v of usi(i)) vreg(v);
      if (i.k === 'indLocale' && (i.slot < 0 || i.slot >= f.slot.length)) throw new Error(`${f.nome}: slot ${i.slot} inesistente`);
    }
    for (const s of successori(b.fine)) if (!ids.has(s)) throw new Error(`${f.nome}: salto verso blocco ${s} inesistente`);
  }
  for (const p of f.parametri) vreg(p);
}

/** Congela in profondità: ogni tentativo di modificare l'ingresso lancia un errore (il modulo è in strict mode). */
export function congela<T>(x: T): T {
  if (x === null || typeof x !== 'object' || Object.isFrozen(x) || ArrayBuffer.isView(x)) return x;
  Object.freeze(x);
  if (x instanceof Map) for (const v of x.values()) congela(v);
  for (const v of Object.values(x)) congela(v);
  return x;
}

/** Istruzioni di una funzione in forma testuale, una per riga: serve a confrontare il risultato delle passate. */
export const testo = (f: FunzioneIR): string[] =>
  f.blocchi.flatMap(b => [`B${b.id}:`, ...b.istr.map(i => '  ' + testoIR(i)), '  ' + testoIR(b.fine)]);

