// Ottimizzazioni sull'IR. Tre passate, ognuna corretta da sola: lo studente le accende una per una.
//   propagaCostanti        sostituisce registri con costanti e copie, piega operazioni e rami
//   sottoespressioniComuni non ricalcola un valore che un registro conserva già
//   togliCodiceMorto       elimina calcoli non letti, blocchi irraggiungibili e salti a salti
// Regole comuni: nessuna passata modifica l'IR ricevuto (la UI lo mostra accanto al risultato).
// Le istruzioni trasformate conservano id e pos, così restano collegate al sorgente.
// Nessuna passata crea registri nuovi: nVreg e prossimoId restano uguali.
import type { Blocco, FineIR, FunzioneIR, IstrIR, OpIR, Operando, Opzioni, Vreg } from '../contratti/ir.ts';
import { C, V, testoIR } from '../contratti/ir.ts';
import type { Pos } from '../contratti/lingua.ts';
import { conOperandi, definito, successori, usi } from './analisi.ts';

type Bin = Extract<IstrIR, { k: 'bin' }>;
type Memoria = Extract<IstrIR, { k: 'carica' | 'salva' }>;
type Base = { id: number; pos: Pos };

const copiaDi = (i: Base, dst: Vreg, a: Operando): IstrIR => ({ id: i.id, pos: i.pos, k: 'copia', dst, a });
const binDi = (i: Base, dst: Vreg, op: OpIR, a: Operando, b: Operando): IstrIR => ({ id: i.id, pos: i.pos, k: 'bin', dst, op, a, b });

/** Semantica esatta del contratto: avvolgimento a 32 bit, x/0 = -1, x%0 = x, MIN/-1 = MIN, MIN%-1 = 0, scorrimenti modulo 32. */
export function calcolaCostante(op: OpIR, x: number, y: number): number {
  const a = x | 0, b = y | 0;
  switch (op) {
    case 'add': return (a + b) | 0;
    case 'sub': return (a - b) | 0;
    // Math.imul fa la moltiplicazione modulo 2^32: il prodotto con «*» uscirebbe dai 32 bit.
    case 'mul': return Math.imul(a, b);
    // (a/b)|0 tronca verso zero come il contratto; MIN/-1 = 2^31 che |0 riporta a MIN.
    case 'div': return b === 0 ? -1 : (a / b) | 0;
    case 'rem': return b === 0 ? a : (a % b) | 0;
    case 'and': return a & b;
    case 'or': return a | b;
    case 'xor': return a ^ b;
    // JS usa già i 5 bit bassi dello scorrimento, come RISC-V.
    case 'shl': return a << b;
    case 'sar': return a >> b;
    case 'lt': return a < b ? 1 : 0;
    case 'le': return a <= b ? 1 : 0;
    case 'gt': return a > b ? 1 : 0;
    case 'ge': return a >= b ? 1 : 0;
    // I confronti senza segno guardano i bit come numeri positivi: -1 è il più grande.
    case 'ltu': return (a >>> 0) < (b >>> 0) ? 1 : 0;
    case 'leu': return (a >>> 0) <= (b >>> 0) ? 1 : 0;
    case 'gtu': return (a >>> 0) > (b >>> 0) ? 1 : 0;
    case 'geu': return (a >>> 0) >= (b >>> 0) ? 1 : 0;
    case 'eq': return a === b ? 1 : 0;
    case 'ne': return a !== b ? 1 : 0;
  }
}

// Operazioni commutative: la costante va a destra, così le identità e le chiavi di confronto si trovano sempre.
const COMMUTATIVE: ReadonlySet<OpIR> = new Set<OpIR>(['add', 'mul', 'and', 'or', 'xor', 'eq', 'ne']);
// Confronti che valgono 1 quando i due operandi sono lo stesso registro (x == x, x <= x, ...).
const VERI_SE_UGUALI: ReadonlySet<OpIR> = new Set<OpIR>(['eq', 'le', 'ge', 'leu', 'geu']);

/** Stato delle costanti in un punto: numero = costante, null = molti (non si sa), undefined = non ancora raggiunto. */
type Stato = (number | null | undefined)[];
/** Per ogni registro t = x + c noto nel blocco: serve a fondere due somme consecutive. */
type Somme = Map<Vreg, { x: Vreg; c: number }>;

const valoreOp = (o: Operando, st: Stato): number | null => {
  if (o.k === 'c') return o.c;
  const x = st[o.v];
  return typeof x === 'number' ? x : null;
};

