import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assembla } from '../../src/cpu/assembler.ts';
import { Macchina } from '../../src/cpu/macchina.ts';
import { CAUSA, RAM_BASE, SETTORE } from '../../src/contratti/macchina.ts';
import { avvia, ambienteBase, REC, USCITA } from './aiuti.ts';

/** Macchina pronta sul programma, senza ambiente (le ecall vanno alla trap). */
function caricata(testo: string, conAmbiente = false, registrati: number[] = []): Macchina {
  const m = new Macchina();
  if (conAmbiente) m.ambiente = ambienteBase(registrati);
  m.carica(assembla(testo));
  return m;
}

/** Firma di tutto lo stato osservabile: due macchine con la stessa firma sono identiche. */
function firma(m: Macchina): string {
  return JSON.stringify({
    regs: [...m.regs], pc: m.pc, modo: m.modo, csr: m.csr, mtime: m.mtime, mtimecmp: m.mtimecmp,
    istruzioni: m.istruzioni, esito: m.esito, codiceUscita: m.codiceUscita, guasto: m.guasto,
    uscita: m.prendiUscita(),
    ram: createHash('sha256').update(m.ram).digest('hex'),
    disco: createHash('sha256').update(m.disco).digest('hex'),
  });
}

// ---------- Aritmetica, logica, confronti ----------

/** Una riga di test per operazione R: a1 = a, a2 = b, risultato in a0. */
function casiR(op: string, casi: [number, number, number][]): void {
  const corpo = casi.map(([a, b]) => `li a1, ${a}\nli a2, ${b}\n${op} a0, a1, a2\n${REC}`).join('');
  const risultati: number[] = [];
  avvia(corpo, risultati);
  casi.forEach(([a, b, atteso], k) => assert.equal(risultati[k], atteso, `${op}(${a}, ${b})`));
}

/** Una riga di test per operazione I: a1 = a, immediato imm, risultato in a0. */
function casiI(op: string, casi: [number, number, number][]): void {
  const corpo = casi.map(([a, imm]) => `li a1, ${a}\n${op} a0, a1, ${imm}\n${REC}`).join('');
  const risultati: number[] = [];
  avvia(corpo, risultati);
  casi.forEach(([a, imm, atteso], k) => assert.equal(risultati[k], atteso, `${op}(${a}, ${imm})`));
}

test('add, sub, sll, srl, sra: overflow, shamt modulo 32, segno', () => {
  casiR('add', [[0x7fff_ffff, 1, -2147483648], [-1, 1, 0], [-2048, -2048, -4096]]);
  casiR('sub', [[0, 1, -1], [-2147483648, 1, 2147483647]]);
  casiR('sll', [[1, 31, -2147483648], [1, 32, 1], [0xff, 36, 0xff0]]);
  casiR('srl', [[-1, 1, 0x7fff_ffff], [-1, 33, 0x7fff_ffff]]);
  casiR('sra', [[-8, 1, -4], [-1, 31, -1], [0x4000_0000, 30, 1], [-2147483648, 31, -1]]);
});

test('slt e sltu ai bordi: il segno cambia il risultato', () => {
  casiR('slt', [[-1, 0, 1], [0, -1, 0], [-2147483648, 2147483647, 1], [5, 5, 0]]);
  casiR('sltu', [[-1, 0, 0], [0, -1, 1], [2147483647, -2147483648, 1], [5, 5, 0]]);
});

test('xor, or, and', () => {
  casiR('xor', [[0xf0f0, 0xff00, 0x0ff0], [-1, -1, 0]]);
  casiR('or', [[0x0f, 0xf0, 0xff], [-2147483648, 1, -2147483647]]);
  casiR('and', [[-1, 0x7f, 0x7f], [-2147483648, -1, -2147483648]]);
});

test('mul e divisioni: x/0, MIN/-1, segni', () => {
  casiR('mul', [[0x10000, 0x10000, 0], [-3, 7, -21], [-2147483648, -1, -2147483648]]);
  casiR('div', [[7, -2, -3], [-7, 2, -3], [-2147483648, -1, -2147483648], [5, 0, -1], [-2147483648, 1, -2147483648]]);
  casiR('divu', [[-1, 2, 0x7fff_ffff], [5, 0, -1], [-1, -1, 1]]);
  casiR('rem', [[-7, 2, -1], [7, -2, 1], [5, 0, 5], [-2147483648, -1, 0]]);
  casiR('remu', [[-1, 2, 1], [5, 0, 5], [-1, 3, 0]]);
});

test('addi con immediato -2048 e 2047, slti/sltiu con immediato negativo', () => {
  casiI('addi', [[0, -2048, -2048], [-2147483648, -2048, 2147483647 - 2047], [0, 2047, 2047], [-2048, 2047, -1]]);
  casiI('slti', [[-5, -4, 1], [5, -4, 0]]);
  // sltiu: l'immediato -1 diventa 0xffffffff, quindi nessun valore è minore di lui
  casiI('sltiu', [[-1, -1, 0], [5, -1, 1], [0, 1, 1]]);
  casiI('xori', [[0, -1, -1], [5, 0x7ff, 5 ^ 0x7ff]]);
  casiI('ori', [[0x10, 0x0f, 0x1f]]);
  casiI('andi', [[-1, -16, -16], [0x1234, 0xff, 0x34]]);
  casiI('slli', [[1, 31, -2147483648], [3, 1, 6]]);
  casiI('srli', [[-1, 31, 1], [-8, 1, 0x7fff_fffc]]);
  casiI('srai', [[-1, 31, -1], [-8, 1, -4], [0x40000000, 30, 1]]);
});

