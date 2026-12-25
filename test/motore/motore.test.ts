import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compila } from '../../src/compilatore/compila.ts';
import { TUTTE } from '../../src/contratti/ir.ts';
import { CONFIG_TEMPI } from '../../src/contratti/tempi.ts';
import { confronta, Motore } from '../../src/motore/motore.ts';
import { MotoreSistema } from '../../src/so/motore-sistema.ts';
import { ESEMPI } from '../../src/ui/esempi.ts';

const nuovo = (s = ESEMPI[0]!.sorgente) => new Motore({ programma: compila(s) });
const foto = (m: Motore) => { const v = m.vista(false); return { pc: v.pc, regs: v.regs, n: v.istruzioni, pila: v.pila.map(x => x.nome), variabili: v.variabili, cicli: v.tempi?.contatori.cicli }; };

test('riga entra nelle funzioni, scavalca no', () => {
  const m = nuovo(); while (m.riga() !== 7) m.avanti('riga');
  m.avanti('riga'); assert.equal(m.vista(false).pila.at(-1)!.nome, 'fattoriale');
  const n = nuovo(); while (n.riga() !== 7) n.avanti('riga');
  n.avanti('scavalca'); assert.equal(n.vista(false).pila.at(-1)!.nome, 'main'); assert.equal(n.riga(), 8);
  assert.equal(n.vista(false).variabili.find(v => v.nome === 'f')!.valore, '720');
});
test('indietro riporta esattamente allo stato di prima, tempi compresi', () => {
  const m = nuovo(), storia = [foto(m)];
  for (let i = 0; i < 40; i++) { m.avanti('istruzione'); storia.push(foto(m)); }
  for (let i = 39; i >= 0; i -= 7) { while (m.m.istruzioni > storia[i]!.n) m.indietro('istruzione'); assert.deepEqual(foto(m), storia[i]); }
});
test('indietro di una riga annulla avanti di una riga', () => {
  const m = nuovo(); for (let i = 0; i < 6; i++) m.avanti('riga');
  const prima = foto(m); m.avanti('riga'); m.indietro('riga');
  assert.deepEqual(foto(m), prima);
});
test('il testo dato al programma si ripete identico tornando indietro', () => {
  const m = nuovo('int main() { int a = leggi_car(); int b = leggi_car(); stampa(a * 1000 + b); return a + b; }');
  m.ingresso('AB'); m.esegui(1000); assert.equal(m.vista(false).uscita, '65066');
  m.indietro('istruzione'); m.indietro('istruzione'); m.esegui(1000);
  const v = m.vista(false); assert.equal(v.uscita, '65066'); assert.ok(v.uscitaDaCapo); assert.equal(v.codiceUscita, 131);
});
test('i valori negativi in memoria si leggono col segno', () => {
  const m = nuovo('int g[2] = {-5, 3}; int main() { int a[2] = {-7, 1}; int x = -9; return a[0] + x + g[0]; }');
  while (!m.vista(false).variabili.some(v => v.valore === '-9')) { assert.ok(m.viva); m.passo(); }
  const v = m.vista(false).variabili; assert.equal(v.find(x => x.nome === 'a')!.valore, '[-7, 1]'); assert.equal(v.find(x => x.nome === 'x')!.valore, '-9');
});
test('punto di arresto', () => {
  const m = nuovo(); m.mettiFermate([2]);
  assert.equal(m.esegui(1000), false); assert.equal(m.riga(), 2);
  m.esegui(1000); assert.equal(m.vista(false).pila.length, 4); // _start, main, fattoriale, fattoriale
});
test('un punto di arresto su una riga senza codice vale per la prima che segue', () => {
  const m = nuovo(); m.mettiFermate([4, 5]); // graffa e riga vuota tra fattoriale e main
  m.esegui(1000); assert.equal(m.riga(), 7);
});
test('il modello dei tempi non cambia mai i risultati', () => {
  for (const e of ESEMPI) {
    const esiti = [CONFIG_TEMPI, { ...CONFIG_TEMPI, forwarding: false, salti: 'duebit' as const, penalitaMiss: 200, dati: { ...CONFIG_TEMPI.dati, dimensione: 128, vie: 1 } }]
      .map(c => { const m = new Motore({ programma: compila(e.sorgente, { ottimizzazioni: TUTTE }) }, c); while (m.esegui(1000)); const v = m.vista(false); return { u: v.uscita, c: v.codiceUscita, n: v.istruzioni, r: v.regs }; });
    assert.deepEqual(esiti[0], esiti[1], e.nome);
  }
});
test('confronto: stesso risultato, meno istruzioni', () => {
  const r = confronta(ESEMPI[5]!.sorgente);
  assert.ok(r.every(x => x.finito && x.uscita === r[0]!.uscita && x.codice === r[0]!.codice));
  assert.ok(r.at(-1)!.istruzioni < r[0]!.istruzioni / 2);
});
test('guasto: messaggio leggibile, macchina ferma', () => {
  const m = nuovo('int main() { int* p = NULL; *p = 1; return 0; }'); m.esegui(100);
  assert.match(m.vista(false).guasto!, /scrittura fuori dalla memoria.*0x00000000/);
});
test('sistema: avanti e indietro di una riga nel kernel', () => {
  const s = MotoreSistema.accendi(); s.esegui(1000); s.ingresso('ls\n'); s.esegui(1000, 30_000);
  const a = foto(s), righe = s.unita.kernel!;
  s.avanti('riga'); s.indietro('riga'); s.avanti('riga');
  assert.ok(righe); const b = foto(s); s.indietro('istruzione'); s.avanti('istruzione');
  assert.equal(foto(s).pc, b.pc); assert.ok(b.n > a.n);
});
