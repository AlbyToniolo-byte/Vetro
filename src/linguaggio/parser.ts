// Parser a discesa ricorsiva, con precedence climbing per i binari. Produce l'albero di lingua.ts
// con i campi «tipi» provvisori (INT): li riempie il controllo dei tipi.
import type { Albero, Dich, Diagnosi, Espr, Iniz, Istr, OpBin, Pos, Structs, Tipo } from '../contratti/lingua.ts';
import { CHAR, ErroreSorgente, INT, VOID, punt } from '../contratti/lingua.ts';
import { analizzaLessico } from './lexer.ts';
import type { Token } from './lexer.ts';
import { dimNota, layoutStruct, valutaCostante } from './tipi.ts';
import type { CtxCostante } from './tipi.ts';

type Blocco = Extract<Istr, { k: 'blocco' }>;
type Campo = { nome: string; tipo: Tipo; pos: Pos };

const PREC = new Map<string, number>([
  ['||', 1], ['&&', 2], ['|', 3], ['^', 4], ['&', 5], ['==', 6], ['!=', 6],
  ['<', 7], ['<=', 7], ['>', 7], ['>=', 7], ['<<', 8], ['>>', 8],
  ['+', 9], ['-', 9], ['*', 10], ['/', 10], ['%', 10],
]);
const ASSEGNA = new Map<string, OpBin | null>([
  ['=', null], ['+=', '+'], ['-=', '-'], ['*=', '*'], ['/=', '/'], ['%=', '%'], ['&=', '&'], ['|=', '|'],
  ['^=', '^'], ['<<=', '<<'], ['>>=', '>>'],
]);
const TIPI_INIZIO = new Set(['int', 'char', 'void', 'struct']);
const MAX_ERRORI = 20;

const posTra = (a: Pos, b: Pos): Pos => ({ riga: a.riga, col: a.col, inizio: a.inizio, fine: b.fine });

/** Dimensioni da destra a sinistra: `int m[2][3]` è array di 2 array di 3 int. */
function applicaDims(base: Tipo, ns: number[]): Tipo {
  let t = base;
  for (let j = ns.length - 1; j >= 0; j--) t = { k: 'array', di: t, n: ns[j] };
  return t;
}

class Parser {
  private readonly toks: Token[];
  private i = 0;
  private nodi = 0;
  private tanti = false;
  readonly diagnosi: Diagnosi[] = [];
  private readonly costanti = new Map<string, number>();
  private readonly structs: Structs = new Map();   // solo per sizeof(struct S) nelle costanti

  constructor(toks: Token[]) { this.toks = toks; }

  private get t(): Token { return this.toks[this.i]; }
  private peek(n: number): Token { return this.toks[Math.min(this.i + n, this.toks.length - 1)]; }
  private is(s: string): boolean {
    const t = this.t;
    return (t.k === 'simbolo' || t.k === 'chiave') && t.testo === s;
  }
  private avanza(): Token {
    const t = this.t;
    if (t.k !== 'fine') this.i++;
    return t;
  }
  private ultimo(): Token { return this.toks[Math.max(this.i - 1, 0)]; }
  /** Posizione subito dopo l'ultimo token: dove manca un ; */
  private fineUltimo(): Pos {
    const p = this.ultimo().pos;
    return { riga: p.riga, col: p.col + (p.fine - p.inizio), inizio: p.fine, fine: p.fine };
  }
  private descrivi(): string { return this.t.k === 'fine' ? 'la fine del file' : `"${this.t.testo}"`; }
  private errore(messaggio: string, pos: Pos = this.t.pos, suggerimento?: string): ErroreSorgente {
    return new ErroreSorgente([{ messaggio, pos, suggerimento }]);
  }
  private attendi(s: string): Token {
    if (this.is(s)) return this.avanza();
    throw this.errore(`manca "${s}": ho trovato ${this.descrivi()}`);
  }
  /** Il ; mancante si segnala DOPO l'ultimo token, dove l'utente lo deve scrivere. */
  private puntoVirgola(contesto: string): Token {
    if (this.is(';')) return this.avanza();
    throw this.errore(`manca il punto e virgola ${contesto}`, this.fineUltimo());
  }
  private identificatore(): Token {
    if (this.t.k === 'id') return this.avanza();
    throw this.errore(`manca un nome: ho trovato ${this.descrivi()}`);
  }
  private nuovoId(): number { return ++this.nodi; }
  private ctx(): CtxCostante {
    return { costante: (n: string) => this.costanti.get(n), structs: this.structs };
  }
  private costante(e: Espr): number { return valutaCostante(e, this.ctx()); }

