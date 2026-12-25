// Contratto tra parser, controllo dei tipi, interprete dell'albero e generatore di IR.
// L'albero nasce dal parser e viene ANNOTATO sul posto dal controllo dei tipi (campi marcati «tipi»).

/** Tratto di sorgente. `riga` e `col` partono da 1; `inizio`/`fine` sono offset nel testo (fine esclusa). */
export interface Pos { riga: number; col: number; inizio: number; fine: number }

export type Tipo =
  | { k: 'int' }                          // 32 bit con segno, complemento a due
  | { k: 'char' }                         // 8 bit SENZA segno, come nella ABI RISC-V
  | { k: 'void' }
  | { k: 'punt'; a: Tipo }
  | { k: 'array'; di: Tipo; n: number }
  | { k: 'struct'; nome: string };

export interface Campo { nome: string; tipo: Tipo; offset: number }
export interface InfoStruct { nome: string; campi: Campo[]; dim: number; allin: number }
export type Structs = Map<string, InfoStruct>;

export const INT: Tipo = { k: 'int' };
export const CHAR: Tipo = { k: 'char' };
export const VOID: Tipo = { k: 'void' };
export const punt = (a: Tipo): Tipo => ({ k: 'punt', a });

export function dimTipo(t: Tipo, s: Structs): number {
  switch (t.k) {
    case 'int': case 'punt': return 4;
    case 'char': return 1;
    case 'void': return 0;
    case 'array': return t.n * dimTipo(t.di, s);
    case 'struct': return s.get(t.nome)!.dim;
  }
}
export function allinTipo(t: Tipo, s: Structs): number {
  if (t.k === 'array') return allinTipo(t.di, s);
  if (t.k === 'struct') return s.get(t.nome)!.allin;
  return t.k === 'char' ? 1 : 4;
}
export function tipoUguale(a: Tipo, b: Tipo): boolean {
  if (a.k === 'punt' && b.k === 'punt') return tipoUguale(a.a, b.a);
  if (a.k === 'array' && b.k === 'array') return a.n === b.n && tipoUguale(a.di, b.di);
  if (a.k === 'struct' && b.k === 'struct') return a.nome === b.nome;
  return a.k === b.k;
}
/** Un array usato come valore diventa il puntatore al suo primo elemento. */
export const decadi = (t: Tipo): Tipo => (t.k === 'array' ? punt(t.di) : t);
export function testoTipo(t: Tipo): string {
  switch (t.k) {
    case 'punt': return testoTipo(t.a) + '*';
    case 'array': {
      let dims = '', x: Tipo = t;
      while (x.k === 'array') { dims += `[${x.n}]`; x = x.di; }
      return testoTipo(x) + dims;
    }
    case 'struct': return 'struct ' + t.nome;
    default: return t.k;
  }
}

/** Entità con nome. Un solo oggetto per dichiarazione: il confronto si fa per identità o per `id`. */
export interface Simbolo {
  id: number;
  nome: string;
  genere: 'locale' | 'parametro' | 'globale' | 'costante' | 'funzione' | 'sistema';
  tipo: Tipo;                 // per funzioni e chiamate di sistema: il tipo restituito
  parametri?: Tipo[];         // solo funzione e sistema
  valore?: number;            // solo costante
  numero?: number;            // solo sistema: numero della chiamata
  /** Vero se compare `&x` o se è array/struct: allora deve stare in memoria e non in un registro. */
  indirizzoPreso: boolean;
  pos: Pos | null;
}

interface NodoBase { id: number; pos: Pos }        // id univoco nell'albero, usato dalla UI
interface EsprBase extends NodoBase { tipo: Tipo } // «tipi»: il parser mette INT provvisorio

export type OpBin = '+' | '-' | '*' | '/' | '%' | '&' | '|' | '^' | '<<' | '>>' | '<' | '<=' | '>' | '>=' | '==' | '!=';