function valoreIstr(i: IstrIR, st: Stato): number | null {
  if (i.k === 'copia') return valoreOp(i.a, st);
  if (i.k === 'bin') {
    const x = valoreOp(i.a, st), y = valoreOp(i.b, st);
    return x === null || y === null ? null : calcolaCostante(i.op, x, y);
  }
  return null; // carica, indirizzi e chiamate: il valore non si conosce a tempo di compilazione
}

function predecessori(f: FunzioneIR): Map<number, number[]> {
  const p = new Map<number, number[]>();
  for (const b of f.blocchi) for (const s of successori(b.fine)) {
    const l = p.get(s);
    if (l) l.push(b.id); else p.set(s, [b.id]);
  }
  return p;
}

// Incontro di due stati: una costante sopravvive solo se tutti i cammini le danno lo stesso valore.
function fondiCost(a: Stato, b: Stato): Stato {
  return a.map((x, n) => {
    const y = b[n];
    if (x === undefined) return y;
    if (y === undefined) return x;
    return x === y ? x : null;
  });
}

function trasferisciCost(b: Blocco, entra: Stato): Stato {
  const st = entra.slice();
  for (const i of b.istr) {
    const d = definito(i);
    if (d !== null) st[d] = valoreIstr(i, st);
  }
  return st;
}

/**
 * Analisi in avanti su tutta la funzione: stato all'ingresso di ogni blocco raggiunto.
 * Idea: iterare fino al punto fisso. All'ingresso della funzione ogni registro è «molti»,
 * così un registro letto prima di essere scritto (variabile non inizializzata) non diventa mai costante.
 */
function costantiIngresso(f: FunzioneIR): Map<number, Stato> {
  const preds = predecessori(f);
  const entrata = f.blocchi[0]!.id;
  const ingresso = new Map<number, Stato>(), uscita = new Map<number, Stato>();
  for (let cambiato = true; cambiato;) {
    cambiato = false;
    for (const b of f.blocchi) {
      let inn: Stato | undefined = b.id === entrata ? new Array<number | null>(f.nVreg).fill(null) : undefined;
      for (const p of preds.get(b.id) ?? []) {
        const o = uscita.get(p);
        if (o) inn = inn ? fondiCost(inn, o) : o;
      }
      if (!inn) continue; // nessun predecessore ancora raggiunto
      ingresso.set(b.id, inn);
      const out = trasferisciCost(b, inn);
      const prima = uscita.get(b.id);
      if (!prima || prima.some((x, n) => x !== out[n])) { uscita.set(b.id, out); cambiato = true; }
    }
  }
  return ingresso;
}

/**
 * Propagazione delle costanti e delle copie, piegatura delle operazioni, dei rami e delle identità.
 * Idea: prima si conosce il valore di ogni registro in ogni blocco (analisi globale); poi si riscrive
 * blocco per blocco. Le copie si seguono solo dentro il blocco, perché IR non è SSA: una copia smette
 * di valere quando la sorgente o la destinazione cambiano.
 */
export function propagaCostanti(f: FunzioneIR): FunzioneIR {
  const ingresso = costantiIngresso(f);
  const blocchi = f.blocchi.map(b => {
    const entra = ingresso.get(b.id);
    return entra ? riscrivi(b, entra) : b; // i blocchi irraggiungibili li toglie togliCodiceMorto
  });
  return { ...f, blocchi };
}

function riscrivi(b: Blocco, entra: Stato): Blocco {
  const st: Stato = entra.slice();
  const copie = new Map<Vreg, Vreg>(); // d vale quanto s finché né d né s vengono riscritti
  const somme: Somme = new Map();
  const sost = (o: Operando): Operando => {
    if (o.k === 'c') return o;
    const c = st[o.v];
    if (typeof c === 'number') return C(c);
    const s = copie.get(o.v);
    return s === undefined ? o : V(s);
  };
  const istr: IstrIR[] = [];
  for (const i0 of b.istr) {
    const i = semplifica(conOperandi(i0, sost), somme);
    const d = definito(i);
    if (d !== null) {
      st[d] = valoreIstr(i, st); // prima di invalidare: l'operando può essere d stesso (x = x + 1)
      for (const [k, s] of copie) if (k === d || s === d) copie.delete(k);
      for (const [k, s] of somme) if (k === d || s.x === d) somme.delete(k);
      if (i.k === 'copia' && i.a.k === 'v' && i.a.v !== d) copie.set(d, i.a.v);
      if (i.k === 'bin' && i.op === 'add' && i.a.k === 'v' && i.b.k === 'c' && i.a.v !== d) somme.set(d, { x: i.a.v, c: i.b.c });
    }
    istr.push(i);
  }
  return { id: b.id, istr, fine: semplificaFine(conOperandi(b.fine, sost)) };
}