test('lui e auipc', () => {
  const r: number[] = [];
  avvia(`lui a0, 0x80000\n${REC}lui a0, 0xfffff\n${REC}auipc a0, 0\n${REC}`, r);
  assert.equal(r[0], -2147483648);
  assert.equal(r[1], -4096);
  // I registri sono a 32 bit con segno: il confronto con un indirizzo va fatto senza segno.
  assert.equal(r[2] >>> 0, RAM_BASE + 24); // auipc è all'offset 24 (dopo due lui e due REC)
});

test('mulh, mulhsu, mulhu confrontate con BigInt su valori limite e casuali (seme fisso)', () => {
  // Gli operandi sono interi a 32 bit con segno: 0x8000_0001 diventa -2147483647.
  const limiti = [0, 1, -1, 2, -2, 0x7fff_ffff, -0x8000_0000, 0x7fff, 0x8000, -0x8000, 0xffff, 0x1_0000,
    0x1234_5678, -0x1234_5678, 0x8000_0001, 0x4000_0000, 0x3, -3].map((x) => x | 0);
  const coppie: [number, number][] = [];
  for (const a of limiti) for (const b of limiti) coppie.push([a, b]);
  let seme = 0x2545_f491;
  const casuale = (): number => {
    seme = (Math.imul(seme, 1103515245) + 12345) | 0;
    return seme;
  };
  for (let k = 0; k < 1500; k++) coppie.push([casuale(), casuale()]);

  const ref = {
    mulh: (a: number, b: number) => Number(BigInt.asIntN(32, (BigInt(a) * BigInt(b)) >> 32n)),
    mulhsu: (a: number, b: number) => Number(BigInt.asIntN(32, (BigInt(a) * BigInt(b >>> 0)) >> 32n)),
    mulhu: (a: number, b: number) => Number(BigInt.asIntN(32, (BigInt(a >>> 0) * BigInt(b >>> 0)) >> 32n)),
  };
  for (const op of ['mulh', 'mulhsu', 'mulhu'] as const) {
    const corpo = coppie.map(([a, b]) => `li a1, ${a}\nli a2, ${b}\n${op} a0, a1, a2\n${REC}`).join('');
    const r: number[] = [];
    avvia(corpo, r);
    coppie.forEach(([a, b], k) => assert.equal(r[k], ref[op](a, b), `${op}(${a}, ${b})`));
  }
});

test('mul di valori casuali contro BigInt', () => {
  let seme = 99;
  const coppie: [number, number][] = [];
  for (let k = 0; k < 800; k++) {
    seme = (Math.imul(seme, 1664525) + 1013904223) | 0;
    const a = seme;
    seme = (Math.imul(seme, 1664525) + 1013904223) | 0;
    coppie.push([a, seme]);
  }
  const corpo = coppie.map(([a, b]) => `li a1, ${a}\nli a2, ${b}\nmul a0, a1, a2\n${REC}`).join('');
  const r: number[] = [];
  avvia(corpo, r);
  coppie.forEach(([a, b], k) => assert.equal(r[k], Number(BigInt.asIntN(32, BigInt(a) * BigInt(b))), `mul(${a}, ${b})`));
});

test('x0 non viene mai scritto', () => {
  const r: number[] = [];
  avvia(`li a0, 5\naddi zero, a0, 7\nmv a0, zero\n${REC}lw zero, -16(sp)\nmv a0, zero\n${REC}jal zero, sopra\nsopra: li a1, 1\nmv a0, zero\n${REC}`, r);
  assert.deepEqual(r, [0, 0, 0]);
});

test('branch: tutti i sei, presi e non presi, con segno e senza', () => {
  const casi: [string, number, number, boolean][] = [
    ['beq', 3, 3, true], ['beq', 3, -3, false],
    ['bne', 3, -3, true], ['bne', 3, 3, false],
    ['blt', -1, 0, true], ['blt', 0, -1, false], ['blt', 2, 2, false],
    ['bge', 0, -1, true], ['bge', -1, 0, false], ['bge', 2, 2, true],
    ['bltu', -1, 0, false], ['bltu', 0, -1, true], ['bltu', 2, 2, false],
    ['bgeu', -1, 0, true], ['bgeu', 0, -1, false], ['bgeu', 2, 2, true],
  ];
  const corpo = casi.map(([op, a, b], k) =>
    `li a1, ${a}\nli a2, ${b}\nli a0, 0\n${op} a1, a2, pres${k}\nj fine${k}\npres${k}: li a0, 1\nfine${k}: ${REC}`).join('');
  const r: number[] = [];
  avvia(corpo, r);
  casi.forEach(([op, a, b, preso], k) => assert.equal(r[k], preso ? 1 : 0, `${op} ${a} ${b}`));
});

