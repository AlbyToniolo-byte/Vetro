// Il banco del sistema operativo: terminale, processi, semafori, riquadri di memoria e tabella delle pagine.
import type { Vista } from '../motore/protocollo.ts';
import type { VistaSistema } from '../so/vista.ts';
import { esa, h, numero } from './dom.ts';

export const STATI = ['', 'pronto', 'in corso', 'dorme', 'su un semaforo', 'attende un figlio', 'attende un tasto', 'zombie'];
export const POLITICHE = ['a turno', 'a priorità', 'a priorità, con ereditarietà'];
/** L'angolo aureo tiene lontani i colori di processi vicini. */
const colore = (i: number) => `hsl(${(150 + i * 137.5) % 360} 52% 56%)`;
const SCORCIATOIE = ['ls', 'ps', 'pagine', 'turni', 'corsa', 'filosofi', 'inversione', 'produttore'];

/** Se i processi si aspettano in cerchio, restituisce il cerchio. */
export function trovaStallo(s: VistaSistema): number[] | null {
  const aspetta = new Map<number, number>();
  for (const q of s.semafori) if (q.possessore >= 0) for (const p of q.coda) aspetta.set(p, q.possessore);
  for (const inizio of aspetta.keys()) {
    const via: number[] = [];
    for (let p: number | undefined = inizio; p !== undefined; p = aspetta.get(p)) {
      const k = via.indexOf(p);
      if (k >= 0) return via.slice(k);
      via.push(p);
    }
  }
  return null;
}