  /** Registra gli errori del ramo fallito. Oltre il massimo si smette: il chiamante propaga il segnale. */
  private registra(e: unknown): void {
    if (this.tanti || !(e instanceof ErroreSorgente)) throw e;
    this.diagnosi.push(...e.diagnosi);
    if (this.diagnosi.length >= MAX_ERRORI) {
      this.tanti = true;
      throw e;
    }
  }

  /**
   * Recupero: salta a ; o al } che chiude il blocco. Nei blocchi il } non si consuma (lo chiude il blocco);
   * fuori, un } isolato si consuma per non ripetere l'errore all'infinito.
   */
  private sincronizza(inBlocco: boolean): void {
    let prof = 0;
    while (this.t.k !== 'fine') {
      if (this.is('{')) prof++;
      else if (this.is('}')) {
        if (prof === 0) {
          if (!inBlocco) this.avanza();
          return;
        }
        prof--;
        if (prof === 0) { this.avanza(); return; }
      } else if (this.is(';') && prof === 0) { this.avanza(); return; }
      this.avanza();
    }
  }

  // ----- tipi -----

  private tipoBase(): Tipo {
    if (this.is('int')) { this.avanza(); return INT; }
    if (this.is('char')) { this.avanza(); return CHAR; }
    if (this.is('void')) { this.avanza(); return VOID; }
    if (this.is('struct')) { this.avanza(); return { k: 'struct', nome: this.identificatore().testo }; }
    throw this.errore(`manca un tipo: ho trovato ${this.descrivi()}`);
  }
  private stelle(t: Tipo): Tipo {
    let r = t;
    while (this.is('*')) { this.avanza(); r = punt(r); }
    return r;
  }
  private tipo(): Tipo { return this.stelle(this.tipoBase()); }
  private isTipoInizio(): boolean {
    return this.t.k === 'chiave' && TIPI_INIZIO.has(this.t.testo);
  }

  /** Dimensioni `[expr]` o `[]`; `null` per la dimensione lasciata vuota. */
  private dimensioni(): (number | null)[] {
    const dims: (number | null)[] = [];
    while (this.is('[')) {
      this.avanza();
      if (this.is(']')) dims.push(null);
      else {
        const e = this.espressione();
        const n = this.costante(e);
        if (n <= 0) throw this.errore('dimensione di array <= 0', e.pos);
        dims.push(n);
      }
      this.attendi(']');
    }
    return dims;
  }

  /** Il tipo di una dichiarazione con le sue dimensioni; `[]` si ricava dall'inizializzatore. */
  private completaTipo(base: Tipo, dims: (number | null)[], iniz: Iniz | null, nome: Token): Tipo {
    if (dims.length === 0) return base;
    if (dims.every(d => d !== null)) return applicaDims(base, dims as number[]);
    if (dims.length === 1 && iniz) {
      let n: number;
      if (iniz.k === 'lista') n = iniz.valori.length;
      else if (iniz.k === 'testo') n = iniz.valore.length + 1;
      else throw this.errore(`un array senza dimensione si inizializza con { … } o con una stringa`, iniz.pos);
      if (n === 0) throw this.errore('dimensione di array <= 0', iniz.pos);
      return applicaDims(base, [n]);
    }
    throw this.errore(`dimensione mancante per "${nome.testo}"`, nome.pos);
  }

  /** Dichiaratori separati da virgola: il tipo base è senza stelle, ogni dichiaratore aggiunge le sue. */
  private dichiarazioni(inizio: Token, base: Tipo): { nome: string; tipo: Tipo; iniz: Iniz | null; pos: Pos }[] {
    const out: { nome: string; tipo: Tipo; iniz: Iniz | null; pos: Pos }[] = [];
    for (;;) {
      const t0 = this.stelle(base);
      const nome = this.identificatore();
      const dims = this.dimensioni();
      let iniz: Iniz | null = null;
      if (this.is('=')) { this.avanza(); iniz = this.inizializzatore(); }
      const tipo = this.completaTipo(t0, dims, iniz, nome);
      out.push({ nome: nome.testo, tipo, iniz, pos: posTra(inizio.pos, this.ultimo().pos) });
      if (!this.is(',')) break;
      this.avanza();
    }
    return out;
  }

