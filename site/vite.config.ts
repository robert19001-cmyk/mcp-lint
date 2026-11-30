import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

// The page shows the version from package.json, so a release updates the site by itself.
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

const base = process.env.SITE_BASE ?? '/';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base,
  plugins: [
    {
      name: 'mcp-lint-version',
      transformIndexHtml: (html) => html.replaceAll('%MCP_LINT_VERSION%', pkg.version),
    },
  ],
  resolve: {
    alias: {
      'node:fs/promises': fileURLToPath(new URL('./src/node-stub.ts', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 4731,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
