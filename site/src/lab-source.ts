import { isMap, isNode, isScalar, isSeq, parseDocument, type Node } from 'yaml';
import type { Diagnostic } from './lint-analysis';

interface SourceLine {
  line: number;
  start: number;
  end: number;
}

function mapEntry(node: Node | null | undefined, property: string): Node | undefined {
  if (!isMap(node)) return;
  for (let index = node.items.length - 1; index >= 0; index--) {
    const pair = node.items[index];
    if (isScalar(pair.key) && pair.key.value === property && isNode(pair.value)) return pair.value;
  }
}

function deepestNode(node: Node, path: string): Node {
  if (!path) return node;
  if (isSeq(node)) {
    const index = /^\[(\d+)\]/.exec(path);
    const item = index && node.items[Number(index[1])];
    if (index && isNode(item)) return deepestNode(item, path.slice(index[0].length).replace(/^\./, ''));
  }
  if (isMap(node)) {
    // A schema property can contain dots. Prefer an exact key over a path prefix.
    const keys = node.items.flatMap(({ key }) =>
      isScalar(key) && typeof key.value === 'string' ? [key.value] : [],
    ).sort((left, right) => right.length - left.length);

    for (const key of keys) {
      if (path !== key && !path.startsWith(`${key}.`) && !path.startsWith(`${key}[`)) continue;
      const child = mapEntry(node, key);
      if (child) return deepestNode(child, path.slice(key.length).replace(/^\./, ''));
    }
  }
  // Missing fields have no location. Highlight the nearest existing parent.
  return node;
}

export function locateSource(source: string, diagnostic: Diagnostic): SourceLine | undefined {
  const { contents } = parseDocument(source, { schema: 'json', uniqueKeys: false });
  if (!contents) return;
  const schema = mapEntry(contents, 'inputSchema');
  const tools = schema ? contents : mapEntry(contents, 'tools') ?? contents;
  let origin: Node | undefined;
  let path = diagnostic.path;

  if (isSeq(tools)) {
    origin = tools.items.find((tool): tool is Node => {
      if (!isNode(tool)) return false;
      const name = mapEntry(tool, 'name');
      return isScalar(name) && name.value === diagnostic.toolName;
    });
  } else if (schema) {
    origin = contents;
  } else if (path === 'inputSchema' || path.startsWith('inputSchema.')) {
    origin = contents;
    path = path.slice('inputSchema'.length).replace(/^\./, '');
  }

  if (!origin) return;
  const node = deepestNode(origin, path);
  const exact = diagnostic.ruleId === 'no-required-false' ? mapEntry(node, 'required') ?? node : node;
  const offset = exact.range?.[0];
  if (offset === undefined) return;

  const start = offset ? source.lastIndexOf('\n', offset - 1) + 1 : 0;
  const end = source.indexOf('\n', offset);
  const line = source.slice(0, start).split('\n').length;
  return { line, start, end: end === -1 ? source.length : end };
}
