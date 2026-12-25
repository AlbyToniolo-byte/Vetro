// Le tre lastre centrali: albero, IR e assembly della funzione in corso, e il filo che le lega.
import type { Compilato } from '../compilatore/compila.ts';
import type { Dich, Nodo, Pos } from '../contratti/lingua.ts';
import { testoIR } from '../contratti/ir.ts';
import type { FunzioneIR } from '../contratti/ir.ts';
import { etichetta, figli } from '../linguaggio/visita.ts';
import { esa, h } from './dom.ts';

/** Tutto ciò che, ai vari livelli, è la stessa cosa. */
export interface Legame { righe: Set<number>; nodi: Set<number>; ir: Set<number>; asm: Set<number> }
export const vuoto = (): Legame => ({ righe: new Set(), nodi: new Set(), ir: new Set(), asm: new Set() });

export class Colonne {
  albero = h('div', { class: 'scorri righe', tabindex: 0, role: 'group', 'aria-label': 'Albero sintattico' });
  ir = h('div', { class: 'scorri righe', tabindex: 0, role: 'group', 'aria-label': 'Rappresentazione intermedia' });
  asm = h('div', { class: 'scorri righe', tabindex: 0, role: 'group', 'aria-label': 'Assembly' });
  c: Compilato | null = null;
  funzione = '';
  prima = false;            // vero: mostra l'IR com'era prima delle ottimizzazioni
  private nodi = new Map<number, { el: HTMLElement; pos: Pos }>();
  private elIr = new Map<number, HTMLElement>();
  private elAsm = new Map<number, HTMLElement>();
  private rigaDi = new Map<number, number>(); // indirizzo -> riga asm, copia veloce

