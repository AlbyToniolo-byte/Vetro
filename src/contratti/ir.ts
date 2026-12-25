// Rappresentazione intermedia: codice a tre indirizzi su registri virtuali illimitati, diviso in blocchi di base.
// NON è in forma SSA: un registro virtuale può essere scritto più volte (le variabili del sorgente restano riconoscibili).
import type { Pos, Tipo } from './lingua.ts';

export type Vreg = number;
export type Operando = { k: 'v'; v: Vreg } | { k: 'c'; c: number }; // c: intero a 32 bit con segno
export const V = (v: Vreg): Operando => ({ k: 'v', v });
export const C = (c: number): Operando => ({ k: 'c', c: c | 0 });

/** Semantica esattamente RISC-V: avvolgimento a 32 bit, x/0 = -1, x%0 = x, MIN/-1 = MIN, MIN%-1 = 0, scorrimenti modulo 32. */
export type OpIR = 'add' | 'sub' | 'mul' | 'div' | 'rem' | 'and' | 'or' | 'xor' | 'shl' | 'sar'
  | 'lt' | 'le' | 'gt' | 'ge' | 'ltu' | 'leu' | 'gtu' | 'geu' | 'eq' | 'ne';
export type OpConfronto = 'lt' | 'le' | 'gt' | 'ge' | 'ltu' | 'leu' | 'gtu' | 'geu' | 'eq' | 'ne';

interface Base { id: number; pos: Pos } // id univoco nella funzione; pos = tratto di sorgente da cui nasce
export type IstrIR =
  | Base & { k: 'bin'; dst: Vreg; op: OpIR; a: Operando; b: Operando }
  | Base & { k: 'copia'; dst: Vreg; a: Operando }
  | Base & { k: 'carica'; dst: Vreg; base: Operando; offset: number; dim: 1 | 4 }   // dim 1: esteso con zeri
  | Base & { k: 'salva'; base: Operando; offset: number; val: Operando; dim: 1 | 4 }
  | Base & { k: 'indLocale'; dst: Vreg; slot: number }                               // indirizzo di una zona del frame
  | Base & { k: 'indGlobale'; dst: Vreg; nome: string }
  | Base & { k: 'chiama'; dst: Vreg | null; nome: string; args: Operando[] }
  | Base & { k: 'sistema'; dst: Vreg | null; numero: number; args: Operando[] };
export type FineIR =
  | Base & { k: 'salta'; a: number }                                                 // id del blocco
  | Base & { k: 'ramifica'; op: OpConfronto; a: Operando; b: Operando; vero: number; falso: number }
  | Base & { k: 'ritorna'; val: Operando | null };

export interface Blocco { id: number; istr: IstrIR[]; fine: FineIR }
export interface Slot { id: number; nome: string; dim: number; allin: number; tipo: Tipo }
export interface FunzioneIR {
  nome: string;
  parametri: Vreg[];                  // al più 8, arrivano in a0-a7
  blocchi: Blocco[];                  // il primo è l'ingresso; l'ordine è quello di emissione
  slot: Slot[];
  nVreg: number;                      // i vreg vanno da 0 a nVreg-1
  nomi: Map<Vreg, { nome: string; tipo: Tipo }>; // vreg che sono variabili del sorgente
  prossimoId: number;                 // primo id libero per nuove istruzioni
}
export interface DatoGlobale { nome: string; allin: number; dim: number; byte: Uint8Array | null; // null: tutto zero (bss)
  puntatori: { offset: number; nome: string }[]; costante: boolean; tipo: Tipo | null }
export interface ModuloIR { funzioni: FunzioneIR[]; dati: DatoGlobale[] }

export interface Opzioni { costanti: boolean; sottoespressioni: boolean; codiceMorto: boolean; registri: boolean }
export const NESSUNA: Opzioni = { costanti: false, sottoespressioni: false, codiceMorto: false, registri: false };
export const TUTTE: Opzioni = { costanti: true, sottoespressioni: true, codiceMorto: true, registri: true };

const o = (x: Operando) => (x.k === 'c' ? String(x.c) : '%' + x.v);
export const SEGNO: Record<OpIR, string> = { add: '+', sub: '-', mul: '*', div: '/', rem: '%', and: '&', or: '|', xor: '^', shl: '<<', sar: '>>',
  lt: '<', le: '<=', gt: '>', ge: '>=', ltu: '<u', leu: '<=u', gtu: '>u', geu: '>=u', eq: '==', ne: '!=' };
export function testoIR(i: IstrIR | FineIR): string {
  switch (i.k) {
    case 'bin': return `%${i.dst} = ${o(i.a)} ${SEGNO[i.op]} ${o(i.b)}`;
    case 'copia': return `%${i.dst} = ${o(i.a)}`;
    case 'carica': return `%${i.dst} = carica${i.dim === 1 ? '8' : ''} [${o(i.base)}${i.offset ? ' + ' + i.offset : ''}]`;
    case 'salva': return `salva${i.dim === 1 ? '8' : ''} [${o(i.base)}${i.offset ? ' + ' + i.offset : ''}] = ${o(i.val)}`;
    case 'indLocale': return `%${i.dst} = &frame.${i.slot}`;
    case 'indGlobale': return `%${i.dst} = &${i.nome}`;
    case 'chiama': return `${i.dst === null ? '' : `%${i.dst} = `}${i.nome}(${i.args.map(o).join(', ')})`;
    case 'sistema': return `${i.dst === null ? '' : `%${i.dst} = `}sistema ${i.numero}(${i.args.map(o).join(', ')})`;
    case 'salta': return `salta B${i.a}`;
    case 'ramifica': return `se ${o(i.a)} ${SEGNO[i.op]} ${o(i.b)} vai B${i.vero} altrimenti B${i.falso}`;
    case 'ritorna': return i.val ? `ritorna ${o(i.val)}` : 'ritorna';
  }
}

/** Dove si trova una variabile durante l'esecuzione: serve all'interfaccia. */
export type Luogo = { k: 'reg'; n: number } | { k: 'frame'; offset: number }; // offset da sp dopo il prologo
export interface InfoFunzione { nome: string; inizio: number; fine: number; frame: number;
  variabili: { nome: string; tipo: Tipo; luogo: Luogo }[] }
export interface OrigineAsm { funzione: string; idIR: number | null; pos: Pos | null }
