// Generatore di programmi Vetro casuali. Il seme fissa tutto: stesso seme, stesso sorgente.
// Ogni programma è valido, termina e non tocca comportamenti indefiniti (CONTRATTI.md). Così una divergenza
// tra esecutori è colpa di un esecutore, mai del generatore.

/** mulberry32: piccolo, veloce, identico su ogni piattaforma. Serve a rendere ripetibile ogni caso. */
function mulberry32(seme: number): () => number {
  let s = seme >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tipo nel generatore: dice quali accessi sono validi. Gli array hanno dimensioni fisse, così gli indici si mascherano. */
type Ty =
  | { k: 'int' } | { k: 'char' }
  | { k: 'im' }                  // int[4][4]: indici mascherati a 3
  | { k: 'ia' }                  // int[8]: indici mascherati a 7
  | { k: 'ca' }                  // char[n] con n >= 5: indici mascherati a 3, zero finale sempre presente
  | { k: 'P' } | { k: 'Pa' } | { k: 'Q' }   // struct P, struct P[4], struct Q
  | { k: 'pi' }                  // int* che punta a un int vivo
  | { k: 'pc' }                  // char* terminato da zero
  | { k: 'pP' };                 // struct P* che punta a una struct viva

/** Variabile in scena. `loc` dice dove vive (g globale, p parametro, l locale); `liv` è il livello di blocco. */
interface Var { nome: string; t: Ty; ro: boolean; loc: 'g' | 'p' | 'l'; liv: number }

/** Funzione già dichiarata. Le funzioni possono chiamare solo quelle definite prima: così non nascono cicli di chiamate. */
interface Fn { nome: string; ret: 'void' | 'int' | 'char' | 'pi'; par: ('int' | 'char' | 'pi' | 'pc' | 'pP')[] }

/** Dove può arrivare un puntatore: tutto il visibile, solo ciò che sopravvive al ritorno, oppure solo i globali. */
type Ambito = 'tutto' | 'ritorno' | 'globale';

/** Valori al confine dei limiti del contratto: divisioni, scorrimenti, overflow. */
const LIMITI = ['0', '1', '(-1)', '2', '31', '32', '2047', '2048', '(-2048)', '(-2049)', '4096', '0x7FFFFFFF', '0x80000000', '255', '256'];
/** Carburante dei cicli: oltre questo numero di giri ogni ciclo esce al primo passo, così il programma finisce sempre. */
const CARBURANTE = 300;
/** Carburante delle chiamate: oltre questo numero di chiamate le funzioni tornano subito un valore neutro. */
const CARBURANTE_CHIAMATE = 400;
const LIVELLO_MAX = 4;
const LETTERE = 'abcdefgh';
const FREC: Fn = { nome: 'frec', ret: 'int', par: ['int', 'pi'] };

/** Costrutti che la suite di copertura deve trovare su 300 semi. Il nome è quello che compare nel resoconto. */
export const COSTRUTTI: { nome: string; re: RegExp }[] = [
  { nome: 'funzione void', re: /^void /m },
  { nome: 'funzione char', re: /^char /m },
  { nome: 'funzione che restituisce int*', re: /^int\* /m },
  { nome: 'funzione con 8 parametri', re: /^\w+\*? \w+\((?:[^,)]*,){7}[^,)]*\)/m },
  { nome: 'chiamata annidata', re: /\w+\([^()]*\w+\([^()]*\)[^()]*\)/ },
  { nome: 'ricorsione', re: /frec\(n - 1/ },
  { nome: 'argomenti permutati', re: /return gira\(n - 1/ },
  { nome: 'globale scalare', re: /^int g0 /m },
  { nome: 'array globale', re: /^int ga\[8\]/m },
  { nome: 'matrice', re: /gm\[\(/ },
  { nome: 'struct globale', re: /^struct P gp;/m },
  { nome: 'struct annidata', re: /\.p\.x/ },
  { nome: 'campo char e array in struct', re: /\.nome\[/ },
  { nome: 'puntatore a struct con ->', re: /->(x|c|v)/ },
  { nome: 'char* da stringa', re: /char\* \w+ = "/ },
  { nome: 'char[] da stringa', re: /char \w+\[8\] = "/ },
  { nome: 'array locale a metà', re: /int a\d+\[8\] = \{/ },
  { nome: 'indirizzo di locale', re: /&l\d+\b/ },
  { nome: 'variabile viva oltre 30', re: /\bl(3[0-4])\b/ },
  { nome: 'aritmetica dei puntatori', re: /\+ \(\(?[^()]*& 7\)\)/ },
  { nome: 'differenza di puntatori', re: /\(\w+ \+ \([^()]*& 7\)\) - \w+\)/ },
  { nome: 'confronto di puntatori', re: /\(\w+ \+ \([^()]*& 7\)\) < / },
  { nome: 'assegnamento come valore', re: /\(\w+ = \w+ = |\(\w+ = \(/ },
  { nome: 'op= composto', re: /(\+|-|\*|\/|%|&|\||\^|<<|>>)=/ },
  { nome: '++ prefisso', re: /\(\+\+/ },
  { nome: '++ postfisso', re: /\w\+\+\)/ },
  { nome: '*p++', re: /\*\w+\+\+/ },
  { nome: '&& e ||', re: /&&|\|\|/ },
  { nome: 'operatore ?:', re: / \? / },
  { nome: 'operatore ~', re: /\(~\(/ },
  { nome: 'cast', re: /\(int\)|\(char\)/ },
  { nome: 'sizeof', re: /sizeof/ },
  { nome: 'costante const', re: /\bK[01]\b/ },
  { nome: 'for', re: /for \(int/ },
  { nome: 'while', re: /while \(\w+ < / },
  { nome: 'do-while', re: /do \{/ },
  { nome: 'break', re: /break;/ },
  { nome: 'continue', re: /continue;/ },
  { nome: 'return anticipato', re: /if \(.*\) \{$|return \S.*; \}/ },
  { nome: 'codice irraggiungibile', re: /\{ return [^}]*; \S/ },
  // Il nome di una locale è unico salvo che non venga nascosto in un blocco: il riuso del nome è lo shadowing.
  { nome: 'variabile nascosta', re: /int (l\d+) = [\s\S]*?\bint \1 = / },
  { nome: 'stampa', re: /stampa\(/ },
  { nome: 'stampa_car', re: /stampa_car\(/ },
  { nome: 'stampa_testo', re: /stampa_testo\(/ },
  { nome: 'leggi_car', re: /leggi_car\(\)/ },
];

class Generatore {
  private r: () => number;
  private grand: number;
  private vars: Var[] = [];
  private globali: Var[] = [];
  private fn: Fn[] = [];        // funzioni chiamabili da quella in corso
  private ret: Fn['ret'] = 'void';
  private livello = 0;
  private cicli = 0;           // annidamento di cicli: serve a sapere se break e continue sono legali
  private n = 0;

  constructor(seme: number, grandezza: number) {
    this.r = mulberry32(seme);
    this.grand = grandezza;
  }

  private int(a: number, b: number): number { return a + Math.floor(this.r() * (b - a + 1)); }
  private p(x: number): boolean { return this.r() < x; }
  private pick<T>(a: T[]): T { return a[Math.floor(this.r() * a.length)]!; }
  private nome(pref: string): string { return `${pref}${this.n++}`; }
  private testo(): string { let s = ''; for (let i = this.int(0, 4); i > 0; i--) s += LETTERE[this.int(0, LETTERE.length - 1)]; return s; }

  // ---------- Espressioni: sempre di tipo int, anche quando leggono un char ----------

  private costante(): string {
    const c = this.r();
    if (c < 0.6) return this.pick(LIMITI);
    if (c < 0.8) return String(this.int(0, 20));
    if (c < 0.9) return this.pick(['K0', 'K1']);
    return this.pick(["'a'", "'\\n'", "'\\xFF'", "'\\0'", "'Z'"]);
  }

  /** Gli accessi che una variabile offre. In scrittura le costanti e i contatori di ciclo sono esclusi. */
  private accessi(v: Var, d: number, scrivi: boolean): { txt: string; char: boolean }[] {
    const n = v.nome;
    const ix = (m: number) => `(${this.ex(d + 1)} & ${m})`;
    switch (v.t.k) {
      case 'int': return v.ro && scrivi ? [] : [{ txt: n, char: false }];
      case 'char': return v.ro && scrivi ? [] : [{ txt: n, char: true }];
      case 'ia': return [{ txt: `${n}[${ix(7)}]`, char: false }];
      case 'ca': return [{ txt: `${n}[${ix(3)}]`, char: true }];
      case 'im': return [{ txt: `${n}[${ix(3)}][${ix(3)}]`, char: false }];
      case 'P': return [{ txt: `${n}.x`, char: false }, { txt: `${n}.c`, char: true }, { txt: `${n}.v[${ix(3)}]`, char: false }];
      case 'Pa': { const e = `${n}[${ix(3)}]`; return [{ txt: `${e}.x`, char: false }, { txt: `${e}.c`, char: true }, { txt: `${e}.v[${ix(3)}]`, char: false }]; }
      case 'Q': return [
        { txt: `${n}.k`, char: false }, { txt: `${n}.p.x`, char: false }, { txt: `${n}.p.c`, char: true },
        { txt: `${n}.p.v[${ix(3)}]`, char: false }, { txt: `${n}.nome[${ix(3)}]`, char: true }, { txt: `${n}.pp->x`, char: false },
      ];
      case 'pi': return [{ txt: `(*${n})`, char: false }];
      // Una stringa può essere un letterale: scriverci sarebbe un accesso non valido.
      case 'pc': return scrivi ? [] : [{ txt: `(*${n})`, char: true }];
      case 'pP': return [{ txt: `${n}->x`, char: false }, { txt: `${n}->c`, char: true }, { txt: `${n}->v[${ix(3)}]`, char: false }];
    }
  }

  /** Un accesso scelto a caso tra le variabili in scena. Null se nessuna variabile lo offre. */
  private accesso(d: number, scrivi: boolean): { txt: string; char: boolean } | null {
    for (let giro = 0; giro < 8; giro++) {
      const a = this.accessi(this.pick(this.vars), d, scrivi);
      if (a.length) return this.pick(a);
    }
    return null;
  }

  private termine(d: number): string {
    const c = this.r();
    if (c < 0.3) return this.costante();
    if (c < 0.33) return 'leggi_car()';
    if (c < 0.36) return `sizeof(${this.pick(['int', 'char', 'int*', 'struct P', 'struct Q'])})`;
    const a = this.accesso(d, false);
    if (!a) return this.costante();
    return a.char ? `((int)${a.txt})` : a.txt;
  }

  private binario(d: number): string {
    const op = this.pick(['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '<', '<=', '>', '>=', '==', '!=']);
    return `(${this.ex(d + 1)} ${op} ${this.ex(d + 1)})`;
  }

  private assegna(d: number): string {
    const lv = this.accesso(d, true);
    if (!lv) return this.costante();
    const op = this.p(0.4) ? '=' : this.pick(['+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
    const e = `(${lv.txt} ${op} ${this.ex(d + 1)})`;
    return lv.char ? `((int)${e})` : e;
  }

  private passo(d: number): string {
    const lv = this.accesso(d, true);
    if (!lv) return this.costante();
    const op = this.pick(['++', '--']);
    const e = this.p(0.5) ? `(${op}${lv.txt})` : `(${lv.txt}${op})`;
    return lv.char ? `((int)${e})` : e;
  }

  /** Chiamata di una funzione che restituisce un valore. Il puntatore restituito è sempre ancora vivo quando lo si usa. */
  private chiamata(d: number): string | null {
    const c = this.pick(this.fn.filter(f => f.ret !== 'void'));
    if (!c) return null;
    const args = c.par.map(t => this.argomento(t, d + 1)).join(', ');
    if (c.ret === 'int') return `${c.nome}(${args})`;
    if (c.ret === 'char') return `((int)${c.nome}(${args}))`;
    return `(*${c.nome}(${args}))`;
  }

  private argomento(t: Fn['par'][number], d: number): string {
    switch (t) {
      case 'int': case 'char': return this.ex(d);
      case 'pi': return this.pI(d, 'tutto', this.livello);
      case 'pc': return this.pC(d, 'tutto', this.livello);
      case 'pP': return this.pPv(d, 'tutto', this.livello);
    }
  }

  private cast(d: number): string {
    return this.pick([
      `((int)(char)(${this.ex(d + 1)}))`,
      `((int)(${this.ex(d + 1)}))`,
      `((int)(*${this.pC(d + 1, 'tutto', this.livello)}))`,
    ]);
  }

  /** Espressioni che toccano i puntatori: deref, confronti, differenze tra elementi dello stesso array. */
  private puntatori(d: number): string {
    const a = this.pick(this.vars.filter(v => v.t.k === 'ia')).nome;
    return this.pick([
      () => `(*${this.pI(d + 1, 'tutto', this.livello)})`,
      () => `(${this.pI(d + 1, 'tutto', this.livello)} == ${this.pI(d + 1, 'tutto', this.livello)})`,
      () => `(${this.pI(d + 1, 'tutto', this.livello)} == 0)`,
      () => `((${a} + (${this.ex(d + 1)} & 7)) - ${a})`,
      () => `((${a} + (${this.ex(d + 1)} & 7)) < (${a} + (${this.ex(d + 1)} & 7)))`,
    ])();
  }

  private ex(d: number): string {
    if (d >= 4) return this.termine(d);
    const c = this.r();
    if (c < 0.2) return this.termine(d);
    if (c < 0.42) return this.binario(d);
    if (c < 0.48) return `(${this.pick(['-', '!', '~'])}(${this.ex(d + 1)}))`;
    if (c < 0.54) return `(${this.ex(d + 1)} ${this.pick(['&&', '||'])} ${this.ex(d + 1)})`;
    if (c < 0.58) return `(${this.ex(d + 1)} ? ${this.ex(d + 1)} : ${this.ex(d + 1)})`;
    if (c < 0.7) return this.assegna(d);
    if (c < 0.76) return this.passo(d);
    if (c < 0.86) return this.chiamata(d) ?? this.termine(d);
    if (c < 0.9) return this.cast(d);
    return this.puntatori(d);
  }

  // ---------- Puntatori: sempre a oggetti vivi, nell'ambito chiesto ----------

  private ammesso(v: Var, amb: Ambito, liv: number): boolean {
    if (amb === 'globale') return v.loc === 'g';
    if (amb === 'ritorno') return v.loc !== 'l';
    return v.liv <= liv;
  }

  /** int* valido. `liv` è il livello del puntatore: non si prende l'indirizzo di oggetti più interni. */
  private pI(d: number, amb: Ambito, liv: number): string {
    const ok = (v: Var) => this.ammesso(v, amb, liv);
    const cand: (() => string)[] = [];
    const pv = this.vars.filter(v => v.t.k === 'pi' && ok(v));
    if (pv.length) cand.push(() => this.pick(pv).nome);
    const iv = this.vars.filter(v => v.t.k === 'int' && !v.ro && ok(v));
    if (iv.length) cand.push(() => `&${this.pick(iv).nome}`);
    const av = this.vars.filter(v => v.t.k === 'ia' && ok(v));
    if (av.length) {
      cand.push(() => this.pick(av).nome);
      cand.push(() => `(${this.pick(av).nome} + (${this.ex(d + 1)} & 7))`);
    }
    const mv = this.vars.filter(v => v.t.k === 'im' && ok(v));
    if (mv.length) cand.push(() => `&${this.pick(mv).nome}[(${this.ex(d + 1)} & 3)][(${this.ex(d + 1)} & 3)]`);
    const sv = this.vars.filter(v => v.t.k === 'P' && ok(v));
    if (sv.length) cand.push(() => `&${this.pick(sv).nome}.x`);
    return this.pick(cand)();
  }

  /** char* valido: stringa letterale, array di char o puntatore; la lettura si ferma allo zero che c'è sempre. */
  private pC(d: number, amb: Ambito, liv: number): string {
    const ok = (v: Var) => this.ammesso(v, amb, liv);
    const cand: (() => string)[] = [() => `"${this.testo()}"`];
    const cv = this.vars.filter(v => v.t.k === 'pc' && ok(v));
    if (cv.length) cand.push(() => this.pick(cv).nome);
    const sv = this.vars.filter(v => v.t.k === 'ca' && ok(v));
    if (sv.length) {
      cand.push(() => this.pick(sv).nome);
      cand.push(() => `(${this.pick(sv).nome} + (${this.ex(d + 1)} & 3))`);
    }
    return this.pick(cand)();
  }

  /** struct P* valido. */
  private pPv(d: number, amb: Ambito, liv: number): string {
    const ok = (v: Var) => this.ammesso(v, amb, liv);
    const cand: (() => string)[] = [];
    const pv = this.vars.filter(v => v.t.k === 'pP' && ok(v));
    if (pv.length) cand.push(() => this.pick(pv).nome);
    const sv = this.vars.filter(v => v.t.k === 'P' && ok(v));
    if (sv.length) cand.push(() => `&${this.pick(sv).nome}`);
    const av = this.vars.filter(v => v.t.k === 'Pa' && ok(v));
    if (av.length) cand.push(() => `(${this.pick(av).nome} + (${this.ex(d + 1)} & 3))`);
    const qv = this.vars.filter(v => v.t.k === 'Q' && ok(v));
    if (qv.length) cand.push(() => `&${this.pick(qv).nome}.p`);
    if (!cand.length) return '&gp';   // gp è sempre in scena: la coda non si raggiunge mai
    return this.pick(cand)();
  }

  // ---------- Istruzioni ----------

  /** Un blocco: le variabili dichiarate dentro muoiono alla chiusura, come in C. */
  private blocco(n: number, ind: string, pre: () => string[] = () => []): string[] {
    const base = this.vars.length, liv0 = this.livello;
    this.livello++;
    const out = pre();
    for (let i = 0; i < n; i++) out.push(...this.istr(ind));
    this.vars.length = base;
    this.livello = liv0;
    return out;
  }

  private istr(ind: string): string[] {
    const c = this.r();
    const dentro = ind + '  ';
    const annida = this.livello < LIVELLO_MAX;
    if (c < 0.24) return [`${ind}${this.ex(0)};`];
    if (c < 0.31) return this.stampa(ind);
    if (c < 0.39 && annida) return this.se(ind);
    if (c < 0.45 && annida && this.cicli < 2) return this.ciclo(ind);
    if (c < 0.5) return this.scansione(ind);
    if (c < 0.55) return this.puntatoreAssegna(ind);
    if (c < 0.6) return this.ritornoAnticipato(ind);
    if (c < 0.63 && this.cicli > 0) return [`${ind}if (${this.ex(1)}) ${this.pick(['break;', 'continue;'])}`];
    if (c < 0.67 && annida) {
      const shadow = this.vars.filter(v => v.loc === 'l' && v.t.k === 'int' && !v.ro);
      const pre = (): string[] => {
        if (!shadow.length || this.p(0.5)) return [];
        // Il nuovo valore nasce prima che il nome nasconda l'originale: non può leggere sé stesso.
        const v = this.pick(shadow), e = this.ex(1);
        this.vars.push({ nome: v.nome, t: v.t, ro: false, loc: 'l', liv: this.livello });
        return [`${dentro}int ${v.nome} = ${e};`];
      };
      return [`${ind}{`, ...this.blocco(this.int(1, 2), dentro, pre), `${ind}}`];
    }
    if (c < 0.71) return this.dichiara(ind);
    if (c < 0.74 && annida) return [`${ind}if (0) {`, ...this.blocco(this.int(1, 2), dentro), `${ind}}`];
    if (c < 0.8) return this.chiamataVoid(ind);
    return [`${ind}${this.ex(0)};`];
  }

  private stampa(ind: string): string[] {
    const c = this.r();
    if (c < 0.6) return [`${ind}stampa(${this.ex(1)});`, `${ind}stampa_car(32);`];
    if (c < 0.8) return [`${ind}stampa_car(${this.ex(1)});`];
    return [`${ind}stampa_testo(${this.pC(1, 'tutto', this.livello)});`];
  }

  private se(ind: string): string[] {
    const dentro = ind + '  ';
    const out = [`${ind}if (${this.ex(1)}) {`, ...this.blocco(this.int(1, 2), dentro)];
    if (this.p(0.4)) out.push(`${ind}} else {`, ...this.blocco(this.int(1, 2), dentro));
    out.push(`${ind}}`);
    return out;
  }

  /** Cicli con contatore limitato: il corpo non lo tocca. Il carburante ferma tutto se si annidano troppi giri. */
  private ciclo(ind: string): string[] {
    const k = this.nome('i');
    const K = this.pick([0, 1, 2, 3, 4, 6, 8]);
    const kind = this.pick(['for', 'while', 'do']);
    const dentro = ind + '  ';
    const corpo = dentro + '  ';
    const base = this.vars.length, liv0 = this.livello;
    this.livello++;
    const guardia = [`${corpo}gasto++;`, `${corpo}if (gasto > ${CARBURANTE}) break;`];
    const out: string[] = [];
    if (kind === 'for') {
      out.push(`${ind}for (int ${k} = 0; ${k} < ${K}; ${k}++) {`);
      this.vars.push({ nome: k, t: { k: 'int' }, ro: true, loc: 'l', liv: this.livello });
      out.push(...guardia);
    } else {
      out.push(`${ind}{`, `${dentro}int ${k} = 0;`);
      this.vars.push({ nome: k, t: { k: 'int' }, ro: true, loc: 'l', liv: this.livello });
      if (kind === 'while') out.push(`${dentro}while (${k} < ${K}) {`, `${corpo}${k}++;`, ...guardia);
      else out.push(`${dentro}do {`, `${corpo}${k}++;`, ...guardia);
    }
    this.cicli++;
    // Un salto condizionato in quasi ogni ciclo: break e continue devono capitare spesso, non solo per caso.
    if (this.p(0.6)) out.push(`${corpo}if (${this.ex(1)}) ${this.pick(['break;', 'continue;'])}`);
    for (let i = this.int(1, 3); i > 0; i--) out.push(...this.istr(corpo));
    this.cicli--;
    if (kind === 'for') out.push(`${ind}}`);
    else if (kind === 'while') out.push(`${dentro}}`, `${ind}}`);
    else out.push(`${dentro}} while (${k} < ${K});`, `${ind}}`);
    this.vars.length = base;
    this.livello = liv0;
    return out;
  }

  /** Scansione con puntatore locale che esce solo dopo aver letto tutto l'array o la stringa. */
  private scansione(ind: string): string[] {
    const acc = this.accesso(1, true);
    if (!acc) return [`${ind}stampa(0);`];
    const dentro = ind + '  ';
    const q = this.nome('q'), i = this.nome('i'), c = this.nome('k');
    if (this.p(0.6)) {
      const a = this.pick(this.vars.filter(v => v.t.k === 'ia')).nome;
      return [`${ind}{`, `${dentro}int* ${q} = ${a};`, `${dentro}for (int ${i} = 0; ${i} < 8; ${i}++) {`,
        `${dentro}  ${acc.txt} += *${q}++;`, `${dentro}}`, `${ind}}`];
    }
    return [`${ind}{`, `${dentro}char* ${c} = ${this.pC(1, 'tutto', this.livello)};`, `${dentro}while (*${c} != 0) {`,
      `${dentro}  ${acc.txt} += *${c};`, `${dentro}  ${c}++;`, `${dentro}}`, `${ind}}`];
  }

  /** Riassegna un puntatore; i globali accettano solo indirizzi di globali. */
  private puntatoreAssegna(ind: string): string[] {
    const ptrs = this.vars.filter(v => (v.t.k === 'pi' || v.t.k === 'pc' || v.t.k === 'pP') && !v.ro);
    if (!ptrs.length) return [`${ind}${this.ex(0)};`];
    const v = this.pick(ptrs);
    const amb: Ambito = v.loc === 'g' ? 'globale' : 'tutto';
    const val = v.t.k === 'pi' ? this.pI(1, amb, v.liv) : v.t.k === 'pc' ? this.pC(1, amb, v.liv) : this.pPv(1, amb, v.liv);
    return [`${ind}${v.nome} = ${val};`];
  }

  private ritornoAnticipato(ind: string): string[] {
    const val = this.ret === 'void' ? '' : ' ' + (this.ret === 'pi' ? this.pI(1, 'ritorno', 0) : this.ex(1));
    if (this.p(0.5)) return [`${ind}if (${this.ex(1)}) { return${val}; }`];
    // Il codice dopo il return di questo blocco non viene mai eseguito: serve al controllo di raggiungibilità.
    return [`${ind}{`, `${ind}  return${val};`, ...this.blocco(1, ind + '  '), `${ind}}`];
  }

  private dichiara(ind: string): string[] {
    const t = this.pick(['int', 'char'] as const);
    const e = this.ex(1);
    const nm = this.nome('l');
    this.vars.push({ nome: nm, t: { k: t }, ro: false, loc: 'l', liv: this.livello });
    return [`${ind}${t} ${nm} = ${e};`];
  }

  private chiamataVoid(ind: string): string[] {
    const vo = this.pick(this.fn.filter(f => f.ret === 'void'));
    if (!vo) return [`${ind}${this.ex(0)};`];
    const args = vo.par.map(t => this.argomento(t, 1)).join(', ');
    return [`${ind}${vo.nome}(${args});`];
  }

  // ---------- Funzioni, globali, programma ----------

  private nuovaFn(idx: number): Fn {
    const ret = this.pick<Fn['ret']>(['void', 'int', 'int', 'char', 'pi']);
    const np = this.p(0.1) ? 8 : this.int(0, 5);
    const par = Array.from({ length: np }, () => this.pick<Fn['par'][number]>(['int', 'char', 'int', 'pi', 'pc', 'pP']));
    return { nome: `f${idx}`, ret, par };
  }

  private firma(f: Fn, nomi: string[]): string {
    const tipo = (t: Fn['par'][number]) => ({ int: 'int', char: 'char', pi: 'int*', pc: 'char*', pP: 'struct P*' })[t];
    const ret = { void: 'void', int: 'int', char: 'char', pi: 'int*' }[f.ret];
    const par = f.par.length ? f.par.map((t, i) => `${tipo(t)} ${nomi[i]}`).join(', ') : 'void';
    return `${ret} ${f.nome}(${par})`;
  }

  private ambienteFunzione(f: Fn, nomi: string[]): void {
    this.vars = this.globali.slice();
    this.livello = 0;
    this.cicli = 0;
    this.ret = f.ret;
    f.par.forEach((t, i) => {
      this.vars.push({ nome: nomi[i]!, t: { k: t } as Ty, ro: false, loc: 'p', liv: 0 });
    });
    this.livello = 1;
  }

  /** Variabili locali, tutte inizializzate prima di essere lette. */
  private locali(ind: string, grande: boolean): string[] {
    const out: string[] = [];
    if (grande) {
      // Molte variabili vive insieme: più dei registri, per provare lo spostamento sul frame e la convenzione di chiamata.
      for (let i = this.int(30, 34); i > 0; i--) {
        const nm = this.nome('l');
        out.push(`${ind}int ${nm} = ${this.ex(1)};`);
        this.vars.push({ nome: nm, t: { k: 'int' }, ro: false, loc: 'l', liv: 1 });
      }
      return out;
    }
    for (let i = this.int(2, 4); i > 0; i--) {
      const t = this.pick(['int', 'char'] as const);
      const nm = this.nome('l');
      out.push(`${ind}${t} ${nm} = ${this.ex(1)};`);
      this.vars.push({ nome: nm, t: { k: t }, ro: false, loc: 'l', liv: 1 });
    }
    if (this.p(0.5)) {
      const nm = this.nome('a');
      const el = Array.from({ length: this.int(1, 8) }, () => this.ex(1));
      out.push(`${ind}int ${nm}[8] = {${el.join(', ')}};`);
      this.vars.push({ nome: nm, t: { k: 'ia' }, ro: false, loc: 'l', liv: 1 });
    }
    if (this.p(0.5)) {
      const nm = this.nome('b');
      out.push(`${ind}char ${nm}[8] = "${this.testo()}";`);
      this.vars.push({ nome: nm, t: { k: 'ca' }, ro: false, loc: 'l', liv: 1 });
    }
    if (this.p(0.25)) {
      const nm = this.nome('s');
      const righe = [`${ind}struct P ${nm};`, `${ind}${nm}.x = ${this.ex(1)};`, `${ind}${nm}.c = ${this.ex(1)};`];
      for (let i = 0; i < 4; i++) righe.push(`${ind}${nm}.v[${i}] = ${this.ex(1)};`);
      out.push(...righe);
      this.vars.push({ nome: nm, t: { k: 'P' }, ro: false, loc: 'l', liv: 1 });
    }
    if (this.p(0.15)) {
      const nm = this.nome('o');
      const righe = [`${ind}struct Q ${nm};`, `${ind}${nm}.k = ${this.ex(1)};`, `${ind}${nm}.p.x = ${this.ex(1)};`, `${ind}${nm}.p.c = ${this.ex(1)};`];
      for (let i = 0; i < 4; i++) righe.push(`${ind}${nm}.p.v[${i}] = ${this.ex(1)};`);
      for (let i = 0; i < 4; i++) righe.push(`${ind}${nm}.nome[${i}] = ${this.ex(1)};`);
      righe.push(`${ind}${nm}.nome[4] = 0;`, `${ind}${nm}.pp = &gp;`);
      out.push(...righe);
      this.vars.push({ nome: nm, t: { k: 'Q' }, ro: false, loc: 'l', liv: 1 });
    }
    if (this.p(0.5)) {
      const nm = this.nome('r');
      out.push(`${ind}int* ${nm} = ${this.pI(1, 'tutto', 1)};`);
      this.vars.push({ nome: nm, t: { k: 'pi' }, ro: false, loc: 'l', liv: 1 });
    }
    if (this.p(0.3)) {
      const nm = this.nome('u');
      out.push(`${ind}char* ${nm} = ${this.pC(1, 'tutto', 1)};`);
      this.vars.push({ nome: nm, t: { k: 'pc' }, ro: false, loc: 'l', liv: 1 });
    }
    if (this.p(0.3)) {
      const nm = this.nome('t');
      out.push(`${ind}struct P* ${nm} = ${this.pPv(1, 'tutto', 1)};`);
      this.vars.push({ nome: nm, t: { k: 'pP' }, ro: false, loc: 'l', liv: 1 });
    }
    return out;
  }

  private corpoFunzione(f: Fn, nomi: string[], ind: string): string[] {
    const grande = this.p(0.06);
    const out = this.locali(ind, grande);
    const k = this.int(2, 3 + this.grand);
    for (let i = 0; i < k; i++) out.push(...this.istr(ind));
    if (f.ret === 'void') return out;
    if (f.ret === 'pi') return [...out, `${ind}return ${this.pI(1, 'ritorno', 0)};`];
    if (grande) {
      // Il ritorno legge tutte le variabili: così restano vive fino alla fine, anche attraverso le chiamate.
      const somma = this.vars.filter(v => v.loc === 'l' && v.t.k === 'int').map(v => v.nome).join(' + ');
      return [...out, `${ind}return ${somma || '0'};`];
    }
    return [...out, `${ind}return ${this.ex(1)};`];
  }

  private funzione(f: Fn): string[] {
    const nomi = f.par.map((_, i) => `p${i}`);
    this.ambienteFunzione(f, nomi);
    const testa = this.firma(f, nomi) + ' {';
    // Il carburante delle chiamate ferma l'albero di chiamate: senza, funzioni che si chiamano più volte crescono in modo esponenziale.
    const ritorno = { void: 'return;', int: 'return 0;', char: 'return 0;', pi: 'return &g0;' }[f.ret];
    const guardia = [`  gchiam++;`, `  if (gchiam > ${CARBURANTE_CHIAMATE}) { ${ritorno} }`];
    return [testa, ...guardia, ...this.corpoFunzione(f, nomi, '  '), '}', ''];
  }

  private principale(): string[] {
    this.ambienteFunzione({ nome: 'main', ret: 'int', par: [] }, []);
    const out = ['int main() {', '  gip = ga;', '  gs = gstr;', '  gpp = &gp;', '  gq.pp = &gp;'];
    out.push(...this.corpoFunzione({ nome: 'main', ret: 'void', par: [] }, [], '  '));
    // Ultimo passo: legge ogni globale nell'ordine fisso, lo stampa e lo somma in un hash che diventa il codice di uscita.
    const letture = ['g0', 'g1', '(int)gc', ...[0, 1, 2, 3, 4, 5, 6, 7].map(i => `ga[${i}]`),
      ...[0, 1, 2, 3].flatMap(i => [0, 1, 2, 3].map(j => `gm[${i}][${j}]`)),
      'gp.x', '(int)gp.c', ...[0, 1, 2, 3].map(i => `gp.v[${i}]`), 'gq.k', 'gq.p.x', '(int)gq.p.c',
      ...[0, 1, 2, 3].map(i => `gq.p.v[${i}]`), 'gq.pp->x', ...[0, 1, 2, 3].map(i => `gparr[${i}].x`), 'gasto'];
    out.push(`  int hh = gira(${this.int(1, 9)}, g0, g1, 3, 4, 5, 6);`, '  stampa(hh);');
    // Più letture per riga: il programma resta leggibile e sotto le 150 righe.
    for (let i = 0; i < letture.length; i += 6) {
      const gruppo = letture.slice(i, i + 6);
      out.push('  ' + gruppo.map(e => `stampa(${e}); stampa_car(32); hh = hh * 31 + ${e};`).join(' '));
    }
    out.push('  stampa_testo(gb);', '  stampa_testo(gstr);', '  stampa_testo(gs);', '  return hh;', '}');
    return out;
  }

  /** Si richiama permutando i propri argomenti: obbliga il compilatore a spostamenti simultanei e circolari tra registri. */
  private gira(): string[] {
    const v = ['a', 'b', 'c', 'd', 'e', 'f'], perm = v.slice();
    for (let i = 5; i > 0; i--) { const j = this.int(0, i); [perm[i], perm[j]] = [perm[j]!, perm[i]!]; }
    const arg = perm.map(x => (this.p(0.2) ? `${x} + n` : x));
    return ['int gira(int n, int a, int b, int c, int d, int e, int f) {',
      `  if (n <= 0) { return ${v.reduce((t, x) => `(${t}) * 7 + ${x}`)}; }`, `  return gira(n - 1, ${arg.join(', ')});`, '}', ''];
  }

  programma(): string {
    const lim = () => this.pick(LIMITI);
    const out = [
      'struct P { int x; char c; int v[4]; };',
      'struct Q { int k; struct P p; char nome[5]; struct P* pp; };',
      `const int K0 = ${lim()};`,
      `const int K1 = ${lim()};`,
      `int g0 = ${lim()};`,
      `int g1 = ${lim()};`,
      `char gc = ${this.pick(["'a'", "'\\xFF'", '300'])};`,
      `int ga[8] = {${Array.from({ length: this.int(1, 5) }, lim).join(', ')}};`,
      `char gb[16] = "${this.testo()}";`,
      'char gstr[] = "ciao";',   // lunghezza fissa: gli indici mascherati a 3 restano nel vettore
      'int gm[4][4];', 'struct P gp;', 'struct Q gq;', 'struct P gparr[4];',
      'char* gs = "hi";', 'int* gip = 0;', 'struct P* gpp = 0;', 'int gasto = 0;', 'int gchiam = 0;', '',
    ];
    this.globali = [
      { nome: 'g0', t: { k: 'int' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'g1', t: { k: 'int' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gc', t: { k: 'char' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'ga', t: { k: 'ia' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gb', t: { k: 'ca' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gstr', t: { k: 'ca' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gm', t: { k: 'im' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gp', t: { k: 'P' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gq', t: { k: 'Q' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gparr', t: { k: 'Pa' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gs', t: { k: 'pc' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gip', t: { k: 'pi' }, ro: false, loc: 'g', liv: 0 },
      { nome: 'gpp', t: { k: 'pP' }, ro: false, loc: 'g', liv: 0 },
    ];
    // Ogni variabile globale è in scena per tutte le funzioni, ma gip, gs e gpp devono sempre puntare a globali.
    const fns: Fn[] = Array.from({ length: this.int(2, 3 + this.grand) }, (_, k) => this.nuovaFn(k));
    out.push(this.firma(FREC, ['n', 'a']) + ';');
    for (const f of fns) out.push(this.firma(f, f.par.map((_, i) => `p${i}`)) + ';');
    out.push('');
    out.push(...this.gira(), 'int frec(int n, int* a) {', '  if (n < 1 || n > 6) { return *a; }', '  *a = *a + n;',
      '  return frec(n - 1, a) + frec(n - 2, a);', '}', '');
    const chiamabili: Fn[] = [FREC], corpi: string[][] = [];
    for (const f of fns) {
      this.fn = chiamabili.slice();
      corpi.push(this.funzione(f));
      chiamabili.push(f);
    }
    this.fn = chiamabili.slice();
    corpi.push(this.principale());
    // Metà delle volte chi chiama viene prima di chi è chiamato: il linguaggio lo permette.
    out.push(...(this.p(0.5) ? corpi.reverse() : corpi).flat());
    return out.join('\n') + '\n';
  }
}

/** Sorgente Vetro casuale ma valido: stesso seme, stesso testo. `grandezza` allunga il programma (1 = tipico). */
export function generaProgramma(seme: number, opz: { grandezza?: number } = {}): string {
  return new Generatore(seme, opz.grandezza ?? 1).programma();
}

/** Costrutti presenti in un sorgente, per il resoconto di copertura. */
export function costrutti(sorgente: string): string[] {
  return COSTRUTTI.filter(c => c.re.test(sorgente)).map(c => c.nome);
}
