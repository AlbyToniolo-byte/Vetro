// Decodifica di una parola RV32IM (con i CSR e le istruzioni di sistema usate da Vetro).
// Ogni campo di funct3/funct7 viene controllato: una combinazione non prevista è «illegale»,
// non un'istruzione vicina, perché la macchina deve trappolare come il hardware vero.
import type { Istruzione, Mnemonico } from '../contratti/macchina.ts';

export function decodifica(parola: number): Istruzione {
  const w = parola >>> 0;
  const opcode = w & 0x7f;
  const rd = (w >>> 7) & 31;
  const f3 = (w >>> 12) & 7;
  const rs1 = (w >>> 15) & 31;
  const rs2 = (w >>> 20) & 31;
  const f7 = w >>> 25;

  // Gli immediati si ricostruiscono con l'aritmetica con segno: `w >> n` estende il bit di segno.
  const immI = w >> 20;
  const immS = ((w >> 25) << 5) | ((w >>> 7) & 31);
  const immB = ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 0x3f) << 5) | (((w >>> 8) & 0xf) << 1);
  const immU = w & 0xffff_f000 | 0;
  const immJ = ((w >> 31) << 20) | (((w >>> 12) & 0xff) << 12) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 0x3ff) << 1);

  const r = (m: Mnemonico, formato: Istruzione['formato'], d: number, a: number, b: number, imm: number): Istruzione =>
    ({ m, formato, rd: d, rs1: a, rs2: b, imm, parola: w });
  const illegale = (): Istruzione => r('illegale', 'SYS', 0, 0, 0, 0);

  switch (opcode) {
    case 0x37: return r('lui', 'U', rd, 0, 0, immU);
    case 0x17: return r('auipc', 'U', rd, 0, 0, immU);
    case 0x6f: return r('jal', 'J', rd, 0, 0, immJ);
    case 0x67: return f3 === 0 ? r('jalr', 'I', rd, rs1, 0, immI) : illegale();
    case 0x63: {
      // funct3 = 2 e 3 non esistono: restano buchi, quindi undefined e illegale.
      const m = (['beq', 'bne', , , 'blt', 'bge', 'bltu', 'bgeu'] as const)[f3];
      return m ? r(m, 'B', 0, rs1, rs2, immB) : illegale();
    }
    case 0x03: {
      const m = (['lb', 'lh', 'lw', , 'lbu', 'lhu'] as const)[f3];
      return m ? r(m, 'I', rd, rs1, 0, immI) : illegale();
    }
    case 0x23: {
      const m = (['sb', 'sh', 'sw'] as const)[f3];
      return m ? r(m, 'S', 0, rs1, rs2, immS) : illegale();
    }
    case 0x13: {
      // Per i turni il campo rs2 è il numero di posizioni (shamt); funct7 deve dire il tipo.
      switch (f3) {
        case 0: return r('addi', 'I', rd, rs1, 0, immI);
        case 2: return r('slti', 'I', rd, rs1, 0, immI);
        case 3: return r('sltiu', 'I', rd, rs1, 0, immI);
        case 4: return r('xori', 'I', rd, rs1, 0, immI);
        case 6: return r('ori', 'I', rd, rs1, 0, immI);
        case 7: return r('andi', 'I', rd, rs1, 0, immI);
        case 1: return f7 === 0 ? r('slli', 'I', rd, rs1, 0, rs2) : illegale();
        case 5:
          if (f7 === 0) return r('srli', 'I', rd, rs1, 0, rs2);
          if (f7 === 0x20) return r('srai', 'I', rd, rs1, 0, rs2);
          return illegale();
      }
      return illegale();
    }
    case 0x33: {
      if (f7 === 0x00) {
        const m = (['add', 'sll', 'slt', 'sltu', 'xor', 'srl', 'or', 'and'] as const)[f3];
        return r(m, 'R', rd, rs1, rs2, 0);
      }
      if (f7 === 0x20) {
        // Solo sub e sra esistono con funct7 = 0x20: altrove sarebbe un'altra istruzione.
        if (f3 === 0) return r('sub', 'R', rd, rs1, rs2, 0);
        if (f3 === 5) return r('sra', 'R', rd, rs1, rs2, 0);
        return illegale();
      }
      if (f7 === 0x01) {
        const m = (['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu'] as const)[f3];
        return r(m, 'R', rd, rs1, rs2, 0);
      }
      return illegale();
    }
    case 0x0f:
      // Solo fence (funct3 = 0); fence.i non fa parte di Vetro.
      return f3 === 0 ? r('fence', 'SYS', 0, 0, 0, immI) : illegale();
    case 0x73: {
      if (f3 === 0) {
        if (w === 0x0000_0073) return r('ecall', 'SYS', 0, 0, 0, 0);
        if (w === 0x0010_0073) return r('ebreak', 'SYS', 0, 0, 0, 0);
        if (w === 0x3020_0073) return r('mret', 'SYS', 0, 0, 0, 0);
        if (w === 0x1050_0073) return r('wfi', 'SYS', 0, 0, 0, 0);
        // sfence.vma: funct7 = 0001001, rd = 0; rs1 e rs2 sono argomenti facoltativi.
        if (f7 === 0x09 && rd === 0) return r('sfence.vma', 'R', 0, rs1, rs2, 0);
        return illegale();
      }
      // CSR: imm è il numero del CSR; nelle varianti *i rs1 è il valore immediato (uimm).
      const csr = w >>> 20;
      const m = (['', 'csrrw', 'csrrs', 'csrrc', , 'csrrwi', 'csrrsi', 'csrrci'] as const)[f3];
      return m ? r(m, 'I', rd, rs1, 0, csr) : illegale();
    }
    default:
      return illegale();
  }
}
