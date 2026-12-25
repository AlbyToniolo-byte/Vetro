// Esperimenti di algoritmi: si contano istruzioni e cicli, non secondi. Il vettore è già pieno, così la sua costruzione
// non entra nella misura, o entra in modo uguale nelle due versioni.
import type { Esperimento, Passo } from './tipi.ts';
import type { Opzioni } from '../contratti/ir.ts';

const REG: Partial<Opzioni> = { registri: true };
const pari = (n: number): number[] => Array.from({ length: n }, (_, i) => 2 * i);

/** Ricerca lineare di un valore assente (il caso peggiore): fa n confronti. */
export function ricercaLineare(n: number): string {
  return `int v[${n}] = {${pari(n).join(', ')}};

int cerca(int k) {
  for (int i = 0; i < ${n}; i++)
    if (v[i] == k) return i;
  return -1;
}

int main() {
  stampa(cerca(${2 * n - 1}));     // dispari: non c'è nel vettore
  return 0;
}
`;
}

/** Ricerca binaria dello stesso valore assente: a ogni passo scarta metà dell'intervallo. */
export function ricercaBinaria(n: number): string {
  return `int v[${n}] = {${pari(n).join(', ')}};

int cerca(int k) {
  int lo = 0;
  int hi = ${n - 1};
  while (lo <= hi) {
    int mid = (lo + hi) / 2;
    if (v[mid] == k) return mid;
    if (v[mid] < k) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

int main() {
  stampa(cerca(${2 * n - 1}));
  return 0;
}
`;
}

/** Array: il vettore è scorso in ordine, cercando un valore assente, per 20 volte. */
export const CERCA_ARRAY = `int v[256];

int main() {
  for (int i = 0; i < 256; i++) v[i] = 2 * i;
  int trovati = 0;
  for (int giro = 0; giro < 20; giro++)
    for (int i = 0; i < 256; i++)
      if (v[i] == 511) trovati++;
  stampa(trovati);
  return 0;
}
`;

/** Lista: stessi 256 valori in nodi da 32 byte. Il riempitivo fa il nodo grande come in un programma vero con altri campi. */
export const CERCA_LISTA = `struct Nodo {
  int valore;
  struct Nodo* prossimo;
  int riempitivo[6];
};

struct Nodo nodi[256];
struct Nodo* testa;

int main() {
  for (int i = 255; i >= 0; i--) {
    nodi[i].valore = 2 * i;
    nodi[i].prossimo = testa;
    testa = &nodi[i];
  }
  int trovati = 0;
  for (int giro = 0; giro < 20; giro++)
    for (struct Nodo* p = testa; p; p = p->prossimo)
      if (p->valore == 511) trovati++;
  stampa(trovati);
  return 0;
}
`;

const passo = (sorgente: string, testo: string, bottone: string, guarda: string, scheda: 'pipeline' | 'cache'): Passo =>
  ({ testo, bottone, guarda, azione: { k: 'programma', sorgente, scheda, ottimizzazioni: REG } });

