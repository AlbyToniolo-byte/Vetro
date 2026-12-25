// Controllo dei tipi di Vetro. Annota l'albero sul posto (campi «tipi») e raccoglie TUTTI gli errori.
// Per evitare cascate, un'espressione sbagliata ha tipo `null` («già segnalata») e chi la usa tace.
import type { AlberoTipato, Campo, Diagnosi, Dich, Espr, Albero, InfoStruct, Iniz, Istr, OpBin, Pos, Simbolo, Structs, Tipo } from '../contratti/lingua.ts';
import { CHAR, ErroreSorgente, INT, VOID, allinTipo, decadi, dimTipo, punt, testoTipo, tipoUguale } from '../contratti/lingua.ts';
import { CHIAMATA_PER_NOME, CHIAMATE } from '../contratti/sistema.ts';

export interface OpzioniTipi { richiediMain?: boolean }
/** Come leggere le costanti: il parser le conosce per le dimensioni, il controllo dei tipi per i nomi in scope. */
export interface CtxCostante { costante(nome: string): number | undefined; structs: Structs }

/**
 * Aritmetica sugli int a 32 bit con segno. Sta qui e non nell'interprete perché la usano anche le costanti:
 * così il controllo e l'oracolo applicano le stesse regole (x/0 = -1, x%0 = x, MIN/-1 = MIN).
 */
export function opIntera(op: OpBin, a: number, b: number): number {
  switch (op) {
    case '+': return (a + b) | 0;
    case '-': return (a - b) | 0;
    case '*': return Math.imul(a, b);
    // (a/b)|0 è esatto: il quoziente vero dista almeno 1/|b| dall'intero più vicino, più dell'errore di arrotondamento.
    case '/': return b === 0 ? -1 : (a / b) | 0;
    case '%': return b === 0 ? a : (a % b) | 0;
    case '&': return a & b;
    case '|': return a | b;
    case '^': return a ^ b;
    case '<<': return a << b;   // JS usa i 5 bit bassi del conteggio, come vuole il contratto
    case '>>': return a >> b;   // aritmetico
    case '<': return a < b ? 1 : 0;
    case '<=': return a <= b ? 1 : 0;
    case '>': return a > b ? 1 : 0;
    case '>=': return a >= b ? 1 : 0;
    case '==': return a === b ? 1 : 0;
    case '!=': return a !== b ? 1 : 0;
  }
}

const alinea = (x: number, a: number): number => Math.ceil(x / a) * a;

/** Layout C naturale: ogni campo sta al suo allineamento, la struct al massimo degli allineamenti. */
export function layoutStruct(nome: string, campi: { nome: string; tipo: Tipo }[], structs: Structs): InfoStruct {
  let off = 0, allin = 1;
  const out: Campo[] = [];
  for (const c of campi) {
    const a = allinTipo(c.tipo, structs);
    off = alinea(off, a);
    out.push({ nome: c.nome, tipo: c.tipo, offset: off });
    off += dimTipo(c.tipo, structs);
    allin = Math.max(allin, a);
  }
  return { nome, campi: out, dim: alinea(off, allin), allin };
}

/** Vero se il tipo ha una dimensione nota: void no, struct solo se già nota, puntatori sempre. */
export function dimNota(t: Tipo, structs: Structs): boolean {
  switch (t.k) {
    case 'void': return false;
    case 'array': return dimNota(t.di, structs);
    case 'struct': return structs.has(t.nome);
    default: return true;
  }
}

function errCost(pos: Pos, messaggio: string): ErroreSorgente {
  return new ErroreSorgente([{ messaggio, pos }]);
}

/** Valuta un'espressione intera costante. Lancia ErroreSorgente se non lo è. */
export function valutaCostante(e: Espr, ctx: CtxCostante): number {
  switch (e.k) {
    case 'numero': return e.valore;
    case 'nome': {
      const v = ctx.costante(e.nome);
      if (v === undefined) throw errCost(e.pos, `"${e.nome}" non è una costante`);
      return v;
    }
    case 'sizeof':
      if (!dimNota(e.di, ctx.structs)) throw errCost(e.pos, `sizeof di ${testoTipo(e.di)}: il tipo non ha una dimensione`);
      return dimTipo(e.di, ctx.structs);
    case 'cast': {
      const v = valutaCostante(e.su, ctx);
      if (e.tipo.k === 'int') return v | 0;
      if (e.tipo.k === 'char') return v & 255;
      throw errCost(e.pos, 'in una costante il cast è ammesso solo a int o char');
    }
    case 'unario': {
      if (e.op === '*' || e.op === '&') throw errCost(e.pos, 'questa espressione non è una costante');
      const v = valutaCostante(e.su, ctx);
      return e.op === '-' ? (-v) | 0 : e.op === '~' ? ~v : v === 0 ? 1 : 0;
    }
    case 'binario': {
      const a = valutaCostante(e.a, ctx), b = valutaCostante(e.b, ctx);
      if ((e.op === '/' || e.op === '%') && b === 0) throw errCost(e.pos, 'divisione per zero in una costante');
      return opIntera(e.op, a, b);
    }
    case 'logico': {
      const a = valutaCostante(e.a, ctx), b = valutaCostante(e.b, ctx);
      return e.op === '&&' ? (a !== 0 && b !== 0 ? 1 : 0) : (a !== 0 || b !== 0 ? 1 : 0);
    }
    case 'condiz': {
      const c = valutaCostante(e.cond, ctx), s = valutaCostante(e.si, ctx), n = valutaCostante(e.no, ctx);
      return c !== 0 ? s : n;
    }
    default:
      throw errCost(e.pos, 'questa espressione non è una costante intera');
  }
}

