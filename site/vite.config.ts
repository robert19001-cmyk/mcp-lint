import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import pkg from '../package.json' with { type: 'json' };
import { referenceCatalogue } from './docs/catalogue.ts';
import { referenceChangelog } from './docs/changelog.ts';
import { referenceEvidence } from './research/evidence.ts';
import { homeData } from './home-data.ts';
import manifest from './release-capabilities.json' with { type: 'json' };

const sitePath = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const base = process.env.SITE_BASE ?? '/';
const publishedVersion = process.env.SITE_PUBLISHED_VERSION ?? manifest.verifiedVersion;
if (!/^\d+\.\d+\.\d+$/.test(publishedVersion)) {
  throw new Error('SITE_PUBLISHED_VERSION must name a published stable MCP-Lint release.');
}
if (publishedVersion !== pkg.version) {
  throw new Error(`Website source is version ${pkg.version}, but the verified release is ${publishedVersion}. Set SITE_PUBLISHED_VERSION after publication or check out the published release source.`);
}

process.env.VITE_MCP_LINT_VERSION = publishedVersion;
process.env.VITE_MCP_LINT_REGISTRY_RELEASE =
  `https://registry.modelcontextprotocol.io/v0.1/servers/${encodeURIComponent(pkg.mcpName)}/versions/${publishedVersion}`;

export default defineConfig({
  root: sitePath('.'),
  plugins: [referenceCatalogue(), referenceChangelog(), referenceEvidence(), homeData(publishedVersion, base)],
  base,
  server: { host: '127.0.0.1', port: 4741, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      input: ['./index.html', './docs/index.html', './evidence/index.html', './research/index.html',
        './rules/index.html', './changelog/index.html', './playground/index.html', './recovery/index.html', './studio/index.html', './studio/resilience/index.html'].map(sitePath),
    },
  },
});