test('jalr azzera il bit 0 e funziona con rd uguale a rs1', () => {
  // Il bit 0 dell'indirizzo viene azzerato; con rd = rs1 il bersaglio si legge prima di scrivere rd.
  const r: number[] = [];
  avvia(`la t0, bersaglio\naddi t0, t0, 1\njalr ra, 0(t0)\nli a0, 9\n${REC}la t1, altro\njalr t1, 0(t1)\nnop\nj fine\n` +
    `bersaglio: li a0, 1\n${REC}jr ra\naltro: li a0, 5\n${REC}fine: nop`, r);
  assert.deepEqual(r, [1, 9, 5]);
});

test('jal salva l\'indirizzo di ritorno', () => {
  const r: number[] = [];
  avvia(`jal ra, lontano\nli a0, 4\n${REC}j fine\nlontano: mv a0, ra\n${REC}jal zero, fine\nfine: nop`, r);
  assert.equal(r[0] >>> 0, RAM_BASE + 4); // ra = indirizzo dopo la jal
});

// ---------- Memoria ----------

const DATI = `
.data
.align 2
dato: .byte 0x80, 0x7f, 0xff, 0x01
      .half 0x8001, 0x7fff
      .word 0x89abcdef
scratch: .zero 16
`;

test('lb/lbu/lh/lhu/lw con e senza segno', () => {
  const r: number[] = [];
  avvia(`la t0, dato\n` + [
    'lb a0, 0(t0)', 'lbu a0, 0(t0)', 'lb a0, 1(t0)', 'lbu a0, 2(t0)',
    'lh a0, 4(t0)', 'lhu a0, 4(t0)', 'lw a0, 4(t0)', 'lw a0, 8(t0)', 'lh a0, 8(t0)', 'lhu a0, 8(t0)',
  ].map((i) => `${i}\n${REC}`).join('') + DATI, r);
  assert.deepEqual(r, [-128, 128, 127, 255, -32767, 32769, 2147450881, -1985229329, -12817, 52719]);
});

test('sb/sh/sw e letture di ritorno; disallineamento e indirizzi di scrittura', () => {
  const r: number[] = [];
  avvia(`la t0, scratch\nli a1, 0x1234\nsh a1, 2(t0)\nlhu a0, 2(t0)\n${REC}` +
    `li a1, 0x56\nsb a1, 15(t0)\nlbu a0, 15(t0)\n${REC}` +
    `li a1, -2\nsw a1, 4(t0)\nlw a0, 4(t0)\n${REC}` + DATI, r);
  assert.deepEqual(r, [0x1234, 0x56, -2]);
});

// ---------- Trap ----------

/** Gestore che esce con mcause e lascia in a1 = mtval, a2 = mepc. */
const GESTORE = `
gestore:
  csrr a0, mcause
  csrr a1, mtval
  csrr a2, mepc
  li a7, 1
  ecall
`;

/** Programma in modo M con gestore installato: il corpo viene eseguito, poi la trap esce. */
function conGestore(corpo: string): Macchina {
  const m = caricata(`_start:\n la t0, gestore\n csrw mtvec, t0\n${corpo}\n${GESTORE}`, true);
  m.esegui(100000);
  return m;
}

test('trap: istruzione illegale, mtval è la parola', () => {
  const m = conGestore('.word 0xffffffff');
  assert.equal(m.esito, 'spenta');
  assert.equal(m.codiceUscita, CAUSA.istruzioneIllegale);
  assert.equal(m.regs[11], -1); // mtval
});

test('trap: lw disallineato (4) e sh disallineato (6), mtval = indirizzo', () => {
  const lw = conGestore('li t0, 0x80000002\nlw a3, 0(t0)');
  assert.equal(lw.codiceUscita, CAUSA.loadDisallineato);
  assert.equal(lw.regs[11], 0x8000_0002 | 0);
  const sh = conGestore('li t0, 0x80000005\nsh a3, 0(t0)');
  assert.equal(sh.codiceUscita, CAUSA.storeDisallineato);
  assert.equal(sh.regs[11], 0x8000_0005 | 0);
});

test('trap: accesso fuori RAM (5/7) e fetch fuori RAM (1)', () => {
  assert.equal(conGestore('li t0, 0x90000000\nlw a3, 0(t0)').codiceUscita, CAUSA.loadVietato);
  assert.equal(conGestore('li t0, 0x90000000\nsw a3, 0(t0)').codiceUscita, CAUSA.storeVietato);
  const f = conGestore('li t0, 0x1000\njalr zero, 0(t0)');
  assert.equal(f.codiceUscita, CAUSA.fetchVietato);
  assert.equal(f.regs[11], 0x1000);
});

test('trap: salto disallineato, rd non scritto, mepc sul salto', () => {
  const m = conGestore('li ra, 77\nli t0, 0x80000002\njalr ra, 0(t0)');
  assert.equal(m.codiceUscita, CAUSA.fetchDisallineato);
  assert.equal(m.regs[11], 0x8000_0002 | 0);
  assert.equal(m.regs[1], 77); // ra intatto: la trap non deve lasciare effetti
});

test('trap: ebreak, e ecall da modo M servita dall\'ospite', () => {
  assert.equal(conGestore('ebreak').codiceUscita, CAUSA.breakpoint);
  const r: number[] = [];
  const m = caricata('li a0, 0\nli a7, 2\necall\nli a7, 1\nli a0, 7\necall', true, r);
  m.esegui(100);
  assert.equal(m.esito, 'spenta');
  assert.equal(m.codiceUscita, 7);
});

