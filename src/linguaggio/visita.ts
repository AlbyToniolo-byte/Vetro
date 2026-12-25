// Figli ed etichette dei nodi: li usano l'interprete, la UI dell'albero e chi attraversa l'albero.
import type { Nodo } from '../contratti/lingua.ts';
import { testoTipo } from '../contratti/lingua.ts';

/** Figli diretti in ordine di sorgente. Le dichiarazioni di parametri e campi non sono nodi: non compaiono. */
export function figli(n: Nodo): Nodo[] {
  switch (n.k) {
    case 'struct': case 'costante': return [];
    case 'globale': return n.iniz ? [n.iniz] : [];
    case 'funzione': return n.corpo ? [n.corpo] : [];
    case 'blocco': return n.corpo;
    case 'dichiara': return n.iniz ? [n.iniz] : [];
    case 'espr': return [n.espr];
    case 'se': return n.altrimenti ? [n.cond, n.allora, n.altrimenti] : [n.cond, n.allora];
    case 'mentre': return [n.cond, n.corpo];
    case 'fai': return [n.corpo, n.cond];
    case 'per': return [...n.iniz, ...(n.cond ? [n.cond] : []), ...(n.passo ? [n.passo] : []), n.corpo];
    case 'ritorna': return n.valore ? [n.valore] : [];
    case 'interrompi': case 'continua': case 'vuota':
    case 'numero': case 'testo': case 'nome': case 'sizeof':
      return [];
    case 'unario': case 'passo': case 'cast': return [n.su];
    case 'binario': case 'logico': return [n.a, n.b];
    case 'assegna': return [n.sin, n.des];
    case 'condiz': return [n.cond, n.si, n.no];
    case 'chiama': return n.args;
    case 'indice': return [n.base, n.indice];
    case 'campo': return [n.base];
    case 'lista': return n.valori;
  }
}

/** Testo breve per l'albero nella UI. */
export function etichetta(n: Nodo): string {
  switch (n.k) {
    case 'struct': return `struct ${n.nome}`;
    case 'globale': return `globale ${n.nome}: ${testoTipo(n.tipo)}`;
    case 'costante': return `const ${n.nome} = ${n.valore}`;
    case 'funzione': return `funzione ${n.nome} → ${testoTipo(n.ritorno)}`;
    case 'blocco': return 'blocco';
    case 'dichiara': return `dichiara ${n.nome}: ${testoTipo(n.tipo)}`;
    case 'espr': return 'espressione';
    case 'se': return 'se';
    case 'mentre': return 'mentre';
    case 'fai': return 'fai … mentre';
    case 'per': return 'per';
    case 'ritorna': return 'ritorna';
    case 'interrompi': return 'interrompi';
    case 'continua': return 'continua';
    case 'vuota': return ';';
    case 'numero': return `numero ${n.valore}`;
    case 'testo': return `testo ${JSON.stringify(n.valore)}`;
    case 'nome': return `nome ${n.nome}: ${testoTipo(n.tipo)}`;
    case 'unario': return `unario ${n.op}`;
    case 'binario': return `binario ${n.op}`;
    case 'logico': return `logico ${n.op}`;
    case 'assegna': return `assegna ${n.op ?? ''}=`;
    case 'passo': return `${n.prefisso ? 'prefisso' : 'postfisso'} ${n.op}`;
    case 'condiz': return '?:';
    case 'chiama': return `chiama ${n.nome}`;
    case 'indice': return 'indice []';
    case 'campo': return `campo ${n.freccia ? '->' : '.'}${n.nome}`;
    case 'cast': return `cast ${testoTipo(n.tipo)}`;
    case 'sizeof': return `sizeof ${testoTipo(n.di)}`;
    case 'lista': return `lista {${n.valori.length}}`;
  }
}
