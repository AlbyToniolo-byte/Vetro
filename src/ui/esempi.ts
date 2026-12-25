// Programmi pronti. Ognuno mette in luce qualcosa di preciso, detto in `cosa`.
export interface Esempio { nome: string; cosa: string; sorgente: string }
export const ESEMPI: Esempio[] = [
{ nome: 'Fattoriale', cosa: 'La ricorsione costruisce la pila: guarda sp scendere a ogni chiamata.', sorgente: `int fattoriale(int n) {
  if (n <= 1) return 1;
  return n * fattoriale(n - 1);
}

int main() {
  int f = fattoriale(6);
  stampa_testo("6! = ");
  stampa(f);
  stampa_car('\\n');
  return 0;
}
` },
{ nome: 'Ordinamento', cosa: 'Cicli annidati e scambi: confronta accessi in memoria con e senza registri.', sorgente: `int dati[10] = {42, 7, 19, 3, 88, 1, 56, 23, 5, 64};

void scambia(int* a, int* b) {
  int t = *a;
  *a = *b;
  *b = t;
}

void ordina(int* v, int n) {
  for (int i = 0; i < n - 1; i++) {
    int min = i;
    for (int j = i + 1; j < n; j++) {
      if (v[j] < v[min]) min = j;
    }
    if (min != i) scambia(&v[i], &v[min]);
  }
}

int main() {
  ordina(dati, 10);
  for (int i = 0; i < 10; i++) {
    stampa(dati[i]);
    stampa_car(' ');
  }
  stampa_car('\\n');
  return dati[0];
}
` },
{ nome: 'Lista concatenata', cosa: 'Puntatori e struct: ogni freccia è una lettura che dipende dalla precedente.', sorgente: `struct Nodo {
  int valore;
  struct Nodo* prossimo;
};

struct Nodo riserva[16];
int usati = 0;

struct Nodo* nuovo(int valore, struct Nodo* prossimo) {
  struct Nodo* n = &riserva[usati++];
  n->valore = valore;
  n->prossimo = prossimo;
  return n;
}

struct Nodo* rovescia(struct Nodo* testa) {
  struct Nodo* fatta = NULL;
  while (testa) {
    struct Nodo* dopo = testa->prossimo;
    testa->prossimo = fatta;
    fatta = testa;
    testa = dopo;
  }
  return fatta;
}

void mostra(struct Nodo* n) {
  for (; n; n = n->prossimo) {
    stampa(n->valore);
    stampa_testo(n->prossimo ? " -> " : "\\n");
  }
}

int main() {
  struct Nodo* lista = NULL;
  for (int i = 5; i > 0; i--) lista = nuovo(i * i, lista);
  mostra(lista);
  lista = rovescia(lista);
  mostra(lista);
  return 0;
}
` },
{ nome: 'Righe o colonne', cosa: 'La stessa somma in due ordini: apri Cache e guarda cambiare i miss.', sorgente: `const int N = 32;
int m[N][N];

int per_righe() {
  int s = 0;
  for (int r = 0; r < N; r++)
    for (int c = 0; c < N; c++) s += m[r][c];
  return s;
}

int per_colonne() {
  int s = 0;
  for (int c = 0; c < N; c++)
    for (int r = 0; r < N; r++) s += m[r][c];
  return s;
}

int main() {
  for (int r = 0; r < N; r++)
    for (int c = 0; c < N; c++) m[r][c] = r ^ c;
  // Prova a togliere una delle due chiamate e confronta i cicli.
  int a = per_righe();
  int b = per_colonne();
  stampa(a);
  stampa_car(' ');
  stampa(b);
  stampa_car('\\n');
  return a == b ? 0 : 1;
}
` },
{ nome: 'Crivello di Eratostene', cosa: 'Un array di char e un salto facile da prevedere, uno no.', sorgente: `const int MAX = 200;
char composto[MAX + 1];

int main() {
  int quanti = 0;
  for (int i = 2; i <= MAX; i++) {
    if (composto[i]) continue;
    quanti++;
    stampa(i);
    stampa_car(' ');
    for (int j = i * i; j <= MAX; j += i) composto[j] = 1;
  }
  stampa_testo("\\nprimi trovati: ");
  stampa(quanti);
  stampa_car('\\n');
  return quanti;
}
` },
{ nome: 'Lavoro inutile', cosa: 'Fatto per le ottimizzazioni: accendile una per una e guarda sparire le righe.', sorgente: `int area(int base, int altezza) {
  int scala = 4 * 2 - 7;          // costante: vale 1
  int prima = base * altezza;
  int ancora = base * altezza;    // la stessa espressione di sopra
  int mai_letta = base * 1000;    // nessuno la usa
  if (scala != 1) return -1;      // non succede mai
  return (prima + ancora) / 2 * scala;
}

int main() {
  int somma = 0;
  for (int i = 1; i <= 50; i++) somma += area(i, i + 1);
  stampa(somma);
  stampa_car('\\n');
  return 0;
}
` },
{ nome: 'Torri di Hanoi', cosa: 'Due chiamate ricorsive: la pila respira a ogni mossa.', sorgente: `int mosse = 0;

void hanoi(int n, char da, char a, char con) {
  if (n == 0) return;
  hanoi(n - 1, da, con, a);
  mosse++;
  stampa(n);
  stampa_testo(": ");
  stampa_car(da);
  stampa_testo(" > ");
  stampa_car(a);
  stampa_car('\\n');
  hanoi(n - 1, con, a, da);
}

int main() {
  hanoi(3, 'A', 'C', 'B');
  return mosse;
}
` },
{ nome: 'Otto regine', cosa: 'Tanto lavoro vero: circa mezzo milione di istruzioni. Provalo al massimo.', sorgente: `const int N = 8;
int colonna[N];
int soluzioni = 0;

int libera(int r, int c) {
  for (int i = 0; i < r; i++) {
    int d = colonna[i] - c;
    if (d == 0 || d == r - i || d == i - r) return 0;
  }
  return 1;
}

void prova(int r) {
  if (r == N) {
    soluzioni++;
    return;
  }
  for (int c = 0; c < N; c++) {
    if (libera(r, c)) {
      colonna[r] = c;
      prova(r + 1);
    }
  }
}

int main() {
  prova(0);
  stampa(soluzioni);
  stampa_testo(" soluzioni\\n");
  return 0;
}
` },
];
