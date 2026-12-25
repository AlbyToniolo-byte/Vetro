// I pannelli della macchina. Ognuno ha un elemento e una funzione che lo aggiorna dalla Vista.
import type { Compilato } from '../compilatore/compila.ts';
import { disassembla } from '../cpu/disassembler.ts';
import { decodifica } from '../cpu/decodifica.ts';
import type { Evento, Formato } from '../contratti/macchina.ts';
import { NOMI_REG, RAM_BASE, RAM_DIM } from '../contratti/macchina.ts';
import type { CausaStallo, ConfigCache, ConfigTempi, Fase, RigaPipeline, StatoCache } from '../contratti/tempi.ts';
import type { RigaConfronto, Vista } from '../motore/protocollo.ts';
import { esa, h, numero, scelta } from './dom.ts';

export interface Pannello { el: HTMLElement; mostra: (v: Vista, c: Compilato | null) => void }

// ---- Istruzione: i 32 bit divisi nei loro campi ----
const CAMPI: Record<Formato, [string, number][]> = { // nome, larghezza: dal bit 31 al bit 0
  R: [['funct7', 7], ['rs2', 5], ['rs1', 5], ['funct3', 3], ['rd', 5], ['opcode', 7]],
  I: [['imm[11:0]', 12], ['rs1', 5], ['funct3', 3], ['rd', 5], ['opcode', 7]],
  S: [['imm[11:5]', 7], ['rs2', 5], ['rs1', 5], ['funct3', 3], ['imm[4:0]', 5], ['opcode', 7]],
  B: [['imm[12|10:5]', 7], ['rs2', 5], ['rs1', 5], ['funct3', 3], ['imm[4:1|11]', 5], ['opcode', 7]],
  U: [['imm[31:12]', 20], ['rd', 5], ['opcode', 7]],
  J: [['imm[20|10:1|11|19:12]', 20], ['rd', 5], ['opcode', 7]],
  SYS: [['csr / funct12', 12], ['rs1', 5], ['funct3', 3], ['rd', 5], ['opcode', 7]],
};
/** Un numero che cade nella RAM è quasi certamente un indirizzo: in decimale con segno non direbbe nulla. */
const leggibile = (n: number) => ((n >>> 0) >= RAM_BASE && (n >>> 0) <= RAM_BASE + RAM_DIM ? '0x' + esa(n) : String(n));
function racconta(e: Evento): string {
  const i = e.istr, n = (r: number) => NOMI_REG[r]!;
  if (i.m === 'ecall' && e.modo === 3) return 'chiede un servizio all\'ospite';
  if (e.trap) return `trap: il controllo passa al gestore`;
  if (e.mem) return e.mem.scrive ? `scrive ${leggibile(e.mem.dopo | 0)} in memoria a 0x${esa(e.mem.ind)} (prima c'era ${leggibile(e.mem.prima | 0)})` : `legge da 0x${esa(e.mem.ind)}: ${e.reg ? `${n(e.reg.n)} diventa ${leggibile(e.reg.dopo)}` : 'il valore va perso'}`;
  if (i.formato === 'B') return e.pcDopo === ((e.pc + 4) >>> 0) ? 'condizione falsa: prosegue con la successiva' : `condizione vera: salta a 0x${esa(e.pcDopo)}`;
  if (i.m === 'jal' || i.m === 'jalr') return `salta a 0x${esa(e.pcDopo)}${e.reg ? ` e ricorda in ${n(e.reg.n)} dove tornare` : ''}`;
  if (i.m === 'ecall') return 'chiede un servizio al sistema';
  return e.reg ? `${n(e.reg.n)}: da ${leggibile(e.reg.prima)} a ${leggibile(e.reg.dopo)}` : 'non cambia nessun registro';
}
export function pannelloIstruzione(): Pannello {
  const el = h('section', { class: 'istruzione' });
  return { el, mostra(v) {
    const e = v.evento;
    if (!e) { el.replaceChildren(h('p', { class: 'nota' }, 'Fai un passo: qui vedrai i 32 bit dell\'istruzione divisi nei loro campi.')); return; }
    const bit = (e.istr.parola >>> 0).toString(2).padStart(32, '0');
    let k = 0;
    el.replaceChildren(
      h('p', { class: 'eseguita' }, h('b', {}, disassembla(e.istr, e.pc)), h('span', {}, racconta(e))),
      h('div', { class: 'bit' }, CAMPI[e.istr.formato].map(([nome, w]) => { const b = bit.slice(k, k += w);
        return h('div', { class: 'campo c-' + nome.replace(/\W.*/, ''), style: `flex:${w}`, title: `${nome} = ${parseInt(b, 2)}` }, h('code', {}, b), h('small', {}, w > 3 ? nome.replace(/\[.*/, '') : 'f3')); })));
  } };
}

// ---- Registri, variabili, pila ----
export function pannelloRegistri(vai: (ind: number) => void): Pannello & { cella: (n: number) => HTMLElement } {
  let esad = false, vista: Vista | null = null;
  const valori = NOMI_REG.map(() => h('span', {})), celle = NOMI_REG.map((n, i) => h('div', { class: 'reg', title: `x${i}` }, h('b', {}, n), valori[i]!));
  const pc = h('span', {});
  const variabili = h('div', { class: 'variabili' }), pila = h('ol', { class: 'pila' });
  const disegna = () => {
    const v = vista; if (!v) return;
    v.regs.forEach((x, i) => { valori[i]!.textContent = esad ? esa(x) : leggibile(x); celle[i]!.classList.toggle('zero', x === 0); celle[i]!.classList.toggle('attiva', v.evento?.reg?.n === i); });
    pc.textContent = esa(v.pc);
  };
  const el = h('section', { class: 'macchina' },
    h('header', {}, h('h2', {}, 'Registri'), h('button', { type: 'button', class: 'piccolo', 'aria-pressed': false, onclick: (e: Event) => { esad = !esad; (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(esad)); disegna(); } }, 'esadecimale')),
    h('div', { class: 'registri' }, celle), h('p', { class: 'pc' }, h('b', {}, 'pc'), pc),
    h('h2', {}, 'Variabili'), variabili, h('h2', {}, 'Pila delle chiamate'), pila);
  return { el, cella: n => celle[n]!, mostra(v) {
    vista = v; disegna();
    variabili.replaceChildren(...(v.variabili.length ? v.variabili.map(x => h('div', { class: 'variabile' }, h('b', {}, x.nome), h('span', { class: 'valore' }, x.valore),
      x.indirizzo === null ? h('small', {}, `${x.tipo}, in ${x.luogo}`) : h('button', { type: 'button', class: 'collegamento', title: 'Mostra in memoria', onclick: () => vai(x.indirizzo!) }, `${x.tipo}, a ${x.luogo}`)))
      : [h('p', { class: 'nota' }, 'Nessuna variabile in questa funzione.')]));
    const p = v.pila.length > 9 ? [...v.pila.slice(0, 2), { nome: `… altre ${v.pila.length - 8} …`, chiamataDa: null }, ...v.pila.slice(-6)] : v.pila;
    pila.replaceChildren(...p.map(x => h('li', {}, x.nome)));
  } };
}

// ---- Memoria ----
export function pannelloMemoria(vai: (ind: number) => void): Pannello {
  const campo = h('input', { type: 'text', 'aria-label': 'Indirizzo esadecimale', size: 10, onchange: () => { const n = parseInt(campo.value, 16); if (Number.isFinite(n)) vai((n & ~15) >>> 0); } });
  const griglia = h('div', { class: 'esadump' });
  let v0: Vista | null = null, c0: Compilato | null = null;
  const dati = h('select', { 'aria-label': 'Vai a una variabile globale', onchange: () => { if (dati.value) vai((Number(dati.value) & ~15) >>> 0); } });
  const b = (t: string, f: () => void) => h('button', { type: 'button', class: 'piccolo', onclick: f }, t);
  const el = h('section', { class: 'memoria' }, h('div', { class: 'comandi' },
    h('label', {}, 'Indirizzo ', campo), b('precedenti', () => v0 && vai((v0.memoria.inizio - 256) >>> 0)), b('successivi', () => v0 && vai((v0.memoria.inizio + 256) >>> 0)),
    b('cima della pila', () => v0 && vai((v0.regs[2]! & ~15) >>> 0)), b('ultimo accesso', () => v0?.evento?.mem && vai((v0.evento.mem.ind & ~15) >>> 0)), dati), griglia);
  return { el, mostra(v, c) {
    v0 = v;
    if (c !== c0) { c0 = c; dati.replaceChildren(h('option', { value: '' }, 'variabili globali'), ...(c?.albero.globali ?? []).map(g => h('option', { value: c!.programma.simboli.get(g.nome) ?? '' }, g.nome))); }
    if (document.activeElement !== campo) campo.value = esa(v.memoria.inizio);
    const m = v.evento?.mem, tocca = (i: number) => m && i >= m.ind && i < m.ind + m.dim, sp = v.regs[2]! >>> 0;
    griglia.replaceChildren(...Array.from({ length: 16 }, (_, r) => {
      const ind = v.memoria.inizio + r * 16, riga = [...v.memoria.byte.subarray(r * 16, r * 16 + 16)];
      return h('div', { class: 'm' }, h('span', { class: 'ind' }, esa(ind)),
        h('span', { class: 'byte' }, riga.map((x, k) => h('i', { class: tocca(ind + k) ? (m!.scrive ? 'scritto' : 'letto') : ind + k === sp ? 'sp' : x ? null : 'zero' }, esa(x, 2)))),
        h('span', { class: 'ascii', 'aria-hidden': 'true' }, riga.map(x => (x >= 32 && x < 127 ? String.fromCharCode(x) : '·')).join('')));
    }));
  } };
}

// ---- Pipeline ----
const FASI: Fase[] = ['IF', 'ID', 'EX', 'MEM', 'WB'];
const NOME_STALLO: Record<CausaStallo, string> = { dato: 'dipendenza da un dato', loadUso: 'dato appena letto dalla memoria', salto: 'salto', cacheIstr: 'miss della cache istruzioni', cacheDati: 'miss della cache dati', unita: 'moltiplicazione o divisione', trap: 'trap' };
export function pannelloPipeline(config: ConfigTempi, cambia: (c: ConfigTempi) => void): Pannello {
  const tabella = h('div', { class: 'gantt' }), conti = h('dl', { class: 'conti' }), perche = h('p', { class: 'perche', 'aria-live': 'off' });
  let c = config;
  const agg = (x: Partial<ConfigTempi>) => { c = { ...c, ...x }; cambia(c); };
  const el = h('section', { class: 'pipeline' },
    h('div', { class: 'lato' },
      scelta('Inoltro dei risultati', [['si', 'attivo'], ['no', 'spento']] as const, config.forwarding ? 'si' : 'no', v => agg({ forwarding: v === 'si' })),
      scelta('Previsione dei salti', [['nonPreso', 'mai preso'], ['btfn', 'indietro sì'], ['duebit', '2 bit']] as const, config.salti, v => agg({ salti: v })), conti),
    h('div', { class: 'diagramma' }, perche, tabella));
  return { el, mostra(v) {
    const t = v.tempi;
    if (!t) { tabella.replaceChildren(h('p', { class: 'nota' }, 'La misura è spenta. Accendila con «Pipeline e cache» in alto.')); conti.replaceChildren(); perche.textContent = ''; return; }
    // Tante righe quante ne stanno: l'ultima istruzione, quella che interessa, deve restare visibile.
    const righe = t.righe.slice(-Math.max(4, Math.min(12, Math.floor(((el.parentElement?.clientHeight ?? 300) - 90) / 20))));
    // Una miss dura decine di cicli tutti uguali: si tengono solo i cicli in cui succede qualcosa, gli altri diventano una colonna stretta.
    const utili = new Set<number>();
    for (const r of righe) for (const f of FASI) { utili.add(r.fasi[f][0]); utili.add(r.fasi[f][1]); }
    const col: (number | null)[] = []; let prima = 0;
    for (const x of [...utili].sort((a, b) => a - b)) { if (prima && x > prima + 1) col.push(null); col.push(x); prima = x; }
    const cella = (r: RigaPipeline, x: number | null, k: number) => {
      const y = x ?? col[k - 1]! + 1, f = FASI.find(f => y >= r.fasi[f][0] && y <= r.fasi[f][1]);
      if (!f) return h('td', {});
      const fermo = y > r.fasi[f][0];
      return h('td', { class: `f-${f}${fermo ? ' fermo' : ''}` }, x === null ? '' : fermo ? '' : f);
    };
    tabella.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'ciclo'), col.map(x => h('th', { scope: 'col', class: x === null ? 'salta' : null, title: x }, x === null ? '⋯' : String(x).slice(-4))))),
      h('tbody', {}, righe.map(r => h('tr', {}, h('th', { scope: 'row' }, disassembla(decodifica(r.parola), r.pc)), col.map((x, k) => cella(r, x, k)))))));
    tabella.scrollLeft = tabella.scrollWidth;
    const u = righe.at(-1);
    perche.textContent = !u ? '' : [
      ...u.stalli.filter(s => s.cicli > 0).map(s => `aspetta ${s.cicli} ${s.cicli === 1 ? 'ciclo' : 'cicli'}: ${NOME_STALLO[s.causa]}`),
      ...u.inoltri.map(i => `riceve ${NOMI_REG[i.reg]} per inoltro ${i.percorso}, senza aspettare la scrittura`)].join('; ').replace(/^./, x => x.toUpperCase()) || 'L\'ultima istruzione scorre senza fermarsi.';
    const k = t.contatori, voce = (a: string, b: string) => [h('dt', {}, a), h('dd', {}, b)];
    conti.replaceChildren(...voce('Istruzioni', numero(k.istruzioni)), ...voce('Cicli', numero(k.cicli)), ...voce('Cicli per istruzione', k.istruzioni ? (k.cicli / k.istruzioni).toFixed(2).replace('.', ',') : '0'),
      ...voce('Salti sbagliati', `${numero(k.saltiSbagliati)} su ${numero(k.salti)}`),
      ...(Object.entries(k.stalli) as [CausaStallo, number][]).filter(x => x[1]).flatMap(([a, n]) => voce(`Persi per ${NOME_STALLO[a]}`, numero(n))));
  } };
}

