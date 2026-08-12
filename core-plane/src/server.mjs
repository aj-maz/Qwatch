import { bootstrapAgentProfiles } from "./bootstrap-agent-profiles.mjs";
import { bootstrapLegacyWorld } from "./bootstrap-legacy-world.mjs";
import { bootstrapToolCatalog } from "./bootstrap-tool-catalog.mjs";
import { PostgresPreservationStore } from "./postgres-preservation-store.mjs";
import { createWorldRouter } from "./world-router.mjs";
import { createLegacyCapabilityAdapter, WorldToolGateway } from "./world-tool-gateway.mjs";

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

const toolGateway = new WorldToolGateway({
  store,
  downstreamCall: createLegacyCapabilityAdapter({ baseUrl: process.env.LEGACY_CAPABILITY_URL, token: process.env.LEGACY_CAPABILITY_TOKEN }),
});

const router = createWorldRouter({
  store,
  upstreamUrl,
  mirrorToken: process.env.CORE_MIRROR_TOKEN,
  toolGateway,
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
