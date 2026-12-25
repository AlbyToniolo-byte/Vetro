// Sottoespressioni comuni: locali, globali, e le trappole su registri riscritti e memoria.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sottoespressioniComuni } from '../../src/compilatore/ottimizza.ts';
import { bin, blocco, C, carica, chiama, copia, funzione, indLocale, ramifica, ritorna, salta, salva, slotDi, testo, V, verificaIR, congela } from './aiuti.ts';

const trasforma = (f: ReturnType<typeof funzione>): string[] => {
  congela(f);
  const g = sottoespressioniComuni(f);
  verificaIR(g);
  return testo(g);
};

test('un\'espressione ripetuta nello stesso blocco si riusa', () => {
  const f = funzione('main', [0, 2], [blocco(0, [bin(1, 'add', V(0), V(2)), bin(3, 'add', V(0), V(2))], ritorna(V(3)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0 + %2', '  %3 = %1', '  ritorna %3']);
});

test('la commutatività conta: a + b e b + a sono la stessa espressione', () => {
  const f = funzione('main', [0, 2], [blocco(0, [bin(1, 'add', V(0), V(2)), bin(3, 'add', V(2), V(0))], ritorna(V(3)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0 + %2', '  %3 = %1', '  ritorna %3']);
});

test('x = x + 1 non genera l\'espressione x + 1', () => {
  // La seconda x + 1 usa il nuovo x: il riuso darebbe il valore sbagliato.
  const f = funzione('main', [0], [blocco(0, [bin(0, 'add', V(0), C(1)), bin(1, 'add', V(0), C(1))], ritorna(V(1)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %0 = %0 + 1', '  %1 = %0 + 1', '  ritorna %1']);
});

test('l\'espressione muore quando un operando cambia', () => {
  const f = funzione('main', [0, 2], [blocco(0, [
    bin(1, 'add', V(0), C(1)),
    copia(0, V(2)),
    bin(3, 'add', V(0), C(1)),
  ], ritorna(V(3)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0 + 1', '  %0 = %2', '  %3 = %0 + 1', '  ritorna %3']);
});

test('l\'espressione muore quando il registro che la conserva cambia', () => {
  const f = funzione('main', [0, 2], [blocco(0, [
    bin(1, 'add', V(0), C(1)),
    copia(1, V(2)),
    bin(3, 'add', V(0), C(1)),
  ], ritorna(V(3)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0 + 1', '  %1 = %2', '  %3 = %0 + 1', '  ritorna %3']);
});

test('l\'espressione passa al blocco successivo se è disponibile su ogni cammino', () => {
  const f = funzione('main', [0], [
    blocco(0, [bin(1, 'add', V(0), C(1))], salta(1)),
    blocco(1, [bin(2, 'add', V(0), C(1))], ritorna(V(2))),
  ]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = %0 + 1', '  salta B1', 'B1:', '  %2 = %1', '  ritorna %2']);
});

test('in un punto di unione con registri diversi non si riusa nulla', () => {
  const f = funzione('main', [0], [
    blocco(0, [], ramifica('eq', V(0), C(0), 1, 2)),
    blocco(1, [bin(1, 'add', V(0), C(1))], salta(3)),
    blocco(2, [bin(2, 'add', V(0), C(1))], salta(3)),
    blocco(3, [bin(3, 'add', V(0), C(1))], ritorna(V(3))),
  ]);
  const r = trasforma(f);
  assert.deepEqual(r.slice(r.indexOf('B3:')), ['B3:', '  %3 = %0 + 1', '  ritorna %3']);
});

test('la chiamata uccide le caricate di memoria ma non i calcoli puri', () => {
  const f = funzione('main', [1], [blocco(0, [
    carica(2, V(1), 4, 4),
    chiama(null, 'g', []),
    carica(3, V(1), 4, 4),
    bin(4, 'add', V(1), C(4)),
    bin(5, 'add', V(1), C(4)),
  ], ritorna(V(3)))]);
  assert.deepEqual(trasforma(f), [
    'B0:', '  %2 = carica [%1 + 4]', '  g()', '  %3 = carica [%1 + 4]', '  %4 = %1 + 4', '  %5 = %4', '  ritorna %3',
  ]);
});

test('la scrittura in memoria uccide le caricate: non si fanno analisi di alias', () => {
  const f = funzione('main', [0, 1], [blocco(0, [
    carica(2, V(1), 0, 4),
    salva(V(0), 0, C(1), 4),
    carica(3, V(1), 0, 4),
  ], ritorna(V(3)))]);
  assert.deepEqual(trasforma(f), ['B0:', '  %2 = carica [%1]', '  salva [%0] = 1', '  %3 = carica [%1]', '  ritorna %3']);
});

test('dopo una scrittura a 4 byte la caricata dello stesso indirizzo riusa il valore', () => {
  const f = funzione('main', [0], [blocco(0, [
    indLocale(1, 0),
    salva(V(1), 0, V(0), 4),
    carica(2, V(1), 0, 4),
  ], ritorna(V(2)))], [slotDi('s', 4)]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = &frame.0', '  salva [%1] = %0', '  %2 = %0', '  ritorna %2']);
});

test('a 1 byte il valore scritto si riusa solo se sta in 0..255', () => {
  const f = funzione('main', [], [blocco(0, [
    indLocale(1, 0),
    salva(V(1), 0, C(300), 1),
    carica(2, V(1), 0, 1),
    salva(V(1), 0, C(200), 1),
    carica(3, V(1), 0, 1),
  ], ritorna(V(3)))], [slotDi('s', 4)]);
  assert.deepEqual(trasforma(f), [
    'B0:', '  %1 = &frame.0', '  salva8 [%1] = 300', '  %2 = carica8 [%1]', '  salva8 [%1] = 200', '  %3 = 200', '  ritorna %3',
  ]);
});

test('indirizzi di slot si riusano', () => {
  const f = funzione('main', [], [blocco(0, [indLocale(1, 0), indLocale(2, 0)], ritorna(V(2)))], [slotDi('s', 4)]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = &frame.0', '  %2 = %1', '  ritorna %2']);
});

test('una carica riusata tra blocchi: vale finché ogni cammino la tiene nello stesso registro', () => {
  const f = funzione('main', [0], [
    blocco(0, [carica(1, V(0), 0, 4)], salta(1)),
    blocco(1, [carica(2, V(0), 0, 4)], ritorna(V(2))),
  ]);
  assert.deepEqual(trasforma(f), ['B0:', '  %1 = carica [%0]', '  salta B1', 'B1:', '  %2 = %1', '  ritorna %2']);
});

test('un test di testo sulla forma di istruzioni di salto resta invariato', () => {
  const f = funzione('main', [0], [blocco(0, [], salta(0))]);
  assert.deepEqual(trasforma(f), ['B0:', '  salta B0']);
});
