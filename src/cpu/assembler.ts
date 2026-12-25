// Assembler RV32IM con sintassi GNU ridotta. Tre fasi:
//  1. analisi: righe -> voci (etichette, direttive, istruzioni), con commenti tolti e sezioni assegnate;
//  2. disposizione: calcola gli indirizzi; i salti condizionati fuori ±4 KiB si allungano e si ripete
//     finché nessuno cambia (le dimensioni crescono solo, quindi il ciclo termina);
//  3. emissione: valuta gli operandi con i simboli definitivi e scrive i byte.
import { CSR, NOMI_REG, RAM_BASE } from '../contratti/macchina.ts';
import type { Programma } from '../contratti/macchina.ts';

export class ErroreAsm extends Error {
  riga: number;
  constructor(riga: number, messaggio: string) {
    super(`riga ${riga}: ${messaggio}`);
    this.name = 'ErroreAsm';
    this.riga = riga;
  }
}

type Sez = 'text' | 'rodata' | 'data' | 'bss';
const SEZIONI: Sez[] = ['text', 'rodata', 'data', 'bss'];

interface Voce {
  tipo: 'etichetta' | 'equ' | 'istr' | 'dir';
  riga: number;
  sez: Sez;
  nome: string;           // etichetta, nome dell'equ, mnemonico o direttiva (minuscolo)
  ops: string[];          // operandi separati da virgole (istruzioni e liste di direttive)
  testo: string;          // argomento grezzo: espressione di .equ, .zero, .align
  bytes: Uint8Array | null; // contenuto già decodificato di .ascii/.asciz
  addr: number;
  size: number;
  lungo: boolean;         // salto condizionale allungato in due istruzioni
}

// ---------- Tabelle delle istruzioni ----------
const RTIPO: Record<string, [number, number]> = {
  add: [0x00, 0], sub: [0x20, 0], sll: [0x00, 1], slt: [0x00, 2], sltu: [0x00, 3], xor: [0x00, 4],
  srl: [0x00, 5], sra: [0x20, 5], or: [0x00, 6], and: [0x00, 7],
  mul: [0x01, 0], mulh: [0x01, 1], mulhsu: [0x01, 2], mulhu: [0x01, 3],
  div: [0x01, 4], divu: [0x01, 5], rem: [0x01, 6], remu: [0x01, 7],
};
const ITIPO: Record<string, number> = { addi: 0, slti: 2, sltiu: 3, xori: 4, ori: 6, andi: 7 };
const TURNI: Record<string, [number, number]> = { slli: [0x00, 1], srli: [0x00, 5], srai: [0x20, 5] };
const CARICA: Record<string, number> = { lb: 0, lh: 1, lw: 2, lbu: 4, lhu: 5 };
const SALVA: Record<string, number> = { sb: 0, sh: 1, sw: 2 };
const BRANCH_BASE: Record<string, number> = { beq: 0, bne: 1, blt: 4, bge: 5, bltu: 6, bgeu: 7 };
// La condizione opposta serve al salto allungato: «se NON la condizione, salta oltre il jal».
const OPPOSTA: Record<string, string> = { beq: 'bne', bne: 'beq', blt: 'bge', bge: 'blt', bltu: 'bgeu', bgeu: 'bltu' };
const PSEUDO_BRANCH = ['beqz', 'bnez', 'blez', 'bgez', 'bltz', 'bgtz', 'bgt', 'ble', 'bgtu', 'bleu'];
const CSR_F3: Record<string, number> = { csrrw: 1, csrrs: 2, csrrc: 3, csrrwi: 5, csrrsi: 6, csrrci: 7 };
const ALTRE = ['lui', 'auipc', 'jal', 'jalr', 'j', 'jr', 'ret', 'call', 'la', 'li', 'mv', 'not', 'neg', 'seqz',
  'snez', 'sltz', 'sgtz', 'nop', 'csrr', 'csrw', 'csrs', 'csrc', 'csrwi', 'csrsi', 'csrci',
  'ecall', 'ebreak', 'mret', 'wfi', 'fence', 'sfence.vma'];
const ISTRUZIONI = new Set<string>([...Object.keys(RTIPO), ...Object.keys(ITIPO), ...Object.keys(TURNI),
  ...Object.keys(CARICA), ...Object.keys(SALVA), ...Object.keys(BRANCH_BASE), ...PSEUDO_BRANCH,
  ...Object.keys(CSR_F3), ...ALTRE]);
const BRANCH = new Set<string>([...Object.keys(BRANCH_BASE), ...PSEUDO_BRANCH]);

const REG = new Map<string, number>();
NOMI_REG.forEach((nome, i) => REG.set(nome, i));
for (let i = 0; i < 32; i++) REG.set(`x${i}`, i);
REG.set('fp', 8);

// ---------- Codifiche ----------
const encR = (f7: number, rs2: number, rs1: number, f3: number, rd: number, op: number): number =>
  ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;
