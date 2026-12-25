// Emulatore RV32IM con modo macchina (M) e modo utente (U), trap precise, paginazione Sv32 e MMIO.
// Un solo nucleo, `colpo()`, esegue un'istruzione (o una trap): `passo()` vi aggiunge l'evento per
// la UI, `esegui()` lo chiama senza evento. Così i due percorsi non possono divergere.
import {
  CAUSA, CSR, DISCO_SETTORI, MIE_MTIE, MMIO_CONSOLE, MMIO_DISCO_COMANDO, MMIO_DISCO_INDIRIZZO,
  MMIO_DISCO_SETTORE, MMIO_MTIME, MMIO_MTIMECMP, MMIO_SPEGNI, MSTATUS_MIE, MSTATUS_MPIE, MSTATUS_MPP,
  PAGINA, PTE, RAM_BASE, RAM_DIM, SETTORE,
} from '../contratti/macchina.ts';
import type { Esito, Evento, Istruzione, Modo, Programma } from '../contratti/macchina.ts';
import { decodifica } from './decodifica.ts';

/** Campi CSR come li legge il resto del sistema: numeri a 32 bit con segno. */
export interface CampiCsr {
  mstatus: number; mie: number; mtvec: number; mscratch: number;
  mepc: number; mcause: number; mtval: number; satp: number;
}

/** Copia profonda di tutto lo stato, per tornare indietro in modo deterministico. */
export interface IstantaneaMacchina {
  regs: Int32Array; pc: number; modo: Modo; ram: Uint8Array; csr: CampiCsr;
  mtime: number; mtimecmp: number; istruzioni: number; esito: Esito; codiceUscita: number;
  guasto: { causa: number; valore: number; pc: number } | null; disco: Uint8Array;
  uscita: string; coda: number[]; discoSettore: number; discoIndirizzo: number;
  tlbVpn: Int32Array; tlbFisico: Float64Array; tlbFlag: Uint8Array;
}

// Codice numerico per ogni istruzione: lo switch su numeri è molto più veloce del confronto di stringhe.
const OP = {
  illegale: 0, lui: 1, auipc: 2, jal: 3, jalr: 4, beq: 5, bne: 6, blt: 7, bge: 8, bltu: 9, bgeu: 10,
  lb: 11, lh: 12, lw: 13, lbu: 14, lhu: 15, sb: 16, sh: 17, sw: 18,
  addi: 19, slti: 20, sltiu: 21, xori: 22, ori: 23, andi: 24, slli: 25, srli: 26, srai: 27,
  add: 28, sub: 29, sll: 30, slt: 31, sltu: 32, xor: 33, srl: 34, sra: 35, or: 36, and: 37,
  mul: 38, mulh: 39, mulhsu: 40, mulhu: 41, div: 42, divu: 43, rem: 44, remu: 45,
  fence: 46, ecall: 47, ebreak: 48, mret: 49, wfi: 50, 'sfence.vma': 51,
  csrrw: 52, csrrs: 53, csrrc: 54, csrrwi: 55, csrrsi: 56, csrrci: 57,
} as const;
const CODICE: Record<string, number> = OP;

interface Voce { i: Istruzione; op: number }

/** Trap interna: lanciata dal percorso di accesso, presa in `colpo`. Non è un Error: niente stack trace. */
class Trappola {
  causa: number;
  valore: number;
  constructor(causa: number, valore: number) {
    this.causa = causa;
    this.valore = valore;
  }
}

const MISA = (1 << 30) | (1 << 8) | (1 << 12) | (1 << 20); // RV32, I, M, U
const MIP_MTIP = 1 << 7;
/** CSR in sola lettura: scriverli è illegale. misa invece ignora la scrittura. */
const SOLA_LETTURA = new Set<number>([CSR.cycle, CSR.time, CSR.instret, CSR.mhartid, CSR.mip]);
/** In modo U si leggono solo i contatori: tutto il resto è riservato al modo M. */
const CONTATORI = new Set<number>([CSR.cycle, CSR.time, CSR.instret]);
const MMIO_NOTI = new Set<number>([MMIO_SPEGNI, MMIO_CONSOLE, MMIO_MTIMECMP, MMIO_MTIMECMP + 4, MMIO_MTIME,
  MMIO_MTIME + 4, MMIO_DISCO_SETTORE, MMIO_DISCO_INDIRIZZO, MMIO_DISCO_COMANDO]);
const DUE32 = 4294967296;

/** Parte bassa di un valore a 64 bit; se il timer è «mai» (Infinity) si legge tutto a 1. */
const parteBassa = (x: number): number => (Number.isFinite(x) ? x % DUE32 : 0xffff_ffff);
const parteAlta = (x: number): number => (Number.isFinite(x) ? Math.floor(x / DUE32) : 0xffff_ffff);

