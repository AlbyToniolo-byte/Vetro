// Controlla la forma dei dati degli esperimenti: id unici, campi pieni, comandi che esistono, programmi che compilano.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESPERIMENTI } from '../../src/esperimenti/esperimenti.ts';
import type { Azione, Esperimento } from '../../src/esperimenti/tipi.ts';
import { compila } from '../../src/compilatore/compila.ts';
import { PROGRAMMI } from '../../src/so/costruisci.ts';

const COMANDI_SHELL = new Set(['aiuto', 'spegni', 'salva', 'cancella', 'uccidi', 'politica', ...Object.keys(PROGRAMMI)]);
// Niente emoji e niente trattini lunghi o medi: il testo è in italiano semplice.
const VIETATI = /[\u2012-\u2015\p{Extended_Pictographic}]/u;
const testi = (e: Esperimento): string[] => [e.titolo, e.domanda, ...e.perche, ...e.verifica.flatMap(v => [v.domanda, v.risposta]),
  ...e.passi.flatMap(p => [p.testo, p.bottone, p.guarda])];

test('ogni esperimento ha id unici e campi pieni', () => {
  assert.ok(ESPERIMENTI.length >= 13, `solo ${ESPERIMENTI.length} esperimenti`);
  const ids = ESPERIMENTI.map(e => e.id);
  assert.equal(new Set(ids).size, ids.length, 'id duplicati');
  for (const e of ESPERIMENTI) {
    assert.match(e.id, /^[a-z]+(-[a-z]+)+$/, e.id);
    assert.ok(['Architettura', 'Sistemi operativi', 'Algoritmi'].includes(e.materia), e.id);
    assert.ok(e.titolo.length > 3 && e.domanda.length > 20, e.id);
    assert.ok(e.passi.length >= 1 && e.passi.length <= 6, `${e.id}: ${e.passi.length} passi`);
    assert.ok(e.perche.length >= 2 && e.perche.length <= 4, `${e.id}: paragrafi di perché`);
    assert.ok(e.verifica.length >= 2 && e.verifica.length <= 3, `${e.id}: domande di verifica`);
    for (const t of testi(e)) {
      assert.ok(t.trim().length > 0, `${e.id}: testo vuoto`);
      assert.doesNotMatch(t, VIETATI, `${e.id}: emoji o trattino lungo in «${t.slice(0, 40)}»`);
    }
    for (const p of e.passi) assert.doesNotMatch(p.guarda, /\bdi cui\b|\bpoi vedrai\b/i, `${e.id}: guarda vago`);
  }
});

test('i comandi della shell esistono, e i programmi compilano', () => {
  for (const e of ESPERIMENTI) {
    for (const p of e.passi) {
      const a: Azione = p.azione;
      if (a.k === 'comando') {
        if (a.testo === '\x03') continue;
        assert.doesNotMatch(a.testo, /\n/, `${e.id}: il comando va senza a capo, lo aggiunge il pannello`);
        const prima = a.testo.trim().split(/\s+/)[0]!;
        assert.ok(COMANDI_SHELL.has(prima), `${e.id}: comando sconosciuto «${a.testo}»`);
      } else {
        assert.doesNotThrow(() => compila(a.sorgente, { ottimizzazioni: a.ottimizzazioni as never }), `${e.id}: programma che non compila`);
        assert.ok(['memoria', 'pipeline', 'cache', 'confronto'].includes(a.scheda), e.id);
      }
    }
  }
});

test('gli esperimenti del sistema operativo partono da una politica nota e la riportano a turno', () => {
  for (const e of ESPERIMENTI.filter(x => x.materia === 'Sistemi operativi')) {
    const primo = e.passi[0]!.azione;
    assert.ok(primo.k === 'comando' && /^politica [012]$/.test(primo.testo), `${e.id}: il primo passo imposta la politica`);
    const comandi = e.passi.flatMap(p => (p.azione.k === 'comando' ? [p.azione.testo] : []));
    const politiche = comandi.filter(x => x.startsWith('politica '));
    if (politiche.some(x => x !== 'politica 0')) assert.equal(politiche.at(-1), 'politica 0', `${e.id}: la politica torna a turno alla fine`);
    // Dopo il comando che può restare bloccato (filosofi senza ordine) il passo successivo manda Ctrl+C.
    comandi.forEach((c, i) => {
      if (c === 'filosofi') assert.equal(comandi[i + 1], '\x03', `${e.id}: Ctrl+C dopo lo stallo`);
    });
  }
});
