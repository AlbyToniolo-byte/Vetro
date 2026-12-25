// Lessico di Vetro: trasforma il testo in token. Non lancia mai: gli errori finiscono in `diagnosi`
// e il lexer prosegue, così il parser può segnalare anche gli errori successivi senza cascate.
import type { Diagnosi, Pos } from '../contratti/lingua.ts';

export interface Token {
  k: 'num' | 'car' | 'testo' | 'id' | 'chiave' | 'simbolo' | 'fine';
  testo: string;
  valore: number | string | null;
  pos: Pos;
}

const CHIAVI = new Set(['int', 'char', 'void', 'struct', 'const', 'if', 'else', 'while', 'do', 'for', 'return', 'break', 'continue', 'sizeof']);
const TIPI = new Set(['int', 'char', 'void']);
// Dal più lungo al più corto: così `<<=` non diventa `<<` seguito da `=`.
const SIMBOLI = ['<<=', '>>=', '++', '--', '->', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  '+', '-', '*', '/', '%', '&', '|', '^', '!', '~', '<', '>', '=', '?', ':', ';', ',', '.', '(', ')', '[', ']', '{', '}'];
const ESCAPE: Record<string, number> = { n: 10, t: 9, r: 13, '0': 0, '\\': 92, "'": 39, '"': 34 };

interface Scansione { token: Token[]; commenti: [number, number][]; diagnosi: Diagnosi[] }