// ---- Cache ----
const MISS = { obbligato: 'mai letta prima (obbligato)', capacita: 'la cache è troppo piccola (capacità)', conflitto: 'troppe linee nello stesso insieme (conflitto)' };
export function pannelloCache(config: ConfigTempi, cambia: (c: ConfigTempi) => void): Pannello {
  let c = config;
  const lato = (chi: 'dati' | 'istruzioni', nome: string) => {
    const griglia = h('div', { class: 'insiemi' }), testo = h('p', { class: 'perche' }), avviso = h('span', { class: 'avviso', role: 'status' });
    const agg = (x: Partial<ConfigCache>) => {
      const n = { ...c[chi], ...x };
      if (n.dimensione < n.linea * n.vie) { avviso.textContent = 'Con linee e vie così grandi serve una cache più capiente.'; return; }
      avviso.textContent = ''; c = { ...c, [chi]: n }; cambia(c);
    };
    const sel = <T extends string | number>(et: string, voci: readonly (readonly [T, string])[], ora: T, f: (v: T) => void) => { const s = h('select', { onchange: () => f(voci[s.selectedIndex]![0]) }, voci.map(([v, x]) => h('option', { selected: v === ora }, x))); return h('label', {}, et + ' ', s); };
    const el = h('div', { class: 'cache' }, h('h3', {}, nome), h('div', { class: 'comandi' },
      sel('capienza', [[128, '128 B'], [256, '256 B'], [512, '512 B'], [1024, '1 KiB'], [4096, '4 KiB']] as const, config[chi].dimensione, v => agg({ dimensione: v })),
      sel('linea', [[4, '4 B'], [16, '16 B'], [32, '32 B'], [64, '64 B']] as const, config[chi].linea, v => agg({ linea: v })),
      sel('vie', [[1, '1'], [2, '2'], [4, '4'], [8, '8']] as const, config[chi].vie, v => agg({ vie: v })),
      sel('sostituzione', [['lru', 'LRU'], ['fifo', 'FIFO'], ['casuale', 'casuale']] as const, config[chi].politica, v => agg({ politica: v })),
      chi === 'dati' ? sel('scrittura', [['back', 'write-back'], ['through', 'write-through']] as const, config[chi].scrittura, v => agg({ scrittura: v })) : null), avviso, testo, griglia);
    return { el, mostra(s: StatoCache | undefined) {
      if (!s) { testo.textContent = 'Il modello dei tempi è spento.'; griglia.replaceChildren(); return; }
      const u = s.ultimo, m = s.miss.obbligato + s.miss.capacita + s.miss.conflitto;
      testo.replaceChildren(h('b', {}, s.accessi ? `${(100 * s.hit / s.accessi).toFixed(1).replace('.', ',')}% trovati` : 'Nessun accesso'), s.accessi ? ` su ${numero(s.accessi)}; miss: ${s.miss.obbligato} obbligati, ${s.miss.capacita} di capacità, ${s.miss.conflitto} di conflitto (${numero(m)} in tutto).` : '',
        u ? h('span', { class: 'ultimo' }, u.esito === 'hit' ? `Ultimo accesso a ${esa(u.ind)}: trovato nell'insieme ${u.insieme}.` : `Ultimo accesso a ${esa(u.ind)}: ${MISS[u.esito]}${u.espulso !== null ? `, espulsa la linea ${esa(u.espulso)}` : ''}.`) : '');
      griglia.style.setProperty('--vie', String(s.insiemi[0]?.length ?? 1));
      griglia.replaceChildren(...s.insiemi.map((ins, n) => h('div', { class: 'insieme' }, h('small', {}, n), ins.map((l, w) =>
        h('span', { class: ['linea', l.valida && 'piena', l.sporca && 'sporca', u && u.insieme === n && u.via === w && (u.esito === 'hit' ? 'trovata' : 'mancata')].filter(Boolean).join(' '), title: l.valida ? `linea a ${esa(l.indirizzo)}${l.sporca ? ', modificata' : ''}` : 'vuota' }, l.valida ? esa(l.indirizzo).slice(-5) : '')))));
    } };
  };
  const d = lato('dati', 'Cache dati'), i = lato('istruzioni', 'Cache istruzioni');
  return { el: h('section', { class: 'caches' }, d.el, i.el), mostra(v) { d.mostra(v.tempi?.cacheD); i.mostra(v.tempi?.cacheI); } };
}

