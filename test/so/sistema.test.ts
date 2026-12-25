// Il sistema intero: kernel e programmi compilati da Vetro, eseguiti dal processore di Vetro, comandati dalla shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MotoreSistema } from '../../src/so/motore-sistema.ts';

const FERMI = [4, 5, 6, 7]; // semaforo, attende figlio, attende tasto, zombie
/** Scrive un comando e lascia girare finché nessuno può più proseguire da solo. */
function comando(s: MotoreSistema, testo: string): string {
  s.m.prendiUscita();
  if (testo) s.m.metti(testo);
  for (let calma = 0, giri = 0; calma < 3 && s.viva; giri++) {
    assert.ok(giri < 20_000, `il comando ${testo} non finisce`);
    s.m.esegui(100_000);
    calma = s.m.esito === 'attesa' && s.sistema().processi.every(p => FERMI.includes(p.stato)) ? calma + 1 : 0;
  }
  assert.equal(s.m.guasto, null);
  return s.m.prendiUscita();
}
const acceso = () => { const s = MotoreSistema.accendi(); comando(s, ''); return s; };

test('avvio, elenco dei file e programma sconosciuto', () => {
  const s = MotoreSistema.accendi();
  assert.match(comando(s, ''), /sistema pronto/);
  const ls = comando(s, 'ls\n');
  for (const n of ['shell', 'filosofi', 'leggimi']) assert.ok(ls.includes(n), n);
  assert.match(comando(s, 'boh\n'), /boh: programma sconosciuto[^]*codice di uscita 127/);
});
test('file: scrittura su più settori, lettura, cancellazione, e il disco resta coerente', () => {
  const s = acceso(), lungo = 'x'.repeat(60);
  comando(s, `salva nota ${lungo}\n`);
  assert.ok(comando(s, 'cat nota\n').includes(lungo));
  assert.ok(s.sistema().file.some(f => f.nome === 'nota' && f.dimensione === 61));
  comando(s, 'cancella nota\n');
  assert.match(comando(s, 'cat nota\n'), /File non trovato/);
  assert.match(comando(s, 'cancella shell\n'), /Non riesco/); // è in esecuzione
  const v = new DataView(s.m.disco.buffer), usati = new Set<number>();
  for (let i = 0; i < 32; i++) if (v.getInt32(9 * 512 + i * 32 + 28, true)) for (let k = v.getInt32(9 * 512 + i * 32 + 24, true); k > 0; k = v.getInt32(512 + k * 4, true)) { assert.ok(!usati.has(k), 'settore in due file'); usati.add(k); }
  for (let k = 11; k < 1024; k++) assert.equal(v.getInt32(512 + k * 4, true) !== 0, usati.has(k), `settore ${k} perso`);
});
test('un accesso sbagliato uccide solo il colpevole', () => {
  const s = acceso(), u = comando(s, 'guasto\n');
  assert.match(u, /accesso non permesso a 0x00000000/); assert.ok(!u.includes('non si vedra'));
  assert.match(comando(s, 'ls\n'), /leggimi/);
});
test('page fault: su richiesta, e copia alla prima scrittura dopo fork', () => {
  const n = [...comando(acceso(), 'pagine\n').matchAll(/(\d+) page fault/g)].map(x => Number(x[1]));
  assert.deepEqual(n, [0, 20, 0, 0, 5]);
});
test('la corsa critica perde incrementi, il semaforo no', () => {
  const s = acceso(), n = (t: string) => Number(/ottenuti (\d+)/.exec(t)![1]);
  assert.ok(n(comando(s, 'corsa\n')) < 6000);
  assert.equal(n(comando(s, 'corsa protetta\n')), 6000);
});
test('produttore e consumatore', () => assert.match(comando(acceso(), 'produttore\n'), /somma 650/));
test('stallo dei filosofi: ciclo di attese vero, Ctrl+C lo scioglie, le risorse tornano tutte', () => {
  const s = acceso();
  comando(s, 'ls\n');
  const libere = () => s.sistema().riquadri.filter(x => x === 0).length, prima = libere();
  assert.ok(!comando(s, 'filosofi\n').includes('Tutti sazi'));
  const v = s.sistema();
  assert.equal(v.processi.filter(p => p.stato === 4).length, 5);
  let p = v.processi.find(x => x.stato === 4)!.indice; const visti = new Set<number>();
  while (!visti.has(p)) { visti.add(p); p = v.semafori.find(q => q.indice === v.processi.find(x => x.indice === p)!.attende)!.possessore; }
  assert.equal(visti.size, 5);
  comando(s, '\x03');
  assert.equal(s.sistema().processi.length, 1);
  assert.equal(libere(), prima); assert.equal(s.sistema().semafori.length, 0);
  assert.match(comando(s, 'filosofi ordine\n'), /Tutti sazi/);
});
test('inversione di priorità: con l\'ereditarietà chi è urgente aspetta molto meno', () => {
  const s = acceso(), n = (t: string) => Number(/ottenuto dopo (\d+)/.exec(t)![1]);
  comando(s, 'politica 1\n'); const senza = n(comando(s, 'inversione\n'));
  comando(s, 'politica 2\n'); const con = n(comando(s, 'inversione\n'));
  assert.ok(con * 4 < senza, `${senza} -> ${con}`);
});
test('scheduling: a turno si alternano, a priorità finiscono in fila', () => {
  const s = acceso();
  assert.match(comando(s, 'turni\n'), /ABCABC/);
  comando(s, 'politica 1\n');
  assert.match(comando(s, 'turni\n'), /AAAA[^]*BBBB[^]*CCCC/);
});
test('sottofondo, uccisione, e nessuna perdita dopo tanti programmi', () => {
  const s = acceso();
  comando(s, 'ls\n');
  const libere = s.sistema().riquadri.filter(x => x === 0).length;
  const pid = /pid (\d+)/.exec(comando(s, 'filosofi &\n'))![1];
  comando(s, `uccidi ${pid}\n`); comando(s, '\x03');
  for (let i = 0; i < 25; i++) comando(s, 'ps\n');
  assert.equal(s.sistema().riquadri.filter(x => x === 0).length, libere);
});
const conProgramma = (sorgente: string) => { const s = MotoreSistema.accendi({ prova: sorgente }); comando(s, ''); return s; };
test('chi eredita una priorità la perde se chi aspettava viene ucciso', () => {
  const s = conProgramma(`int eff() { int d[6]; int io = pid(); for (int i = 0; processo(i, d) == 0; i++) if (d[0] == io) return d[3]; return -1; }
    int main() { politica(2); int s = sem_crea(1); sem_giu(s); int f = fork(); if (f == 0) { priorita(0); sem_giu(s); return 0; }
      dormi(3); int durante = eff(); termina(f); stampa(durante); stampa(eff()); politica(0); return 0; }`);
  assert.match(comando(s, 'prova\n'), /\n02/);
});
const CATENA = (prima: string, dopo: string) => `int eff(int chi) { int d[6]; for (int i = 0; processo(i, d) == 0; i++) if (d[0] == chi) return d[3]; return -1; }
  int main() { ${prima} int s1 = sem_crea(1); int s2 = sem_crea(1);
    int h = fork(); if (h == 0) { priorita(3); sem_giu(s1); dormi(60); sem_su(s1); return 0; } dormi(2);
    int w = fork(); if (w == 0) { priorita(2); sem_giu(s2); sem_giu(s1); return 0; } dormi(2);
    int v = fork(); if (v == 0) { priorita(0); sem_giu(s2); return 0; } dormi(2);
    ${dopo} stampa(eff(h)); stampa(eff(w)); termina(v); stampa(eff(h)); politica(0); stampa(eff(h)); return 0; }`;
