// Test del modello dei tempi: casi a mano con i cicli calcolati su carta, poi proprietà su tracce casuali.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG_TEMPI } from '../../src/contratti/tempi.ts';
import type { ConfigTempi, Fase, RigaPipeline, StatoCache } from '../../src/contratti/tempi.ts';
import { RAM_BASE } from '../../src/contratti/macchina.ts';
import type { Evento, Istruzione, Mnemonico } from '../../src/contratti/macchina.ts';
import { creaTempi } from '../../src/microarch/tempi.ts';

const PC0 = RAM_BASE;
const FASI: Fase[] = ['IF', 'ID', 'EX', 'MEM', 'WB'];

interface Opzioni {
  rd?: number; rs1?: number; rs2?: number; imm?: number;
  pc?: number; pcDopo?: number; mem?: Evento['mem']; trap?: Evento['trap'];
}

// Costruisce un Evento congelato. La scrittura di rd è l'unico effetto sul registro.
function ev(n: number, m: Mnemonico, o: Opzioni = {}): Evento {
  const pc = o.pc ?? PC0 + 4 * n;
  const istr: Istruzione = {
    m, formato: 'R', rd: o.rd ?? 0, rs1: o.rs1 ?? 0, rs2: o.rs2 ?? 0, imm: o.imm ?? 0, parola: 0,
  };
  const e: Evento = {
    n, pc, pcFisico: pc, modo: 3, istr: Object.freeze(istr),
    pcDopo: o.pcDopo ?? pc + 4,
    reg: o.rd ? Object.freeze({ n: o.rd, prima: 0, dopo: 0 }) : null,
    mem: o.mem ?? null, trap: o.trap ?? null,
  };
  return Object.freeze(e);
}

// Configurazione senza cache (per i casi di pipeline puri); le opzioni la sovrascrivono
function cfg(p: Partial<ConfigTempi> = {}): ConfigTempi {
  return {
    ...CONFIG_TEMPI,
    istruzioni: { ...CONFIG_TEMPI.istruzioni, attiva: false },
    dati: { ...CONFIG_TEMPI.dati, attiva: false },
    ...p,
  };
}

const somma = (r: RigaPipeline) => r.stalli.reduce((s, x) => s + x.cicli, 0);
const stalliDi = (r: RigaPipeline) => r.stalli.map(s => [s.causa, s.cicli, s.da]);
const totaleStalli = (stalli: Record<string, number>) => Object.values(stalli).reduce((a, b) => a + b, 0);
const accessi = (s: StatoCache) => s.hit + s.miss.obbligato + s.miss.capacita + s.miss.conflitto;

test('senza dipendenze: N istruzioni in N+4 cicli', () => {
  const m = creaTempi(cfg());
  const r = [0, 1, 2].map(n => m.osserva(ev(n, 'addi')));
  assert.deepEqual(r[0].fasi, { IF: [1, 1], ID: [2, 2], EX: [3, 3], MEM: [4, 4], WB: [5, 5] });
  assert.deepEqual(r[2].fasi.IF, [3, 3]);
  assert.deepEqual(r[2].fasi.WB, [7, 7]);
  assert.equal(m.contatori.cicli, 7);
  assert.equal(m.contatori.istruzioni, 3);
  assert.equal(totaleStalli(m.contatori.stalli), 0);
});

test('EX-EX: il valore passa dal produttore immediatamente precedente senza stalli', () => {
  const m = creaTempi(cfg());
  m.osserva(ev(0, 'addi', { rd: 5 }));
  const r = m.osserva(ev(1, 'add', { rd: 6, rs1: 5 }));
  assert.deepEqual(r.fasi.EX, [4, 4]);
  assert.deepEqual(r.inoltri, [{ da: 0, reg: 5, percorso: 'EX-EX' }]);
  assert.deepEqual(stalliDi(r), []);
  assert.equal(m.contatori.cicli, 6);
});