// ---------------------------------------------------------------------------------------------
// Controllore. Tre passate: struct (layout), firme delle funzioni (così si chiamano prima della
// definizione), poi controllo in ordine di sorgente (le variabili devono essere dichiarate prima d'uso).

const SCALARI = new Set(['int', 'char', 'punt']);
const CONFRONTI = new Set<OpBin>(['<', '<=', '>', '>=', '==', '!=']);

function baseStruct(t: Tipo): string | null {
  let x = t;
  while (x.k === 'array') x = x.di;
  return x.k === 'struct' ? x.nome : null;
}

function baseVoid(t: Tipo): boolean {
  let x = t;
  while (x.k === 'array') x = x.di;
  return x.k === 'void';
}

function distanza(a: string, b: string): number {
  let prec = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prec[j] + 1, cur[j - 1] + 1, prec[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prec = cur;
  }
  return prec[b.length];
}

/** Il nome più vicino (distanza <= 2) per «forse intendevi …». */
function suggerisci(nome: string, candidati: Iterable<string>): string | undefined {
  let migliore: string | undefined, dist = 3;
  for (const c of candidati) {
    if (c === nome) continue;
    const d = distanza(nome, c);
    if (d < dist) { dist = d; migliore = c; }
  }
  return migliore === undefined ? undefined : `forse intendevi "${migliore}"?`;
}

const POS_FILE: Pos = { riga: 1, col: 1, inizio: 0, fine: 0 };

class Controllore {
  readonly diag: Diagnosi[] = [];
  readonly structs: Structs = new Map();
  readonly globali = new Map<string, Simbolo>();     // variabili e costanti del file
  readonly funzioni = new Map<string, Simbolo>();
  readonly listaGlobali: Simbolo[] = [];
  private readonly dichStruct = new Map<string, Extract<Dich, { k: 'struct' }>>();
  private readonly definite = new Set<string>();
  private readonly sistema = new Map<string, Simbolo>();
  private scope: Map<string, Simbolo>[] = [];
  private ritorno: Tipo | null = null;
  private cicli = 0;
  private prossimoId = 1;

  private err(messaggio: string, pos: Pos, suggerimento?: string): void {
    this.diag.push({ messaggio, pos, suggerimento });
  }

  private simbolo(nome: string, genere: Simbolo['genere'], tipo: Tipo, pos: Pos | null, extra: Partial<Simbolo> = {}): Simbolo {
    return { id: this.prossimoId++, nome, genere, tipo, indirizzoPreso: tipo.k === 'array' || tipo.k === 'struct', pos, ...extra };
  }

  private ctxCost(): CtxCostante {
    return {
      costante: (nome: string) => {
        const s = this.cerca(nome);
        return s?.genere === 'costante' ? s.valore : undefined;
      },
      structs: this.structs,
    };
  }

  /** Il valore se `e` è una costante intera, altrimenti null. */
  private costanteOpz(e: Espr): number | null {
    try {
      return valutaCostante(e, this.ctxCost());
    } catch (x) {
      if (x instanceof ErroreSorgente) return null;
      throw x;
    }
  }

  private zeroCost(e: Espr): boolean { return this.costanteOpz(e) === 0; }

  private cerca(nome: string): Simbolo | undefined {
    for (let i = this.scope.length - 1; i >= 0; i--) {
      const s = this.scope[i].get(nome);
      if (s) return s;
    }
    return this.globali.get(nome);
  }

  private nomiVisibili(): string[] {
    const out = [...this.globali.keys(), ...this.funzioni.keys()];
    for (const ambito of this.scope) out.push(...ambito.keys());
    return out;
  }

