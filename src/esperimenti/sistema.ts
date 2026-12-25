// Esperimenti di sistemi operativi. Ogni passo agisce sul sistema vero: la shell riceve il comando e il kernel lo esegue.
// Ogni esperimento parte impostando la politica, così il risultato non dipende da quello che è rimasto acceso prima.
import type { Esperimento, Passo } from './tipi.ts';

const politica = (n: 0 | 1 | 2, nome: string, guarda: string): Passo => ({
  testo: `Imposta la politica su «${nome}».`, bottone: `Politica ${nome}`, azione: { k: 'comando', testo: `politica ${n}` }, guarda,
});
// cmd è la riga digitata nella shell, senza a capo: il pannello lo aggiunge. testo è la spiegazione per lo studente.
const comando = (cmd: string, testo: string, bottone: string, guarda: string): Passo => ({
  testo, bottone, azione: { k: 'comando', testo: cmd }, guarda,
});
const ctrlC = (testo: string, guarda: string): Passo => ({ testo, bottone: 'Ctrl+C', azione: { k: 'comando', testo: '\x03' }, guarda });
const A_TURNO = 'a turno', A_PRIORITA = 'a priorità', CON_EREDITA = 'a priorità, con ereditarietà';

export const ESPERIMENTI_SISTEMA: Esperimento[] = [
{
  id: 'so-filosofi', titolo: 'Lo stallo dei filosofi', materia: 'Sistemi operativi',
  domanda: 'Cinque filosofi siedono a una tavola con cinque forchette, una tra ciascuno. Ognuno prende prima la forchetta a sinistra e poi quella a destra. Pensi che tutti riusciranno a mangiare? Che cosa deve succedere perché il sistema si blocchi?',
  passi: [
    politica(0, A_TURNO, 'Nell\'intestazione del pannello Processi compare «a turno». Nel terminale non succede altro.'),
    comando('filosofi', 'Avvia i cinque filosofi nella versione semplice.', 'Avvia filosofi',
      'Nel pannello Processi i cinque filosofi sono «su un semaforo», ciascuno con la sua forchetta in mano. Nel terminale non compare nessun «mangia»: i pasti sono 0. Il sistema non va avanti da solo, e il terminale resta fermo.'),
    ctrlC('Il sistema è bloccato. Ctrl+C termina i filosofi e lascia viva la shell.',
      'Compare «codice di uscita 130». I cinque filosofi spariscono dal pannello Processi e le forchette tornano libere.'),
    comando('filosofi ordine', 'Ora prova la versione con l\'ordine globale: l\'ultimo filosofo prende le forchette nell\'ordine inverso.', 'Avvia filosofi ordine',
      'Nel terminale compaiono 15 righe «mangia», tre pasti per ciascuno dei cinque, e alla fine «Tutti sazi.». Nessun processo resta bloccato.'),
  ],
  perche: [
    'Un blocco come questo richiede quattro condizioni insieme, dette condizioni di Coffman. Mutua esclusione: ogni forchetta è usata da un filosofo alla volta. Possesso e attesa: un filosofo tiene una forchetta mentre aspetta l\'altra. Nessuna prelazione: il sistema non può togliere una forchetta a chi la tiene. Attesa circolare: ciascuno aspetta una risorsa che il vicino tiene, e la catena si chiude. Se una sola di queste manca, lo stallo non può nascere.',
    'Nella versione semplice le prime tre condizioni valgono sempre: le forchette sono semafori e il kernel non le toglie a nessuno. Tutti i filosofi prendono prima la sinistra, quindi ciascuno tiene una forchetta e aspetta quella del vicino. Il cerchio di attese è chiuso e nessuno può andare avanti.',
    'La versione con l\'ordine globale rompe l\'attesa circolare. Le forchette sono numerate e ogni filosofo prende sempre prima quella con il numero più basso. Un ciclo di attese richiederebbe che qualcuno tenga una forchetta più alta e ne chieda una più bassa, cosa che qui non succede mai. Il ragionamento vale in generale: se tutti chiedono le risorse nello stesso ordine globale, il ciclo non può formarsi.',
  ],
  verifica: [
    { domanda: 'Quali sono le quattro condizioni di Coffman?', risposta: 'Mutua esclusione, possesso e attesa, nessuna prelazione, attesa circolare. Lo stallo ha bisogno di tutte e quattro insieme.' },
    { domanda: 'Perché l\'ordine globale delle risorse evita lo stallo?', risposta: 'Rompe l\'attesa circolare: un ciclo richiederebbe di tenere una risorsa più alta e chiederne una più bassa, e con l\'ordine globale questo non può accadere.' },
    { domanda: 'Che cosa succede se un solo processo viola l\'ordine globale?', risposta: 'Il ciclo di attese può tornare: l\'ordine protegge solo se tutti i processi lo rispettano.' },
  ],
},
{
  id: 'so-inversione', titolo: 'Inversione di priorità ed ereditarietà', materia: 'Sistemi operativi',
  domanda: 'Il processo alto ha priorità 1, il medio 2 e il basso 3. Il basso tiene un semaforo che serve ad alto, e il medio non lo usa affatto. Quanto aspetterà alto con la sola priorità? E se il basso eredita la priorità di alto mentre lo tiene?',
  passi: [
    politica(1, A_PRIORITA, 'Nell\'intestazione del pannello Processi compare «a priorità». Il numero più piccolo è la priorità più alta.'),
    comando('inversione', 'Avvia lo scenario: il basso prende il semaforo, alto lo chiede, il medio calcola.', 'Avvia inversione',
      'Il medio finisce prima che il basso lasci il semaforo. Alto stampa «ottenuto dopo» con più di 100 scatti. Uno scatto è un quanto del timer, circa 20 000 istruzioni, e il numero può cambiare di poco da una prova all\'altra. Nel pannello Processi il basso ha priorità 3 e resta indietro.'),
    politica(2, CON_EREDITA, 'Nell\'intestazione compare «a priorità, con ereditarietà».'),
    comando('inversione', 'Riprova lo stesso scenario con l\'ereditarietà.', 'Avvia inversione',
      'Il medio non passa davanti: mentre tiene il semaforo, il basso mostra «3, ora 1» nella colonna della priorità. Alto ottiene il semaforo dopo circa 10 scatti, e solo dopo il medio calcola.'),
    politica(0, A_TURNO, 'Nell\'intestazione torna «a turno». La politica resta in memoria finché non la cambi, quindi la si riporta sempre a turno alla fine.'),
  ],
  perche: [
    'Con la politica a priorità il processore va sempre al pronto più urgente. Il basso tiene il semaforo, ma non riesce a finire il suo lavoro: il medio è pronto, ha una priorità più alta della sua, e gli toglie il processore ogni volta. Così alto, il più urgente, aspetta un processo a bassa priorità che a sua volta è tenuto indietro da uno a priorità intermedia. Questa è l\'inversione di priorità.',
    'La correzione è l\'ereditarietà. Quando alto si blocca sul semaforo del basso, il kernel alza temporaneamente la priorità effettiva del basso a quella di alto. Ora il medio non lo supera più, il basso finisce in fretta e libera il semaforo. Quando lo lascia, torna alla sua priorità di partenza. Nel kernel di Vetro la funzione ricalcola_priorita fa questo: la priorità effettiva vale il meglio tra la propria e quella di chi aspetta un semaforo posseduto.',
    'Un caso celebre è la sonda Mars Pathfinder, nel 1997: un\'inversione di priorità la faceva riavviare, e la correzione fu proprio l\'ereditarietà.',
  ],
  verifica: [
    { domanda: 'Che cos\'è l\'inversione di priorità?', risposta: 'Un processo urgente aspetta un semaforo tenuto da uno meno urgente, mentre un processo di priorità intermedia gli passa davanti e gli toglie il processore.' },
    { domanda: 'Quanto cambia l\'attesa di alto con l\'ereditarietà?', risposta: 'Nella prova scende da più di 100 scatti a circa 10. Il basso diventa urgente quanto alto solo mentre tiene il semaforo.' },
    { domanda: 'Quale funzione del kernel calcola la priorità effettiva?', risposta: 'ricalcola_priorita, che usa il meglio tra la priorità propria e quelle di chi aspetta un semaforo posseduto dal processo.' },
  ],
},
{
  id: 'so-pagine', titolo: 'Page fault: memoria su richiesta e copia alla scrittura', materia: 'Sistemi operativi',
  domanda: 'Il programma chiede 20 pagine di memoria con cresci, poi le tocca una per una, poi le legge in un figlio creato con fork e ne scrive cinque. Quanti page fault conti per ogni fase? Quante pagine copierà il figlio?',
  passi: [
    politica(0, A_TURNO, 'Nessun effetto visibile. La politica non incide su questo esperimento, ma la impostiamo per partire da uno stato noto.'),
    comando('pagine', 'Esegui pagine: misura i page fault dopo ogni fase.', 'Avvia pagine',
      'Le cinque righe dicono 0, 20, 0, 0 e 5 page fault. Nel pannello Memoria fisica i riquadri occupati salgono di 20 nella seconda fase, non nella prima: chiedere memoria non la assegna.'),
    comando('guasto', 'Ora un errore: un programma scrive all\'indirizzo 0, che non è mai stato assegnato.', 'Avvia guasto',
      'Compare «accesso non permesso a 0x00000000» e il processo termina con codice -1. La shell e gli altri programmi restano vivi, e il processo scompare dal pannello Processi.'),
  ],
  perche: [
    'Ogni processo ha una tabella delle pagine che traduce gli indirizzi virtuali del programma in riquadri fisici della RAM. Una voce può essere valida o no. Quando un programma usa un indirizzo senza una voce valida, la CPU genera un page fault e il kernel decide che cosa fare: assegnare la pagina e riprendere, oppure terminare il processo.',
    'La memoria è assegnata su richiesta. Cresci riserva solo indirizzi, senza riquadri. Il primo accesso a ogni pagina causa un page fault: il kernel prende un riquadro libero, lo azzera e lo collega. Per questo la prima fase costa 0 page fault e la seconda 20.',
    'Dopo la fork il figlio riceve una copia della tabella che punta agli stessi riquadri, come nel copy-on-write: nessuna pagina viene copiata finché uno dei due non la scrive. Leggere una pagina condivisa non genera page fault. Scriverci sì, e solo allora il kernel la copia. Per questo il figlio che legge le 20 pagine ha 0 page fault, e quello che ne scrive 5 ne ha 5. Il padre continua a vedere i suoi valori.',
    'L\'indirizzo 0 non ha nessuna voce valida: non è mai stato riservato. Il kernel non sa assegnarlo e uccide il processo colpevole, senza toccare gli altri. È la protezione della memoria virtuale: ogni programma vede solo le sue pagine.',
  ],
  verifica: [
    { domanda: 'Che cos\'è un page fault?', risposta: 'Un\'eccezione generata quando un accesso non trova una voce valida nella tabella delle pagine. Il kernel può assegnare la pagina e riprendere il programma, oppure terminarlo se l\'accesso non è permesso.' },
    { domanda: 'Che cosa significa copy-on-write?', risposta: 'Dopo una fork le pagine restano condivise. Si copiano solo alla prima scrittura, quindi la fork costa poco anche con programmi grandi.' },
    { domanda: 'Perché un figlio che legge le pagine condivise non genera page fault?', risposta: 'La lettura trova già una traduzione valida e permessa. Solo la scrittura su una pagina condivisa interrompe la CPU.' },
  ],
},
{
  id: 'so-scheduling', titolo: 'Politiche di scheduling: a turno, a priorità, attesa', materia: 'Sistemi operativi',
  domanda: 'Tre processi fanno lo stesso lavoro, con priorità 1, 2 e 3. Con la politica a turno, quale finisce per primo? Con la politica a priorità, quale aspetta di più? E quanto aspetta chi ha la priorità più bassa?',
  passi: [
    politica(0, A_TURNO, 'Nell\'intestazione del pannello Processi compare «a turno».'),
    comando('turni', 'Esegui turni: i tre processi si alternano sul processore.', 'Avvia turni',
      'Nel terminale le lettere si alternano: ABCABCABC... Finiscono quasi insieme, dopo circa 75, 77 e 78 scatti.'),
    politica(1, A_PRIORITA, 'Nell\'intestazione compare «a priorità».'),
    comando('turni', 'Riesegui turni con la politica a priorità.', 'Avvia turni',
      'Le lettere non si mescolano più: AAAA, poi BBBB, poi CCCC. A finisce dopo circa 28 scatti, B dopo circa 54, C dopo circa 80.'),
    comando('attesa', 'Esegui attesa: per ogni processo misura il tempo di completamento, il tempo di processore e la differenza, che è l\'attesa.', 'Avvia attesa',
      'A aspetta quasi zero. B aspetta circa 28 scatti e C circa 56. Chi ha la priorità più bassa aspetta di più, e se arrivassero sempre processi più urgenti non partirebbe mai.'),
    politica(0, A_TURNO, 'Nell\'intestazione torna «a turno».'),
  ],
  perche: [
    'Il kernel sceglie il processo da eseguire a ogni scatto del timer, cioè ogni 20 000 istruzioni. Con la politica a turno prende il pronto successivo nell\'ordine della tabella. Ogni processo riceve la stessa fetta di tempo, quindi tre processi con lo stesso lavoro finiscono quasi insieme, dopo circa 75 scatti.',
    'Con la politica a priorità il kernel sceglie sempre il pronto con il numero di priorità effettiva più piccolo, cioè più urgente. A gira da solo finché non finisce, poi B, poi C. Il primo a finire è quello più urgente, ma C aspetta tutto il lavoro degli altri due. Con lavoro uguale, la media dei tempi di completamento scende da circa 77 scatti a circa 54.',
    'Il tempo di attesa è il tempo di completamento meno il tempo di processore effettivo. A turno tutti aspettano circa 50 scatti, pur avendo lo stesso lavoro. A priorità aspettano circa 0, 28 e 56. La priorità bassa rende possibile la starvation, l\'attesa indefinita: se arrivassero sempre processi più urgenti, C non partirebbe mai. Il rimedio classico è far salire la priorità di chi aspetta da troppo tempo, detto invecchiamento (aging). Questo kernel non lo fa.',
  ],
  verifica: [
    { domanda: 'Che cosa misura il tempo di attesa?', risposta: 'Il tempo passato pronti ma senza processore: il tempo di completamento meno il tempo di CPU effettivo.' },
    { domanda: 'Che cos\'è la starvation?', risposta: 'Un processo che non riceve mai il processore perché ce ne sono sempre altri più urgenti. A differenza dello stallo, il sistema va avanti, ma quel processo resta bloccato.' },
    { domanda: 'Con lavoro uguale, quale politica dà il tempo medio di completamento più basso?', risposta: 'La politica a priorità: circa 54 scatti contro circa 77 a turno. Chi è più urgente finisce prima, ma chi viene dopo aspetta di più.' },
  ],
},
{
  id: 'so-corsa', titolo: 'Corsa critica e semaforo', materia: 'Sistemi operativi',
  domanda: 'Due processi incrementano per 3000 volte lo stesso contatore condiviso. Alla fine il contatore varrà 6000? E se ogni incremento è protetto da un semaforo?',
  passi: [
    politica(0, A_TURNO, 'Nessun effetto visibile. I due processi si alternano, e il timer può interrompere uno dei due a metà di un incremento.'),
    comando('corsa', 'Esegui corsa: i due processi incrementano il contatore senza protezione.', 'Avvia corsa',
      'La riga dice «attesi 6000, ottenuti» seguito da un numero più basso: mancano centinaia di incrementi. Quanti esattamente dipende da dove cadono gli scatti del timer. Ogni incremento perso è una lettura fatta da un processo mentre l\'altro stava per scrivere.'),
    comando('corsa protetta', 'Esegui corsa protetta: ogni incremento è racchiuso tra sem_giu e sem_su.', 'Avvia corsa protetta',
      'Ora il risultato è 6000. Il semaforo costa tempo, ma nessun incremento viene perso.'),
  ],
  perche: [
    'Un incremento del contatore non è un passo solo: la CPU legge il valore, lo somma e lo scrive. Se il timer interrompe il processo tra la lettura e la scrittura, l\'altro può leggere lo stesso valore vecchio. Quando il primo riprende, scrive il suo risultato, e quella scrittura cancella l\'incremento dell\'altro.',
    'Un errore così dipende dal momento in cui arriva l\'interruzione: si chiama corsa critica, o race condition. È difficile da riprodurre, perché basta un altro quanto di tempo per cambiare il risultato. La soluzione è la mutua esclusione: solo un processo alla volta entra nella sezione critica.',
    'Il semaforo di Dijkstra ha due operazioni indivisibili. P (sem_giu) attende finché il valore è positivo e poi lo decrementa. V (sem_su) incrementa il valore e sveglia uno dei processi in attesa. Con valore iniziale 1 il semaforo funziona come un lucchetto: nella sezione critica c\'è sempre un solo processo, e il contatore è corretto. Il prezzo è il tempo di attesa.',
  ],
  verifica: [
    { domanda: 'Che cos\'è una corsa critica?', risposta: 'Un errore che dipende dall\'ordine con cui i processi accedono a una risorsa condivisa. Il risultato può cambiare da una esecuzione all\'altra.' },
    { domanda: 'Perché sem_crea(1) realizza la mutua esclusione?', risposta: 'Il valore 1 significa una sola chiave disponibile. P la prende e V la restituisce, quindi un solo processo alla volta è nella sezione critica.' },
    { domanda: 'Quale operazione può sospendere un processo?', risposta: 'P, quando il valore non è positivo: il processo entra in coda sul semaforo finché un V non lo sveglia.' },
  ],
},
{
  id: 'so-produttore', titolo: 'Produttore e consumatore con i semafori', materia: 'Sistemi operativi',
  domanda: 'Un processo produce 12 valori e li mette in un buffer di 4 posti. Un altro li consuma, ma è lento. Il produttore può correre avanti senza limiti? Quanto vale la somma dei valori letti?',
  passi: [
    politica(0, A_TURNO, 'Nessun effetto visibile sulla logica del buffer.'),
    comando('produttore', 'Esegui produttore: il produttore scrive, il consumatore legge.', 'Avvia produttore',
      'Nel terminale il segno + indica un valore prodotto e il segno - uno consumato. Il produttore non va mai più di 4 valori avanti: il quinto aspetta un posto libero. Alla fine compare «somma 650».'),
  ],
  perche: [
    'Il buffer circolare ha quattro posti, protetti da tre semafori. Vuoti conta i posti liberi e parte da 4: il produttore fa sem_giu su vuoti prima di scrivere, quindi si ferma quando vale zero. Pieni conta i valori disponibili e parte da 0: il consumatore si ferma quando non ce n\'è nessuno. Mutex protegge l\'accesso al buffer, come nella corsa critica.',
    'Il consumatore dorme un quanto dopo ogni valore letto, quindi il buffer si riempie e il produttore deve aspettare. Per questo il produttore non va mai più di quattro valori avanti: il quinto richiede un posto libero, che esiste solo quando il consumatore ne libera uno.',
    'È il problema classico del buffer limitato. Il semaforo vuoti limita la produzione, pieni la consumazione e mutex la mutua esclusione. L\'ordine delle P conta: se il produttore facesse sem_giu su mutex prima di vuoti e il buffer fosse pieno, terrebbe il mutex mentre attende un posto. Il consumatore, per liberarne uno, avrebbe bisogno proprio di quel mutex: nessuno dei due può proseguire, ed è uno stallo.',
  ],
  verifica: [
    { domanda: 'A che cosa serve il semaforo vuoti?', risposta: 'A contare i posti liberi e a fermare il produttore quando il buffer è pieno. Parte da 4, cioè dalla capacità del buffer.' },
    { domanda: 'Che cosa succede se il produttore fa sem_giu su mutex prima di sem_giu su vuoti, con il buffer pieno?', risposta: 'Il produttore tiene il mutex e si ferma su vuoti. Il consumatore ha bisogno del mutex per liberare un posto, quindi si blocca: è uno stallo.' },
    { domanda: 'Perché il produttore non può andare più di quattro valori avanti?', risposta: 'Ogni valore occupa un posto e vuoti parte da 4. Il produttore si ferma quando i posti sono finiti.' },
  ],
},
{
  id: 'so-cambio-contesto', titolo: 'Quanto costa un cambio di contesto', materia: 'Sistemi operativi',
  domanda: 'Due processi rileggono 200 volte ciascuno un proprio array di 768 byte. Nella seconda prova ognuno cede il processore dopo ogni lettura completa, circa 400 volte in tutto. Il lavoro utile è lo stesso: di quanto crescono le istruzioni? E i cicli?',
  passi: [
    politica(0, A_TURNO, 'Nell\'intestazione del pannello Processi compare «a turno».'),
    { testo: 'Lascia che sia solo il timer ad alternare i due processi. I contatori partono da zero con il comando e si fermano quando nessuno lavora.', bottone: 'Avvia cambi',
      azione: { k: 'comando', testo: 'cambi', misura: 'pipeline' },
      guarda: 'Aspetta che ricompaia il prompt, poi leggi la scheda Pipeline: circa 2 160 000 cicli, cioè 1,61 per istruzione. I cicli persi per miss sono circa 100 000 sulle istruzioni e 410 000 sui dati.' },
    { testo: 'Ora ogni processo cede il processore dopo ogni lettura dell\'array.', bottone: 'Avvia cambi spesso',
      azione: { k: 'comando', testo: 'cambi spesso', misura: 'pipeline' },
      guarda: 'I cicli salgono a circa 3 360 000, cioè 2,24 per istruzione. I persi per miss diventano circa 490 000 sulle istruzioni e 965 000 sui dati. Le due somme stampate sono identiche a prima.' },
  ],
  perche: [
    'Il costo diretto è il codice del kernel. A ogni cambio la trap salva i registri del processo, lo scheduler sceglie il successivo, si cambia tabella delle pagine e si ricaricano altri registri. Le istruzioni passano da circa 1 340 000 a 1 500 000: circa 390 in più per ogni cessione, il 12% del totale.',
    'I cicli però crescono del 56%, circa 3 000 in più per ogni cessione. La differenza è il costo indiretto. La cache dati è di 1024 byte: l\'array di un processo ci sta, due array insieme no. Quando un processo riprende, trova la cache piena dei dati dell\'altro e del kernel, e deve ricaricare i suoi dalla RAM. Lo stesso succede alla cache istruzioni, che il codice del kernel svuota ogni volta.',
    'Per questo il quanto di tempo non può essere troppo corto. Un quanto breve dà risposte più pronte, ma spende più tempo a cambiare processo e a riscaldare le cache. Con il solo timer, che scatta ogni 20 000 istruzioni, il costo si distribuisce su molto lavoro utile.',
    'Nei processori reali si aggiunge la TLB, la piccola memoria delle traduzioni, che dopo un cambio di tabella va svuotata o divisa per processo. Vetro la svuota, ma il suo modello dei tempi non ne conta il costo.',
  ],
  verifica: [
    { domanda: 'Che differenza c\'è tra costo diretto e indiretto di un cambio di contesto?', risposta: 'Il costo diretto è il tempo per salvare e ripristinare lo stato e scegliere il processo. Il costo indiretto è il rallentamento successivo, perché cache e TLB contengono dati di altri.' },
    { domanda: 'Perché un quanto molto corto riduce il lavoro utile?', risposta: 'Il costo di ogni cambio è quasi fisso: più cambi ci sono a parità di lavoro, più grande è la parte di tempo spesa nel kernel e nei miss.' },
    { domanda: 'Se i due array fossero di 64 byte, il costo indiretto sui dati cambierebbe?', risposta: 'Sì, calerebbe: a ogni ripresa ci sarebbero al più 4 linee dell\'array da ricaricare invece di 48. Resterebbe il costo diretto.' },
  ],
},
];
