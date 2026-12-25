// Contratto del modello dei tempi: riceve Eventi già avvenuti e calcola quando sarebbero accaduti. Non può toccare la macchina.
import type { Evento } from './macchina.ts';

export interface ConfigCache { attiva: boolean; dimensione: number; linea: number; vie: number; // byte, byte, 1 = mappatura diretta
  politica: 'lru' | 'fifo' | 'casuale'; scrittura: 'back' | 'through' } // back = write-back + write-allocate; through = write-through + no-allocate
export interface ConfigTempi {
  forwarding: boolean;
  salti: 'nonPreso' | 'btfn' | 'duebit';   // predizione: sempre non preso; indietro preso/avanti no; contatori a 2 bit + BTB
  penalitaMiss: number;                    // cicli in più per ogni linea letta dalla RAM
  cicliDiv: number;                        // cicli di EX per div/rem (mul ne usa cicliMul)
  cicliMul: number;
  istruzioni: ConfigCache; dati: ConfigCache;
}
export const CONFIG_TEMPI: ConfigTempi = {
  forwarding: true, salti: 'btfn', penalitaMiss: 20, cicliDiv: 16, cicliMul: 3,
  istruzioni: { attiva: true, dimensione: 1024, linea: 16, vie: 2, politica: 'lru', scrittura: 'back' },
  dati: { attiva: true, dimensione: 1024, linea: 16, vie: 2, politica: 'lru', scrittura: 'back' },
};
export type Fase = 'IF' | 'ID' | 'EX' | 'MEM' | 'WB';
export type CausaStallo = 'dato' | 'loadUso' | 'salto' | 'cacheIstr' | 'cacheDati' | 'unita' | 'trap';
/** Una riga del diagramma: primo ciclo di ogni fase e ultimo ciclo occupato. */
export interface RigaPipeline { n: number; pc: number; parola: number;
  fasi: Record<Fase, [number, number]>;                     // [primo, ultimo] ciclo, estremi inclusi
  stalli: { causa: CausaStallo; cicli: number; da: number | null }[]; // da = n dell'istruzione che li provoca
  inoltri: { da: number; reg: number; percorso: 'EX-EX' | 'MEM-EX' }[] }
export type TipoMiss = 'obbligato' | 'capacita' | 'conflitto';
export interface LineaCache { valida: boolean; sporca: boolean; tag: number; indirizzo: number; ultimoUso: number; ingresso: number }
export interface StatoCache { insiemi: LineaCache[][];
  ultimo: { ind: number; insieme: number; via: number; esito: 'hit' | TipoMiss; espulso: number | null } | null;
  accessi: number; hit: number; miss: Record<TipoMiss, number>; scrittureRam: number; lettureRam: number }
export interface Contatori { istruzioni: number; cicli: number; stalli: Record<CausaStallo, number>;
  salti: number; saltiSbagliati: number }
export interface ModelloTempi {
  osserva(e: Evento): RigaPipeline;
  readonly righe: RigaPipeline[];           // ultime 64
  readonly contatori: Contatori;
  readonly cacheI: StatoCache; readonly cacheD: StatoCache;
}