test('MEM-EX: il produttore due istruzioni prima si inoltra senza stalli', () => {
  const m = creaTempi(cfg());
  m.osserva(ev(0, 'addi', { rd: 5 }));
  m.osserva(ev(1, 'addi', { rd: 7 }));
  const r = m.osserva(ev(2, 'add', { rd: 6, rs1: 5 }));
  assert.deepEqual(r.inoltri, [{ da: 0, reg: 5, percorso: 'MEM-EX' }]);
  assert.deepEqual(stalliDi(r), []);
  assert.equal(m.contatori.cicli, 7);
});

test('load seguito subito dall uso: 1 ciclo di stallo (loadUso)', () => {
  const m = creaTempi(cfg());
  m.osserva(ev(0, 'lw', { rd: 5 }));
  const r = m.osserva(ev(1, 'add', { rd: 6, rs1: 5 }));
  assert.deepEqual(stalliDi(r), [['loadUso', 1, 0]]);
  assert.deepEqual(r.fasi.ID, [3, 4]);
  assert.deepEqual(r.fasi.EX, [5, 5]);
  assert.equal(m.contatori.cicli, 7); // 2 istruzioni + 4 + 1 stallo
  assert.equal(m.contatori.stalli.loadUso, 1);
});

test('load con un ciclo in mezzo: nessuno stallo', () => {
  const m = creaTempi(cfg());
  m.osserva(ev(0, 'lw', { rd: 5 }));
  m.osserva(ev(1, 'addi'));
  const r = m.osserva(ev(2, 'add', { rd: 6, rs1: 5 }));
  assert.deepEqual(stalliDi(r), []);
  assert.equal(m.contatori.cicli, 7);
});

test('senza forwarding, dipendenza adiacente: 2 stalli in ID', () => {
  const m = creaTempi(cfg({ forwarding: false }));
  m.osserva(ev(0, 'addi', { rd: 5 }));
  const r = m.osserva(ev(1, 'add', { rd: 6, rs1: 5 }));
  assert.deepEqual(r.fasi.ID, [3, 5]);
  assert.deepEqual(stalliDi(r), [['dato', 2, 0]]);
  assert.deepEqual(r.inoltri, []);
  assert.equal(m.contatori.cicli, 8);
});

test('senza forwarding, dipendenza a distanza 2: 1 stallo', () => {
  const m = creaTempi(cfg({ forwarding: false }));
  m.osserva(ev(0, 'addi', { rd: 5 }));
  m.osserva(ev(1, 'addi'));
  const r = m.osserva(ev(2, 'add', { rd: 6, rs1: 5 }));
  assert.deepEqual(stalliDi(r), [['dato', 1, 0]]);
  assert.equal(m.contatori.cicli, 8);
});

test('x0 non crea dipendenze', () => {
  const m = creaTempi(cfg({ forwarding: false }));
  m.osserva(ev(0, 'addi'));
  const r = m.osserva(ev(1, 'add', { rd: 6, rs1: 0 }));
  assert.deepEqual(stalliDi(r), []);
  assert.equal(m.contatori.cicli, 6);
});

// Branch in A=PC0 con destinazione pcDopo: l'istruzione successiva parte da lì
function ramo(salti: ConfigTempi['salti'], m: 'beq' | 'jal' | 'jalr', imm: number, preso: boolean) {
  const mod = creaTempi(cfg({ salti }));
  const A = PC0;
  const dest = preso ? A + imm : A + 4;
  mod.osserva(ev(0, m, { pc: A, imm, pcDopo: dest }));
  mod.osserva(ev(1, 'addi', { pc: dest }));
  return mod;
}

test('branch nonPreso: preso costa 2 cicli, non preso è gratis', () => {
  const preso = ramo('nonPreso', 'beq', 8, true);
  assert.deepEqual(stalliDi(preso.righe[1]), [['salto', 2, 0]]);
  assert.equal(preso.contatori.cicli, 8);
  assert.equal(ramo('nonPreso', 'beq', 8, false).contatori.cicli, 6);
});

