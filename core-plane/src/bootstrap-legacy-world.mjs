const LEGACY_WORLD_ID = "qwatch.world.legacy-wrapped@1";
const CREATED_AT = "2026-08-12T00:00:00.000Z";

const LEGACY_SERVICES = [
  ["agentApi", "qwatch.compat.legacy-agent-api", "agent-api"],
  ["daoOrchestrator", "qwatch.compat.legacy-dao-orchestrator", "dao-orchestrator"],
  ["repositoryRunner", "qwatch.compat.legacy-repository-runner", "repo-runner"],
  ["convexBackend", "qwatch.compat.legacy-convex-backend", "convex-backend"],
  ["reactApp", "qwatch.compat.legacy-react-app", "app"],
];

async function optional(read) {
  try {
    return await read();
  } catch (error) {
    if (/^Unknown /.test(error?.message ?? "")) return null;
    throw error;
  }
}

export async function bootstrapLegacyWorld(store) {
  const capabilityBindings = {};
  for (const [binding, id, service] of LEGACY_SERVICES) {
    const manifest = await store.putObject({
      bytes: `${JSON.stringify({
        schemaVersion: "qwatch-coarse-capability-v1",
        id,
        version: "1",
        service,
        wrapped: true,
        sourceBaseline: "qwatch.world.source-baseline@1",
      }, null, 2)}\n`,
      mediaType: "application/json",
      createdAt: CREATED_AT,
      provenance: { sourceCommit: "d2311ff9f410d9330955be53f62133817b2d9740" },
    });
    await store.publishCatalogVersion({
      kind: "capability",
      id,
      version: "1",
      lifecycleState: "active",
      manifestObjectId: manifest.objectId,
      createdAt: CREATED_AT,
      metadata: { service, wrapped: true },
    });
    capabilityBindings[binding] = { id, version: "1" };
  }

  let world = await optional(() => store.getWorldRevision(LEGACY_WORLD_ID));
  let created = false;
  if (!world) {
    world = await store.createWorldRevision({
      worldRevisionId: LEGACY_WORLD_ID,
      scope: { kind: "installation" },
      rootAgentProfileVersion: "qwatch.agent.root-investigator@1",
      cognitiveRouterVersion: "qwatch.compat.legacy-codex-wrapper@1",
      capabilityBindings,
      workflowBindings: { daoBaseline: "qwatch.compat.legacy-eight-phase-recipe@1" },
      compatibilityBindings: {
        http: "qwatch.compat.current-http-api@1",
        reactiveReads: "qwatch.compat.current-convex-realtime@1",
      },
      createdAt: CREATED_AT,
    });
    created = true;
  }

  let active = await store.getActiveWorld({ kind: "installation" });
  let activated = false;
  if (!active) {
    active = await store.setActiveWorld({
      scope: { kind: "installation" },
      worldRevisionId: LEGACY_WORLD_ID,
      expectedCurrent: null,
      changedAt: CREATED_AT,
      actor: { kind: "migration", milestone: "M1B" },
    });
    activated = true;
  }

  if (created) {
    await store.appendEvent({
      eventId: "bootstrap-world-legacy-wrapped-created",
      eventType: "world.revision.created",
      scope: { kind: "installation" },
      worldRevisionId: LEGACY_WORLD_ID,
      actor: { kind: "migration", milestone: "M1B" },
      correlationId: "bootstrap-legacy-world",
      occurredAt: CREATED_AT,
      recordedAt: CREATED_AT,
    });
  }
  if (activated) {
    await store.appendEvent({
      eventId: "bootstrap-world-legacy-wrapped-activated",
      eventType: "world.revision.activated",
      scope: { kind: "installation" },
      worldRevisionId: LEGACY_WORLD_ID,
      actor: { kind: "migration", milestone: "M1B" },
      correlationId: "bootstrap-legacy-world",
      causationId: created ? "bootstrap-world-legacy-wrapped-created" : null,
      occurredAt: CREATED_AT,
      recordedAt: CREATED_AT,
    });
  }
  return { world, active, created, activated };
}

export { LEGACY_WORLD_ID, LEGACY_SERVICES };