function semplifica(i: IstrIR, somme: Somme): IstrIR {
  if (i.k === 'bin') return semplificaBin(i, somme);
  if (i.k === 'carica' || i.k === 'salva') return semplificaMem(i, somme);
  return i;
}

function semplificaBin(i: Bin, somme: Somme): IstrIR {
  let { op, a, b } = i;
  if (a.k === 'c' && b.k === 'c') return copiaDi(i, i.dst, C(calcolaCostante(op, a.c, b.c)));
  if (a.k === 'c' && COMMUTATIVE.has(op)) [a, b] = [b, a];
  // (x + c1) + c2 = x + (c1 + c2): vale solo se x e il registro intermedio non sono cambiati (lo dice somme).
  if (op === 'add' && a.k === 'v' && b.k === 'c') {
    const s = somme.get(a.v);
    if (s) { a = V(s.x); b = C(s.c + b.c); }
  }
  const dst = i.dst, cc = b.k === 'c' ? b.c : null;
  const stessa = a.k === 'v' && b.k === 'v' && a.v === b.v;
  // x * 2^k = x << k: più economico, e vale anche per k = 31 (MIN = 2^31 modulo 2^32).
  const pot = cc !== null && cc !== 0 && (cc & (cc - 1)) === 0 ? 31 - Math.clz32(cc) : -1;
  switch (op) {
    case 'add': if (cc === 0) return copiaDi(i, dst, a); break;
    case 'sub': if (cc === 0) return copiaDi(i, dst, a); if (stessa) return copiaDi(i, dst, C(0)); break;
    case 'mul':
      if (cc === 0) return copiaDi(i, dst, C(0));
      if (cc === 1) return copiaDi(i, dst, a);
      if (pot > 0) return binDi(i, dst, 'shl', a, C(pot));
      break;
    // Nessuna riduzione di x / 2^k a scorrimento: con x negativo darebbe un risultato sbagliato (si arrotonda verso zero).
    // x / x non diventa 1: 0 / 0 vale -1 per il contratto.
    case 'div': if (cc === 1) return copiaDi(i, dst, a); break;
    case 'rem': if (cc === 1 || stessa) return copiaDi(i, dst, C(0)); break;
    case 'and': if (cc === 0) return copiaDi(i, dst, C(0)); if (cc === -1 || stessa) return copiaDi(i, dst, a); break;
    case 'or': if (cc === 0 || stessa) return copiaDi(i, dst, a); if (cc === -1) return copiaDi(i, dst, C(-1)); break;
    case 'xor': if (cc === 0) return copiaDi(i, dst, a); if (stessa) return copiaDi(i, dst, C(0)); break;
    // Lo scorrimento usa solo i 5 bit bassi: per 0, 32, 64... non sposta nulla.
    case 'shl': case 'sar': if (cc !== null && (cc & 31) === 0) return copiaDi(i, dst, a); break;
    case 'eq': case 'le': case 'ge': case 'leu': case 'geu': if (stessa) return copiaDi(i, dst, C(1)); break;
    case 'ne': case 'lt': case 'gt': case 'ltu': case 'gtu': if (stessa) return copiaDi(i, dst, C(0)); break;
  }
  return binDi(i, dst, op, a, b);
}

// Base = p + c con p non cambiato: l'indirizzo finale è p + (c + offset), quindi si fonde nell'offset.
// Base costante: l'indirizzo è già noto e si scrive tutto nella base.
function semplificaMem(i: Memoria, somme: Somme): IstrIR {
  let base = i.base, offset = i.offset;
  if (base.k === 'v') {
    const s = somme.get(base.v);
    if (s) { base = V(s.x); offset = (offset + s.c) | 0; }
  }
  if (base.k === 'c') { base = C(base.c + offset); offset = 0; }
  return { ...i, base, offset };
}

