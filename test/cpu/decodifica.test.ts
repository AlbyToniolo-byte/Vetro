import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodifica } from '../../src/cpu/decodifica.ts';

test('parole note scritte a mano', () => {
  assert.equal(decodifica(0x0031_0093).m, 'addi');           // addi x1, x2, 3
  assert.equal(decodifica(0x0031_0093).imm, 3);
  assert.equal(decodifica(0x002081b3).m, 'add');             // add x3, x1, x2
  assert.equal(decodifica(0x402081b3).m, 'sub');             // sub x3, x1, x2
  assert.equal(decodifica(0x1234_5537).m, 'lui');            // lui a0, 0x12345
  assert.equal(decodifica(0x1234_5537).imm, 0x1234_5000);
  assert.equal(decodifica(0x0041_2503).m, 'lw');             // lw a0, 4(sp)
  assert.equal(decodifica(0x0041_2503).imm, 4);
  assert.equal(decodifica(0x00a1_2223).m, 'sw');             // sw a0, 4(sp)
  assert.equal(decodifica(0x00a1_2223).imm, 4);
  assert.equal(decodifica(0x0000_0073).m, 'ecall');
  assert.equal(decodifica(0x0010_0073).m, 'ebreak');
  assert.equal(decodifica(0x3020_0073).m, 'mret');
  assert.equal(decodifica(0x1050_0073).m, 'wfi');
  assert.equal(decodifica(0x0ff0_000f).m, 'fence');
  assert.equal(decodifica(0x3000_1573).m, 'csrrw');          // csrrw a0, mstatus, zero
  assert.equal(decodifica(0x3000_1573).imm, 0x300);
  assert.equal(decodifica(0x02c5_8533).m, 'mul');            // mul a0, a1, a2
});

test('combinazioni di funct3/funct7 non previste sono illegali', () => {
  const illegali: [string, number][] = [
    ['OP con funct7=0x20 e funct3=1 (non esiste)', 0x4000_1033],
    ['slli con funct7 diverso da zero', 0x4000_1013],
    ['load con funct3=3', 0x0000_3003],
    ['jalr con funct3=1', 0x0000_1067],
    ['branch con funct3=2', 0x0000_2063],
    ['branch con funct3=3', 0x0000_3063],
    ['store con funct3=3', 0x0000_3023],
    ['SYSTEM con funct3=4', 0x0000_4073],
    ['fence.i (MISC-MEM con funct3=1)', 0x0000_100f],
    ['ecall con rd diverso da zero', 0x0000_00f3],
    ['opcode 0x7f sconosciuto', 0x0000_007f],
    ['parola a zero (opcode 0)', 0x0000_0000],
  ];
  for (const [nome, parola] of illegali) {
    assert.equal(decodifica(parola).m, 'illegale', nome);
  }
  assert.equal(decodifica(0).parola, 0);
});

test('branch: funct3 validi decodificati, gli altri illegali', () => {
  // beq/bne/blt/bge/bltu/bgeu hanno funct3 0,1,4,5,6,7.
  assert.equal(decodifica(0x0000_1063).m, 'bne');
  assert.equal(decodifica(0x0000_7063).m, 'bgeu');
  assert.equal(decodifica(0x0000_4063).m, 'blt');
});

test('sfence.vma e CSR: il tipo dipende da funct3 e dal numero', () => {
  // sfence.vma senza argomenti = 0x12000073
  assert.equal(decodifica(0x1200_0073).m, 'sfence.vma');
  // csrrs a0, cycle, zero = 0xc0002573: rs1 = x0 vuol dire lettura pura
  assert.equal(decodifica(0xc000_2573).m, 'csrrs');
  assert.equal(decodifica(0xc000_2573).imm, 0xc00);
  // csrrwi x0, mtvec, 10 = 0x30555073
  assert.equal(decodifica(0x3055_5073).m, 'csrrwi');
  assert.equal(decodifica(0x3055_5073).imm, 0x305);
  assert.equal(decodifica(0x3055_5073).rs1, 10);
});

test('immediati con segno per tutti i formati', () => {
  // addi x1, x0, -1 = 0xfff00093
  assert.equal(decodifica(0xfff0_0093).imm, -1);
  // sw con offset negativo: sw a0, -4(sp) = 0xfea12e23
  assert.equal(decodifica(0xfea1_2e23).imm, -4);
  // beq x0, x0, -8 = 0xfe000ce3
  assert.equal(decodifica(0xfe00_0ce3).imm, -8);
  // jal x0, -4 = 0xffdff06f
  assert.equal(decodifica(0xffdf_f06f).imm, -4);
  // lui a0, 0xfffff = 0xfffff537: imm è 0xfffff000 con segno
  assert.equal(decodifica(0xffff_f537).imm, -4096);
  assert.equal(decodifica(0xffff_f537).parola, 0xffff_f537);
});
