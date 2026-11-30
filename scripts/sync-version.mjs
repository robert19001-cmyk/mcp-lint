#!/usr/bin/env node
// Copies package.json "version" into server.json (top-level and npm package entries).
// Runs automatically from the npm "version" lifecycle (npm version patch|minor|major)
// and in the Release workflow. Use --check to fail instead of writing.
import { readFileSync, writeFileSync } from 'node:fs';

const check = process.argv.includes('--check');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const server = JSON.parse(readFileSync('server.json', 'utf8'));

let changed = false;
if (server.version !== pkg.version) { server.version = pkg.version; changed = true; }
for (const p of server.packages ?? []) {
  if (p.registryType === 'npm' && p.identifier === pkg.name && p.version !== pkg.version) {
    p.version = pkg.version; changed = true;
  }
}
if (pkg.mcpName && server.name !== pkg.mcpName) {
  console.error(`server.json name "${server.name}" != package.json mcpName "${pkg.mcpName}"`);
  process.exit(1);
}
if (check) {
  if (changed) { console.error(`server.json is not at version ${pkg.version}. Run: npm run version:sync`); process.exit(1); }
  console.log(`server.json matches ${pkg.version}`);
} else if (changed) {
  writeFileSync('server.json', JSON.stringify(server, null, 2) + '\n');
  console.log(`server.json -> ${pkg.version}`);
}
