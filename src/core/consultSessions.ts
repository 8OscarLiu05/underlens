import type { SessionRecord, UnderwritingCaseRecord } from './types';

/** 聊过、但还没得出结论的咨询，最近聊的排前面。只开了个头没说话的不算 */
export function listOpenConsults(sessions: SessionRecord[], cases: Pick<UnderwritingCaseRecord, 'sessionId'>[]): SessionRecord[] {
  const concluded = new Set(cases.map((c) => c.sessionId));
  return sessions
    .filter((s) => s.status !== 'deleted' && s.turnCount > 0 && !concluded.has(s.id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
