import { describe, it, expect } from 'vitest';
import {
  rankRows,
  toRankRow,
  formatRankTerminal,
  formatRankMarkdown,
  formatRankJson,
  type RankRow,
  type RankSortKey,
} from '../../src/cli/commands/rank.js';
import { uniqueSourceName } from '../../src/core/snapshot.js';
import type { SnapshotScore } from '../../src/core/snapshot.js';

function row(name: string, over: Partial<RankRow> = {}): RankRow {
  return {
    name,
    source: `${name}.json`,
    tools: 10,
    errors: 0,
    warnings: 5,
    score: 80,
    grade: 'B',
    measured: true,
    ...over,
  };
}

const SORTS: RankSortKey[] = ['score', 'errors', 'warnings', 'tools'];

describe('rankRows', () => {
  const rows = [
    row('mid', { score: 60, errors: 3, warnings: 9 }),
    row('top', { score: 95, errors: 0, warnings: 1 }),
    row('bottom', { score: 20, errors: 8, warnings: 20 }),
  ];

  it('sorts by score descending', () => {
    expect(rankRows(rows, 'score').map((r) => r.name)).toEqual(['top', 'mid', 'bottom']);
  });

  it('sorts by fewest errors first', () => {
    expect(rankRows(rows, 'errors').map((r) => r.name)).toEqual(['top', 'mid', 'bottom']);
  });

  it('sorts by fewest warnings first', () => {
    expect(rankRows(rows, 'warnings').map((r) => r.name)).toEqual(['top', 'mid', 'bottom']);
  });

  it('sorts by most tools first', () => {
    const varied = [row('few', { tools: 3 }), row('many', { tools: 25 })];
    expect(rankRows(varied, 'tools').map((r) => r.name)).toEqual(['many', 'few']);
  });

  it('breaks ties alphabetically and never mutates the input', () => {
    const tied = [row('zeta', { score: 70 }), row('alpha', { score: 70 })];
    expect(rankRows(tied, 'score').map((r) => r.name)).toEqual(['alpha', 'zeta']);
    expect(tied.map((r) => r.name)).toEqual(['zeta', 'alpha']);
  });

  it('accepts every documented sort key', () => {
    for (const sort of SORTS) {
      expect(() => rankRows(rows, sort)).not.toThrow();
    }
  });
});

describe('toRankRow', () => {
  it('carries every measured field from a snapshot score', () => {
    const scored: SnapshotScore = {
      source: '/tmp/x.json',
      baseName: 'x',
      tools: 12,
      errors: 2,
      warnings: 30,
      score: 55,
      grade: 'C',
      measured: true,
    };
    expect(toRankRow(scored, 'pretty-name')).toEqual({
      name: 'pretty-name',
      source: '/tmp/x.json',
      tools: 12,
      errors: 2,
      warnings: 30,
      score: 55,
      grade: 'C',
      measured: true,
    });
  });
});

describe('uniqueSourceName', () => {
  it('keeps the file basename when free', () => {
    const taken = new Set<string>();
    expect(uniqueSourceName('/a/headroom.json', taken)).toBe('headroom');
    expect(uniqueSourceName('/b/ffmpeg.json', taken)).toBe('ffmpeg');
  });

  it('disambiguates collisions with the parent directory', () => {
    const taken = new Set<string>(['snapshots']);
    expect(uniqueSourceName('/one/snapshots.json', taken)).toBe('one-snapshots');
    expect(uniqueSourceName('/two/snapshots.json', taken)).toBe('two-snapshots');
  });

  it('adds a counter when even the directory cannot disambiguate', () => {
    const taken = new Set<string>(['snapshots', 'x-snapshots']);
    expect(uniqueSourceName('/x/snapshots.json', taken)).toBe('x-snapshots-2');
  });
});

describe('formatRankTerminal', () => {
  const rows = [row('winner', { score: 99, grade: 'A' }), row('loser', { score: 12, grade: 'F' })];

  it('renders a header, medals for the podium, and the sort footer', () => {
    const out = formatRankTerminal(rows, 'score', true);
    expect(out).toContain('SERVER');
    expect(out).toContain('🥇');
    expect(out).toContain('winner');
    expect(out).toContain('loser');
    expect(out).toContain('Sorted by score');
  });

  it('flags unmeasured rows', () => {
    const out = formatRankTerminal([row('empty', { score: 0, grade: 'F', measured: false })], 'score', true);
    expect(out).toContain('not measured');
  });

  it('says so when there is nothing to rank', () => {
    expect(formatRankTerminal([], 'score', true)).toContain('No snapshots ranked');
  });
});

describe('formatRankMarkdown', () => {
  it('renders a pipe table with a medal on the winner', () => {
    const out = formatRankMarkdown([row('a', { score: 91 }), row('b', { score: 40 })], 'score');
    expect(out).toContain('| # | Server | Tools |');
    expect(out).toContain('🥇 a');
    expect(out).toContain('| 2 | 🥈 b |');
    expect(out).toContain('Sorted by score');
  });
});

describe('formatRankJson', () => {
  it('round-trips rows and records the sort key', () => {
    const rows = [row('a'), row('b')];
    const parsed = JSON.parse(formatRankJson(rows, 'errors'));
    expect(parsed.sortedBy).toBe('errors');
    expect(parsed.rows).toEqual(rows);
  });
});