  private inizializzatore(): Iniz {
    if (!this.is('{')) return this.assegnazione();
    const a = this.avanza();
    const valori: Espr[] = [];
    while (!this.is('}')) {
      valori.push(this.assegnazione());
      if (!this.is(',')) break;
      this.avanza();
    }
    const z = this.attendi('}');
    return { k: 'lista', id: this.nuovoId(), pos: posTra(a.pos, z.pos), valori };
  }

  // ----- dichiarazioni -----

  programma(): Dich[] {
    const out: Dich[] = [];
    while (this.t.k !== 'fine') {
      try {
        out.push(...this.dichiarazioneGlobale());
      } catch (e) {
        this.registra(e);
        this.sincronizza(false);
      }
    }
    return out;
  }

  private dichiarazioneGlobale(): Dich[] {
    const inizio = this.t;
    if (this.is('const')) {
      this.avanza();
      this.attendi('int');
      const nome = this.identificatore().testo;
      this.attendi('=');
      const valore = this.costante(this.espressione());
      this.puntoVirgola('dopo la costante');
      this.costanti.set(nome, valore);
      return [{ k: 'costante', id: this.nuovoId(), pos: posTra(inizio.pos, this.ultimo().pos), nome, valore }];
    }
    if (this.is('struct') && this.peek(1).k === 'id' && this.peek(2).testo === '{') return [this.strutturaDecl()];
    if (this.eFunzione()) return [this.funzione()];
    const base = this.tipoBase();
    const decl = this.dichiarazioni(inizio, base);
    this.puntoVirgola('dopo la dichiarazione');
    return decl.map((d): Dich => ({ k: 'globale', id: this.nuovoId(), pos: d.pos, nome: d.nome, tipo: d.tipo, iniz: d.iniz, simbolo: null }));
  }

  /** Guarda avanti senza consumare: tipo, stelle, nome, poi '(' ? */
  private eFunzione(): boolean {
    let j = this.i + (this.toks[this.i].testo === 'struct' ? 2 : 1);
    while (this.toks[j].testo === '*') j++;
    return this.toks[j].k === 'id' && this.toks[j + 1]?.testo === '(';
  }

  private strutturaDecl(): Dich {
    const inizio = this.avanza();
    const nome = this.identificatore();
    this.attendi('{');
    const campi: Campo[] = [];
    while (!this.is('}') && this.t.k !== 'fine') {
      try {
        const ini = this.t;
        const t0 = this.tipo();
        const nc = this.identificatore();
        const dims = this.dimensioni();
        if (dims.some(d => d === null)) throw this.errore(`dimensione mancante per il campo "${nc.testo}"`, nc.pos);
        const tipo = applicaDims(t0, dims as number[]);
        this.puntoVirgola('dopo il campo');
        campi.push({ nome: nc.testo, tipo, pos: posTra(ini.pos, this.ultimo().pos) });
      } catch (e) {
        this.registra(e);
        this.sincronizza(true);
      }
    }
    this.attendi('}');
    this.puntoVirgola('dopo la struct');
    // Il layout serve al parser solo per sizeof nelle costanti: se la struct non è ancora completa, lo dirà il controllo dei tipi.
    if (campi.length > 0 && campi.every(c => dimNota(c.tipo, this.structs))) {
      this.structs.set(nome.testo, layoutStruct(nome.testo, campi, this.structs));
    }
    return { k: 'struct', id: this.nuovoId(), pos: posTra(inizio.pos, this.ultimo().pos), nome: nome.testo, campi };
  }

