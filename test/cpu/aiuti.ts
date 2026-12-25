// Aiuti comuni ai test della CPU: assemblare, eseguire fino all'uscita, leggere i risultati.
// Non è un test (il nome non finisce in .test.ts), serve solo agli altri file.
import { assembla } from '../../src/cpu/assembler.ts';
import { Macchina } from '../../src/cpu/macchina.ts';
import type { Programma } from '../../src/contratti/macchina.ts';

/** Coda che fa uscire il programma con a0 come codice (a7 = 1, la chiamata «esci»). */
export const USCITA = '\nli a7, 1\necall\n';
/** Registra a0 nell'elenco di chi esegue (a7 = 2): serve a leggere molti risultati in un solo programma. */
export const REC = 'li a7, 2\necall\n';

/** Ambiente di prova: esci su a7 = 1, registra a0 su a7 = 2. */
export function ambienteBase(registrati: number[]): (m: Macchina) => void {
  return (m: Macchina): void => {
    if (m.regs[17] === 1) m.spegni(m.regs[10]);
    else if (m.regs[17] === 2) registrati.push(m.regs[10]);
  };
}

/** Assembla il corpo con la coda di uscita, lo carica ed esegue fino alla fine. */
export function avvia(corpo: string, registrati: number[] = []): Macchina {
  const m = new Macchina();
  m.ambiente = ambienteBase(registrati);
  // Il corpo può contenere dati (.data): la coda va riportata in .text, altrimenti verrebbe eseguita come dato.
  m.carica(assembla(corpo + '\n.text\n' + USCITA));
  m.esegui(10_000_000);
  if (m.esito !== 'spenta') {
    throw new Error(`esito inatteso: ${m.esito} ${JSON.stringify(m.guasto)}`);
  }
  return m;
}

/** Valore di un registro come intero con segno (come lo legge il programma). */
export function reg(m: Macchina, n: number): number {
  return m.regs[n];
}

/** Programma assemblato senza coda, per i test che lo caricano a mano. */
export function assemblaCorpo(corpo: string, base?: number): Programma {
  return assembla(corpo, base === undefined ? {} : { base });
}