test('CSR: scrittura in U, mret in U, wfi in U, CSR sconosciuto: illegali', () => {
  // Il gestore trappola l'utente: qui si entra in modo U con mret e poi si sbaglia.
  // Si passa a U con mret; se il corpo finisce senza trap, la ecall finale esce con codice 8 (ecallU).
  const utente = (corpoU: string): Macchina => conGestore(
    `la t1, utente\ncsrw mepc, t1\ncsrw mstatus, zero\nmret\nutente:\n${corpoU}\necall\n`);
  assert.equal(utente('csrw mtvec, zero').codiceUscita, CAUSA.istruzioneIllegale);
  assert.equal(utente('mret').codiceUscita, CAUSA.istruzioneIllegale);
  assert.equal(utente('wfi').codiceUscita, CAUSA.istruzioneIllegale);
  assert.equal(utente('csrr a0, 0x7c0').codiceUscita, CAUSA.istruzioneIllegale);
  assert.equal(utente('csrr a0, mstatus').codiceUscita, CAUSA.istruzioneIllegale);
  // I contatori si leggono anche da U: nessuna trap prima della ecall finale.
  assert.equal(utente('csrr a0, cycle').codiceUscita, CAUSA.ecallU);
});

test('CSR in sola lettura: scriverli è illegale, misa ignora la scrittura', () => {
  assert.equal(conGestore('csrw cycle, a0').codiceUscita, CAUSA.istruzioneIllegale);
  assert.equal(conGestore('csrw mhartid, a0').codiceUscita, CAUSA.istruzioneIllegale);
  // Lettura pura di cycle: legale, quindi nessuna trap e il gestore esce con mcause = 0.
  assert.equal(conGestore('csrrs a0, cycle, zero').codiceUscita, 0);
  const m = conGestore('li t0, -1\ncsrw misa, t0\ncsrr a3, misa');
  assert.equal(m.codiceUscita, 0); // il gestore esce con mcause = 0: nessuna trap
  assert.equal(m.regs[13], (1 << 30) | (1 << 8) | (1 << 12) | (1 << 20));
});

test('mstatus conserva solo MIE, MPIE, MPP e MPP vale solo 0 o 3', () => {
  const m = caricata('li t0, -1\ncsrw mstatus, t0\ncsrr a0, mstatus\nli a7, 1\necall', true);
  m.esegui(100);
  // MIE (bit 3), MPIE (bit 7), MPP = 3 (bit 11-12): tutti gli altri bit scompaiono.
  assert.equal(m.regs[10], 0x8 | 0x80 | (3 << 11));
  const m2 = caricata('li t0, 0x800\ncsrw mstatus, t0\ncsrr a0, mstatus\nli a7, 1\necall', true);
  m2.esegui(100);
  assert.equal(m2.regs[10], 0); // MPP = 1 non esiste: diventa 0
});

test('una trap non conta come istruzione completata e non fa avanzare mtime', () => {
  // La lw disallineata è trappolata: conta l'addi del caricamento, non la lw.
  const senza = caricata('li t0, 2\nlw a3, 1(t0)');
  senza.passo();
  const ev = senza.passo();
  assert.ok(ev.trap !== null);
  assert.equal(senza.istruzioni, 1);
  assert.equal(senza.mtime, 1);
});

test('mtvec = 0: nessun gestore, la macchina si ferma sull\'istruzione (guasto)', () => {
  const m = caricata('li t0, 2\nlw a0, 1(t0)');
  m.esegui(100);
  assert.equal(m.esito, 'guasto');
  assert.deepEqual(m.guasto, { causa: CAUSA.loadDisallineato, valore: 3, pc: RAM_BASE + 4 });
  assert.equal(m.pc, RAM_BASE + 4);
});

test('mret porta in modo U (MPP = 0) e salta a mepc', () => {
  // Dopo mret si è in U: la ecall successiva è una trap di modo U (8), gestita dal gestore in M.
  const m = conGestore(`li t0, 0x88\ncsrw mstatus, t0\nla t1, dopo\ncsrw mepc, t1\nmret\ndopo: ecall`);
  assert.equal(m.codiceUscita, CAUSA.ecallU);
  assert.ok((m.regs[12] >>> 0) > RAM_BASE); // a2 = mepc: l'indirizzo della ecall, dentro il programma
});

// ---------- Timer, wfi ----------

/** Imposta mtimecmp a `t` (prima la parte alta, poi la bassa: così non scatta a metà). */
const TIMER = (t: number): string =>
  `li t0, 0x02004000\nsw zero, 4(t0)\nli t1, ${t}\nsw t1, 0(t0)\n`;

test('timer: l\'interruzione scatta con mtimecmp raggiunto e mcause è 0x80000007', () => {
  const testo = `_start:\n la t0, gestore\n csrw mtvec, t0\n ${TIMER(200)}` +
    `li t0, 0x80\ncsrw mie, t0\ncsrsi mstatus, 8\nloop: addi a1, a1, 1\nj loop\n${GESTORE}`;
  const m = caricata(testo, true);
  m.esegui(100000);
  assert.equal(m.esito, 'spenta');
  assert.equal(m.codiceUscita, CAUSA.timer | 0);
  assert.ok(m.regs[11] >= 0);
  assert.equal(m.regs[11], 0); // mtval della trap timer è 0
});

