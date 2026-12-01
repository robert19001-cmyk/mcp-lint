import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';

const startStdioServer = vi.hoisted(() => vi.fn());
vi.mock('../../src/mcp-server.js', () => ({ startStdioServer }));

it('routes the npm registry arguments to the stdio server', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../../server.json', import.meta.url), 'utf8'));
  const pkg = manifest.packages.find((entry: { registryType: string }) => entry.registryType === 'npm');
  expect(pkg.packageArguments).toEqual([{ type: 'positional', value: 'serve' }]);
  const argv = vi.spyOn(process, 'argv', 'get').mockReturnValue([
    process.execPath, 'mcp-lint', ...pkg.packageArguments.map((arg: { value: string }) => arg.value),
  ]);
  try {
    await import('../../src/index.js');
    expect(startStdioServer).toHaveBeenCalledOnce();
  } finally {
    argv.mockRestore();
  }
});
