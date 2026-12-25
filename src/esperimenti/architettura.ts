// Esperimenti di architettura. I programmi sono piccoli e finiscono ben sotto le 300 000 istruzioni.
// Dove conta la cache si usa { registri: true }: le variabili locali restano nei registri e non disturbano la misura.
import type { Esperimento, Passo } from './tipi.ts';
import type { Opzioni } from '../contratti/ir.ts';
import type { ConfigTempi } from '../contratti/tempi.ts';
import { CONFIG_TEMPI } from '../contratti/tempi.ts';

const REG: Partial<Opzioni> = { registri: true };
type Scheda = 'memoria' | 'pipeline' | 'cache' | 'confronto';
// Un passo che esegue un programma: la scheda è quella che si apre subito dopo.
const programma = (sorgente: string, testo: string, bottone: string, guarda: string, scheda: Scheda,
  opz: { ottimizzazioni?: Partial<Opzioni>; tempi?: Partial<ConfigTempi> } = {}): Passo => ({
  testo, bottone, guarda, azione: { k: 'programma', sorgente, scheda, ...opz },
});

// ---- 7. Località spaziale ----
const matrice = (ordine: 'righe' | 'colonne') => `const int N = 32;
int m[N][N];

int main() {
  for (int r = 0; r < N; r++)
    for (int c = 0; c < N; c++) m[r][c] = r ^ c;
  int s = 0;
  ${ordine === 'righe'
    ? 'for (int r = 0; r < N; r++)\n    for (int c = 0; c < N; c++) s += m[r][c];'
    : 'for (int c = 0; c < N; c++)\n    for (int r = 0; r < N; r++) s += m[r][c];'}
  stampa(s);
  return 0;
}
`;

// ---- 8. Miss di conflitto ----
// Due array da 256 int: b comincia 1024 byte dopo a, cioè esattamente la dimensione della cache.
const conflitto = `int a[256];
int b[256];

int main() {
  int s = 0;
  for (int i = 0; i < 64; i++) { a[i] = i; b[i] = 2 * i; }
  for (int k = 0; k < 8; k++)
    for (int i = 0; i < 64; i++) s += a[i] + b[i];
  stampa(s);
  return 0;
}
`;

// ---- 9. Capacità ----
const scansione = (n: number) => `int v[${n}];

int main() {
  int s = 0;
  for (int i = 0; i < ${n}; i++) v[i] = i;
  for (int giro = 0; giro < 10; giro++)
    for (int i = 0; i < ${n}; i++) s += v[i];
  stampa(s);
  return 0;
}
`;

// ---- 10. Dipendenze ----
const catena = `int main() {
  int x = 1;
  int y = 0;
  for (int i = 0; i < 1000; i++) {
    x = x + i;
    y = x + y;
  }
  stampa(y);
  return 0;
}
`;
const carichi = `int v[64];

int main() {
  int s = 0;
  for (int i = 0; i < 64; i++) v[i] = i;
  for (int giro = 0; giro < 10; giro++)
    for (int i = 0; i < 64; i++) s += v[i];
  stampa(s);
  return 0;
}
`;

// ---- 11. Previsione dei salti ----
// Valori pseudo-casuali (generatore lineare congruenziale a seme fisso), tra 0 e 255. Il seme fisso rende la prova ripetibile.
export function valoriCasuali(n: number): number[] {
  let seme = 12345;
  const v: number[] = [];
  for (let i = 0; i < n; i++) { seme = (Math.imul(seme, 1103515245) + 12345) >>> 0; v.push((seme >>> 16) & 255); }
  return v;
}
const salti = (v: number[]) => `int v[${v.length}] = {${v.join(', ')}};

int main() {
  int s = 0;
  for (int giro = 0; giro < 16; giro++)
    for (int i = 0; i < ${v.length}; i++)
      if (v[i] >= 128) s += v[i];
  stampa(s);
  return 0;
}
`;

// ---- 12. Compilatore ----
const lavoroInutile = `int main() {
  int somma = 0;
  for (int i = 1; i <= 50; i++) {
    int scala = 4 * 2 - 7;
    int prima = i * (i + 1);
    int ancora = i * (i + 1);
    int mai_letta = i * 1000;
    if (scala != 1) somma = -1;
    somma += (prima + ancora) * scala;
  }
  stampa(somma);
  return 0;
}
`;

const dati = CONFIG_TEMPI.dati;