test('timer: mip mostra MTIP quando mtime >= mtimecmp, ma l\'interruzione non è presa se MIE è spento', () => {
  const m = caricata(`${TIMER(5)}li t0, 0x80\ncsrw mie, t0\nli a0, 0\n` +
    `addi a0, a0, 1\naddi a0, a0, 1\naddi a0, a0, 1\ncsrr a1, mip\nli a7, 1\necall`, true);
  m.esegui(1000);
  assert.equal(m.esito, 'spenta');
  assert.equal(m.regs[11], 0x80); // MTIP
  assert.equal(m.codiceUscita, 3); // a0 = 3 dopo i tre addi: nessuna interruzione presa
});

test('wfi: esito attesa, mtime salta a mtimecmp; la ripartenza prende l\'interruzione', () => {
  const testo = `_start:\n la t0, gestore\n csrw mtvec, t0\n ${TIMER(1000)}` +
    `li t0, 0x80\ncsrw mie, t0\ncsrsi mstatus, 8\nwfi\nli a0, 42\nli a7, 1\necall\n${GESTORE}`;
  const m = caricata(testo, true);
  // Il primo esegui si ferma sulla wfi (esito 'attesa'): il successivo prende l'interruzione.
  for (let k = 0; k < 10 && m.esito !== 'spenta'; k++) m.esegui(100000);
  assert.equal(m.esito, 'spenta');
  assert.equal(m.codiceUscita, CAUSA.timer | 0);
  const n = caricata(testo, true);
  let mtimeAttesa = -1;
  for (let k = 0; k < 100000; k++) {
    n.esegui(1);
    if (n.esito === 'attesa') {
      mtimeAttesa = n.mtime;
      break;
    }
  }
  assert.equal(mtimeAttesa, 1000);
});

test('wfi senza timer: esito attesa, mtime avanza solo di 1', () => {
  const m = caricata('wfi\nnop');
  m.esegui(10);
  assert.equal(m.esito, 'attesa');
  assert.equal(m.mtime, 1);
  assert.equal(m.istruzioni, 1);
});

// ---------- Paginazione Sv32 ----------

const ROOT = 0x1_0000;   // offset in RAM della tabella di primo livello
const FOGLIA = 0x1_1000; // offset in RAM della tabella di secondo livello
const UTENTE_FISICO = 0x3000;
const DATO_FISICO = 0x2_0000;
const V = 1, R = 2, W = 4, X = 8, U = 16, A = 64, D = 128;

/** Costruisce una PTE: PPN del fisico più le bandierine. */
const pte = (fisico: number, flags: number): number => (fisico / 4096) * 1024 + flags;
const puntatore = (fisico: number): number => (fisico / 4096) * 1024 + V;

function scriviW(m: Macchina, off: number, w: number): void {
  m.ram[off] = w & 0xff;
  m.ram[off + 1] = (w >>> 8) & 0xff;
  m.ram[off + 2] = (w >>> 16) & 0xff;
  m.ram[off + 3] = (w >>> 24) & 0xff;
}
const leggiW = (m: Macchina, off: number): number => (m.ram[off] | (m.ram[off + 1] << 8) | (m.ram[off + 2] << 16) | (m.ram[off + 3] << 24)) >>> 0;

/**
 * Macchina con paginazione: il kernel (in modo M) installa il gestore, attiva satp e passa a U a 0x1000.
 * Mappa: 0x1000 codice (X,U); 0x2000 dati (R,W,U); 0x3000 senza U; 0x4000 sola lettura; 0x400000 superpagina.
 */
function paginata(utente: string, conSatp = true): Macchina {
  const kernel = `_start:\n la t0, gestore\n csrw mtvec, t0\n li t0, ${conSatp ? 0x8008_0010 : 0}\n csrw satp, t0\n` +
    `sfence.vma\n li t0, 0x1000\n csrw mepc, t0\n csrw mstatus, zero\n mret\n${GESTORE}`;
  const m = new Macchina();
  m.ambiente = ambienteBase([]);
  m.carica(assembla(kernel));
  const codice = assembla(utente, { base: 0x1000 });
  m.ram.set(codice.byte, UTENTE_FISICO);
  scriviW(m, ROOT + 0, puntatore(RAM_BASE + FOGLIA));
  scriviW(m, ROOT + 4, pte(RAM_BASE + 0x0040_0000, V | R | U)); // superpagina: foglia al primo livello
  scriviW(m, FOGLIA + 4, pte(RAM_BASE + UTENTE_FISICO, V | R | X | U));
  scriviW(m, FOGLIA + 8, pte(RAM_BASE + DATO_FISICO, V | R | W | U));
  scriviW(m, FOGLIA + 12, pte(RAM_BASE + DATO_FISICO, V | R | W));
  scriviW(m, FOGLIA + 16, pte(RAM_BASE + DATO_FISICO, V | R | U));
  m.esegui(100000);
  return m;
}

test('paginazione: traduzione, A alla lettura e alla fetch, D alla scrittura', () => {
  const m = paginata(`li t0, 0x2000\nlw t1, 0(t0)\nsw t1, 0(t0)\necall`);
  assert.equal(m.esito, 'spenta');
  assert.equal(m.codiceUscita, CAUSA.ecallU);
  const pteDati = leggiW(m, FOGLIA + 8);
  assert.equal(pteDati & (A | D), A | D);
  assert.equal(pteDati & X, 0);
  assert.equal(leggiW(m, FOGLIA + 4) & A, A); // la fetch della pagina di codice imposta A
});

