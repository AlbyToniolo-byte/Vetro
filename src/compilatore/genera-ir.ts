// Dall'albero tipato all'IR. Le regole di valutazione sono quelle di CONTRATTI.md: tutto da sinistra a destra.
import type { AlberoTipato, Espr, Iniz, Istr, OpBin, Pos, Simbolo, Tipo } from '../contratti/lingua.ts';
import { CHAR, decadi, dimTipo, allinTipo } from '../contratti/lingua.ts';
import type { Blocco, DatoGlobale, FineIR, FunzioneIR, IstrIR, ModuloIR, OpConfronto, OpIR, Operando, Vreg } from '../contratti/ir.ts';
import { C, V } from '../contratti/ir.ts';
import { calcolaCostante } from './ottimizza.ts';
import { figli } from '../linguaggio/visita.ts';
import { valutaCostante } from '../linguaggio/tipi.ts';

type SenzaBase<T> = T extends unknown ? Omit<T, 'id' | 'pos'> : never;
type Posto = { k: 'reg'; v: Vreg } | { k: 'mem'; base: Operando; offset: number };

const ARIT: Partial<Record<OpBin, OpIR>> = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'rem', '&': 'and', '|': 'or', '^': 'xor', '<<': 'shl', '>>': 'sar' };
const CONF: Partial<Record<OpBin, OpConfronto>> = { '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge', '==': 'eq', '!=': 'ne' };
const SENZA_SEGNO: Partial<Record<OpConfronto, OpConfronto>> = { lt: 'ltu', le: 'leu', gt: 'gtu', ge: 'geu' };

const codifica = (s: string) => Uint8Array.from(s + '\0', c => c.charCodeAt(0));
const assegnaQualcosa = (e: Espr): boolean =>
  e.k === 'assegna' || e.k === 'passo' || figli(e).some(f => assegnaQualcosa(f as Espr));

export function generaIR(a: AlberoTipato): ModuloIR {
  const dati: DatoGlobale[] = [];
  const costanti = new Map(a.dichiarazioni.flatMap(d => (d.k === 'costante' ? [[d.nome, d.valore] as const] : [])));
  const ctx = { costante: (n: string) => costanti.get(n), structs: a.structs };
  const testi = new Map<string, string>();
  const etichettaTesto = (s: string): string => {
    let nome = testi.get(s);
    if (!nome) {
      testi.set(s, nome = `.T${testi.size}`);
      const byte = codifica(s);
      dati.push({ nome, allin: 1, dim: byte.length, byte, puntatori: [], costante: true, tipo: null });
    }
    return nome;
  };

  for (const d of a.dichiarazioni) if (d.k === 'globale') {
    const dim = dimTipo(d.tipo, a.structs), dato: DatoGlobale = { nome: d.nome, allin: Math.max(4, allinTipo(d.tipo, a.structs)), dim, byte: null, puntatori: [], costante: false, tipo: d.tipo };
    if (d.iniz) {
      const byte = dato.byte = new Uint8Array(dim), vista = new DataView(byte.buffer);
      const metti = (e: Espr, t: Tipo, off: number) => {
        if (e.k === 'testo') dato.puntatori.push({ offset: off, nome: etichettaTesto(e.valore) });
        else if (t.k === 'char') vista.setUint8(off, valutaCostante(e, ctx) & 255);
        else vista.setInt32(off, valutaCostante(e, ctx), true);
      };
      if (d.iniz.k === 'lista') {
        const el = (d.tipo as Tipo & { k: 'array' }).di;
        d.iniz.valori.forEach((v, i) => metti(v, el, i * dimTipo(el, a.structs)));
      } else if (d.iniz.k === 'testo' && d.tipo.k === 'array') byte.set(codifica(d.iniz.valore).subarray(0, dim));
      else metti(d.iniz, d.tipo, 0);
      if (!dato.puntatori.length && byte.every(b => b === 0)) dato.byte = null;
    }
    dati.push(dato);
  }

  const funzioni: FunzioneIR[] = [];
  for (const d of a.dichiarazioni) if (d.k === 'funzione' && d.corpo) funzioni.push(generaFunzione(d as typeof d & { corpo: Istr }, a, etichettaTesto));
  return { funzioni, dati };
}

