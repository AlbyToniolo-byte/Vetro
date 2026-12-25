// Test della cache: classificazione 3C, LRU contro FIFO, write-back e write-through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cache } from '../../src/microarch/cache.ts';
import type { ConfigCache } from '../../src/contratti/tempi.ts';

// 64 byte, linee da 16, mappatura diretta: 4 insiemi
const base: ConfigCache = { attiva: true, dimensione: 64, linea: 16, vie: 1, politica: 'lru', scrittura: 'back' };

test('mappatura diretta: due indirizzi in conflitto danno miss di conflitto, non di capacità', () => {
  const c = new Cache(base);
  // 0 e 64 finiscono nello stesso insieme (linea 0 e linea 4, insieme 0), ma la cache ne tiene 4 linee
  const esiti = [0, 64, 0, 64].map(a => c.accedi(a, false).miss);
  assert.deepEqual(esiti, [true, true, true, true]);
  assert.deepEqual(c.stato.miss, { obbligato: 2, capacita: 0, conflitto: 2 });
  assert.equal(c.stato.hit, 0);
});

test('scansione più grande della cache: miss di capacità', () => {
  const c = new Cache(base);
  // 8 linee distinte in una cache da 4: la seconda passata è di capacità, non di conflitto
  for (let pass = 0; pass < 2; pass++)
    for (let l = 0; l < 8; l++) c.accedi(l * 16, false);
  assert.deepEqual(c.stato.miss, { obbligato: 8, capacita: 8, conflitto: 0 });
  assert.equal(c.stato.hit, 0);
});

test('LRU tiene la linea usata di recente, FIFO butta fuori la più vecchia', () => {
  // Una sola riga di insieme con 2 vie: A B A C A
  const cfg = { ...base, dimensione: 32, vie: 2 };
  const seq = [0, 16, 0, 32, 0];
  const lru = new Cache({ ...cfg, politica: 'lru' });
  const fifo = new Cache({ ...cfg, politica: 'fifo' });
  // LRU: A è stata usata dopo B, quindi C espelle B e l'ultimo A è un hit
  assert.deepEqual(seq.map(a => lru.accedi(a, false).miss), [true, true, false, true, false]);
  // FIFO: A è entrata per prima, quindi C la espelle e l'ultimo A manca di nuovo (conflitto: l'ombra la ha)
  assert.deepEqual(seq.map(a => fifo.accedi(a, false).miss), [true, true, false, true, true]);
  assert.equal(fifo.stato.ultimo?.esito, 'conflitto');
});

test('write-back: la linea sporca torna in RAM solo quando viene espulsa', () => {
  // Due insiemi di una via: 0 e 32 cadono nello stesso insieme
  const c = new Cache({ ...base, dimensione: 32 });
  assert.deepEqual(c.accedi(0, true), { miss: true, letture: 1, scritture: 0 }); // write-allocate
  assert.equal(c.stato.scrittureRam, 0);
  assert.deepEqual(c.accedi(32, false), { miss: true, letture: 1, scritture: 1 }); // espulsa sporca
  assert.equal(c.stato.scrittureRam, 1);
  assert.equal(c.stato.lettureRam, 2);
  assert.equal(c.stato.ultimo?.espulso, 0);
});

test('write-through senza allocazione: la scrittura mancata non porta la linea in cache', () => {
  const c = new Cache({ ...base, scrittura: 'through' });
  // Scrittura mancata: va in RAM, nessuna lettura, nessuna linea caricata
  assert.deepEqual(c.accedi(0, true), { miss: true, letture: 0, scritture: 1 });
  // Lettura successiva: la linea non era vista (la scrittura non la segna), quindi è obbligatoria
  assert.deepEqual(c.accedi(0, false), { miss: true, letture: 1, scritture: 0 });
  // Scrittura su linea presente: hit, va in RAM ma non sporca la linea
  assert.deepEqual(c.accedi(0, true), { miss: false, letture: 0, scritture: 1 });
  assert.equal(c.stato.scrittureRam, 2);
  assert.equal(c.stato.lettureRam, 1);
  assert.equal(c.stato.miss.obbligato, 2);
  assert.equal(c.stato.hit, 1);
  assert.equal(c.stato.insiemi[0][0].sporca, false);
});

test('cache disattivata: memoria ideale, nessun conteggio', () => {
  const c = new Cache({ ...base, attiva: false });
  assert.deepEqual(c.accedi(0, true), { miss: false, letture: 0, scritture: 0 });
  assert.equal(c.stato.accessi, 0);
  assert.equal(c.stato.ultimo, null);
});

test('configurazione non valida: errore in italiano', () => {
  assert.throws(() => new Cache({ ...base, dimensione: 48 }), /potenze di due/);
  assert.throws(() => new Cache({ ...base, linea: 2 }), /almeno 4 byte/);
  assert.throws(() => new Cache({ ...base, dimensione: 16, vie: 2 }), /almeno una linea per via/);
});

test('politica casuale: a seme fisso i conteggi sono ripetibili', () => {
  const cfg = { ...base, dimensione: 64, vie: 4, politica: 'casuale' as const };
  const sequenza = Array.from({ length: 200 }, (_, i) => ((i * 37) % 23) * 16);
  const esegui = () => {
    const c = new Cache(cfg);
    for (const a of sequenza) c.accedi(a, false);
    return c.stato.hit;
  };
  assert.equal(esegui(), esegui());
});
