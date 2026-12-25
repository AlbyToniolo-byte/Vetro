// Codice morto: calcoli non letti, blocchi irraggiungibili, thread dei salti, fusioni, slot e ingresso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { togliCodiceMorto } from '../../src/compilatore/ottimizza.ts';
import { bin, blocco, C, carica, chiama, copia, funzione, ramifica, ritorna, salta, salva, slotDi, testo, V, verificaIR, congela } from './aiuti.ts';

const trasforma = (f: ReturnType<typeof funzione>) => {
  congela(f);
  const g = togliCodiceMorto(f);
  verificaIR(g);
  return g;
};

test('toglie i calcoli non letti e lascia gli effetti', () => {
  const f = funzione('main', [0], [blocco(0, [
    bin(1, 'add', V(0), C(1)),          // non letto: via
    copia(2, V(0)),                     // non letto: via
    chiama(3, 'f', [V(0)]),             // resta, ma il risultato non serve: dst diventa null
    salva(V(0), 0, C(1), 4),            // scrittura: resta sempre
  ], ritorna(V(0)))]);
  assert.deepEqual(testo(trasforma(f)), ['B0:', '  f(%0)', '  salva [%0] = 1', '  ritorna %0']);
});

test('una carica morta si toglie', () => {
  const f = funzione('main', [0], [blocco(0, [carica(1, V(0), 0, 4)], ritorna(V(0)))]);
  assert.deepEqual(testo(trasforma(f)), ['B0:', '  ritorna %0']);
});

test('un\'auto-copia non fa nulla e si toglie', () => {
  const f = funzione('main', [0], [blocco(0, [copia(0, V(0))], ritorna(V(0)))]);
  assert.deepEqual(testo(trasforma(f)), ['B0:', '  ritorna %0']);
});

test('una scrittura in memoria non si toglie mai', () => {
  const f = funzione('main', [0], [blocco(0, [salva(V(0), 0, C(7), 4)], ritorna(C(0)))]);
  assert.deepEqual(testo(trasforma(f)), ['B0:', '  salva [%0] = 7', '  ritorna 0']);
});

test('i blocchi irraggiungibili si tolgono', () => {
  const f = funzione('main', [], [
    blocco(0, [], ritorna(C(1))),
    blocco(1, [], ritorna(C(2))),
  ]);
  assert.deepEqual(testo(trasforma(f)), ['B0:', '  ritorna 1']);
});

test('il thread dei salti: salti a salti vuoti diventano un solo blocco', () => {
  const f = funzione('main', [0], [
    blocco(0, [], salta(1)),
    blocco(1, [], salta(2)),
    blocco(2, [], ritorna(V(0))),
  ]);
  assert.deepEqual(testo(trasforma(f)), ['B0:', '  ritorna %0']);
});

test('un ramo con entrambe le uscite uguali diventa un salto', () => {
  const f = funzione('main', [0], [
    blocco(0, [], ramifica('lt', V(0), C(1), 1, 1)),
    blocco(1, [], ritorna(V(0))),
  ]);
  assert.deepEqual(testo(trasforma(f)), ['B0:', '  ritorna %0']);
});

test('un blocco con un solo predecessore si fonde con il precedente', () => {
  const f = funzione('main', [0], [
    blocco(0, [copia(1, V(0))], salta(1)),
    blocco(1, [bin(2, 'add', V(1), C(1))], ritorna(V(2))),
  ]);
  assert.deepEqual(testo(trasforma(f)), ['B0:', '  %1 = %0', '  %2 = %1 + 1', '  ritorna %2']);
});

test('un blocco con due predecessori non si fonde', () => {
  // I due rami hanno istruzioni, quindi il thread dei salti non li attraversa: l'unione B3 ha due archi entranti.
  const f = funzione('main', [0], [
    blocco(0, [], ramifica('eq', V(0), C(0), 1, 2)),
    blocco(1, [copia(1, V(0))], salta(3)),
    blocco(2, [copia(1, C(2))], salta(3)),
    blocco(3, [], ritorna(V(1))),
  ]);
  const righe = testo(trasforma(f));
  assert.ok(righe.includes('B3:'), 'il blocco di unione deve restare');
  assert.equal(righe.filter(r => r.startsWith('B')).length, 4);
});

test('l\'ingresso resta il primo blocco anche quando si fonde', () => {
  const f = funzione('main', [], [
    blocco(0, [copia(1, C(4))], salta(1)),
    blocco(1, [], ritorna(V(1))),
  ]);
  const g = trasforma(f);
  assert.equal(g.blocchi[0]!.id, 0);
  assert.equal(g.blocchi.length, 1);
});

test('un ciclo che torna all\'ingresso mantiene l\'ingresso in testa', () => {
  // Il blocco 1 ha un solo predecessore (l'ingresso) e si fonde in lui; il salto all'indietro resta vero.
  const f = funzione('main', [0], [
    blocco(0, [copia(1, V(0))], salta(1)),
    blocco(1, [bin(0, 'sub', V(0), C(1))], ramifica('gt', V(0), C(0), 0, 2)),
    blocco(2, [], ritorna(V(1))),
  ]);
  const g = trasforma(f);
  assert.equal(g.blocchi[0]!.id, 0);
  assert.deepEqual(testo(g), ['B0:', '  %1 = %0', '  %0 = %0 - 1', '  se %0 > 0 vai B0 altrimenti B2', 'B2:', '  ritorna %1']);
});

test('un ciclo di salti vuoti non fa girare il thread', () => {
  const f = funzione('main', [], [blocco(0, [], salta(1)), blocco(1, [], salta(1))]);
  assert.deepEqual(testo(trasforma(f)), ['B0:', '  salta B1', 'B1:', '  salta B1']);
});

test('gli slot non usati restano: cambierebbero gli indici', () => {
  const f = funzione('main', [], [blocco(0, [], ritorna(C(0)))], [slotDi('a', 4), slotDi('b', 8)]);
  assert.equal(trasforma(f).slot.length, 2);
});
