# Vetro

Un computer completo e trasparente che gira nel browser. Scrivi un programma e lo segui da codice sorgente ad albero sintattico, codice intermedio, assembly, istruzioni, registri, cache e memoria. Un raggio collega, a ogni passo, la stessa cosa vista ai diversi livelli. Con «Sistema operativo» parte un piccolo kernel con shell, scritto nel linguaggio di Vetro e compilato dal compilatore di Vetro.

## Avvio

Serve Node 24 o successivo.

```bash
npm install
```

```bash
npm run dev
```

Poi apri http://localhost:5200. Altri comandi: `npm test` (tutti i test), `npm run build` (controllo dei tipi e versione in `dist/`), `node strumenti/fuzz/avvia.ts 1 3000` (confronto su programmi casuali, dal seme 1).

Tasti, quando il cursore non è in un campo di testo: `E` esegui o pausa, `R` riga, `S` scavalca, `I` istruzione, `B` indietro, `A` da capo. Nelle lastre le frecce su e giù spostano il raggio. Dall'editor, Ctrl+Invio compila ed esegue; il numero di riga mette un punto di arresto.

## Architettura

```
sorgente ─ lexer ─ parser ─ tipi ─┬─ interprete dell'albero (l'oracolo dei test)
                                  └─ IR ─ ottimizzazioni ─ registri ─ assembly ─ assembler ─ immagine
                                                                                                │
    interfaccia ◄── Vista ── motore (Web Worker) ◄── Evento ── processore RV32IM ◄──────────────┘
                                   └── modello dei tempi: pipeline e cache
```

| Cartella | Contenuto |
| --- | --- |
| `src/contratti` | I tipi condivisi da tutti gli strati. `CONTRATTI.md` dice ciò che i tipi non possono dire |
| `src/linguaggio` | Lexer, parser, controllo dei tipi, interprete dell'albero |
| `src/compilatore` | IR, analisi del flusso, ottimizzazioni, colorazione dei registri, assembly |
| `src/cpu` | Assembler, disassembler, processore con trap, timer, disco e memoria virtuale |
| `src/microarch` | Pipeline a 5 stadi, previsione dei salti, cache |
| `src/so` | Kernel (`kernel.vt`), ingresso delle trap (`avvio.s`), shell e programmi |
| `src/esperimenti` | Esperimenti guidati |
| `src/motore` | Passi avanti e indietro, punti di arresto, worker |
| `src/ui` | Interfaccia, senza framework |
| `strumenti/fuzz` | Generatore di programmi casuali, confronto, riduttore |

Tre scelte reggono il resto.

- **Il processore non sa di essere osservato.** Ogni istruzione produce un `Evento`; pipeline, cache e interfaccia lo leggono e basta. Per questo il modello dei tempi non può cambiare i risultati, e un test lo controlla.
- **Tornare indietro vuol dire rifare.** La macchina è deterministica, tasti compresi: il timer conta istruzioni e non millisecondi. Un passo indietro riesegue la storia fino all'istante prima; sotto il sistema operativo riparte dall'istantanea più vicina.
- **L'interprete dell'albero è un secondo parere.** Non condivide codice con IR, generatore e processore. Se il programma compilato dà un risultato diverso, uno dei due sbaglia.

## Il linguaggio

Un sottoinsieme del C con comportamento sempre definito nei calcoli. Tipi `int` (32 bit con segno), `char` (8 bit senza segno), puntatori, array, `struct`. Istruzioni `if`, `while`, `do`, `for`, `break`, `continue`, `return`. Operatori del C, compresi `?:`, `++`, `+=`, `sizeof(tipo)` e i cast. Costanti con `const int`.

```c
struct Nodo { int valore; struct Nodo* prossimo; };

int somma(struct Nodo* n) {
  int s = 0;
  for (; n; n = n->prossimo) s += n->valore;
  return s;
}

int main() {
  struct Nodo b;
  struct Nodo a;
  b.valore = 2;
  b.prossimo = NULL;
  a.valore = 40;
  a.prossimo = &b;
  stampa(somma(&a));      // 42
  return 0;
}
```

Differenze dal C: si valuta sempre da sinistra a destra, l'overflow si avvolge, `x / 0` vale -1 e `x % 0` vale x come in RISC-V. Mancano `switch`, `typedef`, `unsigned`, `float`, puntatori a funzione, preprocessore, struct per valore, più di 8 parametri. Grammatica e semantica complete sono in `CONTRATTI.md`.

Funzioni predefinite per ogni programma: `stampa(int)`, `stampa_car(int)`, `stampa_testo(char*)`, `leggi_car()`, `esci(int)`. Sotto il sistema operativo ce ne sono altre, elencate in `src/contratti/sistema.ts`: `fork`, `esegui`, `attendi`, `sem_giu`, `sem_su`, `cresci`, `apri`, `leggi`, `scrivi` e così via.

## In che ordine leggere il codice

1. `src/contratti/lingua.ts` e `ir.ts`: le forme che il programma assume lungo la strada.
2. `src/linguaggio/lexer.ts`, `parser.ts`, `tipi.ts`: dal testo all'albero.
3. `src/compilatore/genera-ir.ts`: come cicli, condizioni e puntatori diventano operazioni semplici.
4. `src/compilatore/analisi.ts` e `registri.ts`: vitalità e colorazione del grafo, in 150 righe.
5. `src/compilatore/genera-asm.ts`, poi `ottimizza.ts`.
6. `src/cpu/macchina.ts`: il ciclo preleva, decodifica, esegui; poi le trap e la traduzione degli indirizzi.
7. `src/microarch/cache.ts` e `tempi.ts`.
8. `src/so/avvio.s`, poi `kernel.vt` partendo da `trap_kernel`, `scegli`, `gestisci_pagina`.
9. `src/motore/motore.ts` e `src/ui/main.ts`.

## Limiti

- Il kernel gira in modo macchina e i processi in modo utente con Sv32: manca il modo supervisore di un RISC-V vero.
- La pipeline è un modello guidato dagli eventi già avvenuti: non mostra le istruzioni prelevate per sbaglio dopo un salto, ne conta i cicli persi.
- Con il sistema operativo il modello dei tempi si accende a richiesta, con «Pipeline e cache», e misura da quel momento. I periodi in cui nessun processo lavora non si contano. Rallenta l'esecuzione di circa venti volte.
- L'ereditarietà della priorità vale per i semafori creati con valore 1, usati come mutex: un semaforo che conta non ha un possessore.
- I file scritti dalla shell e il tuo sorgente restano salvati in questo browser. I programmi del disco invece sono ricompilati a ogni avvio.
- Nel sistema operativo i punti di arresto valgono per il codice mostrato nel momento in cui li metti.
- L'allocatore non divide la vita di una variabile: chi non trova un registro resta in memoria per tutta la funzione.
