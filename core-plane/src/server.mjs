import { bootstrapAgentProfiles } from "./bootstrap-agent-profiles.mjs";
import { bootstrapFabricFoundry } from "./bootstrap-fabric-foundry.mjs";
import { bootstrapLegacyWorld } from "./bootstrap-legacy-world.mjs";
import { bootstrapM9aDomainCells } from "./bootstrap-m9a-domain-cells.mjs";
import { bootstrapM9bGraphCells } from "./bootstrap-m9b-graph-cells.mjs";
import { bootstrapM9cProductCells } from "./bootstrap-m9c-product-cells.mjs";
import { bootstrapM10CompatibilityCutover } from "./bootstrap-m10-compatibility-cutover.mjs";
import { bootstrapM11Candidate } from "./bootstrap-m11-candidate.mjs";
import { bootstrapM12Seal, M12_WORLD_ID } from "./bootstrap-m12-seal.mjs";
import { bootstrapM17ContractSurface, M17_WORLD_ID } from "./bootstrap-m17-contract-surface.mjs";
import { bootstrapM18SelfExtension, M18_WORLD_ID } from "./bootstrap-m18-self-extension.mjs";
import { bootstrapRepositoryRunner } from "./bootstrap-repository-runner.mjs";
import { bootstrapRunEngine } from "./bootstrap-run-engine.mjs";
import { bootstrapScheduler } from "./bootstrap-scheduler.mjs";
import { bootstrapToolCatalog } from "./bootstrap-tool-catalog.mjs";
import { FabricProtectedClient, FabricRecoveryService } from "./fabric-recovery.mjs";
import { FabricExtensionClient } from "./fabric-extension.mjs";
import { FabricRunnerClient } from "./fabric-runner.mjs";
import { PostgresPreservationStore } from "./postgres-preservation-store.mjs";
import { createWorldRouter } from "./world-router.mjs";
import { createFabricCapabilityAdapter, createFabricExtensionCapabilityAdapter, createLegacyCapabilityAdapter, WorldToolGateway } from "./world-tool-gateway.mjs";
import { LegacyRuntimeSeal } from "./runtime-seal.mjs";
import { SelfExtensionController, createSelfExtensionCapabilityAdapter } from "./self-extension-controller.mjs";
import { SelfExtensionRuntime } from "./self-extension-runtime.mjs";

const port = Number(process.env.PORT ?? 4400);
const databaseUrl = process.env.CORE_DATABASE_URL;
const objectRoot = process.env.CORE_OBJECT_ROOT ?? "/core-objects";
const upstreamUrl = process.env.UPSTREAM_URL ?? "http://agent-api:4500";

if (!databaseUrl) throw new Error("CORE_DATABASE_URL is required");

const store = new PostgresPreservationStore({ databaseUrl, objectRoot });
await store.initialize();
await bootstrapAgentProfiles(store);
await bootstrapLegacyWorld(store);
await bootstrapToolCatalog(store);
await bootstrapFabricFoundry(store);
await bootstrapRepositoryRunner(store);
await bootstrapRunEngine(store);
await bootstrapScheduler(store);
await bootstrapM9aDomainCells(store);
await bootstrapM9bGraphCells(store);
await bootstrapM9cProductCells(store);
await bootstrapM10CompatibilityCutover(store);
await bootstrapM11Candidate(store);
await bootstrapM12Seal(store);
await bootstrapM17ContractSurface(store);
await bootstrapM18SelfExtension(store);

const legacyCapabilityAdapter = createLegacyCapabilityAdapter({ baseUrl: process.env.LEGACY_CAPABILITY_URL, token: process.env.LEGACY_CAPABILITY_TOKEN });
const fabricCapabilityAdapter = createFabricCapabilityAdapter({ baseUrl: process.env.FABRIC_GATEWAY_URL, token: process.env.FABRIC_GATEWAY_TOKEN });
const fabricRecovery = new FabricRecoveryService({ store, fabricClient: new FabricProtectedClient({ baseUrl: process.env.FABRIC_PROTECTED_URL, token: process.env.FABRIC_GATEWAY_TOKEN }) });
const fabricRunner = new FabricRunnerClient({ baseUrl: process.env.FABRIC_PROTECTED_URL, token: process.env.FABRIC_GATEWAY_TOKEN });
const fabricExtension = new FabricExtensionClient({ baseUrl: process.env.FABRIC_PROTECTED_URL, token: process.env.FABRIC_GATEWAY_TOKEN });
const fabricExtensionCapabilityAdapter = createFabricExtensionCapabilityAdapter({ fabricClient: fabricExtension });
const selfExtensionCapabilityAdapter = createSelfExtensionCapabilityAdapter({ controller: new SelfExtensionController({ store, fabricClient: fabricExtension, runtime: new SelfExtensionRuntime({ store, fabricClient: fabricExtension }) }) });
const toolGateway = new WorldToolGateway({
  store,
  downstreamCall: async (input) => input.binding.capabilityId === "qwatch.meta.capability-studio" ? await selfExtensionCapabilityAdapter(input) : input.imageDigest && input.binding.capabilityId.startsWith("qwatch.extension.") ? await fabricExtensionCapabilityAdapter(input) : input.binding.capabilityId === "qwatch.fabric.foundry" ? await fabricCapabilityAdapter(input) : await legacyCapabilityAdapter(input),
});
const legacyWriteSeal = new LegacyRuntimeSeal();
if (process.env.LEGACY_RUNTIME_SEALED === "true") {
  const activeWorld = await store.getActiveWorld({ kind: "installation" });
  if (![M12_WORLD_ID, M17_WORLD_ID, M18_WORLD_ID].includes(activeWorld?.worldRevisionId)) throw new Error(`Legacy runtime cannot seal before ${M12_WORLD_ID} or an approved successor is active`);
  await store.getObjectMetadata(process.env.M12_LEGACY_ARCHIVE_OBJECT_ID);
  legacyWriteSeal.seal({ observationWindowComplete: true, conformanceReportHash: process.env.M12_CONFORMANCE_REPORT_HASH, legacyArchiveObjectId: process.env.M12_LEGACY_ARCHIVE_OBJECT_ID });
}

const router = createWorldRouter({
  store,
  upstreamUrl,
  mirrorToken: process.env.CORE_MIRROR_TOKEN,
  toolGateway,
  fabricRecovery,
  fabricRunner,
  legacyWriteSeal,
  onMirrorError(error) {
    console.error("World Router mirror error", error);
  },
});
router.markReady();

router.server.listen(port, "0.0.0.0", () => {
  console.log(`Qwatch World Router listening on http://0.0.0.0:${port}`);
});

async function shutdown() {
  router.server.close(async () => {
    await store.close();
    process.exit(0);
  });
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