export class Banco {
  private schermo = h('pre', { class: 'schermo', tabindex: 0, role: 'log', 'aria-label': 'Terminale di Vetro' });
  private campo = h('input', { type: 'text', 'aria-label': 'Comando per la shell', placeholder: 'scrivi un comando, per esempio ls', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  private processi = h('tbody', {});
  private semafori = h('div', { class: 'semafori' });
  private stallo = h('p', { class: 'stallo', role: 'status' });
  private storia = h('canvas', { width: 640, height: 26, role: 'img' });
  private riquadri = h('canvas', { width: 600, height: 160, role: 'img' });
  private pagine = h('div', { class: 'pagine' });
  private titoloPagine = h('h3', {});
  private riassunto = h('p', { class: 'nota' });
  private politica = h('span', { class: 'nota' });
  private storico: string[] = [];
  private pos = 0;
  readonly el: HTMLElement;

  constructor(manda: (testo: string) => void) {
    const invia = (t: string) => { if (t) this.storico.push(t); this.pos = this.storico.length; manda(t + '\n'); };
    this.campo.addEventListener('keydown', e => {
      if (e.ctrlKey && e.key === 'c' && this.campo.selectionStart === this.campo.selectionEnd) { e.preventDefault(); manda('\x03'); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); this.pos = Math.max(0, Math.min(this.storico.length, this.pos + (e.key === 'ArrowUp' ? -1 : 1))); this.campo.value = this.storico[this.pos] ?? ''; }
    });
    this.el = h('div', { class: 'banco' },
      h('section', { class: 'lastra terminale' }, h('header', {}, h('h2', {}, 'Terminale'), h('button', { type: 'button', class: 'piccolo', title: 'Ctrl+C: termina tutti i programmi, non la shell', onclick: () => manda('\x03') }, 'Interrompi')),
        this.schermo,
        h('form', { onsubmit: (e: Event) => { e.preventDefault(); invia(this.campo.value.trim()); this.campo.value = ''; } }, this.campo, h('button', { type: 'submit' }, 'Invia')),
        h('div', { class: 'comandi scorciatoie', role: 'group', 'aria-label': 'Comandi pronti' }, SCORCIATOIE.map(c => h('button', { type: 'button', class: 'piccolo', onclick: () => invia(c) }, c)))),
      h('section', { class: 'lastra processi' }, h('header', {}, h('h2', {}, 'Processi'), this.politica), h('div', { class: 'scorri dentro' },
        h('table', {}, h('thead', {}, h('tr', {}, ['Nome', 'pid', 'Stato', 'Priorità', 'Scatti', 'Page fault'].map(x => h('th', { scope: 'col' }, x)))), this.processi),
        h('h3', {}, 'Chi ha avuto il processore'), this.storia, this.stallo, h('h3', {}, 'Semafori'), this.semafori)),
      h('section', { class: 'lastra ram' }, h('header', {}, h('h2', {}, 'Memoria fisica')), h('div', { class: 'scorri dentro' }, this.riquadri, this.riassunto, this.titoloPagine, this.pagine)));
  }
  scrivi(testo: string): void {
    // Il terminale conosce un solo carattere speciale: il ritorno indietro di una posizione.
    let s = '';
    for (const c of testo) s = c === '\b' ? s.slice(0, -1) : s + c;
    if (this.schermo.textContent === s) return;
    this.schermo.textContent = s; this.schermo.scrollTop = this.schermo.scrollHeight;
  }
  mostra(v: Vista): void {
    const s = v.sistema; if (!s) return;
    const chi = (i: number) => { const p = s.processi.find(x => x.indice === i); return p ? `${p.nome} ${p.pid}` : 'nessuno'; };
    const tassello = (i: number) => h('i', { class: 'tassello', style: `background:${colore(i)}` });
    this.politica.textContent = `scheduling ${POLITICHE[s.politica]}`;
    this.processi.replaceChildren(...s.processi.map(p => h('tr', { class: p.stato === 2 ? 'attiva' : null }, h('th', { scope: 'row' }, tassello(p.indice), p.nome), h('td', {}, p.pid),
      h('td', {}, STATI[p.stato] + (p.stato === 4 ? ` ${p.attende}` : '')), h('td', {}, p.prioritaEffettiva === p.priorita ? p.priorita : `${p.priorita}, ora ${p.prioritaEffettiva}`), h('td', {}, numero(p.scatti)), h('td', {}, numero(p.pageFault)))));
    this.semafori.replaceChildren(...(s.semafori.length ? s.semafori.map(q => h('p', {}, h('b', {}, `${q.indice}: `), q.valore > 0 ? `libero (${q.valore})` : q.possessore >= 0 ? `tenuto da ${chi(q.possessore)}` : 'a zero',
      q.coda.length ? `, in coda ${q.coda.map(chi).join(', ')}` : '')) : [h('p', { class: 'nota' }, 'Nessun semaforo in uso.')]));
    const ciclo = trovaStallo(s);
    this.stallo.textContent = ciclo ? `Stallo: ${[...ciclo, ciclo[0]!].map(chi).join(' aspetta ')}.` : '';

    const g = this.storia.getContext('2d')!; g.clearRect(0, 0, 640, 26);
    s.storia.forEach((p, k) => { const x = (128 - s.storia.length + k) * 5; g.fillStyle = p < 0 ? '#8886' : colore(p); g.fillRect(x, p < 0 ? 20 : 0, 4, p < 0 ? 6 : 26); });
    this.storia.setAttribute('aria-label', `Ultimi ${s.storia.length} scatti; adesso: ${s.corrente >= 0 ? chi(s.corrente) : 'nessuno'}`);
    const r = this.riquadri.getContext('2d')!; r.clearRect(0, 0, 600, 160);
    let usate = 0, comuni = 0;
    s.riquadri.forEach((n, k) => {
      const x = (k % 60) * 10, y = Math.floor(k / 60) * 10, p = s.proprietari[k]!;
      if (n) usate++; if (n > 1) comuni++;
      r.fillStyle = n === 0 ? '#8883' : p < 0 ? '#888a' : colore(p); r.fillRect(x, y, 9, 9);
      if (n > 1) { r.fillStyle = '#fff'; r.fillRect(x + 3, y + 3, 3, 3); }
    });
    const t = `${usate} pagine usate su ${s.riquadri.length}, ${comuni} in comune tra più processi`;
    this.riquadri.setAttribute('aria-label', t);
    this.riassunto.textContent = `${t}${comuni ? ' (con il punto chiaro)' : ''}. Ogni quadretto vale 4 KiB.`;
    this.titoloPagine.textContent = `Tabella delle pagine di ${chi(s.corrente)}`;
    this.pagine.replaceChildren(...s.pagine.slice(0, 48).map(p => h('div', {}, h('span', {}, esa(p.virtuale)), h('span', { class: 'nota' }, 'sta in'), h('span', {}, esa(p.fisica)),
      h('span', {}, `${p.bandierine & 2 ? 'r' : '-'}${p.bandierine & 4 ? 'w' : '-'}${p.bandierine & 8 ? 'x' : '-'}`), h('span', { class: 'nota' }, p.bandierine & 512 ? 'si copia se scritta' : p.bandierine & 256 ? 'condivisa' : ''))));
  }
}
