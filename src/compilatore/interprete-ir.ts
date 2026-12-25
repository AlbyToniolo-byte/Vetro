// Interprete dell'IR: il riferimento con cui si confronta ogni ottimizzazione.
// La semantica è riscritta qui, senza importare ottimizza.ts: così un errore condiviso non passa inosservato.
import type { Blocco, FunzioneIR, ModuloIR, OpIR, Operando } from '../contratti/ir.ts';

export interface Esito {
  uscita: string;     // testo prodotto dalle stampe
  codice: number;     // argomento di esci, oppure valore restituito da main; -1 se l'esecuzione non è finita
  istruzioni: number; // passi eseguiti: ogni istruzione e ogni terminatore contano uno
  stato: 'finito' | 'troppi passi' | 'errore';
}

const MEMORIA = 1 << 18;   // 256 KiB: bastano ai programmi di prova e tengono leggero il generatore casuale
const INIZIO_DATI = 0x100; // l'indirizzo 0 è NULL: sotto questa soglia ogni accesso è un errore

const align = (x: number, a: number): number => Math.ceil(x / a) * a;

/** Accesso fuori dalla memoria, chiamata a funzione ignota, sistema non supportata: l'esecuzione finisce in «errore». */
class Guasto extends Error {}

function binario(op: OpIR, x: number, y: number): number {
  const a = x | 0, b = y | 0, ua = a >>> 0, ub = b >>> 0;
  switch (op) {
    case 'add': return (a + b) | 0;
    case 'sub': return (a - b) | 0;
    case 'mul': return Math.imul(a, b);
    case 'div': return b === 0 ? -1 : Math.trunc(a / b) | 0;
    case 'rem': return b === 0 ? a : (a % b) | 0;
    case 'and': return a & b;
    case 'or': return a | b;
    case 'xor': return a ^ b;
    case 'shl': return a << (b & 31);
    case 'sar': return a >> (b & 31);
    case 'lt': return +(a < b);
    case 'le': return +(a <= b);
    case 'gt': return +(a > b);
    case 'ge': return +(a >= b);
    case 'ltu': return +(ua < ub);
    case 'leu': return +(ua <= ub);
    case 'gtu': return +(ua > ub);
    case 'geu': return +(ua >= ub);
    case 'eq': return +(a === b);
    case 'ne': return +(a !== b);
  }
}

/**
 * Esegue da main. Memoria piatta little endian: prima i dati globali (con i puntatori risolti), poi lo stack
 * dei frame, ciascuno con i suoi slot azzerati e i suoi registri virtuali. Le chiamate non ricorrono sullo
 * stack di JavaScript: così una ricorsione profonda dà «errore» e non fa crollare il processo.
 */
