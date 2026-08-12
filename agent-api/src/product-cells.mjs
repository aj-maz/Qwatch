import { buildConversationContinuity, shouldCompactConversation, summaryText } from "./conversation-memory.mjs";
import { feedbackCapability, publicCatalog, validateDashboardSpec, validateSchemaValue } from "./dashboard-dsl.mjs";

const clone = (value) => structuredClone(value);
const timestamp = (value) => typeof value === "number" ? value : (Date.parse(value) || 0);
const LEARNING = Object.freeze({ "attention.acknowledge@1": null, "attention.mark_expected@1": "dao_memory", "attention.change_priority@1": "priority_policy", "attention.resolve@1": "playbook", "entity.identify_wallet@1": "identity_mapping", "change.classify@1": "dao_memory", "dashboard.block_preference@1": "dashboard_preference" });

export class DashboardStore {
  constructor() { this.records = []; }
  catalog() { return clone(publicCatalog()); }
  persist({ dashboardId, daoId, runId, spec, createdAt }) { const normalized = validateDashboardSpec(spec); if (this.records.some((record) => record.dashboardId === dashboardId)) throw new Error("duplicate_dashboard"); const version = this.records.filter((record) => record.runId === runId).length + 1; const record = { dashboardId, daoId, runId, version, spec: normalized, createdAt }; this.records.push(record); return clone(record); }
  latest(runId) { return clone(this.records.filter((record) => record.runId === runId).sort((a, b) => b.version - a.version || String(b.createdAt).localeCompare(String(a.createdAt)))[0] ?? null); }
  hydrate(runId, datasets = {}, admin = {}) { const dashboard = this.latest(runId); if (!dashboard) return null; return { dashboard, blocks: dashboard.spec.blocks.map((block) => ({ ...block, rows: clone(datasets[block.data.dataset] ?? []) })), feedback: clone(admin.feedback ?? []), openRequests: clone(admin.openRequests ?? []), proposals: clone(admin.proposals ?? []), activeLearnings: clone(admin.activeLearnings ?? []), observedBlocks: clone(admin.observedBlocks ?? []) }; }
  rebuildProjection() { return [...new Set(this.records.map((record) => record.runId))].sort().map((runId) => this.latest(runId)); }
}

export class FeedbackLearningStore {
  constructor({ evidenceRefs = [] } = {}) { this.evidenceRefs = new Set(evidenceRefs); this.feedback = []; this.requests = []; this.proposals = []; this.learnings = []; this.attention = new Map(); }
  createRequest(request) { if (this.requests.some((item) => item.requestId === request.requestId)) throw new Error("duplicate_input_request"); const record = { ...clone(request), status: "open" }; this.requests.push(record); return clone(record); }
  expire(now) { for (const request of this.requests) if (request.status === "open" && request.expiresAt && Date.parse(request.expiresAt) <= now) request.status = "expired"; }
  dismiss(requestId) { const request = this.requests.find((item) => item.requestId === requestId); if (!request || request.status !== "open") throw new Error("input_request_not_open"); request.status = "dismissed"; return clone(request); }
  append({ feedbackId, daoId, runId, capability: reference, target, input, evidenceRefs = [], requestId = null, createdAt }) {
    if (this.feedback.some((item) => item.feedbackId === feedbackId)) throw new Error("duplicate_feedback"); const capability = feedbackCapability(reference);
    if (!capability.targetKinds.includes(target?.kind)) throw new Error("feedback_target_kind_mismatch"); const normalizedInput = validateSchemaValue(input, capability.inputSchema);
    if (evidenceRefs.some((ref) => !this.evidenceRefs.has(ref))) throw new Error("unknown_feedback_evidence");
    const request = requestId ? this.requests.find((item) => item.requestId === requestId) : null;
    if (requestId && (!request || request.status !== "open")) throw new Error("input_request_not_open");
    const record = { feedbackId, daoId, runId, capability: reference, target: clone(target), input: normalizedInput, evidenceRefs: [...evidenceRefs], requestId, createdAt }; this.feedback.push(record); this.attention.set(`${target.kind}:${target.id}`, { capability: reference, input: clone(normalizedInput), feedbackId });
    if (request) { request.status = "answered"; request.answerFeedbackId = feedbackId; }
    const type = LEARNING[reference]; let proposal = null;
    if (type) { proposal = { proposalId: `learning:${feedbackId}`, daoId, sourceFeedbackId: feedbackId, type, data: clone(normalizedInput), status: "pending", createdAt }; this.proposals.push(proposal); }
    return { feedback: clone(record), proposal: clone(proposal) };
  }
  review(proposalId, decision, reviewedAt) { const proposal = this.proposals.find((item) => item.proposalId === proposalId); if (!proposal || proposal.status !== "pending" || !["approved", "rejected"].includes(decision)) throw new Error("invalid_learning_review"); proposal.status = decision; proposal.reviewedAt = reviewedAt; if (decision === "approved") this.learnings.push({ learningId: `active:${proposalId}`, daoId: proposal.daoId, type: proposal.type, data: clone(proposal.data), sourceProposalId: proposalId, active: true, activatedAt: reviewedAt }); return clone(proposal); }
  projection(daoId, now = Date.now()) { this.expire(now); return { feedback: clone(this.feedback.filter((item) => item.daoId === daoId)), openRequests: clone(this.requests.filter((item) => item.daoId === daoId && item.status === "open")), proposals: clone(this.proposals.filter((item) => item.daoId === daoId)), activeLearnings: clone(this.learnings.filter((item) => item.daoId === daoId && item.active)), attention: [...this.attention.entries()].map(([target, value]) => ({ target, ...clone(value) })).sort((a, b) => a.target.localeCompare(b.target)) }; }
  rebuildProjection(daoId, now) { return this.projection(daoId, now); }
}

