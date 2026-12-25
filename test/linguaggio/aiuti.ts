// Funzioni di supporto per i test del linguaggio: compilare, eseguire, raccogliere gli errori.
import { analizza } from '../../src/linguaggio/parser.ts';
import { controlla } from '../../src/linguaggio/tipi.ts';
import { interpreta } from '../../src/linguaggio/interprete.ts';
import type { EsitoInterprete } from '../../src/linguaggio/interprete.ts';
import { ErroreSorgente } from '../../src/contratti/lingua.ts';
import type { AlberoTipato, Diagnosi } from '../../src/contratti/lingua.ts';

export function compila(src: string): AlberoTipato {
  return controlla(analizza(src));
}

export function esegui(src: string, opz: { ingresso?: string; maxPassi?: number } = {}): EsitoInterprete {
  return interpreta(compila(src), opz);
}

/** Output di un programma che deve finire normalmente: fallisce il test se non è 'finito'. */
export function uscita(src: string, ingresso?: string): string {
  const e = esegui(src, { ingresso });
  if (e.stato !== 'finito') throw new Error(`stato ${e.stato}: ${e.errore ?? ''} a ${JSON.stringify(e.pos)}`);
  return e.uscita;
}

/** Valore di un'espressione stampato da un main minimo. */
export function valore(espr: string, decl = ''): string {
  return uscita(`${decl}\nint main() { stampa(${espr}); return 0; }`);
}

/** Corpo di main: utile per le sequenze di istruzioni. */
export function main(corpo: string, globali = ''): string {
  return `${globali}\nint main() {\n${corpo}\n}`;
}

/** Tutti gli errori di lessico, sintassi o tipi di un sorgente (vuoto se il sorgente è corretto). */
export function errori(src: string): Diagnosi[] {
  try {
    compila(src);
  } catch (e) {
    if (e instanceof ErroreSorgente) return e.diagnosi;
    throw e;
  }
  return [];
}

/** Restituisce il primo errore, o lancia se non ce ne sono. */
export function primoErrore(src: string): Diagnosi {
  const d = errori(src);
  if (d.length === 0) throw new Error('nessun errore: ci si aspettava un errore');
  return d[0];
}
