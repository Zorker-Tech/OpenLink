import type { GroupDescription, GroupMember, GroupMessage } from "../groups/group-chat.ts"
import type { BotGroupAttachment } from "../bot/bot-attachments.ts"

export type GroupMemberReply = string | BotGroupAttachment

export interface GroupOrchestratorDeps {
  resolveMembers(ids: readonly string[]): Promise<GroupMember[]>
  readHistory(): readonly GroupMessage[]
  isCurrent(): boolean
  runMemberTurn(args: {
    readonly member: GroupMember
    readonly systemPrompt: string
    readonly prompt: string
    readonly attachmentEntryIds?: readonly string[]
    readonly maxReplies?: number
  }): Promise<readonly GroupMemberReply[]>
  postMemberMessage(member: GroupMember, content: GroupMemberReply): void
  finalizeMemberTurn?(member: GroupMember): void
  isSharedRoom?: boolean
}

export interface GroupOrchestrationRequest {
  readonly group: GroupDescription
  readonly memberIds: readonly string[]
}
