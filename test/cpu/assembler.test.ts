import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembla, ErroreAsm } from '../../src/cpu/assembler.ts';
import { decodifica } from '../../src/cpu/decodifica.ts';
import { disassembla } from '../../src/cpu/disassembler.ts';
import { RAM_BASE } from '../../src/contratti/macchina.ts';

/** Parole little-endian dell'immagine (la lunghezza deve essere multipla di 4). */
function parole(byte: Uint8Array): number[] {
  const out: number[] = [];
  for (let k = 0; k < byte.length; k += 4) {
    out.push((byte[k] | (byte[k + 1] << 8) | (byte[k + 2] << 16) | (byte[k + 3] << 24)) >>> 0);
  }
  return out;
}

function errore(testo: string): ErroreAsm {
  try {
    assembla(testo);
  } catch (e) {
    if (e instanceof ErroreAsm) return e;
    throw e;
  }
  assert.fail('ci si aspettava un errore dell\'assembler');
}

// Una istruzione per ogni mnemonico, con i casi limite degli immediati.
const TUTTE = `
  add a0, a1, a2
  sub t0, t1, t2
  sll s0, s1, s2
  slt a3, a4, a5
  sltu a6, s2, s3
  xor s4, s5, s6
  srl s7, s8, s9
  sra s10, s11, t3
  or t4, t5, t6
  and ra, sp, gp
  mul a0, a1, a2
  mulh a0, a1, a2
  mulhsu a0, a1, a2
  mulhu a0, a1, a2
  div a0, a1, a2
  divu a0, a1, a2
  rem a0, a1, a2
  remu a0, a1, a2
  addi a0, a1, -2048
  addi a0, a1, 2047
  slti a0, a1, -1
  sltiu a0, a1, 1
  xori a0, a1, 0x7ff
  ori a0, a1, 0xff
  andi a0, a1, -16
  slli a0, a1, 31
  srli a0, a1, 1
  srai a0, a1, 31
  lui a0, 0xfffff
  auipc a0, 0x12345
  lb a0, -4(sp)
  lh a0, 2(sp)
  lw a0, 4(sp)
  lbu a0, 0(a1)
  lhu a0, 6(a1)
  sb a0, -1(sp)
  sh a0, 2(sp)
  sw a0, 2044(sp)
  jalr ra, 8(t0)
  jalr zero, 0(ra)
  beq a0, a1, .+8
  bne a0, a1, .-4
  blt a0, a1, .+4094
  bge a0, a1, .-4096
  bltu a0, a1, .+8
  bgeu a0, a1, .+12
  jal ra, .+1048574
  jal zero, .-1048576
  ecall
  ebreak
  mret
  wfi
  fence
  sfence.vma
  csrrw a0, mstatus, zero
  csrrs a1, mie, a2
  csrrc a3, mtvec, a4
  csrrwi a5, mscratch, 31
  csrrsi a6, mepc, 0
  csrrci a7, mtval, 5
  csrrs a0, cycle, zero
  csrrw zero, misa, a0
`;

test('andata e ritorno: assembla -> decodifica -> disassembla -> assembla', () => {
  const base = RAM_BASE;
  const p = assembla(TUTTE, { base });
  const ws = parole(p.byte);
  assert.equal(ws.length, TUTTE.trim().split('\n').length);
  const conPc = ws.map((w, k) => disassembla(decodifica(w), base + 4 * k));
  const senzaPc = ws.map((w) => disassembla(decodifica(w)));
  // Con il pc i salti sono assoluti; senza, relativi: entrambe le forme devono ricostruire le stesse parole.
  assert.deepEqual(parole(assembla(conPc.join('\n'), { base }).byte), ws);
  assert.deepEqual(parole(assembla(senzaPc.join('\n'), { base }).byte), ws);
});

test('codifiche note scritte a mano', () => {
  const w = (riga: string): number => parole(assembla(riga).byte)[0];
  assert.equal(w('addi x1, x2, 3'), 0x0031_0093);
  assert.equal(w('add x3, x1, x2'), 0x0020_81b3);
  assert.equal(w('sub x3, x1, x2'), 0x4020_81b3);
  assert.equal(w('lui a0, 0x12345'), 0x1234_5537);
  assert.equal(w('lw a0, 4(sp)'), 0x0041_2503);
  assert.equal(w('sw a0, 4(sp)'), 0x00a1_2223);
  assert.equal(w('addi zero, zero, 0'), 0x0000_0013);
  assert.equal(w('ecall'), 0x0000_0073);
  assert.equal(w('mret'), 0x3020_0073);
  assert.equal(w('wfi'), 0x1050_0073);
  assert.equal(w('ret'), 0x0000_8067);
  assert.equal(w('nop'), 0x0000_0013);
  assert.equal(w('csrr a0, cycle'), 0xc000_2573);
  assert.equal(w('csrw mtvec, a0'), 0x3055_1073);
});