test('paginazione: lettura senza permesso U, scrittura su pagina sola lettura, pagina mancante', () => {
  const senzaU = paginata('li t0, 0x3000\nlw t1, 0(t0)\necall');
  assert.equal(senzaU.codiceUscita, CAUSA.loadPagina);
  assert.equal(senzaU.regs[11], 0x3000);
  const soloLettura = paginata('li t0, 0x4000\nsw t1, 0(t0)\necall');
  assert.equal(soloLettura.codiceUscita, CAUSA.storePagina);
  assert.equal(soloLettura.regs[11], 0x4000);
  const mancante = paginata('li t0, 0x5000\nlw t1, 0(t0)\necall');
  assert.equal(mancante.codiceUscita, CAUSA.loadPagina);
  assert.equal(mancante.regs[11], 0x5000);
});

test('paginazione: superpagina (foglia al primo livello) è page fault; fetch da pagina dati è page fault', () => {
  const sup = paginata('li t0, 0x400000\nlw t1, 0(t0)\necall');
  assert.equal(sup.codiceUscita, CAUSA.loadPagina);
  const esec = paginata('li t0, 0x2000\njalr zero, 0(t0)');
  assert.equal(esec.codiceUscita, CAUSA.fetchPagina);
  assert.equal(esec.regs[11], 0x2000);
});

test('paginazione: l\'accesso disallineato è 4 anche con paginazione attiva, mtval è l\'indirizzo virtuale', () => {
  const m = paginata('li t0, 0x2001\nlw t1, 0(t0)\necall');
  assert.equal(m.codiceUscita, CAUSA.loadDisallineato);
  assert.equal(m.regs[11], 0x2001);
});

test('senza satp in modo U gli indirizzi sono fisici: il codice utente fuori RAM è fetch vietato', () => {
  // Il codice utente è a 0x1000 fisico, fuori RAM: il primo fetch è una trap di accesso (1).
  const m = paginata('ecall', false);
  assert.equal(m.esito, 'spenta');
  assert.equal(m.codiceUscita, CAUSA.fetchVietato);
  assert.equal(m.regs[11], 0x1000);
});

test('traduci: nessun effetto collaterale, causa coerente con la trap', () => {
  const m = paginata('ecall');
  m.modo = 0; // traduci usa il modo corrente: lo riportiamo in U, come sarebbe il programma utente
  const prima = leggiW(m, FOGLIA + 8);
  assert.deepEqual(m.traduci(0x2000, 'W'), { fisico: RAM_BASE + DATO_FISICO });
  assert.equal(leggiW(m, FOGLIA + 8), prima); // D non è stato impostato
  assert.deepEqual(m.traduci(0x3000, 'R'), { causa: CAUSA.loadPagina });
  assert.deepEqual(m.traduci(0x1000, 'X'), { fisico: RAM_BASE + UTENTE_FISICO });
  assert.equal(m.leggiFisico(RAM_BASE + UTENTE_FISICO, 4), leggiW(m, UTENTE_FISICO) >>> 0);
});

// ---------- MMIO, console, disco ----------

test('console: scrittura a byte e a parola, lettura con -1 quando è vuota', () => {
  const m = caricata(`li t0, 0x10000000\nli t1, 72\nsb t1, 0(t0)\nli t1, 105\nsw t1, 0(t0)\nli a0, 0\n` +
    `li a7, 1\necall`, true);
  m.metti('ab');
  const r: number[] = [];
  m.ambiente = ambienteBase(r);
  m.esegui(1000);
  assert.equal(m.prendiUscita(), 'Hi');
  const n = caricata(`li t0, 0x10000000\nlbu a0, 0(t0)\nli a7, 2\necall\nlw a0, 0(t0)\nli a7, 2\necall\n` +
    `lw a0, 0(t0)\nli a7, 2\necall\n${USCITA}`, true, r);
  n.metti('ab');
  n.esegui(1000);
  assert.deepEqual(r.slice(0, 3), [97, 98, -1]);
});

test('disco: lettura di un settore in RAM, scrittura da RAM al disco', () => {
  const m = caricata(`li t0, 0x10001000\nli t1, 3\nsw t1, 0(t0)\nli t1, 0x80020000\nsw t1, 4(t0)\nli t1, 1\nsw t1, 8(t0)\n` +
    `li t0, 0x80020000\nlw a0, 0(t0)\nli t1, 0xdeadbeef\nsw t1, 4(t0)\nli t0, 0x10001000\nli t1, 5\nsw t1, 0(t0)\n` +
    `li t1, 0x80020000\nsw t1, 4(t0)\nli t1, 2\nsw t1, 8(t0)\nli a7, 1\necall`, true);
  m.disco.set([1, 2, 3, 4], 3 * SETTORE);
  m.esegui(1000);
  assert.equal(m.esito, 'spenta');
  assert.equal(m.regs[10], 0x0403_0201);
  assert.equal(m.disco[5 * SETTORE + 4], 0xef);
  assert.equal(m.disco[5 * SETTORE + 7], 0xde);
});