function semplificaFine(f: FineIR): FineIR {
  if (f.k !== 'ramifica') return f;
  const { a, b, op } = f;
  let vero: boolean | null = null;
  if (a.k === 'c' && b.k === 'c') vero = calcolaCostante(op, a.c, b.c) !== 0;
  else if (a.k === 'v' && b.k === 'v' && a.v === b.v) vero = VERI_SE_UGUALI.has(op);
  if (vero === null) return f;
  return { id: f.id, pos: f.pos, k: 'salta', a: vero ? f.vero : f.falso };
}

// ---------------------------------------------------------------------------------------------
// Sottoespressioni comuni

interface Voce { tiene: Operando; dipende: Vreg[]; memoria: boolean } // tiene: registro (o costante) che conserva il valore
type Disponibili = Map<string, Voce>;

/**
 * Un indirizzo costante appartiene a un dispositivo (console, timer, disco): leggerlo due volte può dare due valori,
 * e la lettura stessa può avere effetti. Come `volatile` in C, questi accessi non si uniscono e non si tolgono.
 */
const dispositivo = (base: Operando): boolean => base.k === 'c';

const rep = (o: Operando): string => (o.k === 'v' ? `%${o.v}` : `${o.c}`);
const chiaveCarica = (dim: 1 | 4, base: Operando, offset: number): string => `load${dim}[${rep(base)}+${offset}]`;

/** Chiave dell'espressione calcolata da i, se è un valore che si può riusare. */
function espressione(i: IstrIR): { chiave: string; dipende: Vreg[]; memoria: boolean } | null {
  switch (i.k) {
    case 'bin': {
      let a = rep(i.a), b = rep(i.b);
      if (COMMUTATIVE.has(i.op) && a > b) [a, b] = [b, a]; // a+b e b+a sono la stessa espressione
      return { chiave: `${i.op}(${a},${b})`, dipende: usi(i), memoria: false };
    }
    case 'indLocale': return { chiave: `&slot${i.slot}`, dipende: [], memoria: false };
    case 'indGlobale': return { chiave: `&${i.nome}`, dipende: [], memoria: false };
    case 'carica': return dispositivo(i.base) ? null : { chiave: chiaveCarica(i.dim, i.base, i.offset), dipende: usi(i), memoria: true };
    default: return null;
  }
}

function uccidi(st: Disponibili, morta: (v: Voce) => boolean): void {
  for (const [k, v] of st) if (morta(v)) st.delete(k);
}

const uguaglia = (x: Operando, y: Operando): boolean => (x.k === 'c' ? y.k === 'c' && x.c === y.c : y.k === 'v' && x.v === y.v);

/** Un passo del trasferimento: aggiorna le espressioni disponibili dopo i. Vale per l'analisi e per la riscrittura. */
function passoCse(i: IstrIR, st: Disponibili): void {
  if (i.k === 'salva') {
    // Una scrittura può toccare qualunque carica (non si fanno analisi di alias): le uccide tutte.
    uccidi(st, v => v.memoria);
    // Il valore scritto torna alla carica dello stesso indirizzo. Con dim 1 solo se è sicuramente 0..255:
    // la carica estende con zeri e un valore più grande verrebbe troncato.
    const valoreNoto = i.dim === 4 || (i.val.k === 'c' && i.val.c >= 0 && i.val.c <= 255);
    const indirizzoNonVal = !(i.val.k === 'v' && i.base.k === 'v' && i.val.v === i.base.v);
    if (valoreNoto && indirizzoNonVal && !dispositivo(i.base)) {
      st.set(chiaveCarica(i.dim, i.base, i.offset), { tiene: i.val, dipende: i.base.k === 'v' ? [i.base.v] : [], memoria: true });
    }
    return;
  }
  if (i.k === 'chiama' || i.k === 'sistema') uccidi(st, v => v.memoria); // il codice chiamato può scrivere in memoria
  const d = definito(i);
  if (d === null) return;
  // d cambia: muoiono le espressioni che lo leggono e quelle conservate in d.
  uccidi(st, v => v.dipende.includes(d) || (v.tiene.k === 'v' && v.tiene.v === d));
  const e = espressione(i);
  // x = x + 1 non genera l'espressione x + 1: il suo operando è già cambiato.
  if (e && !e.dipende.includes(d)) st.set(e.chiave, { tiene: V(d), dipende: e.dipende, memoria: e.memoria });
}

