// Propagazione delle costanti e delle copie, piegatura, identità. Ogni caso «trappola» fallirebbe con la versione ingenua.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { propagaCostanti } from '../../src/compilatore/ottimizza.ts';
import { bin, blocco, C, carica, chiama, copia, funzione, ramifica, ritorna, sistema, testo, V, verificaIR, congela } from './aiuti.ts';

const trasforma = (f: ReturnType<typeof funzione>): string[] => {
  congela(f); // la passata non deve modificare l'ingresso: un tentativo lancia un errore
  const g = propagaCostanti(f);
  verificaIR(g);
  return testo(g);
};

test('piega le operazioni con operandi costanti e propaga il risultato', () => {
  const f = funzione('main', [], [blocco(0, [
    bin(0, 'mul', C(6), C(7)),
    bin(1, 'sub', V(0), C(2)),
    sistema(null, 2, [V(1)]),
  ], ritorna(V(1)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %0 = 42', '  %1 = 40', '  sistema 2(40)', '  ritorna 40']);
});

test('divisione per zero e overflow di divisione secondo il contratto', () => {
  const f = funzione('main', [], [blocco(0, [
    bin(0, 'div', C(7), C(0)),            // -1, non Infinity
    bin(1, 'rem', C(7), C(0)),            // 7
    bin(2, 'div', C(-2147483648), C(-1)), // MIN
    bin(3, 'rem', C(-2147483648), C(-1)), // 0
  ], ritorna(V(0)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %0 = -1', '  %1 = 7', '  %2 = -2147483648', '  %3 = 0', '  ritorna -1']);
});

test('rami con condizione nota diventano salti', () => {
  const f = funzione('main', [], [
    blocco(0, [copia(0, C(3))], ramifica('lt', V(0), C(5), 1, 2)),
    blocco(1, [], ritorna(C(1))),
    blocco(2, [], ritorna(C(2))),
  ]);
  assert.deepEqual(trasforma(f), ['B0:', '  %0 = 3', '  salta B1', 'B1:', '  ritorna 1', 'B2:', '  ritorna 2']);
});

test('confronto senza segno con costanti: -1 è il più grande', () => {
  const f = funzione('main', [], [
    blocco(0, [], ramifica('ltu', C(-1), C(1), 1, 2)),
    blocco(1, [], ritorna(C(1))),
    blocco(2, [], ritorna(C(2))),
  ]);
  assert.deepEqual(trasforma(f).slice(0, 2), ['B0:', '  salta B2']);
});

test('identità algebriche sicure, senza x / 2^k', () => {
  const f = funzione('main', [0], [blocco(0, [
    bin(1, 'add', V(0), C(0)),
    bin(2, 'sub', V(0), V(0)),
    bin(3, 'mul', V(0), C(1)),
    bin(4, 'mul', V(0), C(0)),
    bin(5, 'and', V(0), C(-1)),
    bin(6, 'or', V(0), C(0)),
    bin(7, 'xor', V(0), V(0)),
    bin(8, 'shl', V(0), C(0)),
    bin(9, 'div', V(0), C(1)),
    bin(10, 'rem', V(0), C(1)),
    bin(11, 'eq', V(0), V(0)),
    bin(12, 'lt', V(0), V(0)),
    bin(13, 'mul', V(0), C(8)),
    bin(14, 'div', V(0), C(2)),
    bin(15, 'mul', C(5), V(0)),
    bin(16, 'div', V(0), V(0)),          // x / x non è 1: con x = 0 il contratto dà -1
  ], ritorna(C(0)))]);
  assert.deepEqual(trasforma(f), [
    'B0:',
    '  %1 = %0', '  %2 = 0', '  %3 = %0', '  %4 = 0', '  %5 = %0', '  %6 = %0', '  %7 = 0',
    '  %8 = %0', '  %9 = %0', '  %10 = 0', '  %11 = 1', '  %12 = 0', '  %13 = %0 << 3',
    '  %14 = %0 / 2', '  %15 = %0 * 5', '  %16 = %0 / %0', '  ritorna 0',
  ]);
});

test('x * 2^31 diventa x << 31 (MIN è una potenza di due modulo 2^32)', () => {
  const f = funzione('main', [0], [blocco(0, [bin(1, 'mul', V(0), C(-2147483648))], ritorna(V(1)))]);
  assert.deepEqual(trasforma(f).slice(0, 2), ['B0:', '  %1 = %0 << 31']);
});

test('shift per multipli di 32 non sposta nulla', () => {
  const f = funzione('main', [0], [blocco(0, [bin(1, 'shl', V(0), C(32)), bin(2, 'sar', V(0), C(64))], ritorna(V(1)))]);
  // %1 è una copia di %0: il ritorno legge direttamente %0.
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0', '  %2 = %0', '  ritorna %0']);
});

test('una copia smette di valere quando la sorgente cambia', () => {
  // %2 = %1 + 3 non deve diventare %0 + 3: %0 è cambiato dopo la copia.
  const f = funzione('main', [0], [blocco(0, [
    copia(1, V(0)),
    bin(0, 'add', V(0), C(5)),
    bin(2, 'add', V(1), C(3)),
  ], ritorna(V(2)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0', '  %0 = %0 + 5', '  %2 = %1 + 3', '  ritorna %2']);
});

test('una copia smette di valere quando la destinazione cambia', () => {
  // Dopo %1 = %2 la copia %1 = %0 è morta; il successivo %1 vale %2, quindi la lettura diventa %2.
  const f = funzione('main', [0, 2], [blocco(0, [
    copia(1, V(0)),
    copia(1, V(2)),
    bin(3, 'add', V(1), C(3)),
  ], ritorna(V(3)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0', '  %1 = %2', '  %3 = %2 + 3', '  ritorna %3']);
});

test('un ciclo che torna all\'ingresso non rende costante ciò che all\'ingresso è ignoto', () => {
  // Alla prima entrata %2 non è inizializzato (molti): %1 = %2 + 1 non si piega, anche se %2 vale 5 dal giro dopo.
  const f = funzione('main', [3], [
    blocco(0, [bin(1, 'add', V(2), C(1)), copia(2, C(5))], ramifica('ne', V(3), C(0), 0, 1)),
    blocco(1, [], ritorna(V(1))),
  ]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %2 + 1', '  %2 = 5', '  se %3 != 0 vai B0 altrimenti B1', 'B1:', '  ritorna %1']);
});

test('somme consecutive con costanti si fondono', () => {
  const f = funzione('main', [0], [blocco(0, [bin(1, 'add', V(0), C(2)), bin(2, 'add', V(1), C(3))], ritorna(V(2)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0 + 2', '  %2 = %0 + 5', '  ritorna %2']);
});

test('la fusione di somme non si fa se il registro di base cambia in mezzo', () => {
  const f = funzione('main', [0], [blocco(0, [
    bin(1, 'add', V(0), C(2)),
    bin(0, 'mul', V(0), C(3)),
    bin(2, 'add', V(1), C(3)),
  ], ritorna(V(2)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0 + 2', '  %0 = %0 * 3', '  %2 = %1 + 3', '  ritorna %2']);
});

test('una carica con base costante si scrive tutta nell\'indirizzo', () => {
  const f = funzione('main', [], [blocco(0, [carica(0, C(1000), 8, 4)], ritorna(V(0)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %0 = carica [1008]', '  ritorna %0']);
});

test('una carica con base p + c si fonde nell\'offset', () => {
  const f = funzione('main', [0], [blocco(0, [bin(1, 'add', V(0), C(4)), carica(2, V(1), 8, 4)], ritorna(V(2)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0 + 4', '  %2 = carica [%0 + 12]', '  ritorna %2']);
});

test('la fusione nell\'offset non si fa se p è cambiato', () => {
  const f = funzione('main', [0, 2], [blocco(0, [
    bin(1, 'add', V(0), C(4)),
    bin(0, 'mul', V(2), C(2)),
    carica(3, V(1), 8, 4),
  ], ritorna(V(3)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0 + 4', '  %0 = %2 << 1', '  %3 = carica [%1 + 8]', '  ritorna %3']);
});

test('le chiamate non si piegano né si toccano', () => {
  const f = funzione('main', [0], [blocco(0, [chiama(1, 'g', [V(0)]), bin(2, 'add', V(1), C(1))], ritorna(V(2)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = g(%0)', '  %2 = %1 + 1', '  ritorna %2']);
});