/**
 * Prodotto con segno/senza segno: restituisce la parte alta di aH·2^16+aL per bH·2^16+bL.
 * Tutto resta sotto 2^53, quindi niente BigInt nel percorso veloce.
 */
function altaProdotto(aH: number, aL: number, bH: number, bL: number): number {
  const t = (aH * bL + aL * bH) * 65536 + aL * bL;
  return aH * bH + Math.floor(t / DUE32);
}

export class Macchina {
  readonly regs = new Int32Array(32);
  pc = 0;
  modo: Modo = 3;
  readonly ram: Uint8Array;
  csr: CampiCsr = { mstatus: 0, mie: 0, mtvec: 0, mscratch: 0, mepc: 0, mcause: 0, mtval: 0, satp: 0 };
  mtime = 0;
  mtimecmp = Infinity;
  istruzioni = 0;
  esito: Esito = 'pronta';
  codiceUscita = 0;
  guasto: { causa: number; valore: number; pc: number } | null = null;
  readonly disco = new Uint8Array(DISCO_SETTORI * SETTORE);
  /** Se presente, serve le ecall da modo M al posto della trap; pc avanza di 4 dopo. */
  ambiente: ((m: Macchina) => void) | null = null;

  private readonly ramDim: number;
  // Cache di decodifica indicizzata per parola fisica: -1 = da decodificare, altrimenti indice in `pool`.
  private readonly cacheIdx: Int32Array;
  private pool: Voce[] = [];
  // TLB piccola, a mappatura diretta: 16 voci. Contiene solo traduzioni già completate.
  private readonly tlbVpn = new Int32Array(16);
  // Un indirizzo fisico Sv32 ha 34 bit: in un Uint32Array i due alti andrebbero persi e un accesso fuori RAM sembrerebbe valido.
  private readonly tlbFisico = new Float64Array(16);
  private readonly tlbFlag = new Uint8Array(16);
  private uscita = '';
  private coda: number[] = [];
  private testaCoda = 0;
  private discoSettore = 0;
  private discoIndirizzo = 0;

  constructor(ramDim = RAM_DIM) {
    this.ramDim = ramDim;
    this.ram = new Uint8Array(ramDim);
    this.cacheIdx = new Int32Array(ramDim >>> 2).fill(-1);
    this.tlbVpn.fill(-1);
    this.regs[2] = (RAM_BASE + ramDim) | 0;
  }

  // ---------- Ingresso e uscita della console ----------

  prendiUscita(): string {
    const s = this.uscita;
    this.uscita = '';
    return s;
  }

  scriviUscita(s: string): void {
    this.uscita += s;
  }

  metti(testo: string): void {
    for (let k = 0; k < testo.length; k++) this.coda.push(testo.charCodeAt(k) & 0xff);
  }

  leggiCar(): number {
    if (this.testaCoda >= this.coda.length) return -1;
    const c = this.coda[this.testaCoda++];
    // Quando la coda si svuota la si riparte da zero, così non cresce per sempre.
    if (this.testaCoda === this.coda.length) {
      this.coda = [];
      this.testaCoda = 0;
    }
    return c;
  }

  spegni(codice: number): void {
    this.esito = 'spenta';
    this.codiceUscita = codice | 0;
  }

  // ---------- Carico e stato ----------

  carica(p: Programma): void {
    const off = p.base - RAM_BASE;
    if (off < 0 || off + p.byte.length + p.bss > this.ramDim) {
      throw new Error(`programma troppo grande per la RAM: ${p.byte.length + p.bss} byte da ${p.base.toString(16)}`);
    }
    // Azzerare tutta la RAM azzera anche il bss e rende il caricamento ripetibile.
    this.ram.fill(0);
    this.ram.set(p.byte, off);
    this.regs.fill(0);
    this.regs[2] = (RAM_BASE + this.ramDim) | 0;
    this.pc = p.ingresso >>> 0;
    this.modo = 3;
    this.csr = { mstatus: 0, mie: 0, mtvec: 0, mscratch: 0, mepc: 0, mcause: 0, mtval: 0, satp: 0 };
    this.mtime = 0;
    this.mtimecmp = Infinity;
    this.istruzioni = 0;
    this.esito = 'pronta';
    this.codiceUscita = 0;
    this.guasto = null;
    this.tlbVpn.fill(-1);
    this.svuotaCache();
  }

  salva(): IstantaneaMacchina {
    return {
      regs: this.regs.slice(), pc: this.pc, modo: this.modo, ram: this.ram.slice(), csr: { ...this.csr },
      mtime: this.mtime, mtimecmp: this.mtimecmp, istruzioni: this.istruzioni, esito: this.esito,
      codiceUscita: this.codiceUscita, guasto: this.guasto ? { ...this.guasto } : null,
      disco: this.disco.slice(), uscita: this.uscita, coda: this.coda.slice(this.testaCoda),
      discoSettore: this.discoSettore, discoIndirizzo: this.discoIndirizzo,
      tlbVpn: this.tlbVpn.slice(), tlbFisico: this.tlbFisico.slice(), tlbFlag: this.tlbFlag.slice(),
    };
  }

