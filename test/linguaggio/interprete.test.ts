import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esegui, main, uscita, valore } from './aiuti.ts';
import { analizza } from '../../src/linguaggio/parser.ts';
import { controlla } from '../../src/linguaggio/tipi.ts';
import { interpreta } from '../../src/linguaggio/interprete.ts';

// ----- aritmetica a 32 bit -----

test('overflow con segno e avvolgimento modulo 2^32', () => {
  assert.equal(valore('2147483647 + 1'), '-2147483648');
  assert.equal(valore('65536 * 65536'), '0');
  assert.equal(valore('46341 * 46341'), '-2147479015');
});

test('stampa del MIN e divisioni limite', () => {
  assert.equal(valore('-2147483647 - 1'), '-2147483648');
  assert.equal(valore('(-2147483647 - 1) / -1'), '-2147483648');
  assert.equal(valore('(-2147483647 - 1) % -1'), '0');
});

test('x/0 = -1, x%0 = x, divisione e resto troncano verso zero', () => {
  assert.equal(valore('7 / 0'), '-1');
  assert.equal(valore('7 % 0'), '7');
  assert.equal(valore('-7 / 2'), '-3');
  assert.equal(valore('-7 % 2'), '-1');
});

test('scorrimenti: 5 bit bassi del conteggio, >> aritmetico', () => {
  assert.equal(valore('1 << 33'), '2');
  assert.equal(valore('1 << 31'), '-2147483648');
  assert.equal(valore('-16 >> 2'), '-4');
  assert.equal(valore('0xFFFFFFFF'), '-1');
});

test('bit a bit e confronti restituiscono 0 o 1', () => {
  assert.equal(valore('(5 & 3) | (8 ^ 1)'), '9');
  assert.equal(valore('~5'), '-6');
  assert.equal(valore('(3 < 4) + (4 <= 4) + (5 > 9) + (1 != 1)'), '2');
});

test('la costante intera dei letterali non sfora il tipo', () => {
  assert.equal(valore("'a' + 1"), '98');
  assert.equal(valore('!0 + !5'), '1');
});

// ----- ordine di valutazione -----

test('x + (x = 3): il primo operando è il vecchio x', () => {
  assert.equal(valore('x + (x = 3)', 'int x = 1;'), '4');
  assert.equal(valore('x * (x = 5)', 'int x = 2;'), '10');
});

test('a[i++] = i: prima l indirizzo, poi il valore', () => {
  assert.equal(uscita(main('int a[3]; int i = 0; a[i++] = i; stampa(a[0]); stampa(a[1]); stampa(i);')), '101');
});

test('a[i] = (i = 1): l indirizzo di a[i] è calcolato prima di i = 1', () => {
  assert.equal(uscita(main('int a[2]; int i = 0; a[i] = (i = 1); stampa(a[0]); stampa(a[1]);')), '10');
});

test('a += f() dove f modifica a: si legge a prima di chiamare f', () => {
  const src = main('stampa(a);', 'int a = 1; int f() { a = 10; return 5; }').replace('stampa(a);', 'a += f(); stampa(a);');
  assert.equal(uscita(src), '6');
});

test('argomenti valutati da sinistra a destra', () => {
  const src = `int c = 0; int nx() { c++; return c; }
  int g(int a, int b) { return a * 10 + b; }
  int main() { stampa(nx() * 10 + nx()); stampa(g(nx(), nx())); return 0; }`;
  assert.equal(uscita(src), '1234');
});

// ----- corto circuito -----

test('&& e || non valutano il secondo operando quando non serve', () => {
  const src = main('stampa(0 && f()); stampa(1 || f()); stampa(3 && 0); stampa(0 || 5); stampa(n);',
    'int n = 0; int f() { n++; return 1; }');
  assert.equal(uscita(src), '01010');
});

test('?: valuta solo il ramo scelto', () => {
  assert.equal(uscita(main('int n = 0; stampa(1 ? 10 : (n = 9)); stampa(n);')), '100');
});

// ----- puntatori -----

test('puntatori: lettura, scrittura, aritmetica, differenze', () => {
  const src = main(`int v[4] = {10, 20, 30, 40}; int *p = v; int a = 1; int *q = &a;
    *q = 7; stampa(a); stampa(*(p + 2)); stampa(p[3]); stampa(&v[3] - p); stampa(p + 1 == &v[1]);`);
  assert.equal(uscita(src), '7304031');
});