  private funzione(): Dich {
    const inizio = this.t;
    const ritorno = this.tipo();
    const nome = this.identificatore();
    this.attendi('(');
    const parametri: { nome: string; tipo: Tipo; pos: Pos; simbolo: null }[] = [];
    if (this.is('void') && this.peek(1).testo === ')') this.avanza();
    else if (!this.is(')')) {
      for (;;) {
        const ini = this.t;
        const t0 = this.tipo();
        if (t0.k === 'void') throw this.errore('un parametro non può essere void', ini.pos);
        const np = this.identificatore();
        const dims = this.dimensioni();
        if (dims.slice(1).some(d => d === null)) throw this.errore(`dimensione mancante per "${np.testo}"`, np.pos);
        // Il parametro array diventa puntatore al suo elemento: la prima dimensione non conta.
        const tipo = dims.length > 0 ? punt(applicaDims(t0, dims.slice(1) as number[])) : t0;
        parametri.push({ nome: np.testo, tipo, pos: posTra(ini.pos, this.ultimo().pos), simbolo: null });
        if (!this.is(',')) break;
        this.avanza();
      }
    }
    this.attendi(')');
    if (this.is(';')) {
      this.avanza();
      return { k: 'funzione', id: this.nuovoId(), pos: posTra(inizio.pos, this.ultimo().pos), nome: nome.testo, ritorno, parametri, corpo: null };
    }
    const corpo = this.blocco();
    return { k: 'funzione', id: this.nuovoId(), pos: posTra(inizio.pos, this.ultimo().pos), nome: nome.testo, ritorno, parametri, corpo };
  }

  // ----- istruzioni -----

  private blocco(): Blocco {
    const a = this.attendi('{');
    const corpo: Istr[] = [];
    while (!this.is('}') && this.t.k !== 'fine') {
      try {
        corpo.push(...this.elementoBlocco());
      } catch (e) {
        this.registra(e);
        this.sincronizza(true);
      }
    }
    const z = this.attendi('}');
    return { k: 'blocco', id: this.nuovoId(), pos: posTra(a.pos, z.pos), corpo };
  }

  private elementoBlocco(): Istr[] {
    if (this.is('const')) throw this.errore('const è ammesso solo fuori dalle funzioni');
    if (this.isTipoInizio()) {
      const r = this.dichiarazioneLocale();
      this.puntoVirgola('dopo la dichiarazione');
      return r;
    }
    return [this.istruzione()];
  }

  private dichiarazioneLocale(): Istr[] {
    const inizio = this.t;
    const base = this.tipoBase();
    return this.dichiarazioni(inizio, base).map((d): Istr => ({ k: 'dichiara', id: this.nuovoId(), pos: d.pos, nome: d.nome, tipo: d.tipo, iniz: d.iniz, simbolo: null }));
  }

  private istruzione(): Istr {
    const t = this.t;
    if (this.is('{')) return this.blocco();
    if (this.is('if')) {
      this.avanza();
      this.attendi('(');
      const cond = this.espressione();
      this.attendi(')');
      const allora = this.istruzione();
      let altrimenti: Istr | null = null;
      if (this.is('else')) { this.avanza(); altrimenti = this.istruzione(); }
      return { k: 'se', id: this.nuovoId(), pos: posTra(t.pos, this.ultimo().pos), cond, allora, altrimenti };
    }
    if (this.is('while')) {
      this.avanza();
      this.attendi('(');
      const cond = this.espressione();
      this.attendi(')');
      const corpo = this.istruzione();
      return { k: 'mentre', id: this.nuovoId(), pos: posTra(t.pos, this.ultimo().pos), cond, corpo };
    }
    if (this.is('do')) {
      this.avanza();
      const corpo = this.istruzione();
      this.attendi('while');
      this.attendi('(');
      const cond = this.espressione();
      this.attendi(')');
      this.puntoVirgola('dopo il do-while');
      return { k: 'fai', id: this.nuovoId(), pos: posTra(t.pos, this.ultimo().pos), corpo, cond };
    }
    if (this.is('for')) {
      this.avanza();
      this.attendi('(');
      let iniz: Istr[] = [];
      if (this.is(';')) this.avanza();
      else if (this.isTipoInizio()) { iniz = this.dichiarazioneLocale(); this.attendi(';'); }
      else {
        const e = this.espressione();
        iniz = [{ k: 'espr', id: this.nuovoId(), pos: e.pos, espr: e }];
        this.attendi(';');
      }
      const cond = this.is(';') ? null : this.espressione();
      this.attendi(';');
      const passo = this.is(')') ? null : this.espressione();
      this.attendi(')');
      const corpo = this.istruzione();
      return { k: 'per', id: this.nuovoId(), pos: posTra(t.pos, this.ultimo().pos), iniz, cond, passo, corpo };
    }
    if (this.is('return')) {
      this.avanza();
      const valore = this.is(';') ? null : this.espressione();
      this.puntoVirgola('dopo il return');
      return { k: 'ritorna', id: this.nuovoId(), pos: posTra(t.pos, this.ultimo().pos), valore };
    }
    if (this.is('break') || this.is('continue')) {
      this.avanza();
      this.puntoVirgola(`dopo ${t.testo}`);
      const pos = posTra(t.pos, this.ultimo().pos);
      return t.testo === 'break' ? { k: 'interrompi', id: this.nuovoId(), pos } : { k: 'continua', id: this.nuovoId(), pos };
    }
    if (this.is(';')) {
      this.avanza();
      return { k: 'vuota', id: this.nuovoId(), pos: t.pos };
    }
    if (this.isTipoInizio()) throw this.errore('una dichiarazione non è ammessa qui, senza un blocco { }');
    const e = this.espressione();
    this.puntoVirgola("dopo l'espressione");
    return { k: 'espr', id: this.nuovoId(), pos: posTra(t.pos, this.ultimo().pos), espr: e };
  }

