// Dall'IR all'assembly. Ogni riga ricorda da quale istruzione IR nasce: è il filo che l'interfaccia mostra.
import type { DatoGlobale, FunzioneIR, IstrIR, Luogo, ModuloIR, OpConfronto, Operando, OrigineAsm, Vreg } from '../contratti/ir.ts';
import type { Pos, Tipo } from '../contratti/lingua.ts';
import { NOMI_REG } from '../contratti/macchina.ts';
import { assegnaRegistri, SALVATI } from './registri.ts';
import { definito, usi } from './analisi.ts';

export interface AsmGenerato { righe: string[]; origini: OrigineAsm[]; funzioni: { nome: string; frame: number; variabili: { nome: string; tipo: Tipo; luogo: Luogo }[] }[] }

const T0 = 5, T1 = 6, SP = 2, RA = 1; // t2 è riservato agli offset lunghi, vedi mem()
const r = (n: number) => NOMI_REG[n]!;
const corto = (n: number) => n >= -2048 && n <= 2047;
const IMM: Record<string, string> = { add: 'addi', and: 'andi', or: 'ori', xor: 'xori', shl: 'slli', sar: 'srai', lt: 'slti', ltu: 'sltiu' };
const REG: Record<string, string> = { add: 'add', sub: 'sub', mul: 'mul', div: 'div', rem: 'rem', and: 'and', or: 'or', xor: 'xor', shl: 'sll', sar: 'sra', lt: 'slt', ltu: 'sltu' };
const SALTO: Record<OpConfronto, string> = { eq: 'beq', ne: 'bne', lt: 'blt', ge: 'bge', ltu: 'bltu', geu: 'bgeu', gt: 'bgt', le: 'ble', gtu: 'bgtu', leu: 'bleu' };
const OPPOSTO: Record<OpConfronto, OpConfronto> = { eq: 'ne', ne: 'eq', lt: 'ge', ge: 'lt', ltu: 'geu', geu: 'ltu', gt: 'le', le: 'gt', gtu: 'leu', leu: 'gtu' };

export function generaAsm(m: ModuloIR, opz: { registri: boolean; avvio: string }): AsmGenerato {
  const righe: string[] = [], origini: OrigineAsm[] = [], funzioni: AsmGenerato['funzioni'] = [];
  const nuda = (s: string, funzione = '') => { righe.push(s); origini.push({ funzione, idIR: null, pos: null }); };
  nuda('.text');
  for (const l of opz.avvio.trimEnd().split('\n')) nuda(l, '_start');
  for (const f of m.funzioni) funzioni.push(generaFunzione(f, opz.registri, (s, idIR, pos) => { righe.push(s); origini.push({ funzione: f.nome, idIR, pos }); }));
  const sezione = (nome: string, dati: DatoGlobale[]) => {
    if (dati.length) nuda(nome);
    for (const d of dati) for (const l of testoDato(d)) nuda(l);
  };
  sezione('.rodata', m.dati.filter(d => d.costante));
  sezione('.data', m.dati.filter(d => !d.costante && d.byte));
  sezione('.bss', m.dati.filter(d => !d.byte));
  return { righe, origini, funzioni };
}

function testoDato(d: DatoGlobale): string[] {
  const out = [`  .balign ${d.allin}`, `${d.nome}:`];
  if (!d.byte) return [...out, `  .zero ${d.dim}`];
  const punt = new Map(d.puntatori.map(p => [p.offset, p.nome]));
  if (d.tipo && d.allin === 4 && d.dim % 4 === 0) {
    const v = new DataView(d.byte.buffer, d.byte.byteOffset);
    for (let i = 0; i < d.dim; i += 4) out.push(`  .word ${punt.get(i) ?? v.getInt32(i, true)}`);
  } else if (d.costante) {
    out.push(`  .asciz "${Array.from(d.byte.subarray(0, -1), b => b >= 32 && b < 127 && b !== 34 && b !== 92 ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, '0')}`).join('')}"`);
  } else out.push(`  .byte ${d.byte.join(', ')}`);
  return out;
}