test('puntatori a char: differenze e confronti senza segno', () => {
  const src = main(`char s[] = "hello"; char *q = s + 4; stampa(*q); stampa(q - s);
    stampa(&s[1] < &s[2]); stampa(s + 0 == s);`);
  assert.equal(uscita(src), '111411');
});

test('NULL e confronto con 0', () => {
  assert.equal(uscita(main('int *p = NULL; if (p == 0) stampa(1); else stampa(2); p = (int*)5; if (p != 0) stampa(3);')), '13');
});

test('puntatore a puntatore', () => {
  assert.equal(uscita(main('int x = 4; int *p = &x; int **pp = &p; **pp = 9; stampa(x);')), '9');
});

// ----- char a 8 bit -----

test('char avvolge: assegnazione, ++, --, += e prefisso/postfisso', () => {
  assert.equal(uscita(main('char c = 300; stampa(c);')), '44');
  assert.equal(uscita(main('char c = 255; stampa(c++); stampa(c);')), '2550');
  assert.equal(uscita(main('char c = 0; stampa(--c);')), '255');
  assert.equal(uscita(main('char c = 250; c += 10; stampa(c);')), '4');
  assert.equal(uscita(main('char c = 127; c = c + 1; stampa(c);')), '128');
  assert.equal(uscita(main('char c = 255; c++; stampa(c);')), '0');
});

test('char nell aritmetica diventa int; cast a char tiene gli 8 bit bassi', () => {
  assert.equal(uscita(main("char c = 200; stampa(c + c); stampa((char)511);")), '400255');
});

test('il valore di un assegnamento a char è quello salvato', () => {
  assert.equal(uscita(main('char c; int x = (c = 260); stampa(x);')), '4');
});

// ----- inizializzazioni -----

test('globali e locali inizializzati, resto a zero', () => {
  const src = `int g = 5; char c = 65; int v[] = {1, 2, 3}; char s[] = "hi"; char *p = "ok";
  int main() { int a[5] = {7}; stampa(g); stampa_car(c); stampa(v[2]); stampa_testo(s); stampa(a[0]); stampa(a[4]); stampa_testo(p); return 0; }`;
  assert.equal(uscita(src), '5A3hi70ok');
});

test('stringhe concatenate e sequenze di escape', () => {
  assert.equal(uscita(main('stampa_testo("ab" "cd\\tx\\n");')), 'abcd\tx\n');
  assert.equal(uscita(main('char s[] = "abc"; stampa(s[1]);')), '98');
});

// ----- matrici -----

test('matrici bidimensionali', () => {
  const src = main(`int m[3][4]; int i; int j;
    for (i = 0; i < 3; i++) for (j = 0; j < 4; j++) m[i][j] = i * 4 + j;
    stampa(m[2][1]); int *r = m[1]; stampa(r[2]); stampa(*(*(m + 1) + 3));`);
  assert.equal(uscita(src), '967');
});

// ----- strutture -----

test('struct collegate in lista, con puntatori', () => {
  const src = `struct N { int v; struct N *next; };
  int main() {
    struct N a; struct N b; struct N c;
    a.v = 1; a.next = &b; b.v = 2; b.next = &c; c.v = 3; c.next = 0;
    struct N *p = &a;
    while (p) { stampa(p->v); p = p->next; }
    return 0;
  }`;
  assert.equal(uscita(src), '123');
});

test('campi char e int con layout corretto', () => {
  const src = `struct S { char c; int i; char d; char arr[3]; };
  int main() { struct S s; struct S *p = &s; s.c = 1; s.i = 300; s.d = 2; s.arr[2] = 9;
    stampa(p->c); stampa(p->i); stampa(p->d); stampa(p->arr[2]); stampa(sizeof(struct S)); return 0; }`;
  assert.equal(uscita(src), '13002912');   // sizeof: 12 byte
});

// ----- ricorsione -----

