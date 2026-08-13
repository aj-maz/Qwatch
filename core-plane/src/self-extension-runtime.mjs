import { createRunLocalExtension } from "./run-local-self-extension.mjs";
import { verifySmokeResult } from "./self-extension-contract.mjs";

export class SelfExtensionRuntime {
  constructor({ store, fabricClient }) {
    if (!store || !fabricClient) throw new Error("Self-extension runtime requires Core storage and protected Fabric");
    this.store = store;
    this.fabricClient = fabricClient;
  }

  async materialize({ definition, parentWorldId, createdByAgentRunId, createdAt = new Date().toISOString() }) {
    if (!definition?.requestHash || !definition?.tool || !definition?.source) throw new Error("A normalized self-extension definition is required");
    const build = await this.fabricClient.build(definition);
    if (!build?.verified || build.requestHash !== definition.requestHash || build.extensionId !== definition.extensionId || !/^sha256:[0-9a-f]{64}$/.test(build.imageDigest ?? "")) throw new Error("Protected Fabric returned an invalid extension build receipt");
    const smoke = await this.fabricClient.run({ imageDigest: build.imageDigest, arguments: definition.initialArguments, networkPolicy: definition.networkPolicy });
    const verified = verifySmokeResult(definition, smoke?.result);
    const publication = await createRunLocalExtension(this.store, {
      parentWorldId,
      runId: definition.runId,
      extensionId: definition.extensionId,
      tool: definition.tool,
      gap: definition.gap,
      networkPolicy: definition.networkPolicy,
      requestHash: definition.requestHash,
      imageReference: build.image,
      imageDigest: build.imageDigest,
      fabricBuildReceipt: build,
      createdByAgentRunId,
      createdAt,
    });
    return { definition, build, smoke: { ...smoke, ...verified }, publication };
  }
}
