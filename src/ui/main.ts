// Mette insieme l'interfaccia. Lo stato vive qui; la macchina vive nel worker e si parla solo per messaggi.
import '@fontsource-variable/recursive/full.css';
import './stile.css';
import type { Compilato } from '../compilatore/compila.ts';
import type { Opzioni } from '../contratti/ir.ts';
import { NESSUNA } from '../contratti/ir.ts';
import type { Diagnosi } from '../contratti/lingua.ts';
import type { ConfigTempi } from '../contratti/tempi.ts';
import { CONFIG_TEMPI } from '../contratti/tempi.ts';
import type { Richiesta, Risposta, Vista } from '../motore/protocollo.ts';
import { Colonne, vuoto } from './colonne.ts';
import type { Legame } from './colonne.ts';
import { h, inVista, numero } from './dom.ts';
import { ALTEZZA_RIGA, Editor } from './editor.ts';
import { ESEMPI } from './esempi.ts';
import { pannelloCache, pannelloConfronto, pannelloIstruzione, pannelloMemoria, pannelloPipeline, pannelloRegistri } from './pannelli.ts';
import { Banco } from './sistema.ts';
import { guida } from './guida.ts';
import { ESPERIMENTI } from '../esperimenti/esperimenti.ts';
import type { Azione } from '../esperimenti/tipi.ts';
import { disegnaRaggio } from './raggio.ts';
import type { Fascia } from './raggio.ts';

const worker = new Worker(new URL('../motore/worker.ts', import.meta.url), { type: 'module' });
const chiedi = (r: Richiesta) => worker.postMessage(r);

let vista: Vista | null = null, unita: Record<string, Compilato> = {}, sorgenti: Record<string, string> = {};
let errori: Diagnosi[] = [], opzioni: Opzioni = { ...NESSUNA }, puntato: Legame | null = null, uscita = '';
let sistema = false;                       // vero quando gira il sistema operativo
let mostrata = '';                         // unità di codice ora nelle lastre
// Solo la digitazione aggiorna la bozza, anche quando lo storage non è disponibile.
let bozza = leggiRicordo();
let mio = bozza ?? ESEMPI[0]!.sorgente;

function leggiRicordo(): string | null { try { return localStorage.getItem('vetro.sorgente'); } catch { return null; } }
/** I file scritti nel sistema operativo sopravvivono alla chiusura della pagina. Un dato rovinato vale come nessun dato. */
function fileRicordati(): Record<string, string> | undefined {
  try {
    const x: unknown = JSON.parse(localStorage.getItem('vetro.file') ?? 'null');
    if (x && typeof x === 'object' && Object.values(x).every(v => typeof v === 'string')) return x as Record<string, string>;
  } catch { /* nessun file */ }
  return undefined;
}
function ricorda(s: string): void { try { localStorage.setItem('vetro.sorgente', s); } catch { /* navigazione privata: pazienza */ } }

// ---- Lastre ----
let attesa = 0;
const editor = new Editor({
  cambia(testo) { mio = bozza = testo; ricorda(testo); descrivi(); clearTimeout(attesa); attesa = window.setTimeout(compila, 350); },
  fermate: righe => chiedi({ t: 'fermate', righe }),
  punta: r => punta(r === null ? null : colonne.daRiga(r)),
});
const colonne = new Colonne(l => punta(l));
const elErrori = h('div', { class: 'errori', role: 'status' });
const sceltaFunzione = h('select', { 'aria-label': 'Funzione mostrata', onchange: () => { apriFunzione(sceltaFunzione.value); ridisegna(); } });
const primaDopo = h('button', { type: 'button', class: 'piccolo', 'aria-pressed': false, onclick: () => { colonne.prima = !colonne.prima; primaDopo.setAttribute('aria-pressed', String(colonne.prima)); colonne.mostra(colonne.funzione, true); ridisegna(); } }, 'prima');
primaDopo.title = 'Mostra il codice intermedio com\'era prima delle ottimizzazioni';
const titoloSorgente = h('h2', {}, 'Sorgente');
const lastra = (classe: string, testa: (Node | null)[], corpo: Node, coda?: Node) => h('section', { class: `lastra ${classe}` }, h('header', {}, testa), corpo, coda);
const registri = pannelloRegistri(i => { apriScheda('memoria'); chiedi({ t: 'memoria', inizio: (i & ~15) >>> 0 }); }), istruzione = pannelloIstruzione();
const lastre = [
  lastra('sorgente', [titoloSorgente], editor.el, elErrori),
  lastra('albero', [h('h2', {}, 'Albero'), sceltaFunzione], colonne.albero),
  lastra('ir', [h('h2', {}, 'Intermedio'), primaDopo], colonne.ir),
  lastra('asm', [h('h2', {}, 'Assembly')], colonne.asm),
  h('section', { class: 'lastra destra' }, h('div', { class: 'scorri' }, istruzione.el, registri.el)),
];
const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
svg.setAttribute('class', 'raggio'); svg.setAttribute('aria-hidden', 'true');
const percorso = h('div', { class: 'percorso', 'data-vista': 'sorgente' }, lastre, svg);
const NOMI_VISTA = [['sorgente', 'Sorgente'], ['albero', 'Albero'], ['ir', 'Intermedio'], ['asm', 'Assembly'], ['destra', 'Registri']] as const;
const linguette = h('div', { class: 'linguette', role: 'group', 'aria-label': 'Livello mostrato' }, NOMI_VISTA.map(([v, n]) => h('button', { type: 'button', 'data-v': v, 'aria-pressed': v === 'sorgente', onclick: () => { percorso.dataset.vista = v; linguette.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); segui(); ridisegna(); } }, n)));

