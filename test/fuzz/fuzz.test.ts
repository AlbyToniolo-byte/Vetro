// Test del fuzzing: generatore deterministico, confronto tra esecutori, riduttore, copertura dei costrutti.
// I casi in test/fuzz/casi/ sono divergenze già trovate: questo test deve tornare verde solo quando sono risolte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generaProgramma, costrutti, COSTRUTTI } from '../../strumenti/fuzz/genera.ts';
import { confrontaEsiti, divergenza, eseguiCompilato, eseguiTre } from '../../strumenti/fuzz/confronta.ts';
import { riduci } from '../../strumenti/fuzz/riduci.ts';
import { ambienteNudo } from '../../src/motore/ambiente.ts';
import { NESSUNA } from '../../src/contratti/ir.ts';
import type { Macchina } from '../../src/cpu/macchina.ts';

const CASI = fileURLToPath(new URL('./casi/', import.meta.url));

test('il generatore è deterministico e il seme cambia il programma', () => {
  assert.equal(generaProgramma(42), generaProgramma(42));
  assert.notEqual(generaProgramma(42), generaProgramma(43));
});

test('20 semi con tutte le combinazioni di ottimizzazione', () => {
  for (let seme = 1; seme <= 20; seme++) {
    const src = generaProgramma(seme);
    const d = divergenza(src);
    assert.equal(d, null, `seme ${seme}: ${d}`);
  }
});

test('il confronto sa trovare errori: uscita alterata e ospite manomesso', () => {
  const src = 'int main() { stampa(7); return 0; }';
  const esiti = eseguiTre(src);
  assert.equal(confrontaEsiti(esiti), null);

  // Un esecutore che stampa un carattere diverso: il confronto deve dirlo.
  const alterati = esiti.map((e, i) => (i === 1 ? { ...e, uscita: '8' } : e));
  assert.match(confrontaEsiti(alterati) ?? '', /diverge/);

  // Stesso compilato, ma l'ospite risponde in modo sbagliato a stampa: il controllo deve accorgersene.
  const manomesso = (m: Macchina): void => {
    if (m.regs[17] === 2) m.scriviUscita('?');
    else ambienteNudo(m);
  };
  const compilato = eseguiCompilato(src, NESSUNA, 'manomesso', manomesso);
  assert.match(confrontaEsiti([esiti[0]!, compilato]) ?? '', /diverge/);
});

test('il riduttore accorcia mantenendo il caso e la validità', () => {
  const grezzo = [
    'int inutile(int a) { return a * 3; }',
    'int main() {',
    '  int x = 5;',
    '  for (int i = 0; i < 4; i++) { x = x + i; }',
    '  stampa(77);',
    '  x = x * 2 + inutile(x);',
    '  stampa(x);',
    '  return 0;',
    '}',
  ].join('\n');
  const fallisce = (s: string) => /stampa\(77\)/.test(s) && confrontaEsiti(eseguiTre(s)) === null;
  const minimo = riduci(grezzo, fallisce);
  assert.ok(fallisce(minimo), 'il risultato deve ancora soddisfare il predicato');
  assert.ok(minimo.split('\n').length < grezzo.split('\n').length, `non si riduce:\n${minimo}`);
});

test('copertura: su 300 semi compaiono tutti i costrutti elencati', () => {
  const visti = new Set<string>();
  for (let seme = 1; seme <= 300; seme++) for (const c of costrutti(generaProgramma(seme))) visti.add(c);
  const mancanti = COSTRUTTI.map(c => c.nome).filter(n => !visti.has(n));
  assert.deepEqual(mancanti, [], 'costrutti mai generati');
});

test('casi minimi trovati dal fuzzing: ognuno concorda tra gli esecutori', () => {
  if (!existsSync(CASI)) return;
  for (const file of readdirSync(CASI).filter(f => f.endsWith('.vt'))) {
    const src = readFileSync(CASI + file, 'utf8');
    const d = divergenza(src);
    assert.equal(d, null, `${file}: ${d}`);
  }
});
