import { readFileSync } from 'node:fs';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const paths = process.argv.slice(2);
if (paths.length === 0) {
  console.error('Usage: node validate-snapshots.mjs <snapshot.json> [...]');
  process.exitCode = 1;
}

for (const path of paths) {
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    const tools = Array.isArray(data) ? data :
      isObject(data) && Array.isArray(data.tools) ? data.tools :
      isObject(data) && isObject(data.result) && Array.isArray(data.result.tools)
        ? data.result.tools : null;
    if (!tools || tools.length === 0) {
      throw new Error('Expected a non-empty MCP tools array.');
    }
    for (const [index, tool] of tools.entries()) {
      if (!isObject(tool) || typeof tool.name !== 'string' || !tool.name.trim()) {
        throw new Error(`Tool at index ${index} must be an object with a non-empty name.`);
      }
      if (!isObject(tool.inputSchema)) {
        throw new Error(`Tool at index ${index} must have an inputSchema object.`);
      }
    }
    console.log(`OK: ${path} (${tools.length} tools)`);
  } catch (error) {
    console.error(`Invalid snapshot ${path}: ${error.message}`);
    process.exitCode = 1;
  }
}