test('branch btfn: indietro preso costa 1 ciclo, indietro non preso e avanti preso costano 2', () => {
  assert.equal(ramo('btfn', 'beq', -8, true).contatori.cicli, 7);
  assert.equal(ramo('btfn', 'beq', -8, false).contatori.cicli, 8);
  assert.equal(ramo('btfn', 'beq', 8, true).contatori.cicli, 8);
  assert.equal(ramo('btfn', 'beq', 8, false).contatori.cicli, 6);
});

test('salti incondizionati: jal costa 1 ciclo (destinazione in ID), jalr 2 (a fine EX)', () => {
  const j = ramo('btfn', 'jal', 8, true);
  assert.deepEqual(stalliDi(j.righe[1]), [['salto', 1, 0]]);
  assert.equal(j.contatori.cicli, 7);
  assert.equal(ramo('btfn', 'jalr', 8, true).contatori.cicli, 8);
  assert.equal(j.contatori.salti, 1);
});

// Ciclo di 10 iterazioni: alu in A, poi il salto in B = A+4 verso A (imm -4). Le prime 9 volte è preso.
// Dopo il ciclo, un'istruzione in fondo: 21 istruzioni in tutto.
function ciclo(salti: ConfigTempi['salti']) {
  const m = creaTempi(cfg({ salti }));
  const A = PC0, B = PC0 + 4;
  let n = 0;
  for (let i = 0; i < 10; i++) {
    const preso = i < 9;
    m.osserva(ev(n++, 'addi', { pc: A, pcDopo: B }));
    m.osserva(ev(n++, 'beq', { pc: B, imm: -4, pcDopo: preso ? A : B + 4 }));
  }
  m.osserva(ev(n, 'addi', { pc: B + 4 }));
  return m;
}

test('ciclo di 10 iterazioni: nonPreso 43 cicli, 9 salti sbagliati', () => {
  // 21 istruzioni + 4 + 9 salti presi × 2 cicli
  const m = ciclo('nonPreso');
  assert.equal(m.contatori.cicli, 43);
  assert.equal(m.contatori.salti, 10);
  assert.equal(m.contatori.saltiSbagliati, 9);
});

test('ciclo di 10 iterazioni: btfn 36 cicli, solo l uscita sbaglia', () => {
  // 9 salti indietro presi costano 1 ciclo ciascuno, l'uscita costa 2
  const m = ciclo('btfn');
  assert.equal(m.contatori.cicli, 36);
  assert.equal(m.contatori.saltiSbagliati, 1);
});

test('ciclo di 10 iterazioni: duebit 29 cicli (il BTB evita il ciclo dopo la prima iterazione)', () => {
  // Prima iterazione: contatore 1 = non preso, il salto preso costa 2. Poi contatore 2 e BTB pieno: 0 cicli.
  // L'uscita: contatore 3 predice preso, cade fuori, costa 2.
  const m = ciclo('duebit');
  assert.equal(m.contatori.cicli, 29);
  assert.equal(m.contatori.saltiSbagliati, 2);
  assert.equal(m.contatori.stalli.salto, 4);
});

test('divisione: 16 cicli di EX, l istruzione dietro resta in ID', () => {
  const m = creaTempi(cfg());
  const d = m.osserva(ev(0, 'divu', { rd: 5, rs1: 1, rs2: 2 }));
  assert.deepEqual(stalliDi(d), [['unita', 15, 0]]);
  assert.equal(m.contatori.cicli, 20);
  const r = m.osserva(ev(1, 'addi'));
  assert.deepEqual(r.fasi.ID, [3, 18]);
  assert.equal(m.contatori.cicli, 21);
});

test('moltiplicazione: cicliMul = 3 cicli di EX', () => {
  const m = creaTempi(cfg());
  m.osserva(ev(0, 'mul', { rd: 5, rs1: 1, rs2: 2 }));
  assert.equal(m.contatori.cicli, 7);
  assert.equal(m.contatori.stalli.unita, 2);
});

