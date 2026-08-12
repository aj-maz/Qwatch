import { verifyConformanceEnvelope } from "./shadow-replay.mjs";

const queues = new WeakMap();
const serialize = (store, operation) => { const prior = queues.get(store) ?? Promise.resolve(); const next = prior.then(operation, operation); queues.set(store, next.catch(() => {})); return next; };

const readinessFields = ["manifestsValid", "imagesPinned", "resourcesResolved", "datasetsReady", "toolSchemasValid", "healthReady", "lineageComplete"];

async function currentSequence(store) {
  if (typeof store.listEvents === "function") return store.listEvents().at(-1)?.globalSequence ?? 0;
  const result = await store.pool.query("SELECT COALESCE(MAX(global_sequence),0) AS sequence FROM qwatch_core.events");
  return Number(result.rows[0].sequence);
}

export class RunWorldPins {
  #pins = new Map();
  pin(runId, worldRevisionId) { const current = this.#pins.get(runId); if (current && current !== worldRevisionId) throw new Error(`Run ${runId} cannot silently rebase from ${current}`); this.#pins.set(runId, worldRevisionId); return worldRevisionId; }
  resolve(runId) { return this.#pins.get(runId) ?? null; }
  entries(worldRevisionId = null) { return [...this.#pins].filter(([, world]) => !worldRevisionId || world === worldRevisionId).map(([runId, world]) => ({ runId, worldRevisionId: world })); }
}

export class WorldActivationCoordinator {
  constructor({ store, candidateWorldId, previousWorldId, comparisonWorldId = "qwatch.world.legacy-wrapped@1", pins = new RunWorldPins() }) { this.store = store; this.candidateWorldId = candidateWorldId; this.previousWorldId = previousWorldId; this.comparisonWorldId = comparisonWorldId; this.pins = pins; this.staged = null; this.draining = null; }

  async stage({ envelope, readiness, projectionWatermark = "current", recordedAt = new Date().toISOString() }) {
    verifyConformanceEnvelope(envelope);
    if (envelope.report.candidateWorldId !== this.candidateWorldId || envelope.report.legacyWorldId !== this.comparisonWorldId) throw new Error("Conformance report World lineage mismatch");
    if (readinessFields.some((field) => readiness?.[field] !== true)) throw new Error("Candidate readiness is incomplete");
    await this.store.getWorldRevision(this.candidateWorldId);
    const active = await this.store.getActiveWorld({ kind: "installation" }); if (active?.worldRevisionId !== this.previousWorldId) throw new Error("Candidate can only stage over the declared previous World");
    const sourceWatermark = await currentSequence(this.store);
    if (projectionWatermark !== "current" && projectionWatermark !== sourceWatermark) throw new Error("Compatibility projection has not reached the source watermark");
    const conformanceObject = await this.store.putObject({ bytes: `${JSON.stringify(envelope, null, 2)}\n`, mediaType: "application/vnd.qwatch.conformance+json", createdAt: recordedAt, provenance: { kind: "signed-conformance-report", reportHash: envelope.reportHash, candidateWorldId: this.candidateWorldId } });
    const object = await this.store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-world-readiness-v1", candidateWorldId: this.candidateWorldId, previousWorldId: this.previousWorldId, sourceWatermark, conformanceReportHash: envelope.reportHash, conformanceObjectId: conformanceObject.objectId, readiness }, null, 2)}\n`, mediaType: "application/json", createdAt: recordedAt, provenance: { kind: "world-readiness", candidateWorldId: this.candidateWorldId } });
    const event = await this.store.appendEvent({ eventId: `m11-ready-${this.candidateWorldId.replace(/[^A-Za-z0-9._:-]/g, "-")}`, eventType: "world.revision.ready", scope: { kind: "installation" }, worldRevisionId: this.candidateWorldId, actor: { kind: "activation-controller" }, correlationId: "m11-atomic-activation", payloadObjectId: object.objectId, occurredAt: recordedAt, recordedAt, provenance: { activationSequence: sourceWatermark } });
    this.staged = { envelope, readiness, sourceWatermark, conformanceObjectId: conformanceObject.objectId, readinessEventId: event.eventId, readinessObjectId: object.objectId };
    return structuredClone(this.staged);
  }

  async activate({ recordedAt = new Date().toISOString() } = {}) {
    return await serialize(this.store, async () => {
      if (!this.staged) throw new Error("Candidate must be staged before activation");
      const active = await this.store.getActiveWorld({ kind: "installation" });
      if (active?.worldRevisionId === this.candidateWorldId) throw new Error("Candidate World is already active");
      if (active?.worldRevisionId !== this.previousWorldId) throw new Error("Activation compare-and-swap predecessor changed");
      const payload = await this.store.putObject({ bytes: `${JSON.stringify({ schemaVersion: "qwatch-world-activation-v1", activationSequence: this.staged.sourceWatermark, previousWorldId: this.previousWorldId, candidateWorldId: this.candidateWorldId, conformanceReportHash: this.staged.envelope.reportHash, conformanceObjectId: this.staged.conformanceObjectId, readinessEventId: this.staged.readinessEventId, pinnedRuns: this.pins.entries(this.previousWorldId) }, null, 2)}\n`, mediaType: "application/json", createdAt: recordedAt, provenance: { kind: "world-activation", candidateWorldId: this.candidateWorldId } });
      const eventInput = { eventId: `m11-activate-${this.candidateWorldId.replace(/[^A-Za-z0-9._:-]/g, "-")}`, eventType: "world.revision.activated", scope: { kind: "installation" }, worldRevisionId: this.candidateWorldId, actor: { kind: "activation-controller" }, correlationId: "m11-atomic-activation", causationId: this.staged.readinessEventId, payloadObjectId: payload.objectId, occurredAt: recordedAt, recordedAt, provenance: { activationSequence: this.staged.sourceWatermark, atomicPointerCas: true } };
      let event;
      if (typeof this.store.activateWorld === "function") ({ event } = await this.store.activateWorld({ scope: { kind: "installation" }, worldRevisionId: this.candidateWorldId, expectedCurrent: this.previousWorldId, changedAt: recordedAt, actor: { kind: "activation-controller", eventId: eventInput.eventId, activationSequence: this.staged.sourceWatermark }, event: eventInput }));
      else { event = await this.store.appendEvent(eventInput); try { await this.store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: this.candidateWorldId, expectedCurrent: this.previousWorldId, changedAt: recordedAt, actor: { kind: "activation-controller", eventId: event.eventId, activationSequence: this.staged.sourceWatermark } }); } catch (error) { throw new Error(`Activation pointer CAS failed after event ${event.eventId}: ${error.message}`); } }
      this.draining = { worldRevisionId: this.previousWorldId, acceptsNewRuns: false, pinnedRuns: this.pins.entries(this.previousWorldId) };
      return { event, activationSequence: this.staged.sourceWatermark, activeWorldId: this.candidateWorldId, draining: structuredClone(this.draining) };
    });
  }

  worldForNewRun() { return this.draining ? this.candidateWorldId : this.previousWorldId; }

  async rollback({ recordedAt = new Date().toISOString() } = {}) {
    const pointer = await this.store.setActiveWorld({ scope: { kind: "installation" }, worldRevisionId: this.previousWorldId, expectedCurrent: this.candidateWorldId, changedAt: recordedAt, actor: { kind: "operator", reason: "M11 pointer-only rollback", catchupFromSequence: this.staged?.sourceWatermark } });
    this.draining = null;
    return { pointer, catchupFromSequence: this.staged?.sourceWatermark, destructiveMigration: false };
  }
}
