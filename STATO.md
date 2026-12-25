# Stato
- Finiti e provati i sette strati: CPU e assembler; compilatore; interfaccia; ottimizzazioni; pipeline e cache; sistema operativo; 15 esperimenti guidati. 370 test verdi, build pulita.
- Confronto su programmi casuali: 5580 programmi, nessuna divergenza. Il confronto scopre 8 difetti su 8 inseriti apposta.
- Due revisioni critiche indipendenti: tutti i difetti riprodotti sono corretti, con un test ciascuno (tranne il contrasto dei colori, corretto nel CSS).
- In corso: niente.
- Non provato: Safari e Firefox, telefono fisico, lettore di schermo, sessioni di molte ore.
- Aggiunti dopo: pipeline e cache anche sotto il sistema operativo (a richiesta), istantanee per tornare indietro in fretta, file della shell conservati nel browser.
- Prossimo passo: usarlo per ripassare e annotare che cosa manca.
- Avvio: `npm run dev` (porta 5200). Test: `npm test`.