export const ESPERIMENTI_ALGORITMI: Esperimento[] = [
{
  id: 'alg-ricerca', titolo: 'Ricerca lineare contro binaria', materia: 'Algoritmi',
  domanda: 'Cerchi un valore in un array ordinato di 256 elementi, ma il valore non c\'è. Quante istruzioni fa la ricerca lineare? E quante la binaria? Se l\'array raddoppia, che cosa succede ai due numeri?',
  passi: [
    passo(ricercaLineare(256), 'Ricerca lineare: scorre tutti gli elementi, uno per uno.', 'Esegui lineare',
      'Nella sezione Uscita: «dopo» circa 3 350 istruzioni. Nella scheda Pipeline: cicli circa 6 400, cioè 1,9 cicli per istruzione. Il risultato stampato è -1.', 'pipeline'),
    passo(ricercaBinaria(256), 'Ricerca binaria: a ogni confronto scarta metà dell\'intervallo.', 'Esegui binaria',
      'Nella sezione Uscita: circa 230 istruzioni. Nella scheda Pipeline: cicli circa 850. Sono circa quindici volte meno, e il risultato è lo stesso.', 'pipeline'),
  ],
  perche: [
    'La ricerca lineare confronta ogni elemento una volta. Nel caso peggiore, cioè con un valore assente, fa n confronti: il tempo cresce in proporzione a n, e si scrive O(n). Raddoppiare l\'array raddoppia il lavoro. Nel modello le istruzioni passano da circa 6 700 con 512 elementi a circa 13 300 con 1024.',
    'La ricerca binaria confronta con l\'elemento centrale e scarta metà dell\'intervallo a ogni passo. Dopo k passi restano n / 2^k elementi, quindi i passi sono circa log2 n: si scrive O(log n). Con 256 elementi sono 8 passi, con 1024 sono 10. Raddoppiare l\'array aggiunge un solo passo: nel modello le istruzioni passano da circa 250 a circa 270.',
    'Il vettore deve essere ordinato. Il confronto con il centro dice in quale metà può stare il valore solo se l\'ordine è vero. Il contatore delle istruzioni non dice tutto: la lineare scorre l\'array in ordine e sfrutta la cache, la binaria salta da una parte all\'altra. Anche così la differenza resta grande.',
  ],
  verifica: [
    { domanda: 'Qual è la complessità della ricerca binaria nel caso peggiore?', risposta: 'O(log n): circa log2 n confronti. Con un milione di elementi bastano circa venti passi.' },
    { domanda: 'Perché la binaria richiede un array ordinato?', risposta: 'Perché il confronto con il centro decide in quale metà cercare solo se i valori sono in ordine.' },
    { domanda: 'Se la ricerca lineare trova il valore a metà dell\'array, quanti confronti fa in media?', risposta: 'Circa n/2. La complessità resta O(n), perché il numero cresce con n.' },
  ],
},
{
  id: 'alg-lista', titolo: 'Lista concatenata contro array: stessa complessità, cache diversa', materia: 'Algoritmi',
  domanda: 'Lista e array hanno la stessa complessità per la ricerca lineare: O(n). Quale delle due è più veloce nella pratica, e perché? Le istruzioni eseguite sono le stesse?',
  passi: [
    passo(CERCA_ARRAY, 'Array di 256 int, cercato 20 volte di fila.', 'Esegui con array',
      'Nella scheda Cache: circa 64 miss in tutto, tutti obbligatori. Tutto l\'array sta nei 1024 byte della cache. Nella scheda Pipeline: cicli circa 104 000.', 'cache'),
    passo(CERCA_LISTA, 'Stessi 256 valori in una lista di nodi, cercata 20 volte di fila.', 'Esegui con lista',
      'Nella scheda Cache: circa 5 300 miss. Ogni nodo sta in una linea diversa e la lista, di 8 KB, non entra nella cache. Nella sezione Uscita le istruzioni sono circa 43 700, meno dell\'array, ma i cicli salgono a circa 180 000.', 'cache'),
  ],
  perche: [
    'Entrambe le ricerche visitano n elementi nel caso peggiore: O(n). La complessità però non dice nulla sulla memoria, e la memoria domina il tempo reale. L\'array tiene gli elementi uno dopo l\'altro: una linea da 16 byte porta quattro valori, e la località spaziale rende quasi gratuite le letture successive.',
    'Nella lista ogni nodo è un oggetto a sé, con i suoi campi, e il puntatore dice dove sta il successivo, non lo porta con sé. Ogni passo della ricerca tocca una linea nuova. Qui la lista occupa 8 KB e la cache ne ha 1 KB: ogni ricerca riparte da zero, e i miss si contano a migliaia.',
    'Il programma della lista fa anche meno istruzioni, perché il suo ciclo non calcola un indice. Ma ha circa 1,7 volte i cicli dell\'array. Per questo nella pratica, quando si cerca spesso in una collezione fissa, si preferisce l\'array. La lista serve quando si inserisce o si toglie spesso in mezzo, senza spostare elementi.',
  ],
  verifica: [
    { domanda: 'Qual è la complessità della ricerca lineare, in lista e in array?', risposta: 'O(n) in entrambi i casi: visitano n elementi nel caso peggiore.' },
    { domanda: 'Perché la lista fa molti più miss, a parità di complessità?', risposta: 'Ogni nodo è in una linea diversa e la lista non entra nella cache. L\'array è contiguo e viene scorso in ordine.' },
    { domanda: 'In quale caso una lista è preferibile a un array?', risposta: 'Quando si inserisce o si toglie spesso in mezzo alla collezione, senza dover spostare gli elementi successivi.' },
  ],
},
];
