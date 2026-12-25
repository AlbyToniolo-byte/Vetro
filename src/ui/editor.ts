// Editor del sorgente: una textarea trasparente sopra lo stesso testo colorato. Scrittura, annullamento e selezione restano quelli del browser.
import { coloraToken } from '../linguaggio/lexer.ts';
import type { Diagnosi } from '../contratti/lingua.ts';
import { h } from './dom.ts';

export const ALTEZZA_RIGA = 21;
export class Editor {
  readonly area: HTMLTextAreaElement;
  readonly scorri: HTMLElement;
  readonly el: HTMLElement;
  private sotto = h('pre', { class: 'colorato', 'aria-hidden': 'true' });
  private margine = h('div', { class: 'margine' });
  private fasce = h('div', { class: 'fasce', 'aria-hidden': 'true' });
  fermate = new Set<number>();
  private righe = 0;
  private cambiaFermate: (r: number[]) => void;

  constructor(su: { cambia: (testo: string) => void; fermate: (r: number[]) => void; punta: (riga: number | null) => void }) {
    this.cambiaFermate = su.fermate;
    this.area = h('textarea', { spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': 'Codice sorgente. Tab inserisce due spazi; per uscire con la tastiera premi Esc e poi Tab.' });
    let esci = false;
    this.area.addEventListener('input', () => { this.colora(); su.cambia(this.area.value); });
    this.area.addEventListener('keydown', e => {
      if (e.key === 'Escape') { esci = true; return; }
      if (e.key === 'Tab' && !esci && !e.shiftKey && !this.area.readOnly) { e.preventDefault(); this.inserisci('  '); }
      else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !this.area.readOnly) {
        // A capo mantenendo il rientro, più un livello dopo una graffa aperta.
        const prima = this.area.value.slice(0, this.area.selectionStart), riga = prima.slice(prima.lastIndexOf('\n') + 1);
        e.preventDefault(); this.inserisci('\n' + /^ */.exec(riga)![0] + (riga.trimEnd().endsWith('{') ? '  ' : ''));
      }
      esci = false;
    });
    const testo = h('div', { class: 'testo' }, this.fasce, this.sotto, this.area);
    testo.addEventListener('pointermove', e => { const y = e.clientY - testo.getBoundingClientRect().top, r = Math.floor(y / ALTEZZA_RIGA) + 1; su.punta(r <= this.righe ? r : null); });
    testo.addEventListener('pointerleave', () => su.punta(null));
    this.scorri = h('div', { class: 'scorri editor' }, this.margine, testo);
    this.el = this.scorri;
  }
  private inserisci(s: string): void {
    // execCommand è deprecato ma è l'unico modo che conserva l'annullamento del browser.
    if (!document.execCommand('insertText', false, s)) { this.area.setRangeText(s, this.area.selectionStart, this.area.selectionEnd, 'end'); this.area.dispatchEvent(new Event('input')); }
  }
  get testo(): string { return this.area.value; }
  metti(testo: string, soloLettura = false): void { this.area.value = testo; this.area.readOnly = soloLettura; this.righe = 0; this.colora(); }
  private colora(): void {
    const s = this.area.value, pezzi: (Node | string)[] = [];
    let i = 0;
    for (const t of coloraToken(s)) {
      if (t.inizio > i) pezzi.push(s.slice(i, t.inizio));
      pezzi.push(h('span', { class: 't-' + t.classe }, s.slice(t.inizio, t.fine))); i = t.fine;
    }
    this.sotto.replaceChildren(...pezzi, s.slice(i) + '\n');
    const n = s.split('\n').length;
    if (n !== this.righe) {
      this.righe = n;
      this.margine.replaceChildren(...Array.from({ length: n }, (_, k) => h('button', { type: 'button', tabindex: -1, 'aria-label': `Punto di arresto alla riga ${k + 1}`, 'aria-pressed': this.fermate.has(k + 1), onclick: () => this.alterna(k + 1) }, k + 1)));
      this.area.style.height = `${n * ALTEZZA_RIGA + 40}px`;
    }
  }
  alterna(r: number): void {
    if (!this.fermate.delete(r)) this.fermate.add(r);
    this.margine.children[r - 1]?.setAttribute('aria-pressed', String(this.fermate.has(r)));
    this.cambiaFermate([...this.fermate]);
  }
  /** Fasce colorate dietro al testo: riga in corso, righe puntate, errori. */
  segna(attive: Iterable<number>, puntate: Iterable<number>, errori: Diagnosi[]): void {
    const f = (r: number, c: string, extra = '') => h('i', { class: c, style: `top:${(r - 1) * ALTEZZA_RIGA}px;${extra}` });
    this.fasce.replaceChildren(...[...attive].map(r => f(r, 'attiva')), ...[...puntate].map(r => f(r, 'puntata')),
      ...errori.map(d => f(d.pos.riga, 'errore', `left:calc(${d.pos.col - 1}ch + 8px);width:${Math.max(1, Math.min(d.pos.fine - d.pos.inizio, 40))}ch`)));
  }
  rettangolo(r: number): DOMRect | null {
    if (r > this.righe) return null;
    const t = this.sotto.getBoundingClientRect(), s = this.scorri.getBoundingClientRect();
    return new DOMRect(s.left, t.top + (r - 1) * ALTEZZA_RIGA, s.width, ALTEZZA_RIGA);
  }
  mostra(r: number): void {
    const y = (r - 1) * ALTEZZA_RIGA, s = this.scorri;
    if (y < s.scrollTop + 30 || y > s.scrollTop + s.clientHeight - 50) s.scrollTop = y - s.clientHeight * 0.38;
  }
}