// Incontro: un'espressione resta disponibile solo se tutti i cammini la tengono nello stesso registro.
function fondiDisp(a: Disponibili, b: Disponibili): Disponibili {
  const r: Disponibili = new Map();
  for (const [k, v] of a) {
    const w = b.get(k);
    if (w && uguaglia(v.tiene, w.tiene)) r.set(k, v);
  }
  return r;
}

const ugualiDisp = (a: Disponibili, b: Disponibili): boolean =>
  a.size === b.size && [...a].every(([k, v]) => { const w = b.get(k); return w !== undefined && uguaglia(v.tiene, w.tiene); });

/**
 * Espressioni disponibili all'ingresso di ogni blocco, analisi globale all'avanti.
 * Idea: un'espressione è riusabile se OGNI cammino che arriva al punto l'ha calcolata nello stesso registro
 * e nessuno dei suoi operandi né quel registro è cambiato dopo. Il punto fisso parte da «tutto disponibile»
 * per i blocchi non ancora visitati, come nella versione classica dell'analisi.
 */
function cseIngresso(f: FunzioneIR): Map<number, Disponibili> {
  const preds = predecessori(f);
  const entrata = f.blocchi[0]!.id;
  const ingresso = new Map<number, Disponibili>(), uscita = new Map<number, Disponibili>();
  for (let cambiato = true; cambiato;) {
    cambiato = false;
    for (const b of f.blocchi) {
      let inn: Disponibili | undefined = b.id === entrata ? new Map() : undefined; // dall'esterno non c'è nulla
      for (const p of preds.get(b.id) ?? []) {
        const o = uscita.get(p);
        if (o) inn = inn ? fondiDisp(inn, o) : o;
      }
      if (!inn) continue;
      ingresso.set(b.id, inn);
      const out: Disponibili = new Map(inn);
      for (const i of b.istr) passoCse(i, out);
      const prima = uscita.get(b.id);
      if (!prima || !ugualiDisp(prima, out)) { uscita.set(b.id, out); cambiato = true; }
    }
  }
  return ingresso;
}

/**
 * Sostituisce con una copia ogni calcolo il cui valore è già in un registro.
 * Idea: il trasferimento è lo stesso per l'analisi e per la riscrittura; così la riscrittura
 * vede esattamente le stesse disponibilità su cui l'analisi ha ragionato.
 */
export function sottoespressioniComuni(f: FunzioneIR): FunzioneIR {
  const ingresso = cseIngresso(f);
  const blocchi = f.blocchi.map((b): Blocco => {
    const entra = ingresso.get(b.id);
    if (!entra) return b;
    const st: Disponibili = new Map(entra);
    const istr: IstrIR[] = [];
    for (const i of b.istr) {
      const e = espressione(i), d = definito(i);
      const h = e && d !== null ? st.get(e.chiave) : undefined;
      istr.push(h && d !== null ? copiaDi(i, d, h.tiene) : i);
      passoCse(i, st);
    }
    return { id: b.id, istr, fine: b.fine };
  });
  return { ...f, blocchi };
}

// ---------------------------------------------------------------------------------------------
// Codice morto

const SENZA_EFFETTI = (i: IstrIR): boolean => i.k === 'bin' || i.k === 'copia' || (i.k === 'carica' && !dispositivo(i.base)) || i.k === 'indLocale' || i.k === 'indGlobale';

/**
 * Elimina ciò che non ha effetti e non è letto, poi blocchi irraggiungibili, salti a salti e blocchi fusi.
 * Idea: ripetere le quattro operazioni finché non cambiano più. Un giro cambia la forma e apre strade agli altri:
 * un ramo che diventa salto rende morti i calcoli che guidavano la sua condizione. Il ciclo si ferma quando
 * un giro non cambia nulla (ogni giro che cambia riduce istruzioni, blocchi o salti: la terminazione è certa).
 */
export function togliCodiceMorto(f: FunzioneIR): FunzioneIR {
  let cur = f;
  for (let giro = 0; giro < 1000; giro++) {
    const nuovo = unGiroMorto(cur);
    if (nuovo === cur) break;
    cur = nuovo;
  }
  return cur;
}

/** Dove porta un salto: attraversa i blocchi vuoti che saltano altrove. Un ciclo di salti vuoti si lascia com'è. */
function creaRisolvi(per: Map<number, Blocco>): (id: number) => number {
  return (id: number): number => {
    const visti = new Set<number>();
    let cur = id;
    for (;;) {
      const b = per.get(cur);
      if (!b || b.istr.length > 0 || b.fine.k !== 'salta') return cur;
      if (visti.has(cur)) return id;
      visti.add(cur);
      cur = b.fine.a;
    }
  };
}

