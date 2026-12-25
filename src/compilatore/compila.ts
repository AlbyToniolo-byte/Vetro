// La catena completa: sorgente -> albero -> IR -> IR ottimizzato -> assembly -> immagine binaria.
import type { AlberoTipato } from '../contratti/lingua.ts';
import type { InfoFunzione, ModuloIR, Opzioni, OrigineAsm } from '../contratti/ir.ts';
import { NESSUNA } from '../contratti/ir.ts';
import type { Programma } from '../contratti/macchina.ts';
import { analizza } from '../linguaggio/parser.ts';
import { controlla } from '../linguaggio/tipi.ts';
import { assembla } from '../cpu/assembler.ts';
import { generaIR } from './genera-ir.ts';
import { generaAsm } from './genera-asm.ts';
import { ottimizza } from './ottimizza.ts';

export interface Compilato {
  albero: AlberoTipato;
  ir: ModuloIR;            // prima delle ottimizzazioni
  irFinale: ModuloIR;      // quello da cui nasce l'assembly
  asm: string;
  origini: OrigineAsm[];   // origini[riga - 1]
  programma: Programma;
  funzioni: InfoFunzione[];
}
/** Avvio di un programma nudo: la macchina ha già messo sp in cima alla RAM; il risultato di main diventa il codice di uscita. */
export const AVVIO_NUDO = '_start:\n  call main\n  li a7, 1\n  ecall';

export function compila(sorgente: string, opz: { ottimizzazioni?: Opzioni; base?: number; avvio?: string; richiediMain?: boolean } = {}): Compilato {
  const o = opz.ottimizzazioni ?? NESSUNA;
  const albero = controlla(analizza(sorgente), { richiediMain: opz.richiediMain ?? true });
  const ir = generaIR(albero);
  const irFinale: ModuloIR = { ...ir, funzioni: ir.funzioni.map(f => ottimizza(f, o)) };
  const g = generaAsm(irFinale, { registri: o.registri, avvio: opz.avvio ?? AVVIO_NUDO });
  const asm = g.righe.join('\n') + '\n';
  const programma = assembla(asm, opz.base === undefined ? {} : { base: opz.base });
  const inizi = g.funzioni.map(f => programma.simboli.get(f.nome)!);
  const funzioni = g.funzioni.map((f, n) => ({ ...f, inizio: inizi[n]!, fine: inizi[n + 1] ?? programma.fineTesto }));
  return { albero, ir, irFinale, asm, origini: g.origini, programma, funzioni };
}
