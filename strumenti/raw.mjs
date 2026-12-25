// Vite capisce `import testo from './x.vt?raw'`; questo insegna la stessa cosa a Node, per i test.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
registerHooks({
  load(url, contesto, prossimo) {
    if (!url.endsWith('?raw')) return prossimo(url, contesto);
    return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(readFileSync(new URL(url.slice(0, -4)), 'utf8'))}` };
  },
});