test('fattoriale, hanoi, ackermann', () => {
  const src = `int fatt(int n) { if (n <= 1) return 1; return n * fatt(n - 1); }
  int mosse = 0;
  void hanoi(int n, int da, int a, int via) { if (n == 0) return; hanoi(n - 1, da, via, a); mosse++; hanoi(n - 1, via, a, da); }
  int ack(int m, int n) { if (m == 0) return n + 1; if (n == 0) return ack(m - 1, 1); return ack(m - 1, ack(m, n - 1)); }
  int main() { stampa(fatt(10)); stampa_car(' '); hanoi(10, 1, 3, 2); stampa(mosse); stampa_car(' ');
    stampa(ack(2, 3)); stampa_car(' '); stampa(ack(3, 3)); return 0; }`;
  assert.equal(uscita(src), '3628800 1023 9 61');
});

test('ricorsione profonda: 2000 livelli reggono', () => {
  const src = `int d(int n) { if (n == 0) return 0; return 1 + d(n - 1); }
  int main() { stampa(d(2000)); return 0; }`;
  assert.equal(uscita(src), '2000');
});

test('ricorsione infinita: stack esaurito con posizione', () => {
  const e = esegui('int r(int n) { return r(n + 1); }\nint main() { return r(0); }');
  assert.equal(e.stato, 'errore');
  assert.equal(e.errore, 'stack esaurito');
  assert.ok(e.pos);
});

// ----- controllo di flusso -----

test('break e continue in for, while e do', () => {
  assert.equal(uscita(main('int i; for (i = 0; i < 10; i++) { if (i == 3) continue; if (i == 6) break; stampa(i); }')), '01245');
  assert.equal(uscita(main('int i = 0; while (i < 6) { i++; if (i % 2) continue; stampa(i); }')), '246');
  assert.equal(uscita(main('int i = 0; do { i++; if (i == 2) continue; stampa(i); } while (i < 4);')), '134');
});

test('break interrompe solo il ciclo più interno', () => {
  assert.equal(uscita(main('int i; int j; for (i = 0; i < 3; i++) for (j = 0; j < 5; j++) { if (j == 2) break; stampa(j); }')), '010101');
});

test('return dentro i cicli', () => {
  assert.equal(uscita(`int trova(int n) { int i; for (i = 0; i < 100; i++) { int k = i; while (1) { if (k == n) return i; break; } } return -1; }
  int main() { stampa(trova(7)); return 0; }`), '7');
});

test('funzione senza return dà 0; main dà il codice di uscita', () => {
  const e = esegui('int f() { int x = 1; } int main() { return f() + 300; }');
  assert.equal(e.stato, 'finito');
  assert.equal(e.codice, 300);
});

test('esci dentro una funzione termina subito con il codice', () => {
  const e = esegui('void fine(int c) { esci(c); }\nint main() { stampa(1); fine(7); stampa(2); return 0; }');
  assert.equal(e.stato, 'finito');
  assert.equal(e.uscita, '1');
  assert.equal(e.codice, 7);
});

// ----- ingresso, uscita, errori a runtime -----

test('leggi_car prende dall ingresso e restituisce -1 alla fine', () => {
  const src = main('int c; while ((c = leggi_car()) != -1) stampa_car(c);');
  assert.equal(uscita(src, 'abc'), 'abc');
});

test('accesso al puntatore nullo e fuori memoria: errore con posizione', () => {
  const nullo = esegui(main('int *p = NULL; return *p;'));
  assert.equal(nullo.stato, 'errore');
  assert.match(nullo.errore ?? '', /puntatore nullo/);
  assert.equal(nullo.pos?.riga, 3);
  const fuori = esegui(main('int *p = (int*)1073741824; return *p;'));
  assert.equal(fuori.stato, 'errore');
  assert.match(fuori.errore ?? '', /fuori dai limiti/);
});

test('chiamata di sistema non nuda: serve il sistema operativo', () => {
  const e = esegui(main('return apri("x", 0);'));
  assert.equal(e.stato, 'errore');
  assert.match(e.errore ?? '', /serve il sistema operativo/);
});

test('troppi passi: loop infinito interrotto dal limite', () => {
  const e = esegui(main('while (1) ; return 0;'), { maxPassi: 10000 });
  assert.equal(e.stato, 'troppi passi');
});

test('funzione dichiarata e mai definita: errore a runtime solo se chiamata', () => {
  assert.equal(esegui('int f(int a);\nint main() { return 0; }').stato, 'finito');
  const e = esegui('int f(int a);\nint main() { return f(1); }');
  assert.equal(e.stato, 'errore');
  assert.match(e.errore ?? '', /non ha un corpo/);
});