export function eseguiIR(m: ModuloIR, opz: { maxPassi?: number; ingresso?: string } = {}): Esito {
  const maxPassi = opz.maxPassi ?? 10_000_000;
  const ingresso = opz.ingresso ?? '';
  const mem = new Uint8Array(MEMORIA);
  const vista = new DataView(mem.buffer);
  let uscita = '', passi = 0, posIngresso = 0;
  try {
    // Dati globali: ognuno al proprio allineamento; i puntatori si scrivono dopo, quando si conoscono tutti gli indirizzi.
    const globali = new Map<string, number>();
    let fine = INIZIO_DATI;
    for (const d of m.dati) {
      fine = align(fine, Math.max(1, d.allin));
      globali.set(d.nome, fine);
      if (fine + d.dim > MEMORIA) throw new Guasto();
      if (d.byte) mem.set(d.byte, fine);
      fine += d.dim;
    }
    for (const d of m.dati) for (const p of d.puntatori) {
      const dove = globali.get(p.nome);
      if (dove === undefined) throw new Error(`dato ignoto ${p.nome}`);
      vista.setUint32(globali.get(d.nome)! + p.offset, dove, true);
    }

    const funzioni = new Map<string, FunzioneIR>(m.funzioni.map((f): [string, FunzioneIR] => [f.nome, f]));
    const mappe = new Map<FunzioneIR, Map<number, Blocco>>();
    const blocco = (f: FunzioneIR, id: number): Blocco => {
      let mappa = mappe.get(f);
      if (!mappa) { mappa = new Map<number, Blocco>(f.blocchi.map((b): [number, Blocco] => [b.id, b])); mappe.set(f, mappa); }
      const b = mappa.get(id);
      if (!b) throw new Error(`blocco ${id} assente in ${f.nome}`);
      return b;
    };

    interface Attivazione { f: FunzioneIR; vr: Int32Array; slot: number[]; blocco: Blocco; pos: number; spPrima: number; ritorno: number | null }
    let sp = align(fine, 16);
    // Un frame nuovo: gli slot stanno in fila con il loro allineamento; i registri virtuali partono da 0.
    const apri = (f: FunzioneIR, args: number[], ritorno: number | null): Attivazione => {
      const spPrima = sp, base = align(sp, 16);
      const slot: number[] = [];
      let p = base;
      for (const s of f.slot) { p = align(p, Math.max(1, s.allin)); slot.push(p); p += s.dim; }
      if (p > MEMORIA) throw new Guasto();
      mem.fill(0, base, p);
      sp = p;
      const vr = new Int32Array(f.nVreg);
      f.parametri.forEach((v, i) => { vr[v] = args[i] ?? 0; });
      return { f, vr, slot, blocco: f.blocchi[0]!, pos: 0, spPrima, ritorno };
    };

    // Indirizzo valido per un accesso di n byte: sotto INIZIO_DATI o oltre la memoria è un errore.
    const indirizzo = (p: number, n: number): number => {
      if (p < INIZIO_DATI || p + n > MEMORIA) throw new Guasto();
      return p;
    };
    const val = (o: Operando, a: Attivazione): number => (o.k === 'c' ? o.c | 0 : (a.vr[o.v] ?? 0));

    const principale = funzioni.get('main');
    if (!principale) return { uscita, codice: -1, istruzioni: 0, stato: 'errore' };
    const pila: Attivazione[] = [apri(principale, [], null)];
    for (;;) {
      const a = pila[pila.length - 1]!;
      if (passi >= maxPassi) return { uscita, codice: -1, istruzioni: passi, stato: 'troppi passi' };
      passi++;
      if (a.pos < a.blocco.istr.length) {
        const i = a.blocco.istr[a.pos++]!;
        switch (i.k) {
          case 'bin': a.vr[i.dst] = binario(i.op, val(i.a, a), val(i.b, a)); break;
          case 'copia': a.vr[i.dst] = val(i.a, a); break;
          case 'carica': {
            const p = indirizzo((val(i.base, a) + i.offset) >>> 0, i.dim);
            a.vr[i.dst] = i.dim === 4 ? vista.getInt32(p, true) : mem[p]!;
            break;
          }
          case 'salva': {
            const p = indirizzo((val(i.base, a) + i.offset) >>> 0, i.dim);
            const v = val(i.val, a);
            if (i.dim === 4) vista.setInt32(p, v, true); else mem[p] = v & 255;
            break;
          }
          case 'indLocale': a.vr[i.dst] = a.slot[i.slot]!; break;
          case 'indGlobale': {
            const g = globali.get(i.nome);
            if (g === undefined) throw new Error(`dato ignoto ${i.nome}`);
            a.vr[i.dst] = g;
            break;
          }
          case 'chiama': {
            const f = funzioni.get(i.nome);
            if (!f) throw new Guasto();
            pila.push(apri(f, i.args.map(x => val(x, a)), i.dst));
            break;
          }
          case 'sistema': {
            const v = i.args.map(x => val(x, a));
            let r = 0;
            switch (i.numero) {
              case 1: return { uscita, codice: v[0] ?? 0, istruzioni: passi, stato: 'finito' };
              case 2: uscita += String(v[0] ?? 0); break;
              case 3: uscita += String.fromCharCode((v[0] ?? 0) & 255); break;
              case 4:
                for (let p = (v[0] ?? 0) >>> 0; ; p++) {
                  const c = mem[indirizzo(p, 1)]!;
                  if (c === 0) break;
                  uscita += String.fromCharCode(c);
                }
                break;
              case 5: r = posIngresso < ingresso.length ? ingresso.charCodeAt(posIngresso++) & 255 : -1; break;
              default: throw new Guasto();
            }
            if (i.dst !== null) a.vr[i.dst] = r;
            break;
          }
        }
        continue;
      }
      const x = a.blocco.fine;
      if (x.k === 'salta') {
        a.blocco = blocco(a.f, x.a);
        a.pos = 0;
      } else if (x.k === 'ramifica') {
        a.blocco = blocco(a.f, binario(x.op, val(x.a, a), val(x.b, a)) !== 0 ? x.vero : x.falso);
        a.pos = 0;
      } else {
        // ritorna: il frame si chiude e il valore va nel registro della chiamata, se c'è.
        const v = x.val ? val(x.val, a) : 0;
        pila.pop();
        sp = a.spPrima;
        if (pila.length === 0) return { uscita, codice: v, istruzioni: passi, stato: 'finito' };
        if (a.ritorno !== null) pila[pila.length - 1]!.vr[a.ritorno] = v;
      }
    }
  } catch (e) {
    if (e instanceof Guasto) return { uscita, codice: -1, istruzioni: passi, stato: 'errore' };
    throw e; // un errore non previsto è un bug dell'IR o dell'interprete: non va nascosto
  }
}
