// Ogni numero promesso in «guarda» e ogni tesi di «perche» per gli esperimenti del sistema operativo viene misurata qui.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESPERIMENTI } from '../../src/esperimenti/esperimenti.ts';
import { MotoreSistema } from '../../src/so/motore-sistema.ts';
import { eseguiSistema, passoShell, vicino } from './aiuti.ts';

const e = (id: string) => ESPERIMENTI.find(x => x.id === id)!;
const mangiate = (t: string) => t.split('\n').filter(r => /mangia$/.test(r)).length;
const finiti = (t: string) => Object.fromEntries([...t.matchAll(/\[(\w) finito dopo (\d+) scatti/g)].map(m => [m[1], Number(m[2])]));
const occupati = (s: MotoreSistema) => s.sistema().riquadri.filter(x => x !== 0).length;

test('filosofi: lo stallo blocca tutti senza pasti, Ctrl+C lo scioglie, l\'ordine globale finisce', () => {
  const p = eseguiSistema(e('so-filosofi'));
  assert.equal(mangiate(p[1]!.uscita!), 0);
  assert.equal(p[1]!.sistema!.processi.filter(x => x.stato === 4).length, 5, 'cinque filosofi su un semaforo');
  assert.match(p[2]!.uscita!, /codice di uscita 130/);
  assert.equal(p[2]!.sistema!.processi.length, 1, 'restano solo la shell');
  assert.equal(mangiate(p[3]!.uscita!), 15, 'tre pasti a testa');
  assert.match(p[3]!.uscita!, /Tutti sazi\./);
  assert.equal(p[3]!.sistema!.processi.length, 1);
});

test('inversione: più di 100 scatti senza ereditarietà, circa 10 con; il basso eredita la priorità 1', () => {
  const p = eseguiSistema(e('so-inversione'));
  const dopo = (t: string) => Number(/ottenuto dopo (\d+)/.exec(t)![1]);
  const senza = dopo(p[1]!.uscita!), con = dopo(p[3]!.uscita!);
  assert.ok(senza > 100, `senza ereditarietà: ${senza}`);
  assert.ok(vicino(10, con, 0.1), `con ereditarietà: ${con}`);
  assert.ok(senza >= 4 * con);
  // A campione durante la prova con ereditarietà: il basso (priorità 3) deve avere per un po' la priorità 1.
  const s = MotoreSistema.accendi();
  passoShell(s, ''); passoShell(s, 'politica 2\n'); s.m.prendiUscita(); s.ingresso('inversione\n');
  let visto = false;
  for (let giri = 0; s.viva && giri < 50_000; giri++) {
    s.esegui(100_000, 5000);
    if (s.sistema().processi.some(x => x.priorita === 3 && x.prioritaEffettiva === 1)) visto = true;
    if (s.m.esito === 'attesa' && s.sistema().processi.every(x => [4, 5, 6, 7].includes(x.stato))) break;
  }
  assert.ok(visto, 'il basso deve mostrare «3, ora 1»');
});

test('pagine: 0, 20, 0, 0, 5 page fault; i riquadri salgono di 20 alla fase di tocco, non alla prima', () => {
  const p = eseguiSistema(e('so-pagine'));
  assert.deepEqual([...p[1]!.uscita!.matchAll(/^(\d+) page fault/gm)].map(x => Number(x[1])), [0, 20, 0, 0, 5]);
  assert.match(p[1]!.uscita!, /il padre vede ancora 5 nella quinta pagina/);
  assert.match(p[2]!.uscita!, /accesso non permesso a 0x00000000/);
  assert.match(p[2]!.uscita!, /codice di uscita -1/);
  // Campionamento a ogni istruzione: si legge la memoria nel momento in cui compare ogni riga.
  const s = MotoreSistema.accendi();
  passoShell(s, ''); passoShell(s, 'politica 0\n'); s.m.prendiUscita(); s.ingresso('pagine\n');
  let acc = '', primaChiedere = -1, primaToccare = -1;
  for (let giri = 0; s.viva && giri < 5_000_000; giri++) {
    s.esegui(100_000, 1);
    acc += s.m.prendiUscita();
    if (primaChiedere < 0 && acc.includes('chiedere 20 pagine')) primaChiedere = occupati(s);
    if (primaToccare < 0 && acc.includes('toccarle una per una')) { primaToccare = occupati(s); break; }
  }
  assert.equal(primaToccare - primaChiedere, 20, `riquadri: ${primaChiedere} -> ${primaToccare}`);
});

test('scheduling: a turno finiscono quasi insieme, a priorità A poi B poi C, e l\'attesa cresce con la priorità bassa', () => {
  const p = eseguiSistema(e('so-scheduling'));
  assert.match(p[1]!.uscita!, /ABCABC/);
  const a = finiti(p[1]!.uscita!);
  assert.ok(vicino(75, a.A!) && vicino(77, a.B!) && vicino(78, a.C!), JSON.stringify(a));
  assert.match(p[3]!.uscita!, /AAAA[^]*BBBB[^]*CCCC/);
  const b = finiti(p[3]!.uscita!);
  assert.ok(vicino(28, b.A!) && vicino(54, b.B!) && vicino(80, b.C!), JSON.stringify(b));
  const attese = Object.fromEntries([...p[4]!.uscita!.matchAll(/^(\w): finito dopo \d+ scatti, in CPU \d+, in attesa (\d+)/gm)].map(m => [m[1], Number(m[2])]));
  assert.ok(attese.A! <= 2, 'A non aspetta');
  assert.ok(vicino(28, attese.B!) && vicino(56, attese.C!), JSON.stringify(attese));
  // Con la politica a turno tutti aspettano circa 50 scatti (la promessa di «perche»).
  const s = MotoreSistema.accendi();
  passoShell(s, ''); passoShell(s, 'politica 0\n');
  const t = passoShell(s, 'attesa\n');
  const ta = [...t.matchAll(/in attesa (\d+)/g)].map(m => Number(m[1]));
  assert.equal(ta.length, 3);
  for (const x of ta) assert.ok(vicino(50, x, 0.1), `attesa a turno: ${x}`);
  // Media dei completamenti: circa 77 a turno, circa 54 a priorità.
  assert.ok(vicino(77, (a.A! + a.B! + a.C!) / 3, 0.02) && vicino(54, (b.A! + b.B! + b.C!) / 3, 0.02));
});

test('corsa: il contatore perde centinaia di incrementi, con il semaforo arriva a 6000', () => {
  const p = eseguiSistema(e('so-corsa'));
  const n = (t: string) => Number(/ottenuti (\d+)/.exec(t)![1]);
  assert.ok(n(p[1]!.uscita!) <= 5800 && n(p[1]!.uscita!) >= 3000, `senza semaforo: ${n(p[1]!.uscita!)}`);
  assert.equal(n(p[2]!.uscita!), 6000);
});

test('produttore: il produttore non va mai più di 4 valori avanti, la somma è 650', () => {
  const p = eseguiSistema(e('so-produttore'));
  const eventi = p[1]!.uscita!.match(/[+-]\d+/g)!;
  let avanti = 0, massimo = 0, pieni = 0, vuoti = 0;
  for (const x of eventi) { if (x[0] === '+') { avanti++; pieni++; } else { avanti--; vuoti++; } massimo = Math.max(massimo, avanti); }
  assert.equal(pieni, 12); assert.equal(vuoti, 12);
  assert.equal(massimo, 4);
  assert.match(p[1]!.uscita!, /somma 650/);
});

test('cambio di contesto: stesso lavoro, poche istruzioni in più, molti cicli in più, quasi tutti per i miss', () => {
  const [, raro, spesso] = eseguiSistema(e('so-cambio-contesto')), a = raro!.tempi!.contatori, b = spesso!.tempi!.contatori;
  const somme = (t: string) => t.match(/^\d+$/gm);
  assert.equal(somme(raro!.uscita!)!.length, 2); assert.deepEqual(somme(spesso!.uscita!), somme(raro!.uscita!));
  for (const [atteso, misurato] of [[2_160_000, a.cicli], [100_000, a.stalli.cacheIstr], [410_000, a.stalli.cacheDati], [3_360_000, b.cicli], [490_000, b.stalli.cacheIstr], [965_000, b.stalli.cacheDati],
    [1_340_000, a.istruzioni], [1_500_000, b.istruzioni], [1.61, a.cicli / a.istruzioni], [2.24, b.cicli / b.istruzioni],
    [390, (b.istruzioni - a.istruzioni) / 400], [3000, (b.cicli - a.cicli) / 400]] as const) assert.ok(vicino(atteso, misurato), `${atteso} contro ${misurato}`);
  const miss = (c: typeof a) => c.stalli.cacheIstr + c.stalli.cacheDati;
  assert.ok(miss(b) - miss(a) > 0.7 * (b.cicli - a.cicli), 'il costo in più deve venire soprattutto dalle cache');
});