  ripristina(s: IstantaneaMacchina): void {
    this.regs.set(s.regs);
    this.pc = s.pc;
    this.modo = s.modo;
    this.ram.set(s.ram);
    this.csr = { ...s.csr };
    this.mtime = s.mtime;
    this.mtimecmp = s.mtimecmp;
    this.istruzioni = s.istruzioni;
    this.esito = s.esito;
    this.codiceUscita = s.codiceUscita;
    this.guasto = s.guasto ? { ...s.guasto } : null;
    this.disco.set(s.disco);
    this.uscita = s.uscita;
    this.coda = s.coda.slice();
    this.testaCoda = 0;
    this.discoSettore = s.discoSettore;
    this.discoIndirizzo = s.discoIndirizzo;
    this.tlbVpn.set(s.tlbVpn);
    this.tlbFisico.set(s.tlbFisico);
    this.tlbFlag.set(s.tlbFlag);
    this.svuotaCache();
  }

  // ---------- Esecuzione ----------

  /** Una istruzione o una trap, con l'evento completo. */
  passo(): Evento {
    if (this.esito === 'fermata' || this.esito === 'attesa') this.esito = 'pronta';
    const ev: Evento = {
      n: this.istruzioni + 1, pc: this.pc, pcFisico: this.pc, modo: this.modo, istr: decodifica(0),
      pcDopo: this.pc, reg: null, mem: null, trap: null,
    };
    if (this.esito !== 'pronta') {
      // Macchina ferma: non si esegue nulla, si mostra l'istruzione che aspetta.
      ev.istr = this.istrAttuale();
      return ev;
    }
    this.colpo(ev);
    return ev;
  }

  /**
   * Percorso veloce: esegue fino a `max` passi, senza eventi. Si ferma se l'esito non è più 'pronta'
   * o se il pc arriva a un breakpoint (ma non alla prima istruzione, così si può ripartire da lì).
   * Restituisce il numero di passi: ogni istruzione completata o trap conta uno.
   */
  esegui(max: number, fermate?: Set<number>): number {
    if (this.esito === 'fermata' || this.esito === 'attesa') this.esito = 'pronta';
    let n = 0;
    while (n < max && this.esito === 'pronta') {
      if (n > 0 && fermate !== undefined && fermate.has(this.pc)) {
        this.esito = 'fermata';
        break;
      }
      this.colpo(null);
      n++;
    }
    return n;
  }

  /** Accesso alla RAM senza effetti: null fuori RAM, MMIO esclusa. */
  leggiFisico(ind: number, dim: 1 | 2 | 4): number | null {
    const o = ind - RAM_BASE;
    if (o < 0 || o + dim > this.ramDim) return null;
    return this.leggiRam(o, dim) >>> 0;
  }

  /** Traduzione senza effetti: non tocca A/D, non riempie la TLB, non tocca l'MMIO. */
  traduci(virt: number, accesso: 'R' | 'W' | 'X'): { fisico: number } | { causa: number } {
    const acc = accesso === 'R' ? 0 : accesso === 'W' ? 1 : 2;
    try {
      const f = this.fisicoPuro(virt, acc);
      if ((f >= RAM_BASE && f < RAM_BASE + this.ramDim) || MMIO_NOTI.has(f)) return { fisico: f };
      return { causa: acc === 0 ? CAUSA.loadVietato : acc === 1 ? CAUSA.storeVietato : CAUSA.fetchVietato };
    } catch (e) {
      if (e instanceof Trappola) return { causa: e.causa };
      throw e;
    }
  }

  // ---------- Il nucleo ----------

