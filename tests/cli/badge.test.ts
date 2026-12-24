import { describe, it, expect } from 'vitest';
import {
  buildBadgeSvg,
  escapeXml,
  badgeFileName,
  badgeMarkdown,
  GRADE_COLORS,
  BADGE_LABEL_COLOR,
} from '../../src/core/badge.js';

describe('escapeXml', () => {
  it('escapes the five XML entities', () => {
    expect(escapeXml(`<a & "b" > 'c'`)).toBe('&lt;a &amp; &quot;b&quot; &gt; \'c\'');
  });

  it('leaves plain text untouched', () => {
    expect(escapeXml('mcp-lint')).toBe('mcp-lint');
  });
});

describe('GRADE_COLORS', () => {
  it('maps every grade to a distinct hex colour', () => {
    const grades = ['A', 'B', 'C', 'D', 'F'] as const;
    const values = grades.map((g) => GRADE_COLORS[g]);
    expect(new Set(values).size).toBe(grades.length);
    for (const value of values) expect(value).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('buildBadgeSvg', () => {
  const svg = buildBadgeSvg({ label: 'mcp-lint', value: 'B 87/100', grade: 'B' });

  it('renders one svg document with title and accessible label', () => {
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('aria-label="mcp-lint: B 87/100"');
    expect(svg).toContain('<title>mcp-lint: B 87/100</title>');
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
  });

  it('paints both segments and the grade colour', () => {
    expect(svg).toContain(`fill="${BADGE_LABEL_COLOR}"`);
    expect(svg).toContain(`fill="${GRADE_COLORS.B}"`);
    expect(svg).toContain('fill="#ffffff"');
  });

  it('escapes label and value text', () => {
    const risky = buildBadgeSvg({ label: 'a&b<c>', value: 'Q"x', grade: 'F' });
    expect(risky).toContain('a&amp;b&lt;c&gt;');
    expect(risky).toContain('Q&quot;x');
    expect(risky).not.toContain('<c>');
  });

  it('grows the width deterministically with the text length', () => {
    const widthOf = (text: string) => {
      const match = buildBadgeSvg({ label: 'mcp-lint', value: text, grade: 'A' }).match(/width="(\d+)"/);
      return Number(match?.[1]);
    };
    const short = widthOf('A 1/100');
    const long = widthOf('A 100/100 extra-long value');
    expect(long).toBeGreaterThan(short);
    expect(short).toBeGreaterThan(100);
  });
});

describe('badgeFileName', () => {
  it('slugs the name into a stable file name', () => {
    expect(badgeFileName('Xerj_2026')).toBe('mcp-lint-xerj-2026.svg');
    expect(badgeFileName('ffmpeg-skill')).toBe('mcp-lint-ffmpeg-skill.svg');
  });

  it('falls back when the slug would be empty', () => {
    expect(badgeFileName('***')).toBe('mcp-lint-server.svg');
  });
});

describe('badgeMarkdown', () => {
  it('builds an image line with a default local href', () => {
    expect(badgeMarkdown('xerj', 'B', 87)).toBe('![xerj: grade B, 87/100](./mcp-lint-xerj.svg)');
  });

  it('honours an explicit href', () => {
    expect(badgeMarkdown('xerj', 'A', 95, 'https://example.com/b.svg')).toBe(
      '![xerj: grade A, 95/100](https://example.com/b.svg)',
    );
  });
});