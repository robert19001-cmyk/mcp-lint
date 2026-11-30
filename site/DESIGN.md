# MCP-Lint creative technology website

## Visual language

The homepage treats a tool definition like a signal that can be followed through an instrument. The communication map shows an agent, a tool and the diagnostic layer on one engineered plane. The same cobalt trace links schema anatomy, the recovery decision tree, the evidence sequence and the developer workflow. A diagnostic interrupts the trace, and a second run verifies the corrected fixture.

| Token | Value | Role |
| --- | --- | --- |
| Canvas | `#f7f9fd` | Light laboratory background |
| Surface | `#ffffff` | Instruments, tables and navigation |
| Ink | `#111b33` | Headings and primary content |
| Muted | `#49566e` | Supporting text |
| Cobalt | `#3455ff` | Primary actions and active trace |
| Teal | `#08786b` | Verified state |
| Coral | `#aa252b` | Diagnostics with errors |
| Amber | `#955219` | Warnings |
| Line | `#cbd6e7` | Instrument edges and table separators |

Schibsted Grotesk carries the editorial type scale. IBM Plex Mono marks fixture names, rules, code and instrument readouts. Both use local Latin subsets. Borders, ports, traces and extruded planes are original SVG or CSS. The system uses words and symbols alongside diagnostic color.

## Motion and interaction

- The communication map runs nine stages from listing tools to verifying a corrected fixture. Users can pause or jump to request, diagnosis or verification. Pointer tilt only applies to desktop mouse input. Offscreen or hidden-tab animation stops. With reduced motion the map opens on the diagnosis and accepts manual selection.
- The schema anatomy follows ordinary page scroll, preserving direct navigation and controls. Once a user picks a step, the diagram respects the selection. The diagram shows actual rule outcomes and a saved example of an improvement.
- Supporting signals travel through illustrations only when visible, with short finite passes. Reduced motion disables the supporting effects.
- At narrow widths the scene follows intro, actions and command. The map uses HTML labels. The playground and recovery visuals lay out in document order. Matrix and code overflow stay inside their own regions.

## Local development

```sh
npm ci
npm run site
npm exec -- tsc -p site/tsconfig.json
npm run site:build
```

The dev server opens at [127.0.0.1:4741](http://127.0.0.1:4741/). Static output is `site/dist`. Vite accepts `SITE_BASE=/mcp-lint/` for GitHub Pages and defaults to the root for Vercel. [Release integration](./RELEASE-INTEGRATION.md) documents the data source and published version check.

## Routes

The overview embeds both demos. Standalone Playground and Recovery pages provide direct links and a focused tool view with the same underlying browser code. Docs link to the full Rules and Changelog pages. Research is the canonical destination for the earlier Evidence URL.
