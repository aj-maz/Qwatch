import { FABRIC_TOOL_CATALOG, FABRIC_WORLD_ID } from "./bootstrap-fabric-foundry.mjs";

export const REPOSITORY_RUNNER_TOOL_CATALOG = "qwatch.tool-catalog.repository-runner@1";
export const REPOSITORY_RUNNER_WORLD_ID = "qwatch.world.repository-runner@1";
export const REPOSITORY_RUNNER_IMAGE = "qwatch-fabric/repository-runner:v1";
const CREATED_AT = "2026-08-12T00:00:00.000Z";

const INTERFACES = [
  ["qwatch.repository.checkout-and-pin", "checkout"],
  ["qwatch.repository.workspace-layout", "workspace"],
  ["qwatch.repository.profile", "workspace_intake"],
  ["qwatch.repository.deployment-extract", "extract"],
  ["qwatch.repository.search", "search"],
  ["qwatch.repository.read", "read"],
  ["qwatch.repository.compile", "compile"],
  ["qwatch.repository.fact-extract", "extract"],
  ["qwatch.repository.slither", "analyze"],
];

async function optional(read) {
  try { return await read(); }
  catch (error) { if (/^Unknown /.test(error?.message ?? "")) return null; throw error; }
}

function splitReference(reference) {
  const separator = reference.lastIndexOf("@");
  return { id: reference.slice(0, separator), version: reference.slice(separator + 1) };
}

export async function bootstrapRepositoryRunner(store) {
  for (const [id, operation] of INTERFACES.slice(0, 2)) {
    const manifest = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-interface-v1", id, version: "1", operation, bounded: true, repositoryIdentity: "full-commit-sha" }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "repository-runner-interface", id } });
    await store.publishCatalogVersion({ kind: "capability", id, version: "1", lifecycleState: "active", manifestObjectId: manifest.objectId, createdAt: CREATED_AT, metadata: { operation, implementation: "qwatch.repository.runner-stack@1" } });
  }

    const source = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-fabric-image-source-v1", image: REPOSITORY_RUNNER_IMAGE, dockerfile: "repo-runner/Dockerfile", context: ["repo-runner/package.json", "repo-runner/package-lock.json", "repo-runner/src/command.mjs", "repo-runner/src/server.mjs"], compatibilityRoutes: ["/tasks/intake", "/tasks/extraction", "/tasks/compile", "/tasks/facts", "/capabilities/repository/search", "/capabilities/repository/read", "/capabilities/analysis/slither"] }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "repository-runner-image-source" } });
  const stackManifest = await store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-capability-manifest-v1", id: "qwatch.repository.runner-stack", version: "1", image: REPOSITORY_RUNNER_IMAGE, imageSourceObjectId: source.objectId, interfaces: INTERFACES.map(([id, operation]) => ({ id: `${id}@1`, operation })), workspace: { volume: "qwatch-fabric-repository-runner-work", root: "/work", layoutVersion: "legacy-v1" }, ingress: { gateway: "qwatch.fabric.gateway@1", kind: "fabric-control-only", port: 14600 }, artifacts: { destination: "kernel.object-store@1", verification: "sha256-and-size" }, forbiddenCredentials: ["Core database", "Core object store", "RPC endpoint"] }, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "repository-runner-stack" } });
  await store.publishCatalogVersion({ kind: "capability", id: "qwatch.repository.runner-stack", version: "1", lifecycleState: "active", manifestObjectId: stackManifest.objectId, createdAt: CREATED_AT, metadata: { image: REPOSITORY_RUNNER_IMAGE, interfaceCount: INTERFACES.length, protectedIngress: true } });

  const reference = splitReference(FABRIC_TOOL_CATALOG);
  const parentCatalogRecord = await store.getCatalogVersion("tool-catalog", reference.id, reference.version);
  const parentCatalog = JSON.parse((await store.getObject(parentCatalogRecord.manifestObjectId)).bytes.toString("utf8"));
  const toolCatalog = { ...parentCatalog, id: "qwatch.tool-catalog.repository-runner", version: "1", repositoryRunnerDeployment: "qwatch.repository.runner-stack@1" };
  const catalogObject = await store.putObject({ bytes: `${JSON.stringify(toolCatalog, null, 2)}\n`, mediaType: "application/json", createdAt: CREATED_AT, provenance: { kind: "repository-runner-tool-catalog", parent: FABRIC_TOOL_CATALOG } });
  await store.publishCatalogVersion({ kind: "tool-catalog", id: "qwatch.tool-catalog.repository-runner", version: "1", lifecycleState: "active", manifestObjectId: catalogObject.objectId, createdAt: CREATED_AT, metadata: { publicToolCount: toolCatalog.publicTools.length, internalToolCount: toolCatalog.internalTools.length, repositoryRunnerDeployment: "qwatch.repository.runner-stack@1" } });

  const parent = await store.getWorldRevision(FABRIC_WORLD_ID);
  let world = await optional(() => store.getWorldRevision(REPOSITORY_RUNNER_WORLD_ID));
  let created = false;
  if (!world) {
    world = await store.createWorldRevision({ ...parent, worldRevisionId: REPOSITORY_RUNNER_WORLD_ID, parentWorldRevisionId: FABRIC_WORLD_ID, capabilityBindings: { ...parent.capabilityBindings, repositoryRunnerStack: { id: "qwatch.repository.runner-stack", version: "1" } }, toolCatalogVersion: REPOSITORY_RUNNER_TOOL_CATALOG, createdAt: CREATED_AT });
    created = true;
  }
  const active = await store.getActiveWorld({ kind: "installation" });
  let activated = false;
  if (active?.worldRevisionId === FABRIC_WORLD_ID) {
    await store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: REPOSITORY_RUNNER_WORLD_ID, expectedCurrent: FABRIC_WORLD_ID, changedAt: CREATED_AT, actor: { kind: "migration", milestone: "M7" } });
    activated = true;
  }
  if (created) await store.appendEvent({ eventId: "bootstrap-repository-runner-world-created", eventType: "world.revision.created", scope: { kind: "installation" }, worldRevisionId: REPOSITORY_RUNNER_WORLD_ID, actor: { kind: "migration", milestone: "M7" }, correlationId: "bootstrap-repository-runner", occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  if (activated) await store.appendEvent({ eventId: "bootstrap-repository-runner-world-activated", eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: REPOSITORY_RUNNER_WORLD_ID, actor: { kind: "migration", milestone: "M7" }, correlationId: "bootstrap-repository-runner", causationId: created ? "bootstrap-repository-runner-world-created" : null, occurredAt: CREATED_AT, recordedAt: CREATED_AT });
  return { world, toolCatalog, stackManifestObjectId: stackManifest.objectId, sourceObjectId: source.objectId, created, activated };
}
