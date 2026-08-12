import { M10_WORLD_ID } from "./bootstrap-m10-compatibility-cutover.mjs";
import { M11_WORLD_ID } from "./bootstrap-m11-candidate.mjs";
import { PostgresPreservationStore } from "./postgres-preservation-store.mjs";

const databaseUrl = process.env.CORE_DATABASE_URL; const objectRoot = process.env.CORE_OBJECT_ROOT ?? "/core-objects";
if (!databaseUrl) throw new Error("CORE_DATABASE_URL is required");
const store = new PostgresPreservationStore({ databaseUrl, objectRoot }); let moved = false;
try {
  const active = await store.getActiveWorld({ kind: "installation" }); if (active?.worldRevisionId !== M11_WORLD_ID) throw new Error(`Rollback rehearsal requires active ${M11_WORLD_ID}`);
  const activation = await store.pool.query("SELECT provenance FROM qwatch_core.events WHERE event_type='world.revision.activated' AND world_revision_id=$1 ORDER BY global_sequence DESC LIMIT 1", [M11_WORLD_ID]); const activationSequence = Number(activation.rows[0]?.provenance?.activationSequence);
  const eventCountBefore = Number((await store.pool.query("SELECT count(*) AS count FROM qwatch_core.events")).rows[0].count);
  await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M10_WORLD_ID, expectedCurrent: M11_WORLD_ID, actor: { kind: "operator", reason: "M11 live pointer-only rollback rehearsal", catchupFromSequence: activationSequence } }); moved = true;
  if ((await store.getActiveWorld({ kind: "installation" }))?.worldRevisionId !== M10_WORLD_ID) throw new Error("Rollback pointer did not reach M10");
  await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M11_WORLD_ID, expectedCurrent: M10_WORLD_ID, actor: { kind: "operator", reason: "M11 live pointer restore rehearsal" } }); moved = false;
  const eventCountAfter = Number((await store.pool.query("SELECT count(*) AS count FROM qwatch_core.events")).rows[0].count); if (eventCountAfter !== eventCountBefore) throw new Error("Pointer-only rollback unexpectedly changed the event journal");
  console.log(JSON.stringify({ rollbackWorldId: M10_WORLD_ID, restoredWorldId: M11_WORLD_ID, catchupFromSequence: activationSequence, journalEventsAdded: 0, destructiveMigration: false }));
} finally {
  if (moved) await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: M11_WORLD_ID, expectedCurrent: M10_WORLD_ID, actor: { kind: "operator", reason: "M11 rollback rehearsal safety restore" } }).catch(() => {});
  await store.close();
}
