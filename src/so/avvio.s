# L'unico assembly del sistema: ciò che il linguaggio non può esprimere (registri di controllo, cambio di contesto).
# mscratch contiene sempre l'indirizzo di regs[] del processo in esecuzione.
_start:
  la sp, cima_pila_kernel
  la t0, trappola
  csrw mtvec, t0
  li t0, 0x80              # abilita la sola interruzione del timer
  csrw mie, t0
  csrw mstatus, t0         # MPIE = 1, MPP = 0: la prossima mret scende in modo utente
  call avvia               # restituisce i registri del primo processo
  j riprendi

trappola:
  csrrw t6, mscratch, t6   # scambia: ora t6 punta a regs[], e mscratch conserva il t6 dell'utente
  sw ra, 4(t6)
  sw sp, 8(t6)
  sw gp, 12(t6)
  sw tp, 16(t6)
  sw t0, 20(t6)
  sw t1, 24(t6)
  sw t2, 28(t6)
  sw s0, 32(t6)
  sw s1, 36(t6)
  sw a0, 40(t6)
  sw a1, 44(t6)
  sw a2, 48(t6)
  sw a3, 52(t6)
  sw a4, 56(t6)
  sw a5, 60(t6)
  sw a6, 64(t6)
  sw a7, 68(t6)
  sw s2, 72(t6)
  sw s3, 76(t6)
  sw s4, 80(t6)
  sw s5, 84(t6)
  sw s6, 88(t6)
  sw s7, 92(t6)
  sw s8, 96(t6)
  sw s9, 100(t6)
  sw s10, 104(t6)
  sw s11, 108(t6)
  sw t3, 112(t6)
  sw t4, 116(t6)
  sw t5, 120(t6)
  csrr t0, mscratch
  sw t0, 124(t6)           # il t6 originale
  csrr t0, mepc
  sw t0, 128(t6)           # il pc sta dopo i 32 registri
  la sp, cima_pila_kernel  # il kernel riparte ogni volta da una pila vuota
  call trap_kernel         # decide chi prosegue e ne restituisce i registri
riprendi:
  mv t6, a0
  csrw mscratch, t6
  lw t0, 128(t6)
  csrw mepc, t0
  lw ra, 4(t6)
  lw sp, 8(t6)
  lw gp, 12(t6)
  lw tp, 16(t6)
  lw t0, 20(t6)
  lw t1, 24(t6)
  lw t2, 28(t6)
  lw s0, 32(t6)
  lw s1, 36(t6)
  lw a0, 40(t6)
  lw a1, 44(t6)
  lw a2, 48(t6)
  lw a3, 52(t6)
  lw a4, 56(t6)
  lw a5, 60(t6)
  lw a6, 64(t6)
  lw a7, 68(t6)
  lw s2, 72(t6)
  lw s3, 76(t6)
  lw s4, 80(t6)
  lw s5, 84(t6)
  lw s6, 88(t6)
  lw s7, 92(t6)
  lw s8, 96(t6)
  lw s9, 100(t6)
  lw s10, 104(t6)
  lw s11, 108(t6)
  lw t3, 112(t6)
  lw t4, 116(t6)
  lw t5, 120(t6)
  lw t6, 124(t6)
  mret

leggi_causa:
  csrr a0, mcause
  ret
leggi_valore:
  csrr a0, mtval
  ret
scrivi_satp:
  csrw satp, a0
  sfence.vma
  ret
aspetta_interruzione:
  wfi
  ret

.bss
.balign 16
pila_kernel: .zero 8192
cima_pila_kernel:
.text