/** Thread dei salti sulle uscite di un blocco; un ramo con due uscite uguali diventa un salto. Restituisce b se nulla cambia. */
function sistemaFine(b: Blocco, risolvi: (id: number) => number): Blocco {
  const x = b.fine;
  if (x.k === 'salta') {
    const a = risolvi(x.a);
    return a === x.a ? b : { ...b, fine: { ...x, a } };
  }
  if (x.k === 'ramifica') {
    const vero = risolvi(x.vero), falso = risolvi(x.falso);
    if (vero === falso) return { ...b, fine: { id: x.id, pos: x.pos, k: 'salta', a: vero } };
    return vero === x.vero && falso === x.falso ? b : { ...b, fine: { ...x, vero, falso } };
  }
  return b;
}

function unGiroMorto(f: FunzioneIR): FunzioneIR {
  const entrata = f.blocchi[0]!.id;
  // 1. Thread dei salti.
  const per = new Map<number, Blocco>(f.blocchi.map((b): [number, Blocco] => [b.id, b]));
  const risolvi = creaRisolvi(per);
  let blocchi = f.blocchi.map(b => sistemaFine(b, risolvi));

  // 2. Blocchi irraggiungibili dall'ingresso (l'ingresso resta sempre, anche se nessuno vi salta).
  const vivi = new Set<number>();
  const pila = [entrata];
  const adesso = new Map<number, Blocco>(blocchi.map((b): [number, Blocco] => [b.id, b]));
  while (pila.length > 0) {
    const id = pila.pop()!;
    if (vivi.has(id)) continue;
    vivi.add(id);
    for (const s of successori(adesso.get(id)!.fine)) pila.push(s);
  }
  blocchi = blocchi.filter(b => vivi.has(b.id));

  // 3. Fusione: a salta a b e a è l'unico predecessore di b, allora b diventa parte di a.
  // L'ingresso non si fonde mai in un altro blocco e non viene assorbito, così resta il primo.
  for (let cambiato = true; cambiato;) {
    cambiato = false;
    const archi = new Map<number, number>();
    for (const b of blocchi) for (const s of successori(b.fine)) archi.set(s, (archi.get(s) ?? 0) + 1);
    for (const a of blocchi) {
      if (a.fine.k !== 'salta') continue;
      const id = a.fine.a;
      const b = blocchi.find(x => x.id === id);
      if (!b || b.id === a.id || b.id === entrata || archi.get(b.id) !== 1) continue;
      blocchi = blocchi
        .filter(x => x !== b)
        .map(x => (x === a ? { id: a.id, istr: [...a.istr, ...b.istr], fine: b.fine } : x));
      cambiato = true;
      break;
    }
  }

  // 4. Istruzioni morte, con thread dei salti fatto strada facendo (vedi eliminaMorte).
  blocchi = eliminaMorte(blocchi, f.nVreg);

  const cambiato = blocchi.length !== f.blocchi.length || blocchi.some((b, n) => b !== f.blocchi[n]);
  return cambiato ? { ...f, blocchi } : f;
}

// Vivi come bitset: un Uint32Array con un bit per registro virtuale. Molto più leggero di un Set quando i registri sono migliaia.
const metti = (s: Uint32Array, v: number): void => { s[v >>> 5]! |= 1 << (v & 31); };
const via = (s: Uint32Array, v: number): void => { s[v >>> 5]! &= ~(1 << (v & 31)); };
const ha = (s: Uint32Array, v: number): boolean => (s[v >>> 5]! & (1 << (v & 31))) !== 0;
const uguali = (a: Uint32Array, b: Uint32Array): boolean => a.every((x, n) => x === b[n]);

/**
 * Una passata all'indietro di un blocco con i vivi in uscita `vivo` (array nuovo, modificabile). Se `togli`,
 * toglie le istruzioni morte e le auto-copie. Restituisce il blocco e i vivi in ingresso.
 */
