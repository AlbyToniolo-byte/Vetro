// Riduttore: da un programma che diverge trova uno più piccolo che diverge ancora nello stesso modo.
// Ogni passo è accettato solo se `fallisce` conferma il candidato: lui decide anche se il testo è ancora valido.

/** Delta debugging sulle righe: prova a togliere blocchi di righe sempre più piccoli. */
function riduciRighe(righe: string[], prova: (s: string) => boolean): string[] {
  let cur = righe, n = 2;
  while (cur.length >= 2) {
    const dimensione = Math.ceil(cur.length / n);
    let tolto = false;
    for (let i = 0; i < cur.length; i += dimensione) {
      const cand = [...cur.slice(0, i), ...cur.slice(i + dimensione)];
      if (cand.length > 0 && prova(cand.join('\n'))) { cur = cand; n = Math.max(n - 1, 2); tolto = true; break; }
    }
    if (!tolto) { if (n >= cur.length) break; n = Math.min(cur.length, n * 2); }
  }
  return cur;
}

/**
 * Toglie interi blocchi tra graffe: prima il blocco intero, poi solo le sue graffe (il corpo resta).
 * La seconda prova serve quando il corpo basta a mostrare la divergenza.
 */
function riduciBlocchi(righe: string[], prova: (s: string) => boolean): string[] {
  let cur = righe;
  for (let i = 0; i < cur.length; i++) {
    if (!/\{\s*$/.test(cur[i]!)) continue;
    let profondita = 0, fine = -1;
    for (let j = i; j < cur.length; j++) {
      for (const c of cur[j]!) { if (c === '{') profondita++; else if (c === '}') profondita--; }
      if (profondita === 0) { fine = j; break; }
    }
    if (fine < 0) continue;
    const intero = [...cur.slice(0, i), ...cur.slice(fine + 1)];
    if (prova(intero.join('\n'))) { cur = intero; i--; continue; }
    const senza = cur.filter((_, k) => k !== i && k !== fine);
    if (prova(senza.join('\n'))) { cur = senza; i--; }
  }
  return cur;
}

/** Semplificazioni testuali: un numero diventa 0 o 1, un gruppo tra tonde (senza tonde dentro) diventa 0. */
function semplifica(righe: string[], prova: (s: string) => boolean): string[] {
  let cur = righe;
  for (let i = 0; i < cur.length; i++) {
    for (const cerca of [/\b\d+\b/g, /\([^()]*\)/g]) {
      let m: RegExpExecArray | null;
      const r = cur[i]!;
      const pos: [number, number][] = [];
      cerca.lastIndex = 0;
      while ((m = cerca.exec(r)) !== null) pos.push([m.index, m.index + m[0].length]);
      // Dal fondo: sostituire non sposta le posizioni ancora da provare.
      for (const [a, b] of pos.reverse()) {
        const testo = cur[i]!;
        const sost = cerca.source.startsWith('\\b') ? ['0', '1'] : ['0'];
        for (const s of sost) {
          const nuovo = testo.slice(0, a) + s + testo.slice(b);
          if (nuovo === testo) continue;
          const cand = cur.map((x, k) => (k === i ? nuovo : x));
          if (prova(cand.join('\n'))) { cur = cand; break; }
        }
      }
    }
  }
  return cur;
}

/**
 * Riduce `sorgente` finché nessun passo più piccolo passa `fallisce`. Il budget limita le prove:
 * una divergenza vera basta che resti riconoscibile, non serve il minimo assoluto.
 */
export function riduci(sorgente: string, fallisce: (s: string) => boolean): string {
  let budget = 4000;
  const prova = (s: string): boolean => {
    if (budget <= 0) return false;
    budget--;
    return fallisce(s);
  };
  let cur = sorgente.split('\n');
  let cambiato = true;
  while (cambiato && budget > 0) {
    const prima = cur.join('\n');
    cur = riduciRighe(cur, prova);
    cur = riduciBlocchi(cur, prova);
    cur = semplifica(cur, prova);
    cambiato = cur.join('\n') !== prima;
  }
  return cur.join('\n');
}