  // ----- tipi -----

  /** Verifica che i tipi struct nominati esistano. I puntatori a struct non ancora definite sono ammessi purché esistano. */
  private tipoValido(t: Tipo, pos: Pos): boolean {
    switch (t.k) {
      case 'struct':
        if (!this.dichStruct.has(t.nome)) {
          this.err(`struct ${t.nome} non dichiarata`, pos, `dichiara prima la struct: struct ${t.nome} { ... };`);
          return false;
        }
        return true;
      case 'punt': return this.tipoValido(t.a, pos);
      case 'array': return this.tipoValido(t.di, pos);
      default: return true;
    }
  }

  private tipoVariabile(t: Tipo, pos: Pos, nome: string): boolean {
    if (baseVoid(t)) {
      this.err(`la variabile ${nome} non può essere void`, pos, 'per un valore usa int o char; per una generica usa void*');
      return false;
    }
    return this.tipoValido(t, pos);
  }

  private intero(t: Tipo): boolean {
    const d = decadi(t);
    return d.k === 'int' || d.k === 'char';
  }

  private scalare(t: Tipo): boolean { return SCALARI.has(decadi(t).k); }

  private indirizzabile(e: Espr): boolean {
    switch (e.k) {
      case 'nome': return e.simbolo !== null && (e.simbolo.genere === 'locale' || e.simbolo.genere === 'parametro' || e.simbolo.genere === 'globale');
      case 'unario': return e.op === '*';
      case 'indice': case 'campo': return true;
      default: return false;
    }
  }

  /** Regole di assegnazione (anche per argomenti e return). Il puntatore accetta solo 0 come costante. */
  private assegnabile(to: Tipo, nodo: Espr, from: Tipo): boolean {
    const f = decadi(from);
    if (to.k === 'int' || to.k === 'char') return this.intero(f);
    if (to.k === 'punt') {
      if (f.k === 'punt') return tipoUguale(to, f);
      return this.intero(f) && this.zeroCost(nodo);
    }
    return false;
  }

  private errAssegna(to: Tipo, from: Tipo, pos: Pos): void {
    const da = testoTipo(decadi(from)), a = testoTipo(to);
    if (from.k === 'void') { this.err('non si può usare un valore void', pos); return; }
    if (from.k === 'struct' || to.k === 'struct') {
      this.err(`non si assegnano struct per valore (${testoTipo(from)} a ${a})`, pos, 'usa un puntatore alla struct, per esempio &s o p->campo');
      return;
    }
    if (to.k === 'array') { this.err(`non si assegna un array (${a})`, pos); return; }
    this.err(`non posso assegnare ${da} a ${a}`, pos, `aggiungi un cast: (${a})…`);
  }

  private puntatoreAritmetico(p: Tipo & { k: 'punt' }, pos: Pos): Tipo | null {
    if (p.a.k === 'void') {
      this.err("aritmetica su void*: non si sa quanto avanza", pos, 'converti prima il puntatore, per esempio (char*)p');
      return null;
    }
    return p;
  }

  // ----- strutture -----

  private calcolaStruct(nome: string, stato: Map<string, 'in' | 'ok'>): void {
    if (this.structs.has(nome) || stato.get(nome) === 'in') return;
    const d = this.dichStruct.get(nome);
    if (!d) return;
    stato.set(nome, 'in');
    let ok = d.campi.length > 0;
    if (!ok) this.err(`struct ${nome} senza campi`, d.pos);
    for (const c of d.campi) {
      if (baseVoid(c.tipo)) { this.err(`il campo ${c.nome} non può essere void`, c.pos); ok = false; continue; }
      const dep = baseStruct(c.tipo);
      if (dep !== null) {
        if (stato.get(dep) === 'in') {
          this.err(`struct ${nome} contiene se stessa: usa un puntatore (struct ${nome}*)`, c.pos);
          ok = false;
          continue;
        }
        this.calcolaStruct(dep, stato);
        if (!this.structs.has(dep)) ok = false;
      }
      if (!this.tipoValido(c.tipo, c.pos)) ok = false;
    }
    // Se qualcosa non va la struct resta con dimensione 0: l'errore è già segnalato e così nessun passo crolla.
    this.structs.set(nome, ok ? layoutStruct(nome, d.campi, this.structs) : { nome, campi: [], dim: 0, allin: 1 });
    stato.set(nome, 'ok');
  }

  // ----- passate -----

