// Un esperimento guidato: una domanda, passi che agiscono davvero sulla macchina, e la spiegazione di ciò che si è visto.
import type { Opzioni } from '../contratti/ir.ts';
import type { ConfigTempi } from '../contratti/tempi.ts';

export type Azione =
  | { k: 'comando'; testo: string; misura?: 'pipeline' | 'cache' } // con misura: accende i contatori da zero e apre quella scheda; scritto nella shell del sistema operativo (senza a capo; '\x03' = Ctrl+C)
  | { k: 'programma'; sorgente: string; ottimizzazioni?: Partial<Opzioni>; tempi?: Partial<ConfigTempi>; scheda: 'memoria' | 'pipeline' | 'cache' | 'confronto' }; // caricato ed eseguito fino in fondo
export interface Passo { testo: string; bottone: string; azione: Azione; guarda: string } // guarda: cosa osservare subito dopo, e dove
export interface Esperimento {
  id: string; titolo: string; materia: 'Architettura' | 'Sistemi operativi' | 'Algoritmi';
  domanda: string;                           // posta PRIMA di agire: lo studente deve poter fare una previsione
  passi: Passo[];
  perche: string[];                          // paragrafi
  verifica: { domanda: string; risposta: string }[]; // per il ripasso
}
