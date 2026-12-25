// Modello dei tempi: per ogni Evento calcola in quali cicli l'istruzione occupa IF, ID, EX, MEM e WB.
// Non tocca la macchina: legge l'Evento (congelato) e ricorda solo lo stato della pipeline.
//
// Idea di fondo: una fase lascia l'istruzione solo quando la successiva si è liberata (blocco a catena).
// Quindi l'istruzione entra in una fase appena la precedente l'ha lasciata. Il tempo si allunga solo per:
// lavoro più lungo della fase (miss, mul/div), dati non ancora pronti (stalli in ID), prelievo svuotato
// da un salto sbagliato o da un trap.

import { CONFIG_TEMPI } from '../contratti/tempi.ts';
import type { CausaStallo, ConfigTempi, Contatori, ModelloTempi, RigaPipeline } from '../contratti/tempi.ts';
import { RAM_BASE } from '../contratti/macchina.ts';
import type { Evento } from '../contratti/macchina.ts';
import { Cache } from './cache.ts';

const RIGHE_MAX = 64;
const VOCI_PREDITTORE = 64; // contatori a 2 bit e BTB, indicizzati da (pc >> 2) & 63

// Registri letti in ID. Una store legge anche il dato da scrivere già in ID: nella pipeline reale
// servirebbe solo in MEM, ma trattarlo come gli altri operandi è una semplificazione voluta.
const LEGGE_RS1 = new Set<string>(['jalr', 'lb', 'lh', 'lw', 'lbu', 'lhu', 'sb', 'sh', 'sw',
  'beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'addi', 'slti', 'sltiu', 'xori', 'ori', 'andi',
  'slli', 'srli', 'srai', 'add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and',
  'mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu', 'csrrw', 'csrrs', 'csrrc', 'sfence.vma']);
const LEGGE_RS2 = new Set<string>(['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'sb', 'sh', 'sw',
  'add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and',
  'mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu', 'sfence.vma']);
const CARICA = new Set<string>(['lb', 'lh', 'lw', 'lbu', 'lhu']);
const RAMO = new Set<string>(['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu']);