test('l\'eredità risale la catena, anche se la politica cambia quando la catena esiste già', () => {
  assert.match(comando(conProgramma(CATENA('politica(2);', '')), 'prova\n'), /\n0023/);
  assert.match(comando(conProgramma(CATENA('', 'politica(2);')), 'prova\n'), /\n0023/);
});
test('il timer supera i 32 bit senza fermare il sistema', () => {
  const s = acceso();
  s.m.mtime = 2 ** 32 - 50_000; s.m.mtimecmp = s.m.mtime + 100;
  for (let i = 0; i < 5; i++) assert.match(comando(s, 'ls\n'), /leggimi/);
  assert.ok(s.m.mtime > 2 ** 32);
});
test('dormire quasi per sempre non sveglia subito', () => {
  const s = conProgramma('int main() { dormi(0x7FFFFFFF); stampa_testo("sveglio"); return 0; }');
  s.m.metti('prova\n'); s.m.prendiUscita();
  for (let i = 0; i < 300; i++) s.m.esegui(100_000);
  assert.ok(!s.m.prendiUscita().includes('sveglio'));
});
test('una scrittura da un puntatore sbagliato non tocca il file', () => {
  const s = conProgramma(`int main() { char b[8]; int f = apri("nuovo", 1); stampa(scrivi(f, "abc", 3)); stampa(scrivi(f, (char*)0x00100000, 600)); chiudi(f); f = apri("nuovo", 0); stampa(leggi(f, b, 8)); return 0; }`);
  assert.match(comando(s, 'prova\n'), /\n3-13/);
  assert.equal(s.sistema().file.find(f => f.nome === 'nuovo')!.dimensione, 3);
});
test('file lungo più settori: scritto a pezzi, riletto identico', () => {
  const s = conProgramma(`int main() { char b[100]; int f = apri("lungo", 1); for (int i = 0; i < 30; i++) { for (int k = 0; k < 97; k++) b[k] = i * 7 + k; if (scrivi(f, b, 97) != 97) return 1; } chiudi(f);
      f = apri("lungo", 0); int n = 0; char c; while (leggi(f, &c, 1) == 1) { char atteso = n / 97 * 7 + n % 97; if (c != atteso) return 2; n++; } stampa(n); return 0; }`);
  assert.match(comando(s, 'prova\n'), /\n2910\n?\$/);
});
test('spegni', () => { const s = acceso(); assert.match(comando(s, 'spegni\n'), /Sistema spento/); assert.equal(s.m.esito, 'spenta'); assert.equal(s.m.codiceUscita, 0); });

