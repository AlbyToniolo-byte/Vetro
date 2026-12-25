# Contratti di Vetro

I tipi stanno in `src/contratti/`. Qui c'è ciò che i tipi non dicono. Un contratto si cambia solo in un commit a parte.

## Regole del codice
- TypeScript con soli tipi cancellabili: niente `enum`, `namespace`, proprietà nei parametri del costruttore. Gli import portano l'estensione `.ts`, i tipi si importano con `import type`.
- Test con `node:test` e `node:assert/strict` in `test/<strato>/*.test.ts`. Nessuna libreria aggiuntiva.
- La logica non importa mai nulla da `src/ui`. Nomi e commenti in italiano; i commenti dicono perché.
- Gli interi a 32 bit viaggiano CON segno nei registri (`x | 0`); gli indirizzi si confrontano SENZA segno (`x >>> 0`).

## Linguaggio Vetro (file `.vt`)
```
programma   = { struct | costante | globale | funzione }
struct      = "struct" ID "{" { tipo dichiaratore ";" } "}" ";"
costante    = "const" "int" ID "=" espressione-costante ";"        (solo a livello globale)
globale     = tipo dichiaratore [ "=" iniz ] { "," {"*"} dichiaratore [ "=" iniz ] } ";"
funzione    = tipo ID "(" [ "void" | tipo dichiaratore { "," tipo dichiaratore } ] ")" ( blocco | ";" )
tipo        = ( "int" | "char" | "void" | "struct" ID ) { "*" }
dichiaratore= ID { "[" [espressione-costante] "]" }
iniz        = assegnazione | "{" [ assegnazione { "," assegnazione } [","] ] "}"
istruzione  = blocco | dichiarazione ";" | [espressione] ";" | "if" "(" e ")" i ["else" i] | "while" "(" e ")" i
            | "do" i "while" "(" e ")" ";" | "for" "(" [dichiarazione | e] ";" [e] ";" [e] ")" i
            | "return" [e] ";" | "break" ";" | "continue" ";"
```
Operatori e precedenze come in C: `= += -= *= /= %= &= |= ^= <<= >>=`, `?:`, `||`, `&&`, `|`, `^`, `&`, `== !=`, `< <= > >=`, `<< >>`, `+ -`, `* / %`, prefissi `- + ! ~ * & ++ -- (tipo)`, `sizeof(tipo)`, suffissi `[] . -> ++ -- ()`. Commenti `//` e `/* */`. Letterali: decimali, `0x`, caratteri `'a' '\n' '\t' '\r' '\0' '\\' '\'' '\"' '\xHH'`, stringhe (concatenate se adiacenti). `NULL` è il numero 0.

### Tipi
- `char` è senza segno e diventa `int` in ogni calcolo. Assegnare un `int` a un `char` tiene gli 8 bit bassi. Vale per assegnazione, inizializzazione, argomenti, `return` e cast. Il valore di `c = 300` è 44.
- Parametro array = puntatore. `char s[] = "ciao"` e `int a[] = {1,2}` prendono la lunghezza dall'inizializzatore.
- Puntatori: `p + n`, `n + p`, `p - n`, `p - q` (stesso tipo, in elementi), `p[i]`, confronti SENZA segno tra puntatori dello stesso tipo, confronto e assegnazione con la costante 0. Tra tipi diversi serve il cast. Cast ammessi: tra `int`, `char` e puntatori, in ogni direzione.
- Struct: solo tramite campi e puntatori. Assegnarle, passarle o restituirle per valore è un errore, con suggerimento di usare un puntatore. Allineamento naturale, come in C. Ogni variabile, anche `char[]`, comincia a un indirizzo multiplo di 4.
- Una condizione accetta `int`, `char` o puntatore. `&&`, `||`, `!` e i confronti valgono 0 o 1.
- `&x` segna `indirizzoPreso`; array e struct lo hanno sempre vero. Le funzioni non sono valori.
- Al più 8 parametri. Funzioni usabili prima della loro definizione. Un nome di chiamata di sistema (`src/contratti/sistema.ts`) è una funzione predefinita, non ridefinibile.
- I blocchi annidati possono nascondere nomi esterni. `main` si dichiara `int main()`; la sua assenza è un errore solo se si chiede (opzione `richiediMain`, predefinita vera).
- Inizializzatori globali: solo costanti intere, stringhe (`char s[]`, `char* p`) e liste. Liste solo per array di elementi scalari a una dimensione.

### Semantica: nessun comportamento indefinito nei calcoli
- Aritmetica modulo 2^32 con segno. `x / 0` = -1, `x % 0` = x, `MIN / -1` = MIN, `MIN % -1` = 0. Gli scorrimenti usano i 5 bit bassi; `>>` è aritmetico.
- Valutazione rigorosamente da sinistra a destra, argomenti compresi. Il valore di una variabile si fissa quando la si legge: in `x + (x = 3)` il primo operando è il vecchio x.
- `a = b`: prima l'indirizzo di `a`, poi `b`, poi la scrittura. `a op= b`: indirizzo di `a`, lettura di `a`, valore di `b`, calcolo, scrittura. L'indirizzo si calcola una volta sola.
- Un accesso a un indirizzo scritto come costante, `*(int*)0x10000000`, è un accesso a un dispositivo: avviene sempre, nell'ordine scritto, qualunque ottimizzazione sia attiva.
- `return` mancante in una funzione non void: restituisce 0. `return` in `main` = codice di uscita.
- Leggere o scrivere un `int` a un indirizzo non multiplo di 4 è un errore di esecuzione in tutti gli esecutori.
- Restano indefiniti: accessi fuori dagli oggetti e lettura di locali non inizializzate.

## Convenzione di chiamata (ILP32)
Argomenti in a0-a7, risultato in a0. Il chiamato conserva sp e s0-s11. sp è sempre multiplo di 16 e cresce verso il basso; niente frame pointer. t0, t1, t2 sono riservati al generatore di codice come appoggio e non sono mai assegnati a variabili.

## Chiamate di sistema
`a7` = numero, `a0..a2` = argomenti, `ecall`, risultato in `a0`. Tutti gli altri registri sono conservati. Un processo che termina non rilascia i semafori presi: come in POSIX, chi li aspetta resta fermo. Un programma nudo gira in modo macchina con base 0x80000000, stack in cima alla RAM, e le `ecall` sono servite dall'ospite tramite `Macchina.ambiente`.

## Memoria e trap
Vedi `src/contratti/macchina.ts`. Il kernel gira in modo M con indirizzi fisici; i processi in modo U tradotti con Sv32 (`satp` bit 31 = attivo, bit 0-21 = PPN della tabella). Rispetto a RISC-V vero manca il modo S: la traduzione si applica direttamente al modo U. L'interruzione del timer è pendente se mtime >= mtimecmp ed è accettata se in modo U oppure se mstatus.MIE = 1, sempre con mie.MTIE = 1. `cycle` restituisce lo stesso valore di `instret`: esporre i cicli del modello dei tempi cambierebbe i risultati.

## Assembler
Sintassi GNU. Sezioni `.text .rodata .data .bss` riunite in quest'ordine, ciascuna allineata a 16. I salti condizionati troppo lontani vengono allungati da soli (condizione opposta + `jal`).
