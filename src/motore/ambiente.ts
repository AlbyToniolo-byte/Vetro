// L'ospite che serve le chiamate di sistema di un programma nudo, al posto del kernel.
import type { Macchina } from '../cpu/macchina.ts';

export function ambienteNudo(m: Macchina): void {
  const a0 = m.regs[10]!;
  switch (m.regs[17]) {
    case 1: m.spegni(a0); break;
    case 2: m.scriviUscita(String(a0)); break;
    case 3: m.scriviUscita(String.fromCharCode(a0 & 255)); break;
    case 4: {
      let s = '';
      for (let p = a0 >>> 0; ; p++) {
        const c = m.leggiFisico(p, 1);
        if (!c) break; // zero finale, oppure uscita dalla RAM: un puntatore sbagliato non deve bloccare l'ospite
        s += String.fromCharCode(c & 255);
      }
      m.scriviUscita(s); break;
    }
    case 5: m.regs[10] = m.leggiCar(); break;
    default: m.scriviUscita(`\n[chiamata di sistema ${m.regs[17]}: serve il sistema operativo]\n`); m.spegni(-1);
  }
}