  constructor(punta: (l: Legame | null) => void) {
    const collega = (el: HTMLElement, da: (id: number) => Legame) => {
      const su = (e: Event) => { const r = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); punta(r ? da(Number(r.dataset.id)) : null); };
      el.addEventListener('pointerover', su); el.addEventListener('pointerleave', () => punta(null));
      // Con la tastiera: frecce su e giù scorrono le righe e illuminano il percorso.
      el.addEventListener('keydown', e => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') { if (e.key === 'Escape') punta(null); return; }
        e.preventDefault();
        const tutte = [...el.querySelectorAll<HTMLElement>('[data-id]')], ora = tutte.findIndex(x => x.classList.contains('cursore'));
        const n = Math.max(0, Math.min(tutte.length - 1, ora < 0 ? 0 : ora + (e.key === 'ArrowDown' ? 1 : -1)));
        tutte[ora]?.classList.remove('cursore'); const r = tutte[n]; if (!r) return;
        r.classList.add('cursore'); r.scrollIntoView({ block: 'nearest' }); punta(da(Number(r.dataset.id)));
      });
      el.addEventListener('blur', () => { el.querySelector('.cursore')?.classList.remove('cursore'); punta(null); });
    };
    collega(this.albero, n => this.daNodo(n)); collega(this.ir, n => this.daIr(n)); collega(this.asm, n => this.daAsm(n));
  }
  metti(c: Compilato | null): void { this.c = c; this.funzione = ''; this.rigaDi = c?.programma.righe ?? new Map(); if (!c) for (const e of [this.albero, this.ir, this.asm]) e.replaceChildren(); }
  nomi(): string[] { return this.c ? ['_start', ...this.c.funzioni.map(f => f.nome)] : []; }
  asmA(pc: number): number | null { return this.rigaDi.get(pc) ?? null; }
  funzioneA(pc: number): string { const r = this.asmA(pc); return (r !== null && this.c?.origini[r - 1]?.funzione) || this.funzione; }

  mostra(nome: string, forza = false): void {
    const c = this.c;
    if (!c || (nome === this.funzione && !forza)) return;
    this.funzione = nome;
    this.nodi.clear(); this.elIr.clear(); this.elAsm.clear();
    const dich = c.albero.dichiarazioni.find(d => d.k === 'funzione' && d.nome === nome && d.corpo) as Dich | undefined;
    const righe: HTMLElement[] = [];
    const scendi = (n: Nodo, prof: number) => {
      const el = h('div', { class: 'r', 'data-id': n.id, style: `--prof:${prof}` }, h('span', {}, etichetta(n)));
      this.nodi.set(n.id, { el, pos: n.pos }); righe.push(el);
      figli(n).forEach(f => scendi(f, prof + 1));
    };
    if (dich) scendi(dich, 0);
    this.albero.replaceChildren(...(righe.length ? righe : [h('p', { class: 'nota' }, 'Questa parte è scritta direttamente in assembly: non ha un albero.')]));

    const f = this.funzioneIR(nome);
    this.ir.replaceChildren(...(f ? f.blocchi.flatMap(b => [
      h('div', { class: 'blocco' }, `B${b.id}`),
      ...[...b.istr, b.fine].map(i => { const el = h('div', { class: 'r', 'data-id': i.id }, h('span', {}, this.conNomi(testoIR(i), f))); this.elIr.set(i.id, el); return el; }),
    ]) : []));

    const indirizzi = new Map<number, number[]>();
    for (const [ind, r] of c.programma.righe) { const l = indirizzi.get(r); if (l) l.push(ind); else indirizzi.set(r, [ind]); }
    const testo = c.asm.split('\n'), vista = new DataView(c.programma.byte.buffer, c.programma.byte.byteOffset);
    const out: HTMLElement[] = [];
    c.origini.forEach((o, k) => {
      if (o.funzione !== nome) return;
      const t = testo[k]!, ind = indirizzi.get(k + 1) ?? [];
      if (t.endsWith(':')) { out.push(h('div', { class: 'blocco' }, t.replace(`.L_${nome}_`, 'B'))); return; }
      if (!ind.length) return;
      const el = h('div', { class: 'r', 'data-id': k + 1 }, h('span', { class: 'ind' }, esa(ind[0]!).slice(-5)),
        h('span', { class: 'esa', title: ind.length > 1 ? `${ind.length} istruzioni macchina` : null }, esa(vista.getUint32(ind[0]! - c.programma.base, true)) + (ind.length > 1 ? '+' : '')), h('span', { class: 'istr' }, t.trim().replace(`.L_${nome}_`, 'B')));
      this.elAsm.set(k + 1, el); out.push(el);
    });
    this.asm.replaceChildren(...out);
  }
  private funzioneIR(nome: string): FunzioneIR | undefined { return (this.prima ? this.c!.ir : this.c!.irFinale).funzioni.find(f => f.nome === nome); }
  /** Accanto al numero del registro virtuale si mostra il nome della variabile, quando c'è. */
  private conNomi(t: string, f: FunzioneIR): (Node | string)[] {
    return t.split(/(%\d+)/).map(p => { const v = /^%(\d+)$/.exec(p), n = v && f.nomi.get(Number(v[1])); return v ? h('b', { class: n ? 'var' : 'tmp' }, n ? n.nome : p) : p; });
  }

  daAsm(riga: number): Legame {
    const o = this.c?.origini[riga - 1], l = vuoto();
    l.asm.add(riga);
    if (!o || o.funzione !== this.funzione || !o.pos) return l;
    l.righe.add(o.pos.riga);
    if (o.idIR !== null) { l.ir.add(o.idIR); this.c!.origini.forEach((x, k) => { if (x.funzione === o.funzione && x.idIR === o.idIR && this.elAsm.has(k + 1)) l.asm.add(k + 1); }); }
    const n = this.nodoDi(o.pos); if (n !== null) l.nodi.add(n);
    return l;
  }
  daIr(id: number): Legame {
    const l = vuoto(), f = this.funzioneIR(this.funzione);
    l.ir.add(id);
    const pos = f?.blocchi.flatMap(b => [...b.istr, b.fine]).find(i => i.id === id)?.pos;
    if (pos) { l.righe.add(pos.riga); const n = this.nodoDi(pos); if (n !== null) l.nodi.add(n); }
    for (const k of this.elAsm.keys()) if (this.c!.origini[k - 1]!.idIR === id) l.asm.add(k);
    return l;
  }
  daNodo(id: number): Legame {
    const l = vuoto(), p = this.nodi.get(id)?.pos;
    l.nodi.add(id); if (!p) return l;
    l.righe.add(p.riga);
    for (const i of this.funzioneIR(this.funzione)?.blocchi.flatMap(b => [...b.istr, b.fine]) ?? []) if (i.pos.inizio >= p.inizio && i.pos.fine <= p.fine) l.ir.add(i.id);
    for (const k of this.elAsm.keys()) { const o = this.c!.origini[k - 1]!; if (o.idIR !== null && l.ir.has(o.idIR)) l.asm.add(k); }
    return l;
  }
  daRiga(riga: number): Legame {
    const l = vuoto(); l.righe.add(riga);
    for (const i of this.funzioneIR(this.funzione)?.blocchi.flatMap(b => [...b.istr, b.fine]) ?? []) if (i.pos.riga === riga) { l.ir.add(i.id); const n = this.nodoDi(i.pos); if (n !== null) l.nodi.add(n); }
    for (const k of this.elAsm.keys()) { const o = this.c!.origini[k - 1]!; if (o.idIR !== null && l.ir.has(o.idIR)) l.asm.add(k); }
    return l;
  }
  /** Il nodo più interno che copre esattamente quel tratto, altrimenti il più piccolo che lo contiene. */
  private nodoDi(p: Pos): number | null {
    let migliore: number | null = null, dim = Infinity;
    for (const [id, n] of this.nodi) if (n.pos.inizio <= p.inizio && n.pos.fine >= p.fine && n.pos.fine - n.pos.inizio <= dim) { dim = n.pos.fine - n.pos.inizio; migliore = id; }
    return migliore;
  }
  /** Accende le righe e restituisce gli elementi illuminati per ogni lastra. */
  accendi(l: Legame, classe: 'attiva' | 'puntata'): [HTMLElement[], HTMLElement[], HTMLElement[]] {
    for (const c of [this.albero, this.ir, this.asm]) c.querySelectorAll('.' + classe).forEach(e => e.classList.remove(classe));
    const prendi = (ids: Set<number>, m: (id: number) => HTMLElement | undefined) => [...ids].flatMap(id => { const e = m(id); e?.classList.add(classe); return e ?? []; });
    return [prendi(l.nodi, id => this.nodi.get(id)?.el), prendi(l.ir, id => this.elIr.get(id)), prendi(l.asm, id => this.elAsm.get(id))];
  }
}