test('disco: comando con settore fuori intervallo è store vietato (7)', () => {
  const m = caricata(`li t0, 0x10001000\nli t1, 5000\nsw t1, 0(t0)\nli t1, 0x80020000\nsw t1, 4(t0)\nli t1, 1\nsw t1, 8(t0)\n`);
  m.esegui(1000);
  assert.equal(m.esito, 'guasto');
  assert.equal(m.guasto?.causa, CAUSA.storeVietato);
});

test('MMIO: spegnimento con codice, accesso a dimensione sbagliata è vietato, mtime in lettura', () => {
  const spegni = caricata('li t0, 0x100000\nli t1, 42\nsw t1, 0(t0)');
  spegni.esegui(100);
  assert.equal(spegni.esito, 'spenta');
  assert.equal(spegni.codiceUscita, 42);
  const sh = caricata('li t0, 0x100000\nsh zero, 0(t0)');
  sh.esegui(100);
  assert.equal(sh.esito, 'guasto');
  assert.equal(sh.guasto?.causa, CAUSA.storeVietato);
  // li (2 istruzioni) + 2 nop: al momento della lw sono state completate 4 istruzioni.
  const t = caricata('li t0, 0x0200bff8\nnop\nnop\nlw a0, 0(t0)\nli a7, 1\necall', true);
  t.esegui(100);
  assert.equal(t.regs[10], 4);
});

// ---------- Equivalenza, salvataggio, programmi interi ----------

const FATTORIALE = `
_start:
  li a0, 10
  call fatt
  li a7, 2
  ecall
  li a7, 1
  ecall
fatt:
  addi sp, sp, -16
  sw ra, 12(sp)
  sw a0, 8(sp)
  li t0, 1
  blt t0, a0, ricorri
  li a0, 1
  j ritorna
ricorri:
  addi a0, a0, -1
  call fatt
  lw t1, 8(sp)
  mul a0, a0, t1
ritorna:
  lw ra, 12(sp)
  addi sp, sp, 16
  ret
`;

test('programma intero: fattoriale ricorsivo di 10 = 3628800', () => {
  const r: number[] = [];
  const m = caricata(FATTORIALE, true, r);
  m.esegui(100000);
  assert.equal(m.esito, 'spenta');
  assert.equal(m.codiceUscita, 3628800);
  assert.deepEqual(r, [3628800]);
});

test('passo ed esegui danno lo stesso stato finale, con trap e interruzioni nel mezzo', () => {
  const testo = `_start:\n la t0, gestore\n csrw mtvec, t0\n ${TIMER(300)}` +
    `li t0, 0x80\ncsrw mie, t0\ncsrsi mstatus, 8\nli a1, 0\nloop: addi a1, a1, 1\nblt a1, a2, loop\n` +
    `li a2, 0\n.word 0xffffffff\n${GESTORE}`;
  const testoFattoriale = FATTORIALE;
  for (const t of [testo, testoFattoriale]) {
    const a = caricata(t, true, []);
    const b = caricata(t, true, []);
    const eventi = { trap: 0 };
    a.esegui(100000);
    for (let k = 0; k < 100000 && b.esito === 'pronta'; k++) {
      const ev = b.passo();
      if (ev.trap !== null) eventi.trap++;
    }
    assert.equal(firma(b), firma(a));
    assert.ok(eventi.trap >= 1);
  }
});

test('passo produce eventi completi: istruzione, registro, memoria, pc dopo', () => {
  const m = caricata('la t0, dato\nli a1, 77\nsw a1, 0(t0)\nlw a2, 0(t0)\n' + DATI);
  m.passo(); // lui di la
  m.passo(); // addi di la
  m.passo(); // li a1, 77
  const ev = m.passo(); // sw
  assert.equal(ev.istr.m, 'sw');
  assert.equal(ev.reg, null);
  assert.equal(ev.mem?.scrive, true);
  assert.equal(ev.mem?.dopo, 77);
  assert.equal(ev.pcDopo, ev.pc + 4);
  assert.equal(ev.modo, 3);
  const lw = m.passo();
  assert.equal(lw.reg?.n, 12);
  assert.equal(lw.reg?.dopo, 77);
  assert.equal(lw.mem?.scrive, false);
  // x0 non compare mai nei registri scritti
  const z = caricata('addi zero, zero, 5');
  assert.equal(z.passo().reg, null);
});

test('breakpoint: esegui si ferma prima del pc dato, la chiamata successiva riparte', () => {
  const m = caricata('li a0, 0\naddi a0, a0, 1\naddi a0, a0, 1\naddi a0, a0, 1\naddi a0, a0, 1\nwfi');
  const punto = RAM_BASE + 8;
  const n = m.esegui(100, new Set([punto]));
  assert.equal(n, 2);
  assert.equal(m.esito, 'fermata');
  assert.equal(m.pc, punto);
  m.esegui(1, new Set([punto]));
  assert.equal(m.regs[10], 2);
  assert.equal(m.esito, 'pronta');
});