test('miss della cache istruzioni: IF dura penalitaMiss cicli in più', () => {
  const m = creaTempi(cfg({ istruzioni: CONFIG_TEMPI.istruzioni }));
  const r0 = m.osserva(ev(0, 'addi'));
  assert.deepEqual(stalliDi(r0), [['cacheIstr', 20, null]]);
  assert.equal(m.contatori.cicli, 25);
  // Stessa linea di 16 byte: hit, nessun costo
  m.osserva(ev(1, 'addi'));
  assert.equal(m.contatori.cicli, 26);
  assert.equal(m.cacheI.miss.obbligato, 1);
  assert.equal(m.cacheI.hit, 1);
});

test('miss della cache dati: MEM dura penalitaMiss cicli in più, il secondo accesso alla linea è hit', () => {
  const m = creaTempi(cfg({ dati: CONFIG_TEMPI.dati }));
  const mem = (ind: number) => ({ ind, fisico: ind, dim: 4 as const, scrive: false, prima: 0, dopo: 0 });
  const r0 = m.osserva(ev(0, 'lw', { rd: 5, mem: mem(PC0 + 0x1000) }));
  assert.deepEqual(stalliDi(r0), [['cacheDati', 20, null]]);
  assert.equal(m.contatori.cicli, 25);
  m.osserva(ev(1, 'lw', { rd: 6, mem: mem(PC0 + 0x1004) }));
  assert.equal(m.contatori.cicli, 26);
  assert.equal(m.cacheD.hit, 1);
});

test('MMIO salta la cache dati: nessun conteggio', () => {
  const m = creaTempi(cfg({ dati: CONFIG_TEMPI.dati }));
  m.osserva(ev(0, 'sw', { mem: { ind: 0x1000_0000, fisico: 0x1000_0000, dim: 4, scrive: true, prima: 0, dopo: 0 } }));
  assert.equal(m.cacheD.accessi, 0);
  assert.equal(m.contatori.cicli, 5);
});

test('trap: la successiva riparte dopo il WB, 4 cicli di stallo (causa trap)', () => {
  const m = creaTempi(cfg());
  m.osserva(ev(0, 'ecall', { trap: { causa: 8, valore: 0 } }));
  const r = m.osserva(ev(1, 'addi'));
  assert.deepEqual(r.fasi.IF, [6, 6]);
  assert.deepEqual(stalliDi(r), [['trap', 4, 0]]);
  assert.equal(m.contatori.cicli, 10);
});

test('mret svuota la pipeline come un trap', () => {
  const m = creaTempi(cfg());
  m.osserva(ev(0, 'mret'));
  const r = m.osserva(ev(1, 'addi'));
  assert.deepEqual(stalliDi(r), [['trap', 4, 0]]);
  assert.equal(m.contatori.cicli, 10);
});

test('righe: restano solo le ultime 64, contatori completi', () => {
  const m = creaTempi(cfg());
  for (let n = 0; n < 100; n++) m.osserva(ev(n, 'addi'));
  assert.equal(m.righe.length, 64);
  assert.equal(m.righe[63].n, 99);
  assert.equal(m.contatori.istruzioni, 100);
});

// ── Proprietà su tracce casuali ──

