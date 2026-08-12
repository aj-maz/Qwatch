export function dashboardConversationDisposition(conversation, { runId, daoId }) {
  if (!conversation) return "missing";
  if ((conversation.daoId ?? null) !== daoId) return "wrong_dao";
  return conversation.runId === runId ? "reuse" : "replace";
}