test('salva e ripristina: stesso futuro, anche dopo modifiche di RAM, disco e uscita', () => {
  const m = caricata(FATTORIALE, true, []);
  m.esegui(30);
  const snap = m.salva();
  const fine = (): string => {
    const r: number[] = [];
    m.ambiente = ambienteBase(r);
    m.esegui(100000);
    return firma(m) + JSON.stringify(r);
  };
  const primo = fine();
  m.ripristina(snap);
  m.disco[0] = 9; // lo stato ripristinato non deve dipendere da questo
  m.ram[100] = 1;
  m.ripristina(snap);
  assert.equal(fine(), primo);
  const diretto = caricata(FATTORIALE, true, []);
  diretto.esegui(100000);
  assert.equal(diretto.codiceUscita, 3628800);
});

test('carica: azzera RAM, bss e stato; pc e sp coerenti', () => {
  const m = caricata('nop');
  m.ram[1000] = 99;
  m.regs[5] = 7;
  m.esegui(1);
  m.carica(assembla('nop'));
  assert.equal(m.ram[1000], 0);
  assert.equal(m.regs[5], 0);
  assert.equal(m.regs[2], (RAM_BASE + m.ram.length) | 0);
  assert.equal(m.pc, RAM_BASE);
  assert.equal(m.istruzioni, 0);
});

test('il programma con bss: il bss è azzerato dopo i byte dell\'immagine', () => {
  const p = assembla(`.data\n.word 0x11223344\n.bss\nbuffer: .zero 8`);
  const m = new Macchina();
  m.ram.fill(0xaa);
  m.carica(p);
  assert.equal(m.ram[0], 0x44);
  assert.equal(m.ram[4], 0);
  assert.equal(m.ram[11], 0); // ultimo byte del bss: azzerato
  assert.equal(m.ram[12], 0); // oltre il bss la RAM è pulita dal caricamento
  // Immagine di 4 byte, poi bss allineato a 16 (12 byte di padding) e 8 byte di buffer: 20 in tutto.
  assert.equal(p.bss, 20);
});

test('misuratore di velocità: stampa MIPS, nessuna soglia', () => {
  const corpo = `li a0, 0\nli a1, 2500000\nloop: addi a0, a0, 1\nblt a0, a1, loop\n`;
  const m = caricata(corpo + USCITA, true, []);
  const t0 = performance.now();
  m.esegui(100_000_000);
  const ms = performance.now() - t0;
  const mips = m.istruzioni / (ms / 1000) / 1e6;
  console.log(`esecuzione: ${m.istruzioni} istruzioni in ${ms.toFixed(0)} ms, ${mips.toFixed(1)} MIPS`);
  assert.equal(m.esito, 'spenta');
});

test('csrrw, csrrs, csrrc e le varianti i: leggono il vecchio valore, scrivono il nuovo', () => {
  const r: number[] = [];
  avvia(`li t0, 0x0f\ncsrw mscratch, t0\n` +
    `li t1, 0xf0\ncsrrs a0, mscratch, t1\n${REC}` + // vecchio 0x0f, nuovo 0xff
    `li t1, 0x3c\ncsrrc a0, mscratch, t1\n${REC}` + // vecchio 0xff, nuovo 0xc3
    `csrrsi a0, mscratch, 0\n${REC}` + // vecchio 0xc3, uimm 0: nessuna scrittura
    `csrrwi a0, mscratch, 5\n${REC}` + // vecchio 0xc3, nuovo 5
    `csrrci a0, mscratch, 1\n${REC}` + // vecchio 5, nuovo 4
    `csrr a0, mscratch\n${REC}`, r);
  assert.deepEqual(r, [0x0f, 0xff, 0xc3, 0xc3, 5, 4]);
});

test('fence e sfence.vma non cambiano i registri e proseguono', () => {
  const r: number[] = [];
  avvia(`li a0, 4\nfence\nsfence.vma\n${REC}`, r);
  assert.deepEqual(r, [4]);
});

test('li: ogni valore limite arriva intatto nel registro', () => {
  const valori = [0, 1, 2047, 2048, -2048, -2049, 0x7fff_f800, 0x8000_0000, 0xffff_ffff, 0xffff_f000,
    0x1234_5678, -2147483648, 0x7fff_ffff, 0x0200_bff8, 0x1000_0000];
  const r: number[] = [];
  avvia(valori.map((v) => `li a0, ${v}\n${REC}`).join(''), r);
  valori.forEach((v, k) => assert.equal(r[k], v | 0, `li ${v}`));
});

test('una pagina mappata fuori dalla RAM intrappola sempre, anche quando la traduzione è già nella TLB', () => {
  const m = new Macchina(), v = new DataView(m.ram.buffer);
  m.carica(assembla('lw a0, 0(a1)\nlw a0, 0(a1)'));
  // Tabella radice a 0x80001000, secondo livello a 0x80002000; pagina 0 = codice, pagina 1 = PPN 0x180000 (34 bit, fuori RAM).
  v.setUint32(0x1000, (0x80002 << 10 | 1) >>> 0, true);
  v.setUint32(0x2000, (0x80000 << 10 | 0xff) >>> 0, true); v.setUint32(0x2004, (0x180000 * 1024 + 0xff) >>> 0, true);
  m.csr.satp = 0x80000000 | 0x80001; m.modo = 0; m.pc = 0; m.regs[11] = 0x1100; m.csr.mtvec = 0x80000100 | 0;
  for (let k = 0; k < 2; k++) { m.passo(); assert.equal(m.csr.mcause, 5); m.modo = 0; m.pc = 0; }
});