export class ConversationStore {
  constructor() { this.conversations = []; this.messages = []; }
  create(record) { if (this.conversations.some((item) => item.conversationId === record.conversationId)) throw new Error("duplicate_conversation"); const value = { ...clone(record), threadEpoch: 1, turnsSinceCompaction: 0, recoveryAttemptedEpoch: null }; this.conversations.push(value); return clone(value); }
  append({ messageId, conversationId, role, body, createdAt }) { const conversation = this.conversations.find((item) => item.conversationId === conversationId); if (!conversation || !["user", "assistant"].includes(role) || typeof body !== "string" || !body.trim()) throw new Error("invalid_message"); const message = { messageId, conversationId, daoId: conversation.daoId, runId: conversation.runId, graphSnapshotId: conversation.graphSnapshotId, role, body: body.trim().slice(0, 8_000), createdAt }; this.messages.push(message); if (role === "assistant") conversation.turnsSinceCompaction += 1; return clone(message); }
  failTurn() { return { retainedUserMessage: true }; }
  listMessages(conversationId) { return clone(this.messages.filter((item) => item.conversationId === conversationId).sort((a, b) => timestamp(a.createdAt) - timestamp(b.createdAt) || a.messageId.localeCompare(b.messageId)).slice(-100)); }
  listConversations(scope = {}) { return clone(this.conversations.filter((item) => Object.entries(scope).every(([key, value]) => item[key] === value)).sort((a, b) => timestamp(b.updatedAt ?? b.createdAt) - timestamp(a.updatedAt ?? a.createdAt) || a.conversationId.localeCompare(b.conversationId)).slice(0, 50)); }
  continuity(conversationId) { const conversation = this.conversations.find((item) => item.conversationId === conversationId); if (!conversation) return null; return buildConversationContinuity({ summary: conversation.summary, messages: this.listMessages(conversationId) }); }
  compact(conversationId, summary) { const conversation = this.conversations.find((item) => item.conversationId === conversationId); if (!conversation || !shouldCompactConversation(conversation)) return { compacted: false }; conversation.summary = summaryText(summary); conversation.threadEpoch += 1; conversation.turnsSinceCompaction = 0; conversation.codexThreadId = null; conversation.recoveryAttemptedEpoch = null; return { compacted: true, conversation: clone(conversation), continuity: this.continuity(conversationId) }; }
  recoverThread(conversationId, newThreadId) { const conversation = this.conversations.find((item) => item.conversationId === conversationId); if (!conversation) throw new Error("unknown_conversation"); if (conversation.recoveryAttemptedEpoch === conversation.threadEpoch) throw new Error("thread_recovery_already_attempted"); conversation.recoveryAttemptedEpoch = conversation.threadEpoch; conversation.codexThreadId = newThreadId; return clone(conversation); }
  rebuildProjection() { return { conversations: clone(this.conversations), messages: clone(this.messages) }; }
}

export { LEARNING as FEEDBACK_LEARNING_MAP };
