# M13B — Architecture and pipeline atlas

## Outcome

The public handbook now explains Qwatch from five progressively deeper concept pages, four architecture pages, and five pipeline pages. Readers can move from the plain-language mental model into the exact runtime, ownership, evidence, and recovery contracts without reading the implementation specification first.

The atlas is explicit about the compatibility boundary: today's DAO analysis still uses the eight-phase orchestrator and Convex delivery projection, while the Core run engine, World pinning, Fabric isolation, and reconstruction contracts define the durable architecture. Planned self-healing behavior is not presented as current behavior.

## Content map

- **Concepts:** World, capabilities, Fabric, evidence, and bounded autonomy.
- **Architecture:** full system map, Core/Fabric/experience planes, the agent runtime, and data/trust ownership.
- **Pipeline:** lifecycle overview, all eight phases, adaptive routing, failure/recovery outcomes, and durable outputs.
- **Visual explanations:** system routing, capability execution, plane boundaries, evidence promotion, run lifecycle, adaptive decisions, recovery paths, and output provenance.

Every deep page ends with a source trail into the relevant implementation files or normative design documents. Each diagram is accompanied by prose and is rendered as accessible server-side SVG with readable source fallback.

## Verification

- `npm run validate --prefix docs-site` — passed, 22 pages; frontmatter, navigation, internal links, required routes, and source trails checked.
- `npm run typecheck --prefix docs-site` — passed.
- `npm run build --prefix docs-site` — passed; 22 documentation routes statically generated.
- Desktop browser inspection — passed for the full hierarchy, system map, capability sequence, recovery flow, and search.
- Mobile browser inspection at 390 × 844 — passed; responsive navigation and tables remain usable, diagrams stay contained, and the document has no horizontal overflow.
- Render inspection — capability and recovery diagrams produced SVG output with no fallback state.

## Next milestone

M13C completes the public handbook with the capability-authoring lifecycle, external-system rules, local operations and recovery procedures, reference pages, project-level commands, and Compose integration.
