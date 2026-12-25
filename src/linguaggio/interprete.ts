// Interprete di Vetro. L'albero viene compilato in istruzioni per una macchina a pila ed eseguito da un ciclo
// iterativo, senza ricorsione JS: la profondità delle chiamate dipende solo dal limite di Vetro, non dallo
// stack del motore (che con un visitatore ricorsivo non reggeva 2000 livelli).
// Ogni valore è un int a 32 bit (numero JS con segno). Ogni oggetto (globali, stringhe, array, struct, locali)
// vive nella stessa memoria piatta a byte, little endian. I puntatori sono indirizzi di quella memoria.
import type { AlberoTipato, Espr, Iniz, Istr, Nodo, Pos, Simbolo, Structs, Tipo } from '../contratti/lingua.ts';
import { VOID, allinTipo, dimTipo } from '../contratti/lingua.ts';
import { CHIAMATA_PER_NOME } from '../contratti/sistema.ts';
import type { OpBin } from '../contratti/lingua.ts';
import { opIntera } from './tipi.ts';
import { figli } from './visita.ts';

export interface EsitoInterprete {
  uscita: string;
  codice: number;
  passi: number;
  stato: 'finito' | 'troppi passi' | 'errore';
  errore?: string;
  pos?: Pos;
}
export interface OpzioniInterprete { ingresso?: string; maxPassi?: number }

const MEMORIA = 1 << 20;          // 1 MiB
const BASE = 4096;                // la pagina sotto è dei null: accessi lì sono errori
const PROFONDITA_MAX = 10000;     // chiamate annidate: oltre si dà «stack esaurito»
const PASSI_PREDEFINITI = 20_000_000;

// Istruzioni della macchina a pila.
const PUSH = 0, ADDRL = 1, LDI = 2, LDC = 3, STI = 4, STC = 5, INC = 6, POP = 7, DUP = 8, SWAP = 9,
  NEG = 10, BNOT = 11, LNOT = 12, BIN = 13, U2 = 14, JMP = 15, JZ = 16, JNZ = 17, CALL = 18,
  CALLX = 19, RET = 20, SYS = 21, ZERO = 22, HALT = 23;

