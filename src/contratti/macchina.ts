// Contratto dell'hardware: mappa della memoria, CSR, cause di trap ed evento prodotto da ogni istruzione.

export const RAM_BASE = 0x8000_0000;
export const RAM_DIM = 4 * 1024 * 1024;
/** Scrivere qui spegne la macchina con quel codice di uscita. */
export const MMIO_SPEGNI = 0x0010_0000;
/** Timer: mtime conta le istruzioni completate, NON i cicli, così il modello dei tempi non può cambiare i risultati. */
export const MMIO_MTIMECMP = 0x0200_4000; // 64 bit: basso, alto
export const MMIO_MTIME = 0x0200_BFF8;    // 64 bit, sola lettura
/** Console: scrittura = carattere in uscita; lettura = carattere in ingresso oppure -1 se non ce n'è. */
export const MMIO_CONSOLE = 0x1000_0000;
/** Disco a blocchi: si scrivono settore e indirizzo fisico, poi il comando (1 legge, 2 scrive). Trasferimento immediato. */
export const MMIO_DISCO_SETTORE = 0x1000_1000;
export const MMIO_DISCO_INDIRIZZO = 0x1000_1004;
export const MMIO_DISCO_COMANDO = 0x1000_1008;
export const SETTORE = 512;
export const DISCO_SETTORI = 1024;

export const CSR = {
  satp: 0x180, mstatus: 0x300, misa: 0x301, mie: 0x304, mtvec: 0x305, mscratch: 0x340, mepc: 0x341,
  mcause: 0x342, mtval: 0x343, mip: 0x344, cycle: 0xc00, time: 0xc01, instret: 0xc02, mhartid: 0xf14,
} as const;
export type NomeCsr = keyof typeof CSR;

export const MSTATUS_MIE = 1 << 3, MSTATUS_MPIE = 1 << 7, MSTATUS_MPP = 3 << 11;
export const MIE_MTIE = 1 << 7;

export const CAUSA = {
  fetchDisallineato: 0, fetchVietato: 1, istruzioneIllegale: 2, breakpoint: 3, loadDisallineato: 4, loadVietato: 5,
  storeDisallineato: 6, storeVietato: 7, ecallU: 8, ecallM: 11, fetchPagina: 12, loadPagina: 13, storePagina: 15,
  timer: 0x8000_0007 | 0,
} as const;

/** Modi: 0 = utente (indirizzi tradotti se satp è attivo), 3 = macchina (indirizzi fisici, qui vive il kernel). */
export type Modo = 0 | 3;

/** Voce di tabella delle pagine Sv32: PPN<<10 | bandierine. Due livelli da 1024 voci, pagine da 4 KiB, niente superpagine. */
export const PTE = { V: 1, R: 2, W: 4, X: 8, U: 16, G: 32, A: 64, D: 128 } as const;
export const PAGINA = 4096;

export type Formato = 'R' | 'I' | 'S' | 'B' | 'U' | 'J' | 'SYS';
export type Mnemonico =
  | 'lui' | 'auipc' | 'jal' | 'jalr' | 'beq' | 'bne' | 'blt' | 'bge' | 'bltu' | 'bgeu'
  | 'lb' | 'lh' | 'lw' | 'lbu' | 'lhu' | 'sb' | 'sh' | 'sw'
  | 'addi' | 'slti' | 'sltiu' | 'xori' | 'ori' | 'andi' | 'slli' | 'srli' | 'srai'
  | 'add' | 'sub' | 'sll' | 'slt' | 'sltu' | 'xor' | 'srl' | 'sra' | 'or' | 'and'
  | 'mul' | 'mulh' | 'mulhsu' | 'mulhu' | 'div' | 'divu' | 'rem' | 'remu'
  | 'fence' | 'ecall' | 'ebreak' | 'mret' | 'wfi' | 'sfence.vma'
  | 'csrrw' | 'csrrs' | 'csrrc' | 'csrrwi' | 'csrrsi' | 'csrrci' | 'illegale';

/** Istruzione decodificata. I campi non usati dal formato valgono 0. Per i csr `imm` è il numero del CSR (e `rs1` il valore immediato nelle varianti *i). */
export interface Istruzione { m: Mnemonico; formato: Formato; rd: number; rs1: number; rs2: number; imm: number; parola: number }

export const NOMI_REG = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5',
  'a6', 'a7', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6'] as const;

/** Cosa ha fatto UNA istruzione. È l'unico ingresso di pipeline, cache e interfaccia: osservano, non decidono. */
export interface Evento {
  n: number;                 // numero progressivo dell'istruzione
  pc: number;                // indirizzo (virtuale) senza segno
  pcFisico: number;
  modo: Modo;                // modo PRIMA dell'istruzione
  istr: Istruzione;
  pcDopo: number;
  reg: { n: number; prima: number; dopo: number } | null; // registro scritto (mai x0)
  mem: { ind: number; fisico: number; dim: 1 | 2 | 4; scrive: boolean; prima: number; dopo: number } | null; // ind virtuale; MMIO compreso
  trap: { causa: number; valore: number } | null; // se presente, l'istruzione NON è stata completata (salvo ecall/ebreak, che per definizione intrappolano)
}

export type Esito =
  | 'pronta'      // può continuare
  | 'attesa'      // ha eseguito wfi: mtime è saltato a mtimecmp; chi la guida può rallentare
  | 'spenta'      // uscita normale, vedi codiceUscita
  | 'fermata'     // breakpoint raggiunto (solo da esegui)
  | 'guasto';     // trap senza gestore (mtvec = 0), vedi guasto

/** Immagine prodotta dall'assembler: un blocco unico testo+dati, più la dimensione del bss azzerato che segue. */
export interface Programma {
  base: number;              // indirizzo senza segno del primo byte
  byte: Uint8Array;
  bss: number;
  ingresso: number;          // simbolo _start, altrimenti base
  fineTesto: number;         // primo indirizzo dopo .text
  simboli: Map<string, number>;
  righe: Map<number, number>; // indirizzo istruzione -> riga del testo assembly (da 1)
}
