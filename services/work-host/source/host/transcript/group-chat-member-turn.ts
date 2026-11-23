import {
  GROUP_MAX_MESSAGES_PER_TURN,
  GROUP_PROMPT_HISTORY_LIMIT,
  SHARED_ROOM_HISTORY_LIMIT,
  buildGroupMemberSystemPrompt,
  buildGroupTurnPrompt,
  isPassContent,
  messagesSinceMemberLastSpoke,
  type GroupDescription,
  type GroupMember,
} from "../groups/group-chat.ts"
import type { GroupMemberReply, GroupOrchestratorDeps } from "./group-chat-orchestrator-contracts.ts"

export async function runGroupMemberTurn(
  dependencies: GroupOrchestratorDeps,
  group: GroupDescription,
  member: GroupMember,
  members: readonly GroupMember[],
  maxReplies = GROUP_MAX_MESSAGES_PER_TURN,
): Promise<GroupMemberReply[]> {
  const peers = members.filter((candidate) => candidate.id !== member.id)
  const history = dependencies.readHistory()
  const newMessages = dependencies.isSharedRoom === true
    ? history.slice(-SHARED_ROOM_HISTORY_LIMIT)
    : messagesSinceMemberLastSpoke(history, member.id)
  const attachmentEntryIds = newMessages.slice(-GROUP_PROMPT_HISTORY_LIMIT).flatMap(message => message.attachment && message.id ? [message.id] : [])
  const responses = await dependencies.runMemberTurn({
    member,
    systemPrompt: buildGroupMemberSystemPrompt(member, group, peers, {
      isSharedRoom: dependencies.isSharedRoom === true,
    }),
    prompt: buildGroupTurnPrompt({ member, group, peers, newMessages }),
    maxReplies,
    ...(attachmentEntryIds.length ? { attachmentEntryIds } : {}),
  })

  const delivered: GroupMemberReply[] = []
  for (const response of responses) {
    if (typeof response === 'string' && isPassContent(response)) continue
    delivered.push(typeof response === 'string' ? response.trim() : response)
    if (delivered.length >= maxReplies) break
  }
  return delivered
}
