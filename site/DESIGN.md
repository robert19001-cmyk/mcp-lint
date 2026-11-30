# MCP-Lint website

## Visual system

The home page starts with an annotated tool definition. The highlighted `required: false` belongs to the same `lookup_book` example visitors can run in the playground or download for the CLI. The bracket-and-check mark carries the idea of inspecting a schema into the wordmark, favicon, and open-source section.

| Token | Value | Role |
| --- | --- | --- |
| Page | `#14171c` | Graphite canvas |
| Surface | `#1b1f26` | Raised panels and controls |
| Well | `#101216` | Code and editor surfaces |
| Ink | `#f1f2ef` | Headings and primary copy |
| Muted | `#aab1bd` | Supporting copy and metadata |
| Accent | `#a7c7ff` | Primary actions, links, focus, and brand |
| Line | `#353d49` | Structural borders |

Schibsted Grotesk sets editorial headings and text. IBM Plex Mono identifies code, rule IDs, and terminal actions. The site serves Latin font subsets locally. Findings combine severity words and symbols with semantic colors. On narrow screens the install command precedes the hero illustration, and workbench controls follow the editor before the results.

## Local development

Run these commands from the worktree root:

```sh
npm ci
npm run site
```

Open [the local preview](http://127.0.0.1:4731/). Build the static pages with `npm run site:build` and run `npm exec -- tsc -p site/tsconfig.json` for the strict website type check. The output is `site/dist`. The existing Vite setup accepts `SITE_BASE=/mcp-lint/` for GitHub Pages. Vercel uses the root path.

## Updating website content

- **Release.** Update the exact `mcp-lint-stable` npm alias and lockfile after verifying the new release. Vite obtains the displayed version from the installed package. Before moving the pin, exercise the CLI examples, playground and recovery lab. The recovery import uses the published pure scorer module because the package's public barrel also loads Node's stdio probe.
- **Rules.** The homepage runs the release's own engine and rules. The docs catalogue is rendered at build time from the same release. Check example output and manual command and rule notes when the release changes.
- **Evidence.** Update `evidence/index.html` with source links, versioned methods, observed outcomes and limitations. Keep static findings, heuristic results, and measurements from real agents identifiable in the page.
- **Compatibility.** The docs describe static client rules. Add a live matrix only when published evidence includes client, model and version, corpus, date, procedure, and denominators.
- **Share image.** `public/og.jpg` is a 1,200 × 630 capture derived from the home hero. Recapture after a material change to the release or hero.
- **URLs.** When the canonical host changes, update canonical and Open Graph URLs, sitemap and robots. Use `%BASE_URL%` for internal HTML links so the Pages subpath continues to work.