export type Espr =
  | EsprBase & { k: 'numero'; valore: number }                       // anche i letterali char ('a' ha tipo int, come in C)
  | EsprBase & { k: 'testo'; valore: string }                        // tipo char[n+1], byte Latin-1
  | EsprBase & { k: 'nome'; nome: string; simbolo: Simbolo | null }  // «tipi» riempie simbolo
  | EsprBase & { k: 'unario'; op: '-' | '!' | '~' | '*' | '&'; su: Espr }
  | EsprBase & { k: 'binario'; op: OpBin; a: Espr; b: Espr }
  | EsprBase & { k: 'logico'; op: '&&' | '||'; a: Espr; b: Espr }    // corto circuito, vale 0 o 1
  | EsprBase & { k: 'assegna'; op: OpBin | null; sin: Espr; des: Espr } // op null: `=`; '+' : `+=` ...
  | EsprBase & { k: 'passo'; op: '++' | '--'; prefisso: boolean; su: Espr }
  | EsprBase & { k: 'condiz'; cond: Espr; si: Espr; no: Espr }
  | EsprBase & { k: 'chiama'; nome: string; args: Espr[]; simbolo: Simbolo | null }
  | EsprBase & { k: 'indice'; base: Espr; indice: Espr }
  | EsprBase & { k: 'campo'; base: Espr; nome: string; freccia: boolean; offset: number } // «tipi» riempie offset
  | EsprBase & { k: 'cast'; su: Espr }                               // il tipo di arrivo è `tipo`, messo dal parser
  | EsprBase & { k: 'sizeof'; di: Tipo; valore: number };            // «tipi» riempie valore

/** Inizializzatore: espressione, stringa per char[], oppure lista tra graffe. Il resto dell'array vale zero. */
export type Iniz = Espr | (NodoBase & { k: 'lista'; valori: Espr[] });

export type Istr =
  | NodoBase & { k: 'blocco'; corpo: Istr[] }
  | NodoBase & { k: 'dichiara'; nome: string; tipo: Tipo; iniz: Iniz | null; simbolo: Simbolo | null }
  | NodoBase & { k: 'espr'; espr: Espr }
  | NodoBase & { k: 'se'; cond: Espr; allora: Istr; altrimenti: Istr | null }
  | NodoBase & { k: 'mentre'; cond: Espr; corpo: Istr }
  | NodoBase & { k: 'fai'; corpo: Istr; cond: Espr }
  | NodoBase & { k: 'per'; iniz: Istr[]; cond: Espr | null; passo: Espr | null; corpo: Istr }
  | NodoBase & { k: 'ritorna'; valore: Espr | null }
  | NodoBase & { k: 'interrompi' }
  | NodoBase & { k: 'continua' }
  | NodoBase & { k: 'vuota' };

export type Dich =
  | NodoBase & { k: 'struct'; nome: string; campi: { nome: string; tipo: Tipo; pos: Pos }[] }
  | NodoBase & { k: 'globale'; nome: string; tipo: Tipo; iniz: Iniz | null; simbolo: Simbolo | null }
  | NodoBase & { k: 'costante'; nome: string; valore: number }
  | NodoBase & { k: 'funzione'; nome: string; ritorno: Tipo; parametri: { nome: string; tipo: Tipo; pos: Pos; simbolo: Simbolo | null }[];
                 corpo: (Istr & { k: 'blocco' }) | null };           // corpo null: funzione esterna (assembly)

export type Nodo = Dich | Istr | Espr | Iniz;
export interface Albero { dichiarazioni: Dich[] }

/** Uscita del controllo dei tipi: lo stesso albero, ora annotato, più le tabelle. */
export interface AlberoTipato extends Albero { structs: Structs; funzioni: Map<string, Simbolo>; globali: Simbolo[] }

export interface Diagnosi { messaggio: string; pos: Pos; suggerimento?: string }
/** Lanciato da lexer, parser e tipi. Contiene TUTTI gli errori trovati, in ordine di posizione. */
export class ErroreSorgente extends Error {
  diagnosi: Diagnosi[];
  constructor(diagnosi: Diagnosi[]) {
    super(diagnosi.map(d => `riga ${d.pos.riga}:${d.pos.col}: ${d.messaggio}`).join('\n'));
    this.diagnosi = diagnosi;
  }
}
