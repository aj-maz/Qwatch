# M17A — Contract-surface adjudication

## Outcome

Qwatch now has a deterministic, model-independent adjudicator that turns noisy repository address sightings into a compact contract review surface. Each chain-qualified claim is classified as `confirmed`, `probable`, `contextual`, `unresolved`, or `rejected` from its repository source class, RPC resolution, runtime bytecode, and source-correspondence rung.

The result deliberately keeps ownership separate. Every returned claim says ownership is `unclassified` and requires agent review because deployment evidence alone does not prove DAO control.

## Trust boundary

- `confirmed` requires runtime code, a canonical deployment/address registry, and full or partial source correspondence.
- `probable` covers canonical registry claims without source correspondence, governance-reachable contracts, or verified configuration/repository references.
- `contextual` covers deployed integrations or documentation references that may matter but are not sufficiently attributable.
- `unresolved` preserves chain-qualified claims that could not be checked because RPC or resolution was incomplete.
- `rejected` identifies chain-qualified claims with no runtime code.
- Chain-unknown and invalid address rows are aggregated by reason rather than flooding the surface.

Raw deployed bytecode is replaced by SHA-256 and byte-size evidence. Proxy implementation, admin, and beacon addresses remain visible, while proxy implementation bytecode and verbose verification payloads do not enter the result.

## Live-run evidence

The pure adjudicator was executed read-only against completed run `js7dd4f6t7fphmgfxrxwcnfdq58ccagg`:

- raw candidates: 655;
- chain-qualified candidates and unique claims: 46;
- claims with runtime code: 37;
- dispositions: 26 confirmed, nine probable, two contextual, eight unresolved, and one rejected;
- excluded chain-unknown candidates: 609; and
- compact JSON result: 52,257 bytes.

The classification keeps important distinctions visible. The canonical SDK registry plus source match confirms 26 Optimism deployments. HAI, OP, and KITE configuration references remain probable; the result does not imply that the DAO owns the OP token. A pool documented by the subgraph is contextual, and a reward-distributor address without code is rejected.

## Verification

The focused contract-surface suite covers source classification, evidence adjudication, the ownership boundary, raw-bytecode exclusion, deduplication, deterministic ordering, provenance bounds, the observed 655-candidate shape, and the maximum-input guard.

The complete DAO orchestrator suite passed: 56 tests, zero failures. The live artifact evaluation performed no network or database mutation.

## Next milestone

M17B will expose this pure unit as `contract_surface_discover`, publish it through a successor immutable World/tool catalog, add the compact surface to assembly, and verify that the agent can invoke it against this existing completed run.
