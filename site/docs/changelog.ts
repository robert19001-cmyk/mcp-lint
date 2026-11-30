import { readFileSync } from 'node:fs';
import MarkdownIt from 'markdown-it';
import type { Plugin } from 'vite';

export function referenceChangelog(): Plugin {
  const markdown = new MarkdownIt({ html: false });
  const changelog = new URL('../../CHANGELOG.md', import.meta.url);

  return {
    name: 'mcp-lint-reference-changelog',
    transformIndexHtml(html) {
      if (!html.includes('<!-- release-history -->')) return html;

      const env = {};
      const tokens = markdown.parse(readFileSync(changelog, 'utf8'), env);
      const headings = tokens.flatMap((token, index) =>
        token.type === 'heading_open' && token.tag === 'h2' && token.level === 0 ? [index] : [],
      );
      const releases = headings.flatMap((start, index) => {
        const heading = tokens[start + 1].content;
        const match = /^\[(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)\](?:\s*[—-]\s*(\d{4}-\d{2}-\d{2}))?/.exec(heading);
        if (!match) return [];

        const [, version, date] = match;
        return [{
          version,
          date,
          content: markdown.renderer.render(tokens.slice(start + 3, headings[index + 1]), markdown.options, env),
        }];
      });

      const nav = releases.map(({ version }) => `<li><a href="#v${version}"><code>v${version}</code></a></li>`);
      const entries = releases.map(({ version, date, content }) => `
        <section class="reference-section changelog-release" id="v${version}">
          <header>
            <h2>v${version}</h2>
            ${date ? `<time datetime="${date}">${date}</time>` : ''}
          </header>
          <div class="release-notes">${content}</div>
        </section>`);

      return html
        .replace('<!-- release-history-nav -->', () => nav.join('\n'))
        .replace('<!-- release-history -->', () => entries.join('\n'));
    },
  };
}
