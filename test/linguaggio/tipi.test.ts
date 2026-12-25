import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analizza } from '../../src/linguaggio/parser.ts';
import { controlla, valutaCostante, layoutStruct } from '../../src/linguaggio/tipi.ts';
import { ErroreSorgente, INT, CHAR, punt } from '../../src/contratti/lingua.ts';
import type { Diagnosi, Espr, Structs } from '../../src/contratti/lingua.ts';
import { errori, primoErrore } from './aiuti.ts';

/**
 * Il primo errore deve contenere `testo`, cadere sull'inizio di `marcatore` nel sorgente (riga e colonna
 * calcolate dal sorgente, non scritte a mano) e, se dato, avere un suggerimento che corrisponde a `sugg`.
 */
function attesoErrore(src: string, testo: string, marcatore: string, sugg?: RegExp): Diagnosi {
  const d = primoErrore(src);
  assert.match(d.messaggio, new RegExp(testo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `messaggio: ${d.messaggio}`);
  const atteso = src.indexOf(marcatore);
  assert.ok(atteso >= 0, `marcatore "${marcatore}" non trovato`);
  const riga = src.slice(0, atteso).split('\n').length;
  const col = atteso - (src.lastIndexOf('\n', atteso - 1) + 1) + 1;
  assert.equal(d.pos.inizio, atteso, `inizio di "${d.messaggio}" (atteso su "${marcatore}")`);
  assert.equal(d.pos.riga, riga, `riga di "${d.messaggio}"`);
  assert.equal(d.pos.col, col, `colonna di "${d.messaggio}"`);
  if (sugg) assert.match(d.suggerimento ?? '', sugg);
  return d;
}

test('nome non dichiarato, con suggerimento per distanza di edit <= 2', () => {
  attesoErrore('int main() {\n  int contatore = 0;\n  return contatre;\n}',
    '"contatre" non è stata dichiarata', 'contatre;', /forse intendevi "contatore"\?/);
});

test('nome senza suggerimento se nessuno è vicino', () => {
  const d = primoErrore('int main() { return pippo; }');
  assert.equal(d.suggerimento, undefined);
});

test('puntatore assegnato a puntatore di tipo diverso: cast suggerito', () => {
  attesoErrore('int main() { char *p; int *q; q = p; return 0; }',
    'non posso assegnare char* a int*', 'p; return', /aggiungi un cast: \(int\*\)…/);
});

test('int assegnato a puntatore, e puntatore assegnato a int', () => {
  attesoErrore('int main() { int *p = 5; return 0; }', 'non posso assegnare int a int*', '5;', /\(int\*\)/);
  attesoErrore('int main() { int x = (int)0; int *p; x = p; return 0; }', 'non posso assegnare int* a int', 'p; return');
});

test('0 è assegnabile a un puntatore, un altro intero no', () => {
  assert.deepEqual(errori('int main() { int *p = 0; p = NULL; return 0; }'), []);
  assert.equal(errori('int main() { int *p = 1; return 0; }').length, 1);
});

test('break e continue fuori da un ciclo', () => {
  attesoErrore('int main() {\n  break;\n  return 0;\n}', 'break fuori da un ciclo', 'break;');
  attesoErrore('int main() { if (1) continue; return 0; }', 'continue fuori da un ciclo', 'continue;');
  attesoErrore('int main() { while (1) { break; } break; return 0; }', 'break fuori da un ciclo', 'break; return');
});

test('return con valore in void, return senza valore in int', () => {
  attesoErrore('void f() { return 1; }\nint main() { return 0; }', 'return con un valore in una funzione void', 'return 1');
  attesoErrore('int main() {\n  return;\n}', 'return senza valore in una funzione di tipo int', 'return;');
});

test('variabile void', () => {
  attesoErrore('int main() { void x; return 0; }', 'la variabile x non può essere void', 'void x');
});

test('assegnazione a qualcosa che non è assegnabile', () => {
  attesoErrore('int main() { 1 = 2; return 0; }', 'a sinistra di = serve una variabile', '1 = 2');
  attesoErrore('const int N = 1;\nint main() { N = 2; return 0; }', 'non si può assegnare alla costante "N"', 'N = 2');
});

test('assegnazione di array o struct interi', () => {
  attesoErrore('int main() { int a[2]; int b[2]; a = b; return 0; }', 'non si possono assegnare array', 'a = b');
  attesoErrore('struct S { int x; };\nint main() { struct S a; struct S b; a = b; return 0; }',
    'non si possono assegnare struct', 'a = b');
});

test('& applicato a un non-lvalue', () => {
  attesoErrore('int main() { int *p = &(1 + 2); return 0; }', '& si applica solo a una variabile', '&(1');
});

test('numero di argomenti sbagliato', () => {
  attesoErrore('int f(int a, int b) { return a; }\nint main() { return f(1); }', 'f vuole 2 argomenti, ne hai passati 1', 'f(1)');
});

test('argomento di tipo sbagliato', () => {
  attesoErrore('int f(int *p) { return 0; }\nint main() { int x; return f(x); }', 'non posso assegnare int a int*', 'x);');
});

test('nome doppio nello stesso blocco, ma non in blocchi annidati', () => {
  attesoErrore('int main() {\n  int a;\n  int a;\n  return 0;\n}', '"a" è già dichiarata in questo blocco', 'int a;\n  return');
  assert.deepEqual(errori('int main() { int a; { int a; } return 0; }'), []);
});

test('troppi inizializzatori', () => {
  attesoErrore('int main() { int a[2] = {1, 2, 3}; return 0; }', "troppi inizializzatori: l'array ha 2 elementi", '3}');
});

test('inizializzatore globale non costante', () => {
  attesoErrore('int x = 1;\nint y = x;\nint main() { return 0; }', "l'inizializzatore globale deve essere costante", 'x;\nint main');
});

test('globali ammessi: costanti, stringhe, liste, 0 per i puntatori', () => {
  assert.deepEqual(errori(`const int N = 3; int a = N * sizeof(int) + 'a';
    char s[] = "ciao"; char *p = "x"; int v[N] = {1, 2}; int *q = 0; char c = 300;
    int main() { return a; }`), []);
});

test('globale puntatore con un valore che non è 0 né stringa', () => {
  attesoErrore('int x;\nint *p = &x;\nint main() { return 0; }', 'un puntatore globale si inizializza solo con 0 o con una stringa', '&x');
});

test('più di 8 parametri', () => {
  attesoErrore('int f(int a, int b, int c, int d, int e, int f2, int g, int h, int i) { return 0; }\nint main() { return 0; }',
    'una funzione ha al più 8 parametri', 'int f(');
});

test('struct passata o restituita per valore, con suggerimento', () => {
  attesoErrore('struct S { int x; };\nint f(struct S s) { return 0; }\nint main() { return 0; }',
    'struct passata per valore', 'struct S s', /struct S\*/);
  attesoErrore('struct S { int x; };\nstruct S g() { struct S s; return s; }\nint main() { return 0; }',
    'non può restituire una struct', 'struct S g');
});

test('struct ricorsiva per valore, ma non tramite puntatore', () => {
  attesoErrore('struct S { int x; struct S s; };\nint main() { return 0; }', 'struct S contiene se stessa', 'struct S s;');
  assert.deepEqual(errori('struct S { int x; struct S *next; };\nint main() { return 0; }'), []);
});

test('struct usata prima della definizione per valore: ok; per puntatore: ok; inesistente: errore', () => {
  assert.deepEqual(errori('struct A { struct B b; };\nstruct B { int x; };\nint main() { return 0; }'), []);
  assert.deepEqual(errori('struct A { struct B *b; };\nstruct B { int x; };\nint main() { return 0; }'), []);
  assert.match(primoErrore('struct A { struct Z *z; };\nint main() { return 0; }').messaggio, /struct Z non dichiarata/);
});

test('campo inesistente con suggerimento, e uso sbagliato di . e ->', () => {
  attesoErrore('struct P { int x; };\nint main() { struct P p; return p.y; }', 'la struct P non ha un campo "y"', 'p.y', /forse intendevi "x"\?/);
  attesoErrore('struct P { int x; };\nint main() { struct P *p; return p.x; }', '. si applica solo a una struct', 'p.x', /usa -> al posto di \./);
});

test('aritmetica sui puntatori: somma di due puntatori, void*, confronto incompatibile', () => {
  attesoErrore('int main() { int *p; int *q; int r = p + q; return 0; }', 'non si sommano due puntatori', 'p + q');
  attesoErrore('int main() { void *p; p = p + 1; return 0; }', 'aritmetica su void*', 'p + 1');
  attesoErrore('int main() { int *p; char *q; return p == q; }', 'non posso confrontare int* con char*', 'p == q');
});

test('* su void* e su un intero', () => {
  attesoErrore('int main() { void *p; return *p; }', 'non si può dereferenziare un void*', '*p; }');
  attesoErrore('int main() { int x; return *x; }', '* si applica solo a un puntatore', '*x');
});

test('operatori non validi sui puntatori', () => {
  attesoErrore('int main() { int *p; return p * 2; }', "l'operatore * non si applica ai puntatori", 'p * 2');
});

test('main mancante e main con firma sbagliata', () => {
  attesoErrore('int f() { return 0; }', 'manca la funzione main', 'int f', undefined);
  attesoErrore('char main() { return 0; }', 'main deve essere int main()', 'char main');
});

test('funzione definita due volte o con firma diversa', () => {
  attesoErrore('int f() { return 0; }\nint f() { return 1; }\nint main() { return 0; }', 'la funzione f è già definita', 'int f() { return 1');
  attesoErrore('int f(int a);\nint f(char a) { return 0; }\nint main() { return 0; }', 'firma diversa', 'int f(char');
  assert.deepEqual(errori('int f(int a);\nint f(int b) { return b; }\nint main() { return f(2); }'), []);
});

test('chiamata di una funzione non dichiarata e di una variabile', () => {
  attesoErrore('int main() { return fuori(1); }', 'la funzione "fuori" non è stata dichiarata', 'fuori');
  attesoErrore('int main() { int x; return x(1); }', '"x" non è una funzione', 'x(1)');
});

test('funzione usata come valore', () => {
  attesoErrore('int f() { return 0; }\nint main() { int x = f; return 0; }', 'le funzioni non sono valori', 'f;');
});

test('chiamate di sistema: non ridefinibili, e usabili', () => {
  attesoErrore('int stampa(int x) { return 0; }\nint main() { return 0; }', 'è una chiamata di sistema e non si può ridefinire', 'int stampa');
  assert.deepEqual(errori('int main() { stampa(1); stampa_testo("x"); return leggi_car(); }'), []);
});

test('condizione con struct, rami del ?: incompatibili', () => {
  attesoErrore('struct S { int x; };\nint main() { struct S s; if (s) return 1; return 0; }',
    'la condizione deve essere un intero o un puntatore', 's)');
  attesoErrore('int main() { int *p; int x = 1 ? p : 2; return 0; }', 'i due rami di ?: hanno tipi diversi', '1 ? p');
});

test('?: con puntatore e 0 dà il puntatore', () => {
  assert.deepEqual(errori('int main() { int x; int *p = 1 ? &x : 0; return 0; }'), []);
});

test('cast a struct o a void non ammessi; cast tra int, char e puntatori sì', () => {
  attesoErrore('struct S { int x; };\nint main() { struct S s; s = (struct S)1; return 0; }', 'cast a struct S non ammesso', '(struct S)1');
  assert.deepEqual(errori('int main() { int *p = (int*)(char)65; return (int)p; }'), []);
});

test('sizeof di void', () => {
  attesoErrore('int main() { return sizeof(void); }', 'sizeof di void', 'sizeof(void)');
});

test('indice non valido e indicizzazione di un intero', () => {
  attesoErrore('int main() { int x; return x[0]; }', '[] si applica solo ad array o puntatori', 'x[0]');
  attesoErrore('int main() { int a[2]; int *p; return a[p]; }', "l'indice deve essere un intero", 'p]');
});

test('dimensione di array <= 0 è segnalata dal parser', () => {
  attesoErrore('int main() { int a[0]; return 0; }', 'dimensione di array <= 0', '0]');
});

test('più errori in un solo file, in ordine di posizione', () => {
  const d = errori(`int main() {
    int x = y;
    int *p = 5;
    break;
    return 0;
  }`);
  assert.equal(d.length, 3);
  assert.deepEqual(d.map(x => x.pos.riga), [2, 3, 4]);
});

test('errori di tipo per una riga sola non sono ripetuti', () => {
  assert.equal(errori('int main() { int *p = q + r; return 0; }').length, 2);
});

test('valutaCostante: operatori, divisione per zero e cast', () => {
  const ctx = { costante: (n: string) => (n === 'N' ? 4 : undefined), structs: new Map() as Structs };
  const ex = (src: string): Espr => (analizza(`int main() { return ${src}; }`).dichiarazioni[0] as any).corpo.corpo[0].valore;
  assert.equal(valutaCostante(ex('N * 2 - 1'), ctx), 7);
  assert.equal(valutaCostante(ex('(char)300'), ctx), 44);
  assert.equal(valutaCostante(ex('~0 >> 1'), ctx), -1);   // >> è aritmetico
  assert.equal(valutaCostante(ex('!N'), ctx), 0);
  assert.equal(valutaCostante(ex('N ? 3 : 9'), ctx), 3);
  assert.throws(() => valutaCostante(ex('1 % (N - 4)'), ctx), (e: unknown) => e instanceof ErroreSorgente && /divisione per zero/.test(e.message));
  assert.throws(() => valutaCostante(ex('x'), ctx), /non è una costante/);
});

test('layout delle struct con char, int, annidate e array', () => {
  const vuoto: Structs = new Map();
  const a = layoutStruct('A', [{ nome: 'c', tipo: CHAR }, { nome: 'i', tipo: INT }, { nome: 'd', tipo: CHAR }, { nome: 'arr', tipo: { k: 'array', di: CHAR, n: 3 } }], vuoto);
  assert.deepEqual(a.campi.map(c => c.offset), [0, 4, 8, 9]);
  assert.equal(a.dim, 12);
  assert.equal(a.allin, 4);
  const structs: Structs = new Map([['A', a]]);
  const b = layoutStruct('B', [{ nome: 'c', tipo: CHAR }, { nome: 'a', tipo: { k: 'struct', nome: 'A' } }, { nome: 'p', tipo: punt(INT) }], structs);
  assert.deepEqual(b.campi.map(c => c.offset), [0, 4, 16]);
  assert.equal(b.dim, 20);
});

test('sizeof di struct annidate nel programma', () => {
  const src = `struct A { char c; int i; char d; };
struct B { char c; struct A a; char z; };
int main() { return sizeof(struct B); }`;
  assert.doesNotThrow(() => controlla(analizza(src)));
});

test('controllo: sorgente corretto restituisce l albero annotato', () => {
  const t = controlla(analizza('int g = 2; int main() { int x = g + 1; return x; }'));
  assert.equal(t.globali.length, 1);
  assert.ok(t.funzioni.has('main'));
  const ret = (t.dichiarazioni[1] as any).corpo.corpo[1];
  assert.equal(ret.valore.tipo.k, 'int');
});

test('richiediMain = falso accetta un file senza main', () => {
  assert.doesNotThrow(() => controlla(analizza('int f() { return 1; }'), { richiediMain: false }));
  assert.throws(() => controlla(analizza('int f() { return 1; }')), ErroreSorgente);
});

test('stringa assegnata a puntatore a char, e a puntatore di altro tipo', () => {
  assert.deepEqual(errori('int main() { char *s = "ciao"; char t[] = "x"; return s[0]; }'), []);
  attesoErrore('int main() { int *p = "ciao"; return 0; }', 'non posso assegnare char* a int*', '"ciao"');
});
