import { DEFAULT_AGENT_PROFILES } from "../../shared/agent-profiles.mjs";

const CREATED_AT = "2026-08-12T00:00:00.000Z";

export async function bootstrapAgentProfiles(store) {
  const records = [];
  for (const profile of DEFAULT_AGENT_PROFILES) {
    const manifest = await store.putObject({
      bytes: `${JSON.stringify({ schemaVersion: "qwatch-agent-profile-v1", ...profile, preservesLegacyPrompt: Boolean(profile.promptBinding) }, null, 2)}\n`,
      mediaType: "application/json",
      createdAt: CREATED_AT,
      provenance: { kind: "bootstrap-agent-profile", source: "spec-section-15" },
    });
    const record = await store.publishCatalogVersion({
      kind: "agent-profile",
      id: profile.id,
      version: profile.version,
      lifecycleState: "active",
      manifestObjectId: manifest.objectId,
      createdAt: CREATED_AT,
      metadata: { modelTier: profile.modelTier, defaultEffort: profile.defaultEffort, lifetime: profile.lifetime },
    });
    records.push(record);
  }
  return records;
}