  controlla(decls: Dich[], richiediMain: boolean): void {
    for (const d of decls) {
      if (d.k !== 'struct') continue;
      if (this.dichStruct.has(d.nome)) this.err(`struct ${d.nome} già dichiarata`, d.pos);
      else this.dichStruct.set(d.nome, d);
    }
    const stato = new Map<string, 'in' | 'ok'>();
    for (const nome of this.dichStruct.keys()) this.calcolaStruct(nome, stato);

    for (const d of decls) {
      if (d.k === 'funzione' && !CHIAMATA_PER_NOME.has(d.nome) && !this.funzioni.has(d.nome)) {
        this.funzioni.set(d.nome, this.simbolo(d.nome, 'funzione', d.ritorno, d.pos, { parametri: d.parametri.map(p => p.tipo) }));
      }
    }

    for (const d of decls) {
      switch (d.k) {
        case 'struct': break;
        case 'costante': {
          if (this.globali.has(d.nome) || this.funzioni.has(d.nome)) this.err(`"${d.nome}" è già dichiarato`, d.pos);
          else this.globali.set(d.nome, this.simbolo(d.nome, 'costante', INT, d.pos, { valore: d.valore }));
          break;
        }
        case 'globale': {
          const ok = this.tipoVariabile(d.tipo, d.pos, d.nome);
          if (this.globali.has(d.nome) || this.funzioni.has(d.nome)) this.err(`"${d.nome}" è già dichiarato`, d.pos);
          const sim = this.simbolo(d.nome, 'globale', d.tipo, d.pos);
          d.simbolo = sim;
          if (!this.globali.has(d.nome) && !this.funzioni.has(d.nome)) {
            this.globali.set(d.nome, sim);
            this.listaGlobali.push(sim);
          }
          if (ok) this.inizGlobale(d.tipo, d.iniz, d.pos);
          break;
        }
        case 'funzione': this.funzione(d); break;
      }
    }

    if (richiediMain) {
      const m = this.funzioni.get('main');
      if (!m || !this.definite.has('main')) this.err('manca la funzione main: scrivi int main()', POS_FILE);
      else if (m.tipo.k !== 'int' || (m.parametri ?? []).length > 0) this.err('main deve essere int main()', m.pos ?? POS_FILE);
    }
  }

  private funzione(d: Extract<Dich, { k: 'funzione' }>): void {
    if (CHIAMATA_PER_NOME.has(d.nome)) {
      this.err(`"${d.nome}" è una chiamata di sistema e non si può ridefinire`, d.pos);
      return;
    }
    const sim = this.funzioni.get(d.nome)!;
    const uguale = sim.tipo.k === d.ritorno.k && tipoUguale(sim.tipo, d.ritorno) &&
      (sim.parametri ?? []).length === d.parametri.length &&
      d.parametri.every((p, i) => tipoUguale(sim.parametri![i], p.tipo));
    if (!uguale) this.err(`la funzione ${d.nome} ha una firma diversa da quella dichiarata alla riga ${sim.pos?.riga ?? '?'}`, d.pos);
    if (d.corpo) {
      if (this.definite.has(d.nome)) this.err(`la funzione ${d.nome} è già definita`, d.pos);
      this.definite.add(d.nome);
    }
    if (d.ritorno.k === 'struct') this.err('una funzione non può restituire una struct per valore', d.pos, 'restituisci un puntatore alla struct: struct S*');
    else this.tipoValido(d.ritorno, d.pos);
    if (d.parametri.length > 8) this.err(`una funzione ha al più 8 parametri: ${d.nome} ne ha ${d.parametri.length}`, d.pos);

    const ambito = new Map<string, Simbolo>();
    for (const p of d.parametri) {
      if (p.tipo.k === 'struct') this.err(`il parametro ${p.nome} è una struct passata per valore`, p.pos, `passa un puntatore: struct ${p.tipo.nome}*`);
      else this.tipoValido(p.tipo, p.pos);
      const s = this.simbolo(p.nome, 'parametro', p.tipo, p.pos);
      p.simbolo = s;
      if (ambito.has(p.nome)) this.err(`parametro "${p.nome}" duplicato`, p.pos);
      else ambito.set(p.nome, s);
    }
    if (!d.corpo) return;

    this.ritorno = d.ritorno;
    this.cicli = 0;
    this.scope = [ambito];   // parametri e corpo condividono lo stesso ambito, come in C
    for (const s of d.corpo.corpo) this.istr(s);
    this.scope = [];
    this.ritorno = null;
  }

  // ----- inizializzatori -----

