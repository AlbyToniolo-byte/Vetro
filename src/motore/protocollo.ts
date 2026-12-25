// Messaggi tra interfaccia e worker. L'interfaccia chiede, il worker risponde con una Vista: una fotografia pronta da disegnare.
import type { Opzioni } from '../contratti/ir.ts';
import type { ConfigTempi, Contatori, RigaPipeline, StatoCache } from '../contratti/tempi.ts';
import type { Diagnosi } from '../contratti/lingua.ts';
import type { Esito, Evento } from '../contratti/macchina.ts';
import type { Compilato } from '../compilatore/compila.ts';
import type { VistaSistema } from '../so/vista.ts';

export type Unita = 'istruzione' | 'riga' | 'scavalca';
export type Richiesta =
  | { t: 'compila'; sorgente: string; ottimizzazioni: Opzioni }
  | { t: 'accendi'; file?: Record<string, string> }                                   // avvia il sistema operativo al posto del programma nudo
  | { t: 'azzera' }
  | { t: 'avanti'; unita: Unita }
  | { t: 'indietro'; unita: Unita }
  | { t: 'esegui'; perSecondo: number }                // istruzioni al secondo, Infinity = più che si può
  | { t: 'pausa' }
  | { t: 'ingresso'; testo: string }
  | { t: 'tempi'; config: ConfigTempi }
  | { t: 'misura'; attiva: boolean }                    // pipeline e cache sotto il sistema operativo
  | { t: 'memoria'; inizio: number }
  | { t: 'fermate'; righe: number[] }                  // righe del sorgente
  | { t: 'confronta'; sorgente: string };

export interface RigaConfronto { nome: string; ottimizzazioni: Opzioni; statiche: number; istruzioni: number; cicli: number; accessi: number; uscita: string; codice: number; finito: boolean }
export interface Variabile { nome: string; tipo: string; valore: string; luogo: string; indirizzo: number | null }
export interface Vista {
  esito: Esito; codiceUscita: number; guasto: string | null; inCorso: boolean;
  istruzioni: number; pc: number; modo: number;
  regs: number[];
  evento: Evento | null;                               // l'ultima istruzione eseguita
  uscita: string;                                      // solo i caratteri nuovi
  uscitaDaCapo: boolean;                               // vero se `uscita` è tutto il testo (dopo azzera o indietro)
  pila: { nome: string; chiamataDa: number | null }[]; // dalla più esterna
  variabili: Variabile[];
  memoria: { inizio: number; byte: Uint8Array };
  tempi: { righe: RigaPipeline[]; contatori: Contatori; cacheI: StatoCache; cacheD: StatoCache } | null;
  /** Quale codice sta girando: 'programma', oppure 'kernel' o il nome di un programma utente. */
  unita: string;
  sistema: VistaSistema | null;
}
export type Risposta =
  | { t: 'compilato'; unita: Record<string, Compilato>; sorgenti: Record<string, string> }
  | { t: 'errori'; diagnosi: Diagnosi[] }
  | { t: 'vista'; vista: Vista }
  | { t: 'file'; file: Record<string, string> }         // file dell'utente cambiati sul disco del sistema
  | { t: 'confronto'; righe: RigaConfronto[] }
  | { t: 'guastoInterno'; messaggio: string };