// ---- Confronto prima e dopo ----
export function pannelloConfronto(chiedi: () => void): { el: HTMLElement; metti: (r: RigaConfronto[]) => void; vecchio: () => void; avvia: () => void } {
  const avvia = () => { avvio.disabled = true; avvio.textContent = 'Misuro…'; chiedi(); };
  const corpo = h('div', {}), avvio = h('button', { type: 'button', onclick: avvia }, 'Misura questo programma');
  const pronto = () => { avvio.disabled = false; avvio.textContent = 'Misura questo programma'; };
  return { el: h('section', { class: 'confronto' }, h('div', { class: 'comandi' }, avvio, h('span', { class: 'nota' }, 'Lo stesso sorgente viene eseguito sei volte, una per combinazione. Il risultato deve restare identico.')), corpo), avvia,
    vecchio() { pronto(); corpo.replaceChildren(); },
    metti(righe) {
      pronto();
      const base = righe[0]!, max = Math.max(...righe.map(r => r.cicli));
      corpo.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ['Ottimizzazioni', 'Istruzioni nel programma', 'Eseguite', 'Accessi in memoria', 'Cicli', 'Rispetto a prima', 'Risultato'].map(x => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, righe.map(r => h('tr', {}, h('th', { scope: 'row' }, r.nome), h('td', {}, numero(r.statiche)), h('td', {}, numero(r.istruzioni)), h('td', {}, numero(r.accessi)), h('td', {}, numero(r.cicli)),
          h('td', { class: 'barra' }, h('i', { style: `width:${100 * r.cicli / max}%` }), h('span', {}, `${Math.round(100 * r.cicli / base.cicli)}%`)),
          h('td', {}, !r.finito ? 'interrotto: troppo lungo' : r.uscita === base.uscita && r.codice === base.codice ? 'identico' : 'DIVERSO'))))));
    } };
}
