// Analisi del flusso condivise da ottimizzatore e allocatore dei registri.
import type { Blocco, FineIR, FunzioneIR, IstrIR, Operando, Vreg } from '../contratti/ir.ts';

export const successori = (f: FineIR): number[] => (f.k === 'salta' ? [f.a] : f.k === 'ramifica' ? [f.vero, f.falso] : []);

export function operandi(i: IstrIR | FineIR): Operando[] {
  switch (i.k) {
    case 'bin': case 'ramifica': return [i.a, i.b];
    case 'copia': return [i.a];
    case 'carica': return [i.base];
    case 'salva': return [i.base, i.val];
    case 'chiama': case 'sistema': return i.args;
    case 'ritorna': return i.val ? [i.val] : [];
    default: return [];
  }
}
/** Copia dell'istruzione con ogni operando passato per f. */
export function conOperandi<T extends IstrIR | FineIR>(i: T, f: (o: Operando) => Operando): T;
export function conOperandi(i: IstrIR | FineIR, f: (o: Operando) => Operando): IstrIR | FineIR {
  switch (i.k) {
    case 'bin': case 'ramifica': return { ...i, a: f(i.a), b: f(i.b) };
    case 'copia': return { ...i, a: f(i.a) };
    case 'carica': return { ...i, base: f(i.base) };
    case 'salva': return { ...i, base: f(i.base), val: f(i.val) };
    case 'chiama': case 'sistema': return { ...i, args: i.args.map(f) };
    case 'ritorna': return i.val ? { ...i, val: f(i.val) } : i;
    default: return i;
  }
}
export const usi = (i: IstrIR | FineIR): Vreg[] => operandi(i).flatMap(o => (o.k === 'v' ? [o.v] : []));
export const definito = (i: IstrIR): Vreg | null => (i.k === 'salva' ? null : i.dst);

/** Vivi in uscita da ogni blocco: equazioni all'indietro, ripetute fino al punto fisso. */
export function viviInUscita(f: FunzioneIR): Map<number, Set<Vreg>> {
  const usa = new Map<number, Set<Vreg>>(), def = new Map<number, Set<Vreg>>(), entra = new Map<number, Set<Vreg>>(), esce = new Map<number, Set<Vreg>>();
  for (const b of f.blocchi) {
    const u = new Set<Vreg>(), d = new Set<Vreg>();
    for (const i of b.istr) { for (const v of usi(i)) if (!d.has(v)) u.add(v); const x = definito(i); if (x !== null) d.add(x); }
    for (const v of usi(b.fine)) if (!d.has(v)) u.add(v);
    usa.set(b.id, u); def.set(b.id, d); entra.set(b.id, new Set(u)); esce.set(b.id, new Set());
  }
  for (let cambiato = true; cambiato;) {
    cambiato = false;
    for (let n = f.blocchi.length - 1; n >= 0; n--) {
      const b = f.blocchi[n]!, out = esce.get(b.id)!, inn = entra.get(b.id)!, d = def.get(b.id)!;
      for (const s of successori(b.fine)) for (const v of entra.get(s)!) if (!out.has(v)) {
        out.add(v);
        if (!d.has(v) && !inn.has(v)) { inn.add(v); cambiato = true; }
      }
    }
  }
  return esce;
}

/** Visita all'indietro di un blocco: chiama `f` con i vivi DOPO ogni istruzione. */
export function allIndietro(b: Blocco, uscita: Set<Vreg>, f: (i: IstrIR, dopo: Set<Vreg>) => void): Set<Vreg> {
  const vivi = new Set(uscita);
  for (const v of usi(b.fine)) vivi.add(v);
  for (let n = b.istr.length - 1; n >= 0; n--) {
    const i = b.istr[n]!; f(i, vivi);
    const d = definito(i); if (d !== null) vivi.delete(d);
    for (const v of usi(i)) vivi.add(v);
  }
  return vivi;
}
