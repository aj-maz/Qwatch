import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { DEFAULT_AGENT_PROFILES } from "../../shared/agent-profiles.mjs";
import { bootstrapAgentProfiles } from "../src/bootstrap-agent-profiles.mjs";
import { FilePreservationStore } from "../src/preservation-store.mjs";

test("materializes all Section 15 agent profiles as immutable catalog versions", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "qwatch-agent-profiles-"));
  try {
    const store = await FilePreservationStore.open(root);
    const first = await bootstrapAgentProfiles(store);
    const second = await bootstrapAgentProfiles(store);
    assert.equal(first.length, 14);
    assert.equal(second.length, 14);
    assert.deepEqual(first.map((record) => `${record.id}@${record.version}`), DEFAULT_AGENT_PROFILES.map((profile) => `${profile.id}@${profile.version}`));
    const rootProfile = await store.getCatalogVersion("agent-profile", "qwatch.agent.root-investigator", "1");
    assert.equal(rootProfile.metadata.modelTier, "sol");
    assert.equal(rootProfile.metadata.defaultEffort, "medium");
    const manifest = JSON.parse((await store.getObject(rootProfile.manifestObjectId)).bytes.toString("utf8"));
    assert.equal(manifest.promptBinding, "CodexAppServer.chat");
    assert.equal(manifest.preservesLegacyPrompt, true);
    const maintainer = await store.getCatalogVersion("agent-profile", "qwatch.agent.system-maintainer", "1");
    assert.equal(maintainer.metadata.modelTier, "sol");
    assert.equal(maintainer.metadata.lifetime, "ephemeral-fresh-context");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
