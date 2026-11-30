#!/usr/bin/env node
// Prints the CHANGELOG.md section for a version: node scripts/release-notes.mjs 1.0.5
import { readFileSync } from 'node:fs';

const version = process.argv[2];
const text = readFileSync('CHANGELOG.md', 'utf8');
const lines = text.split('\n');
const start = lines.findIndex((l) => new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`).test(l));
if (start === -1) {
  console.log(`Release ${version}. See CHANGELOG.md.`);
  process.exit(0);
}
let end = lines.findIndex((l, i) => i > start && /^## \[/.test(l));
if (end === -1) end = lines.length;
console.log(lines.slice(start + 1, end).join('\n').trim());