// ---- Schede in basso ----
let config: ConfigTempi = CONFIG_TEMPI;
const cambiaTempi = (c: ConfigTempi) => { config = c; chiedi({ t: 'tempi', config }); };
const memoria = pannelloMemoria(i => chiedi({ t: 'memoria', inizio: i }));
const nuovaPipeline = () => pannelloPipeline(config, c => cambiaTempi({ ...config, forwarding: c.forwarding, salti: c.salti }));
const nuovaCache = () => pannelloCache(config, c => cambiaTempi({ ...config, dati: c.dati, istruzioni: c.istruzioni }));
let pipeline = nuovaPipeline(), cache = nuovaCache();
const confronto = pannelloConfronto(() => chiedi({ t: 'confronta', sorgente: mio }));
const SCHEDE = { memoria: ['Memoria', () => memoria.el], pipeline: ['Pipeline', () => pipeline.el], cache: ['Cache', () => cache.el], confronto: ['Prima e dopo', () => confronto.el] } as const;
/** Un esperimento cambia la configurazione da fuori: i comandi dei pannelli vanno ricreati con i valori nuovi. */
function rifaiPannelliTempi(): void { pipeline = nuovaPipeline(); cache = nuovaCache(); }
type Scheda = keyof typeof SCHEDE;
let scheda: Scheda = 'pipeline';
const corpoScheda = h('div', { class: 'corpo-scheda', id: 'corpo-scheda', role: 'tabpanel', tabindex: 0 });
const barraSchede = h('div', { class: 'schede', role: 'tablist', 'aria-label': 'Dentro la macchina' }, (Object.keys(SCHEDE) as Scheda[]).map(k =>
  h('button', { type: 'button', role: 'tab', id: 'scheda-' + k, 'aria-controls': 'corpo-scheda', onclick: () => apriScheda(k), onkeydown: (e: KeyboardEvent) => {
    const tutte = Object.keys(SCHEDE) as Scheda[], d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) { const n = tutte[(tutte.indexOf(k) + d + tutte.length) % tutte.length]!; apriScheda(n); document.getElementById('scheda-' + n)!.focus(); }
  } }, SCHEDE[k][0])));
function apriScheda(k: Scheda): void {
  scheda = k;
  corpoScheda.replaceChildren(SCHEDE[k][1]()); corpoScheda.setAttribute('aria-labelledby', 'scheda-' + k);
  (Object.keys(SCHEDE) as Scheda[]).forEach(x => { const b = barraSchede.querySelector('#scheda-' + x)!; b.setAttribute('aria-selected', String(x === k)); b.setAttribute('tabindex', x === k ? '0' : '-1'); });
  aggiornaScheda();
}
const aggiornaScheda = () => { if (!vista) return; const c = colonne.c; ({ memoria: () => memoria.mostra(vista!, c), pipeline: () => pipeline.mostra(vista!, c), cache: () => cache.mostra(vista!, c), confronto: () => {} })[scheda](); };

