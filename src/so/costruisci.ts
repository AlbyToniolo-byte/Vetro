// Compila kernel e programmi con il compilatore di Vetro e scrive l'immagine del disco (l'equivalente di mkfs).
import type { Compilato } from '../compilatore/compila.ts';
import { compila } from '../compilatore/compila.ts';
import { TUTTE } from '../contratti/ir.ts';
import { DISCO_SETTORI, SETTORE } from '../contratti/macchina.ts';
import avvio from './avvio.s?raw';
import kernel from './kernel.vt?raw';
import libreria from './programmi/libreria.vt?raw';
import shell from './programmi/shell.vt?raw';
import ls from './programmi/ls.vt?raw';
import cat from './programmi/cat.vt?raw';
import ps from './programmi/ps.vt?raw';
import filosofi from './programmi/filosofi.vt?raw';
import inversione from './programmi/inversione.vt?raw';
import pagine from './programmi/pagine.vt?raw';
import turni from './programmi/turni.vt?raw';
import corsa from './programmi/corsa.vt?raw';
import produttore from './programmi/produttore.vt?raw';
import cambi from './programmi/cambi.vt?raw';
import guasto from './programmi/guasto.vt?raw';
import attesa from './programmi/attesa.vt?raw';

export const PROGRAMMI: Record<string, string> = { shell, ls, cat, ps, filosofi, inversione, pagine, turni, corsa, produttore, cambi, guasto, attesa };
export const BASE_UTENTE = 0x0001_0000;
const LEGGIMI = 'Questo file sta sul disco di Vetro.\nOgni settore occupato rimanda al successivo nella FAT.\n';

export interface Sistema { unita: Record<string, Compilato>; sorgenti: Record<string, string>;
  /** Disco nuovo con i programmi del sistema e questi file dell'utente (nome -> contenuto, un carattere per byte). */
  disco: (file?: FileUtente) => Uint8Array }
export type FileUtente = Record<string, string>;
interface File { nome: string; tipo: number; byte: Uint8Array }

export function costruisciSistema(extra: Record<string, string> = {}): Sistema {
  const unita: Record<string, Compilato> = {}, sorgenti: Record<string, string> = { kernel };
  unita.kernel = compila(kernel, { ottimizzazioni: TUTTE, avvio, richiediMain: false });
  const k = unita.kernel.programma;
  // Le pagine assegnabili cominciano a 256 KiB (PRIMA_PAGINA in kernel.vt): il kernel deve starci sotto.
  if (k.byte.length + k.bss > 0x40000) throw new Error('il kernel non sta più nei suoi 256 KiB');
  const programmi: File[] = [];
  for (const [nome, testo] of Object.entries({ ...PROGRAMMI, ...extra })) {
    sorgenti[nome] = testo + libreria;
    const c = unita[nome] = compila(sorgenti[nome], { ottimizzazioni: TUTTE, base: BASE_UTENTE }), p = c.programma;
    const byte = new Uint8Array(SETTORE + p.byte.length);
    // Intestazione letta da carica_programma: firma, ingresso, byte nel file, byte da azzerare, fine del codice.
    new Int32Array(byte.buffer, 0, 5).set([0x31585456, p.ingresso, p.byte.length, p.bss, p.fineTesto]);
    byte.set(p.byte, SETTORE);
    programmi.push({ nome, tipo: 2, byte });
  }
  // Si conservano i file, mai l'intero disco: così i programmi sono sempre quelli compilati adesso.
  const disco = (file: FileUtente = { leggimi: LEGGIMI }) => formatta([...programmi, ...Object.entries(file)
    .filter(([nome]) => nome && nome.length < 20 && !programmi.some(p => p.nome === nome))
    .map(([nome, testo]) => ({ nome, tipo: 1, byte: Uint8Array.from(testo, x => x.charCodeAt(0)) }))]);
  return { unita, sorgenti, disco };
}

/** Stessa disposizione di kernel.vt: settore 0 vuoto, 1-8 FAT, 9-10 directory (32 voci da 32 byte), poi i dati. */
function formatta(file: File[]): Uint8Array {
  if (file.length > 32) throw new Error('la directory ha 32 voci');
  const disco = new Uint8Array(DISCO_SETTORI * SETTORE), v = new DataView(disco.buffer);
  const fat = (s: number, dopo: number) => v.setInt32(SETTORE + s * 4, dopo, true);
  let libero = 11;
  file.forEach((f, i) => {
    const n = Math.ceil(f.byte.length / SETTORE), voce = 9 * SETTORE + i * 32;
    if (libero + n > DISCO_SETTORI) throw new Error('il disco è pieno');
    [...f.nome].forEach((c, k) => { disco[voce + k] = c.charCodeAt(0); });
    v.setInt32(voce + 20, f.byte.length, true); v.setInt32(voce + 24, n ? libero : 0, true); v.setInt32(voce + 28, f.tipo, true);
    for (let k = 0; k < n; k++) fat(libero + k, k === n - 1 ? -1 : libero + k + 1);
    disco.set(f.byte, libero * SETTORE); libero += n;
  });
  return disco;
}
/** L'operazione inversa per i soli file dell'utente, letta dal disco come farebbe il kernel. */
export function leggiFile(disco: Uint8Array): FileUtente {
  const v = new DataView(disco.buffer, disco.byteOffset), out: FileUtente = {};
  for (let voce = 9 * SETTORE; voce < 11 * SETTORE; voce += 32) {
    if (v.getInt32(voce + 28, true) !== 1) continue;
    const testo = (da: number, n: number) => Array.from(disco.subarray(da, da + n), b => String.fromCharCode(b)).join('');
    let dati = '', resto = v.getInt32(voce + 20, true);
    for (let s = v.getInt32(voce + 24, true); s > 0 && resto > 0; s = v.getInt32(SETTORE + s * 4, true)) { dati += testo(s * SETTORE, Math.min(SETTORE, resto)); resto -= SETTORE; }
    out[testo(voce, 20).split('\0')[0]!] = dati;
  }
  return out;
}
