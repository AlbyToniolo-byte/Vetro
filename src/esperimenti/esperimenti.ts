// L'elenco completo degli esperimenti, nell'ordine in cui conviene farli: prima il sistema operativo, poi l'architettura, poi gli algoritmi.
import type { Esperimento } from './tipi.ts';
import { ESPERIMENTI_SISTEMA } from './sistema.ts';
import { ESPERIMENTI_ARCHITETTURA } from './architettura.ts';
import { ESPERIMENTI_ALGORITMI } from './algoritmi.ts';

export const ESPERIMENTI: Esperimento[] = [...ESPERIMENTI_SISTEMA, ...ESPERIMENTI_ARCHITETTURA, ...ESPERIMENTI_ALGORITMI];
