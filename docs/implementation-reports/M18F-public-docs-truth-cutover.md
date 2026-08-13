# M18F implementation report — public documentation truth cutover

## Outcome

The Fumadocs handbook now teaches the live-accepted autonomous self-extension architecture instead of the historical M12 echo fixture. It explains what the root investigator decides, what protected Core/Fabric controllers enforce, where generated code runs, what immutable evidence is stored, how a run-local World becomes active, and how the original AgentRun can immediately reinvoke the new tool.

## Documentation changes

- Rebuilt the self-extension guide around the actual `capability_create` and `capability_invoke` lifecycle.
- Added a full lifecycle diagram including fail-closed branches before activation.
- Documented the conservative schema/source/secret/run/network authority contract.
- Explained immutable records, generated-image execution, old/new AgentRun visibility, rollback, and installation-promotion boundaries.
- Added the live Cactus resolver as a worked example while retaining its page-evidence versus on-chain-verification boundary.
- Updated the Start, tour, autonomy, Capability, World, extension-index, and security pages to remove fixture-era and future-work claims.
- Corrected the current installation World to `qwatch.world.self-extending@1` and explained run-local successor scope.

## Verification

`npm test` in `docs-site` passed:

- content contract: 37 pages, valid frontmatter/navigation/internal links;
- Fumadocs MDX generation: passed;
- TypeScript typecheck: passed;
- Next.js production build: passed;
- static generation: 41 routes completed.

The handbook continues to distinguish autonomous read-only tool creation from installation-wide promotion, transaction authority, secret access, upstream writes, and system repair.
