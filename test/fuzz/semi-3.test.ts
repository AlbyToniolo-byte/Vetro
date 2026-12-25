// Semi 201-300 del fuzzing, in un file a parte: i tre file girano insieme con node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generaProgramma } from '../../strumenti/fuzz/genera.ts';
import { divergenza } from '../../strumenti/fuzz/confronta.ts';

test('semi 201-300: i tre esecutori concordano, entro 30 secondi', () => {
  const t0 = performance.now();
  for (let seme = 201; seme <= 300; seme++) {
    const src = generaProgramma(seme);
    // Nessuna combinazione extra: il controllo completo delle passate sta nel test dei 20 semi di fuzz.test.ts.
    const d = divergenza(src, []);
    assert.equal(d, null, `seme ${seme}: ${d}`);
  }
  const ms = performance.now() - t0;
  assert.ok(ms < 30_000, `troppo lento: ${ms.toFixed(0)} ms per 100 semi`);
});