export const ESPERIMENTI_ARCHITETTURA: Esperimento[] = [
{
  id: 'arch-localita', titolo: 'Località spaziale: righe contro colonne', materia: 'Architettura',
  domanda: 'Le due versioni fanno le stesse istruzioni e calcolano la stessa somma su una matrice 32 per 32 di int. Una scorre per righe, l\'altra per colonne. Quante istruzioni in più esegue la versione per colonne? E quanti miss di cache ti aspetti in più?',
  passi: [
    programma(matrice('righe'), 'Esegui la somma per righe. La matrice occupa 4096 byte, la cache dati ne ha 1024.', 'Esegui per righe',
      'Nel pannello Cache dati ci sono circa 512 miss in tutto: 256 obbligatori e 256 di capacità. Nella scheda Pipeline i cicli sono circa 61 000.', 'cache', { ottimizzazioni: REG }),
    programma(matrice('colonne'), 'Ora la stessa somma, scorrendo per colonne.', 'Esegui per colonne',
      'I miss salgono a circa 1 280: circa 770 di conflitto e il resto di capacità. Le istruzioni sono 34 000 in entrambe le versioni (sezione Uscita). I cicli salgono a circa 77 000: 2,23 cicli per istruzione invece di 1,79.', 'cache', { ottimizzazioni: REG }),
  ],
  perche: [
    'La cache copia la memoria in linee da 16 byte, cioè quattro int per linea. Quando il programma legge un int, la cache porta dentro tutta la linea. Gli int successivi, se stanno nella stessa linea, trovano la cache già piena. È la località spaziale: gli accessi vicini in memoria costano quasi nulla.',
    'Per righe gli elementi sono contigui: un miss ogni quattro letture, cioè circa 256 miss su 1024 letture. Per colonne il passo tra un elemento e il successivo è di 128 byte, cioè otto linee. Ogni lettura cade in una linea nuova, e le linee di una colonna finiscono in pochi insiemi della cache. Così quasi ogni lettura manca.',
    'Il numero di istruzioni è lo stesso, ma il tempo cambia. Per questo il costo della memoria conta quanto il numero di istruzioni. In pratica, nei cicli annidati conviene mettere nel ciclo più interno l\'indice che scorre gli elementi contigui, cioè quello dell\'ultima dimensione in C.',
  ],
  verifica: [
    { domanda: 'Perché la cache porta una linea intera e non un solo int?', risposta: 'Perché gli accessi vicini nello spazio e nel tempo sono probabili (località). Portare la linea intera rende gratuiti i successivi.' },
    { domanda: 'Quanti miss ci aspettiamo per righe, leggendo una matrice 32 per 32 con linee da 16 byte?', risposta: 'Circa 256: un miss ogni quattro int, su 1024 letture.' },
    { domanda: 'Perché la versione per colonne fa anche miss di conflitto?', risposta: 'Il passo di 128 byte fa cadere le linee della colonna in 4 insiemi su 32. Ogni insieme ne riceve otto, ma con due vie ne tiene solo due.' },
  ],
},
{
  id: 'arch-conflitto', titolo: 'Miss di conflitto: una via contro due', materia: 'Architettura',
  domanda: 'Due array sono dichiarati di 256 int ciascuno, quindi b comincia 1024 byte dopo a: la stessa distanza della dimensione della cache. Il programma li legge a coppie, a[i] e poi b[i]. Con una cache a una via quanti miss ci saranno? E con due vie?',
  passi: [
    programma(conflitto, 'Cache a una via: ogni insieme tiene una sola linea. Il programma usa solo i primi 64 elementi di ciascun array.', 'Esegui con una via',
      'Nel pannello Cache dati nessun accesso è trovato (0%). Miss: 32 obbligatori e circa 1 120 di conflitto.', 'cache',
      { ottimizzazioni: REG, tempi: { dati: { ...dati, vie: 1 } } }),
    programma(conflitto, 'Stesso programma con due vie: ogni insieme può tenere due linee.', 'Esegui con due vie',
      'Miss: 32 obbligatori e nessuno di conflitto. Circa il 97% degli accessi è trovato in cache.', 'cache', { ottimizzazioni: REG }),
  ],
  perche: [
    'Nella cache a insiemi l\'indirizzo decide l\'insieme: il numero di linea modulo il numero di insiemi. Con una via ogni insieme tiene una linea sola. Se a[i] e b[i] cadono nello stesso insieme, leggere b[i] butta fuori la linea di a[i], e leggere a[i+1] riporta la stessa linea da capo. Ogni lettura manca, anche se la cache è quasi vuota.',
    'Con due vie lo stesso insieme può tenere due linee: quella di a e quella di b restano insieme, e le letture successive trovano tutto. Restano solo i miss obbligatori, cioè la prima volta che ogni linea viene letta.',
    'Un miss di conflitto è un miss che una cache completamente associativa della stessa dimensione non avrebbe. Qui la cache ha 1024 byte e il programma ne usa 512: la capacità basta, sono l\'indirizzo e la disposizione a mandare in conflitto le linee. Le tre cause dei miss, dette 3C, sono obbligatori, di capacità e di conflitto. Aumentare le vie cura il conflitto, non la capacità.',
  ],
  verifica: [
    { domanda: 'Quali sono i 3C?', risposta: 'Miss obbligatori (prima lettura di una linea), di capacità (la cache è troppo piccola anche per una disposizione ideale) e di conflitto (troppe linee nello stesso insieme).' },
    { domanda: 'Perché aumentare le vie riduce i miss di conflitto?', risposta: 'Ogni insieme può tenere più linee che competono per lo stesso indirizzo, quindi si butta fuori meno roba ancora utile.' },
    { domanda: 'Quanti miss di conflitto restano con due vie in questo programma?', risposta: 'Nessuno: ogni insieme riceve al massimo due linee, e ne può tenere due.' },
  ],
},
{
  id: 'arch-capacita', titolo: 'Capacità: scansione più grande della cache, LRU contro casuale', materia: 'Architettura',
  domanda: 'Un array viene letto dall\'inizio alla fine, più volte di seguito. Se sta esattamente nella cache, quanti miss ci saranno? Se è un quarto più grande, la politica LRU, che butta la linea usata da più tempo, fa meglio o peggio di una scelta casuale?',
  passi: [
    programma(scansione(256), 'Array di 256 int: 1024 byte, quanto la cache.', 'Esegui con 256 int',
      'Miss: 64 in tutto, tutti obbligatori. Dopo la prima scansione l\'array è nella cache e non ci sono più miss.', 'cache', { ottimizzazioni: REG }),
    programma(scansione(320), 'Ora 320 int: 1280 byte, un quarto in più della cache. Politica LRU.', 'Esegui con 320 int',
      'Miss di capacità: circa 480, in più agli 80 obbligatori. Ogni scansione riporta le linee che la scansione precedente ha appena buttato fuori.', 'cache', { ottimizzazioni: REG }),
    programma(scansione(320), 'Stesso array, ma la cache butta una linea a caso invece di quella più vecchia.', 'Esegui con 320 int, casuale',
      'Miss di capacità: circa 320, un terzo in meno. Trovato circa l\'89% degli accessi, contro circa l\'84% con LRU.', 'cache',
      { ottimizzazioni: REG, tempi: { dati: { ...dati, politica: 'casuale' } } }),
  ],
  perche: [
    'La cache ha 64 linee. Un array che ci sta tutto non genera miss di capacità: la prima scansione porta dentro le linee, e le successive le trovano. Con 320 int servono 80 linee, e la scansione non ci entra mai per intero.',
    'LRU butta la linea usata da più tempo. Su una scansione ciclica è il caso peggiore: la linea che servirà prima è proprio quella più vecchia, quindi viene buttata poco prima di servire. Il casuale, invece, butta a caso e spesso butta una linea che non serve subito. Su scansioni cicliche appena più grandi della cache, casuale fa meglio.',
    'Questi sono miss di capacità: una cache completamente associativa della stessa dimensione farebbe gli stessi. Per curarli non basta aggiungere vie. Serve una cache più grande, oppure un algoritmo che lavora su blocchi piccoli, abbastanza da restare nella cache mentre li usa (blocking o tiling).',
  ],
  verifica: [
    { domanda: 'Perché LRU sbaglia su una scansione più grande della cache?', risposta: 'Butta sempre la linea che servirà per prima alla scansione successiva: su un ciclo è la più vecchia.' },
    { domanda: 'Che cosa sono i miss di capacità?', risposta: 'Miss che avverrebbero anche con una cache completamente associativa della stessa dimensione: la cache è troppo piccola per il working set.' },
    { domanda: 'Qual è il working set dell\'array da 320 int?', risposta: 'Tutte le 80 linee dell\'array, cioè 1280 byte. È più grande della cache, quindi la località non basta a tenerlo dentro.' },
  ],
},
{
  id: 'arch-dipendenze', titolo: 'Dipendenze tra istruzioni: forwarding e load-use', materia: 'Architettura',
  domanda: 'Una catena di somme in cui ogni istruzione usa il risultato della precedente costa più di istruzioni indipendenti? Il forwarding, cioè il passaggio diretto del risultato, cambia molto il tempo? E che cosa succede quando il dato arriva dalla memoria?',
  passi: [
    programma(catena, 'Catena di somme con il forwarding acceso.', 'Esegui con forwarding',
      'Nella scheda Pipeline: stalli per dipendenza da un dato pari a 0. Cicli circa 11 100, cioè 1,11 cicli per istruzione.', 'pipeline', { ottimizzazioni: REG }),
    programma(catena, 'Stessa catena con il forwarding spento: il risultato deve aspettare di arrivare al registro.', 'Esegui senza forwarding',
      'Compaiono circa 12 000 cicli persi per dipendenza da un dato. I cicli salgono a circa 23 100: quasi il doppio.', 'pipeline',
      { ottimizzazioni: REG, tempi: { forwarding: false } }),
    programma(carichi, 'Ora una lettura dalla memoria seguita subito dal suo uso, con il forwarding acceso.', 'Esegui letture',
      'Compare «dato appena letto dalla memoria»: circa 640 cicli persi, uno per ogni lettura. Il forwarding non elimina questo stallo.', 'pipeline', { ottimizzazioni: REG }),
  ],
  perche: [
    'La pipeline a cinque stadi (IF, ID, EX, MEM, WB) esegue più istruzioni insieme. Se un\'istruzione legge un registro che la precedente non ha ancora scritto, c\'è un hazard di dati di tipo RAW (lettura dopo scrittura). Senza forwarding la pipeline deve fermarsi finché il risultato arriva a WB, con stalli di più cicli.',
    'Con il forwarding il risultato viene inoltrato direttamente dall\'uscita di EX all\'ingresso di EX dell\'istruzione successiva. Così la catena di somme scorre quasi senza stalli. Non tutti i casi si risolvono in questo modo: una load legge il dato alla fine di MEM, ma l\'istruzione successiva lo vuole già in EX. Resta uno stallo di un ciclo, il load-use, anche con il forwarding acceso.',
    'Per nascondere un load-use basta mettere tra la load e il suo uso un\'istruzione che non dipende da lei. Il costo non sparisce, ma la pipeline lo riempie con lavoro utile.',
  ],
  verifica: [
    { domanda: 'Che cos\'è un hazard RAW?', risposta: 'Un\'istruzione legge un registro che una istruzione precedente non ha ancora scritto.' },
    { domanda: 'Perché il load-use resta anche con il forwarding?', risposta: 'Il dato di una load esce dalla memoria alla fine di MEM, e l\'istruzione che lo usa lo vorrebbe già in EX. Il forwarding può anticiparlo, non farlo esistere prima.' },
    { domanda: 'Come si nasconde uno stallo di load-use?', risposta: 'Inserendo tra la load e il suo uso un\'istruzione indipendente dal suo risultato.' },
  ],
},
{
  id: 'arch-salti', titolo: 'Previsione dei salti: dati ordinati e predittore a 2 bit', materia: 'Architettura',
  domanda: 'Un ciclo somma i valori di un vettore che sono maggiori o uguali a 128. Il salto che salta la somma va preso oppure no, a seconda del dato. Il vettore è casuale oppure ordinato: in quale caso la pipeline sbaglia meno salti? E cambia qualcosa il predittore a 2 bit rispetto a quello statico?',
  passi: [
    programma(salti(valoriCasuali(128)), 'Vettore con valori casuali, predittore a 2 bit.', 'Esegui con dati casuali',
      'Nella scheda Pipeline: salti sbagliati circa 1 100 su 6 200. Stalli per salto circa 2 200 cicli.', 'pipeline',
      { ottimizzazioni: REG, tempi: { salti: 'duebit' } }),
    programma(salti(valoriCasuali(128).sort((a, b) => a - b)), 'Stessi valori, ma ordinati, con lo stesso predittore.', 'Esegui con dati ordinati',
      'Salti sbagliati circa 80 su 6 200. Gli stalli per salto scendono a circa 190 cicli.', 'pipeline',
      { ottimizzazioni: REG, tempi: { salti: 'duebit' } }),
    programma(salti(valoriCasuali(128).sort((a, b) => a - b)), 'Dati ordinati, ma con il predittore statico BTFN: indietro preso, avanti no.', 'Esegui con predittore statico',
      'Tornano circa 1 100 salti sbagliati, come con i dati casuali. Il predittore statico non guarda i dati.', 'pipeline',
      { ottimizzazioni: REG, tempi: { salti: 'btfn' } }),
  ],
  perche: [
    'Una pipeline non sa se un salto condizionale sarà preso finché non lo calcola, verso la fine di EX. Nel frattempo prosegue lungo il percorso previsto. Se la previsione sbaglia, scarta le istruzioni già lette e riparte dal bersaglio giusto. Questa è la penalità di salto sbagliato: qui costa due cicli per salto, ma nei processori reali, con pipeline più lunghe, costa molto di più.',
    'Il predittore statico BTFN prende i salti all\'indietro, che di solito chiudono i cicli, e non prende quelli in avanti. Non guarda i dati: sul salto che salta la somma sbaglia circa la metà delle volte, qualunque sia l\'ordine del vettore. Il predittore a 2 bit tiene per ogni salto un contatore a due bit: serve un\'abitudine stabile per funzionare. Sui dati ordinati il salto resta uguale per lunghi tratti, il contatore lo impara, e sbaglia solo quando la direzione cambia.',
    'Sui dati casuali nessun predittore fa molto: il salto è preso circa a metà e quasi metà delle previsioni sbaglia. Nel modello, la differenza nei cicli è piccola, circa il 4%, perché ogni salto sbagliato costa solo due cicli. La differenza nei salti sbagliati, invece, è di circa tredici volte: il numero di errori va letto insieme alla penalità del processore reale.',
  ],
  verifica: [
    { domanda: 'Perché i dati ordinati rendono efficace il predittore a 2 bit?', risposta: 'Il salto mantiene la stessa direzione per lunghi tratti, e il contatore cambia previsione solo quando la direzione cambia davvero.' },
    { domanda: 'Che cosa fa il predittore BTFN?', risposta: 'Predice preso per i salti all\'indietro e non preso per quelli in avanti. Non usa lo storico e quindi non impara.' },
    { domanda: 'Perché un contatore a due bit non cambia previsione al primo errore?', risposta: 'Serve un errore di seguito per uscire dalla previsione attuale: un solo elemento anomalo non fa cambiare la direzione prevista.' },
  ],
},
{
  id: 'arch-compilatore', titolo: 'Che cosa fa il compilatore: ottimizzazioni a confronto', materia: 'Architettura',
  domanda: 'Lo stesso programma, compilato in sei modi diversi: quante istruzioni eseguirà ciascuna versione? Il risultato cambia? Quale ottimizzazione conta di più?',
  passi: [
    programma(lavoroInutile, 'Il confronto compila ed esegue il programma sei volte, una per ogni combinazione di ottimizzazioni.', 'Confronta le sei versioni', 
      'Riga «nessuna»: circa 3 070 istruzioni eseguite e circa 4 930 cicli. Riga «solo registri»: circa 1 160 istruzioni, con 0 accessi in memoria. Riga «tutte»: circa 460 istruzioni e 730 cicli. Tutte le righe danno lo stesso risultato.', 'confronto'),
    programma(lavoroInutile, 'Solo l\'ottimizzazione dei registri, nella scheda Pipeline.', 'Esegui con registri',
      'Cicli circa 2 000, cioè circa 1,72 per istruzione. Nessun accesso alla memoria dati: le variabili vivono nei registri.', 'pipeline', { ottimizzazioni: REG }),
  ],
  perche: [
    'Il compilatore traduce il sorgente in una rappresentazione intermedia e poi in assembly. Le ottimizzazioni cambiano il codice intermedio senza cambiare il significato: il programma deve dare lo stesso risultato e lo stesso codice di uscita. La tabella del confronto controlla proprio questo.',
    'Senza ottimizzazioni ogni variabile locale vive nello stack, e ogni lettura o scrittura è un accesso alla memoria, con il suo costo di cache e di load-use. L\'ottimizzazione dei registri tiene le variabili nei registri: da sola fa scendere le istruzioni da circa 3 070 a circa 1 160. Le altre tagliano il lavoro inutile: costanti calcolate in compilazione, sottoespressioni comuni calcolate una volta sola, codice morto eliminato.',
    'Le ottimizzazioni si sommano: tutte insieme portano da circa 3 070 a circa 460 istruzioni. Per questo il confronto guarda anche i cicli, che tengono conto degli accessi in memoria, non solo il numero di istruzioni.',
  ],
  verifica: [
    { domanda: 'Perché l\'ottimizzazione dei registri pesa di più sui cicli?', risposta: 'Ogni accesso allo stack passa dalla cache e può mancare o causare un load-use. Un registro costa molto meno.' },
    { domanda: 'Quando un\'ottimizzazione è corretta?', risposta: 'Quando il programma dà lo stesso risultato e lo stesso codice di uscita di prima. Per questo la tabella controlla la colonna Risultato.' },
    { domanda: 'Che cos\'è il codice morto?', risposta: 'Codice il cui risultato non viene mai letto. Può essere tolto senza cambiare il comportamento del programma.' },
  ],
},
];