export function creaTempi(c: ConfigTempi = CONFIG_TEMPI): ModelloTempi {
  const cacheI = new Cache(c.istruzioni);
  const cacheD = new Cache(c.dati);
  const contatori: Contatori = {
    istruzioni: 0, cicli: 0,
    stalli: { dato: 0, loadUso: 0, salto: 0, cacheIstr: 0, cacheDati: 0, unita: 0, trap: 0 },
    salti: 0, saltiSbagliati: 0,
  };
  const righe: RigaPipeline[] = [];

  // Fine dell'istruzione precedente in ogni fase. lWB parte da 4: la prima istruzione senza ritardi
  // esce dal WB al ciclo 5, e il ritardo del primo WB risulta quello giusto.
  let lIF = 0, lID = 0, lEX = 0, lMEM = 0, lWB = 4;
  // Prelievo imposto dal salto o dal trap precedente: la prossima IF non può iniziare prima di ripartenza.
  let ripartenza = 0, causaRip: CausaStallo = 'salto', daRip: number | null = null;
  // Per ogni registro (x0 escluso): ultimo produttore, ciclo entro cui il valore è leggibile in ID,
  // ciclo di WB del produttore, se il produttore è un load.
  const prodN = new Float64Array(32).fill(-1);
  const prodPronto = new Float64Array(32);
  const prodWB = new Float64Array(32);
  const prodCarico = new Uint8Array(32);
  // Predittore 'duebit': contatori a 2 bit (1 = debolmente non preso) e BTB a mappatura diretta.
  const contatoriBit = new Uint8Array(VOCI_PREDITTORE).fill(1);
  const btbPc = new Float64Array(VOCI_PREDITTORE).fill(-1);
  const btbDest = new Float64Array(VOCI_PREDITTORE).fill(-1);

  function osserva(e: Evento): RigaPipeline {
    const n = e.n;
    const m = e.istr.m;
    const carica = CARICA.has(m);

    // ── IF: il prelievo parte quando la precedente ha lasciato IF, o più tardi se un salto/trap l'ha imposto.
    const naturaleIF = lIF + 1;
    const inizioIF = Math.max(naturaleIF, ripartenza);
    const ritardoRip = Math.max(0, ripartenza - naturaleIF);
    // Miss della cache istruzioni: la linea va letta dalla RAM e IF dura penalitaMiss cicli in più.
    // Gli indirizzi sotto RAM_BASE non passano dalla cache.
    const ritardoI = e.pcFisico >= RAM_BASE ? c.penalitaMiss * cacheI.accedi(e.pcFisico, false).letture : 0;
    // IF non lascia l'istruzione finché ID non si è liberata
    const lvIF = Math.max(inizioIF + ritardoI, lID);

    // ── ID: legge gli operandi. Senza forwarding il produttore deve essere in WB: il banco scrive nella
    // prima metà del ciclo e legge nella seconda, quindi al ciclo del WB il valore è già leggibile.
    // Con forwarding basta che il valore esista: si prende dai latch EX/MEM e MEM/WB.
    const inizioID = lvIF + 1;
    const r1 = LEGGE_RS1.has(m) ? e.istr.rs1 : 0;
    // Lo stesso registro due volte conta come un solo operando
    const r2 = LEGGE_RS2.has(m) && e.istr.rs2 !== r1 ? e.istr.rs2 : 0;
    let finID = inizioID;
    let daDato: number | null = null;
    let caricaDato = false;
    for (let k = 0; k < 2; k++) {
      const r = k === 0 ? r1 : r2;
      // x0 non ha mai produttori; un registro mai scritto ha prodN = -1
      if (r === 0 || prodN[r] < 0) continue;
      // Lo stallo dipende dal produttore più lento: l'ULTIMO che ha scritto il registro
      if (prodPronto[r] > finID) { finID = prodPronto[r]; daDato = prodN[r]; caricaDato = prodCarico[r] === 1; }
    }
    const ritardoDato = finID - inizioID;
    const lvID = Math.max(finID, lEX); // ID non lascia l'istruzione finché EX non si è liberata

    const inoltri: RigaPipeline['inoltri'] = [];
    if (c.forwarding) {
      for (let k = 0; k < 2; k++) {
        const r = k === 0 ? r1 : r2;
        // Se il produttore è già in WB al momento della lettura, il valore viene dal banco: nessun inoltro
        if (r === 0 || prodN[r] < 0 || prodWB[r] <= lvID) continue;
        const p = prodN[r];
        // Dal produttore immediatamente precedente il valore esce da EX; altrimenti dal latch MEM/WB
        inoltri.push({ da: p, reg: r, percorso: n - p === 1 && prodCarico[r] === 0 ? 'EX-EX' : 'MEM-EX' });
      }
    }

    // ── EX: mul* occupa l'unità per cicliMul cicli, div*/rem* per cicliDiv; le istruzioni dietro restano ferme
    const inizioEX = lvID + 1;
    const lavoroEX = m.startsWith('mul') ? c.cicliMul : m.startsWith('div') || m.startsWith('rem') ? c.cicliDiv : 1;
    const ritardoU = lavoroEX - 1;
    const finEX = inizioEX + ritardoU;
    const lvEX = Math.max(finEX, lMEM);

    // ── MEM: accesso ai dati. Gli indirizzi MMIO (sotto RAM_BASE) saltano la cache.
    const inizioMEM = lvEX + 1;
    let ritardoD = 0;
    if (e.mem !== null && e.mem.fisico >= RAM_BASE) {
      const { fisico, dim, scrive } = e.mem;
      const L = cacheD.linea;
      let letture = 0, scritture = 0;
      // Un accesso che attraversa il confine di una linea tocca entrambe le linee
      for (let a = fisico - (fisico % L); a < fisico + dim; a += L) {
        const r = cacheD.accedi(a, scrive);
        letture += r.letture;
        scritture += r.scritture;
      }
      // Write-back: ogni linea letta o espulsa sporca ferma la pipeline.
      // Write-through: la scrittura va in RAM ma il buffer la assorbe, quindi non costa cicli.
      ritardoD = c.penalitaMiss * (letture + (c.dati.scrittura === 'back' ? scritture : 0));
    }
    const finMEM = inizioMEM + ritardoD;
    const lvMEM = Math.max(finMEM, lWB);

    // ── WB: un ciclo. W è anche il ciclo in cui un consumatore in ID legge il banco (seconda metà).
    const W = lvMEM + 1;

    // ── Svuotamento della pipeline e predizione dei salti
    let ripNuova = 0, causaNuova: CausaStallo = 'salto', daNuova: number | null = null;
    if (e.trap !== null || m === 'mret') {
      // Trap e mret svuotano la pipeline: il prelievo successivo riparte dopo il WB di questa istruzione
      ripNuova = W + 1;
      causaNuova = 'trap';
      daNuova = n;
    } else if (RAMO.has(m) || m === 'jal' || m === 'jalr') {
      contatori.salti++;
      const preso = e.pcDopo !== e.pc + 4;
      const idx = (e.pc >>> 2) & (VOCI_PREDITTORE - 1);
      const btbOk = btbPc[idx] === e.pc && btbDest[idx] === e.pcDopo;
      // costo: 0 = nessun ciclo perso; 1 = la destinazione si conosce in ID; 2 = si conosce solo a fine EX
      let costo: number;
      if (m === 'jal') costo = c.salti === 'duebit' && btbOk ? 0 : 1;   // destinazione diretta, nota in ID
      else if (m === 'jalr') costo = c.salti === 'duebit' && btbOk ? 0 : 2; // destinazione da registro, nota a fine EX
      else if (c.salti === 'nonPreso') costo = preso ? 2 : 0;
      else if (c.salti === 'btfn') {
        // Indietro = previsto preso: la destinazione si calcola in ID (1 ciclo). Avanti = non preso.
        // Sbagliare la predizione si scopre solo a fine EX: 2 cicli.
        costo = (e.istr.imm < 0) === preso ? (preso ? 1 : 0) : 2;
      } else {
        // Predizione dal contatore a 2 bit. Predetto preso e preso: 0 cicli se il BTB ha già la destinazione,
        // altrimenti 1 (la destinazione si calcola in ID).
        const previsto = contatoriBit[idx] >= 2;
        costo = previsto !== preso ? 2 : preso && !btbOk ? 1 : 0;
      }
      if (c.salti === 'duebit') {
        // I contatori si aggiornano solo sui branch: per jal/jalr la predizione è fissa
        if (RAMO.has(m)) {
          const v = contatoriBit[idx];
          contatoriBit[idx] = preso ? Math.min(3, v + 1) : Math.max(0, v - 1);
        }
        if (preso) { btbPc[idx] = e.pc; btbDest[idx] = e.pcDopo; }
      }
      if (costo === 2) contatori.saltiSbagliati++;
      if (costo > 0) {
        // La successiva riparte da IF dopo la decisione: ID (costo 1) o EX (costo 2)
        ripNuova = costo === 1 ? finID + 1 : finEX + 1;
        causaNuova = 'salto';
        daNuova = n;
      }
    }

    // ── Attribuzione dei cicli persi.
    // ritardo = quanto questo WB è in ritardo rispetto a (WB della precedente + 1). Ogni ciclo perso va a una
    // sola istruzione: quella il cui WB arriva tardi. Le istruzioni dietro non pagano di nuovo: il loro WB
    // segue quello della precedente senza ritardo. Così la somma degli stalli è sempre il numero di cicli extra.
    const ritardo = W - lWB - 1;
    const stalli: RigaPipeline['stalli'] = [];
    if (ritardo > 0) {
      let resto = ritardo;
      // Ordine di ripartizione: prima le cause a monte nella pipeline (prelievo, IF, ID, EX, MEM).
      // Ogni causa prende al massimo il proprio contributo grezzo, quindi cause sovrapposte non si contano due volte.
      const cause: [CausaStallo, number, number | null][] = [
        [causaRip, ritardoRip, daRip],
        ['cacheIstr', ritardoI, null],
        [caricaDato ? 'loadUso' : 'dato', ritardoDato, daDato],
        ['unita', ritardoU, n],
        ['cacheDati', ritardoD, null],
      ];
      for (const [causa, cicli, da] of cause) {
        const x = Math.min(cicli, resto);
        if (x > 0) { stalli.push({ causa, cicli: x, da }); contatori.stalli[causa] += x; resto -= x; }
      }
      // Ritardo rimasto senza causa riconosciuta: va a 'dato' così la somma degli stalli resta esatta
      if (resto > 0) { stalli.push({ causa: 'dato', cicli: resto, da: null }); contatori.stalli.dato += resto; }
    }

    const riga: RigaPipeline = {
      n, pc: e.pc, parola: e.istr.parola,
      fasi: {
        IF: [inizioIF, lvIF], ID: [inizioID, lvID], EX: [inizioEX, lvEX],
        MEM: [inizioMEM, lvMEM], WB: [W, W],
      },
      stalli, inoltri,
    };

    // Stato per l'istruzione successiva
    lIF = lvIF; lID = lvID; lEX = lvEX; lMEM = lvMEM; lWB = W;
    ripartenza = ripNuova; causaRip = causaNuova; daRip = daNuova;
    if (e.reg !== null) {
      const r = e.reg.n;
      prodN[r] = n;
      prodWB[r] = W;
      prodCarico[r] = carica ? 1 : 0;
      // Con forwarding il valore esiste da fine EX (ALU) o fine MEM (load); senza, solo dopo il WB
      prodPronto[r] = c.forwarding ? (carica ? finMEM : finEX) : W;
    }

    contatori.istruzioni++;
    contatori.cicli = W;
    righe.push(riga);
    if (righe.length > RIGHE_MAX) righe.shift();
    return riga;
  }

  return { osserva, righe, contatori, cacheI: cacheI.stato, cacheD: cacheD.stato };
}
