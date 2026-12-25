// Ciò che l'interfaccia mostra del sistema operativo, letto dalla memoria del kernel senza disturbarlo.
export interface VistaProcesso { indice: number; pid: number; padre: number; stato: number; nome: string; priorita: number; prioritaEffettiva: number; scatti: number; pageFault: number; attende: number }
export interface VistaSistema {
  corrente: number;                        // indice in tabella, -1 se nessuno
  processi: VistaProcesso[];
  semafori: { indice: number; valore: number; possessore: number; coda: number[] }[];
  riquadri: Uint8Array;                    // per ogni pagina fisica assegnabile quanti la usano (0 libera)
  proprietari: Int8Array;                  // indice del primo processo che la mappa, -1 se nessuno o kernel
  pagine: { virtuale: number; fisica: number; bandierine: number }[]; // del processo corrente
  storia: Int8Array;                       // chi ha avuto ciascuno degli ultimi scatti, -1 = nessuno
  politica: number;
  file: { nome: string; dimensione: number }[];
}
