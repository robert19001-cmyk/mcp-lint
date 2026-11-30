import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { preview } from 'vite';

const [output] = process.argv.slice(2);
assert.ok(output, 'Site QA output directory required');
assert.ok((await stat('site/dist/index.html')).isFile(), 'Build the candidate site before testing it.');

const server = await preview({
  configFile: false,
  root: resolve('site'),
  preview: { host: '127.0.0.1', port: 0, strictPort: true },
});

try {
  const address = server.httpServer.address();
  assert.equal(address?.address, '127.0.0.1', 'Site QA server must listen on loopback');
  const child = spawn(process.execPath, [
    'site/qa/site.mjs', 'http://127.0.0.1:' + address.port, resolve(output), 'browser',
  ], { stdio: 'inherit' });
  const [code, signal] = await once(child, 'exit');
  if (code !== 0) throw new Error('Candidate browser QA failed (' + (signal ?? code) + ').');
} finally {
  await server.close();
}
