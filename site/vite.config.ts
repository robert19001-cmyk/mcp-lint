import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import pkg from '../package.json' with { type: 'json' };
import { referenceCatalogue } from './docs/catalogue.ts';
import { referenceChangelog } from './docs/changelog.ts';

const sitePath = (path: string) => fileURLToPath(new URL(path, import.meta.url));

process.env.VITE_MCP_LINT_VERSION = pkg.version;
// Substitute the full URL so the encoded server name cannot interrupt Vite's HTML token.
process.env.VITE_MCP_LINT_REGISTRY_RELEASE =
  `https://registry.modelcontextprotocol.io/v0.1/servers/${encodeURIComponent(pkg.mcpName)}/versions/${pkg.version}`;

export default defineConfig({
  root: sitePath('.'),
  plugins: [referenceCatalogue(), referenceChangelog()],
  base: process.env.SITE_BASE ?? '/',
  server: { host: '127.0.0.1', port: 4731, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      input: [sitePath('./index.html'), sitePath('./docs/index.html'), sitePath('./evidence/index.html')],
    },
  },
});
