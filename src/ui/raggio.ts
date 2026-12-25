// Il raggio: la luce che attraversa le lastre. Una riga di sorgente si apre in nodi, istruzioni IR e istruzioni macchina.
export type Fascia = { r: DOMRect; pannello: DOMRect };
const NS = 'http://www.w3.org/2000/svg';

/** `tappe[k]` sono le righe illuminate nella lastra k. Quelle fuori vista vengono schiacciate sul bordo, così si capisce che proseguono. */
export function disegnaRaggio(svg: SVGSVGElement, tappe: Fascia[][]): void {
  const o = svg.getBoundingClientRect(), nuovi: SVGPathElement[] = [];
  const stringi = (f: Fascia) => {
    const min = f.pannello.top + 34, max = f.pannello.bottom;
    const a = Math.min(max, Math.max(min, f.r.top)), b = Math.min(max, Math.max(min, f.r.bottom));
    return { a: a - o.top, b: Math.max(b, a + 2) - o.top };
  };
  for (let k = 0; k + 1 < tappe.length; k++) {
    const da = tappe[k]!, verso = tappe[k + 1]!;
    if (!da.length || !verso.length) continue;
    const s = da.map(stringi), alto = Math.min(...s.map(x => x.a)), basso = Math.max(...s.map(x => x.b));
    const x0 = da[0]!.pannello.right - o.left, x1 = verso[0]!.pannello.left - o.left, m = (x0 + x1) / 2;
    verso.forEach((v, n) => {
      const t = stringi(v), h = (basso - alto) / verso.length, ya = alto + h * n, yb = ya + h;
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', `M${x0} ${ya}C${m} ${ya} ${m} ${t.a} ${x1} ${t.a}L${x1} ${t.b}C${m} ${t.b} ${m} ${yb} ${x0} ${yb}Z`);
      nuovi.push(p);
    });
  }
  svg.replaceChildren(...nuovi);
}
