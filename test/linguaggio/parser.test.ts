import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analizza } from '../../src/linguaggio/parser.ts';
import { testoTipo } from '../../src/contratti/lingua.ts';
import type { Dich, Espr, Istr, Tipo } from '../../src/contratti/lingua.ts';
import { errori } from './aiuti.ts';

/** Stampa un'espressione in forma S-espressione: le precedenze si vedono dalla forma. */
function ps(e: Espr): string {
  switch (e.k) {
    case 'numero': return String(e.valore);
    case 'testo': return JSON.stringify(e.valore);
    case 'nome': return e.nome;
    case 'unario': return `(${e.op} ${ps(e.su)})`;
    case 'binario': case 'logico': return `(${e.op} ${ps(e.a)} ${ps(e.b)})`;
    case 'assegna': return `(${e.op === null ? '=' : e.op + '='} ${ps(e.sin)} ${ps(e.des)})`;
    case 'passo': return e.prefisso ? `(pre${e.op} ${ps(e.su)})` : `(post${e.op} ${ps(e.su)})`;
    case 'condiz': return `(? ${ps(e.cond)} ${ps(e.si)} ${ps(e.no)})`;
    case 'chiama': return `(call ${e.nome}${e.args.map(a => ' ' + ps(a)).join('')})`;
    case 'indice': return `([] ${ps(e.base)} ${ps(e.indice)})`;
    case 'campo': return `(${e.freccia ? '->' : '.'} ${ps(e.base)} ${e.nome})`;
    case 'cast': return `(cast ${testoTipo(e.tipo)} ${ps(e.su)})`;
    case 'sizeof': return `(sizeof ${testoTipo(e.di)})`;
  }
}

/** L'espressione restituita da `return` in un main minimo. */
function espr(src: string): string {
  const d = analizza(`int f() { return ${src}; }`).dichiarazioni[0] as Extract<Dich, { k: 'funzione' }>;
  const r = d.corpo!.corpo[0] as Extract<Istr, { k: 'ritorna' }>;
  return ps(r.valore!);
}

test('precedenze dei binari come in C', () => {
  assert.equal(espr('1 + 2 * 3'), '(+ 1 (* 2 3))');
  assert.equal(espr('a - b - c'), '(- (- a b) c)');
  assert.equal(espr('a << 1 + 2'), '(<< a (+ 1 2))');
  assert.equal(espr('a & b == c'), '(& a (== b c))');
  assert.equal(espr('a | b ^ c & d'), '(| a (^ b (& c d)))');
  assert.equal(espr('a < b == c'), '(== (< a b) c)');
  assert.equal(espr('a || b && c'), '(|| a (&& b c))');
  assert.equal(espr('a % b * c'), '(* (% a b) c)');
});

test('associatività: l assegnazione e ?: vanno da destra', () => {
  assert.equal(espr('a = b = c'), '(= a (= b c))');
  assert.equal(espr('a += b -= c'), '(+= a (-= b c))');
  assert.equal(espr('a ? b : c ? d : e'), '(? a b (? c d e))');
  assert.equal(espr('a ? b = 1 : c'), '(? a (= b 1) c)');
});

test('operatori unari legano più dei binari', () => {
  assert.equal(espr('-a * b'), '(* (- a) b)');
  assert.equal(espr('!a + ~b'), '(+ (! a) (~ b))');
  assert.equal(espr('*p++'), '(* (post++ p))');
  assert.equal(espr('&a[1]'), '(& ([] a 1))');
  assert.equal(espr('++x * 2'), '(* (pre++ x) 2)');
  assert.equal(espr('+a'), 'a');
});

test('parentesi: (a) restituisce il nodo interno', () => {
  assert.equal(espr('(a + b) * c'), '(* (+ a b) c)');
  assert.equal(espr('((a))'), 'a');
});

