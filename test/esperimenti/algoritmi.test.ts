// Ogni numero promesso in «guarda» e ogni crescita citata in «perche» per gli esperimenti di algoritmi viene misurata qui.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESPERIMENTI } from '../../src/esperimenti/esperimenti.ts';
import { ricercaBinaria, ricercaLineare } from '../../src/esperimenti/algoritmi.ts';
import { eseguiArchitettura, eseguiProgramma, vicino } from './aiuti.ts';

const e = (id: string) => ESPERIMENTI.find(x => x.id === id)!;
const totale = (c: { miss: Record<string, number> }) => c.miss.obbligato! + c.miss.capacita! + c.miss.conflitto!;

test('ricerca: lineare circa 3350 istruzioni e 6400 cicli, binaria circa 230 e 850, circa quindici volte meno', () => {
  const [lin, bin] = eseguiArchitettura(e('alg-ricerca')).map(x => x.misura!);
  assert.equal(lin!.uscita, '-1'); assert.equal(bin!.uscita, '-1');
  assert.ok(vicino(3350, lin!.istruzioni) && vicino(6400, lin!.cicli));
  assert.equal(Math.round((lin!.cicli / lin!.istruzioni) * 10) / 10, 1.9);
  assert.ok(vicino(230, bin!.istruzioni) && vicino(850, bin!.cicli));
  const rapporto = lin!.istruzioni / bin!.istruzioni;
  assert.ok(rapporto > 12 && rapporto < 18, `rapporto ${rapporto}`);
});

test('ricerca: raddoppiando l\'array la lineare raddoppia (circa 6700, 13300) e la binaria aggiunge un passo (circa 250, 270)', () => {
  const istr = (sorgente: string) => eseguiProgramma({ k: 'programma', sorgente, scheda: 'pipeline', ottimizzazioni: { registri: true } }).istruzioni;
  const l512 = istr(ricercaLineare(512)), l1024 = istr(ricercaLineare(1024));
  const b512 = istr(ricercaBinaria(512)), b1024 = istr(ricercaBinaria(1024));
  assert.ok(vicino(6700, l512) && vicino(13300, l1024), `lineare ${l512} ${l1024}`);
  assert.ok(l1024 / l512 > 1.9 && l1024 / l512 < 2.1);
  assert.ok(vicino(250, b512) && vicino(270, b1024), `binaria ${b512} ${b1024}`);
  assert.ok(b1024 - b512 < 40, 'un passo in più');
});

test('lista e array: stessa complessità, ma la lista fa circa 5300 miss contro 64 e circa 1,7 volte i cicli', () => {
  const [arr, lst] = eseguiArchitettura(e('alg-lista')).map(x => x.misura!);
  assert.equal(totale(arr!.cacheD), 64);
  assert.equal(arr!.cacheD.miss.obbligato, 64);
  assert.ok(vicino(104000, arr!.cicli));
  assert.ok(vicino(5300, totale(lst!.cacheD)), `miss lista ${totale(lst!.cacheD)}`);
  assert.ok(vicino(43700, lst!.istruzioni) && vicino(180000, lst!.cicli));
  assert.ok(lst!.istruzioni < arr!.istruzioni, 'la lista fa meno istruzioni');
  const rapporto = lst!.cicli / arr!.cicli;
  assert.ok(rapporto > 1.5 && rapporto < 2, `rapporto cicli ${rapporto}`);
});
