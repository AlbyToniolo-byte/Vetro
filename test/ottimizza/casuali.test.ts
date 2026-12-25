// Confronto casuale: ogni programma generato dà lo stesso risultato con ogni combinazione di passate.
// Il seme è fisso, così un fallimento si riproduce sempre con lo stesso programma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ottimizza, togliCodiceMorto, propagaCostanti, sottoespressioniComuni } from '../../src/compilatore/ottimizza.ts';
import { eseguiIR } from '../../src/compilatore/interprete-ir.ts';
import type { ModuloIR, Opzioni } from '../../src/contratti/ir.ts';
import { generaModulo } from './generatore.ts';
import { bin, blocco, C, congela, copia, funzione, ramifica, ritorna, salta, testo, V, verificaIR } from './aiuti.ts';

const PROGRAMMI = 2000;

test(`${PROGRAMMI} programmi casuali: le 8 combinazioni di passate danno lo stesso comportamento`, () => {
  let conUscita = 0;
  for (let seme = 1; seme <= PROGRAMMI; seme++) {
    const m = congela(generaModulo(seme));
    for (const f of m.funzioni) verificaIR(f);
    const base = eseguiIR(m, { maxPassi: 1_000_000 });
    assert.equal(base.stato, 'finito', `seme ${seme}: il programma originale non termina bene`);
    if (base.uscita.length > 0) conUscita++;
    for (let combinazione = 0; combinazione < 8; combinazione++) {
      const o: Opzioni = { costanti: (combinazione & 1) !== 0, sottoespressioni: (combinazione & 2) !== 0, codiceMorto: (combinazione & 4) !== 0, registri: false };
      const ottimizzato: ModuloIR = { ...m, funzioni: m.funzioni.map(f => ottimizza(f, o)) };
      for (const f of ottimizzato.funzioni) verificaIR(f);
      const e = eseguiIR(ottimizzato, { maxPassi: 1_000_000 });
      assert.deepEqual(
        { uscita: e.uscita, codice: e.codice, stato: e.stato },
        { uscita: base.uscita, codice: base.codice, stato: base.stato },
        `seme ${seme}, combinazione ${combinazione} (costanti, sottoespressioni, codice morto = bit 1, 2, 4)`,
      );
      // Nessuna passata deve aggiungere lavoro: istruzioni eseguite non crescono.
      assert.ok(e.istruzioni <= base.istruzioni, `seme ${seme}, combinazione ${combinazione}: passi ${e.istruzioni} > ${base.istruzioni}`);
    }
  }
  // Controllo sul generatore: la maggior parte dei programmi stampa qualcosa, altrimenti il confronto non direbbe molto.
  assert.ok(conUscita > PROGRAMMI * 0.5, `solo ${conUscita} programmi producono uscita`);
});

test('ogni passata è pura: l\'ingresso resta identico anche a funzioni casuali', () => {
  for (let seme = 1; seme <= 200; seme++) {
    const m = generaModulo(seme);
    for (const f of m.funzioni) {
      const prima = testo(f).join('\n');
      for (const passata of [propagaCostanti, sottoespressioniComuni, togliCodiceMorto]) {
        congela(f);
        passata(f);
        assert.equal(testo(f).join('\n'), prima, `seme ${seme}: la passata ha modificato l'ingresso`);
      }
    }
  }
});

test('una funzione da 2000 istruzioni si ottimizza in meno di mezzo secondo', () => {
  // 500 blocchi con 4 istruzioni ciascuno, a grafo in avanti con rami; qualche ripetizione per la sottoespressione.
  const N = 500;
  const blocchi = [];
  for (let k = 0; k < N; k++) {
    const v = (x: number) => (x % 20);
    const istr = [
      bin(v(k), 'add', V(v(k + 1)), V(v(k + 2))),
      bin(v(k + 5), 'add', V(v(k + 2)), V(v(k + 1))),
      bin(v(k + 3), 'mul', V(v(k)), C(4)),
      copia(v(k + 7), V(v(k + 3))),
    ];
    const fine = k + 2 < N ? ramifica('lt', V(v(k)), C(k), k + 1, k + 2) : k + 1 < N ? salta(k + 1) : ritorna(V(0));
    blocchi.push(blocco(k, istr, fine));
  }
  const f = funzione('main', [], blocchi);
  assert.ok(f.blocchi.reduce((n, b) => n + b.istr.length, 0) >= 2000);
  const inizio = performance.now();
  const g = ottimizza(f, { costanti: true, sottoespressioni: true, codiceMorto: true, registri: false });
  const durata = performance.now() - inizio;
  verificaIR(g);
  assert.ok(durata < 500, `ottimizzazione in ${durata.toFixed(0)} ms`);
  // Il numero di passi cambia di proposito: qui conta solo che il comportamento sia lo stesso.
  const risultato = (x: typeof f) => { const e = eseguiIR({ funzioni: [x], dati: [] }); return { uscita: e.uscita, codice: e.codice, stato: e.stato }; };
  assert.deepEqual(risultato(g), risultato(f));
});
