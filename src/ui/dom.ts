// L'unico aiuto per il DOM: crea un elemento con attributi, gestori (on...) e figli. Non serve un framework.
type Figlio = Node | string | number | null | false | undefined;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attr: Record<string, unknown> = {}, ...figli: (Figlio | Figlio[])[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attr)) {
    if (v === null || v === undefined || (v === false && !k.startsWith('aria-'))) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else e.setAttribute(k, v === true && !k.startsWith('aria-') ? '' : String(v));
  }
  e.append(...figli.flat().filter((x): x is Node | string | number => x !== null && x !== undefined && x !== false).map(x => (typeof x === 'number' ? String(x) : x)));
  return e;
}
export const esa = (n: number, cifre = 8) => (n >>> 0).toString(16).padStart(cifre, '0');
export const numero = (n: number) => n.toLocaleString('it-IT');
/** Porta una riga in vista muovendo solo il suo contenitore, mai la pagina. */
export function inVista(contenitore: HTMLElement, riga: HTMLElement | null | undefined): void {
  if (!riga) return;
  const c = contenitore.getBoundingClientRect(), r = riga.getBoundingClientRect();
  if (r.top < c.top + 40 || r.bottom > c.bottom - 24) contenitore.scrollTop += r.top - c.top - c.height * 0.38;
}
/** Una scelta tra etichette: gruppo di radio vere, quindi frecce e lettori di schermo funzionano da soli. */
let nGruppi = 0;
export function scelta<T extends string>(nome: string, voci: readonly (readonly [T, string])[], attuale: T, cambia: (v: T) => void): HTMLElement {
  const gruppo = `g${nGruppi++}`;
  return h('fieldset', { class: 'scelta' }, h('legend', {}, nome), h('div', {}, voci.map(([v, testo]) =>
    h('label', {}, h('input', { type: 'radio', name: gruppo, value: v, checked: v === attuale, onchange: () => cambia(v) }), h('span', {}, testo)))));
}
