import { defineConfig } from 'vite';
// base relativa: la cartella dist funziona anche servita da una sottodirectory.
export default defineConfig({ base: './', worker: { format: 'es' }, build: { target: 'es2023' } });
