// Il motore quando gira il sistema operativo: sceglie quale codice mostrare e legge le strutture del kernel dalla RAM.
import type { Tipo } from '../contratti/lingua.ts';
import { dimTipo } from '../contratti/lingua.ts';
import { RAM_BASE } from '../contratti/macchina.ts';
import { Macchina } from '../cpu/macchina.ts';
import { Motore } from '../motore/motore.ts';
import type { Vista } from '../motore/protocollo.ts';
import { costruisciSistema } from './costruisci.ts';
import type { Sistema } from './costruisci.ts';
import type { VistaProcesso, VistaSistema } from './vista.ts';

const N_PAGINE = 960, PRIMA_PAGINA = 0x8004_0000, MAX_PROC = 16, MAX_SEM = 16, N_STORIA = 128;

export class MotoreSistema extends Motore {
  readonly sorgenti: Record<string, string>;
  // `declare`: un campo vero verrebbe riazzerato dopo super(), che ha già chiamato avvia().
  declare private disco: Uint8Array;
  declare private dati: DataView;

  constructor(s: Sistema) { super(s.unita, undefined, s.disco); this.sorgenti = s.sorgenti; this.disco = s.disco; }
  static accendi(extra: Record<string, string> = {}): MotoreSistema { return new MotoreSistema(costruisciSistema(extra)); }

  protected override avvia(disco = this.disco): void {
    this.m = new Macchina();
    this.m.carica(this.unita.kernel!.programma);
    this.m.disco.set(disco!);
    this.dati = new DataView(this.m.ram.buffer, this.m.ram.byteOffset);
    // Un avvio completo sono milioni di istruzioni: qui i tempi restano spenti e si usa il percorso veloce.
    this.tempi = null; this.ultimo = null; this.pila = []; this.daCapo = true;
  }
  override esegui(ms: number, max = Infinity): boolean {
    const fine = performance.now() + ms;
    for (let n = 0; n < max && this.viva;) {
      const passi = this.m.esegui(Math.min(50_000, max - n), this.fermate.size ? this.fermate : undefined);
      n += passi;
      if (this.m.esito === 'fermata') return false;
      // wfi: nessuno è pronto. Si torna all'ospite, che può aspettare i tasti senza consumare il Mac.
      if (this.m.esito === 'attesa' || performance.now() > fine) break;
    }
    this.pila = []; this.ultimo = null; // il percorso veloce non tiene il conto delle chiamate
    return this.viva;
  }

  // Rifare la storia del sistema con gli eventi sarebbe lento: si corre fino a destinazione e si cerca la riga solo nell'ultimo tratto.
  protected override percorri(n: number): void { while (this.m.istruzioni < n && this.viva) this.m.esegui(Math.min(n, this.ridaiIngressi()) - this.m.istruzioni); this.ridaiIngressi(); }
  protected override inizioRicerca(n: number): number { return Math.max(0, n - 20_000); }

  // ---- Lettura delle strutture del kernel, usando i tipi del suo stesso sorgente ----
  private ind(nome: string): number { return this.unita.kernel!.programma.simboli.get(nome)!; }
  private int(ind: number): number { const o = ind - RAM_BASE; return o >= 0 && o + 4 <= this.m.ram.length ? this.dati.getInt32(o, true) : 0; }
  private campo(struttura: string, base: number, nome: string): { ind: number; tipo: Tipo } {
    const c = this.unita.kernel!.albero.structs.get(struttura)!.campi.find(x => x.nome === nome)!;
    return { ind: base + c.offset, tipo: c.tipo };
  }
  private grande(struttura: string): number { return dimTipo({ k: 'struct', nome: struttura }, this.unita.kernel!.albero.structs); }
  private testo(ind: number, max: number): string { let s = ''; for (let i = 0; i < max; i++) { const b = this.m.ram[ind - RAM_BASE + i]!; if (!b) break; s += String.fromCharCode(b); } return s; }
  private base(i: number): number { return this.ind('tabella') + i * this.grande('Processo'); }
  private proc(i: number, nome: string): number { return this.int(this.campo('Processo', this.base(i), nome).ind); }
  private nomeProcesso(i: number): string { return this.testo(this.campo('Processo', this.base(i), 'nome').ind, 20); }