test('registri per nome ABI, xN e fp', () => {
  assert.equal(parole(assembla('add fp, x2, s0').byte)[0], parole(assembla('add x8, x2, x8').byte)[0]);
  assert.equal(parole(assembla('add t6, t6, t6').byte)[0], parole(assembla('add x31, x31, x31').byte)[0]);
});

test('li: 1 o 2 istruzioni secondo il valore, anche al confine di %hi', () => {
  const dim = (v: number): number => assembla(`li a0, ${v}`).byte.length;
  assert.equal(dim(0), 4);
  assert.equal(dim(2047), 4);
  assert.equal(dim(-2048), 4);
  assert.equal(dim(2048), 8);           // il bit 11 è 1: serve lui più addi
  assert.equal(dim(-2049), 8);
  assert.equal(dim(0x1234_5000), 4);    // basta lui
  assert.equal(dim(0x7fff_f800), 8);
  assert.equal(dim(0xffff_ffff), 4);    // è -1: basta addi
  assert.equal(dim(0xffff_f000), 4);    // -4096: basta lui
  assert.equal(dim(-2147483648), 4);    // 0x80000000 è un multiplo di 4096
  // Con un simbolo la forma è sempre a due istruzioni, perché il valore si conosce dopo.
  assert.equal(assembla('li a0, sim\nsim: .word 0').byte.length, 12);
});

test('la: due istruzioni anche con simbolo definito dopo', () => {
  const p = assembla('la a0, dopo\n nop\ndopo: .word 7');
  assert.equal(p.simboli.get('dopo'), RAM_BASE + 12);
  const ws = parole(p.byte);
  assert.equal(disassembla(decodifica(ws[0]), RAM_BASE), `lui a0, 0x80000`);
  assert.equal(disassembla(decodifica(ws[1])), 'addi a0, a0, 12');
});

test('pseudo-istruzioni: si espandono nell\'istruzione vera', () => {
  const testo = `
    mv a0, a1
    not a0, a1
    neg a0, a1
    seqz a0, a1
    snez a0, a1
    sltz a0, a1
    sgtz a0, a1
    csrwi mtvec, 3
    csrci mstatus, 8
    jr ra
    call fine
    fine: ret
  `;
  const ws = parole(assembla(testo).byte);
  const righe = ws.slice(0, 10).map((w, k) => disassembla(decodifica(w), RAM_BASE + 4 * k));
  assert.deepEqual(righe.slice(0, 7), [
    'addi a0, a1, 0', 'xori a0, a1, -1', 'sub a0, zero, a1', 'sltiu a0, a1, 1',
    'sltu a0, zero, a1', 'slt a0, a1, zero', 'slt a0, zero, a1',
  ]);
  assert.equal(disassembla(decodifica(ws[7])), 'csrrwi zero, mtvec, 3');
  assert.equal(disassembla(decodifica(ws[8])), 'csrrci zero, mstatus, 8');
  assert.equal(disassembla(decodifica(ws[9])), 'jalr zero, 0(ra)');
});

test('salti: beqz, bgt e compagnia si scrivono come istruzione vera', () => {
  const ws = parole(assembla('here: beqz a0, here\n bgt a0, a1, here\n ble a0, a1, here\n j here\n jal here\n jal a2, here').byte);
  const testi = ws.map((w, k) => disassembla(decodifica(w), RAM_BASE + 4 * k));
  assert.equal(testi[0], `beq a0, zero, ${'0x' + RAM_BASE.toString(16)}`);
  assert.equal(testi[1], `blt a1, a0, 0x${RAM_BASE.toString(16)}`);
  assert.equal(testi[2], `bge a1, a0, 0x${RAM_BASE.toString(16)}`);
  assert.equal(testi[3], `jal zero, 0x${RAM_BASE.toString(16)}`);
  assert.equal(testi[4], `jal ra, 0x${RAM_BASE.toString(16)}`);
  assert.equal(testi[5], `jal a2, 0x${RAM_BASE.toString(16)}`);
});

test('salti condizionali fuori da ±4 KiB si allungano e restano corretti', () => {
  const riempi = 'nop\n'.repeat(1100); // 4400 byte: il salto non ci arriva con 13 bit
  const p = assembla(`beq a0, a1, lontano\n${riempi}lontano: addi a0, zero, 9\n`);
  const ws = parole(p.byte);
  // Forma allungata: condizione opposta che salta di 8, poi il jal verso l'etichetta.
  assert.equal(disassembla(decodifica(ws[0]), RAM_BASE), 'bne a0, a1, 0x' + (RAM_BASE + 8).toString(16));
  assert.equal(decodifica(ws[1]).m, 'jal');
  assert.equal(p.simboli.get('lontano'), RAM_BASE + 8 + 1100 * 4);
  assert.equal(ws.length, 2 + 1100 + 1);
});