  private inizGlobale(t: Tipo, iniz: Iniz | null, pos: Pos): void {
    if (!iniz) return;
    if (iniz.k === 'lista') {
      if (t.k !== 'array' || !SCALARI.has(t.di.k)) {
        this.err('una lista iniziale serve solo per array di scalari a una dimensione', pos);
        return;
      }
      if (iniz.valori.length > t.n) this.err(`troppi inizializzatori: l'array ha ${t.n} elementi`, iniz.valori[t.n].pos);
      for (const v of iniz.valori) {
        const tv = this.espr(v);
        if (!tv) continue;
        if (this.costanteOpz(v) === null) this.err("l'inizializzatore globale deve essere costante", v.pos);
        else if (!this.assegnabile(t.di, v, tv)) this.errAssegna(t.di, tv, v.pos);
      }
      return;
    }
    if (iniz.k === 'testo') {
      this.espr(iniz);
      if (t.k === 'array' && t.di.k === 'char') {
        if (iniz.valore.length > t.n) this.err(`stringa più lunga dell'array: ${iniz.valore.length} caratteri in ${t.n} posti`, iniz.pos);
      } else if (!(t.k === 'punt' && t.a.k === 'char')) {
        this.err('una stringa inizializza solo char[] o char*', iniz.pos);
      }
      return;
    }
    if (t.k === 'array') { this.err('un array si inizializza con { … } o con una stringa', iniz.pos); return; }
    if (t.k === 'struct') { this.err('le struct non hanno inizializzatori', iniz.pos); return; }
    const tv = this.espr(iniz);
    if (!tv) return;
    if (t.k === 'punt') {
      if (this.costanteOpz(iniz) !== 0) this.err('un puntatore globale si inizializza solo con 0 o con una stringa', iniz.pos);
      return;
    }
    if (this.costanteOpz(iniz) === null) { this.err("l'inizializzatore globale deve essere costante", iniz.pos); return; }
    if (!this.assegnabile(t, iniz, tv)) this.errAssegna(t, tv, iniz.pos);
  }

  private inizLocale(t: Tipo, iniz: Iniz, pos: Pos): void {
    if (iniz.k === 'lista') {
      if (t.k !== 'array' || !SCALARI.has(t.di.k)) {
        this.err('una lista iniziale serve solo per array di scalari a una dimensione', pos);
        return;
      }
      if (iniz.valori.length > t.n) this.err(`troppi inizializzatori: l'array ha ${t.n} elementi`, iniz.valori[t.n].pos);
      for (const v of iniz.valori) {
        const tv = this.espr(v);
        if (tv && !this.assegnabile(t.di, v, tv)) this.errAssegna(t.di, tv, v.pos);
      }
      return;
    }
    if (iniz.k === 'testo' && t.k === 'array' && t.di.k === 'char') {
      this.espr(iniz);
      if (iniz.valore.length > t.n) this.err(`stringa più lunga dell'array: ${iniz.valore.length} caratteri in ${t.n} posti`, iniz.pos);
      return;
    }
    if (t.k === 'array') { this.err('un array si inizializza con { … } o con una stringa', iniz.pos); return; }
    if (t.k === 'struct') { this.err('le struct non hanno inizializzatori', iniz.pos); return; }
    const tv = this.espr(iniz);
    if (tv && !this.assegnabile(t, iniz, tv)) this.errAssegna(t, tv, iniz.pos);
  }

  // ----- istruzioni -----

  private inCiclo(fn: () => void): void {
    this.cicli++;
    fn();
    this.cicli--;
  }

  private condizione(e: Espr): void {
    const t = this.espr(e);
    if (t && !this.scalare(t)) this.err(`la condizione deve essere un intero o un puntatore, non ${testoTipo(t)}`, e.pos);
  }

  private istr(s: Istr): void {
    switch (s.k) {
      case 'blocco':
        this.scope.push(new Map());
        for (const x of s.corpo) this.istr(x);
        this.scope.pop();
        break;
      case 'dichiara': {
        const ok = this.tipoVariabile(s.tipo, s.pos, s.nome);
        if (s.iniz && ok) this.inizLocale(s.tipo, s.iniz, s.pos);
        const sim = this.simbolo(s.nome, 'locale', s.tipo, s.pos);
        s.simbolo = sim;
        const top = this.scope[this.scope.length - 1];
        if (top.has(s.nome)) this.err(`"${s.nome}" è già dichiarata in questo blocco`, s.pos);
        else top.set(s.nome, sim);
        break;
      }
      case 'espr': this.espr(s.espr); break;
      case 'se':
        this.condizione(s.cond);
        this.istr(s.allora);
        if (s.altrimenti) this.istr(s.altrimenti);
        break;
      case 'mentre':
        this.condizione(s.cond);
        this.inCiclo(() => this.istr(s.corpo));
        break;
      case 'fai':
        this.inCiclo(() => this.istr(s.corpo));
        this.condizione(s.cond);
        break;
      case 'per':
        this.scope.push(new Map());
        for (const x of s.iniz) this.istr(x);
        if (s.cond) this.condizione(s.cond);
        if (s.passo) this.espr(s.passo);
        this.inCiclo(() => this.istr(s.corpo));
        this.scope.pop();
        break;
      case 'ritorna': {
        const r = this.ritorno ?? VOID;
        if (s.valore) {
          const t = this.espr(s.valore);
          if (r.k === 'void') this.err('return con un valore in una funzione void', s.pos);
          else if (t && !this.assegnabile(r, s.valore, t)) this.errAssegna(r, t, s.valore.pos);
        } else if (r.k !== 'void') {
          this.err(`return senza valore in una funzione di tipo ${testoTipo(r)}`, s.pos);
        }
        break;
      }
      case 'interrompi':
        if (this.cicli === 0) this.err('break fuori da un ciclo', s.pos);
        break;
      case 'continua':
        if (this.cicli === 0) this.err('continue fuori da un ciclo', s.pos);
        break;
      case 'vuota': break;
    }
  }