const encI = (imm: number, rs1: number, f3: number, rd: number, op: number): number =>
  (((imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;
const encS = (imm: number, rs2: number, rs1: number, f3: number, op: number): number =>
  ((((imm >> 5) & 0x7f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((imm & 0x1f) << 7) | op) >>> 0;
const encB = (imm: number, rs2: number, rs1: number, f3: number): number =>
  ((((imm >> 12) & 1) << 31) | (((imm >> 5) & 0x3f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) |
    (((imm >> 1) & 0xf) << 8) | (((imm >> 11) & 1) << 7) | 0x63) >>> 0;
const encU = (imm20: number, rd: number, op: number): number => (((imm20 & 0xfffff) << 12) | (rd << 7) | op) >>> 0;
const encJ = (imm: number, rd: number): number =>
  ((((imm >> 20) & 1) << 31) | (((imm >> 1) & 0x3ff) << 21) | (((imm >> 11) & 1) << 20) |
    (((imm >> 12) & 0xff) << 12) | (rd << 7) | 0x6f) >>> 0;
const encCsr = (f3: number, rd: number, rs1: number, csr: number): number =>
  (((csr & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | 0x73) >>> 0;

// ---------- Utilità ----------
const allineaSu = (x: number, a: number): number => Math.ceil(x / a) * a;

function registro(t: string, riga: number): number {
  const r = REG.get(t.trim().toLowerCase());
  if (r === undefined) throw new ErroreAsm(riga, `registro sconosciuto: ${t.trim()}`);
  return r;
}

function inCampo(v: number, bit: number, riga: number, cosa: string): number {
  const min = -(2 ** (bit - 1)), max = 2 ** (bit - 1) - 1;
  if (!Number.isInteger(v) || v < min || v > max) {
    throw new ErroreAsm(riga, `${cosa} fuori intervallo (${min}..${max}): ${v}`);
  }
  return v;
}

function servonoOperandi(ops: string[], attesi: number, nome: string, riga: number): void {
  if (ops.length !== attesi) {
    throw new ErroreAsm(riga, `operandi sbagliati per ${nome}: attesi ${attesi}, trovati ${ops.length}`);
  }
}

/** Divide gli operandi alle virgole di primo livello: non tocca quelle dentro parentesi o virgolette. */
function dividiOperandi(testo: string): string[] {
  const out: string[] = [];
  let profondita = 0, inizio = 0, quote = '';
  for (let i = 0; i < testo.length; i++) {
    const c = testo[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') profondita++;
    else if (c === ')') profondita--;
    else if (c === ',' && profondita === 0) {
      out.push(testo.slice(inizio, i).trim());
      inizio = i + 1;
    }
  }
  out.push(testo.slice(inizio).trim());
  return out;
}

// Toglie i commenti (#, due barre, barra-asterisco) senza toccare stringhe e caratteri; conserva gli a capo.
function togliCommenti(testo: string): string {
  let out = '';
  let i = 0;
  const n = testo.length;
  while (i < n) {
    const c = testo[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && testo[j] !== c && testo[j] !== '\n') {
        if (testo[j] === '\\') j++;
        j++;
      }
      out += testo.slice(i, j + 1);
      i = j + 1;
    } else if (c === '#' || (c === '/' && testo[i + 1] === '/')) {
      while (i < n && testo[i] !== '\n') i++;
    } else if (c === '/' && testo[i + 1] === '*') {
      const fine = testo.indexOf('*/', i + 2);
      const stop = fine < 0 ? n : fine + 2;
      for (let k = i; k < stop; k++) if (testo[k] === '\n') out += '\n';
      out += ' ';
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const ESCAPE: Record<string, number> = { n: 10, t: 9, r: 13, '0': 0, '\\': 92, '"': 34, "'": 39 };

/** Legge una sequenza di escape; `i` punta al carattere dopo la barra. */
function leggiEscape(s: string, i: number, riga: number): { valore: number; fine: number } {
  const c = s[i];
  if (c === 'x') {
    const m = /^[0-9a-fA-F]{2}/.exec(s.slice(i + 1));
    if (!m) throw new ErroreAsm(riga, 'sequenza \\x senza due cifre esadecimali');
    return { valore: parseInt(m[0], 16), fine: i + 3 };
  }
  if (c !== undefined && Object.hasOwn(ESCAPE, c)) return { valore: ESCAPE[c], fine: i + 1 };
  throw new ErroreAsm(riga, `sequenza di escape sconosciuta: \\${c ?? ''}`);
}

/** Lista di stringhe tra virgolette, separate da virgole, in byte Latin-1. */
function leggiStringhe(testo: string, riga: number): Uint8Array {
  const out: number[] = [];
  const s = testo;
  let i = 0;
  for (;;) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (s[i] !== '"') throw new ErroreAsm(riga, 'stringa attesa tra virgolette');
    i++;
    while (i < s.length && s[i] !== '"') {
      if (s[i] === '\\') {
        const e = leggiEscape(s, i + 1, riga);
        out.push(e.valore);
        i = e.fine;
      } else {
        const codice = s.charCodeAt(i);
        if (codice > 255) throw new ErroreAsm(riga, 'carattere non Latin-1 in una stringa');
        out.push(codice);
        i++;
      }
    }
    if (s[i] !== '"') throw new ErroreAsm(riga, 'stringa non chiusa');
    i++;
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;
    if (s[i] !== ',') throw new ErroreAsm(riga, 'virgola attesa tra due stringhe');
    i++;
  }
  return Uint8Array.from(out);
}

/**
 * Valuta un'espressione: numeri (dec, 0x, 0b), caratteri, simboli, «.» (indirizzo corrente),
 * %hi/%lo, operatori C (+ - * / % << >> & ^ | ~) con le loro precedenze.
 */
function valuta(testo: string, sim: Map<string, number>, punto: number, riga: number): number {
  const s = testo;
  let i = 0;
  function fallisci(messaggio: string): never {
    throw new ErroreAsm(riga, messaggio);
  }
  function spazi(): void {
    while (i < s.length && /\s/.test(s[i])) i++;
  }
  function primario(): number {
    spazi();
    const c = s[i];
    if (c === undefined) fallisci('espressione incompleta');
    if (c === '(') {
      i++;
      const v = espressione();
      spazi();
      if (s[i] !== ')') fallisci('parentesi non chiusa');
      i++;
      return v;
    }
    if (c === '%') {
      const m = /^%(hi|lo)\s*\(/.exec(s.slice(i));
      if (!m) fallisci(`operatore sconosciuto in: ${s.slice(i)}`);
      i += m[0].length;
      const v = espressione();
      spazi();
      if (s[i] !== ')') fallisci('parentesi non chiusa');
      i++;
      // %hi compensa il segno di %lo: così lui + addi ricostruiscono l'indirizzo esatto.
      return m[1] === 'hi' ? ((v + 0x800) >>> 12) & 0xfffff : ((v & 0xfff) ^ 0x800) - 0x800;
    }
    if (c === "'") {
      let valore: number, j: number;
      if (s[i + 1] === '\\') {
        const e = leggiEscape(s, i + 2, riga);
        valore = e.valore;
        j = e.fine;
      } else {
        valore = s.charCodeAt(i + 1);
        j = i + 2;
      }
      if (s[j] !== "'") fallisci('carattere mal chiuso');
      i = j + 1;
      return valore;
    }
    const num = /^(0x[0-9a-fA-F]+|0b[01]+|\d+)/.exec(s.slice(i));
    if (num) {
      i += num[0].length;
      return Number(num[0]);
    }
    const id = /^[A-Za-z_.$][\w.$]*/.exec(s.slice(i));
    if (id) {
      i += id[0].length;
      if (id[0] === '.') return punto;
      const v = sim.get(id[0]);
      if (v === undefined) fallisci(`simbolo non definito: ${id[0]}`);
      return v;
    }
    fallisci(`carattere inatteso: ${c}`);
  }
  function unario(): number {
    spazi();
    if (s[i] === '-') { i++; return -unario(); }
    if (s[i] === '+') { i++; return unario(); }
    if (s[i] === '~') { i++; return ~unario(); }
    return primario();
  }
  function moltiplicativo(): number {
    let v = unario();
    for (;;) {
      spazi();
      const c = s[i];
      if (c === '*') { i++; v *= unario(); }
      else if (c === '/' || c === '%') {
        i++;
        const d = unario();
        if (d === 0) fallisci('divisione per zero');
        v = c === '/' ? Math.trunc(v / d) : v % d;
      } else return v;
    }
  }
  function additivo(): number {
    let v = moltiplicativo();
    for (;;) {
      spazi();
      if (s[i] === '+') { i++; v += moltiplicativo(); }
      else if (s[i] === '-') { i++; v -= moltiplicativo(); }
      else return v;
    }
  }
  function turno(): number {
    let v = additivo();
    for (;;) {
      spazi();
      if (s.startsWith('<<', i)) { i += 2; v = v * 2 ** additivo(); }
      else if (s.startsWith('>>', i)) { i += 2; v = Math.floor(v / 2 ** additivo()); }
      else return v;
    }
  }
  function et(): number {
    let v = turno();
    for (;;) {
      spazi();
      if (s[i] === '&') { i++; v = v & turno(); } else return v;
    }
  }
  function xor(): number {
    let v = et();
    for (;;) {
      spazi();
      if (s[i] === '^') { i++; v = v ^ et(); } else return v;
    }
  }
  function espressione(): number {
    let v = xor();
    for (;;) {
      spazi();
      if (s[i] === '|') { i++; v = v | xor(); } else return v;
    }
  }
  const v = espressione();
  spazi();
  if (i < s.length) fallisci(`caratteri inattesi: ${s.slice(i)}`);
  return v;
}

/** Operando di memoria «offset(registro)», con offset omissibile e %lo(simbolo) ammesso. */
function operandoMem(t: string, sim: Map<string, number>, punto: number, riga: number): { off: number; rs: number } {
  const s = t.trim();
  if (!s.endsWith(')')) throw new ErroreAsm(riga, `operando di memoria atteso (offset(registro)): ${s}`);
  let profondita = 0, k = s.length - 1;
  for (; k >= 0; k--) {
    if (s[k] === ')') profondita++;
    else if (s[k] === '(') {
      profondita--;
      if (profondita === 0) break;
    }
  }
  if (k < 0) throw new ErroreAsm(riga, `parentesi non bilanciate: ${s}`);
  const offTesto = s.slice(0, k).trim();
  return {
    off: offTesto === '' ? 0 : valuta(offTesto, sim, punto, riga),
    rs: registro(s.slice(k + 1, s.length - 1), riga),
  };
}

function numeroCsr(t: string, sim: Map<string, number>, punto: number, riga: number): number {
  const nome = t.trim();
  if (Object.hasOwn(CSR, nome)) return CSR[nome as keyof typeof CSR];
  const n = valuta(nome, sim, punto, riga);
  if (n < 0 || n > 0xfff) throw new ErroreAsm(riga, `numero di CSR fuori intervallo: ${n}`);
  return n;
}

/** Parti di un li con valore letterale: 1 istruzione se basta addi, altrimenti lui (+ addi se serve). */
function partiLi(v: number, riga: number): { hi: number; lo: number | null } {
  if (v < -(2 ** 31) || v > 2 ** 32 - 1) throw new ErroreAsm(riga, `valore di li fuori dai 32 bit: ${v}`);
  const vi = v | 0;
  // hi = -1 segnala il caso «sta in 12 bit»: basta addi rd, zero, lo.
  if (vi >= -2048 && vi <= 2047) return { hi: -1, lo: vi };
  const lo = ((vi & 0xfff) ^ 0x800) - 0x800;
  return { hi: ((vi - lo) >>> 12) & 0xfffff, lo: lo === 0 ? null : lo };
}

/** Valore letterale di li (numero o carattere), oppure null se è un'espressione con simboli. */
function letteraleLi(t: string): number | null {
  const s = t.trim();
  const m = /^([-+]?)(0x[0-9a-fA-F]+|0b[01]+|\d+)$/.exec(s);
  if (m) {
    const v = Number(m[2]);
    return m[1] === '-' ? -v : v;
  }
  const c = /^'(.)'$/.exec(s);
  return c ? c[1].charCodeAt(0) : null;
}

/** Quante parole occupa un li: fisso a 2 se c'è un simbolo, perché il valore si conosce solo dopo. */
function ampiezzaLi(ops: string[], riga: number): number {
  if (ops.length !== 2) return 8;
  const v = letteraleLi(ops[1]);
  if (v === null) return 8;
  const p = partiLi(v, riga);
  return p.hi !== -1 && p.lo !== null ? 8 : 4;
}

// ---------- Analisi ----------
const ETICHETTA = /^([A-Za-z_.$][\w.$]*)\s*:/;

function analizza(testo: string): Voce[] {
  const righe = togliCommenti(testo).split('\n');
  const voci: Voce[] = [];
  const definiti = new Map<string, number>();
  let sez: Sez = 'text';

  const nuova = (riga: number, tipo: Voce['tipo'], nome: string, ops: string[], t: string, bytes: Uint8Array | null): Voce =>
    ({ tipo, riga, sez, nome, ops, testo: t, bytes, addr: 0, size: 0, lungo: false });
  const definisci = (nome: string, riga: number): void => {
    const prima = definiti.get(nome);
    if (prima !== undefined) throw new ErroreAsm(riga, `simbolo doppio: ${nome} (già definito alla riga ${prima})`);
    definiti.set(nome, riga);
  };

  for (let k = 0; k < righe.length; k++) {
    const riga = k + 1;
    let s = righe[k].trim();
    let m: RegExpExecArray | null;
    while ((m = ETICHETTA.exec(s))) {
      definisci(m[1], riga);
      voci.push(nuova(riga, 'etichetta', m[1], [], '', null));
      s = s.slice(m[0].length).trim();
    }
    if (s === '') continue;
    const mm = /^([A-Za-z_.$][\w.$]*)\s*([\s\S]*)$/.exec(s);
    if (!mm) throw new ErroreAsm(riga, `riga non riconosciuta: ${s}`);
    const nome = mm[1].toLowerCase();
    const resto = mm[2].trim();

    if (nome.startsWith('.')) {
      switch (nome) {
        case '.text': sez = 'text'; break;
        case '.rodata': sez = 'rodata'; break;
        case '.data': sez = 'data'; break;
        case '.bss': sez = 'bss'; break;
        case '.globl':
        case '.global':
          break; // Un solo file: ogni simbolo è già visibile, la direttiva non cambia nulla.
        case '.equ': {
          const virgola = resto.indexOf(',');
          if (virgola < 0) throw new ErroreAsm(riga, '.equ vuole NOME, valore');
          const nomeEqu = resto.slice(0, virgola).trim();
          if (!/^[A-Za-z_.$][\w.$]*$/.test(nomeEqu)) throw new ErroreAsm(riga, `nome non valido per .equ: ${nomeEqu}`);
          definisci(nomeEqu, riga);
          voci.push(nuova(riga, 'equ', nomeEqu, [], resto.slice(virgola + 1).trim(), null));
          break;
        }
        case '.word': case '.half': case '.byte': {
          if (sez === 'bss') throw new ErroreAsm(riga, `${nome} non ammessa in .bss (solo .zero, .space, .align)`);
          if (resto === '') throw new ErroreAsm(riga, `${nome} senza valori`);
          voci.push(nuova(riga, 'dir', nome, dividiOperandi(resto), '', null));
          break;
        }
        case '.ascii': case '.asciz': case '.string': {
          if (sez === 'bss') throw new ErroreAsm(riga, `${nome} non ammessa in .bss`);
          const bytes = leggiStringhe(resto, riga);
          const con0 = nome === '.ascii' ? bytes : Uint8Array.from([...bytes, 0]);
          voci.push(nuova(riga, 'dir', nome, [], '', con0));
          break;
        }
        case '.zero': case '.space': case '.align': case '.balign':
          if (resto === '') throw new ErroreAsm(riga, `${nome} vuole un argomento`);
          voci.push(nuova(riga, 'dir', nome, [], resto, null));
          break;
        default:
          throw new ErroreAsm(riga, `direttiva sconosciuta: ${nome}`);
      }
      continue;
    }

    if (sez === 'bss') throw new ErroreAsm(riga, `istruzione in .bss: ${nome}`);
    if (!ISTRUZIONI.has(nome)) throw new ErroreAsm(riga, `istruzione sconosciuta: ${nome}`);
    voci.push(nuova(riga, 'istr', nome, resto === '' ? [] : dividiOperandi(resto), '', null));
  }
  return voci;
}

// ---------- Disposizione ----------
type Disposizione = Record<Sez, { inizio: number; fine: number }>;

function ampiezza(v: Voce, sim: Map<string, number>, addr: number): number {
  switch (v.tipo) {
    case 'etichetta': case 'equ': return 0;
    case 'istr':
      if (BRANCH.has(v.nome)) return v.lungo ? 8 : 4;
      if (v.nome === 'call' || v.nome === 'la') return 8;
      if (v.nome === 'li') return ampiezzaLi(v.ops, v.riga);
      return 4;
    case 'dir':
      switch (v.nome) {
        case '.word': return 4 * v.ops.length;
        case '.half': return 2 * v.ops.length;
        case '.byte': return v.ops.length;
        case '.ascii': case '.asciz': case '.string': return v.bytes?.length ?? 0;
        case '.zero': case '.space': {
          // Un simbolo ancora ignoto dà 0 in questo giro: se resta ignoto, l'emissione lo segnala.
          const n = valutaSicuro(v.testo, sim, addr, v.riga);
          return n;
        }
        case '.align': case '.balign': {
          const a = valutaSicuro(v.testo, sim, addr, v.riga);
          const passo = v.nome === '.align' ? 2 ** a : a;
          if (passo <= 0) throw new ErroreAsm(v.riga, 'allineamento non positivo');
          return allineaSu(addr, passo) - addr;
        }
      }
      return 0;
  }
}

function valutaSicuro(testo: string, sim: Map<string, number>, punto: number, riga: number): number {
  try {
    const n = valuta(testo, sim, punto, riga);
    if (n < 0) throw new ErroreAsm(riga, `dimensione negativa: ${n}`);
    return n;
  } catch (e) {
    if (e instanceof ErroreAsm && e.message.includes('simbolo non definito')) return 0;
    throw e;
  }
}

function disponi(perSez: Record<Sez, Voce[]>, base: number, sim: Map<string, number>): Disposizione {
  const disp = {} as Disposizione;
  let inizio = base;
  for (const s of SEZIONI) {
    // Ogni sezione dopo la prima parte da un multiplo di 16, come richiede la convenzione di caricamento.
    if (s !== 'text') inizio = allineaSu(inizio, 16);
    let pos = inizio;
    for (const v of perSez[s]) {
      v.addr = pos;
      if (v.tipo === 'etichetta') sim.set(v.nome, pos);
      if (v.tipo === 'equ') {
        try { sim.set(v.nome, valuta(v.testo, sim, pos, v.riga)); } catch { /* ritentato al giro dopo */ }
      }
      v.size = ampiezza(v, sim, pos);
      pos += v.size;
    }
    disp[s] = { inizio, fine: pos };
    inizio = pos;
  }
  return disp;
}

// ---------- Emissione ----------
function ramoCondizionale(nome: string, ops: string[], riga: number): { m: string; a: number; b: number; t: string } {
  switch (nome) {
    case 'beqz': servonoOperandi(ops, 2, nome, riga); return { m: 'beq', a: registro(ops[0], riga), b: 0, t: ops[1] };
    case 'bnez': servonoOperandi(ops, 2, nome, riga); return { m: 'bne', a: registro(ops[0], riga), b: 0, t: ops[1] };
    case 'bgez': servonoOperandi(ops, 2, nome, riga); return { m: 'bge', a: registro(ops[0], riga), b: 0, t: ops[1] };
    case 'bltz': servonoOperandi(ops, 2, nome, riga); return { m: 'blt', a: registro(ops[0], riga), b: 0, t: ops[1] };
    case 'blez': servonoOperandi(ops, 2, nome, riga); return { m: 'bge', a: 0, b: registro(ops[0], riga), t: ops[1] };
    case 'bgtz': servonoOperandi(ops, 2, nome, riga); return { m: 'blt', a: 0, b: registro(ops[0], riga), t: ops[1] };
    case 'bgt': servonoOperandi(ops, 3, nome, riga); return { m: 'blt', a: registro(ops[1], riga), b: registro(ops[0], riga), t: ops[2] };
    case 'ble': servonoOperandi(ops, 3, nome, riga); return { m: 'bge', a: registro(ops[1], riga), b: registro(ops[0], riga), t: ops[2] };
    case 'bgtu': servonoOperandi(ops, 3, nome, riga); return { m: 'bltu', a: registro(ops[1], riga), b: registro(ops[0], riga), t: ops[2] };
    case 'bleu': servonoOperandi(ops, 3, nome, riga); return { m: 'bgeu', a: registro(ops[1], riga), b: registro(ops[0], riga), t: ops[2] };
    default:
      servonoOperandi(ops, 3, nome, riga);
      return { m: nome, a: registro(ops[0], riga), b: registro(ops[1], riga), t: ops[2] };
  }
}

function codificaIstr(v: Voce, sim: Map<string, number>): number[] {
  const { nome, ops, riga } = v;
  const punto = v.addr;
  const val = (t: string): number => valuta(t, sim, punto, riga);
  const reg = (t: string): number => registro(t, riga);

  if (BRANCH.has(nome)) {
    const r = ramoCondizionale(nome, ops, riga);
    const bersaglio = val(r.t);
    const f3 = BRANCH_BASE[r.m];
    if (!v.lungo) {
      const off = bersaglio - punto;
      if (off < -4096 || off > 4094) throw new ErroreAsm(riga, `salto condizionale fuori intervallo (±4 KiB): ${off}`);
      return [encB(off, r.b, r.a, f3)];
    }
    // Forma allungata: la condizione opposta salta di 8 (oltre il jal), il jal porta al bersaglio.
    const inversa = BRANCH_BASE[OPPOSTA[r.m]];
    const offJ = bersaglio - (punto + 4);
    if (offJ < -(2 ** 20) || offJ > 2 ** 20 - 2) throw new ErroreAsm(riga, `salto fuori dall'intervallo del jal: ${offJ}`);
    return [encB(8, r.b, r.a, inversa), encJ(offJ, 0)];
  }
  if (RTIPO[nome]) {
    servonoOperandi(ops, 3, nome, riga);
    const [f7, f3] = RTIPO[nome];
    return [encR(f7, reg(ops[2]), reg(ops[1]), f3, reg(ops[0]), 0x33)];
  }
  if (ITIPO[nome] !== undefined) {
    servonoOperandi(ops, 3, nome, riga);
    const imm = inCampo(val(ops[2]), 12, riga, 'immediato');
    return [encI(imm, reg(ops[1]), ITIPO[nome], reg(ops[0]), 0x13)];
  }
  if (TURNI[nome]) {
    servonoOperandi(ops, 3, nome, riga);
    const [f7, f3] = TURNI[nome];
    const sa = val(ops[2]);
    if (sa < 0 || sa > 31) throw new ErroreAsm(riga, `quantità di scorrimento fuori intervallo (0..31): ${sa}`);
    return [encI((f7 << 5) | sa, reg(ops[1]), f3, reg(ops[0]), 0x13)];
  }
  if (CARICA[nome] !== undefined) {
    servonoOperandi(ops, 2, nome, riga);
    const mem = operandoMem(ops[1], sim, punto, riga);
    return [encI(inCampo(mem.off, 12, riga, 'offset'), mem.rs, CARICA[nome], reg(ops[0]), 0x03)];
  }
  if (SALVA[nome] !== undefined) {
    servonoOperandi(ops, 2, nome, riga);
    const mem = operandoMem(ops[1], sim, punto, riga);
    return [encS(inCampo(mem.off, 12, riga, 'offset'), reg(ops[0]), mem.rs, SALVA[nome], 0x23)];
  }
  if (CSR_F3[nome] !== undefined) {
    servonoOperandi(ops, 3, nome, riga);
    const csr = numeroCsr(ops[1], sim, punto, riga);
    const src = nome.endsWith('i') ? val(ops[2]) : reg(ops[2]);
    if (nome.endsWith('i') && (src < 0 || src > 31)) throw new ErroreAsm(riga, `valore immediato CSR fuori intervallo (0..31): ${src}`);
    return [encCsr(CSR_F3[nome], reg(ops[0]), src, csr)];
  }
  switch (nome) {
    case 'lui': case 'auipc': {
      servonoOperandi(ops, 2, nome, riga);
      const x = val(ops[1]);
      if (x < -(2 ** 19) || x > 2 ** 20 - 1) throw new ErroreAsm(riga, `immediato di ${nome} fuori intervallo (20 bit): ${x}`);
      return [encU(x, reg(ops[0]), nome === 'lui' ? 0x37 : 0x17)];
    }
    case 'jal': {
      if (ops.length === 1) return [encJ(jalOff(val(ops[0]), punto, riga), 1)];
      servonoOperandi(ops, 2, nome, riga);
      return [encJ(jalOff(val(ops[1]), punto, riga), reg(ops[0]))];
    }
    case 'j': servonoOperandi(ops, 1, nome, riga); return [encJ(jalOff(val(ops[0]), punto, riga), 0)];
    case 'jalr': {
      if (ops.length === 1) return [encI(0, reg(ops[0]), 0, 1, 0x67)];
      if (ops.length === 2) {
        const rd = reg(ops[0]);
        if (ops[1].includes('(')) {
          const mem = operandoMem(ops[1], sim, punto, riga);
          return [encI(inCampo(mem.off, 12, riga, 'offset'), mem.rs, 0, rd, 0x67)];
        }
        return [encI(0, reg(ops[1]), 0, rd, 0x67)];
      }
      servonoOperandi(ops, 3, nome, riga);
      return [encI(inCampo(val(ops[2]), 12, riga, 'immediato'), reg(ops[1]), 0, reg(ops[0]), 0x67)];
    }
    case 'jr': servonoOperandi(ops, 1, nome, riga); return [encI(0, reg(ops[0]), 0, 0, 0x67)];
    case 'ret': servonoOperandi(ops, 0, nome, riga); return [encI(0, 1, 0, 0, 0x67)];
    case 'call': {
      servonoOperandi(ops, 1, nome, riga);
      const diff = val(ops[0]) - punto;
      const lo = ((diff & 0xfff) ^ 0x800) - 0x800;
      const hi = ((diff - lo) >>> 12) & 0xfffff;
      return [encU(hi, 1, 0x17), encI(lo, 1, 0, 1, 0x67)];
    }
    case 'la': {
      servonoOperandi(ops, 2, nome, riga);
      const rd = reg(ops[0]);
      const x = val(ops[1]);
      return [encU(((x + 0x800) >>> 12) & 0xfffff, rd, 0x37), encI(((x & 0xfff) ^ 0x800) - 0x800, rd, 0, rd, 0x13)];
    }
    case 'li': {
      servonoOperandi(ops, 2, nome, riga);
      const rd = reg(ops[0]);
      const lett = letteraleLi(ops[1]);
      if (lett === null) {
        // Con un simbolo la forma è sempre due istruzioni, come stabilito in ampiezzaLi.
        const x = val(ops[1]);
        const lo = ((x & 0xfff) ^ 0x800) - 0x800;
        return [encU(((x - lo) >>> 12) & 0xfffff, rd, 0x37), encI(lo, rd, 0, rd, 0x13)];
      }
      const p = partiLi(lett, riga);
      if (p.hi === -1) return [encI(p.lo ?? 0, 0, 0, rd, 0x13)];
      const parole = [encU(p.hi, rd, 0x37)];
      if (p.lo !== null) parole.push(encI(p.lo, rd, 0, rd, 0x13));
      return parole;
    }
    case 'mv': servonoOperandi(ops, 2, nome, riga); return [encI(0, reg(ops[1]), 0, reg(ops[0]), 0x13)];
    case 'not': servonoOperandi(ops, 2, nome, riga); return [encI(-1, reg(ops[1]), 4, reg(ops[0]), 0x13)];
    case 'neg': servonoOperandi(ops, 2, nome, riga); return [encR(0x20, reg(ops[1]), 0, 0, reg(ops[0]), 0x33)];
    case 'seqz': servonoOperandi(ops, 2, nome, riga); return [encI(1, reg(ops[1]), 3, reg(ops[0]), 0x13)];
    case 'snez': servonoOperandi(ops, 2, nome, riga); return [encR(0, reg(ops[1]), 0, 3, reg(ops[0]), 0x33)];
    case 'sltz': servonoOperandi(ops, 2, nome, riga); return [encR(0, 0, reg(ops[1]), 2, reg(ops[0]), 0x33)];
    case 'sgtz': servonoOperandi(ops, 2, nome, riga); return [encR(0, reg(ops[1]), 0, 2, reg(ops[0]), 0x33)];
    case 'nop': servonoOperandi(ops, 0, nome, riga); return [0x0000_0013];
    case 'csrr': servonoOperandi(ops, 2, nome, riga); return [encCsr(2, reg(ops[0]), 0, numeroCsr(ops[1], sim, punto, riga))];
    case 'csrw': servonoOperandi(ops, 2, nome, riga); return [encCsr(1, 0, reg(ops[1]), numeroCsr(ops[0], sim, punto, riga))];
    case 'csrs': servonoOperandi(ops, 2, nome, riga); return [encCsr(2, 0, reg(ops[1]), numeroCsr(ops[0], sim, punto, riga))];
    case 'csrc': servonoOperandi(ops, 2, nome, riga); return [encCsr(3, 0, reg(ops[1]), numeroCsr(ops[0], sim, punto, riga))];
    case 'csrwi': case 'csrsi': case 'csrci': {
      servonoOperandi(ops, 2, nome, riga);
      const f3 = nome === 'csrwi' ? 5 : nome === 'csrsi' ? 6 : 7;
      const u = val(ops[1]);
      if (u < 0 || u > 31) throw new ErroreAsm(riga, `valore immediato CSR fuori intervallo (0..31): ${u}`);
      return [encCsr(f3, 0, u, numeroCsr(ops[0], sim, punto, riga))];
    }
    case 'ecall': servonoOperandi(ops, 0, nome, riga); return [0x0000_0073];
    case 'ebreak': servonoOperandi(ops, 0, nome, riga); return [0x0010_0073];
    case 'mret': servonoOperandi(ops, 0, nome, riga); return [0x3020_0073];
    case 'wfi': servonoOperandi(ops, 0, nome, riga); return [0x1050_0073];
    case 'fence': servonoOperandi(ops, 0, nome, riga); return [0x0ff0_000f];
    case 'sfence.vma': servonoOperandi(ops, 0, nome, riga); return [0x1200_0073];
  }
  throw new ErroreAsm(riga, `istruzione sconosciuta: ${nome}`);
}

function jalOff(bersaglio: number, punto: number, riga: number): number {
  const off = bersaglio - punto;
  if (off < -(2 ** 20) || off > 2 ** 20 - 2) throw new ErroreAsm(riga, `salto fuori dall'intervallo del jal (±1 MiB): ${off}`);
  return off;
}

function scriviParola(buf: Uint8Array, off: number, w: number): void {
  buf[off] = w & 0xff;
  buf[off + 1] = (w >>> 8) & 0xff;
  buf[off + 2] = (w >>> 16) & 0xff;
  buf[off + 3] = (w >>> 24) & 0xff;
}

/** Assembla il testo in un Programma. Le sezioni .text/.rodata/.data/.bss si riuniscono in quest'ordine. */
export function assembla(testo: string, opz: { base?: number } = {}): Programma {
  const base = opz.base ?? RAM_BASE;
  const voci = analizza(testo);
  const perSez: Record<Sez, Voce[]> = { text: [], rodata: [], data: [], bss: [] };
  for (const v of voci) perSez[v.sez].push(v);

  const sim = new Map<string, number>();
  let disp = disponi(perSez, base, sim);
  // Rilassamento: un salto fuori portata si allunga e tutto si ricalcola. Le dimensioni crescono
  // soltanto, quindi al massimo ci sono tanti giri quanti sono i salti condizionati.
  for (let giro = 0; ; giro++) {
    if (giro > 1000) throw new ErroreAsm(0, 'salti condizionali: indirizzi che non si stabilizzano');
    let cambiato = false;
    for (const s of SEZIONI) {
      for (const v of perSez[s]) {
        if (v.tipo !== 'istr' || v.lungo || !BRANCH.has(v.nome)) continue;
        const t = ramoCondizionale(v.nome, v.ops, v.riga).t;
        let bersaglio: number;
        try { bersaglio = valuta(t, sim, v.addr, v.riga); } catch { continue; }
        const off = bersaglio - v.addr;
        if (off < -4096 || off > 4094) { v.lungo = true; cambiato = true; }
      }
    }
    if (!cambiato) break;
    disp = disponi(perSez, base, sim);
  }

  // Ultimo passo con gli errori veri: gli .equ e le dimensioni devono risolversi ora.
  for (const v of voci) {
    if (v.tipo === 'equ') sim.set(v.nome, valuta(v.testo, sim, v.addr, v.riga));
    if (v.tipo === 'dir' && (v.nome === '.zero' || v.nome === '.space' || v.nome === '.align' || v.nome === '.balign')) {
      const n = valuta(v.testo, sim, v.addr, v.riga);
      if (v.nome === '.zero' || v.nome === '.space') {
        if (n < 0) throw new ErroreAsm(v.riga, `dimensione negativa: ${n}`);
      }
    }
  }

  // Immagine: fino all'ultima sezione con contenuto (senza il riempimento finale); il bss segue.
  let lunghezza = 0;
  for (const s of ['text', 'rodata', 'data'] as const) {
    if (disp[s].fine > disp[s].inizio) lunghezza = disp[s].fine - base;
  }
  const byte = new Uint8Array(lunghezza);
  const righe = new Map<number, number>();
  for (const s of ['text', 'rodata', 'data'] as const) {
    for (const v of perSez[s]) {
      if (v.size === 0) continue;
      const off = v.addr - base;
      if (v.tipo === 'istr') {
        const parole = codificaIstr(v, sim);
        if (parole.length * 4 !== v.size) throw new Error(`errore interno: dimensione di ${v.nome} non coerente`);
        parole.forEach((w, k) => {
          scriviParola(byte, off + 4 * k, w);
          righe.set(v.addr + 4 * k, v.riga);
        });
      } else if (v.tipo === 'dir') {
        emettiDirettiva(v, sim, byte, off);
      }
    }
  }
  const bssFine = disp.bss.fine;
  const bssDim = bssFine - disp.bss.inizio > 0 ? bssFine - (base + lunghezza) : 0;

  const etichette = new Map<string, number>();
  for (const v of voci) if (v.tipo === 'etichetta') etichette.set(v.nome, v.addr);
  const ingresso = etichette.get('_start') ?? base;
  return {
    base,
    byte,
    bss: bssDim,
    ingresso,
    fineTesto: disp.text.fine,
    simboli: etichette,
    righe,
  };
}

function emettiDirettiva(v: Voce, sim: Map<string, number>, byte: Uint8Array, off: number): void {
  switch (v.nome) {
    case '.word':
      v.ops.forEach((t, k) => {
        const x = valuta(t, sim, v.addr + 4 * k, v.riga);
        if (x < -(2 ** 31) || x > 2 ** 32 - 1) throw new ErroreAsm(v.riga, `valore di .word fuori dai 32 bit: ${x}`);
        scriviParola(byte, off + 4 * k, x >>> 0);
      });
      return;
    case '.half': case '.byte': {
      const dim = v.nome === '.half' ? 2 : 1;
      v.ops.forEach((t, k) => {
        const x = valuta(t, sim, v.addr + dim * k, v.riga);
        const min = -(2 ** (8 * dim - 1)), max = 2 ** (8 * dim) - 1;
        if (x < min || x > max) throw new ErroreAsm(v.riga, `valore di ${v.nome} fuori intervallo (${min}..${max}): ${x}`);
        for (let b = 0; b < dim; b++) byte[off + dim * k + b] = (x >>> (8 * b)) & 0xff;
      });
      return;
    }
    case '.ascii': case '.asciz': case '.string':
      byte.set(v.bytes!, off);
      return;
    default:
      // .zero, .space, .align, .balign: il byte era già a zero e la dimensione è stata calcolata.
      return;
  }
}