test('il rilassamento è stabile con più salti vicini al limite', () => {
  // Salti a catena: allungandone uno, anche gli altri possono superare il limite.
  let testo = '';
  for (let k = 0; k < 6; k++) testo += `b${k}: beq a0, a1, fine\n`;
  testo += 'nop\n'.repeat(1020) + 'fine: nop\n';
  const p = assembla(testo);
  assert.ok(p.byte.length > 4 * 1020);
  // Il primo salto è troppo lontano già al primo giro: deve essere allungato (bne + jal).
  assert.equal(decodifica(parole(p.byte)[0]).m, 'bne');
});

test('direttive dati: .word con simboli, .half, .byte, stringhe ed escape', () => {
  const p = assembla(`
    .data
    tab: .word fine, 0x10, -1
    .half 1, -2
    .byte 255, 'a'
    s1: .ascii "a#b;c//d"
    s2: .asciz "x\\n\\t\\\\\\"\\x41"
    s3: .string "\\0z"
    fine: .zero 3
  `);
  const b = p.byte;
  const w = parole(b.subarray(0, 12));
  assert.equal(w[0], p.simboli.get('fine'));
  assert.equal(w[1], 0x10);
  assert.equal(w[2], 0xffff_ffff);
  assert.deepEqual([...b.subarray(12, 16)], [1, 0, 0xfe, 0xff]);
  assert.deepEqual([...b.subarray(16, 18)], [255, 97]);
  const s1 = p.simboli.get('s1')! - RAM_BASE;
  assert.equal(new TextDecoder().decode(b.subarray(s1, s1 + 8)), 'a#b;c//d');
  const s2 = p.simboli.get('s2')! - RAM_BASE;
  assert.deepEqual([...b.subarray(s2, s2 + 7)], [120, 10, 9, 92, 34, 65, 0]);
  const s3 = p.simboli.get('s3')! - RAM_BASE;
  assert.deepEqual([...b.subarray(s3, s3 + 4)], [0, 122, 0, 0]);
});

test('sezioni: ordine .text .rodata .data .bss, allineate a 16, bss che conta l\'allineamento', () => {
  const p = assembla(`
    .text
    _start: nop
    .rodata
    r: .word 1
    .data
    d: .word 2
    .bss
    b: .zero 40
  `, { base: RAM_BASE });
  assert.equal(p.ingresso, RAM_BASE);
  assert.equal(p.simboli.get('r'), RAM_BASE + 16);
  assert.equal(p.simboli.get('d'), RAM_BASE + 32);
  assert.equal(p.simboli.get('b'), RAM_BASE + 48);
  assert.equal(p.fineTesto, RAM_BASE + 4);
  // Immagine: fino a d (+4). Il bss parte da 48 (allineato): 48 + 40 - 36 = 52.
  assert.equal(p.byte.length, 36);
  assert.equal(p.bss, 52);
});

test('.text ripetute si concatenano, più etichette per riga, istruzione dopo l\'etichetta', () => {
  const p = assembla(`
    .text
    primo: a: nop
    .data
    x: .word 1
    .text
    secondo: addi a0, zero, 1
  `);
  assert.equal(p.simboli.get('primo'), RAM_BASE);
  assert.equal(p.simboli.get('a'), RAM_BASE);
  assert.equal(p.simboli.get('secondo'), RAM_BASE + 4);
  assert.equal(p.byte.length, 16 + 4); // testo di 8 byte, allineamento a 16, poi il dato
});

test('.equ, %hi/%lo, sim+4, numeri in ogni base, caratteri, espressioni con il punto', () => {
  const p = assembla(`
    .equ DIM, 0x10
    .equ CONT, DIM * 2 + 1
    _start:
      lui a0, %hi(sim)
      addi a0, a0, %lo(sim)
      lw a1, %lo(sim+4)(a0)
      addi a2, zero, CONT
      addi a3, zero, 'a'
      addi a4, zero, -'\\n'
      addi a5, zero, . - _start
    sim: .word 0x11, 22
  `);
  const ws = parole(p.byte);
  assert.equal(disassembla(decodifica(ws[0]), RAM_BASE), 'lui a0, 0x80000');
  assert.equal(disassembla(decodifica(ws[1])), 'addi a0, a0, 28');
  assert.equal(disassembla(decodifica(ws[2])), 'lw a1, 32(a0)');
  assert.equal(disassembla(decodifica(ws[3])), 'addi a2, zero, 33');
  assert.equal(disassembla(decodifica(ws[4])), 'addi a3, zero, 97');
  assert.equal(disassembla(decodifica(ws[5])), 'addi a4, zero, -10');
  assert.equal(disassembla(decodifica(ws[6])), 'addi a5, zero, 24');
});

