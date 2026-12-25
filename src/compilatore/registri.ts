// Allocazione dei registri per colorazione del grafo di interferenza (Chaitin-Briggs, senza riscrittura:
// chi non trova colore resta nel frame e il generatore lo carica in t0-t2 quando serve).
import type { FunzioneIR, Vreg } from '../contratti/ir.ts';
import { allIndietro, definito, successori, usi, viviInUscita } from './analisi.ts';

const A = [10, 11, 12, 13, 14, 15, 16, 17], T = [28, 29, 30, 31], S = [8, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27];
export const SALVATI = new Set(S);
// Prima i registri che non costano nulla, poi quelli da salvare nel prologo.
const ORDINE = [...T, ...[...A].reverse(), ...S];
const PERSI_CHIAMATA = [...A, ...T];

/** Registro fisico per ogni vreg che ne ha ottenuto uno. */
export function assegnaRegistri(f: FunzioneIR): Map<Vreg, number> {
  const vicini: Set<Vreg>[] = Array.from({ length: f.nVreg }, () => new Set());
  const vietati: Set<number>[] = Array.from({ length: f.nVreg }, () => new Set());
  const gradite: number[][] = Array.from({ length: f.nVreg }, () => []); // registri fisici che eviterebbero una mv
  const amici: Vreg[][] = Array.from({ length: f.nVreg }, () => []);     // vreg legati da una copia
  const costo = new Float64Array(f.nVreg);
  const presenti = new Set<Vreg>(f.parametri);
  const interferisce = (a: Vreg, b: Vreg) => { if (a !== b) { vicini[a]!.add(b); vicini[b]!.add(a); } };

  const peso = pesoDeiBlocchi(f), uscite = viviInUscita(f);
  for (const b of f.blocchi) {
    const w = peso.get(b.id)!;
    const conta = (v: Vreg) => { presenti.add(v); costo[v]! += w; };
    usi(b.fine).forEach(conta);
    if (b.fine.k === 'ritorna' && b.fine.val?.k === 'v') gradite[b.fine.val.v]!.push(10);
    const inizio = allIndietro(b, uscite.get(b.id)!, (i, dopo) => {
      usi(i).forEach(conta);
      const d = definito(i);
      if (d !== null) {
        conta(d);
        // Anche una definizione morta scrive il registro: interferisce con tutto ciò che è vivo dopo.
        // La sorgente di una copia fa eccezione: possono condividere il registro, e la copia sparisce.
        for (const v of dopo) if (!(i.k === 'copia' && i.a.k === 'v' && i.a.v === v)) interferisce(d, v);
        if (i.k === 'copia' && i.a.k === 'v') { amici[d]!.push(i.a.v); amici[i.a.v]!.push(d); }
      }
      if (i.k === 'chiama' || i.k === 'sistema') {
        const persi = i.k === 'chiama' ? PERSI_CHIAMATA : [10, 17, ...i.args.map((_, n) => 10 + n)];
        for (const v of dopo) if (v !== d) persi.forEach(r => vietati[v]!.add(r));
        i.args.forEach((o, n) => { if (o.k === 'v') gradite[o.v]!.push(10 + n); });
        if (d !== null) gradite[d]!.push(10);
      }
    });
    if (b === f.blocchi[0]) {
      // I parametri nascono tutti insieme all'ingresso.
      const tutti = [...new Set([...inizio, ...f.parametri])];
      for (const p of f.parametri) for (const v of tutti) interferisce(p, v);
      f.parametri.forEach((p, n) => gradite[p]!.push(10 + n));
    }
  }

  // Semplificazione: si tolgono prima i nodi con meno vicini dei colori; se non ce ne sono, il meno costoso per vicino.
  const K = ORDINE.length, grado = vicini.map(v => v.size), resto = new Set(presenti), pila: Vreg[] = [];
  while (resto.size) {
    let scelto = -1, minimo = Infinity;
    for (const v of resto) {
      if (grado[v]! + vietati[v]!.size < K) { scelto = v; break; }
      const r = costo[v]! / (grado[v]! + 1);
      if (r < minimo) { minimo = r; scelto = v; }
    }
    resto.delete(scelto); pila.push(scelto);
    for (const v of vicini[scelto]!) grado[v]!--;
  }
  const colore = new Map<Vreg, number>();
  while (pila.length) {
    const v = pila.pop()!, presi = new Set(vietati[v]);
    for (const u of vicini[v]!) { const c = colore.get(u); if (c !== undefined) presi.add(c); }
    const candidati = [...amici[v]!.flatMap(u => colore.get(u) ?? []), ...gradite[v]!, ...ORDINE];
    const c = candidati.find(r => !presi.has(r));
    if (c !== undefined) colore.set(v, c);
  }
  return colore;
}

/** 10 per ogni ciclo che contiene il blocco. Un ciclo è un arco all'indietro nell'ordine di emissione: basta come stima. */
function pesoDeiBlocchi(f: FunzioneIR): Map<number, number> {
  const posto = new Map(f.blocchi.map((b, n) => [b.id, n])), w = f.blocchi.map(() => 1);
  f.blocchi.forEach((b, n) => { for (const s of successori(b.fine)) { const p = posto.get(s)!; if (p <= n) for (let k = p; k <= n; k++) w[k] = Math.min(w[k]! * 10, 1e6); } });
  return new Map(f.blocchi.map((b, n) => [b.id, w[n]!]));
}