const testoUscita = h('pre', { class: 'uscita', tabindex: 0, 'aria-label': 'Uscita del programma' }), stato = h('p', { class: 'stato', role: 'status' });
const ingresso = h('input', { type: 'text', 'aria-label': 'Testo da dare al programma', placeholder: 'testo da leggere con leggi_car()', autocomplete: 'off' });
const console_ = h('section', { class: 'console' }, h('h2', {}, 'Uscita'), testoUscita, stato,
  h('form', { onsubmit: (e: Event) => { e.preventDefault(); chiedi({ t: 'ingresso', testo: ingresso.value + '\n' }); ingresso.value = ''; } }, ingresso, h('button', { type: 'submit', class: 'piccolo' }, 'Invia')));

// ---- Comandi ----
const VELOCITA = [['4', '4 al secondo'], ['60', '60 al secondo'], ['2000', '2000 al secondo'], ['500000', 'mezzo milione'], ['Infinity', 'al massimo']] as const;
const velocita = h('select', { 'aria-label': 'Velocità di esecuzione', onchange: () => { if (vista?.inCorso) corri(); } }, VELOCITA.map(([v, t]) => h('option', { value: v, selected: v === '60' }, t)));
const corri = () => chiedi({ t: 'esegui', perSecondo: Number(velocita.value) });
const vai = () => { if (vista?.inCorso) chiedi({ t: 'pausa' }); else { if (finita()) chiedi({ t: 'azzera' }); corri(); } };
const finita = () => vista !== null && (vista.esito === 'spenta' || vista.esito === 'guasto');
const comando = (testo: string, tasto: string, titolo: string, f: () => void, classe = '') => h('button', { type: 'button', class: classe, title: `${titolo} (tasto ${tasto})`, 'aria-keyshortcuts': tasto, onclick: f }, testo);
const bEsegui = comando('Esegui', 'E', 'Esegue di continuo, o mette in pausa', vai, 'primario');
const bIndietro = comando('Indietro', 'B', 'Torna alla riga precedente', () => chiedi({ t: 'indietro', unita: 'riga' }));
const bIstruzione = comando('Istruzione', 'I', 'Esegue una sola istruzione macchina', () => chiedi({ t: 'avanti', unita: 'istruzione' }));
const bRiga = comando('Riga', 'R', 'Avanza di una riga, entrando nelle funzioni', () => chiedi({ t: 'avanti', unita: 'riga' }));
const bScavalca = comando('Scavalca', 'S', 'Avanza di una riga senza entrare nelle funzioni', () => chiedi({ t: 'avanti', unita: 'scavalca' }));
const bAzzera = comando('Da capo', 'A', 'Riporta la macchina all\'inizio', () => chiedi({ t: 'azzera' }));
const TASTI: Record<string, HTMLButtonElement> = { e: bEsegui, b: bIndietro, i: bIstruzione, r: bRiga, s: bScavalca, a: bAzzera };
window.addEventListener('keydown', e => {
  if (e.ctrlKey && e.key === 'Enter' || e.metaKey && e.key === 'Enter') { e.preventDefault(); compila(); corri(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input,textarea,select,[data-terminale]')) return;
  const b = TASTI[e.key.toLowerCase()];
  if (b && !b.disabled && b.offsetParent) { e.preventDefault(); b.click(); }
});
const OTT: [keyof Opzioni, string][] = [['costanti', 'costanti'], ['sottoespressioni', 'sottoespressioni'], ['codiceMorto', 'codice morto'], ['registri', 'registri']];
function caricaProgramma(sorgente: string): void {
  mio = sorgente;
  editor.fermate.clear();
  chiedi({ t: 'fermate', righe: [] });
  editor.metti(mio);
  editor.scorri.scrollTop = 0;
  descrivi();
}
const sceltaEsempio = h('select', { 'aria-label': 'Programma', onchange: () => {
  const valore = sceltaEsempio.value;
  caricaProgramma(valore === '' ? bozza ?? '' : ESEMPI[Number(valore)]!.sorgente);
  compila();
} },
  h('option', { value: '' }, 'il tuo programma'), h('option', { value: 'esperimento', hidden: true, disabled: true }, 'esperimento guidato'),
  ESEMPI.map((e, n) => h('option', { value: n }, e.nome)));
const cosa = h('p', { class: 'cosa' });
const COSA_SISTEMA = 'Kernel, shell e programmi sono scritti nel linguaggio di Vetro. Metti in pausa e avanza di una riga: le lastre seguono il kernel o il processo in esecuzione.';
const banco = new Banco(testo => { chiedi({ t: 'ingresso', testo }); if (!vista?.inCorso) corri(); });
const bModo = { programma: h('button', { type: 'button', 'aria-pressed': true, onclick: () => cambiaModo(false) }, 'Programma'), sistema: h('button', { type: 'button', 'aria-pressed': false, onclick: () => cambiaModo(true) }, 'Sistema operativo') };
function cambiaModo(si: boolean): void {
  if (si === sistema) return;
  sistema = si;
  bModo.programma.setAttribute('aria-pressed', String(!si)); bModo.sistema.setAttribute('aria-pressed', String(si));
  document.body.classList.toggle('modo-sistema', si);
  errori = []; elErrori.replaceChildren(); mostrata = ''; uscita = ''; vista = null;
  editor.fermate.clear(); chiedi({ t: 'fermate', righe: [] });
  velocita.value = si ? 'Infinity' : '60';
  mostraMisura(false);
  if (si) { cosa.textContent = COSA_SISTEMA; chiedi({ t: 'accendi', file: fileRicordati() }); corri(); }
  else { descrivi(); editor.metti(mio); compila(); }
}
const bMisura = h('button', { type: 'button', class: 'misura', 'aria-pressed': false, title: 'Misura pipeline e cache mentre gira il sistema operativo: circa venti volte più lento', onclick: () => { const si = bMisura.getAttribute('aria-pressed') !== 'true'; chiedi({ t: 'misura', attiva: si }); mostraMisura(si); } }, 'Pipeline e cache');
/** Sotto il sistema operativo lo spazio in basso ospita o le lastre del codice o i pannelli delle misure. */
function mostraMisura(si: boolean): void {
  bMisura.setAttribute('aria-pressed', String(si)); document.body.classList.toggle('con-misura', si);
  if (sistema && scheda === 'confronto') apriScheda('pipeline'); else aggiornaScheda();
  ridisegna();
}
function agisci(a: Azione): void {
  if (a.k === 'comando') {
    cambiaModo(true);
    if (a.misura) { cambiaTempi(CONFIG_TEMPI); rifaiPannelliTempi(); chiedi({ t: 'misura', attiva: true }); apriScheda(a.misura); mostraMisura(true); }
    chiedi({ t: 'ingresso', testo: a.testo === '\x03' ? a.testo : a.testo + '\n' });
    corri(); return;
  }
  cambiaModo(false);
  caricaProgramma(a.sorgente);
  opzioni = { ...NESSUNA, ...a.ottimizzazioni };
  document.querySelectorAll<HTMLInputElement>('.ottimizza input').forEach((x, n) => { x.checked = opzioni[OTT[n]![0]]; });
  cambiaTempi({ ...CONFIG_TEMPI, ...a.tempi }); rifaiPannelliTempi();
  apriScheda(a.scheda); compila();
  if (a.scheda === 'confronto') confronto.avvia(); else { velocita.value = 'Infinity'; corri(); }
}
const elGuida = guida(ESPERIMENTI, agisci, () => mostraGuida(false));
const bGuida = h('button', { type: 'button', 'aria-pressed': false, onclick: () => mostraGuida(bGuida.getAttribute('aria-pressed') !== 'true') }, 'Esperimenti');
function mostraGuida(si: boolean): void { bGuida.setAttribute('aria-pressed', String(si)); document.body.classList.toggle('con-guida', si); ridisegna(); if (!si) bGuida.focus(); }
const barra = h('header', { class: 'barra' }, h('h1', {}, 'Vetro'), h('div', { class: 'comandi modi', role: 'group', 'aria-label': 'Cosa far girare' }, bModo.programma, bModo.sistema, bGuida), sceltaEsempio,
  h('div', { class: 'comandi principali', role: 'group', 'aria-label': 'Esecuzione' }, bIndietro, bIstruzione, bRiga, bScavalca, bEsegui, velocita, bAzzera, bMisura), cosa,
  h('fieldset', { class: 'ottimizza' }, h('legend', {}, 'Ottimizza'), OTT.map(([k, t]) => h('label', {}, h('input', { type: 'checkbox', onchange: (e: Event) => { opzioni = { ...opzioni, [k]: (e.target as HTMLInputElement).checked }; compila(); } }), t))));

document.getElementById('app')!.append(barra, h('div', { class: 'piano' }, elGuida, h('main', {}, banco.el, linguette, percorso, h('div', { class: 'sotto' }, h('div', { class: 'cassetto' }, barraSchede, corpoScheda), console_))));

// ---- Aggiornamenti ----
/** Dice che programma è aperto e che cosa ha di interessante. */
function descrivi(): void {
  const n = ESEMPI.findIndex(e => e.sorgente === mio);
  // Un esperimento fuori catalogo non deve occupare la voce che ripristina la bozza.
  if (n < 0 && mio !== (bozza ?? '')) sceltaEsempio.value = 'esperimento';
  else sceltaEsempio.value = n < 0 ? '' : String(n);
  cosa.textContent = ESEMPI[n]?.cosa ?? 'Scrivi: ogni modifica viene ricompilata da sola.';
}
function compila(): void { clearTimeout(attesa); if (sistema) return; chiedi({ t: 'compila', sorgente: mio, ottimizzazioni: opzioni }); }

function mettiUnita(nome: string): void {
  if (mostrata === nome || !unita[nome]) return;
  mostrata = nome; colonne.metti(unita[nome]);
  titoloSorgente.textContent = nome === 'programma' ? 'Sorgente' : nome;
  if (sistema || editor.testo !== sorgenti[nome]) editor.metti(sorgenti[nome] ?? '', sistema);
  sceltaFunzione.replaceChildren(...colonne.nomi().map(n => h('option', { value: n }, n)));
}
/** Apre una funzione in tutte le lastre, sorgente compreso. */
function apriFunzione(nome: string): void {
  colonne.mostra(nome); sceltaFunzione.value = colonne.funzione;
  const d = colonne.c?.albero.dichiarazioni.find(x => x.k === 'funzione' && x.nome === nome);
  if (d && document.activeElement !== editor.area) editor.mostra(d.pos.riga);
}
function punta(l: Legame | null): void { puntato = l; ridisegna(); }

let richiesto = 0;
/** Tutto il disegno dipendente dalla posizione avviene una volta per fotogramma. */
function ridisegna(): void { richiesto ||= requestAnimationFrame(() => { richiesto = 0; disegna(); }); }

function attuale(): Legame {
  const r = vista && !finita() && !(sistema && vista.inCorso) ? colonne.asmA(vista.pc) : null;
  return r === null ? vuoto() : colonne.daAsm(r);
}
function disegna(): void {
  percorso.classList.toggle('spento', errori.length > 0);
  const ora = errori.length ? vuoto() : attuale(), l = puntato ?? ora;
  const accesi = colonne.accendi(ora, 'attiva'), indicati = colonne.accendi(puntato ?? vuoto(), 'puntata');
  editor.segna(ora.righe, puntato?.righe ?? [], errori);
  const [nodi, ir, asm] = puntato ? indicati : accesi;
  const fascia = (n: number, el: HTMLElement[]): Fascia[] => el.map(e => ({ r: e.getBoundingClientRect(), pannello: lastre[n]!.getBoundingClientRect() }));
  const righe = [...l.righe].flatMap(r => { const q = editor.rettangolo(r); return q ? [{ r: q, pannello: lastre[0]!.getBoundingClientRect() }] : []; });
  // Il raggio arriva al registro solo se è quello scritto dall'istruzione appena eseguita.
  const reg = !puntato && vista?.evento?.reg;
  disegnaRaggio(svg, innerWidth <= 900 ? [] : [righe, fascia(1, nodi), fascia(2, ir), fascia(3, asm), reg ? fascia(4, [registri.cella(reg.n)]) : []]
    .filter((_, n) => lastre[n]!.offsetParent)); // una lastra nascosta dal layout non interrompe il raggio
}
/** Porta in vista, in ogni lastra, il punto in cui è la macchina. */
function segui(): void {
  // Al massimo della velocità il sistema cambia processo centinaia di volte tra un fotogramma e l'altro: seguirlo sarebbe solo sfarfallio.
  if (sistema && vista?.inCorso) return;
  // All'istante zero si lascia in vista main: _start è solo la chiamata che lo avvia.
  if (!vista || finita() || vista.istruzioni === 0) return;
  const f = colonne.funzioneA(vista.pc);
  if (f !== colonne.funzione) { colonne.mostra(f); sceltaFunzione.value = f; }
  const l = attuale(), [n, i, a] = colonne.accendi(l, 'attiva');
  const r = [...l.righe][0]; if (r && document.activeElement !== editor.area) editor.mostra(r);
  inVista(colonne.albero, n[0]); inVista(colonne.ir, i[0]); inVista(colonne.asm, a[0]);
}
for (const e of [editor.scorri, colonne.albero, colonne.ir, colonne.asm, lastre[4]!.firstElementChild as HTMLElement]) e.addEventListener('scroll', ridisegna, { passive: true });
addEventListener('resize', ridisegna);

function mostraStato(v: Vista): void {
  bEsegui.textContent = v.inCorso ? 'Pausa' : finita() ? 'Riesegui' : 'Esegui';
  for (const b of [bIstruzione, bRiga, bScavalca]) b.disabled = finita();
  bIndietro.disabled = v.istruzioni === 0;
  stato.textContent = v.guasto ? `Fermata: ${v.guasto}` : v.esito === 'spenta' ? `Terminato con codice ${v.codiceUscita} dopo ${numero(v.istruzioni)} istruzioni.` : v.istruzioni ? `${numero(v.istruzioni)} istruzioni eseguite.` : 'Pronto alla prima istruzione.';
  stato.classList.toggle('guasto', v.guasto !== null);
}

worker.onmessage = ({ data: r }: MessageEvent<Risposta>) => {
  switch (r.t) {
    case 'compilato': {
      if (sistema !== ('kernel' in r.unita)) return;
      unita = r.unita; sorgenti = r.sorgenti; errori = []; elErrori.replaceChildren();
      const f = colonne.funzione; mostrata = ''; mettiUnita(Object.keys(unita)[0]!);
      apriFunzione(colonne.nomi().includes(f) ? f : sistema ? 'trap_kernel' : 'main');
      confronto.vecchio(); break;
    }
    case 'errori':
      errori = r.diagnosi; vista = null; puntato = null; colonne.metti(null); mostrata = ''; uscita = testoUscita.textContent = '';
      stato.textContent = r.diagnosi.length === 1 ? 'C\'è un errore da correggere nel sorgente.' : `Ci sono ${r.diagnosi.length} errori da correggere nel sorgente.`;
      elErrori.replaceChildren(...r.diagnosi.map(d => h('button', { type: 'button', onclick: () => { editor.area.focus(); editor.area.setSelectionRange(d.pos.inizio, d.pos.fine); editor.mostra(d.pos.riga); } },
        h('b', {}, `Riga ${d.pos.riga}`), h('span', {}, d.messaggio), d.suggerimento ? h('small', {}, d.suggerimento) : null)));
      for (const b of [bIstruzione, bRiga, bScavalca, bIndietro]) b.disabled = true;
      ridisegna(); break;
    case 'vista':
      if (errori.length || sistema !== (r.vista.sistema !== null)) return; // risposta di un modo appena lasciato
      vista = r.vista;
      if (vista.uscitaDaCapo) uscita = '';
      if (vista.uscita || vista.uscitaDaCapo) { uscita = (uscita + vista.uscita).slice(-60_000); testoUscita.textContent = uscita; testoUscita.scrollTop = testoUscita.scrollHeight; if (sistema) banco.scrivi(uscita); }
      if (sistema) banco.mostra(vista);
      if (!sistema || !vista.inCorso) mettiUnita(vista.unita);
      registri.mostra(vista, colonne.c); istruzione.mostra(vista, colonne.c); aggiornaScheda(); mostraStato(vista);
      segui(); ridisegna(); break;
    case 'file': try { localStorage.setItem('vetro.file', JSON.stringify(r.file)); } catch { /* senza spazio o in navigazione privata il disco vive finché resta aperta la pagina */ } break;
    case 'confronto': confronto.metti(r.righe); break;
    case 'guastoInterno': stato.textContent = `Errore interno di Vetro: ${r.messaggio}`; stato.classList.add('guasto'); confronto.vecchio(); break;
  }
};

document.documentElement.style.setProperty('--riga', ALTEZZA_RIGA + 'px');
descrivi();
apriScheda(scheda); editor.metti(mio); compila();
