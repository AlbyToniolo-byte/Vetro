// Disassembler: produce testo che l'assembler riporta alla stessa parola.
// Mostra sempre l'istruzione vera (mai pseudo): così il lettore vede cosa esegue la macchina.
import { CSR, NOMI_REG } from '../contratti/macchina.ts';
import type { Istruzione } from '../contratti/macchina.ts';

const NOME_CSR = new Map<number, string>(Object.entries(CSR).map(([nome, n]) => [n, nome]));

const hex = (n: number): string => '0x' + (n >>> 0).toString(16);

/** Con il pc il salto mostra l'indirizzo assoluto; senza, la distanza come `.+N` (l'assembler la rilegge come relativa). */
function bersaglio(imm: number, pc: number | undefined): string {
  if (pc !== undefined) return hex(pc + imm);
  return imm >= 0 ? `.+${imm}` : `.-${-imm}`;
}

export function disassembla(i: Istruzione, pc?: number): string {
  const rd = NOMI_REG[i.rd], rs1 = NOMI_REG[i.rs1], rs2 = NOMI_REG[i.rs2];
  switch (i.formato) {
    case 'R':
      if (i.m === 'sfence.vma') return i.rs1 === 0 && i.rs2 === 0 ? 'sfence.vma' : `sfence.vma ${rs1}, ${rs2}`;
      return `${i.m} ${rd}, ${rs1}, ${rs2}`;
    case 'I':
      if (i.m === 'jalr') return `jalr ${rd}, ${i.imm}(${rs1})`;
      if (i.m === 'csrrw' || i.m === 'csrrs' || i.m === 'csrrc') {
        return `${i.m} ${rd}, ${NOME_CSR.get(i.imm) ?? hex(i.imm)}, ${rs1}`;
      }
      if (i.m === 'csrrwi' || i.m === 'csrrsi' || i.m === 'csrrci') {
        return `${i.m} ${rd}, ${NOME_CSR.get(i.imm) ?? hex(i.imm)}, ${i.rs1}`;
      }
      if (i.m === 'lb' || i.m === 'lh' || i.m === 'lw' || i.m === 'lbu' || i.m === 'lhu') {
        return `${i.m} ${rd}, ${i.imm}(${rs1})`;
      }
      return `${i.m} ${rd}, ${rs1}, ${i.imm}`;
    case 'S':
      return `${i.m} ${rs2}, ${i.imm}(${rs1})`;
    case 'B':
      return `${i.m} ${rs1}, ${rs2}, ${bersaglio(i.imm, pc)}`;
    case 'U':
      return `${i.m} ${rd}, ${hex((i.imm >>> 12) & 0xfffff)}`;
    case 'J':
      return `${i.m} ${rd}, ${bersaglio(i.imm, pc)}`;
    case 'SYS':
      if (i.m === 'illegale') return `illegale ${hex(i.parola)}`;
      return i.m;
  }
}