function generaFunzione(f: FunzioneIR, conRegistri: boolean, emetti: (s: string, id: number | null, pos: Pos | null) => void): AsmGenerato['funzioni'][number] {
  const colore = conRegistri ? assegnaRegistri(f) : new Map<Vreg, number>();
  const usati = new Set<Vreg>();
  let chiama = false;
  for (const b of f.blocchi) {
    for (const i of b.istr) { usi(i).forEach(v => usati.add(v)); const d = definito(i); if (d !== null) usati.add(d); chiama ||= i.k === 'chiama'; }
    usi(b.fine).forEach(v => usati.add(v));
  }
  // Frame dal basso: zone con indirizzo, variabili senza registro, registri salvati, ra.
  let cima = 0;
  const slot = f.slot.map(s => { cima = Math.ceil(cima / s.allin) * s.allin; const o = cima; cima += s.dim; return o; });
  cima = Math.ceil(cima / 4) * 4;
  const casa = new Map<Vreg, number>();
  for (const v of [...usati].sort((a, b) => a - b)) if (!colore.has(v)) { casa.set(v, cima); cima += 4; }
  const salvati = [...new Set([...usati].flatMap(v => colore.get(v) ?? []).filter(c => SALVATI.has(c)))].sort((a, b) => a - b);
  const conserva = [...salvati, ...(chiama ? [RA] : [])].map(n => { const o = cima; cima += 4; return [n, o] as const; });
  const frame = Math.ceil(cima / 16) * 16;

  let id: number | null = null, pos: Pos | null = null;
  const e = (s: string) => emetti('  ' + s, id, pos);
  const mem = (op: 'lw' | 'sw' | 'lbu' | 'sb', reg: number, base: number, off: number) => {
    if (corto(off)) { e(`${op} ${r(reg)}, ${off}(${r(base)})`); return; }
    e(`li t2, ${off}`); e(`add t2, t2, ${r(base)}`); e(`${op} ${r(reg)}, 0(t2)`);
  };
  const sommaImm = (d: number, a: number, n: number) => {
    if (corto(n)) e(`addi ${r(d)}, ${r(a)}, ${n}`);
    else { e(`li t2, ${n}`); e(`add ${r(d)}, ${r(a)}, t2`); }
  };
  const mv = (d: number, a: number) => { if (d !== a) e(`mv ${r(d)}, ${r(a)}`); };
  /** Porta l'operando in un registro, usando `appoggio` se sta in memoria o è una costante. */
  const in_ = (o: Operando, appoggio: number): number => {
    if (o.k === 'c') { if (o.c === 0) return 0; e(`li ${r(appoggio)}, ${o.c}`); return appoggio; }
    const c = colore.get(o.v);
    if (c !== undefined) return c;
    mem('lw', appoggio, SP, casa.get(o.v)!); return appoggio;
  };
  const dest = (v: Vreg) => colore.get(v) ?? T0;
  const deposita = (v: Vreg, da: number) => { const c = colore.get(v); if (c !== undefined) mv(c, da); else mem('sw', da, SP, casa.get(v)!); };
  /** Spostamenti «simultanei» tra registri: si emette prima chi non sovrascrive una sorgente ancora utile; un ciclo si apre con t0. */
  const sposta = (mosse: { d: number; a: number }[]) => {
    let resto = mosse.filter(x => x.d !== x.a);
    while (resto.length) {
      const libera = resto.find(x => !resto.some(y => y.a === x.d));
      if (libera) { mv(libera.d, libera.a); resto = resto.filter(x => x !== libera); }
      else { const x = resto[0]!; mv(T0, x.a); resto = resto.map(y => (y.a === x.a ? { ...y, a: T0 } : y)); }
    }
  };
  const argomenti = (args: Operando[]) => {
    const inReg = args.flatMap((o, n) => { const c = o.k === 'v' ? colore.get(o.v) : undefined; return c === undefined ? [] : [{ d: 10 + n, a: c }]; });
    sposta(inReg);
    args.forEach((o, n) => {
      if (o.k === 'c') e(`li ${r(10 + n)}, ${o.c}`);
      else if (!colore.has(o.v)) mem('lw', 10 + n, SP, casa.get(o.v)!);
    });
  };

  const istruzione = (i: IstrIR) => {
    switch (i.k) {
      case 'copia': {
        const c = colore.get(i.dst);
        if (i.a.k === 'c' && c !== undefined) e(`li ${r(c)}, ${i.a.c}`);
        else if (c !== undefined && i.a.k === 'v' && !colore.has(i.a.v)) in_(i.a, c);
        else deposita(i.dst, in_(i.a, T0));
        return;
      }
      case 'bin': {
        const d = dest(i.dst);
        let { op, a, b } = i;
        const scambia = () => { [a, b] = [b, a]; };
        // Le costanti a destra diventano immediati.
        if (a.k === 'c' && b.k !== 'c' && ['add', 'and', 'or', 'xor', 'mul', 'eq', 'ne'].includes(op)) scambia();
        if (op === 'gt' || op === 'le' || op === 'gtu' || op === 'leu') { // x > y è y < x
          op = ({ gt: 'lt', le: 'ge', gtu: 'ltu', leu: 'geu' } as const)[op]; scambia();
        }
        const nega = op === 'ge' || op === 'geu';
        if (op === 'ge') op = 'lt'; else if (op === 'geu') op = 'ltu';
        const x = in_(a, T0);
        if (op === 'eq' || op === 'ne') {
          let y = x;
          if (b.k === 'c' && corto(-b.c)) { if (b.c !== 0) { e(`addi ${r(d)}, ${r(x)}, ${-b.c}`); y = d; } }
          else { e(`sub ${r(d)}, ${r(x)}, ${r(in_(b, T1))}`); y = d; }
          e(`${op === 'eq' ? 'seqz' : 'snez'} ${r(d)}, ${r(y)}`);
        } else if (b.k === 'c' && op === 'sub' && corto(-b.c)) e(`addi ${r(d)}, ${r(x)}, ${-b.c}`);
        else if (b.k === 'c' && (op === 'shl' || op === 'sar')) e(`${IMM[op]} ${r(d)}, ${r(x)}, ${b.c & 31}`);
        else if (b.k === 'c' && IMM[op] && corto(b.c)) e(`${IMM[op]} ${r(d)}, ${r(x)}, ${b.c}`);
        else e(`${REG[op]} ${r(d)}, ${r(x)}, ${r(in_(b, T1))}`);
        if (nega) e(`xori ${r(d)}, ${r(d)}, 1`);
        deposita(i.dst, d); return;
      }
      case 'carica': { const d = dest(i.dst); mem(i.dim === 1 ? 'lbu' : 'lw', d, in_(i.base, T0), i.offset); deposita(i.dst, d); return; }
      case 'salva': mem(i.dim === 1 ? 'sb' : 'sw', in_(i.val, T1), in_(i.base, T0), i.offset); return;
      case 'indLocale': { const d = dest(i.dst); sommaImm(d, SP, slot[i.slot]!); deposita(i.dst, d); return; }
      case 'indGlobale': { const d = dest(i.dst); e(`la ${r(d)}, ${i.nome}`); deposita(i.dst, d); return; }
      case 'chiama': argomenti(i.args); e(`call ${i.nome}`); if (i.dst !== null) deposita(i.dst, 10); return;
      case 'sistema': argomenti(i.args); e(`li a7, ${i.numero}`); e('ecall'); if (i.dst !== null) deposita(i.dst, 10); return;
    }
  };

  const etichetta = (b: number) => `.L_${f.nome}_${b}`;
  emetti(`${f.nome}:`, null, null);
  if (frame) sommaImm(SP, SP, -frame);
  for (const [n, o] of conserva) mem('sw', n, SP, o);
  // Parametri: prima quelli che vanno in memoria, poi gli spostamenti tra registri.
  f.parametri.forEach((v, n) => { if (usati.has(v) && !colore.has(v)) mem('sw', 10 + n, SP, casa.get(v)!); });
  sposta(f.parametri.flatMap((v, n) => (usati.has(v) && colore.has(v) ? [{ d: colore.get(v)!, a: 10 + n }] : [])));

  f.blocchi.forEach((b, n) => {
    if (n) emetti(`${etichetta(b.id)}:`, null, null);
    for (const i of b.istr) { id = i.id; pos = i.pos; istruzione(i); }
    const x = b.fine, dopo = f.blocchi[n + 1]?.id;
    id = x.id; pos = x.pos;
    if (x.k === 'salta') { if (x.a !== dopo) e(`j ${etichetta(x.a)}`); }
    else if (x.k === 'ramifica') {
      const p = in_(x.a, T0), q = in_(x.b, T1);
      if (x.vero === dopo) e(`${SALTO[OPPOSTO[x.op]]} ${r(p)}, ${r(q)}, ${etichetta(x.falso)}`);
      else { e(`${SALTO[x.op]} ${r(p)}, ${r(q)}, ${etichetta(x.vero)}`); if (x.falso !== dopo) e(`j ${etichetta(x.falso)}`); }
    } else {
      if (x.val) { const v = x.val; if (v.k === 'c') e(`li a0, ${v.c}`); else mv(10, in_(v, 10)); }
      for (const [k, o] of conserva) mem('lw', k, SP, o);
      if (frame) sommaImm(SP, SP, frame);
      e('ret');
    }
  });
  const variabili = [
    ...[...f.nomi].flatMap(([v, x]) => { const c = colore.get(v), o = casa.get(v);
      return c !== undefined ? [{ ...x, luogo: { k: 'reg', n: c } as Luogo }] : o !== undefined ? [{ ...x, luogo: { k: 'frame', offset: o } as Luogo }] : []; }),
    ...f.slot.map(s => ({ nome: s.nome, tipo: s.tipo, luogo: { k: 'frame', offset: slot[s.id]! } as Luogo })),
  ];
  return { nome: f.nome, frame, variabili };
}
