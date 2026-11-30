# MCP-Lint product website research

Reviewed on 30 November 2026. The product scope is the published MCP-Lint 1.0.4 package. The site leads from one concrete schema finding to the product’s browser and CLI workflows.

## Product references

| Reference | Observed pattern | Application to MCP-Lint |
| --- | --- | --- |
| [Linear](https://linear.app/) | The hero shows a concrete workflow inside the product. | Highlight the exact JSON line that triggers a named diagnostic. |
| [Vercel](https://vercel.com/) | The opening pairs a direct action with a path into documentation. Mobile stacks the primary actions. | Start at the Playground and keep the route to the CLI short. |
| [Stripe](https://docs.stripe.com/quickstarts) | Task-based instructions place runnable snippets beside their setup context. | Put the sample download, the command, and the expected exit status together. |
| [Supabase](https://supabase.com/docs/guides/getting-started) | Quick starts and reference material have distinct entry points. On mobile the CTA pair precedes the capabilities list. | Give installation, first run, and the reusable reference separate anchors. |
| [Resend](https://resend.com/) | A short developer-facing positioning statement sits beside code and a Documentation link. | Describe the check in plain language and keep concrete code on the first screen. |
| [Railway](https://railway.com/) | Technical visuals make component relationships understandable at a glance. | Connect the schema fragment to the rule output with framing and alignment. |
| [Arcjet](https://arcjet.com/) | An example traces the stages of a decision and shows what information produced it. | Keep recovery input, available tool names, and the resulting finding visible together. |
| [GitHub](https://github.com/) | The mobile homepage puts its main onboarding action before media. | Give the primary action priority over the code illustration at small viewports. |
| [Biome](https://biomejs.dev/) | The browser demo presents input and output together. On mobile, the install/code material sits below the main actions. | Pair editable JSON with actual diagnostics on large screens and stack them on small screens. |
| [ESLint](https://eslint.org/) | Installation, the Playground, and CI are direct routes into using the product. The mobile page surfaces an install command early. | Keep the pinned sample command above the hero illustration on mobile and link CI from the home page. |
| [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector) | The official Inspector focuses on connecting to and exercising servers. The mobile documentation provides an on-demand navigation sheet. | Give the docs local navigation and describe schema lint as static while pointing readers to real client tests. |
| [MCPJam](https://www.mcpjam.com/) | A related MCP platform puts live server and model interaction at the center. | Give live testing its own place in the Evidence methodology and explain which shipped checks are local. |

The 12 URLs above returned HTTP 200 in a Playwright mobile viewport check at 390×844. The documents had no horizontal page overflow. For MCP-Lint, the first mobile actions stay together when space permits, the sample command precedes the schema illustration, and long code and technical fields stay contained. Reference rows stack on narrow screens. If future benchmark tables need more width, scroll the table within its section.

The visual language is graphite, outlined code wells, and a single blue interaction accent. Schibsted Grotesk carries the article and headline hierarchy. IBM Plex Mono labels code and diagnostics. Severity has text labels as well as color. The schema editor and recovery scenarios provide the interaction, with motion limited to control feedback.

## Search intent and page structure

These are task-intent mappings. They do not estimate query volumes or rankings.

| Search intent | Visitor task | Page |
| --- | --- | --- |
| MCP linter | Find a tool and run a first check | Home |
| MCP schema validation | Paste a definition and locate faulty fields | Playground |
| MCP tool testing | Choose between a static check and a live tool test | Playground and Evidence |
| MCP error recovery | Check if a reply gives a reachable next step | Recovery lab and Docs |
| AI agent reliability | Inspect what the project has verified | Evidence |
| MCP compatibility | Inspect the rules and output for a specific client profile | Docs |
| MCP tool quality | Understand what schema diagnostics can establish | Evidence |
| MCP CI/CD | Pin the version and block schema regressions in pull requests | Docs |

Use the static pages for definitions, limitations, and evidence sources. Put descriptive titles, introductions, canonical URLs, and share metadata on each route. Keep source links close to the claims and use stable section anchors for references to commands or methods. The Playground supplies executable examples while the documentation remains readable without JavaScript.

## Release and evidence updates

- **Product version**. Update the exact `mcp-lint-stable` npm alias and lockfile once the release is approved. The Vite config reads the version from the installed package for the pages and commands. Recheck the pinned release links and CLI snippets.
- **Rule list**. The docs catalogue is generated at build time from the release’s public `mcp-lint/rules` export. Review the selected teaching examples manually when the alias changes.
- **Compatibility**. Record which release and client profiles were used. The documented `compat` commands reproduce the static result for a saved fixture. Publish a runtime matrix only when it records the tested client, model and server versions.
- **Reproducible fixtures**. Keep the downloadable `tools.json`, Playground samples, and Evidence results aligned. Re-run both schema versions and all three recovery cases before updating reported values.
- **Benchmarks and sources**. Add approved outcomes and primary sources to `evidence/index.html`. Record the dataset revision, software versions, date, success criteria, denominators, and run conditions. Report model experiments independently of fixture outcomes.

Technical source records were checked against the [v1.0.4 release](https://github.com/robert19001-cmyk/mcp-lint/releases/tag/v1.0.4), [npm registry metadata](https://registry.npmjs.org/mcp-lint/1.0.4), and the [pinned MCP Registry record](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.robert19001-cmyk%2Fmcp-lint/versions/1.0.4). The npm website gave an access challenge during the check while its registry endpoint returned version 1.0.4.
