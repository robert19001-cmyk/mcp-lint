#!/usr/bin/env node
// Copies the package.json version into the MCP manifest and CLI.
// Runs automatically from the npm "version" lifecycle (npm version patch|minor|major)
// and in the Release workflow. Use --check to fail instead of writing.
import { readFileSync, writeFileSync } from 'node:fs';

const check = process.argv.includes('--check');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const server = JSON.parse(readFileSync('server.json', 'utf8'));
const cliPath = 'src/version.ts';
const cliVersion = `export const VERSION = '${pkg.version}';\n`;
const cliChanged = readFileSync(cliPath, 'utf8') !== cliVersion;
const auditPath = 'tests/fixtures/audit/minimal-tool.baseline.json';
const audit = JSON.parse(readFileSync(auditPath, 'utf8'));
const auditChanged = audit.tool.version !== pkg.version;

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
  if (changed || cliChanged || auditChanged) {
    console.error(`Expected the MCP manifest, CLI and audit baseline at ${pkg.version}. Run: npm run version:sync`);
    process.exit(1);
  }
  console.log(`MCP manifest and CLI match ${pkg.version}`);
} else {
  if (changed) writeFileSync('server.json', JSON.stringify(server, null, 2) + '\n');
  if (cliChanged) writeFileSync(cliPath, cliVersion);
  if (auditChanged) {
    audit.tool.version = pkg.version;
    writeFileSync(auditPath, JSON.stringify(audit, null, 2) + '\n');
  }
}
