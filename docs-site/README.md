# Qwatch Agent Handbook

This is an independent Next.js + Fumadocs application for Qwatch’s public, human-first documentation.

## Local development

```bash
npm install --prefix docs-site
npm run dev --prefix docs-site
```

Open http://localhost:5476.

## Validation

```bash
npm test --prefix docs-site
```

The test command validates required content/frontmatter, type-checks the application, and performs a production build.

## Authoring rules

- Put public learning content in `content/docs` and control navigation with colocated `meta.json` files.
- Begin with a plain-language model, then introduce implementation vocabulary.
- Use `ArchitectureDiagram` for relationships that are materially clearer visually. Always provide a complete caption and nearby prose.
- Mark current behavior, compatibility behavior, and future direction explicitly.
- End deep technical pages with a source trail into the repository’s code, normative spec, or implementation reports.
- Run `npm run validate --prefix docs-site` before committing content.