  // ----- espressioni -----

  /** Tipo di un'espressione (null se contiene già un errore). Annota `e.tipo`. */
  private espr(e: Espr): Tipo | null {
    const t = this.tipoEspr(e);
    if (t) e.tipo = t;
    return t;
  }

  private tipoEspr(e: Espr): Tipo | null {
    switch (e.k) {
      case 'numero': return INT;
      case 'testo': return { k: 'array', di: CHAR, n: e.valore.length + 1 };
      case 'nome': return this.nome(e);
      case 'unario': return this.unario(e);
      case 'binario': {
        const ta = this.espr(e.a), tb = this.espr(e.b);
        if (!ta || !tb) return null;
        return this.risultato(e.op, ta, e.a, tb, e.b, e.pos);
      }
      case 'logico': {
        const ta = this.espr(e.a), tb = this.espr(e.b);
        if (!ta || !tb) return null;
        if (!this.scalare(ta) || !this.scalare(tb)) { this.err(`${e.op} vuole operandi interi o puntatori`, e.pos); return null; }
        return INT;
      }
      case 'assegna': return this.assegna(e);
      case 'passo': {
        const t = this.espr(e.su);
        if (!t) return null;
        if (!this.indirizzabile(e.su)) { this.err(`${e.op} si applica solo a una variabile, a *p, a[i] o a un campo`, e.pos); return null; }
        if (t.k === 'array' || t.k === 'struct') { this.err(`${e.op} non si applica a ${testoTipo(t)}`, e.pos); return null; }
        if (t.k === 'punt' && t.a.k === 'void') return this.puntatoreAritmetico(t, e.pos);
        return t;
      }
      case 'condiz': return this.condiz(e);
      case 'chiama': return this.chiama(e);
      case 'indice': return this.indice(e);
      case 'campo': return this.campo(e);
      case 'cast': return this.cast(e);
      case 'sizeof': {
        if (!this.tipoValido(e.di, e.pos)) return INT;
        if (!dimNota(e.di, this.structs)) this.err(`sizeof di ${testoTipo(e.di)}: il tipo non ha una dimensione`, e.pos);
        else e.valore = dimTipo(e.di, this.structs);
        return INT;
      }
    }
  }

  private nome(e: Extract<Espr, { k: 'nome' }>): Tipo | null {
    const s = this.cerca(e.nome);
    if (!s) {
      if (this.funzioni.has(e.nome) || CHIAMATA_PER_NOME.has(e.nome)) {
        this.err(`"${e.nome}" è una funzione: le funzioni non sono valori`, e.pos, 'chiamala con le parentesi, per esempio f(…)');
      } else {
        this.err(`"${e.nome}" non è stata dichiarata`, e.pos, suggerisci(e.nome, this.nomiVisibili()));
      }
      return null;
    }
    e.simbolo = s;
    return s.genere === 'costante' ? INT : s.tipo;
  }

  private unario(e: Extract<Espr, { k: 'unario' }>): Tipo | null {
    const t = this.espr(e.su);
    if (!t) return null;
    switch (e.op) {
      case '&':
        if (!this.indirizzabile(e.su)) {
          this.err('& si applica solo a una variabile, a *p, a[i] o a un campo', e.pos);
          return null;
        }
        if (e.su.k === 'nome' && e.su.simbolo) e.su.simbolo.indirizzoPreso = true;
        return punt(t);
      case '*': {
        const d = decadi(t);
        if (d.k !== 'punt') { this.err(`* si applica solo a un puntatore, non a ${testoTipo(t)}`, e.pos); return null; }
        if (d.a.k === 'void') { this.err('non si può dereferenziare un void*', e.pos, 'converti prima il puntatore, per esempio (int*)p'); return null; }
        return d.a;
      }
      case '-':
      case '~':
        if (!this.intero(t)) { this.err(`${e.op} si applica solo a int o char, non a ${testoTipo(t)}`, e.pos); return null; }
        return INT;
      case '!':
        if (!this.scalare(t)) { this.err(`! si applica solo a int o puntatori, non a ${testoTipo(t)}`, e.pos); return null; }
        return INT;
    }
  }

