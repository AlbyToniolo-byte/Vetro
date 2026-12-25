// Confronto tra esecutori: interprete dell'albero, compilato senza ottimizzazioni, compilato con tutte.
// Ogni esecutore è un'implementazione indipendente della stessa semantica (CONTRATTI.md): se due danno esiti
// diversi, uno dei due sbaglia. L'interprete dell'albero fa da riferimento.
import { analizza } from '../../src/linguaggio/parser.ts';
import { controlla } from '../../src/linguaggio/tipi.ts';
import { interpreta } from '../../src/linguaggio/interprete.ts';
import { compila } from '../../src/compilatore/compila.ts';
import { Macchina } from '../../src/cpu/macchina.ts';
import { ambienteNudo } from '../../src/motore/ambiente.ts';
import { NESSUNA, TUTTE } from '../../src/contratti/ir.ts';
import type { Opzioni } from '../../src/contratti/ir.ts';

export interface Esito { nome: string; uscita: string; codice: number; stato: string; passi?: number }

/** Limiti generosi: un programma del generatore sta molto sotto. Superarli vuol dire guasto del generatore o un ciclo infinito. */
const PASSI_ALBERO = 2_000_000;
const ISTRUZIONI_MACCHINA = 10_000_000;

/** Interprete dell'albero: l'oracolo. Un errore di parse o di tipo diventa uno stato, non un'eccezione. */
function eseguiAlbero(sorgente: string): Esito {
  try {
    const r = interpreta(controlla(analizza(sorgente)), { maxPassi: PASSI_ALBERO });
    return { nome: 'albero', uscita: r.uscita, codice: r.codice, stato: r.stato, passi: r.passi };
  } catch (e) {
    return { nome: 'albero', uscita: '', codice: 0, stato: `errore: ${(e as Error).message}` };
  }
}

/** Compila con le ottimizzazioni date ed esegue sulla macchina nuda. `ambiente` serve ai test che alterano l'ospite. */
export function eseguiCompilato(sorgente: string, opz: Opzioni, nome: string, ambiente = ambienteNudo): Esito {
  let m: Macchina;
  try {
    const c = compila(sorgente, { ottimizzazioni: opz });
    m = new Macchina();
    m.ambiente = ambiente;
    m.carica(c.programma);
  } catch (e) {
    return { nome, uscita: '', codice: 0, stato: `errore: ${(e as Error).message}` };
  }
  m.esegui(ISTRUZIONI_MACCHINA);
  const stato = m.esito === 'spenta' ? 'finito' : m.esito === 'guasto' ? 'errore' : 'troppi passi';
  return { nome, uscita: m.prendiUscita(), codice: m.codiceUscita, stato, passi: m.istruzioni };
}

export function eseguiTre(sorgente: string): Esito[] {
  return [
    eseguiAlbero(sorgente),
    eseguiCompilato(sorgente, NESSUNA, 'compilato senza ottimizzazioni'),
    eseguiCompilato(sorgente, TUTTE, 'compilato con tutte'),
  ];
}

/** Confronta ogni esito con il primo. Il primo è il riferimento: se non è finito, il programma non è valido. */
export function confrontaEsiti(esiti: Esito[]): string | null {
  const rif = esiti[0]!;
  if (rif.stato !== 'finito') return `NON VALIDO: ${rif.nome} ha dato «${rif.stato}» ${rif.stato.startsWith('errore') ? '' : '(passi o trappole)'}`.trim();
  for (const e of esiti.slice(1)) {
    if (e.stato !== 'finito') return `${e.nome}: stato «${e.stato}», atteso «finito» come ${rif.nome}`;
    if (e.uscita !== rif.uscita || e.codice !== rif.codice) {
      return `${e.nome} diverge da ${rif.nome}: uscita attesa ${JSON.stringify(rif.uscita)} codice ${rif.codice}, ottenuta ${JSON.stringify(e.uscita)} codice ${e.codice}`;
    }
  }
  return null;
}

const NOMI_OPZ = ['costanti', 'sottoespressioni', 'codiceMorto', 'registri'] as const;
const testoOpz = (o: Opzioni): string => NOMI_OPZ.filter(k => o[k]).join('+') || 'nessuna';

/**
 * Ogni passata da sola, più una combinazione casuale. Il caso si ricava dal testo del sorgente con un hash:
 * così lo stesso programma viene sempre confrontato con la stessa combinazione, senza passare il seme.
 */
function combinazioniPredefinite(sorgente: string): Opzioni[] {
  const singole = NOMI_OPZ.map(k => ({ ...NESSUNA, [k]: true }) as Opzioni);
  let h = 2166136261;
  for (let i = 0; i < sorgente.length; i++) h = Math.imul(h ^ sorgente.charCodeAt(i), 16777619);
  const bit = (n: number) => ((h >>> n) & 1) === 1;
  const casuale: Opzioni = { costanti: bit(0), sottoespressioni: bit(1), codiceMorto: bit(2), registri: bit(3) };
  return [...singole, casuale];
}

/**
 * Descrive la prima differenza tra gli esecutori, o null se concordano tutti.
 * Un risultato che inizia con «NON VALIDO» segnala un programma che il generatore non doveva produrre.
 */
export function divergenza(sorgente: string, combinazioni?: Opzioni[]): string | null {
  const esiti = eseguiTre(sorgente);
  const base = confrontaEsiti(esiti);
  if (base !== null) return base;
  for (const o of combinazioni ?? combinazioniPredefinite(sorgente)) {
    const e = eseguiCompilato(sorgente, o, `compilato [${testoOpz(o)}]`);
    const d = confrontaEsiti([esiti[0]!, e]);
    if (d !== null) return d;
  }
  return null;
}
