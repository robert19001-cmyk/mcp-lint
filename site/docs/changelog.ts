import { readFileSync } from 'node:fs';
import MarkdownIt from 'markdown-it';
import type { Plugin } from 'vite';

export function referenceChangelog(): Plugin {
  const markdown = new MarkdownIt({ html: false });
  const changelog = new URL('../../CHANGELOG.md', import.meta.url);

  return {
    name: 'mcp-lint-reference-changelog',
    transformIndexHtml(html) {
      return html.replace('<!-- latest-release-notes -->', () => {
        const env = {};
        const tokens = markdown.parse(readFileSync(changelog, 'utf8'), env);
        const headings = tokens.flatMap((token, index) =>
          token.type === 'heading_open' && token.tag === 'h2' && token.level === 0 ? [index] : [],
        );
        const releases = headings
          .map((start, index) => ({ start, end: headings[index + 1] }))
          .filter(({ start }) => /^\[\d+\.\d+\.\d+(?:[-+][\w.+-]+)?\]/.test(tokens[start + 1].content))
          .slice(0, 3)
          .flatMap(({ start, end }) => tokens.slice(start, end));

        // The Docs section already has an h2, so nest changelog headings below it.
        for (const token of releases) {
          if (token.type === 'heading_open' || token.type === 'heading_close') {
            token.tag = `h${Math.min(Number(token.tag[1]) + 1, 6)}`;
          }
        }
        return markdown.renderer.render(releases, markdown.options, env);
      });
    },
  };
}
