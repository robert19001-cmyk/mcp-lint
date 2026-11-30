import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineConfig } from 'vite';
import { referenceCatalogue } from './docs/catalogue.ts';

const require = createRequire(import.meta.url);
const release = 'mcp-lint-stable';
const recoveryEntry = pathToFileURL(require.resolve(`${release}/recover`));
const { version } = require(fileURLToPath(new URL('../../package.json', recoveryEntry)));
const sitePath = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Keep the browser on the published release. The recover barrel also pulls in Node stdio.
process.env.VITE_MCP_LINT_VERSION = version;

export default defineConfig({
  root: sitePath('.'),
  plugins: [referenceCatalogue()],
  base: process.env.SITE_BASE ?? '/',
  resolve: {
    alias: {
      '@stable-recovery': fileURLToPath(new URL('./score.js', recoveryEntry)),
    },
  },
  server: { host: '127.0.0.1', port: 4731, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      input: [sitePath('./index.html'), sitePath('./docs/index.html'), sitePath('./evidence/index.html')],
    },
  },
});
