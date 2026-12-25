// Il worker tiene la macchina fuori dal thread dell'interfaccia, così un ciclo infinito non la blocca.
import { compila } from '../compilatore/compila.ts';
import { ErroreSorgente } from '../contratti/lingua.ts';
import type { Diagnosi } from '../contratti/lingua.ts';
import { CONFIG_TEMPI } from '../contratti/tempi.ts';
import { confronta, Motore } from './motore.ts';
import type { Richiesta, Risposta } from './protocollo.ts';

let motore: Motore | null = null;
let config = CONFIG_TEMPI;
let corsa = 0;           // cambia a ogni comando: una corsa vecchia si accorge di essere superata
let righeFermate: number[] = [];
const manda = (r: Risposta) => postMessage(r);
const mostra = (inCorso = false) => { if (motore) manda({ t: 'vista', vista: motore.vista(inCorso) }); };

function corri(perSecondo: number): void {
  const mia = ++corsa;
  let ultima = performance.now(), credito = 1;
  const giro = () => {
    if (mia !== corsa || !motore) return;
    const ora = performance.now();
    credito += (ora - ultima) / 1000 * perSecondo; ultima = ora;
    const n = Math.floor(credito); credito -= n;
    const continua = n === 0 || motore.esegui(25, perSecondo === Infinity ? Infinity : n);
    if (perSecondo === Infinity) credito = 0;
    if (!continua) corsa++;
    if (n || !continua) mostra(continua);
    // In attesa di un tasto non c'è fretta: si lascia riposare il processore del Mac.
    if (continua) setTimeout(giro, motore.m.esito === 'attesa' ? 15 : perSecondo === Infinity ? 0 : Math.min(200, Math.max(16, 1000 / perSecondo)));
  };
  giro();
}
const guastoInterno = (e: unknown): Diagnosi[] => [{ messaggio: e instanceof Error ? e.message : String(e), pos: { riga: 1, col: 1, inizio: 0, fine: 0 } }];

// Accendere il sistema richiede un import asincrono: senza questa coda, i comandi arrivati nel frattempo andrebbero al motore vecchio.
let coda: Promise<void> = Promise.resolve();
onmessage = ({ data }: MessageEvent<Richiesta>) => { coda = coda.then(() => gestisci(data)); };

async function gestisci(r: Richiesta): Promise<void> {
  try {
    switch (r.t) {
      case 'compila': {
        corsa++;
        try {
          const programma = compila(r.sorgente, { ottimizzazioni: r.ottimizzazioni });
          motore = new Motore({ programma }, config);
          motore.mettiFermate(righeFermate);
          manda({ t: 'compilato', unita: { programma }, sorgenti: { programma: r.sorgente } });
          mostra();
        } catch (e) { motore = null; manda({ t: 'errori', diagnosi: e instanceof ErroreSorgente ? e.diagnosi : guastoInterno(e) }); }
        break;
      }
      case 'accendi': {
        corsa++;
        const { MotoreSistema } = await import('../so/motore-sistema.ts');
        const s = MotoreSistema.accendi();
        motore = s; manda({ t: 'compilato', unita: s.unita, sorgenti: s.sorgenti }); mostra(); break;
      }
      case 'azzera': corsa++; motore?.azzera(); mostra(); break;
      case 'avanti': corsa++; motore?.avanti(r.unita); mostra(); break;
      case 'indietro': corsa++; motore?.indietro(r.unita); mostra(); break;
      case 'esegui': corri(r.perSecondo); break;
      case 'pausa': corsa++; mostra(); break;
      case 'ingresso': motore?.ingresso(r.testo); break;
      case 'tempi': config = r.config; if (motore) { corsa++; motore.imposta(config); mostra(); } break;
      case 'memoria': if (motore) { motore.memoria = r.inizio; mostra(false); } break;
      case 'fermate': righeFermate = r.righe; motore?.mettiFermate(r.righe); break;
      case 'confronta': manda({ t: 'confronto', righe: confronta(r.sorgente, config) }); break;
    }
  } catch (e) { corsa++; manda({ t: 'guastoInterno', messaggio: e instanceof Error ? e.message : String(e) }); }
}
