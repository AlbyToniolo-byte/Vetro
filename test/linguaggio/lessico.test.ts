import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analizzaLessico, coloraToken } from '../../src/linguaggio/lexer.ts';

const valori = (src: string) => analizzaLessico(src).token.filter(t => t.k !== 'fine').map(t => t.valore);

test('token di base con tipi e chiavi', () => {
  const { token, diagnosi } = analizzaLessico('int x = 0x1F + 7;');
  assert.deepEqual(diagnosi, []);
  assert.deepEqual(token.map(t => t.k), ['chiave', 'id', 'simbolo', 'num', 'simbolo', 'num', 'simbolo', 'fine']);
  assert.equal(token[3].valore, 31);
});

test('0xFFFFFFFF vale -1 e 4294967295 vale -1 (int a 32 bit)', () => {
  assert.deepEqual(valori('0xFFFFFFFF 4294967295 0x80000000'), [-1, -1, -2147483648]);
});

test('numeri fuori dall intervallo e numeri malformati sono errori', () => {
  assert.match(analizzaLessico('x = 4294967296;').diagnosi[0].messaggio, /troppo grande/);
  assert.match(analizzaLessico('x = 12abc;').diagnosi[0].messaggio, /non valido/);
  assert.match(analizzaLessico('x = 0x;').diagnosi[0].messaggio, /senza cifre/);
});

test('tutti gli escape dei caratteri', () => {
  assert.deepEqual(valori("'a' '\\n' '\\t' '\\r' '\\0' '\\\\' '\\'' '\\\"' '\\xHH'".replace('HH', '7f')), [97, 10, 9, 13, 0, 92, 39, 34, 127]);
});

test('tutti gli escape nelle stringhe, anche \\x', () => {
  const [s] = valori('"\\n\\t\\r\\0\\\\\\\'\\"\\x41z"');
  assert.deepEqual([...(s as string)].map(c => c.charCodeAt(0)), [10, 9, 13, 0, 92, 39, 34, 65, 122]);
});

test('escape sconosciuto e carattere fuori da Latin-1 sono errori', () => {
  assert.match(analizzaLessico('"\\q"').diagnosi[0].messaggio, /escape/);
  assert.match(analizzaLessico("'\u20ac'").diagnosi[0].messaggio, /non valido/);
});

test('carattere vuoto, apice mancante e stringa non chiusa', () => {
  assert.match(analizzaLessico("''").diagnosi[0].messaggio, /vuoto/);
  assert.match(analizzaLessico("'ab';").diagnosi[0].messaggio, /apice/);
  assert.match(analizzaLessico('"abc\nx').diagnosi[0].messaggio, /non chiusa/);
});

test('commenti // e /* */ si saltano e le righe si contano anche dentro i commenti', () => {
  const src = 'a // uno\n/* due\ntre */ b';
  const { token, diagnosi } = analizzaLessico(src);
  assert.deepEqual(diagnosi, []);
  assert.deepEqual(token.filter(t => t.k === 'id').map(t => [t.testo, t.pos.riga, t.pos.col]), [['a', 1, 1], ['b', 3, 8]]);
});

test('commento non chiuso è un errore', () => {
  assert.match(analizzaLessico('x /* sempre').diagnosi[0].messaggio, /non chiuso/);
});

test('posizioni di riga e colonna dei token', () => {
  const { token } = analizzaLessico('int\n  pippo');
  assert.deepEqual([token[1].pos.riga, token[1].pos.col], [2, 3]);
  assert.deepEqual([token[1].pos.inizio, token[1].pos.fine], [6, 11]);
});

test('carattere non valido: errore e scansione prosegue', () => {
  const { token, diagnosi } = analizzaLessico('a @ b');
  assert.match(diagnosi[0].messaggio, /non valido/);
  assert.deepEqual(token.filter(t => t.k === 'id').map(t => t.testo), ['a', 'b']);
});

test('operatori a più caratteri hanno la precedenza sui più corti', () => {
  assert.deepEqual(analizzaLessico('a <<= b >> c -> d').token.filter(t => t.k === 'simbolo').map(t => t.testo), ['<<=', '>>', '->']);
});

test('coloraToken non lancia mai e tollera il testo incompleto', () => {
  const classi = coloraToken('int x = "abc').map(c => c.classe);
  assert.deepEqual(classi, ['tipo', 'id', 'simbolo', 'testo']);
  const commento = coloraToken('/* aperto');
  assert.deepEqual(commento, [{ inizio: 0, fine: 9, classe: 'commento' }]);
  assert.doesNotThrow(() => coloraToken("'"));
  assert.doesNotThrow(() => coloraToken('0x'));
  assert.doesNotThrow(() => coloraToken('@#$'));
});

test('coloraToken classifica tipi, parole chiave e numeri', () => {
  const c = coloraToken('char c = 65; // ok\nreturn NULL;');
  assert.deepEqual(c.map(x => x.classe), ['tipo', 'id', 'simbolo', 'numero', 'simbolo', 'commento', 'chiave', 'id', 'simbolo']);
});
