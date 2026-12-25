// Ogni numero promesso in «guarda» e ogni tesi di «perche» per gli esperimenti di architettura viene misurata qui.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESPERIMENTI } from '../../src/esperimenti/esperimenti.ts';
import { eseguiArchitettura, eseguiProgramma, vicino } from './aiuti.ts';
import type { Programma } from './aiuti.ts';

const e = (id: string) => ESPERIMENTI.find(x => x.id === id)!;
const totale = (c: { miss: Record<string, number> }) => c.miss.obbligato! + c.miss.capacita! + c.miss.conflitto!;
const perIstr = (cicli: number, istr: number) => Math.round((cicli / istr) * 100) / 100;

test('località: per righe circa 512 miss, per colonne circa 1280 con circa 770 di conflitto', () => {
  const [r, c] = eseguiArchitettura(e('arch-localita')).map(x => x.misura!);
  assert.deepEqual([r!.cacheD.miss.obbligato, r!.cacheD.miss.capacita, r!.cacheD.miss.conflitto], [256, 256, 0]);
  assert.ok(vicino(512, totale(r!.cacheD)));
  assert.ok(vicino(1280, totale(c!.cacheD)));
  assert.ok(vicino(770, c!.cacheD.miss.conflitto));
  assert.ok(vicino(61000, r!.cicli) && vicino(77000, c!.cicli));
  assert.ok(vicino(34000, r!.istruzioni) && r!.istruzioni === c!.istruzioni);
  assert.equal(perIstr(r!.cicli, r!.istruzioni), 1.79);
  assert.equal(perIstr(c!.cicli, c!.istruzioni), 2.23);
});

test('conflitto: con una via quasi tutto è conflitto (circa 1120), con due vie nessuno', () => {
  const [una, due] = eseguiArchitettura(e('arch-conflitto')).map(x => x.misura!);
  assert.equal(una!.cacheD.hit, 0);
  assert.ok(vicino(1120, una!.cacheD.miss.conflitto));
  assert.equal(una!.cacheD.miss.obbligato, 32);
  assert.equal(due!.cacheD.miss.conflitto, 0);
  assert.equal(due!.cacheD.miss.obbligato, 32);
  assert.equal(Math.round(100 * due!.cacheD.hit / due!.cacheD.accessi), 97);
  assert.ok(una!.cacheD.miss.conflitto > 10 * (due!.cacheD.miss.obbligato));
});

test('capacità: 256 int stanno tutti, 320 LRU circa 480 di capacità, 320 casuale circa 320', () => {
  const [st, lru, cas] = eseguiArchitettura(e('arch-capacita')).map(x => x.misura!);
  assert.equal(totale(st!.cacheD), 64);
  assert.equal(st!.cacheD.miss.capacita, 0);
  assert.ok(vicino(480, lru!.cacheD.miss.capacita));
  assert.equal(lru!.cacheD.miss.obbligato, 80);
  assert.ok(vicino(320, cas!.cacheD.miss.capacita));
  assert.equal(Math.round(100 * cas!.cacheD.hit / cas!.cacheD.accessi), 89);
  assert.equal(Math.round(100 * lru!.cacheD.hit / lru!.cacheD.accessi), 84);
  assert.ok(Math.abs(cas!.cacheD.miss.capacita / lru!.cacheD.miss.capacita - 2 / 3) < 0.02, 'un terzo in meno');
});

test('dipendenze: con forwarding nessuno stallo per dato, senza circa 12 000 e cicli quasi doppi; load-use circa 640', () => {
  const [fw, senza, load] = eseguiArchitettura(e('arch-dipendenze')).map(x => x.misura!);
  assert.equal(fw!.stalli.dato, 0);
  assert.ok(vicino(11100, fw!.cicli));
  assert.equal(perIstr(fw!.cicli, fw!.istruzioni), 1.11);
  assert.ok(vicino(12000, senza!.stalli.dato));
  assert.ok(vicino(23100, senza!.cicli));
  const rapporto = senza!.cicli / fw!.cicli;
  assert.ok(rapporto > 1.8 && rapporto < 2.2, `rapporto ${rapporto}`);
  assert.equal(load!.stalli.dato, 0);
  assert.ok(vicino(640, load!.stalli.loadUso));
});

test('salti: casuali circa 1100 sbagliati, ordinati con 2 bit circa 80, statico circa 1100', () => {
  const [casuali, ordinati, statico] = eseguiArchitettura(e('arch-salti')).map(x => x.misura!);
  assert.ok(vicino(1100, casuali!.sbagliati) && vicino(6200, casuali!.salti));
  assert.ok(vicino(2200, casuali!.stalli.salto));
  assert.ok(vicino(80, ordinati!.sbagliati) && vicino(190, ordinati!.stalli.salto));
  assert.ok(vicino(1100, statico!.sbagliati));
  assert.ok(casuali!.sbagliati > 12 * ordinati!.sbagliati, 'circa tredici volte');
  const differenza = (casuali!.cicli - ordinati!.cicli) / casuali!.cicli;
  assert.ok(differenza > 0.02 && differenza < 0.06, `differenza cicli ${differenza}`);
});

test('compilatore: nessuna circa 3070 istruzioni, solo registri circa 1160 senza accessi, tutte circa 460; stesso risultato', () => {
  const [confronto, registri] = eseguiArchitettura(e('arch-compilatore')).map(x => x);
  const righe = confronto!.righe!;
  const per = Object.fromEntries(righe.map(r => [r.nome, r]));
  assert.ok(vicino(3070, per.nessuna!.istruzioni) && vicino(4930, per.nessuna!.cicli));
  assert.ok(vicino(1160, per['solo registri']!.istruzioni) && per['solo registri']!.accessi === 0);
  assert.ok(vicino(460, per.tutte!.istruzioni) && vicino(730, per.tutte!.cicli));
  assert.ok(righe.every(r => r.uscita === righe[0]!.uscita && r.codice === righe[0]!.codice && r.finito));
  const m = registri!.misura!;
  assert.ok(vicino(2000, m.cicli));
  assert.equal(perIstr(m.cicli, m.istruzioni), 1.72);
  assert.equal(m.cacheD.accessi, 0);
});

test('ogni programma di architettura finisce sotto le 300 000 istruzioni, anche senza ottimizzazioni', () => {
  for (const x of ESPERIMENTI.filter(y => y.materia !== 'Sistemi operativi')) {
    for (const r of eseguiArchitettura(x)) {
      if (r.righe) continue; // il confronto esegue già tutte le versioni: ciascuna è sotto il limite
      assert.ok(r.misura!.istruzioni < 300_000, `${x.id}: ${r.misura!.istruzioni} istruzioni`);
      // Senza ottimizzazioni (lo stato predefinito del pannello) il programma deve finire lo stesso.
      const nudo = eseguiProgramma({ ...(r.azione as Programma), ottimizzazioni: undefined });
      assert.ok(nudo.istruzioni < 300_000, `${x.id} senza ottimizzazioni: ${nudo.istruzioni} istruzioni`);
    }
  }
});
