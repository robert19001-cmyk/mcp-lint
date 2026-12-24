// Deterministic shields-style badge SVGs rendered from quality grades.
// Pure string building: no DOM, no dependencies, safe to test pixel-for-pixel.

export type BadgeGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export const GRADE_COLORS: Record<BadgeGrade, string> = {
  A: '#1a7f37',
  B: '#2da44e',
  C: '#d4a72c',
  D: '#bc4c00',
  F: '#cf222e',
};

export const BADGE_LABEL_COLOR = '#555555';

const CHAR_WIDTH = 7;
const PADDING_X = 10;
const HEIGHT = 20;
const RADIUS = 3;
const FONT_SIZE = 11;

function segmentWidth(text: string): number {
  return Math.round(text.length * CHAR_WIDTH) + PADDING_X * 2;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface BadgeSpec {
  label: string;
  value: string;
  grade: BadgeGrade;
}

export function buildBadgeSvg(spec: BadgeSpec): string {
  const leftW = segmentWidth(spec.label);
  const rightW = segmentWidth(spec.value);
  const total = leftW + rightW;
  const color = GRADE_COLORS[spec.grade];
  const leftText = escapeXml(spec.label);
  const rightText = escapeXml(spec.value);
  // The left rectangle extends RADIUS px under the right one, so the right
  // rectangle's rounded left corners notch onto the same colour: a crisp
  // seam with rounded outer corners, no extra path math.
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${HEIGHT}" role="img" aria-label="${leftText}: ${rightText}">`,
    `<title>${leftText}: ${rightText}</title>`,
    `<rect x="0" y="0" width="${leftW + RADIUS}" height="${HEIGHT}" rx="${RADIUS}" fill="${BADGE_LABEL_COLOR}"/>`,
    `<rect x="${leftW}" y="0" width="${rightW}" height="${HEIGHT}" rx="${RADIUS}" fill="${color}"/>`,
    `<g fill="#ffffff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="${FONT_SIZE}" text-anchor="middle">`,
    `<text x="${Math.round(leftW / 2)}" y="${HEIGHT - 6}">${leftText}</text>`,
    `<text x="${leftW + Math.round(rightW / 2)}" y="${HEIGHT - 6}">${rightText}</text>`,
    '</g>',
    '</svg>',
    '',
  ].join('\n');
}

export function badgeFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `mcp-lint-${slug || 'server'}.svg`;
}

export function badgeMarkdown(name: string, grade: BadgeGrade, score: number, href?: string): string {
  const target = href ?? `./${badgeFileName(name)}`;
  return `![${name}: grade ${grade}, ${score}/100](${target})`;
}