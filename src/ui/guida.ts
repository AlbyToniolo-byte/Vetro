// Il pannello degli esperimenti: accompagna la macchina vera, non la imita.
import type { Azione, Esperimento } from '../esperimenti/tipi.ts';
import { h } from './dom.ts';

export function guida(esperimenti: Esperimento[], agisci: (a: Azione) => void, chiudi: () => void): HTMLElement {
  const corpo = h('div', { class: 'scorri dentro' });
  const el = h('aside', { class: 'lastra guida', 'aria-label': 'Esperimenti guidati' }, h('header', {}, h('h2', {}, 'Esperimenti'), h('button', { type: 'button', class: 'piccolo', onclick: chiudi }, 'Chiudi')), corpo);
  const elenco = () => {
    corpo.replaceChildren(...(['Sistemi operativi', 'Architettura', 'Algoritmi'] as const).flatMap(m => {
      const suoi = esperimenti.filter(e => e.materia === m);
      return suoi.length ? [h('h3', {}, m), h('ul', {}, suoi.map(e => h('li', {}, h('button', { type: 'button', onclick: () => apri(e) }, h('b', {}, e.titolo), h('span', {}, e.domanda)))))] : [];
    }));
  };
  const apri = (e: Esperimento) => {
    const titolo = h('h3', { tabindex: -1 }, e.titolo);
    corpo.replaceChildren(h('button', { type: 'button', class: 'piccolo', onclick: elenco }, 'Tutti gli esperimenti'), titolo, h('p', { class: 'domanda' }, e.domanda),
      h('ol', {}, e.passi.map(p => { const guarda = h('p', { class: 'guarda', hidden: true }, p.guarda);
        return h('li', {}, h('p', {}, p.testo), h('button', { type: 'button', class: 'primario', onclick: () => { agisci(p.azione); guarda.hidden = false; } }, p.bottone), guarda); })),
      h('details', {}, h('summary', {}, 'Perché succede'), e.perche.map(x => h('p', {}, x))),
      h('details', {}, h('summary', {}, 'Mettiti alla prova'), e.verifica.map(v => h('details', { class: 'quesito' }, h('summary', {}, v.domanda), h('p', {}, v.risposta)))));
    corpo.scrollTop = 0; titolo.focus();
  };
  elenco();
  return el;
}