// Operatori binari in ordine: BIN porta l'indice in questa tabella.
const OPERATORI: OpBin[] = ['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '<', '<=', '>', '>=', '==', '!='];
const idxOp = (op: OpBin): number => OPERATORI.indexOf(op);

// Un'istruzione della macchina: l'operando a/b dipende dall'operazione, pos serve agli errori a runtime.
interface Ins { op: number; a: number; b: number; pos: Pos | null; nome?: string }
interface Funz { nome: string; pc: number; size: number; params: { off: number; tipo: Tipo }[]; ritorno: Tipo }
interface Ciclo { rotture: number[]; continue: number[] }
interface Base { glob: boolean; n: number }

type E<K extends Espr['k']> = Extract<Espr, { k: K }>;

class ErroreRun extends Error {
  pos: Pos | null;
  constructor(messaggio: string, pos: Pos | null) {
    super(messaggio);
    this.pos = pos;
  }
}
class TroppiPassi { }
class Uscita {
  codice: number;
  constructor(codice: number) { this.codice = codice; }
}

const alinea = (x: number, a: number): number => Math.ceil(x / a) * a;
const isPtr = (t: Tipo): boolean => t.k === 'punt' || t.k === 'array';
const elemento = (t: Tipo): Tipo => (t.k === 'array' ? t.di : t.k === 'punt' ? t.a : t);
const scalaro = (t: Tipo): boolean => t.k !== 'array' && t.k !== 'struct';

/** Visita ricorsiva di tutto il sottoalbero: serve solo in preparazione, dove la profondità è quella del sorgente. */
function scorri(n: Nodo, f: (n: Nodo) => void): void {
  f(n);
  for (const c of figli(n)) scorri(c, f);
}

class Macchina {
  // ----- stato della memoria e dell'esecuzione -----
  private readonly mem = new Uint8Array(MEMORIA);
  private fp = MEMORIA;     // frame corrente: indirizzo più basso
  private sp = MEMORIA;     // cima dello stack, cresce verso il basso
  private limiteDati = BASE;
  private passi = 0;
  private uscita = '';
  private readonly ingresso: string;
  private ingressoPos = 0;
  private readonly passiMax: number;

  // ----- risultati della preparazione -----
  private readonly structs: Structs;
  private readonly albero: AlberoTipato;
  private readonly indirizziGlobali = new Map<number, number>();   // id simbolo -> indirizzo assoluto
  private readonly offsetLocali = new Map<number, number>();       // id simbolo -> offset nel frame
  private readonly stringhe = new Map<number, number>();            // id nodo testo -> indirizzo
  private readonly funzioni: Funz[] = [];
  private readonly idxFunz = new Map<number, number>();            // id simbolo funzione -> indice in funzioni

  // ----- codice -----
  private prog: Ins[] = [];
  private pos: Pos | null = null;
  private cicli: Ciclo[] = [];
  private ritornoCorr: Tipo = VOID;

  constructor(albero: AlberoTipato, opz: OpzioniInterprete) {
    this.albero = albero;
    this.structs = albero.structs;
    this.passiMax = opz.maxPassi ?? PASSI_PREDEFINITI;
    this.ingresso = opz.ingresso ?? '';
  }

  // ----- preparazione: globali, stringhe, frame -----

  private prepara(): void {
    const S = this.structs;
    let cur = BASE;
    for (const d of this.albero.dichiarazioni) {
      if (d.k === 'globale' && d.simbolo) {
        cur = alinea(cur, Math.max(4, allinTipo(d.tipo, S)));
        this.indirizziGlobali.set(d.simbolo.id, cur);
        cur += dimTipo(d.tipo, S);
      }
    }
    // Ogni stringa letterale ha un indirizzo fisso: la stessa espressione dà sempre lo stesso puntatore.
    for (const d of this.albero.dichiarazioni) {
      scorri(d, n => {
        if (n.k !== 'testo') return;
        this.stringhe.set(n.id, cur);
        for (let i = 0; i < n.valore.length; i++) this.mem[cur + i] = n.valore.charCodeAt(i) & 255;
        this.mem[cur + n.valore.length] = 0;
        cur += n.valore.length + 1;
      });
    }
    this.limiteDati = alinea(cur, 16);

    // Una voce per funzione (prototipo e definizione condividono il simbolo), poi il frame della definizione.
    for (const d of this.albero.dichiarazioni) {
      if (d.k !== 'funzione') continue;
      const sim = this.albero.funzioni.get(d.nome)!;
      if (this.idxFunz.has(sim.id)) continue;
      this.idxFunz.set(sim.id, this.funzioni.length);
      this.funzioni.push({ nome: d.nome, pc: -1, size: 0, params: [], ritorno: d.ritorno });
    }
    // Frame: parametri, poi ogni dichiarazione del corpo. Ogni locale ha il suo slot: nessun riuso.
    for (const d of this.albero.dichiarazioni) {
      if (d.k !== 'funzione' || !d.corpo) continue;
      const f = this.funzioni[this.idxFunz.get(this.albero.funzioni.get(d.nome)!.id)!];
      let off = 0;
      for (const p of d.parametri) {
        off = alinea(off, Math.max(4, allinTipo(p.tipo, S)));
        this.offsetLocali.set(p.simbolo!.id, off);
        f.params.push({ off, tipo: p.tipo });
        off += dimTipo(p.tipo, S);
      }
      scorri(d.corpo, n => {
        if (n.k !== 'dichiara' || !n.simbolo) return;
        off = alinea(off, Math.max(4, allinTipo(n.tipo, S)));
        this.offsetLocali.set(n.simbolo.id, off);
        off += dimTipo(n.tipo, S);
      });
      f.size = alinea(off, 16);
    }
  }

  // ----- compilazione -----

  private emit(op: number, a = 0, b = 0, nome?: string): number {
    this.prog.push({ op, a, b, pos: this.pos, nome });
    return this.prog.length - 1;
  }
  private qui(): number { return this.prog.length; }
  private fissa(i: number, target = this.prog.length): void { this.prog[i].a = target; }

  private carica(t: Tipo): void {
    if (!scalaro(t)) return;   // array e struct: il valore è l'indirizzo
    this.emit(t.k === 'char' ? LDC : LDI);
  }
  private memorizza(t: Tipo): void { this.emit(t.k === 'char' ? STC : STI); }

  private dim(t: Tipo): number { return dimTipo(elemento(t), this.structs); }

  private indirizzoSimbolo(s: Simbolo): void {
    if (s.genere === 'globale') this.emit(PUSH, this.indirizziGlobali.get(s.id)!);
    else this.emit(ADDRL, this.offsetLocali.get(s.id)!);
  }

  private spingiBase(b: Base, delta: number): void {
    if (b.glob) this.emit(PUSH, b.n + delta);
    else this.emit(ADDRL, b.n + delta);
  }

  /** Indirizzo di un lvalue sullo stack. Per a[i] si valutano base e indice, in quest'ordine. */
  private indirizzo(e: Espr): void {
    this.pos = e.pos;
    switch (e.k) {
      case 'nome': this.indirizzoSimbolo(e.simbolo!); return;
      case 'unario': this.espr(e.su); return;   // *p: il valore di p
      case 'indice':
        this.espr(e.base);
        this.espr(e.indice);
        this.emit(PUSH, this.dim(e.base.tipo));
        this.emit(BIN, idxOp('*'));
        this.emit(BIN, idxOp('+'));
        return;
      case 'campo':
        if (e.freccia) this.espr(e.base);
        else this.indirizzo(e.base);
        this.emit(PUSH, e.offset);
        this.emit(BIN, idxOp('+'));
        return;
    }
    throw new ErroreRun('questa espressione non ha un indirizzo', e.pos);
  }

  /** Valore di un'espressione sullo stack. Array e struct danno il loro indirizzo. */
  private espr(e: Espr): void {
    this.pos = e.pos;
    switch (e.k) {
      case 'numero': this.emit(PUSH, e.valore); return;
      case 'testo': this.emit(PUSH, this.stringhe.get(e.id)!); return;
      case 'nome': {
        const s = e.simbolo!;
        if (s.genere === 'costante') { this.emit(PUSH, s.valore!); return; }
        this.indirizzoSimbolo(s);
        this.carica(e.tipo);
        return;
      }
      case 'unario':
        if (e.op === '&') { this.indirizzo(e.su); return; }
        this.espr(e.su);
        this.pos = e.pos;
        if (e.op === '-') this.emit(NEG);
        else if (e.op === '~') this.emit(BNOT);
        else if (e.op === '!') this.emit(LNOT);
        else this.carica(e.tipo);   // *p
        return;
      case 'binario': this.binario(e); return;
      case 'logico': {
        // Corto circuito: il secondo operando si valuta solo se serve.
        this.espr(e.a);
        if (e.op === '&&') {
          const falsi = [this.emit(JZ)];
          this.espr(e.b);
          falsi.push(this.emit(JZ));
          this.emit(PUSH, 1);
          const fine = this.emit(JMP);
          for (const f of falsi) this.fissa(f);
          this.emit(PUSH, 0);
          this.fissa(fine);
        } else {
          const veri = [this.emit(JNZ)];
          this.espr(e.b);
          veri.push(this.emit(JNZ));
          this.emit(PUSH, 0);
          const fine = this.emit(JMP);
          for (const v of veri) this.fissa(v);
          this.emit(PUSH, 1);
          this.fissa(fine);
        }
        return;
      }
      case 'assegna': this.assegna(e); return;
      case 'passo': {
        this.indirizzo(e.su);
        const d = isPtr(e.su.tipo) ? this.dim(e.su.tipo) : 1;
        this.pos = e.pos;
        this.emit(INC, e.op === '++' ? d : -d, (e.su.tipo.k === 'char' ? 1 : 0) | (e.prefisso ? 2 : 0));
        return;
      }
      case 'condiz': {
        this.espr(e.cond);
        const jno = this.emit(JZ);
        this.espr(e.si);
        const fine = this.emit(JMP);
        this.fissa(jno);
        this.espr(e.no);
        this.fissa(fine);
        return;
      }
      case 'chiama': this.chiama(e); return;
      case 'indice':
      case 'campo':
        this.indirizzo(e);
        this.pos = e.pos;
        this.carica(e.tipo);
        return;
      case 'cast':
        this.espr(e.su);
        if (e.tipo.k === 'char') {
          this.emit(PUSH, 255);
          this.emit(BIN, idxOp('&'));
        }
        return;
      case 'sizeof': this.emit(PUSH, e.valore); return;
    }
  }

  private binario(e: E<'binario'>): void {
    this.espr(e.a);
    this.espr(e.b);
    this.pos = e.pos;
    const pa = isPtr(e.a.tipo), pb = isPtr(e.b.tipo);
    if (!pa && !pb) { this.emit(BIN, idxOp(e.op)); return; }
    if (e.op === '+') {
      if (pa) { this.emit(PUSH, this.dim(e.a.tipo)); }
      else { this.emit(SWAP); this.emit(PUSH, this.dim(e.b.tipo)); }
      this.emit(BIN, idxOp('*'));
      this.emit(BIN, idxOp('+'));
      return;
    }
    if (e.op === '-') {
      if (pa && pb) {
        this.emit(BIN, idxOp('-'));
        this.emit(PUSH, this.dim(e.a.tipo));
        this.emit(BIN, idxOp('/'));
        return;
      }
      this.emit(PUSH, this.dim(e.a.tipo));
      this.emit(BIN, idxOp('*'));
      this.emit(BIN, idxOp('-'));
      return;
    }
    // Confronti tra puntatori senza segno, come da contratto.
    this.emit(U2);
    this.emit(BIN, idxOp(e.op));
  }

  private assegna(e: E<'assegna'>): void {
    this.indirizzo(e.sin);
    this.pos = e.pos;
    if (e.op === null) {
      this.espr(e.des);
      this.pos = e.pos;
      this.memorizza(e.sin.tipo);
      return;
    }
    // Operatore composto: indirizzo, lettura di a, poi valore di b, come da contratto.
    this.emit(DUP);
    this.carica(e.sin.tipo);
    this.espr(e.des);
    this.pos = e.pos;
    if (isPtr(e.sin.tipo)) {
      this.emit(PUSH, this.dim(e.sin.tipo));
      this.emit(BIN, idxOp('*'));
    }
    this.emit(BIN, idxOp(e.op));
    this.memorizza(e.sin.tipo);
  }

  private chiama(e: E<'chiama'>): void {
    for (const a of e.args) this.espr(a);
    this.pos = e.pos;
    const s = e.simbolo!;
    if (s.genere === 'sistema') { this.emit(SYS, 0, e.args.length, s.nome); return; }
    const idx = this.idxFunz.get(s.id)!;
    const f = this.funzioni[idx];
    if (f.pc < 0) this.emit(CALLX, idx, e.args.length);
    else this.emit(CALL, idx, e.args.length);
  }

  /** Inizializza un oggetto alla base indicata: le liste azzerano il resto, come da contratto. */
  private inizia(b: Base, t: Tipo, iniz: Iniz): void {
    if (iniz.k === 'lista') {
      const el = t.k === 'array' ? t.di : t;
      const sz = dimTipo(el, this.structs);
      this.spingiBase(b, 0);
      this.emit(ZERO, dimTipo(t, this.structs));
      iniz.valori.forEach((v, i) => {
        this.spingiBase(b, i * sz);
        this.espr(v);
        this.pos = v.pos;
        this.memorizza(el);
        this.emit(POP);
      });
      return;
    }
    if (iniz.k === 'testo' && t.k === 'array') {
      this.spingiBase(b, 0);
      this.emit(ZERO, t.n);
      for (let i = 0; i < iniz.valore.length; i++) {
        this.spingiBase(b, i);
        this.emit(PUSH, iniz.valore.charCodeAt(i) & 255);
        this.emit(STC);
        this.emit(POP);
      }
      return;
    }
    this.spingiBase(b, 0);
    this.espr(iniz);
    this.pos = iniz.pos;
    this.memorizza(t);
    this.emit(POP);
  }

  private istr(s: Istr): void {
    this.pos = s.pos;
    switch (s.k) {
      case 'blocco':
        for (const x of s.corpo) this.istr(x);
        return;
      case 'espr':
        this.espr(s.espr);
        this.emit(POP);
        return;
      case 'dichiara':
        if (s.iniz && s.simbolo) this.inizia({ glob: false, n: this.offsetLocali.get(s.simbolo.id)! }, s.tipo, s.iniz);
        return;
      case 'se': {
        this.espr(s.cond);
        const jz = this.emit(JZ);
        this.istr(s.allora);
        if (s.altrimenti) {
          const fine = this.emit(JMP);
          this.fissa(jz);
          this.istr(s.altrimenti);
          this.fissa(fine);
        } else this.fissa(jz);
        return;
      }
      case 'mentre': {
        const top = this.qui();
        this.espr(s.cond);
        const esci = this.emit(JZ);
        const c = this.apri();
        this.istr(s.corpo);
        this.emit(JMP, top);
        this.chiudi(c, top, this.qui());
        this.fissa(esci);
        return;
      }
      case 'fai': {
        const top = this.qui();
        const c = this.apri();
        this.istr(s.corpo);
        const cont = this.qui();
        this.espr(s.cond);
        this.emit(JNZ, top);
        this.chiudi(c, cont, this.qui());
        return;
      }
      case 'per': {
        for (const x of s.iniz) this.istr(x);
        const top = this.qui();
        let esci = -1;
        if (s.cond) {
          this.espr(s.cond);
          esci = this.emit(JZ);
        }
        const c = this.apri();
        this.istr(s.corpo);
        const cont = this.qui();
        if (s.passo) {
          this.espr(s.passo);
          this.emit(POP);
        }
        this.emit(JMP, top);
        this.chiudi(c, cont, this.qui());
        if (esci >= 0) this.fissa(esci);
        return;
      }
      case 'ritorna':
        if (s.valore) {
          this.espr(s.valore);
          this.pos = s.pos;
          if (this.ritornoCorr.k === 'char') { this.emit(PUSH, 255); this.emit(BIN, idxOp('&')); }
        } else this.emit(PUSH, 0);
        this.emit(RET);
        return;
      case 'interrompi':
        this.cicli[this.cicli.length - 1].rotture.push(this.emit(JMP));
        return;
      case 'continua':
        this.cicli[this.cicli.length - 1].continue.push(this.emit(JMP));
        return;
      case 'vuota': return;
    }
  }

  private apri(): Ciclo {
    const c: Ciclo = { rotture: [], continue: [] };
    this.cicli.push(c);
    return c;
  }
  /** Chiude un ciclo: break va in fine, continue nel punto indicato. */
  private chiudi(c: Ciclo, cont: number, fine: number): void {
    this.cicli.pop();
    for (const r of c.rotture) this.fissa(r, fine);
    for (const k of c.continue) this.fissa(k, cont);
  }

  private compila(): void {
    // Prima le inizializzazioni globali e la chiamata a main: entrano in pc 0.
    for (const d of this.albero.dichiarazioni) {
      if (d.k === 'globale' && d.simbolo && d.iniz) this.inizia({ glob: true, n: this.indirizziGlobali.get(d.simbolo.id)! }, d.tipo, d.iniz);
    }
    const main = this.albero.funzioni.get('main')!;
    this.pos = main.pos;
    this.emit(CALL, this.idxFunz.get(main.id)!, 0);
    this.emit(HALT);

    for (const d of this.albero.dichiarazioni) {
      if (d.k !== 'funzione' || !d.corpo) continue;
      const f = this.funzioni[this.idxFunz.get(this.albero.funzioni.get(d.nome)!.id)!];
      if (f.pc >= 0) continue;   // una definizione sola: la firma è già stata controllata
      f.pc = this.qui();
      this.ritornoCorr = d.ritorno;
      this.pos = d.pos;
      this.istr(d.corpo);
      this.pos = d.pos;
      this.emit(PUSH, 0);   // senza return la funzione dà 0
      this.emit(RET);
    }
    // Chi chiama può venire prima della definizione: solo adesso si sa quali corpi esistono davvero.
    for (const i of this.prog) if (i.op === CALLX && this.funzioni[i.a].pc >= 0) i.op = CALL;
  }

  // ----- memoria a runtime -----

  private controlla(addr: number, n: number, pos: Pos | null): number {
    if (addr < BASE || addr + n > MEMORIA) {
      const msg = addr === 0 ? 'accesso al puntatore nullo' : `accesso alla memoria fuori dai limiti (indirizzo ${addr >>> 0})`;
      throw new ErroreRun(msg, pos);
    }
    return addr;
  }
  /** Come il processore: una parola sta solo a indirizzi multipli di 4. */
  private parola(addr: number, pos: Pos | null): number {
    if ((addr & 3) !== 0) throw new ErroreRun(`un int sta solo a indirizzi multipli di 4 (indirizzo ${addr >>> 0})`, pos);
    return this.controlla(addr, 4, pos);
  }
  private ldi(addr: number, pos: Pos | null): number {
    const a = this.parola(addr, pos);
    return this.mem[a] | (this.mem[a + 1] << 8) | (this.mem[a + 2] << 16) | (this.mem[a + 3] << 24);
  }
  private ldc(addr: number, pos: Pos | null): number { return this.mem[this.controlla(addr, 1, pos)]; }
  private sti(addr: number, v: number, pos: Pos | null): number {
    const x = v | 0;
    const a = this.parola(addr, pos);
    this.mem[a] = x & 255;
    this.mem[a + 1] = (x >>> 8) & 255;
    this.mem[a + 2] = (x >>> 16) & 255;
    this.mem[a + 3] = (x >>> 24) & 255;
    return x;
  }
  private stc(addr: number, v: number, pos: Pos | null): number {
    const b = v & 255;
    this.mem[this.controlla(addr, 1, pos)] = b;
    return b;
  }

  private sistema(nome: string, args: number[], pos: Pos | null): number {
    const c = CHIAMATA_PER_NOME.get(nome)!;
    if (!c.nudo) throw new ErroreRun(`la chiamata di sistema ${nome} serve il sistema operativo: un programma nudo non la può usare`, pos);
    switch (nome) {
      case 'esci': throw new Uscita(args[0]);
      case 'stampa': this.uscita += String(args[0]); return 0;
      case 'stampa_car': this.uscita += String.fromCharCode(args[0] & 255); return 0;
      case 'stampa_testo':
        for (let p = args[0]; ; p++) {
          const b = this.ldc(p, pos);
          if (b === 0) break;
          this.uscita += String.fromCharCode(b);
        }
        return 0;
      case 'leggi_car':
        return this.ingressoPos < this.ingresso.length ? this.ingresso.charCodeAt(this.ingressoPos++) & 255 : -1;
    }
    return 0;
  }

  /** Esegue il codice dalla posizione 0 fino a HALT. Il valore sullo stack è il codice di uscita. */
  private esegui(): number {
    const prog = this.prog;
    const st: number[] = [];
    const ctrl: { pc: number; fp: number; sp: number }[] = [];
    let pc = 0;
    for (;;) {
      const ins = prog[pc++];
      if (++this.passi > this.passiMax) throw new TroppiPassi();
      switch (ins.op) {
        case PUSH: st.push(ins.a); break;
        case ADDRL: st.push(this.fp + ins.a); break;
        case LDI: st.push(this.ldi(st.pop()!, ins.pos)); break;
        case LDC: st.push(this.ldc(st.pop()!, ins.pos)); break;
        case STI: { const v = st.pop()!; st.push(this.sti(st.pop()!, v, ins.pos)); break; }
        case STC: { const v = st.pop()!; st.push(this.stc(st.pop()!, v, ins.pos)); break; }
        case INC: {
          const addr = st.pop()!;
          const car = (ins.b & 1) !== 0;
          const vecchio = car ? this.ldc(addr, ins.pos) : this.ldi(addr, ins.pos);
          const nuovo = vecchio + ins.a;
          const salvato = car ? this.stc(addr, nuovo, ins.pos) : this.sti(addr, nuovo, ins.pos);
          st.push((ins.b & 2) !== 0 ? salvato : vecchio);
          break;
        }
        case POP: st.pop(); break;
        case DUP: st.push(st[st.length - 1]); break;
        case SWAP: { const n = st.length; const t = st[n - 1]; st[n - 1] = st[n - 2]; st[n - 2] = t; break; }
        case NEG: st.push((-st.pop()!) | 0); break;
        case BNOT: st.push(~st.pop()!); break;
        case LNOT: st.push(st.pop() === 0 ? 1 : 0); break;
        case BIN: { const b = st.pop()!; const a = st.pop()!; st.push(opIntera(OPERATORI[ins.a], a, b)); break; }
        case U2: { const b = st.pop()!; const a = st.pop()!; st.push(a >>> 0, b >>> 0); break; }
        case JMP: pc = ins.a; break;
        case JZ: if (st.pop() === 0) pc = ins.a; break;
        case JNZ: if (st.pop() !== 0) pc = ins.a; break;
        case CALL: {
          const f = this.funzioni[ins.a];
          const n = ins.b;
          const args = st.splice(st.length - n, n);
          if (ctrl.length >= PROFONDITA_MAX) throw new ErroreRun('stack esaurito', ins.pos);
          const nuovoFp = this.sp - f.size;
          if (nuovoFp < this.limiteDati) throw new ErroreRun('stack esaurito', ins.pos);
          ctrl.push({ pc, fp: this.fp, sp: this.sp });
          this.mem.fill(0, nuovoFp, this.sp);   // le variabili partono da zero a ogni chiamata
          this.fp = nuovoFp;
          this.sp = nuovoFp;
          for (let i = 0; i < f.params.length; i++) {
            const p = f.params[i];
            if (p.tipo.k === 'char') this.stc(this.fp + p.off, args[i], ins.pos);
            else this.sti(this.fp + p.off, args[i], ins.pos);
          }
          pc = f.pc;
          break;
        }
        case CALLX: throw new ErroreRun(`la funzione ${this.funzioni[ins.a].nome} è dichiarata ma non ha un corpo in questo programma`, ins.pos);
        case RET: {
          const r = st.pop()!;
          const fr = ctrl.pop()!;
          this.fp = fr.fp;
          this.sp = fr.sp;
          pc = fr.pc;
          st.push(r);
          break;
        }
        case SYS: {
          const args = st.splice(st.length - ins.b, ins.b);
          st.push(this.sistema(ins.nome!, args, ins.pos));
          break;
        }
        case ZERO: {
          const a = this.controlla(st.pop()!, ins.a, ins.pos);
          this.mem.fill(0, a, a + ins.a);
          break;
        }
        case HALT: return st.pop()!;
      }
    }
  }

  avvia(): EsitoInterprete {
    // Il controllo dei tipi garantisce main già, a meno che non lo si sia chiesto senza main (richiediMain falso).
    const main = this.albero.funzioni.get('main');
    if (!main) return { ...this.esito('errore', 0), errore: 'manca la funzione main' };
    if ((main.parametri ?? []).length > 0) return { ...this.esito('errore', 0), errore: 'main deve essere int main()' };
    try {
      this.prepara();
      this.compila();
      return this.esito('finito', this.esegui());
    } catch (e) {
      if (e instanceof Uscita) return this.esito('finito', e.codice);
      if (e instanceof TroppiPassi) return this.esito('troppi passi', 0);
      if (e instanceof ErroreRun) return { ...this.esito('errore', 0), errore: e.message, pos: e.pos ?? undefined };
      throw e;
    }
  }

  private esito(stato: EsitoInterprete['stato'], codice: number): EsitoInterprete {
    return { uscita: this.uscita, codice, passi: this.passi, stato };
  }
}

/** Esegue un programma già controllato. Non lancia: gli errori a runtime sono nell'esito. */
export function interpreta(a: AlberoTipato, opz: OpzioniInterprete = {}): EsitoInterprete {
  return new Macchina(a, opz).avvia();
}