function passaIndietro(b: Blocco, vivo: Uint32Array, togli: boolean): { blocco: Blocco; entra: Uint32Array } {
  for (const v of usi(b.fine)) metti(vivo, v);
  const istr: IstrIR[] = [];
  for (let n = b.istr.length - 1; n >= 0; n--) {
    let i = b.istr[n]!;
    // Una chiamata resta sempre; se il risultato non serve, dst diventa null.
    if ((i.k === 'chiama' || i.k === 'sistema') && i.dst !== null && !ha(vivo, i.dst)) i = { ...i, dst: null };
    const d = definito(i);
    const autocopia = i.k === 'copia' && i.a.k === 'v' && i.a.v === i.dst;
    if (togli && (autocopia || (d !== null && !ha(vivo, d) && SENZA_EFFETTI(i)))) continue;
    if (d !== null) via(vivo, d);
    for (const v of usi(i)) metti(vivo, v);
    istr.push(i);
  }
  istr.reverse();
  const cambiato = istr.length !== b.istr.length || istr.some((x, n) => x !== b.istr[n]);
  return { blocco: cambiato ? { ...b, istr } : b, entra: vivo };
}

/**
 * Toglie le istruzioni morte e fa il thread dei salti nello stesso giro. Idea: prima i vivi esatti del programma
 * attuale (punto fisso all'indietro, senza rimuovere nulla). Poi passate all'indietro: ogni blocco si sistema
 * (thread dei salti) e si ripulisce con i vivi dei successori già aggiornati. Un ramo che diventa salto lascia
 * morti i calcoli che guidavano la sua condizione, e questi si tolgono nella stessa passata: una catena lunga si
 * smonta in poche passate invece di un blocco per giro. I vivi usati sono sovrastime: togliere può solo ridurli,
 * quindi togliere con loro è sicuro.
 */
function eliminaMorte(blocchi: Blocco[], nVreg: number): Blocco[] {
  const W = Math.max(1, Math.ceil(nVreg / 32));
  const entra = new Map<number, Uint32Array>(blocchi.map((b): [number, Uint32Array] => [b.id, new Uint32Array(W)]));
  const uscitaDi = (b: Blocco): Uint32Array => {
    const u = new Uint32Array(W);
    for (const s of successori(b.fine)) {
      const e = entra.get(s)!;
      for (let w = 0; w < W; w++) u[w]! |= e[w]!;
    }
    return u;
  };
  for (let cambiato = true; cambiato;) {
    cambiato = false;
    for (let n = blocchi.length - 1; n >= 0; n--) {
      const b = blocchi[n]!;
      const nuovo = passaIndietro(b, uscitaDi(b), false).entra;
      if (!uguali(entra.get(b.id)!, nuovo)) { entra.set(b.id, nuovo); cambiato = true; }
    }
  }
  const out = blocchi.slice();
  const per = new Map<number, Blocco>(out.map((b): [number, Blocco] => [b.id, b]));
  const risolvi = creaRisolvi(per);
  for (let cambiato = true; cambiato;) {
    cambiato = false;
    for (let n = out.length - 1; n >= 0; n--) {
      const prima = out[n]!;
      const b = sistemaFine(prima, risolvi);
      if (b !== prima) cambiato = true;
      const r = passaIndietro(b, uscitaDi(b), true);
      if (!uguali(entra.get(b.id)!, r.entra)) { entra.set(b.id, r.entra); cambiato = true; }
      if (r.blocco !== prima) {
        if (r.blocco.istr.length !== prima.istr.length) cambiato = true;
        out[n] = r.blocco;
        per.set(r.blocco.id, r.blocco);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

/** Forma testuale della funzione: serve a sapere se una passata ha cambiato qualcosa. */
function firma(f: FunzioneIR): string {
  return f.blocchi.map(b => `B${b.id}{${b.istr.map(testoIR).join(';')}|${testoIR(b.fine)}}`).join('\n');
}

/**
 * Applica le passate attive, nell'ordine costanti -> sottoespressioni -> codice morto, finché cambia qualcosa
 * (al più 10 giri). Con tutte spente restituisce f stessa.
 */
export function ottimizza(f: FunzioneIR, o: Opzioni): FunzioneIR {
  if (!o.costanti && !o.sottoespressioni && !o.codiceMorto) return f;
  let cur = f;
  for (let giro = 0; giro < 10; giro++) {
    const prima = firma(cur);
    if (o.costanti) cur = propagaCostanti(cur);
    if (o.sottoespressioni) cur = sottoespressioniComuni(cur);
    if (o.codiceMorto) cur = togliCodiceMorto(cur);
    if (firma(cur) === prima) break;
  }
  return cur;
}