function scandisci(src: string): Scansione {
  const token: Token[] = [];
  const commenti: [number, number][] = [];
  const diagnosi: Diagnosi[] = [];
  let i = 0, riga = 1, iniRiga = 0;   // iniRiga: offset dell'inizio della riga corrente, per la colonna

  const pos = (a: number, b: number, r = riga, ini = iniRiga): Pos => ({ riga: r, col: a - ini + 1, inizio: a, fine: b });
  const errore = (messaggio: string, a: number, b: number, r = riga, ini = iniRiga) =>
    diagnosi.push({ messaggio, pos: pos(a, b, r, ini) });

  // Legge un carattere o un escape. Restituisce -1 se l'escape non esiste: il chiamante segnala l'errore.
  const leggiUno = (): number => {
    if (src[i] !== '\\') return src.charCodeAt(i++);
    const e = src[i + 1];
    if (e === 'x' && /^[0-9a-fA-F]{2}$/.test(src.slice(i + 2, i + 4))) {
      const v = parseInt(src.slice(i + 2, i + 4), 16);
      i += 4;
      return v;
    }
    i += 2;
    return e !== undefined && Object.hasOwn(ESCAPE, e) ? ESCAPE[e] : -1;
  };

  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { i++; riga++; iniRiga = i; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }

    const s = i, r0 = riga, ini0 = iniRiga;
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      commenti.push([s, i]);
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      let chiuso = false;
      while (i < src.length) {
        if (src[i] === '*' && src[i + 1] === '/') { i += 2; chiuso = true; break; }
        if (src[i] === '\n') { riga++; iniRiga = i + 1; }
        i++;
      }
      if (!chiuso) errore('commento /* non chiuso', s, i, r0, ini0);
      commenti.push([s, i]);
      continue;
    }

    if (/[A-Za-z_]/.test(c)) {
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i++;
      const testo = src.slice(s, i);
      token.push({ k: CHIAVI.has(testo) ? 'chiave' : 'id', testo, valore: null, pos: pos(s, i, r0, ini0) });
      continue;
    }

    if (/[0-9]/.test(c)) {
      // Il valore è un int a 32 bit: 0xFFFFFFFF vale -1. Un letterale è sempre >= 0; il meno è un operatore.
      const hex = c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X');
      if (hex) i += 2;
      const inizioCifre = i;
      const cifra = hex ? /[0-9a-fA-F]/ : /[0-9]/;
      while (i < src.length && cifra.test(src[i])) i++;
      const cifre = src.slice(inizioCifre, i);
      if (hex && cifre === '') errore('numero esadecimale senza cifre', s, i, r0, ini0);
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i++;   // 12abc non è un numero
      if (i > inizioCifre && src.slice(inizioCifre, i) !== cifre) errore('numero non valido', s, i, r0, ini0);
      const v = cifre === '' ? 0 : parseInt(cifre, hex ? 16 : 10);
      if (v > 0xFFFFFFFF) errore('numero troppo grande: il massimo è 4294967295', s, i, r0, ini0);
      token.push({ k: 'num', testo: src.slice(s, i), valore: v | 0, pos: pos(s, i, r0, ini0) });
      continue;
    }

    if (c === "'") {
      i++;
      let valore = 0;
      if (src[i] === "'") {
        errore('carattere vuoto', s, i + 1, r0, ini0);
        i++;
      } else {
        const a = i;
        const cod = i < src.length && src[i] !== '\n' ? leggiUno() : -1;
        if (cod < 0 || cod > 255) errore('carattere non valido o escape sconosciuto', a, i, r0, ini0);
        else valore = cod;
        if (src[i] === "'") i++;
        else {
          errore("manca l'apice di chiusura del carattere", s, i, r0, ini0);
          while (i < src.length && src[i] !== "'" && src[i] !== '\n') i++;
          if (src[i] === "'") i++;
        }
      }
      token.push({ k: 'car', testo: src.slice(s, i), valore, pos: pos(s, i, r0, ini0) });
      continue;
    }

    if (c === '"') {
      i++;
      let v = '';
      while (i < src.length && src[i] !== '"' && src[i] !== '\n') {
        const a = i;
        const cod = leggiUno();
        if (cod < 0 || cod > 255) {
          errore('sequenza di escape sconosciuta o carattere fuori da Latin-1', a, i, r0, ini0);
          v += '?';
        } else v += String.fromCharCode(cod);
      }
      if (src[i] === '"') i++;
      else errore('stringa non chiusa prima della fine della riga', s, i, r0, ini0);
      token.push({ k: 'testo', testo: src.slice(s, i), valore: v, pos: pos(s, i, r0, ini0) });
      continue;
    }

    const sim = SIMBOLI.find(x => src.startsWith(x, i));
    if (sim !== undefined) {
      i += sim.length;
      token.push({ k: 'simbolo', testo: sim, valore: null, pos: pos(s, i, r0, ini0) });
      continue;
    }

    errore(`carattere non valido '${c}'`, s, s + 1, r0, ini0);
    i++;
  }
  token.push({ k: 'fine', testo: '', valore: null, pos: pos(i, i) });
  return { token, commenti, diagnosi };
}

export function analizzaLessico(sorgente: string): { token: Token[]; diagnosi: Diagnosi[] } {
  const s = scandisci(sorgente);
  return { token: s.token, diagnosi: s.diagnosi };
}

export interface Colore { inizio: number; fine: number; classe: 'chiave' | 'tipo' | 'numero' | 'testo' | 'commento' | 'id' | 'simbolo' }

/** Per l'editor: non lancia mai e tollera il testo incompleto (il lexer si ferma alla fine della riga o del file). */
export function coloraToken(sorgente: string): Colore[] {
  const s = scandisci(sorgente);
  const out: Colore[] = [];
  for (const t of s.token) {
    if (t.k === 'fine') continue;
    const classe: Colore['classe'] =
      t.k === 'num' || t.k === 'car' ? 'numero'
        : t.k === 'testo' ? 'testo'
          : t.k === 'id' ? 'id'
            : t.k === 'simbolo' ? 'simbolo'
              : TIPI.has(t.testo) ? 'tipo' : 'chiave';
    out.push({ inizio: t.pos.inizio, fine: t.pos.fine, classe });
  }
  for (const [a, b] of s.commenti) out.push({ inizio: a, fine: b, classe: 'commento' });
  return out.sort((x, y) => x.inizio - y.inizio);
}