  /** Tipo di `a op b`, con le regole dei puntatori. Usato anche per gli operatori composti. */
  private risultato(op: OpBin, ta: Tipo, na: Espr, tb: Tipo, nb: Espr, pos: Pos): Tipo | null {
    const a = decadi(ta), b = decadi(tb);
    if (!SCALARI.has(a.k) || !SCALARI.has(b.k)) {
      this.err(`operando non valido: ${testoTipo(a.k === 'void' ? a : b)} in un'espressione`, pos);
      return null;
    }
    const pa = a.k === 'punt', pb = b.k === 'punt';
    if (CONFRONTI.has(op)) {
      if (!pa && !pb) return INT;
      if (pa && pb && tipoUguale(a, b)) return INT;
      if (pa && !pb && this.zeroCost(nb)) return INT;
      if (pb && !pa && this.zeroCost(na)) return INT;
      this.err(`non posso confrontare ${testoTipo(a)} con ${testoTipo(b)}`, pos, 'per confrontare due puntatori usa lo stesso tipo, o un cast');
      return null;
    }
    if (op === '+' || op === '-') {
      if (!pa && !pb) return INT;
      if (op === '+') {
        if (pa && pb) { this.err('non si sommano due puntatori', pos); return null; }
        return this.puntatoreAritmetico((pa ? a : b) as Tipo & { k: 'punt' }, pos);
      }
      if (pa && pb) {
        if (!tipoUguale(a, b)) { this.err(`non posso sottrarre ${testoTipo(b)} da ${testoTipo(a)}`, pos); return null; }
        return this.puntatoreAritmetico(a as Tipo & { k: 'punt' }, pos) ? INT : null;
      }
      if (pa) return this.puntatoreAritmetico(a as Tipo & { k: 'punt' }, pos);
      this.err('non si sottrae un puntatore da un intero', pos);
      return null;
    }
    if (pa || pb) {
      this.err(`l'operatore ${op} non si applica ai puntatori`, pos, 'usa un cast a int per fare conti sull\'indirizzo');
      return null;
    }
    return INT;
  }

  private assegna(e: Extract<Espr, { k: 'assegna' }>): Tipo | null {
    const tl = this.espr(e.sin);
    const td = this.espr(e.des);
    if (!tl || !td) return null;
    if (!this.indirizzabile(e.sin)) {
      const costante = e.sin.k === 'nome' && e.sin.simbolo?.genere === 'costante';
      this.err(costante ? `non si può assegnare alla costante "${(e.sin as Extract<Espr, { k: 'nome' }>).nome}"` : 'a sinistra di = serve una variabile, *p, a[i] o un campo', e.sin.pos);
      return null;
    }
    if (tl.k === 'array' || tl.k === 'struct') {
      this.err(`non si possono assegnare ${tl.k === 'array' ? 'array' : 'struct'} interi`, e.pos,
        tl.k === 'array' ? 'copia gli elementi con un ciclo' : 'copia i campi uno per uno o usa i puntatori');
      return null;
    }
    if (e.op === null) {
      if (!this.assegnabile(tl, e.des, td)) this.errAssegna(tl, td, e.des.pos);
      return tl;
    }
    const r = this.risultato(e.op, tl, e.sin, td, e.des, e.pos);
    if (r && !this.assegnabile(tl, e, r)) this.errAssegna(tl, r, e.pos);
    return tl;
  }

  private condiz(e: Extract<Espr, { k: 'condiz' }>): Tipo | null {
    this.condizione(e.cond);
    const ts = this.espr(e.si), tn = this.espr(e.no);
    if (!ts || !tn) return null;
    const a = decadi(ts), b = decadi(tn);
    if (this.intero(a) && this.intero(b)) return INT;
    if (a.k === 'void' && b.k === 'void') return VOID;
    if (a.k === 'punt' && b.k === 'punt' && tipoUguale(a, b)) return a;
    if (a.k === 'punt' && this.zeroCost(e.no)) return a;
    if (b.k === 'punt' && this.zeroCost(e.si)) return b;
    this.err(`i due rami di ?: hanno tipi diversi: ${testoTipo(a)} e ${testoTipo(b)}`, e.pos);
    return null;
  }