  private colpo(ev: Evento | null): void {
    let istrImpostata = false;
    try {
      // L'interruzione si prende PRIMA dell'istruzione: nessuna istruzione viene eseguita in questo passo.
      if (this.mtime >= this.mtimecmp && (this.csr.mie & MIE_MTIE) !== 0 &&
          (this.modo === 0 || (this.csr.mstatus & MSTATUS_MIE) !== 0)) {
        if (ev !== null) {
          ev.istr = this.istrAttuale();
          ev.pcFisico = this.fisicoSicuro(this.pc);
        }
        this.entraTrap(CAUSA.timer, 0, ev);
        return;
      }
      if ((this.pc & 3) !== 0) throw new Trappola(CAUSA.fetchDisallineato, this.pc);
      const f = this.fisico(this.pc, 2);
      const o = f - RAM_BASE;
      if (o < 0 || o >= this.ramDim) throw new Trappola(CAUSA.fetchVietato, this.pc);
      const voce = this.pool[this.voceAt(o >>> 2)];
      const i = voce.i;
      if (ev !== null) {
        ev.pcFisico = f;
        ev.istr = i;
      }
      istrImpostata = true;

      const r = this.regs;
      const rd = i.rd, rs1 = i.rs1, rs2 = i.rs2, imm = i.imm;
      const a = r[rs1], b = r[rs2];
      const pc = this.pc;
      let prossimo = (pc + 4) >>> 0;
      let attesa = false;

      switch (voce.op) {
        case OP.lui: this.scriviReg(rd, imm, ev); break;
        case OP.auipc: this.scriviReg(rd, (pc + imm) | 0, ev); break;
        case OP.jal: {
          const t = (pc + imm) >>> 0;
          // Controllo della destinazione PRIMA di scrivere rd: la trap non deve lasciare effetti.
          if ((t & 3) !== 0) throw new Trappola(CAUSA.fetchDisallineato, t);
          this.scriviReg(rd, (pc + 4) | 0, ev);
          prossimo = t;
          break;
        }
        case OP.jalr: {
          const t = ((a + imm) & ~1) >>> 0;
          if ((t & 3) !== 0) throw new Trappola(CAUSA.fetchDisallineato, t);
          this.scriviReg(rd, (pc + 4) | 0, ev);
          prossimo = t;
          break;
        }
        case OP.beq: if (a === b) prossimo = this.bersaglio(pc, imm); break;
        case OP.bne: if (a !== b) prossimo = this.bersaglio(pc, imm); break;
        case OP.blt: if (a < b) prossimo = this.bersaglio(pc, imm); break;
        case OP.bge: if (a >= b) prossimo = this.bersaglio(pc, imm); break;
        case OP.bltu: if ((a >>> 0) < (b >>> 0)) prossimo = this.bersaglio(pc, imm); break;
        case OP.bgeu: if ((a >>> 0) >= (b >>> 0)) prossimo = this.bersaglio(pc, imm); break;
        case OP.lb: this.scriviReg(rd, (this.caricaDati((a + imm) >>> 0, 1, ev) << 24) >> 24, ev); break;
        case OP.lh: this.scriviReg(rd, (this.caricaDati((a + imm) >>> 0, 2, ev) << 16) >> 16, ev); break;
        case OP.lw: this.scriviReg(rd, this.caricaDati((a + imm) >>> 0, 4, ev), ev); break;
        case OP.lbu: this.scriviReg(rd, this.caricaDati((a + imm) >>> 0, 1, ev), ev); break;
        case OP.lhu: this.scriviReg(rd, this.caricaDati((a + imm) >>> 0, 2, ev), ev); break;
        case OP.sb: this.memorizza((a + imm) >>> 0, 1, b, ev); break;
        case OP.sh: this.memorizza((a + imm) >>> 0, 2, b, ev); break;
        case OP.sw: this.memorizza((a + imm) >>> 0, 4, b, ev); break;
        case OP.addi: this.scriviReg(rd, (a + imm) | 0, ev); break;
        case OP.slti: this.scriviReg(rd, a < imm ? 1 : 0, ev); break;
        case OP.sltiu: this.scriviReg(rd, (a >>> 0) < (imm >>> 0) ? 1 : 0, ev); break;
        case OP.xori: this.scriviReg(rd, a ^ imm, ev); break;
        case OP.ori: this.scriviReg(rd, a | imm, ev); break;
        case OP.andi: this.scriviReg(rd, a & imm, ev); break;
        case OP.slli: this.scriviReg(rd, a << (imm & 31), ev); break;
        case OP.srli: this.scriviReg(rd, (a >>> (imm & 31)) | 0, ev); break;
        case OP.srai: this.scriviReg(rd, a >> (imm & 31), ev); break;
        case OP.add: this.scriviReg(rd, (a + b) | 0, ev); break;
        case OP.sub: this.scriviReg(rd, (a - b) | 0, ev); break;
        case OP.sll: this.scriviReg(rd, a << (b & 31), ev); break;
        case OP.slt: this.scriviReg(rd, a < b ? 1 : 0, ev); break;
        case OP.sltu: this.scriviReg(rd, (a >>> 0) < (b >>> 0) ? 1 : 0, ev); break;
        case OP.xor: this.scriviReg(rd, a ^ b, ev); break;
        case OP.srl: this.scriviReg(rd, (a >>> (b & 31)) | 0, ev); break;
        case OP.sra: this.scriviReg(rd, a >> (b & 31), ev); break;
        case OP.or: this.scriviReg(rd, a | b, ev); break;
        case OP.and: this.scriviReg(rd, a & b, ev); break;
        case OP.mul: this.scriviReg(rd, Math.imul(a, b), ev); break;
        case OP.mulh:
          this.scriviReg(rd, altaProdotto(a >> 16, a & 0xffff, b >> 16, b & 0xffff) | 0, ev);
          break;
        case OP.mulhsu:
          this.scriviReg(rd, altaProdotto(a >> 16, a & 0xffff, b >>> 16, b & 0xffff) | 0, ev);
          break;
        case OP.mulhu:
          this.scriviReg(rd, altaProdotto(a >>> 16, a & 0xffff, b >>> 16, b & 0xffff) | 0, ev);
          break;
        case OP.div:
          // Specifica: x/0 = -1 e MIN/-1 = MIN (il troncamento di 2^31 con |0 darebbe già MIN).
          this.scriviReg(rd, b === 0 ? -1 : (a === -2147483648 && b === -1) ? a : Math.trunc(a / b) | 0, ev);
          break;
        case OP.divu:
          this.scriviReg(rd, b === 0 ? -1 : Math.floor((a >>> 0) / (b >>> 0)) | 0, ev);
          break;
        case OP.rem:
          this.scriviReg(rd, b === 0 ? a : (a % b) | 0, ev);
          break;
        case OP.remu:
          this.scriviReg(rd, b === 0 ? a : ((a >>> 0) % (b >>> 0)) | 0, ev);
          break;
        case OP.fence: break;
        case OP.ecall:
          if (this.modo === 3 && this.ambiente !== null) {
            // Servita dall'ospite: l'istruzione è completata, ma la sua trap è registrata nell'evento.
            if (ev !== null) ev.trap = { causa: CAUSA.ecallM, valore: 0 };
            this.ambiente(this);
          } else {
            throw new Trappola(this.modo === 0 ? CAUSA.ecallU : CAUSA.ecallM, 0);
          }
          break;
        case OP.ebreak: throw new Trappola(CAUSA.breakpoint, 0);
        case OP.mret: {
          if (this.modo === 0) throw new Trappola(CAUSA.istruzioneIllegale, i.parola);
          const s = this.csr.mstatus;
          const modoNuovo: Modo = (s & MSTATUS_MPP) === MSTATUS_MPP ? 3 : 0;
          let n = s & ~(MSTATUS_MIE | MSTATUS_MPIE | MSTATUS_MPP);
          if ((s & MSTATUS_MPIE) !== 0) n |= MSTATUS_MIE;
          n |= MSTATUS_MPIE;
          this.csr.mstatus = n;
          this.modo = modoNuovo;
          prossimo = this.csr.mepc >>> 0;
          break;
        }
        case OP.wfi:
          if (this.modo === 0) throw new Trappola(CAUSA.istruzioneIllegale, i.parola);
          attesa = true;
          break;
        case OP['sfence.vma']:
          this.tlbVpn.fill(-1);
          break;
        case OP.csrrw: case OP.csrrs: case OP.csrrc:
        case OP.csrrwi: case OP.csrrsi: case OP.csrrci: {
          const immediato = voce.op >= OP.csrrwi;
          const sorgente = immediato ? rs1 : a;
          const sovrascrive = voce.op === OP.csrrw || voce.op === OP.csrrwi;
          const orBit = voce.op === OP.csrrs || voce.op === OP.csrrsi;
          // csrrs/csrrc con sorgente zero non scrivono: così si può leggere anche un CSR in sola lettura.
          const scrive = sovrascrive || sorgente !== 0;
          const vecchio = this.leggiCsr(imm, i.parola);
          if (scrive) {
            if (SOLA_LETTURA.has(imm)) throw new Trappola(CAUSA.istruzioneIllegale, i.parola);
            const nuovo = sovrascrive ? sorgente : orBit ? vecchio | sorgente : vecchio & ~sorgente;
            this.scriviCsr(imm, nuovo);
          }
          this.scriviReg(rd, vecchio, ev);
          break;
        }
        default:
          throw new Trappola(CAUSA.istruzioneIllegale, i.parola);
      }

      // Completamento: l'istruzione è andata a buon fine, e solo ora avanzano pc e contatori.
      this.pc = prossimo;
      this.istruzioni++;
      this.mtime++;
      if (attesa) {
        if (Number.isFinite(this.mtimecmp) && this.mtime < this.mtimecmp) this.mtime = this.mtimecmp;
        this.esito = 'attesa';
      }
      if (ev !== null) ev.pcDopo = this.pc;
    } catch (e) {
      if (!(e instanceof Trappola)) throw e;
      if (ev !== null && !istrImpostata) ev.istr = this.istrAttuale();
      this.entraTrap(e.causa, e.valore, ev);
    }
  }

