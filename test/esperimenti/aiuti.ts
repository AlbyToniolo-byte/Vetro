// Esegue i passi di un esperimento come li eseguirebbe il pannello: stesso sorgente, stessa configurazione, stessa scheda.
import assert from 'node:assert/strict';
import type { Azione, Esperimento } from '../../src/esperimenti/tipi.ts';
import { compila } from '../../src/compilatore/compila.ts';
import { NESSUNA } from '../../src/contratti/ir.ts';
import { CONFIG_TEMPI } from '../../src/contratti/tempi.ts';
import type { ConfigTempi, Contatori, StatoCache } from '../../src/contratti/tempi.ts';
import { confronta, Motore } from '../../src/motore/motore.ts';
import type { RigaConfronto, Vista } from '../../src/motore/protocollo.ts';
import { MotoreSistema } from '../../src/so/motore-sistema.ts';
import type { VistaSistema } from '../../src/so/vista.ts';

export type Programma = Extract<Azione, { k: 'programma' }>;
export interface Misura {
  uscita: string; codice: number; istruzioni: number; cicli: number;
  stalli: Contatori['stalli']; salti: number; sbagliati: number;
  cacheD: StatoCache; cacheI: StatoCache;
}
export interface PassoEseguito { azione: Azione; misura?: Misura; righe?: RigaConfronto[]; uscita?: string; sistema?: VistaSistema; tempi?: NonNullable<Vista['tempi']> }

/** Un programma singolo, eseguito fino in fondo con la configurazione del passo. */
export function eseguiProgramma(a: Programma): Misura & { righe?: RigaConfronto[] } {
  const config: ConfigTempi = { ...CONFIG_TEMPI, ...a.tempi };
  if (a.scheda === 'confronto') {
    return { uscita: '', codice: 0, istruzioni: 0, cicli: 0, stalli: {} as Contatori['stalli'], salti: 0, sbagliati: 0,
      cacheD: {} as StatoCache, cacheI: {} as StatoCache, righe: confronta(a.sorgente, config) };
  }
  const c = compila(a.sorgente, { ottimizzazioni: { ...NESSUNA, ...a.ottimizzazioni } });
  const m = new Motore({ programma: c }, config);
  for (let giri = 0; m.esegui(1000) && giri < 10_000; giri++) { /* finché il programma gira */ }
  const v = m.vista(false), t = v.tempi!;
  assert.equal(v.esito, 'spenta', 'il programma deve finire');
  assert.equal(v.guasto, null);
  return { uscita: v.uscita, codice: v.codiceUscita, istruzioni: v.istruzioni, cicli: t.contatori.cicli, stalli: t.contatori.stalli,
    salti: t.contatori.salti, sbagliati: t.contatori.saltiSbagliati, cacheD: t.cacheD, cacheI: t.cacheI };
}

const FERMI = [4, 5, 6, 7]; // su un semaforo, attende un figlio, attende un tasto, zombie

/** Scrive una riga nella shell (o Ctrl+C) e lascia girare finché nessuno può più andare avanti da solo. */
export function passoShell(s: MotoreSistema, riga: string): string {
  s.m.prendiUscita();
  s.ingresso(riga);
  for (let calma = 0, giri = 0; calma < 3 && s.viva; giri++) {
    assert.ok(giri < 20_000, `il comando ${JSON.stringify(riga)} non finisce`);
    s.esegui(100_000, 100_000);
    calma = s.m.esito === 'attesa' && s.sistema().processi.every(p => FERMI.includes(p.stato)) ? calma + 1 : 0;
  }
  assert.equal(s.m.guasto, null);
  return s.m.prendiUscita();
}

/** Tutti i passi di un esperimento del sistema operativo, dallo stesso avvio che usa il pannello. */
export function eseguiSistema(e: Esperimento): PassoEseguito[] {
  const s = MotoreSistema.accendi();
  passoShell(s, ''); // il prompt iniziale
  return e.passi.map(p => {
    // Come il pannello: la riga arriva senza a capo, che si aggiunge qui; Ctrl+C va così com'è.
    if (p.azione.k === 'comando' && p.azione.misura) s.misura(true);
    const uscita = p.azione.k === 'comando' ? passoShell(s, p.azione.testo === '\x03' ? p.azione.testo : p.azione.testo + '\n') : undefined;
    const t = s.vista(false).tempi;
    return { azione: p.azione, uscita, sistema: s.sistema(), ...(t && { tempi: structuredClone(t) }) };
  });
}

/** Tutti i passi di un esperimento di architettura o di algoritmi. */
export function eseguiArchitettura(e: Esperimento): PassoEseguito[] {
  return e.passi.map(p => {
    assert.equal(p.azione.k, 'programma', `${e.id}: i passi di architettura sono programmi`);
    const r = eseguiProgramma(p.azione as Programma);
    return { azione: p.azione, misura: r, righe: r.righe };
  });
}

/** Vero se il misurato sta entro la tolleranza relativa dall'atteso: è la promessa fatta in «guarda». */
export function vicino(atteso: number, misurato: number, tolleranza = 0.1): boolean {
  return Math.abs(misurato - atteso) <= tolleranza * Math.abs(atteso);
}