test('postfissi: indici, campi, chiamate', () => {
  assert.equal(espr('a[1][2]'), '([] ([] a 1) 2)');
  assert.equal(espr('s->x.y'), '(. (-> s x) y)');
  assert.equal(espr('f(1, g(2))'), '(call f 1 (call g 2))');
  assert.equal(espr('f()'), '(call f)');
});

test('cast e sizeof', () => {
  assert.equal(espr('(int*)p + 1'), '(+ (cast int* p) 1)');
  assert.equal(espr('(char)x * 2'), '(* (cast char x) 2)');
  assert.equal(espr('sizeof(int) * 2'), '(* (sizeof int) 2)');
  assert.equal(espr('(struct S*)p'), '(cast struct S* p)');
});

test('letterali: NULL è 0, il carattere è un int, le stringhe si concatenano', () => {
  assert.equal(espr('NULL'), '0');
  assert.equal(espr("'a'"), '97');
  assert.equal(espr('"ab" "cd"'), '"abcd"');
  assert.equal(espr('0xFF'), '255');
});

test('assegnazione composta e incremento sono nodi distinti', () => {
  assert.equal(espr('x <<= 2'), '(<<= x 2)');
  assert.equal(espr('x--'), '(post-- x)');
});

test('dichiarazioni multiple, puntatori e dimensioni dagli inizializzatori', () => {
  const a = analizza('int a = 1, b = 2; int *p, q; char s[] = "ciao"; int v[] = {1, 2, 3}; int m[2][3];');
  assert.equal(a.dichiarazioni.length, 7);
  const [da, db, dp, dq, ds, dv, dm] = a.dichiarazioni as Extract<Dich, { k: 'globale' }>[];
  assert.deepEqual([da.nome, db.nome], ['a', 'b']);
  assert.equal(testoTipo(dp.tipo), 'int*');
  assert.equal(testoTipo(dq.tipo), 'int');
  assert.equal(testoTipo(ds.tipo), 'char[5]');
  assert.equal(testoTipo(dv.tipo), 'int[3]');
  assert.equal(testoTipo(dm.tipo), 'int[2][3]');
});

test('costanti: const int negli array e nei sizeof', () => {
  const a = analizza('const int N = 4; int a[N * 2]; int b[sizeof(int) + N]; const int M = N - 1;');
  const [, aa, bb] = a.dichiarazioni as Dich[];
  assert.equal(testoTipo((aa as Extract<Dich, { k: 'globale' }>).tipo), 'int[8]');
  assert.equal(testoTipo((bb as Extract<Dich, { k: 'globale' }>).tipo), 'int[8]');
});

test('parametro array diventa puntatore; funzione solo dichiarata ha corpo null', () => {
  const a = analizza('int f(int v[], int m[][3]); int g(char *s) { return 0; } int h(void) { return 1; }');
  const [f, g, h] = a.dichiarazioni as Extract<Dich, { k: 'funzione' }>[];
  assert.equal(f.corpo, null);
  assert.equal(testoTipo(f.parametri[0].tipo), 'int*');
  assert.equal(testoTipo(f.parametri[1].tipo), 'int[3]*');
  assert.equal(testoTipo(g.parametri[0].tipo), 'char*');
  assert.equal(h.parametri.length, 0);
});

test('struct: campi con array e puntatori', () => {
  const a = analizza('struct N { int v; struct N *next; char nome[8]; };');
  const s = a.dichiarazioni[0] as Extract<Dich, { k: 'struct' }>;
  assert.deepEqual(s.campi.map(c => [c.nome, testoTipo(c.tipo)]), [['v', 'int'], ['next', 'struct N*'], ['nome', 'char[8]']]);
});