  /** Entra nel gestore: la trap non ha gestore (mtvec = 0) ferma la macchina e lascia il pc sull'istruzione. */
  private entraTrap(causa: number, valore: number, ev: Evento | null): void {
    if (ev !== null) ev.trap = { causa, valore };
    const base = this.csr.mtvec & ~3;
    if (base === 0) {
      this.esito = 'guasto';
      this.guasto = { causa, valore, pc: this.pc };
    } else {
      this.csr.mepc = this.pc | 0;
      this.csr.mcause = causa | 0;
      this.csr.mtval = valore | 0;
      let s = this.csr.mstatus & ~(MSTATUS_MIE | MSTATUS_MPIE | MSTATUS_MPP);
      if ((this.csr.mstatus & MSTATUS_MIE) !== 0) s |= MSTATUS_MPIE;
      if (this.modo === 3) s |= MSTATUS_MPP;
      this.csr.mstatus = s;
      this.modo = 3;
      this.pc = base >>> 0;
    }
    if (ev !== null) ev.pcDopo = this.pc;
  }

  private bersaglio(pc: number, imm: number): number {
    const t = (pc + imm) >>> 0;
    if ((t & 3) !== 0) throw new Trappola(CAUSA.fetchDisallineato, t);
    return t;
  }

  private scriviReg(rd: number, v: number, ev: Evento | null): void {
    if (rd === 0) return;
    if (ev !== null) ev.reg = { n: rd, prima: this.regs[rd], dopo: v | 0 };
    this.regs[rd] = v;
  }

