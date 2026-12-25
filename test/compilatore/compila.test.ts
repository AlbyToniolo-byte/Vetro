// Ogni programma viene eseguito dall'interprete dell'albero e dal processore, con ogni ottimizzazione da sola e con tutte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compila } from '../../src/compilatore/compila.ts';
import { NESSUNA, TUTTE } from '../../src/contratti/ir.ts';
import type { Opzioni } from '../../src/contratti/ir.ts';
import { Macchina } from '../../src/cpu/macchina.ts';
import { interpreta } from '../../src/linguaggio/interprete.ts';
import { ambienteNudo } from '../../src/motore/ambiente.ts';
import { ESEMPI } from '../../src/ui/esempi.ts';

const VARIANTI: Opzioni[] = [NESSUNA, { ...NESSUNA, costanti: true }, { ...NESSUNA, sottoespressioni: true }, { ...NESSUNA, codiceMorto: true }, { ...NESSUNA, registri: true }, TUTTE];
function esegui(sorgente: string, ottimizzazioni: Opzioni, ingresso = '') {
  const c = compila(sorgente, { ottimizzazioni }), m = new Macchina();
  m.ambiente = ambienteNudo; m.metti(ingresso); m.carica(c.programma);
  m.esegui(20_000_000);
  return { uscita: m.prendiUscita(), codice: m.codiceUscita, esito: m.esito, guasto: m.guasto, c, m };
}
function uguali(nome: string, sorgente: string, atteso?: { uscita?: string; codice?: number }, ingresso = '') {
  test(nome, () => {
    const o = interpreta(compila(sorgente).albero, { ingresso });
    assert.equal(o.stato, 'finito', o.errore);
    if (atteso?.uscita !== undefined) assert.equal(o.uscita, atteso.uscita);
    if (atteso?.codice !== undefined) assert.equal(o.codice, atteso.codice);
    for (const v of VARIANTI) {
      const r = esegui(sorgente, v, ingresso);
      assert.deepEqual({ esito: r.esito, uscita: r.uscita, codice: r.codice }, { esito: 'spenta', uscita: o.uscita, codice: o.codice }, JSON.stringify(v));
    }
  });
}
for (const e of ESEMPI) uguali(`esempio: ${e.nome}`, e.sorgente);
uguali('fattoriale', ESEMPI[0]!.sorgente, { uscita: '6! = 720\n', codice: 0 });
uguali('otto regine', ESEMPI[7]!.sorgente, { uscita: '92 soluzioni\n' });
uguali('valutazione da sinistra a destra', `int g = 1;
int f() { g = g * 10; return g; }
int t(int a, int b, int c) { return a * 10000 + b * 100 + c; }
int main() {
  int x = 5;
  stampa(x + (x = 3)); stampa_car(' ');
  stampa(t(x, x = 7, x++)); stampa_car(' '); stampa(x); stampa_car(' ');
  g += f(); stampa(g); stampa_car(' ');
  int i = 1; int a[4] = {0}; a[i++] = i; stampa(a[1]); stampa_car(' ');
  a[i] = i = 3; stampa(a[2]);
  int* p = a; *p++ = *p; stampa_car(' '); stampa(a[0]);
  return 0;
}`, { uscita: '8 30707 8 11 2 3 2' });
uguali('casi limite aritmetici', `int main() {
  int m = 0x80000000; int z = 0; int u = -1;
  stampa(m / u); stampa_car(' '); stampa(m % u); stampa_car(' '); stampa(7 / z); stampa_car(' '); stampa(7 % z); stampa_car(' ');
  stampa(1 << 33); stampa_car(' '); stampa(m >> 31); stampa_car(' '); stampa(-7 / 2); stampa_car(' '); stampa(-7 % 2); stampa_car(' ');
  char c = 300; stampa(c); stampa_car(' '); c = 0; c--; stampa(c); stampa_car(' '); c += 2; stampa(c); stampa_car(' '); stampa(m < z); stampa(m <= m); stampa(z >= m); stampa(u > z);
  return m;
}`, { uscita: '-2147483648 0 -1 7 2 -1 -3 -1 44 255 1 1110', codice: -2147483648 });
uguali('otto parametri, scambi circolari e molte variabili vive', `int otto(int a, int b, int c, int d, int e, int f, int g, int h) {
  if (a == 0) return a + b * 2 + c * 3 + d * 4 + e * 5 + f * 6 + g * 7 + h * 8;
  return otto(a - 1, h, b, c, d, e, f, g);
}
int id(int x) { return x; }
int main() {
  int s = 0;
  for (int i = 0; i < 9; i++) s = s * 31 + otto(i, 1, 2, 3, 4, 5, 6, 7);
  int a = id(1); int b = id(2); int c = id(3); int d = id(4); int e = id(5); int f = id(6); int g = id(7); int h = id(8); int i = id(9); int j = id(10);
  int k = id(11); int l = id(12); int m = id(13); int n = id(14); int o = id(15); int p = id(16);
  stampa(a + b * c - d + e * f - g + h * i - j + k * l - m + n * o - p); stampa_car(' ');
  stampa(s);
  return 0;
}`);
uguali('frame grande, offset lunghi', `int main() { int v[2000]; char t[5000] = "ciao"; for (int i = 0; i < 2000; i++) v[i] = i; int s = 0; int* p = &s; for (int i = 0; i < 2000; i += 3) *p += v[i]; stampa(s + t[3] + t[4999]); return 0; }`);
uguali('struct, matrici, differenze e confronti di puntatori', `struct P { char c; int v[3]; struct Q* q; }; struct Q { char a; char b; int n; };
struct P ps[4]; struct Q qs[2] ; int m[3][4]; char* s = "vetro"; int gi[5] = {1, -2, 3};
int main() {
  for (int i = 0; i < 4; i++) { ps[i].c = 250 + i * 3; ps[i].v[2] = i * i; ps[i].q = &qs[i & 1]; ps[i].q->n += i; ps[i].q->b = i; }
  struct P* p = &ps[3]; stampa(p - ps); stampa(p->c); stampa(p->v[2]); stampa(p->q->n); stampa((*p).q->b); stampa(p > ps); stampa(ps == &ps[0]);
  for (int r = 0; r < 3; r++) for (int c = 0; c < 4; c++) m[r][c] = r * 10 + c;
  int* q = m[1]; stampa(q[2]); stampa(*(q + 3)); stampa(*(3 + m[2])); stampa(sizeof(struct P)); stampa_testo(s + 2); stampa(gi[1] + gi[4]); stampa(s[1]);
  return qs[1].n;
}`);
uguali('corto circuito, ternario, do, continue', `int n = 0; int t(int v) { n++; return v; }
int main() { int r = t(0) && t(1) || t(2) && !t(0); int i = 0; do { if (i == 2) { i += 2; continue; } if (i > 6) break; i++; } while (i < 100);
  stampa(r); stampa(n); stampa(i); stampa(i > 5 ? i == 7 ? 1 : 2 : 3); if (!(n > 3 && i)) stampa(9); while (1) { if (++i > 20) return i; } }`);