  // ----- espressioni -----

  espressione(): Espr { return this.assegnazione(); }

  private assegnazione(): Espr {
    const sin = this.condizionale();
    const op = this.t;
    if (op.k === 'simbolo' && ASSEGNA.has(op.testo)) {
      this.avanza();
      const des = this.assegnazione();
      return { k: 'assegna', id: this.nuovoId(), pos: posTra(sin.pos, des.pos), tipo: INT, op: ASSEGNA.get(op.testo)!, sin, des };
    }
    return sin;
  }

  private condizionale(): Espr {
    const c = this.binario(1);
    if (!this.is('?')) return c;
    this.avanza();
    const si = this.espressione();
    this.attendi(':');
    const no = this.condizionale();
    return { k: 'condiz', id: this.nuovoId(), pos: posTra(c.pos, no.pos), tipo: INT, cond: c, si, no };
  }

  private binario(minimo: number): Espr {
    let sx = this.unario();
    for (;;) {
      const op = this.t;
      const p = op.k === 'simbolo' ? PREC.get(op.testo) : undefined;
      if (p === undefined || p < minimo) return sx;
      this.avanza();
      const dx = this.binario(p + 1);   // a sinistra: stessa precedenza non si sale
      const pos = posTra(sx.pos, dx.pos);
      if (op.testo === '&&' || op.testo === '||') {
        sx = { k: 'logico', id: this.nuovoId(), pos, tipo: INT, op: op.testo === '&&' ? '&&' : '||', a: sx, b: dx };
      } else {
        sx = { k: 'binario', id: this.nuovoId(), pos, tipo: INT, op: op.testo as OpBin, a: sx, b: dx };
      }
    }
  }

  private unario(): Espr {
    const t = this.t;
    if (t.k === 'simbolo' && (t.testo === '-' || t.testo === '!' || t.testo === '~' || t.testo === '*' || t.testo === '&')) {
      this.avanza();
      const su = this.unario();
      return { k: 'unario', id: this.nuovoId(), pos: posTra(t.pos, su.pos), tipo: INT, op: t.testo, su };
    }
    // Il + unario non cambia valore: si scarta, come in C.
    if (this.is('+')) { this.avanza(); return this.unario(); }
    if (this.is('++') || this.is('--')) {
      this.avanza();
      const su = this.unario();
      return { k: 'passo', id: this.nuovoId(), pos: posTra(t.pos, su.pos), tipo: INT, op: t.testo === '++' ? '++' : '--', prefisso: true, su };
    }
    if (this.is('(') && this.peek(1).k === 'chiave' && TIPI_INIZIO.has(this.peek(1).testo)) {
      this.avanza();
      const tt = this.tipo();
      this.attendi(')');
      const su = this.unario();
      return { k: 'cast', id: this.nuovoId(), pos: posTra(t.pos, su.pos), tipo: tt, su };
    }
    if (this.is('sizeof')) {
      this.avanza();
      this.attendi('(');
      const di = this.tipo();
      const z = this.attendi(')');
      return { k: 'sizeof', id: this.nuovoId(), pos: posTra(t.pos, z.pos), tipo: INT, di, valore: 0 };
    }
    return this.postfisso();
  }