  // ---------- Cache di decodifica ----------

  private svuotaCache(): void {
    this.cacheIdx.fill(-1);
    this.pool = [];
  }

  /** Indice in `pool` per la parola alla posizione `idx` (in parole) della RAM; decodifica se manca. */
  private voceAt(idx: number): number {
    const k = this.cacheIdx[idx];
    if (k >= 0) return k;
    // Un programma che scrive codice in continuazione non deve far crescere la cache all'infinito.
    if (this.pool.length >= 1 << 16) this.svuotaCache();
    const i = decodifica(this.parolaRam(idx << 2));
    this.pool.push({ i, op: CODICE[i.m] ?? 0 });
    const nuovo = this.pool.length - 1;
    this.cacheIdx[idx] = nuovo;
    return nuovo;
  }

  // ---------- Memoria ----------

  private parolaRam(o: number): number {
    const m = this.ram;
    return (m[o] | (m[o + 1] << 8) | (m[o + 2] << 16) | (m[o + 3] << 24)) >>> 0;
  }

  private leggiRam(o: number, dim: number): number {
    const m = this.ram;
    if (dim === 1) return m[o];
    if (dim === 2) return m[o] | (m[o + 1] << 8);
    return m[o] | (m[o + 1] << 8) | (m[o + 2] << 16) | (m[o + 3] << 24);
  }

  private caricaDati(v: number, dim: 1 | 2 | 4, ev: Evento | null): number {
    if (dim > 1 && (v & (dim - 1)) !== 0) throw new Trappola(CAUSA.loadDisallineato, v);
    const f = this.fisico(v, 0);
    const o = f - RAM_BASE;
    const x = o >= 0 && o + dim <= this.ramDim ? this.leggiRam(o, dim) : this.mmioLeggi(f, dim, v);
    if (ev !== null) ev.mem = { ind: v, fisico: f, dim, scrive: false, prima: x, dopo: x };
    return x;
  }

  private memorizza(v: number, dim: 1 | 2 | 4, val: number, ev: Evento | null): void {
    if (dim > 1 && (v & (dim - 1)) !== 0) throw new Trappola(CAUSA.storeDisallineato, v);
    const f = this.fisico(v, 1);
    const o = f - RAM_BASE;
    let prima = 0;
    if (o >= 0 && o + dim <= this.ramDim) {
      if (ev !== null) prima = this.leggiRam(o, dim);
      const m = this.ram;
      m[o] = val & 0xff;
      if (dim > 1) m[o + 1] = (val >>> 8) & 0xff;
      if (dim === 4) {
        m[o + 2] = (val >>> 16) & 0xff;
        m[o + 3] = (val >>> 24) & 0xff;
      }
      // Una parola scritta non è più codice decodificato: la voce va rifatta alla prossima esecuzione.
      this.cacheIdx[o >>> 2] = -1;
    } else {
      this.mmioScrivi(f, dim, val, v);
    }
    if (ev !== null) {
      const dopo = dim === 4 ? val | 0 : val & ((1 << (8 * dim)) - 1);
      ev.mem = { ind: v, fisico: f, dim, scrive: true, prima, dopo };
    }
  }

  private mmioLeggi(f: number, dim: number, v: number): number {
    if (f === MMIO_CONSOLE) {
      if (dim === 4) return this.leggiCar();
      if (dim === 1) return this.leggiCar() & 0xff;
    } else if (dim === 4) {
      if (f === MMIO_MTIMECMP) return parteBassa(this.mtimecmp) | 0;
      if (f === MMIO_MTIMECMP + 4) return parteAlta(this.mtimecmp) | 0;
      if (f === MMIO_MTIME) return (this.mtime % DUE32) | 0;
      if (f === MMIO_MTIME + 4) return Math.floor(this.mtime / DUE32) | 0;
      if (f === MMIO_DISCO_SETTORE) return this.discoSettore | 0;
      if (f === MMIO_DISCO_INDIRIZZO) return this.discoIndirizzo | 0;
      if (f === MMIO_DISCO_COMANDO) return 0;
    }
    // Lo spegnimento si scrive soltanto: leggerlo non ha senso e viene rifiutato.
    throw new Trappola(CAUSA.loadVietato, v);
  }

