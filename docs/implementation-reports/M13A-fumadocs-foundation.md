# M13A — Fumadocs foundation

## Outcome

Qwatch now has an independently runnable public documentation application under `docs-site/`. It uses Next.js 16, Fumadocs UI/Core/MDX, typed content collections, generated sidebar navigation, built-in Orama search, light/dark themes, and static generation for content pages.

The first reader journey consists of a branded Start Here page, a ten-minute system tour, and landing pages for concepts, architecture, the analysis pipeline, extension, operations, and reference. The hierarchy is intentionally reader-oriented rather than a mirror of source directories.

## Design decisions

- The docs toolchain is isolated from the Vite product so documentation can build and deploy independently.
- MDX content lives under `docs-site/content/docs`; `meta.json` files are the explicit navigation contract.
- `ArchitectureDiagram` renders trusted Mermaid source to server-side SVG, removes embedded scripts, provides an accessible caption, and falls back to readable diagram source if rendering fails.
- The Aspen Fumadocs theme is extended with a restrained Qwatch hero and diagram treatment rather than replacing the maintained layout components.
- The content validator checks frontmatter, required learning routes, duplicate routes, navigation targets, and absolute internal documentation links.
- The production build uses webpack because the initial Turbopack production compile did not terminate reliably in this workspace; Turbopack remains enabled for the fast local dev server.

## Verification

- `npm run validate --prefix docs-site` — passed, eight required pages.
- `npm run typecheck --prefix docs-site` — passed after generated Fumadocs collection types.
- `npm run build --prefix docs-site` — passed; eight documentation routes statically generated and `/api/search` available dynamically.
- Browser inspection — passed for sidebar hierarchy, Start Here presentation, tour navigation, server-rendered architecture diagram, and search results for “Fabric”.
- Browser hydration defect found and fixed: Markdown paragraph nesting in the hero was replaced with a neutral container, and Mermaid script output was disabled/stripped.

## Run it

```bash
npm install --prefix docs-site
npm run dev --prefix docs-site
```

Open `http://localhost:5476/docs`.

## Next milestone

M13B expands the landing pages into a complete architecture and pipeline atlas with source trails and explicit current-versus-future labels.
