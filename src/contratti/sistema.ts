// Chiamate di sistema. Valgono per tutti e tre gli esecutori: numero in a7, argomenti in a0-a2, risultato in a0.
// Un programma «nudo» (senza sistema operativo) può usare solo quelle con nudo = true, servite dall'ospite.
import { INT, CHAR, VOID, punt } from './lingua.ts';
import type { Tipo } from './lingua.ts';

export interface ChiamataSistema { nome: string; numero: number; parametri: Tipo[]; ritorno: Tipo; nudo: boolean; descrizione: string }
const c = (nome: string, numero: number, parametri: Tipo[], ritorno: Tipo, nudo: boolean, descrizione: string): ChiamataSistema =>
  ({ nome, numero, parametri, ritorno, nudo, descrizione });

export const CHIAMATE: ChiamataSistema[] = [
  c('esci', 1, [INT], VOID, true, 'termina il processo con un codice'),
  c('stampa', 2, [INT], VOID, true, 'scrive un intero in decimale, senza andare a capo'),
  c('stampa_car', 3, [INT], VOID, true, 'scrive un carattere (byte basso)'),
  c('stampa_testo', 4, [punt(CHAR)], VOID, true, 'scrive una stringa terminata da zero'),
  c('leggi_car', 5, [], INT, true, 'legge un carattere dalla console, -1 se è finita'),
  c('fork', 10, [], INT, false, 'duplica il processo: 0 nel figlio, pid nel padre, -1 se fallisce'),
  c('esegui', 11, [punt(CHAR), punt(CHAR)], INT, false, 'sostituisce il programma con quello nel file; il secondo testo è l\'argomento'),
  c('attendi', 12, [punt(INT)], INT, false, 'attende la fine di un figlio, ne scrive il codice e restituisce il pid'),
  c('cedi', 13, [], VOID, false, 'lascia il processore'),
  c('dormi', 14, [INT], VOID, false, 'dorme per un numero di scatti del timer'),
  c('pid', 15, [], INT, false, 'pid del processo'),
  c('argomento', 16, [punt(CHAR), INT], INT, false, 'copia l\'argomento della riga di comando'),
  c('priorita', 17, [INT], INT, false, 'imposta la propria priorità (0 massima, 3 minima)'),
  c('tempo', 18, [], INT, false, 'scatti del timer dall\'avvio'),
  c('termina', 19, [INT], INT, false, 'termina un altro processo'),
  c('sem_crea', 20, [INT], INT, false, 'crea un semaforo con quel valore iniziale'),
  c('sem_giu', 21, [INT], INT, false, 'P: attende finché è positivo, poi lo decrementa'),
  c('sem_su', 22, [INT], INT, false, 'V: incrementa e sveglia chi attende'),
  c('condivisa', 23, [], punt(INT), false, 'pagina di memoria condivisa ereditata dai figli'),
  c('cresci', 24, [INT], punt(CHAR), false, 'allarga lo heap e restituisce l\'inizio del nuovo tratto (pagine assegnate al primo uso)'),
  c('apri', 30, [punt(CHAR), INT], INT, false, 'apre un file: 0 legge, 1 scrive da capo, 2 aggiunge; -1 se fallisce'),
  c('leggi', 31, [INT, punt(CHAR), INT], INT, false, 'legge byte da un file aperto'),
  c('scrivi', 32, [INT, punt(CHAR), INT], INT, false, 'scrive byte su un file aperto'),
  c('chiudi', 33, [INT], INT, false, 'chiude un file'),
  c('cancella', 34, [punt(CHAR)], INT, false, 'cancella un file'),
  c('elenca', 35, [INT, punt(CHAR)], INT, false, 'nome del file numero i della directory; restituisce la dimensione, -1 se la voce è vuota, -2 alla fine'),
  c('processo', 36, [INT, punt(INT)], INT, false, 'dati della voce i della tabella dei processi: pid, padre, stato, priorità, scatti usati, page fault'),
  c('politica', 37, [INT], INT, false, 'politica di scheduling: 0 a turno, 1 a priorità, 2 a priorità con ereditarietà'),
];
export const CHIAMATA_PER_NOME = new Map(CHIAMATE.map(x => [x.nome, x]));
export const CHIAMATA_PER_NUMERO = new Map(CHIAMATE.map(x => [x.numero, x]));
