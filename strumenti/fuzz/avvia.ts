// Uso: node strumenti/fuzz/avvia.ts [primoSeme] [quanti]
// Genera programmi, li confronta tra esecutori e, alla prima divergenza vera, la riduce, salva il caso in
// test/fuzz/casi/ ed esce con codice 1. Se il generatore produce un programma non valido esce con codice 2.
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generaProgramma, costrutti, COSTRUTTI } from './genera.ts';
import { divergenza, eseguiTre } from './confronta.ts';
import { riduci } from './riduci.ts';

const primo = Number(process.argv[2] ?? 1);
const quanti = Number(process.argv[3] ?? 3000);
const CASI = fileURLToPath(new URL('../../test/fuzz/casi/', import.meta.url));

let istruzioni = 0;
const copertura = new Map<string, number>(COSTRUTTI.map(c => [c.nome, 0]));
const t0 = Date.now();

for (let k = 0; k < quanti; k++) {
  const seme = primo + k;
  const src = generaProgramma(seme);
  const esiti = eseguiTre(src);
  const rif = esiti[0]!;
  if (rif.stato !== 'finito') {
    console.error(`GUASTO DEL GENERATORE al seme ${seme}: l'interprete dà «${rif.stato}» ${rif.stato.startsWith('errore') ? '' : '(troppi passi?)'}`);
    console.error(rif.stato);
    process.exit(2);
  }
  istruzioni += rif.passi ?? 0;
  for (const c of costrutti(src)) copertura.set(c, copertura.get(c)! + 1);
  if (k > 0 && k % 500 === 0) console.log(`avanzamento: ${k} programmi, semi da ${primo} a ${seme}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  const d = divergenza(src);
  if (d === null) continue;
  // Il riduttore accetta solo candidati che restano validi e divergono ancora: un programma rotto non è un caso.
  const minimo = riduci(src, s => {
    const x = divergenza(s);
    return x !== null && !x.startsWith('NON VALIDO');
  });
  const dm = divergenza(minimo) ?? '(il riduttore non ha ritrovato la divergenza)';
  mkdirSync(CASI, { recursive: true });
  const file = `${CASI}seme-${seme}.vt`;
  writeFileSync(file, `// Seme ${seme}. Divergenza: ${dm}\n${minimo}\n`);
  console.log(`DIVERGENZA al seme ${seme}: ${d}`);
  console.log(`Caso minimo salvato in ${file}:\n${minimo}`);
  console.log(`Esiti del caso minimo: ${dm}`);
  process.exit(1);
}

console.log(`\nNessuna divergenza: ${quanti} programmi confrontati (semi ${primo}-${primo + quanti - 1}), ${istruzioni} istruzioni eseguite dall'interprete, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const coperti = [...copertura].filter(([, n]) => n > 0);
console.log(`Costrutti coperti (${coperti.length}/${COSTRUTTI.length}): ${coperti.map(([nome, n]) => `${nome} ${n}`).join(', ')}`);
const mancanti = [...copertura].filter(([, n]) => n === 0).map(([nome]) => nome);
if (mancanti.length) console.log(`Costrutti non coperti: ${mancanti.join(', ')}`);