function lcg(seme: number) {
  let s = seme >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const MNEMONICI: Mnemonico[] = ['add', 'addi', 'lw', 'lb', 'sw', 'sb', 'mul', 'divu', 'rem', 'beq', 'bne',
  'blt', 'bgeu', 'jal', 'jalr', 'ecall', 'mret', 'csrrw', 'lui', 'sfence.vma'];
const SALTI_CON_PC = ['beq', 'bne', 'blt', 'bgeu', 'jal', 'jalr'];

function traccia(rnd: () => number, N: number): Evento[] {
  const out: Evento[] = [];
  let pc = PC0;
  for (let n = 0; n < N; n++) {
    const m = MNEMONICI[Math.floor(rnd() * MNEMONICI.length)];
    const rd = rnd() < 0.2 ? 0 : 1 + Math.floor(rnd() * 6);
    const rs1 = Math.floor(rnd() * 7);
    const rs2 = Math.floor(rnd() * 7);
    const imm = Math.floor(rnd() * 11) * 4 - 20;
    const salto = SALTI_CON_PC.includes(m) && rnd() < 0.5;
    const pcDopo = salto ? pc + 4 * (1 + Math.floor(rnd() * 8)) : pc + 4;
    const indirizzo = RAM_BASE + 4 * Math.floor(rnd() * 1024);
    const accede = m === 'lw' || m === 'lb' || m === 'sw' || m === 'sb';
    const mem = accede
      ? { ind: indirizzo, fisico: rnd() < 0.05 ? 0x1000_0000 : indirizzo, dim: (m === 'lb' || m === 'sb' ? 1 : 4) as 1 | 4,
        scrive: m === 'sw' || m === 'sb', prima: 0, dopo: 0 }
      : null;
    const trap = m === 'ecall' ? { causa: 8, valore: 0 } : rnd() < 0.03 ? { causa: 4, valore: pc } : null;
    out.push(ev(n, m, { rd: m === 'sw' || m === 'sb' || m === 'beq' || m === 'bne' || m === 'blt' || m === 'bgeu' ? 0 : rd,
      rs1, rs2, imm, pc, pcDopo, mem, trap }));
    pc = pcDopo;
  }
  return out;
}

const COMBINAZIONI: ConfigTempi[] = [];
for (const forwarding of [true, false])
  for (const salti of ['nonPreso', 'btfn', 'duebit'] as const)
    for (const politica of ['lru', 'fifo', 'casuale'] as const)
      for (const scrittura of ['back', 'through'] as const)
        for (const attivaI of [true, false]) {
          COMBINAZIONI.push({
            ...CONFIG_TEMPI, forwarding, salti, penalitaMiss: 3, cicliDiv: 5, cicliMul: 2,
            istruzioni: { attiva: attivaI, dimensione: 32, linea: 16, vie: 1, politica, scrittura },
            dati: { attiva: true, dimensione: 64, linea: 16, vie: 2, politica, scrittura },
          });
        }

test('proprietà su tracce casuali: identità dei cicli, fasi ordinate, nessuna sovrapposizione', () => {
  let seme = 1;
  for (const c of COMBINAZIONI) {
    for (let t = 0; t < 100; t++) {
      const rnd = lcg(seme++);
      const N = 120;
      const tr = traccia(rnd, N);
      const m = creaTempi(c);
      let precedente: RigaPipeline | null = null;
      let WBPrecedente = 4;
      for (const e of tr) {
        const r = m.osserva(e);
        const W = r.fasi.WB[0];
        for (let i = 0; i < FASI.length; i++) {
          const [primo, ultimo] = r.fasi[FASI[i]];
          assert.ok(primo <= ultimo, `fase ${FASI[i]} vuota o invertita`);
          if (i + 1 < FASI.length) assert.equal(ultimo + 1, r.fasi[FASI[i + 1]][0], `fasi non contigue dopo ${FASI[i]}`);
          if (precedente) assert.ok(primo > precedente.fasi[FASI[i]][1], `due istruzioni in ${FASI[i]}`);
        }
        // Ogni ciclo di ritardo del WB è attribuito esattamente agli stalli di questa istruzione
        assert.equal(somma(r), W - WBPrecedente - 1, `stalli di ${r.n} diversi dal ritardo del WB`);
        WBPrecedente = W;
        precedente = r;
      }
      assert.equal(m.contatori.cicli, N + 4 + totaleStalli(m.contatori.stalli), 'identità cicli = istruzioni + 4 + stalli');
      assert.equal(accessi(m.cacheI), m.cacheI.accessi, 'hit + miss = accessi (istruzioni)');
      assert.equal(accessi(m.cacheD), m.cacheD.accessi, 'hit + miss = accessi (dati)');
    }
  }
});

test('l evento non viene mai modificato: gli oggetti sono congelati', () => {
  const tr = traccia(lcg(7), 50);
  const m = creaTempi(cfg({ dati: CONFIG_TEMPI.dati, istruzioni: CONFIG_TEMPI.istruzioni }));
  for (const e of tr) m.osserva(e); // in modalità strict una scrittura su un oggetto congelato lancia errore
  assert.ok(Object.isFrozen(tr[0]));
  assert.ok(Object.isFrozen(tr[0].istr));
});