test('%hi/%lo ricostruiscono l\'indirizzo anche quando il bit 11 è 1', () => {
  const p = assembla(`lui a0, %hi(0x80000800)\naddi a0, a0, %lo(0x80000800)`);
  const ws = parole(p.byte);
  const hi = ws[0] & 0xffff_f000;
  const lo = ws[1] >> 20;
  assert.equal((hi + lo) >>> 0, 0x8000_0800);
});

test('commenti: #, //, /* */ su più righe, senza toccare stringhe e caratteri', () => {
  const p = assembla(`
    /* commento
       su più righe */ nop # fine riga
    addi a0, zero, '#' // altro commento
    .ascii "//"
    .ascii "/*"  /* qui */
  `);
  assert.equal(parole(p.byte.subarray(4, 8))[0], parole(assembla("addi a0, zero, '#'").byte)[0]);
  assert.equal(p.byte.length, 12);
});

test('.align e .balign allineano dentro la sezione', () => {
  const p = assembla(`.data\n.byte 1\n.align 2\nx: .word 2\n.balign 8\ny: .byte 3`, { base: RAM_BASE });
  assert.equal(p.simboli.get('x'), RAM_BASE + 4);
  assert.equal(p.simboli.get('y'), RAM_BASE + 8);
});

test('gli errori dicono cosa e dove', () => {
  const casi: [string, RegExp, number][] = [
    ['add a0, a1, a2\nj nessuno', /simbolo non definito: nessuno/, 2],
    ['x: nop\nx: nop', /simbolo doppio: x/, 2],
    ['nop\naddi a0, a1, 4096', /immediato fuori intervallo/, 2],
    ['\n\nfoo a0, a1', /istruzione sconosciuta: foo/, 3],
    ['add a0, a1', /operandi sbagliati per add/, 1],
    ['lw a0, 4 sp', /operando di memoria atteso/, 1],
    ['addi a0, a1, 1\nslli a0, a0, 32', /quantità di scorrimento fuori intervallo/, 2],
    ['.bss\nadd a0, a0, a0', /istruzione in .bss/, 2],
    ['.bss\n.word 1', /non ammessa in .bss/, 2],
    ['lw a0, 0(qq)', /registro sconosciuto: qq/, 1],
    ['.frob 1', /direttiva sconosciuta/, 1],
    ['.ascii "abc', /stringa non chiusa/, 1],
    ['.ascii "\\q"', /sequenza di escape sconosciuta/, 1],
    ['.equ X', /\.equ vuole NOME, valore/, 1],
    ['li a0, 0x100000000', /valore di li fuori dai 32 bit/, 1],
    ['.byte 300', /fuori intervallo/, 1],
    ['j lontano\n.zero 2097152\nlontano: nop', /salto fuori dall'intervallo del jal/, 1],
  ];
  for (const [testo, atteso, riga] of casi) {
    const e = errore(testo);
    assert.match(e.message, atteso, testo);
    assert.equal(e.riga, riga, `riga per: ${testo}`);
    assert.match(e.message, /^riga \d+:/);
  }
});

test('velocità: 10.000 righe ben sotto il mezzo secondo', () => {
  let testo = '';
  for (let k = 0; k < 2000; k++) {
    testo += `l${k}: addi a0, a0, ${k % 2000}\n  lw a1, ${k % 64}(sp)\n  beq a0, a1, l${k}\n  li a2, 0x${(k * 7919).toString(16)}\n  sw a2, 0(sp)\n`;
  }
  const t0 = performance.now();
  const p = assembla(testo);
  const ms = performance.now() - t0;
  assert.ok(p.byte.length > 0);
  console.log(`assemblaggio di ${testo.split('\n').length} righe: ${ms.toFixed(1)} ms`);
  assert.ok(ms < 500, `troppo lento: ${ms} ms`);
});

test('righe: ogni parola emessa punta alla riga del testo, anche nelle pseudo', () => {
  const p = assembla('nop\nli a0, 0x12345678\n\ncall f\nf: ret');
  assert.equal(p.righe.get(RAM_BASE), 1);
  assert.equal(p.righe.get(RAM_BASE + 4), 2);
  assert.equal(p.righe.get(RAM_BASE + 8), 2);
  assert.equal(p.righe.get(RAM_BASE + 12), 4);
  assert.equal(p.righe.get(RAM_BASE + 16), 4);
  assert.equal(p.righe.get(RAM_BASE + 20), 5);
});

test('una dimensione che usa un simbolo definito dopo è un errore, non zero byte', () => {
  assert.throws(() => assembla('.data\nbuf: .space N\n.equ N, 8'), (e: unknown) => e instanceof ErroreAsm && e.riga === 2 && /già definiti/.test(e.message));
  assert.equal(assembla('.equ N, 8\n.data\nbuf: .space N\ndopo: .word 1').byte.length >= 12, true);
});