function generaFunzione(d: { nome: string; ritorno: Tipo; parametri: { nome: string; tipo: Tipo; pos: Pos; simbolo: Simbolo | null }[]; corpo: Istr; pos: Pos },
  a: AlberoTipato, etichettaTesto: (s: string) => string): FunzioneIR {
  const f: FunzioneIR = { nome: d.nome, parametri: [], blocchi: [], slot: [], nVreg: 0, nomi: new Map(), prossimoId: 0 };
  const posto = new Map<number, { vreg: Vreg } | { slot: number }>(); // per id del simbolo
  const cicli: { esci: number; continua: number }[] = [];
  let nBlocchi = 0, pos = d.pos;
  let blocco!: Blocco & { chiuso: boolean };

  const dim = (t: Tipo) => dimTipo(t, a.structs);
  const vreg = () => f.nVreg++;
  const nuovo = () => nBlocchi++;
  const apri = (id: number) => { blocco = { id, istr: [], fine: null as unknown as FineIR, chiuso: false }; f.blocchi.push(blocco); };
  const metti = (i: SenzaBase<IstrIR>) => {
    // Codice dopo return o break: finisce in un blocco irraggiungibile, che «codice morto» saprà togliere.
    if (blocco.chiuso) apri(nuovo());
    blocco.istr.push({ ...i, id: f.prossimoId++, pos } as IstrIR);
  };
  const chiudi = (x: SenzaBase<FineIR>) => {
    if (blocco.chiuso) return;
    blocco.fine = { ...x, id: f.prossimoId++, pos } as FineIR;
    blocco.chiuso = true;
  };
  const vai = (id: number) => { chiudi({ k: 'salta', a: id }); };
  const calcola = (op: OpIR, x: Operando, y: Operando): Operando => { const dst = vreg(); metti({ k: 'bin', dst, op, a: x, b: y }); return V(dst); };

  /** Se x è il registro di una variabile e ciò che segue potrebbe riassegnarla, ne fissa ora il valore. */
  const fissa = (x: Operando, dopo: Espr[]): Operando => {
    if (x.k === 'c' || !f.nomi.has(x.v) || !dopo.some(assegnaQualcosa)) return x;
    const dst = vreg(); metti({ k: 'copia', dst, a: x }); return V(dst);
  };
  const converti = (x: Operando, da: Tipo, verso: Tipo): Operando =>
    verso.k !== 'char' || da.k === 'char' ? x : x.k === 'c' ? C(x.c & 255) : calcola('and', x, C(255));
  const scala = (x: Operando, t: Tipo): Operando => { const n = dim(t); return n === 1 ? x : x.k === 'c' ? C(Math.imul(x.c, n)) : calcola('mul', x, C(n)); };

  function luogo(e: Espr): Posto {
    pos = e.pos;
    switch (e.k) {
      case 'nome': {
        const s = e.simbolo!, p = posto.get(s.id), dst = p && 'vreg' in p ? p.vreg : vreg();
        if (!p) metti({ k: 'indGlobale', dst, nome: s.nome });
        else if ('slot' in p) metti({ k: 'indLocale', dst, slot: p.slot });
        else return { k: 'reg', v: dst };
        return { k: 'mem', base: V(dst), offset: 0 };
      }
      case 'unario': return { k: 'mem', base: valore(e.su), offset: 0 }; // solo '*'
      case 'indice': {
        const el = e.tipo, base = fissa(valore(e.base), [e.indice]), i = valore(e.indice);
        pos = e.pos;
        const passo = scala(i, el);
        return passo.k === 'c' ? { k: 'mem', base, offset: passo.c } : { k: 'mem', base: calcola('add', base, passo), offset: 0 };
      }
      case 'campo': {
        if (e.freccia) return { k: 'mem', base: valore(e.base), offset: e.offset };
        const l = luogo(e.base) as Posto & { k: 'mem' };
        return { ...l, offset: l.offset + e.offset };
      }
      case 'testo': { const dst = vreg(); metti({ k: 'indGlobale', dst, nome: etichettaTesto(e.valore) }); return { k: 'mem', base: V(dst), offset: 0 }; }
      default: throw new Error(`non assegnabile: ${e.k}`);
    }
  }
  const indirizzo = (e: Espr): Operando => {
    const l = luogo(e) as Posto & { k: 'mem' };
    return l.offset ? calcola('add', l.base, C(l.offset)) : l.base;
  };
  const leggi = (l: Posto, t: Tipo): Operando => {
    if (l.k === 'reg') return V(l.v);
    const dst = vreg(); metti({ k: 'carica', dst, base: l.base, offset: l.offset, dim: t.k === 'char' ? 1 : 4 }); return V(dst);
  };
  const scrivi = (l: Posto, t: Tipo, val: Operando) => {
    if (l.k === 'reg') metti({ k: 'copia', dst: l.v, a: val });
    else metti({ k: 'salva', base: l.base, offset: l.offset, val, dim: t.k === 'char' ? 1 : 4 });
  };

  function binario(op: OpBin, x: Operando, tx: Tipo, y: Operando, ty: Tipo): Operando {
    tx = decadi(tx); ty = decadi(ty);
    const c = CONF[op];
    if (c) return calcola(tx.k === 'punt' || ty.k === 'punt' ? SENZA_SEGNO[c] ?? c : c, x, y);
    if (tx.k === 'punt' && ty.k === 'punt') { const n = dim(tx.a), d = calcola('sub', x, y); return n === 1 ? d : calcola('div', d, C(n)); }
    if (tx.k === 'punt') y = scala(y, tx.a);
    else if (ty.k === 'punt') x = scala(x, ty.a);
    return calcola(ARIT[op]!, x, y);
  }

  function valore(e: Espr): Operando {
    pos = e.pos;
    // Un array o una struct «valgono» il proprio indirizzo.
    if ((e.tipo.k === 'array' || e.tipo.k === 'struct') && e.k !== 'cast' && e.k !== 'condiz') return indirizzo(e);
    switch (e.k) {
      case 'numero': case 'sizeof': return C(e.valore);
      case 'nome': return e.simbolo!.genere === 'costante' ? C(e.simbolo!.valore!) : leggi(luogo(e), e.tipo);
      case 'indice': case 'campo': return leggi(luogo(e), e.tipo);
      case 'cast': {
        // `*(int*)(BASE + 4)`: l'indirizzo di un dispositivo deve restare riconoscibile come costante anche senza ottimizzazioni.
        const c = e.tipo.k === 'punt' ? costante(e.su) : null;
        if (c !== null) return C(c);
        return converti(valore(e.su), decadi(e.su.tipo), e.tipo);
      }
      case 'unario': {
        if (e.op === '*') return leggi(luogo(e), e.tipo);
        if (e.op === '&') return indirizzo(e.su);
        const x = valore(e.su); pos = e.pos;
        return e.op === '-' ? calcola('sub', C(0), x) : e.op === '~' ? calcola('xor', x, C(-1)) : calcola('eq', x, C(0));
      }
      case 'binario': {
        const x = fissa(valore(e.a), [e.b]), y = valore(e.b);
        pos = e.pos;
        return binario(e.op, x, e.a.tipo, y, e.b.tipo);
      }
      case 'logico': {
        const dst = vreg(), si = nuovo(), no = nuovo(), fine = nuovo();
        condizione(e, si, no); pos = e.pos;
        apri(si); metti({ k: 'copia', dst, a: C(1) }); vai(fine);
        apri(no); metti({ k: 'copia', dst, a: C(0) }); vai(fine);
        apri(fine); return V(dst);
      }
      case 'condiz': {
        const dst = vreg(), si = nuovo(), no = nuovo(), fine = nuovo();
        condizione(e.cond, si, no);
        for (const [b, x] of [[si, e.si], [no, e.no]] as const) { apri(b); const v = valore(x); metti({ k: 'copia', dst, a: v }); vai(fine); }
        apri(fine); return V(dst);
      }
      case 'assegna': {
        const l = fissaPosto(luogo(e.sin), e.des);
        if (e.op === null) {
          const v = converti(valore(e.des), decadi(e.des.tipo), e.sin.tipo); pos = e.pos;
          scrivi(l, e.sin.tipo, v); return v;
        }
        const vecchio = fissa(leggi(l, e.sin.tipo), [e.des]), y = valore(e.des);
        pos = e.pos;
        const v = converti(binario(e.op, vecchio, e.sin.tipo, y, e.des.tipo), { k: 'int' }, e.sin.tipo);
        scrivi(l, e.sin.tipo, v); return v;
      }
      case 'passo': {
        const t = e.su.tipo, l = luogo(e.su); let vecchio = leggi(l, t);
        pos = e.pos;
        // Il postfisso vale il vecchio valore: se la variabile è in un registro va copiato prima di cambiarla.
        if (!e.prefisso && l.k === 'reg') { const c = vreg(); metti({ k: 'copia', dst: c, a: vecchio }); vecchio = V(c); }
        const nuovoVal = converti(calcola(e.op === '++' ? 'add' : 'sub', vecchio, C(t.k === 'punt' ? dim(t.a) : 1)), { k: 'int' }, t);
        scrivi(l, t, nuovoVal);
        return e.prefisso ? nuovoVal : vecchio;
      }
      case 'chiama': {
        const s = e.simbolo!;
        const args = e.args.map((x, i) => {
          const t = s.parametri![i]!;
          return fissa(converti(valore(x), decadi(x.tipo), t), e.args.slice(i + 1));
        });
        pos = e.pos;
        const dst = s.tipo.k === 'void' ? null : vreg();
        if (s.genere === 'sistema') metti({ k: 'sistema', dst, numero: s.numero!, args });
        else metti({ k: 'chiama', dst, nome: s.nome, args });
        return dst === null ? C(0) : V(dst);
      }
      default: throw new Error(`espressione inattesa: ${e.k}`);
    }
  }
  const fissaPosto = (l: Posto, dopo: Espr): Posto => (l.k === 'reg' ? l : { ...l, base: fissa(l.base, [dopo]) });

  /** Salta a `si` o `no` senza materializzare 0/1: è così che il corto circuito diventa controllo di flusso. */
  function condizione(e: Espr, si: number, no: number): void {
    if (e.k === 'logico') {
      const mezzo = nuovo();
      if (e.op === '&&') condizione(e.a, mezzo, no); else condizione(e.a, si, mezzo);
      apri(mezzo); condizione(e.b, si, no);
    } else if (e.k === 'unario' && e.op === '!') condizione(e.su, no, si);
    else if (e.k === 'binario' && CONF[e.op]) {
      const x = fissa(valore(e.a), [e.b]), y = valore(e.b), c = CONF[e.op]!;
      pos = e.pos;
      const senza = decadi(e.a.tipo).k === 'punt' || decadi(e.b.tipo).k === 'punt';
      if (blocco.chiuso) apri(nuovo());
      chiudi({ k: 'ramifica', op: senza ? SENZA_SEGNO[c] ?? c : c, a: x, b: y, vero: si, falso: no });
    } else {
      const x = valore(e); pos = e.pos;
      if (blocco.chiuso) apri(nuovo());
      chiudi({ k: 'ramifica', op: 'ne', a: x, b: C(0), vero: si, falso: no });
    }
  }

  /** Ripete corpo(i) per i da `da` a `a-1`: evita migliaia di store per inizializzare un array grande. */
  function ripeti(da: number, fino: number, corpo: (i: Operando) => void): void {
    if (fino - da <= 8) { for (let i = da; i < fino; i++) corpo(C(i)); return; }
    const i = vreg(), testa = nuovo(), fine = nuovo();
    metti({ k: 'copia', dst: i, a: C(da) }); vai(testa);
    apri(testa); corpo(V(i)); metti({ k: 'bin', dst: i, op: 'add', a: V(i), b: C(1) });
    chiudi({ k: 'ramifica', op: 'lt', a: V(i), b: C(fino), vero: testa, falso: fine });
    apri(fine);
  }
  function inizializza(s: Simbolo, iniz: Iniz): void {
    const p = posto.get(s.id)!, t = s.tipo;
    if (t.k !== 'array') {
      const v = converti(valore(iniz as Espr), decadi((iniz as Espr).tipo), t); pos = iniz.pos;
      if ('vreg' in p) metti({ k: 'copia', dst: p.vreg, a: v });
      else { const b = vreg(); metti({ k: 'indLocale', dst: b, slot: p.slot }); scrivi({ k: 'mem', base: V(b), offset: 0 }, t, v); }
      return;
    }
    const b = vreg(), n = dim(t.di);
    metti({ k: 'indLocale', dst: b, slot: (p as { slot: number }).slot });
    const elemento = (base: Operando, i: Operando): Posto => i.k === 'c' ? { k: 'mem', base, offset: i.c * n } : { k: 'mem', base: calcola('add', base, scala(i, t.di)), offset: 0 };
    let pieni: number;
    if (iniz.k === 'testo') {
      const o = vreg(); metti({ k: 'indGlobale', dst: o, nome: etichettaTesto(iniz.valore) });
      pieni = Math.min(iniz.valore.length + 1, t.n);
      ripeti(0, pieni, i => scrivi(elemento(V(b), i), CHAR, leggi(elemento(V(o), i), CHAR)));
    } else {
      const valori = (iniz as Iniz & { k: 'lista' }).valori;
      pieni = valori.length;
      valori.forEach((x, i) => { const v = converti(valore(x), decadi(x.tipo), t.di); scrivi(elemento(V(b), C(i)), t.di, v); });
      pos = iniz.pos;
    }
    ripeti(pieni, t.n, i => scrivi(elemento(V(b), i), t.di, C(0)));
  }

  function istruzione(i: Istr): void {
    pos = i.pos;
    switch (i.k) {
      case 'blocco': i.corpo.forEach(istruzione); break;
      case 'vuota': break;
      case 'espr': valore(i.espr); break;
      case 'dichiara': colloca(i.simbolo!); if (i.iniz) inizializza(i.simbolo!, i.iniz); break;
      case 'se': {
        const si = nuovo(), no = i.altrimenti ? nuovo() : -1, fine = nuovo();
        condizione(i.cond, si, i.altrimenti ? no : fine);
        apri(si); istruzione(i.allora); vai(fine);
        if (i.altrimenti) { apri(no); istruzione(i.altrimenti); vai(fine); }
        apri(fine); break;
      }
      case 'mentre': {
        const testa = nuovo(), corpo = nuovo(), fine = nuovo();
        vai(testa); apri(testa); condizione(i.cond, corpo, fine);
        cicli.push({ esci: fine, continua: testa });
        apri(corpo); istruzione(i.corpo); pos = i.cond.pos; vai(testa);
        cicli.pop(); apri(fine); break;
      }
      case 'fai': {
        const corpo = nuovo(), prova = nuovo(), fine = nuovo();
        vai(corpo); apri(corpo);
        cicli.push({ esci: fine, continua: prova }); istruzione(i.corpo); cicli.pop();
        vai(prova); apri(prova); condizione(i.cond, corpo, fine); apri(fine); break;
      }
      case 'per': {
        const testa = nuovo(), corpo = nuovo(), passo = nuovo(), fine = nuovo();
        i.iniz.forEach(istruzione); vai(testa); apri(testa);
        if (i.cond) condizione(i.cond, corpo, fine); else vai(corpo);
        cicli.push({ esci: fine, continua: passo });
        apri(corpo); istruzione(i.corpo); vai(passo);
        cicli.pop();
        apri(passo); if (i.passo) valore(i.passo); vai(testa); apri(fine); break;
      }
      case 'ritorna': {
        const v = i.valore ? converti(valore(i.valore), decadi(i.valore.tipo), d.ritorno) : null;
        pos = i.pos;
        if (blocco.chiuso) apri(nuovo());
        chiudi({ k: 'ritorna', val: v }); break;
      }
      case 'interrompi': if (blocco.chiuso) apri(nuovo()); vai(cicli.at(-1)!.esci); break;
      case 'continua': if (blocco.chiuso) apri(nuovo()); vai(cicli.at(-1)!.continua); break;
    }
  }
  /** Uno scalare di cui nessuno prende l'indirizzo vive in un registro virtuale; il resto sta nel frame. */
  function colloca(s: Simbolo): void {
    if (s.indirizzoPreso || s.tipo.k === 'array' || s.tipo.k === 'struct') {
      posto.set(s.id, { slot: f.slot.length });
      f.slot.push({ id: f.slot.length, nome: s.nome, dim: dim(s.tipo), allin: Math.max(4, allinTipo(s.tipo, a.structs)), tipo: s.tipo });
    } else { const v = vreg(); posto.set(s.id, { vreg: v }); f.nomi.set(v, { nome: s.nome, tipo: s.tipo }); }
  }

  apri(nuovo());
  for (const p of d.parametri) {
    pos = p.pos;
    const s = p.simbolo!; colloca(s);
    const q = posto.get(s.id)!;
    if ('vreg' in q) f.parametri.push(q.vreg);
    else {
      const v = vreg(), b = vreg(); f.parametri.push(v);
      metti({ k: 'indLocale', dst: b, slot: q.slot }); scrivi({ k: 'mem', base: V(b), offset: 0 }, p.tipo, V(v));
    }
  }
  istruzione(d.corpo);
  // Se si arriva in fondo senza return il risultato è 0 (contratto). La posizione è la graffa finale.
  pos = { ...d.pos, inizio: d.pos.fine - 1 };
  chiudi({ k: 'ritorna', val: d.ritorno.k === 'void' ? null : C(0) });

  // I blocchi vuoti e irraggiungibili nascono solo dallo schema di traduzione: sarebbero rumore per chi legge.
  for (let cambiato = true; cambiato;) {
    const usati = new Set<number>([f.blocchi[0]!.id]);
    for (const b of f.blocchi) for (const s of successori(b.fine)) usati.add(s);
    const n = f.blocchi.length;
    f.blocchi = f.blocchi.filter(b => usati.has(b.id) || b.istr.length);
    cambiato = f.blocchi.length !== n;
  }
  f.blocchi = f.blocchi.map(({ id, istr, fine }) => ({ id, istr, fine }));
  return f;
}
/** Valore di un'espressione fatta solo di numeri e costanti, altrimenti null. */
function costante(e: Espr): number | null {
  if (e.k === 'numero' || e.k === 'sizeof') return e.valore;
  if (e.k === 'nome') return e.simbolo!.genere === 'costante' ? e.simbolo!.valore! : null;
  if (e.k !== 'binario') return null;
  const a = costante(e.a), b = costante(e.b);
  return a === null || b === null ? null : calcolaCostante((ARIT[e.op] ?? CONF[e.op])!, a, b);
}
const successori = (x: FineIR): number[] => (x.k === 'salta' ? [x.a] : x.k === 'ramifica' ? [x.vero, x.falso] : []);