  private mmioScrivi(f: number, dim: number, val: number, v: number): void {
    if (f === MMIO_SPEGNI && dim === 4) {
      this.spegni(val);
      return;
    }
    if (f === MMIO_CONSOLE && (dim === 1 || dim === 4)) {
      this.scriviUscita(String.fromCharCode(val & 0xff));
      return;
    }
    if (dim === 4) {
      // Il timer si scrive a metà: la parte che non si tocca resta quella vecchia.
      if (f === MMIO_MTIMECMP) {
        this.mtimecmp = parteAlta(this.mtimecmp) * DUE32 + (val >>> 0);
        return;
      }
      if (f === MMIO_MTIMECMP + 4) {
        this.mtimecmp = (val >>> 0) * DUE32 + parteBassa(this.mtimecmp);
        return;
      }
      if (f === MMIO_DISCO_SETTORE) {
        this.discoSettore = val;
        return;
      }
      if (f === MMIO_DISCO_INDIRIZZO) {
        this.discoIndirizzo = val >>> 0;
        return;
      }
      if (f === MMIO_DISCO_COMANDO) {
        this.comandoDisco(val, v);
        return;
      }
    }
    // Il tempo (mtime) è in sola lettura e non esistono altri registri scrivibili.
    throw new Trappola(CAUSA.storeVietato, v);
  }

  /** 1 legge un settore nella RAM, 2 scrive un settore dalla RAM. Trasferimento immediato. */
  private comandoDisco(cmd: number, v: number): void {
    const settore = this.discoSettore;
    const dst = this.discoIndirizzo - RAM_BASE;
    const validoSettore = settore >= 0 && settore < DISCO_SETTORI;
    const validoRam = dst >= 0 && dst + SETTORE <= this.ramDim;
    if (!validoSettore || !validoRam || (cmd !== 1 && cmd !== 2)) throw new Trappola(CAUSA.storeVietato, v);
    const src = settore * SETTORE;
    if (cmd === 1) {
      this.ram.set(this.disco.subarray(src, src + SETTORE), dst);
      for (let w = dst >>> 2; w < (dst + SETTORE) >>> 2; w++) this.cacheIdx[w] = -1;
    } else {
      this.disco.set(this.ram.subarray(dst, dst + SETTORE), src);
    }
  }

  /** Indirizzo fisico di un accesso: con paginazione attiva solo in modo U, altrimenti identico. */
  private fisico(v: number, acc: number): number {
    if (this.modo === 0 && (this.csr.satp & 0x8000_0000) !== 0) return this.traduci_(v, acc, true);
    return v;
  }

  /** Come `fisico` ma senza effetti: per l'interfaccia e per gli eventi di interruzione. */
  private fisicoPuro(v: number, acc: number): number {
    if (this.modo === 0 && (this.csr.satp & 0x8000_0000) !== 0) return this.cammina(v, acc, false);
    return v;
  }

  private fisicoSicuro(v: number): number {
    try {
      return this.fisicoPuro(v, 2);
    } catch (e) {
      if (e instanceof Trappola) return v;
      throw e;
    }
  }

  private istrAttuale(): Istruzione {
    try {
      const f = this.fisicoPuro(this.pc, 2);
      const o = f - RAM_BASE;
      if ((this.pc & 3) === 0 && o >= 0 && o + 4 <= this.ramDim) return decodifica(this.parolaRam(o));
    } catch (e) {
      if (!(e instanceof Trappola)) throw e;
    }
    return decodifica(0);
  }

  /** Traduzione con TLB; `acc`: 0 lettura, 1 scrittura, 2 esecuzione. */
  private traduci_(v: number, acc: number, aggiorna: boolean): number {
    const vpn = v >>> 12;
    const slot = vpn & 15;
    const serve = acc === 0 ? PTE.R : acc === 1 ? PTE.W : PTE.X;
    if (this.tlbVpn[slot] === vpn) {
      const fl = this.tlbFlag[slot];
      // Con una scrittura serve D già impostato: altrimenti va rifatta la camminata che lo scrive.
      if ((fl & serve) !== 0 && (fl & PTE.U) !== 0 && (acc !== 1 || (fl & PTE.D) !== 0)) {
        return this.tlbFisico[slot] + (v & 0xfff);
      }
    }
    return this.cammina(v, acc, aggiorna);
  }

