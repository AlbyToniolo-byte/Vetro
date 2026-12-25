// Semantica del contratto: calcolaCostante (ottimizzatore) e eseguiIR (interprete) devono dire la stessa cosa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcolaCostante } from '../../src/compilatore/ottimizza.ts';
import { eseguiIR } from '../../src/compilatore/interprete-ir.ts';
import type { OpIR } from '../../src/contratti/ir.ts';
import { bin, blocco, C, carica, chiama, copia, funzione, indLocale, ramifica, ritorna, salta, salva, sistema, slotDi, V } from './aiuti.ts';

const MIN = -2147483648, MAX = 2147483647;

test('calcolaCostante segue il contratto nei casi di confine', () => {
  const casi: [OpIR, number, number, number][] = [
    ['mul', 65536, 65536, 0],          // il prodotto esce dai 32 bit: avvolge a zero
    ['mul', -3, 7, -21],
    ['mul', MAX, MAX, 1],              // il prodotto esatto supera 2^53: solo Math.imul lo avvolge bene
    ['add', MAX, 1, MIN],              // avvolgimento in somma
    ['sub', MIN, 1, MAX],
    ['div', 7, 0, -1],                 // x/0 vale -1
    ['div', -7, 2, -3],                // troncamento verso zero
    ['div', MIN, -1, MIN],             // l'unico overflow della divisione
    ['div', 5, -1, -5],
    ['rem', 7, 0, 7],                  // x%0 vale x
    ['rem', -7, 2, -1],                // il resto ha il segno del dividendo
    ['rem', MIN, -1, 0],
    ['rem', -7, 3, -1],
    ['shl', 1, 33, 2],                 // lo scorrimento usa i 5 bit bassi
    ['shl', 1, 31, MIN],
    ['shl', 5, 32, 5],
    ['sar', -8, 1, -4],                // scorrimento aritmetico
    ['sar', -1, 40, -1],
    ['lt', -1, 1, 1],
    ['ltu', -1, 1, 0],                 // -1 è il più grande senza segno
    ['gtu', -1, 1, 1],
    ['leu', 1, -1, 1],
    ['geu', 0, 0, 1],
    ['eq', 3, 3, 1],
    ['ne', 3, 3, 0],
    ['and', -1, 255, 255],
    ['xor', 5, 3, 6],
    ['or', 16, 1, 17],
  ];
  for (const [op, a, b, atteso] of casi) assert.equal(calcolaCostante(op, a, b), atteso, `${op}(${a}, ${b})`);
});

test('eseguiIR e calcolaCostante concordano sui casi di confine', () => {
  // main stampa il risultato di ogni operazione: l'uscita confronta tutti i casi in una volta.
  const casi: [OpIR, number, number][] = [['mul', 65536, 65536], ['div', 7, 0], ['div', MIN, -1], ['rem', 7, 0],
    ['rem', MIN, -1], ['shl', 1, 33], ['sar', -8, 1], ['ltu', -1, 1], ['gtu', -1, 1], ['rem', -7, 3], ['div', -7, 2]];
  const istr = casi.flatMap(([op, a, b], n) => [bin(n, op, C(a), C(b)), sistema(null, 2, [V(n)]), sistema(null, 3, [C(32)])]);
  const f = funzione('main', [], [blocco(0, istr, ritorna(C(0)))]);
  const e = eseguiIR({ funzioni: [f], dati: [] });
  assert.equal(e.stato, 'finito');
  assert.equal(e.uscita, casi.map(([op, a, b]) => `${calcolaCostante(op, a, b)} `).join(''));
});

test('eseguiIR: chiamate, slot, memoria a 1 byte e stdin', () => {
  // somma(a, b) = a + b. main legge 'A' da stdin, lo stampa, lo somma a 0 tramite la chiamata,
  // poi scrive 300 in un byte dello slot: la rilettura dà 44.
  const somma = funzione('somma', [0, 1], [blocco(0, [bin(2, 'add', V(0), V(1))], ritorna(V(2)))]);
  const main = funzione('main', [], [blocco(0, [
    indLocale(1, 0),
    sistema(0, 5, []),
    sistema(null, 3, [V(0)]),
    chiama(4, 'somma', [V(0), C(0)]),
    sistema(null, 2, [V(4)]),
    salva(V(1), 0, C(300), 1),
    carica(3, V(1), 0, 1),
  ], ritorna(V(3)))], [slotDi('s', 4)]);
  const e = eseguiIR({ funzioni: [somma, main], dati: [] }, { ingresso: 'A' });
  assert.deepEqual(e, { uscita: 'A65', codice: 44, istruzioni: 10, stato: 'finito' });
});

test('eseguiIR segnala troppi passi, accessi nulli e conta i passi', () => {
  const ciclo = funzione('main', [], [blocco(0, [], salta(0))]);
  assert.equal(eseguiIR({ funzioni: [ciclo], dati: [] }, { maxPassi: 100 }).stato, 'troppi passi');
  const nullo = funzione('main', [], [blocco(0, [carica(0, C(0), 0, 4)], ritorna(C(0)))]);
  assert.equal(eseguiIR({ funzioni: [nullo], dati: [] }).stato, 'errore');
  // Due passi nel blocco 0 (copia e ramo), un passo per il ritorno nel blocco 1: tre in tutto.
  const ramo = funzione('main', [], [blocco(0, [copia(0, C(2))], ramifica('lt', V(0), C(3), 1, 2)), blocco(1, [], ritorna(C(7))), blocco(2, [], ritorna(C(8)))]);
  assert.deepEqual(eseguiIR({ funzioni: [ramo], dati: [] }), { uscita: '', codice: 7, istruzioni: 3, stato: 'finito' });
});