  private chiama(e: Extract<Espr, { k: 'chiama' }>): Tipo | null {
    const tipiArg = e.args.map(a => this.espr(a));
    if (this.cerca(e.nome)) { this.err(`"${e.nome}" non è una funzione`, e.pos); return null; }
    const s = this.funzioni.get(e.nome) ?? this.sistemaSim(e.nome);
    if (!s) {
      const nomi = [...this.funzioni.keys(), ...CHIAMATE.map(c => c.nome)];
      this.err(`la funzione "${e.nome}" non è stata dichiarata`, e.pos, suggerisci(e.nome, nomi));
      return null;
    }
    e.simbolo = s;
    const par = s.parametri ?? [];
    if (e.args.length !== par.length) {
      this.err(`${e.nome} vuole ${par.length} ${par.length === 1 ? 'argomento' : 'argomenti'}, ne hai passati ${e.args.length}`, e.pos);
      return s.tipo;
    }
    e.args.forEach((a, i) => {
      const ta = tipiArg[i];
      if (ta && !this.assegnabile(par[i], a, ta)) this.errAssegna(par[i], ta, a.pos);
    });
    return s.tipo;
  }

  private sistemaSim(nome: string): Simbolo | undefined {
    const c = CHIAMATA_PER_NOME.get(nome);
    if (!c) return undefined;
    let s = this.sistema.get(nome);
    if (!s) {
      s = this.simbolo(nome, 'sistema', c.ritorno, null, { parametri: c.parametri, numero: c.numero });
      this.sistema.set(nome, s);
    }
    return s;
  }

  private indice(e: Extract<Espr, { k: 'indice' }>): Tipo | null {
    const tb = this.espr(e.base), ti = this.espr(e.indice);
    if (!tb || !ti) return null;
    const b = decadi(tb);
    if (b.k !== 'punt') { this.err(`[] si applica solo ad array o puntatori, non a ${testoTipo(tb)}`, e.pos); return null; }
    if (b.a.k === 'void') { this.err('non si può indicizzare un void*', e.pos, 'converti prima il puntatore, per esempio (char*)p'); return null; }
    if (!this.intero(ti)) { this.err("l'indice deve essere un intero", e.indice.pos); return null; }
    return b.a;
  }

  private campo(e: Extract<Espr, { k: 'campo' }>): Tipo | null {
    const tb = this.espr(e.base);
    if (!tb) return null;
    let st: Tipo | null = null;
    if (e.freccia) {
      const p = decadi(tb);
      if (p.k === 'punt' && p.a.k === 'struct') st = p.a;
      else { this.err(`-> si applica solo a un puntatore a struct, non a ${testoTipo(tb)}`, e.pos); return null; }
    } else {
      if (tb.k === 'struct') st = tb;
      else {
        this.err(`. si applica solo a una struct, non a ${testoTipo(tb)}`, e.pos, tb.k === 'punt' ? 'usa -> al posto di .' : undefined);
        return null;
      }
    }
    if (st.k !== 'struct') return null;
    const info = this.structs.get(st.nome);
    if (!info) return null;
    const campo = info.campi.find(c => c.nome === e.nome);
    if (!campo) {
      this.err(`la struct ${st.nome} non ha un campo "${e.nome}"`, e.pos, suggerisci(e.nome, info.campi.map(c => c.nome)));
      return null;
    }
    e.offset = campo.offset;
    return campo.tipo;
  }

  private cast(e: Extract<Espr, { k: 'cast' }>): Tipo | null {
    const t = e.tipo;
    if (!this.tipoValido(t, e.pos)) return null;
    if (t.k !== 'int' && t.k !== 'char' && t.k !== 'punt') {
      this.err(`cast a ${testoTipo(t)} non ammesso`, e.pos, 'il cast è ammesso solo tra int, char e puntatori');
      return null;
    }
    const ts = this.espr(e.su);
    if (!ts) return null;
    if (!this.scalare(ts)) { this.err(`non si converte ${testoTipo(ts)} in ${testoTipo(t)}`, e.pos); return null; }
    return t;
  }
}

/** Controlla l'albero e lo annota sul posto. Lancia ErroreSorgente con tutti gli errori di tipo. */
export function controlla(a: Albero, opz: OpzioniTipi = {}): AlberoTipato {
  const c = new Controllore();
  c.controlla(a.dichiarazioni, opz.richiediMain ?? true);
  if (c.diag.length > 0) {
    throw new ErroreSorgente([...c.diag].sort((x, y) => x.pos.inizio - y.pos.inizio));
  }
  return { dichiarazioni: a.dichiarazioni, structs: c.structs, funzioni: c.funzioni, globali: c.listaGlobali };
}