  protected override nomeUnita(): string {
    if (this.m.modo === 3) return 'kernel';
    const n = this.nomeProcesso(this.int(this.ind('corrente')));
    return this.unita[n] ? n : 'kernel';
  }
  /** La memoria di un processo si guarda con i suoi indirizzi virtuali, senza provocare page fault. */
  protected override leggi(ind: number, dim: 1 | 4): number | null {
    const t = this.m.traduci(ind >>> 0, 'R');
    return 'fisico' in t ? this.m.leggiFisico(t.fisico, dim) : null;
  }
  override mettiFermate(righe: number[]): void {
    // Un punto di arresto vale nell'unità mostrata al momento in cui lo si mette.
    this.fermate = new Set();
    const c = this.unita[this.nomeUnita()]!;
    for (const r of righe) for (const [ind, asm] of c.programma.righe) if (c.origini[asm - 1]?.pos?.riga === r) { this.fermate.add(ind); break; }
  }
  override vista(inCorso: boolean): Vista { return { ...super.vista(inCorso), sistema: this.sistema() }; }

  sistema(): VistaSistema {
    const processi: VistaProcesso[] = [];
    for (let i = 0; i < MAX_PROC; i++) if (this.proc(i, 'stato')) processi.push({
      indice: i, pid: this.proc(i, 'pid'), padre: this.proc(i, 'padre'), stato: this.proc(i, 'stato'), nome: this.nomeProcesso(i),
      priorita: this.proc(i, 'priorita'), prioritaEffettiva: this.proc(i, 'effettiva'), scatti: this.proc(i, 'scatti'),
      pageFault: this.proc(i, 'page_fault'), attende: this.proc(i, 'semaforo') });
    const semafori: VistaSistema['semafori'] = [];
    for (let s = 0; s < MAX_SEM; s++) {
      const b = this.ind('semafori') + s * this.grande('Semaforo'), v = (n: string) => this.int(this.campo('Semaforo', b, n).ind);
      if (v('usato')) semafori.push({ indice: s, valore: v('valore'), possessore: v('possessore'),
        coda: Array.from({ length: Math.min(MAX_PROC, Math.max(0, v('in_coda'))) }, (_, k) => this.int(this.campo('Semaforo', b, 'coda').ind + k * 4)) });
    }
    const usi = this.ind('usi') - RAM_BASE, proprietari = new Int8Array(N_PAGINE).fill(-1), corrente = this.int(this.ind('corrente'));
    const pagine: VistaSistema['pagine'] = [];
    // Si percorrono le vere tabelle delle pagine, come farebbe l'hardware.
    for (const p of processi) {
      const radice = this.proc(p.indice, 'tabella') >>> 0;
      if (!radice) continue;
      const segna = (fisica: number) => { const k = (fisica - PRIMA_PAGINA) / 4096; if (k >= 0 && k < N_PAGINE && proprietari[k] === -1) proprietari[k] = p.indice; };
      segna(radice);
      for (let a = 0; a < 512; a++) {
        const v1 = this.int(radice + a * 4); if (!(v1 & 1)) continue;
        const t = ((v1 >>> 10) << 12) >>> 0; segna(t);
        for (let b = 0; b < 1024; b++) {
          const v2 = this.int(t + b * 4); if (!(v2 & 1)) continue;
          const fisica = ((v2 >>> 10) << 12) >>> 0; segna(fisica);
          if (p.indice === corrente) pagine.push({ virtuale: ((a << 22) | (b << 12)) >>> 0, fisica, bandierine: v2 & 1023 });
        }
      }
    }
    const scatti = this.int(this.ind('scatti')), st = this.ind('storia') - RAM_BASE, n = Math.min(scatti, N_STORIA);
    const storia = Int8Array.from({ length: n }, (_, k) => this.m.ram[st + (scatti - n + k) % N_STORIA]! - 1);
    const file: VistaSistema['file'] = [];
    for (let i = 0; i < 32; i++) { const b = this.ind('directory') + i * 32; if (this.int(b + 28)) file.push({ nome: this.testo(b, 20), dimensione: this.int(b + 20) }); }
    return { corrente, processi, semafori, riquadri: this.m.ram.slice(usi, usi + N_PAGINE), proprietari, pagine, storia, politica: this.int(this.ind('politica')), file };
  }
}