test('la memoria dei locali è azzerata a ogni chiamata', () => {
  const src = `int f(int r) { int x; if (r == 0) x = 9; return x; }
  int main() { f(0); stampa(f(1)); return 0; }`;
  assert.equal(uscita(src), '0');
});

test('velocità: un milione di iterazioni in tempo ragionevole', () => {
  const inizio = Date.now();
  const e = esegui(main('int i; int s = 0; for (i = 0; i < 1000000; i++) s += i; stampa(s);'));
  assert.equal(e.stato, 'finito');
  assert.equal(e.uscita, String(499999500000 | 0));   // la somma avvolge modulo 2^32
  assert.ok(Date.now() - inizio < 8000, `troppo lento: ${Date.now() - inizio} ms`);
});

// ----- programmi lunghi -----

test('ordinamento a bolle di un array', () => {
  const src = `int v[10] = {5, 3, 9, 1, 7, 2, 8, 6, 4, 0};
  int main() {
    int i; int j; int t;
    for (i = 0; i < 10; i++)
      for (j = 0; j + 1 < 10 - i; j++)
        if (v[j] > v[j + 1]) { t = v[j]; v[j] = v[j + 1]; v[j + 1] = t; }
    for (i = 0; i < 10; i++) { stampa(v[i]); stampa_car(' '); }
    return 0;
  }`;
  assert.equal(uscita(src), '0 1 2 3 4 5 6 7 8 9 ');
});

test('crivello di Eratostene: primi sotto 100', () => {
  const src = `int main() {
    char primo[100]; int i; int j; int n = 0; int ultimo = 0;
    for (i = 0; i < 100; i++) primo[i] = 1;
    primo[0] = 0; primo[1] = 0;
    for (i = 2; i * i < 100; i++)
      if (primo[i]) for (j = i * i; j < 100; j += i) primo[j] = 0;
    for (i = 0; i < 100; i++) if (primo[i]) { n++; ultimo = i; }
    stampa(n); stampa_car(' '); stampa(ultimo);
    return 0;
  }`;
  assert.equal(uscita(src), '25 97');
});

test('lista concatenata con nodi in un array usato come heap', () => {
  const src = `struct Nodo { int v; struct Nodo *next; };
  struct Nodo heap[50];
  int prossimo = 0;
  struct Nodo *nuovo(int v) { struct Nodo *n = &heap[prossimo]; prossimo++; n->v = v; n->next = 0; return n; }
  int main() {
    struct Nodo *testa = 0;
    int i; int somma = 0;
    for (i = 1; i <= 10; i++) { struct Nodo *n = nuovo(i); n->next = testa; testa = n; }
    struct Nodo *p = testa;
    while (p) { somma += p->v; p = p->next; }
    stampa(somma); stampa_car(' ');
    struct Nodo *inv = 0;
    while (testa) { struct Nodo *s = testa->next; testa->next = inv; inv = testa; testa = s; }
    stampa(inv->v); stampa_car(' '); stampa(inv->next->v);
    return 0;
  }`;
  assert.equal(uscita(src), '55 1 2');
});

test('n regine: 6 regine hanno 4 soluzioni, 8 ne hanno 92', () => {
  const src = `int n; int col[10]; int conta = 0;
  int ok(int r, int c) { int i; for (i = 0; i < r; i++) { if (col[i] == c) return 0; if (col[i] - c == r - i) return 0; if (c - col[i] == r - i) return 0; } return 1; }
  void prova(int r) { int c; if (r == n) { conta++; return; } for (c = 0; c < n; c++) if (ok(r, c)) { col[r] = c; prova(r + 1); } }
  int main() { n = 6; prova(0); stampa(conta); stampa_car(' '); conta = 0; n = 8; prova(0); stampa(conta); return 0; }`;
  assert.equal(uscita(src), '4 92');
});

test('senza main, con il controllo che non lo chiede: errore di Vetro, non eccezione', () => {
  const e = interpreta(controlla(analizza('int f() { return 1; }'), { richiediMain: false }));
  assert.equal(e.stato, 'errore');
  assert.equal(e.errore, 'manca la funzione main');
});
