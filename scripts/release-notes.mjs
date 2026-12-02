#!/usr/bin/env node
// Prints the release changelog, optionally with limitations from the product manifest.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderReleaseLimitations } from './product-sync.mjs';

const [version, productPath] = process.argv.slice(2);
const text = readFileSync('CHANGELOG.md', 'utf8');
const lines = text.split('\n');
const start = lines.findIndex((l) => new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`).test(l));
const end = lines.findIndex((l, i) => i > start && /^## \[/.test(l));
const notes = start === -1 ? `Release ${version}. See CHANGELOG.md.`
  : lines.slice(start + 1, end === -1 ? lines.length : end).join('\n').trim();
if (productPath) {
  const manifest = JSON.parse(readFileSync(productPath, 'utf8'));
  assert.equal(manifest.version, version, 'Product manifest version differs from release notes');
  console.log(notes + '\n\n' + renderReleaseLimitations(manifest));
} else {
  console.log(notes);
}