uguali('funzioni usate prima della definizione', 'int main() { stampa(g(3)); return h(); } int g(int x) { return x ? g(x - 1) + h() : 0; } int h() { return 7; }', { uscita: '21', codice: 7 });
uguali('ingresso', `int main() { int c; int n = 0; while ((c = leggi_car()) != -1) { if (c >= 'a' && c <= 'z') c -= 32; stampa_car(c); n++; } return n; }`, { uscita: 'CIAO 1', codice: 6 }, 'ciao 1');

test('int disallineato: errore ovunque; char[] usato come int: valido ovunque', () => {
  const rotto = 'int main() { char b[8]; int* p = (int*)(b + 1); *p = 5; return 0; }';
  assert.equal(interpreta(compila(rotto).albero).stato, 'errore');
  for (const v of VARIANTI) assert.equal(esegui(rotto, v).esito, 'guasto');
});
uguali('char[] usato come int', 'char g[3] = "ab"; char h[8]; int main() { char x = 1; char b[8] = "zz"; char y = 2; *(int*)b = 0x01020304; *(int*)h = 7; return b[0] * 100 + b[3] * 10 + h[0] + x + y + g[0]; }');
test('gli accessi ai dispositivi non si uniscono e non si eliminano', () => {
  const s = `int main() { int a = *(int*)0x10000000; int b = *(int*)0x10000000; *(int*)0x10000000; int c = *(int*)0x10000000; *(int*)0x10000000 = 'Z'; int d = *(int*)0x10000000; return a * 1000000 + b * 10000 + c * 100 + d; }`;
  const t = 'const int BASE = 0x02000000; int main() { int a = *(int*)(BASE + 0xBFF8); int b = *(int*)(BASE + 0xBFF8); return b > a; }';
  for (const v of VARIANTI) assert.equal(esegui(t, v).codice, 1, `timer ${JSON.stringify(v)}`);
  for (const v of VARIANTI) { const r = esegui(s, v, '\x01\x02\x03\x04\x05'); assert.equal(r.codice, 1020405, JSON.stringify(v)); assert.equal(r.uscita, 'Z'); }
});
test('ogni istruzione nata dal sorgente conosce la propria riga', () => {
  const { c } = esegui(ESEMPI[1]!.sorgente, TUTTE);
  let con = 0, senza = 0;
  for (const r of c.programma.righe.values()) { const o = c.origini[r - 1]!; if (o.pos) { con++; assert.ok(o.pos.riga >= 1 && o.pos.riga <= 30); } else senza++; }
  assert.ok(con > senza * 3, `${con} con posizione, ${senza} senza`);
});
test('l\'allocazione dei registri toglie quasi tutti gli accessi in memoria', () => {
  const conta = (o: Opzioni) => { const c = compila(ESEMPI[7]!.sorgente, { ottimizzazioni: o }); const m = new Macchina(); m.ambiente = ambienteNudo; m.carica(c.programma); m.esegui(1e7); return m.istruzioni; };
  const prima = conta(NESSUNA), dopo = conta(TUTTE);
  assert.ok(dopo * 2 < prima, `${prima} -> ${dopo}`);
});