test('i file sopravvivono a «Da capo» e a una nuova accensione; anche le cancellazioni', () => {
  const s = acceso(), lungo = 'y'.repeat(60);
  comando(s, `salva nota ${lungo}\n`); comando(s, 'cancella leggimi\n');
  assert.deepEqual(s.file(), { nota: lungo + '\n' });
  s.azzera(); comando(s, ''); assert.ok(comando(s, 'cat nota\n').includes(lungo));
  const t = MotoreSistema.accendi({}, s.file()); comando(t, '');
  assert.ok(comando(t, 'cat nota\n').includes(lungo)); assert.match(comando(t, 'cat leggimi\n'), /File non trovato/);
  // Un nome impossibile o uguale a un programma non deve rovinare il disco.
  const u = MotoreSistema.accendi({}, { shell: 'x', ['z'.repeat(30)]: 'x', buono: 'ok' }); comando(u, '');
  assert.deepEqual(u.file(), { buono: 'ok' }); assert.match(comando(u, 'ls\n'), /shell/);
});
const stato = (s: MotoreSistema) => ({ n: s.m.istruzioni, pc: s.m.pc, regs: [...s.m.regs], ram: s.m.ram.reduce((h, b) => Math.imul(h, 31) + b | 0, 7), disco: s.file() });
test('indietro con le istantanee arriva esattamente dove si era passati, in fretta', () => {
  const s = MotoreSistema.accendi();
  for (let i = 0; i < 20; i++) s.esegui(1000, 100_000);
  const manda = (t: string) => { s.ingresso(t); for (let i = 0; i < 300; i++) s.esegui(1000, 100_000); s.vista(false); };
  manda('corsa protetta\n'); manda('turni\n'); s.avanti('istruzione');
  const qui = stato(s);
  for (let i = 0; i < 12; i++) manda(i % 2 ? 'corsa protetta\n' : 'salva f ' + i + '\n');
  assert.ok(s.m.istruzioni > 30_000_000, String(s.m.istruzioni));
  const da = performance.now(); s.indietro('istruzione'); const ms = performance.now() - da;
  assert.ok(ms < 1500, `${ms} ms`);
  const v = s.vista(false); assert.ok(v.uscitaDaCapo); assert.ok(v.evento, 'manca l\'evento');
  // Un secondo sistema rifà la stessa storia da solo: tornando al punto noto tutto deve coincidere, uscita compresa.
  while (s.m.istruzioni > qui.n) (s as unknown as { rifai(n: number): void }).rifai(qui.n);
  assert.deepEqual(stato(s), qui);
  s.avanti('istruzione'); s.indietro('istruzione'); assert.deepEqual(stato(s), qui);
  assert.match(s.vista(false).uscita, /sistema pronto[^]*corsa protetta[^]*turni/);
});
test('la misura dei tempi sotto il sistema operativo non cambia nulla e si può rifare', () => {
  const a = acceso(), b = acceso();
  b.misura(true);
  for (const s of [a, b]) { s.ingresso('corsa\n'); while (s.m.istruzioni < 700_000) s.esegui(50, 700_000 - s.m.istruzioni); }
  while (a.m.istruzioni < b.m.istruzioni) a.passo(); while (b.m.istruzioni < a.m.istruzioni) b.passo();
  assert.deepEqual(stato(a), stato(b));
  const t = b.vista(false).tempi!; assert.ok(t.contatori.cicli > t.contatori.istruzioni && t.contatori.stalli.trap > 0);
  // Finito il programma nessuno lavora: i contatori devono restare fermi.
  const f = acceso(); f.misura(true); comando(f, ''); f.ingresso('ls\n'); for (let i = 0; i < 200; i++) f.esegui(50, 100_000);
  const fermi = f.vista(false).tempi!.contatori.cicli; assert.ok(fermi > 1000); for (let i = 0; i < 50; i++) f.esegui(50, 100_000);
  assert.equal(f.vista(false).tempi!.contatori.cicli, fermi);
  const prima = structuredClone(t.contatori); b.avanti('istruzione'); b.indietro('istruzione');
  assert.deepEqual(b.vista(false).tempi!.contatori, prima);
  b.misura(false); assert.equal(b.vista(false).tempi, null);
});