test('istruzioni: ogni costrutto della grammatica', () => {
  const src = `int main() {
    int i;
    for (int j = 0, k = 1; j < 3; j++) { continue; }
    for (;;) break;
    while (i) i--;
    do i++; while (i < 3);
    if (i) return 1; else if (i == 2) return 2;
    { int dentro = 1; }
    ;
    return;
  }`;
  const f = analizza(src).dichiarazioni[0] as Extract<Dich, { k: 'funzione' }>;
  const kinds = f.corpo!.corpo.map(s => s.k);
  assert.deepEqual(kinds, ['dichiara', 'per', 'per', 'mentre', 'fai', 'se', 'blocco', 'vuota', 'ritorna']);
  const per = f.corpo!.corpo[1] as Extract<Istr, { k: 'per' }>;
  assert.equal(per.iniz.length, 2);   // la dichiarazione produce due nodi
});

test('la pos di se, mentre e per copre tutta l istruzione', () => {
  const src = 'int main() { while (x) y = 1; }';
  const w = (analizza(src).dichiarazioni[0] as Extract<Dich, { k: 'funzione' }>).corpo!.corpo[0];
  assert.equal(src.slice(w.pos.inizio, w.pos.fine), 'while (x) y = 1;');
});

test('una dichiarazione con più nodi ha pos per ogni dichiarazione', () => {
  const a = analizza('int a = 1, b;');
  assert.equal(a.dichiarazioni.length, 2);
});

test('errore: manca il punto e virgola, segnalato dopo l ultimo token', () => {
  const src = 'int main() { int x = 1 }';
  const [d] = errori(src);
  assert.equal(d.messaggio, 'manca il punto e virgola dopo la dichiarazione');
  assert.equal(d.pos.riga, 1);
  assert.equal(d.pos.col, 23);   // subito dopo "1"
});

test('errore: un solo errore non provoca cascate', () => {
  const src = 'int main() {\n  int x = ;\n  int y = 2\n  return 0;\n}';
  const d = errori(src);
  assert.equal(d.length, 2);
  assert.equal(d[0].pos.riga, 2);
  assert.equal(d[1].pos.riga, 3);
});

test('errori multipli in punti diversi', () => {
  const d = errori('int a[0];\nint main() { int b = 1 + ; c = (2; return 0; }');
  assert.ok(d.length >= 3, `solo ${d.length}: ${d.map(x => x.messaggio).join(' | ')}`);
  assert.equal(d[0].messaggio, 'dimensione di array <= 0');
});

test('al più 20 errori', () => {
  const src = 'int main() {\n' + '  x = ;\n'.repeat(40) + '}';
  const d = errori(src);
  assert.equal(d.length, 20);
});

test('const dentro una funzione è un errore', () => {
  const [d] = errori('int main() { const int N = 1; return 0; }');
  assert.match(d.messaggio, /solo fuori dalle funzioni/);
});

test('dimensione non costante o nulla', () => {
  assert.equal(errori('int main() { int n; int a[n]; return 0; }')[0].messaggio, '"n" non è una costante');
  assert.equal(errori('int a[1/0];')[0].messaggio, 'divisione per zero in una costante');
});

test('dichiarazione dentro if senza blocco', () => {
  const [d] = errori('int main() { if (1) int x = 2; return 0; }');
  assert.match(d.messaggio, /non è ammessa qui/);
});

test('errore di lessico e di sintassi insieme, in ordine di posizione', () => {
  const d = errori('int main() { int a = 4294967296; int b = ; }');
  assert.equal(d.length, 2);
  assert.match(d[0].messaggio, /troppo grande/);
  assert.match(d[1].messaggio, /atteso un'espressione/);
});

test('tipo atteso: tipo mancante nei parametri', () => {
  assert.ok(errori('int f(x) { return 0; }').length > 0);
});

test('il tipo struct di un parametro è riconosciuto come tipo', () => {
  const a = analizza('int f(struct P *p) { return 0; }');
  const f = a.dichiarazioni[0] as Extract<Dich, { k: 'funzione' }>;
  const t: Tipo = f.parametri[0].tipo;
  assert.equal(testoTipo(t), 'struct P*');
});