  private postfisso(): Espr {
    let e = this.primario();
    for (;;) {
      if (this.is('[')) {
        this.avanza();
        const indice = this.espressione();
        const z = this.attendi(']');
        e = { k: 'indice', id: this.nuovoId(), pos: posTra(e.pos, z.pos), tipo: INT, base: e, indice };
      } else if (this.is('.') || this.is('->')) {
        const freccia = this.avanza().testo === '->';
        const nome = this.identificatore();
        e = { k: 'campo', id: this.nuovoId(), pos: posTra(e.pos, nome.pos), tipo: INT, base: e, nome: nome.testo, freccia, offset: 0 };
      } else if (this.is('++') || this.is('--')) {
        const z = this.avanza();
        e = { k: 'passo', id: this.nuovoId(), pos: posTra(e.pos, z.pos), tipo: INT, op: z.testo === '++' ? '++' : '--', prefisso: false, su: e };
      } else if (this.is('(')) {
        if (e.k !== 'nome') throw this.errore('le funzioni non sono valori: si chiamano solo per nome', e.pos);
        this.avanza();
        const args: Espr[] = [];
        while (!this.is(')')) {
          args.push(this.assegnazione());
          if (!this.is(',')) break;
          this.avanza();
        }
        const z = this.attendi(')');
        e = { k: 'chiama', id: this.nuovoId(), pos: posTra(e.pos, z.pos), tipo: INT, nome: e.nome, args, simbolo: null };
      } else return e;
    }
  }

  private primario(): Espr {
    const t = this.t;
    if (t.k === 'num') {
      this.avanza();
      return { k: 'numero', id: this.nuovoId(), pos: t.pos, tipo: INT, valore: t.valore as number };
    }
    if (t.k === 'car') {
      this.avanza();
      return { k: 'numero', id: this.nuovoId(), pos: t.pos, tipo: INT, valore: t.valore as number };
    }
    if (t.k === 'testo') {
      // Stringhe adiacenti si concatenano, come in C.
      let v = '';
      while (this.t.k === 'testo') v += this.avanza().valore as string;
      return { k: 'testo', id: this.nuovoId(), pos: posTra(t.pos, this.ultimo().pos), tipo: INT, valore: v };
    }
    if (t.k === 'id') {
      this.avanza();
      if (t.testo === 'NULL') return { k: 'numero', id: this.nuovoId(), pos: t.pos, tipo: INT, valore: 0 };
      return { k: 'nome', id: this.nuovoId(), pos: t.pos, tipo: INT, nome: t.testo, simbolo: null };
    }
    if (this.is('(')) {
      this.avanza();
      const e = this.espressione();
      this.attendi(')');
      return e;   // (a) è il nodo interno: le parentesi non lasciano traccia
    }
    throw this.errore(`manca un'espressione: ho trovato ${this.descrivi()}`);
  }
}

/**
 * Analizza il sorgente. Lancia ErroreSorgente con TUTTI gli errori di lessico e sintassi (al più 20),
 * in ordine di posizione. Il recupero evita cascate: dopo un errore si riprende dal ; o dal }.
 */
export function analizza(sorgente: string): Albero {
  const { token, diagnosi: lessico } = analizzaLessico(sorgente);
  const p = new Parser(token);
  let dichiarazioni: Dich[] = [];
  try {
    dichiarazioni = p.programma();
  } catch (e) {
    if (!(e instanceof ErroreSorgente)) throw e;   // già registrato dal recupero
  }
  const tutti = [...lessico, ...p.diagnosi].sort((a, b) => a.pos.inizio - b.pos.inizio).slice(0, MAX_ERRORI);
  if (tutti.length > 0) throw new ErroreSorgente(tutti);
  return { dichiarazioni };
}