  /** Camminata Sv32 a due livelli. `aggiorna` decide se impostare A/D e riempire la TLB. */
  private cammina(v: number, acc: number, aggiorna: boolean): number {
    const causa = acc === 0 ? CAUSA.loadPagina : acc === 1 ? CAUSA.storePagina : CAUSA.fetchPagina;
    const fallisci = (): never => {
      throw new Trappola(causa, v);
    };
    const serve = acc === 0 ? PTE.R : acc === 1 ? PTE.W : PTE.X;
    const radice = (this.csr.satp & 0x3f_ffff) * PAGINA;
    const pa1 = radice + ((v >>> 22) & 0x3ff) * 4;
    const pte1 = this.leggiPte(pa1, causa, v);
    // Il primo livello deve essere un puntatore: una foglia qui sarebbe una superpagina, che non esiste.
    if ((pte1 & PTE.V) === 0 || (pte1 & (PTE.R | PTE.W | PTE.X)) !== 0) fallisci();
    const pa0 = (pte1 >>> 10) * PAGINA + ((v >>> 12) & 0x3ff) * 4;
    const pte0 = this.leggiPte(pa0, causa, v);
    if ((pte0 & PTE.V) === 0 || (pte0 & (PTE.R | PTE.W | PTE.X)) === 0) fallisci();
    if ((pte0 & PTE.W) !== 0 && (pte0 & PTE.R) === 0) fallisci(); // combinazione riservata
    if ((pte0 & serve) === 0 || (pte0 & PTE.U) === 0) fallisci();
    let flags = pte0;
    if (aggiorna) {
      flags = (pte0 | PTE.A | (acc === 1 ? PTE.D : 0)) >>> 0;
      if (flags !== pte0) this.scriviPte(pa0, flags);
      const slot = (v >>> 12) & 15;
      this.tlbVpn[slot] = v >>> 12;
      this.tlbFisico[slot] = (pte0 >>> 10) * PAGINA;
      this.tlbFlag[slot] = flags & 0xff;
    }
    return (pte0 >>> 10) * PAGINA + (v & 0xfff);
  }

  private leggiPte(pa: number, causa: number, v: number): number {
    const o = pa - RAM_BASE;
    // Una tabella fuori RAM è una voce non valida: la trap è di pagina, non di accesso.
    if (o < 0 || o + 4 > this.ramDim) throw new Trappola(causa, v);
    return this.parolaRam(o);
  }

  private scriviPte(pa: number, w: number): void {
    const o = pa - RAM_BASE;
    const m = this.ram;
    m[o] = w & 0xff;
    m[o + 1] = (w >>> 8) & 0xff;
    m[o + 2] = (w >>> 16) & 0xff;
    m[o + 3] = (w >>> 24) & 0xff;
    this.cacheIdx[o >>> 2] = -1;
  }

  // ---------- CSR ----------

  private leggiCsr(n: number, parola: number): number {
    if (this.modo === 0 && !CONTATORI.has(n)) throw new Trappola(CAUSA.istruzioneIllegale, parola);
    switch (n) {
      case CSR.mstatus: return this.csr.mstatus;
      case CSR.misa: return MISA;
      case CSR.mie: return this.csr.mie;
      case CSR.mtvec: return this.csr.mtvec;
      case CSR.mscratch: return this.csr.mscratch;
      case CSR.mepc: return this.csr.mepc;
      case CSR.mcause: return this.csr.mcause;
      case CSR.mtval: return this.csr.mtval;
      case CSR.mip: return this.mtime >= this.mtimecmp ? MIP_MTIP : 0;
      case CSR.satp: return this.csr.satp;
      case CSR.cycle: case CSR.instret: return this.istruzioni | 0;
      case CSR.time: return this.mtime | 0;
      case CSR.mhartid: return 0;
      default: throw new Trappola(CAUSA.istruzioneIllegale, parola);
    }
  }

  private scriviCsr(n: number, v: number): void {
    switch (n) {
      case CSR.mstatus: {
        // MPP accetta solo modo U (0) e modo M (3): un valore intermedio diventa U.
        const mpp = ((v >>> 11) & 3) === 3 ? MSTATUS_MPP : 0;
        this.csr.mstatus = (v & (MSTATUS_MIE | MSTATUS_MPIE)) | mpp;
        break;
      }
      case CSR.mie: this.csr.mie = v & MIE_MTIE; break;
      case CSR.mtvec: this.csr.mtvec = v & ~3; break;
      case CSR.mscratch: this.csr.mscratch = v; break;
      case CSR.mepc: this.csr.mepc = v & ~3; break;
      case CSR.mcause: this.csr.mcause = v; break;
      case CSR.mtval: this.csr.mtval = v; break;
      case CSR.satp:
        this.csr.satp = v;
        // Cambiare la radice delle tabelle invalida ogni traduzione in TLB.
        this.tlbVpn.fill(-1);
        break;
      default: break; // misa: la scrittura è ignorata, non è illegale
    }
  }
}
