/**
 * What the host's gateway exposes to the coordinator.
 *
 * The capabilities this host offers are listed here, and each call is validated and answered with the platform's own
 * shapes — a request that does not hold what it must is refused before it reaches the host.
 */

import {
  parseCoordinatorAgentThreadRequest,
  parseCoordinatorTranscriptWindowRequest,
} from "../shared/rpc/coordinator.ts";
import type { BotRuntimeGateway } from "../host/bot/bot-runtime-gateway.ts";
import { botVaultSubmission } from "../host/bot/bot-vault-submission.ts";
import { createBotVoiceCalls } from "../host/bot/bot-voice-calls.ts";
import { createBotMeetings } from "../host/bot/bot-meetings.ts";
import { parseBotWorkflowAction } from '../shared/bot-workflows.ts';
import { PiWorkerClient } from '../host/bot/pi-worker-client.ts';
import { parseWorkspaceSkillAction } from '../shared/workspace-skills.ts';
import { parseSelectedMemoryFacts } from '../shared/bot-memory-import.ts';
import { searchBotHistory } from "../host/bot/bot-history-search.ts";
import { BotSubstrateError } from "../host/bot/substrate-client.ts";
import { findBotAttachment, isBotAttachmentGroup, stageBotAttachmentUploads } from "../host/bot/bot-attachments.ts";
import { readSlateGroupConfig } from "../host/groups/group-store.ts";
import { resolveSlateAgentDir } from "../host/storage/agent-paths.ts";
import { HOST_ACCOUNT_SLOT } from "../shared/send-acceptance.ts";

export const HOST_CAPABILITIES = [
  "orderedReplicasV1",
  "sendAcceptanceV1"
] as const;
export const CREATE_AGENT_NONCE_LEDGER_CAP = 64;
export const DISABLE_SEND_ACCEPT_RETURN_ENV = "SLATE_DISABLE_SEND_ACCEPT_RETURN";

const SLATE_AGENT_PURPOSES = new Set(["disk-saver", "plugin-auth"]);
const TEMPLATE_ID_PATTERN = /^[a-z0-9-]{1,64}$/;

type DynamicMethod = (...args: any[]) => any;
export type DynamicGatewayApi = Record<string, any>;

export interface HostGatewayDependencies {
  readonly extensions: {
    api(id: string): DynamicGatewayApi;
  };
  readonly hostEvents: {
    emit(event: unknown): unknown;
  };
  readonly rosterBookkeeping?: {
    readonly latestActiveAgentId: string | null;
  };
  decorateForeverBoxStatus(status: any): any;
  getHealth(): { readonly isBusy: boolean };
  kickstartIfPending(agentId: string): Promise<boolean>;
  requestDiskSaverAudit(agentId: string): Promise<boolean>;
  releaseAgentBox(agentId: string): Promise<void>;
  handleDesktopMcpAuthCompletion(completion: unknown): Promise<void>;
  forgetLocalToolPermission(agentId: string): void;
  readonly botRuntime?: BotRuntimeGateway | undefined;
  readonly now?: () => number;
}

function isSlateAgentPurpose(value: unknown): value is string {
  return typeof value === "string" && SLATE_AGENT_PURPOSES.has(value);
}

function sanitizeTemplateId(value: unknown): string | undefined {
  return typeof value === "string" && TEMPLATE_ID_PATTERN.test(value)
    ? value
    : undefined;
}

function call(api: DynamicGatewayApi, name: string): DynamicMethod {
  const candidate = api[name];
  if (typeof candidate !== "function") {
    throw new Error(`host extension method is unavailable: ${name}`);
  }
  return candidate.bind(api);
}

/**
 * Restores the shipped gateway call table. Each call delegates to the
 * extension that owned the behavior in the artifact; the host layer retains
 * cross-cutting nonce dedupe, observability, cleanup, feature gates, and status
 * decoration.
 */
export function createHostGatewayApi(
  ports: HostGatewayDependencies
): Record<string, DynamicMethod> {
  const transcript = ports.extensions.api("transcript");
  const uploads = ports.extensions.api("attachments");
  const schedules = ports.extensions.api("automations");
  const setup = ports.extensions.api("managed-setup");
  const hostSettings = ports.extensions.api("settings");
  const toolPermission = ports.extensions.api("local-tool-permission");
  const observability = ports.extensions.api("telemetry");
  const crossUser = ports.extensions.api("cross-user-sharing");
  const clock = ports.now ?? Date.now;
  const voiceCall = createBotVoiceCalls({
    recent: agentId => call(transcript, "getAgentTranscriptTail")(agentId, { limit: 32 })?.entries,
    append: (agentId, entries) => call(transcript, "appendAgentTranscriptEntries")(agentId, entries),
  }, process.env, clock);
  const meeting = createBotMeetings({
    read: agentId => call(transcript, "getAgentTranscript")(agentId),
    append: (agentId, entries) => call(transcript, "appendAgentTranscriptEntries")(agentId, entries),
  }, clock);
  const mintsByNonce = new Map<string, Promise<any>>();

  const noteActivity = (reason: "user_action" | "app_open") => {
    call(observability.analytics, "markActive")(reason);
  };

  const mint = async (args: any) => {
    const result = await call(transcript, "createAgent")(
      {
        name: args.name,
        description: args.description,
        ...(args.title === undefined ? {} : { title: args.title }),
        ...(args.avatarShape === undefined
          ? {}
          : { avatarShape: args.avatarShape }),
        ...(args.avatarColor === undefined
          ? {}
          : { avatarColor: args.avatarColor })
      },
      args.origin,
      {
        isIntroductionSuppressed: args.isIntroductionSuppressed ?? false,
        isKickstartRequested: args.isKickstartRequested ?? false,
        ...(isSlateAgentPurpose(args.purpose)
          ? { purpose: args.purpose }
          : {})
      }
    );
    noteActivity("user_action");
    const templateId = sanitizeTemplateId(args.templateId);
    call(observability.analytics, "trackEvent")("slate.agent.created", {
      agent_id: result.agent.id,
      origin: args.origin ?? "user",
      ...(templateId === undefined ? {} : { template_id: templateId })
    });
    return result;
  };

  const open = async (
    args: any,
    operation: "switchAgent" | "openAgentWindowed" | "openAgentTail"
  ) => {
    noteActivity("app_open");
    call(observability, "noteSlateModelExperimentActive")();
    const wasActive = call(transcript, "getActiveAgentId")() === args.id;
    const startedAt = clock();
    const result = operation === "switchAgent"
      ? await call(transcript, operation)(args.id)
      : await call(transcript, operation)(args.id, args.limit);
    const entries = operation === "switchAgent" ? result : result.entries;
    call(observability.logs, "reportAgentOpen")({
      conversationId: args.id,
      durationMs: clock() - startedAt,
      entryCount: entries.length,
      wasActive
    });
    void ports.kickstartIfPending(args.id);
    return result;
  };

  const share = async (name: string, args: any) => {
    noteActivity("user_action");
    return await call(crossUser, name)(args);
  };

  const routedTools = async () => {
    const extension = ports.extensions.api("mcp");
    const mcp = extension.mcp;
    const tools = await call(mcp, "listTools")({});
    return tools.map((tool: any) => ({
      name: tool.name,
      providerIdentifier: tool.providerIdentifier,
      toolName: tool.toolName,
      ...(tool.description == null ? {} : { description: tool.description }),
      ...(tool.inputSchema == null ? {} : { inputSchema: typeof tool.inputSchema.toJson === "function" ? tool.inputSchema.toJson() : tool.inputSchema }),
    }));
  };
  const routedExecute = async (args: any) => {
    const mcp = ports.extensions.api("mcp").mcp;
    const executor = call(mcp, "createExecutor")(undefined, undefined, { agentId: args.agentId });
    return await call(executor, "execute")({}, {
      name: args.toolName,
      toolName: args.name,
      providerIdentifier: args.providerIdentifier,
      args: args.args,
      toolCallId: args.toolCallId,
    });
  };

  return {
    botVoiceCall: voiceCall,
    botMeeting: meeting,
    configureBotWorkflows: (args: { agentId?: unknown; input?: unknown; library?: unknown }) => {
      const input = parseBotWorkflowAction(args?.input);
      const agentId = args?.agentId;
      const library = args?.library ?? 'workflows';
      if (!input || typeof agentId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(agentId)) return { status: 'invalid' };
      if ((library !== 'workflows' && library !== 'skills') || (library === 'skills' && input.action === 'run')) return { status: 'invalid' };
      if (call(transcript, 'listAgentsSync')().find((agent: any) => agent.id === agentId)?.isGroup === true) return { status: 'not-found' };
      if (input.action === 'run') {
        if (!ports.botRuntime?.readBinding(agentId)) throw new Error('Bot runtime is unavailable');
        noteActivity('user_action');
      }
      return call(transcript, 'configureBotWorkflows')(agentId, input, library);
    },
    getBotRuntimeSkills: async (args: { agentId?: unknown }) => {
      const agentId = args?.agentId;
      if (typeof agentId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(agentId)) return { status: 'invalid' };
      const binding = ports.botRuntime?.readBinding(agentId);
      if (!binding) return { status: 'asleep' };
      try {
        return { status: 'ok', skills: await new PiWorkerClient(binding).skills() };
      } catch {
        return { status: 'unavailable' };
      }
    },
    configureWorkspaceSkills: (args: { agentId?: unknown; workspaceId?: unknown; userId?: unknown; botName?: unknown; input?: unknown }) => {
      const runtime = ports.botRuntime;
      if (!runtime?.workspaceSkills) throw new Error('Workspace skills are unavailable');
      const { agentId, workspaceId, userId, botName } = args ?? {};
      const input = parseWorkspaceSkillAction(args?.input);
      const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
      if (!input || typeof agentId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(agentId) ||
          typeof workspaceId !== 'string' || !uuid.test(workspaceId) || typeof userId !== 'string' || !uuid.test(userId) ||
          typeof botName !== 'string' || !botName.trim() || botName.length > 128) return { status: 'invalid' };
      const agent = call(transcript, 'listAgentsSync')().find((candidate: any) => candidate.id === agentId);
      if (!agent || agent.isGroup === true) return { status: 'not-found' };
      const binding = runtime.readBinding(agentId);
      if (binding && (binding.userId !== userId || binding.workspaceId !== workspaceId)) return { status: 'forbidden' };
      return runtime.workspaceSkills.apply({ agentId, workspaceId, userId, botName }, input);
    },
    searchBotHistory: (args: unknown) => searchBotHistory(args, (agentId, beforeSeq) =>
      call(transcript, "getAgentTranscriptTail")(agentId, { beforeSeq, limit: 250 })),
    getTranscript: () => call(transcript, "ensureLoaded")(),
    getAgentTranscript: async (args: any) => {
      const entries = await call(transcript, "getAgentTranscript")(args.id);
      return typeof transcript.projectGroupQuestions === 'function'
        ? transcript.projectGroupQuestions(args.id, entries) : entries;
    },
    getAgentTranscriptPage: (args: any) =>
      call(transcript, "getAgentTranscriptPage")(args.id, args),
    getAgentTranscriptWindow: (args: unknown) => {
      const request = parseCoordinatorTranscriptWindowRequest(args);
      if (request == null) throw new Error("Malformed getAgentTranscriptWindow request");
      return call(transcript, "getAgentTranscriptWindow")(request.id, args);
    },
    getAgentTranscriptTail: (args: any) => {
      const tail = call(transcript, "getAgentTranscriptTail")(args.id, args);
      return typeof transcript.projectGroupQuestions === 'function'
        ? { ...tail, entries: transcript.projectGroupQuestions(args.id, tail.entries) } : tail;
    },
    getAgentThread: (args: unknown) => {
      const request = parseCoordinatorAgentThreadRequest(args);
      if (request == null) throw new Error("Malformed getAgentThread request");
      return call(transcript, "getAgentThread")(request.id, request.rootId);
    },

    sendPrompt: async (args: any) => {
      const acceptOnly = args.acceptOnly === true;
      if (acceptOnly && (typeof args.agentId !== 'string' || typeof args.clientNonce !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(args.clientNonce))) {
        throw new Error('A conversation and a valid send nonce are required');
      }
      const agentId =
        (typeof args.agentId === "string" && args.agentId.length > 0
          ? args.agentId
          : undefined) ??
        call(transcript, "getActiveAgentId")() ??
        ports.rosterBookkeeping?.latestActiveAgentId ??
        "unknown";
      const { attachmentUploads, ...messageArgs } = args;
      const isGroupRoom = call(transcript, "listAgentsSync")().find((agent: any) => agent.id === agentId)?.isGroup === true;
      const teachWorkflow = args.teachWorkflow === true;
      if (teachWorkflow && (!acceptOnly || isGroupRoom || !ports.botRuntime?.readBinding(agentId) || typeof args.prompt !== 'string' ||
          !args.prompt.trim() || !Array.isArray(attachmentUploads) || !attachmentUploads.length ||
          attachmentUploads.some(file => typeof file?.filename !== 'string' || !/\.jpe?g$/i.test(file.filename)))) {
        throw new Error('Teaching requires a private Bot and demonstration images');
      }
      if (attachmentUploads !== undefined) {
        const runtime = ports.botRuntime;
        if (!acceptOnly || !runtime || !/^[A-Za-z0-9_-]{1,128}$/.test(agentId)) {
          throw new Error('Bot attachments require a provisioned conversation');
        }
        const group = readSlateGroupConfig(resolveSlateAgentDir(agentId));
        const allowed = group ? isBotAttachmentGroup(group) : !isGroupRoom && runtime.readBinding(agentId) != null;
        if (!allowed) throw new Error('Bot attachments require a provisioned conversation');
      }
      const files = attachmentUploads === undefined ? undefined : await stageBotAttachmentUploads(agentId, attachmentUploads);
      call(observability, "reportMessageSent")({
        ...messageArgs,
        agentId,
        isGroupRoom,
      });
      await call(transcript, "sendPrompt")(args.prompt, {
        agentId: args.agentId,
        directAddressedAcceptance: acceptOnly || args.directAddressedAcceptance,
        attachmentPaths: files?.map(file => file.path) ?? args.attachmentPaths ?? [],
        attachmentNames: files?.map(file => file.name) ?? args.attachmentNames ?? [],
        richText: args.richText,
        replyToId: args.replyToId,
        clientNonce: args.clientNonce,
        isFork: args.isFork,
        traceparent: args.traceparent,
        enterEpochMs: args.enterEpochMs,
        composedAtMs: args.composedAtMs,
        ...(args.requireQuickBotReply === true ? { requireQuickBotReply: true } : {}),
        ...(teachWorkflow ? { teachWorkflow: true } : {}),
        queueUserTurn: acceptOnly,
        awaitTurn: !acceptOnly && process.env[DISABLE_SEND_ACCEPT_RETURN_ENV] === "1"
      });
      if (acceptOnly) {
        const receipt = call(transcript, 'promptAcceptanceStatus')({ accountSlot: HOST_ACCOUNT_SLOT, clientNonce: args.clientNonce });
        if (receipt.outcome !== 'found' || receipt.record.agentId !== agentId || receipt.record.status !== 'accepted' || !receipt.record.echoEntryId) {
          throw new Error('The send could not be confirmed');
        }
        return { accepted: true, entryId: receipt.record.echoEntryId };
      }
      return { accepted: true };
    },
    promptAcceptanceStatus: (args: any) =>
      call(transcript, "promptAcceptanceStatus")(args),
    respondToWidget: (args: any) => {
      noteActivity("user_action");
      call(observability.analytics, "trackEvent")("slate.widget.responded", {
        agent_id: args.agentId
      });
      return call(transcript, "respondToWidget")(
        args.entryId,
        args.value,
        args.agentId
      );
    },
    resolveAutoReviewApproval: (args: any) => {
      noteActivity("user_action");
      return call(
        ports.extensions.api("auto-review"),
        "resolveApproval"
      )(args);
    },
    resolveLocalToolPermission: async (args: any) => {
      noteActivity("user_action");
      await call(toolPermission, "resolveAsk")(args);
    },
    dismissWidget: (args: any) => {
      noteActivity("user_action");
      call(observability.analytics, "trackEvent")("slate.widget.dismissed", {
        agent_id: args.agentId
      });
      return call(transcript, "dismissWidget")(args);
    },
    submitSecret: (args: any) =>
      call(transcript, "submitSecret")(
        args.entryId,
        args.value,
        args.agentId
      ),
    reactToMessage: (args: any) => {
      noteActivity("user_action");
      call(observability.analytics, "trackEvent")("slate.reaction.added", {
        agent_id: args.agentId
      });
      return call(transcript, "reactToMessage")(
        args.entryId,
        args.emoji,
        args.agentId
      );
    },
    appendConnectorCard: (args: any) =>
      call(transcript, "appendConnectorCard")(args),

    listAgents: () => call(transcript, "listAgents")(),
    countAgents: () => call(transcript, "countAgentsOnDisk")(),
    searchAgents: async (args: any) =>
      await call(ports.extensions.api("content-search"), "isEnabled")()
        ? call(transcript, "searchAgents")(args.query, args.limit)
        : [],
    searchMedia: async (args: any) =>
      await call(ports.extensions.api("content-search"), "isEnabled")()
        ? call(transcript, "searchMedia")(args.query, args.limit)
        : [],
    createAgent: (args: any) => {
      const nonce = args.clientNonce;
      if (nonce == null || nonce.length === 0) return mint(args);
      const pending = mintsByNonce.get(nonce);
      if (pending != null) return pending;

      const minted = mint(args);
      mintsByNonce.set(nonce, minted);
      void minted.catch(() => mintsByNonce.delete(nonce));
      for (const oldest of mintsByNonce.keys()) {
        if (mintsByNonce.size <= CREATE_AGENT_NONCE_LEDGER_CAP) break;
        mintsByNonce.delete(oldest);
      }
      return minted;
    },
    createBackgroundAgent: async (args: any) => {
      const templateId = sanitizeTemplateId(args.templateId);
      const result = await call(transcript, "createBackgroundAgent")(
        {
          name: args.name,
          description: args.description,
          ...(args.title === undefined ? {} : { title: args.title }),
          ...(args.avatarShape === undefined ? {} : { avatarShape: args.avatarShape }),
          ...(args.avatarColor === undefined ? {} : { avatarColor: args.avatarColor }),
        },
        args.origin ?? "user",
        {
          isIntroductionSuppressed: args.isIntroductionSuppressed ?? true,
          isKickstartRequested: false,
          ...(isSlateAgentPurpose(args.purpose) ? { purpose: args.purpose } : {}),
        },
      );
      noteActivity("user_action");
      call(observability.analytics, "trackEvent")("slate.agent.created", {
        agent_id: result?.agent?.id,
        origin: args.origin ?? "user",
        ...(templateId === undefined ? {} : { template_id: templateId }),
      });
      return result;
    },
    appendAgentTranscriptEntries: (args: any) => {
      if (typeof args?.agentId !== "string" || !Array.isArray(args.entries)) {
        throw new Error("appendAgentTranscriptEntries requires agentId and entries");
      }
      if (args.entries.length > 500) {
        throw new Error("appendAgentTranscriptEntries accepts at most 500 entries per request");
      }
      const entries = args.entries;
      for (const entry of entries) {
        if (
          entry == null
          || typeof entry !== "object"
          || typeof entry.id !== "string"
          || entry.id.length === 0
          || entry.id.length > 256
          || typeof entry.kind !== "string"
          || entry.kind.length === 0
          || entry.kind.length > 80
        ) {
          throw new Error("appendAgentTranscriptEntries received an invalid entry");
        }
      }
      noteActivity("user_action");
      return call(transcript, "appendAgentTranscriptEntries")(args.agentId, entries);
    },
    replaceAgentTranscriptEntries: (args: any) => {
      if (typeof args?.agentId !== "string" || !Array.isArray(args.entries)) {
        throw new Error("replaceAgentTranscriptEntries requires agentId and entries");
      }
      if (args.entries.length > 10_000) {
        throw new Error("replaceAgentTranscriptEntries accepts at most 10000 entries per request");
      }
      for (const entry of args.entries) {
        if (
          entry == null
          || typeof entry !== "object"
          || typeof entry.id !== "string"
          || entry.id.length === 0
          || entry.id.length > 256
          || typeof entry.kind !== "string"
          || entry.kind.length === 0
          || entry.kind.length > 80
        ) {
          throw new Error("replaceAgentTranscriptEntries received an invalid entry");
        }
      }
      noteActivity("user_action");
      return call(transcript, "replaceAgentTranscriptEntries")(args.agentId, args.entries);
    },
    kickstartAgent: async (args: any) => ({
      isIntroductionInFlight: await ports.kickstartIfPending(args.id)
    }),
    requestDiskSaverAudit: async (args: any) => ({
      isAuditInFlight: await ports.requestDiskSaverAudit(args.id)
    }),
    createGroup: (args: any) => call(transcript, "createGroup")({
      name: args.name,
      description: args.description,
      memberIds: args.memberAgentIds,
      ...(typeof args.externalId === "string" && args.externalId.length > 0
        ? { externalId: args.externalId }
        : {}),
    }),
    setGroupMembers: (args: any) =>
      call(transcript, "setGroupMembers")(args.id, args.memberAgentIds),
    updateAgent: (args: any) =>
      call(transcript, "updateAgent")(args.id, args.profile),
    deleteAgent: async (args: any) => {
      await call(crossUser, "noteAgentDeleted")(args.id);
      const result = await call(transcript, "deleteAgent")(args.id);
      call(ports.extensions.api("session"), "forgetHandoff")(args.id);
      await call(schedules, "deleteAgentSchedules")(args.id).catch(
        () => undefined
      );
      await ports.releaseAgentBox(args.id);
      ports.hostEvents.emit({
        kind: "notification-agent-forgotten",
        agentId: args.id
      });
      ports.forgetLocalToolPermission(args.id);
      return result;
    },
    deleteAgents: async (args: any) => {
      for (const id of args.ids) {
        await call(crossUser, "noteAgentDeleted")(id);
      }
      const result = await call(transcript, "deleteAgents")(args.ids);
      for (const id of args.ids) {
        call(ports.extensions.api("session"), "forgetHandoff")(id);
        await call(schedules, "deleteAgentSchedules")(id).catch(
          () => undefined
        );
        await ports.releaseAgentBox(id);
        ports.hostEvents.emit({
          kind: "notification-agent-forgotten",
          agentId: id
        });
        ports.forgetLocalToolPermission(id);
      }
      return result;
    },
    duplicateAgent: (args: any) => call(transcript, "cloneAgent")(args.id),
    setAgentUnread: (args: any) =>
      call(transcript, "setAgentUnread")(args.id, args.isUnread, args.atMs),
    setAgentNotificationsEnabled: async () => undefined,
    setAgentNotifyOnUpdates: (args: any) =>
      call(transcript, "setAgentNotifyOnUpdates")(args.id, args.isEnabled),
    setAgentHiddenFromSidebar: (args: any) =>
      call(transcript, "setAgentHiddenFromSidebar")(args.id, args.isHidden),
    openAgent: (args: any) => open(args, "switchAgent"),
    openAgentWindowed: (args: any) => open(args, "openAgentWindowed"),
    openAgentTail: (args: any) => open(args, "openAgentTail"),
    setWindowFocused: (args: any) =>
      call(transcript, "setWindowFocused")(args.isFocused),

    getAgentMemories: (args: any) =>
      call(transcript, "getAgentMemories")(args.id),
    importAgentProfileMemories: (args: { id?: unknown; facts?: unknown }) => {
      const facts = parseSelectedMemoryFacts(args?.facts);
      if (!facts || typeof args?.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(args.id)) {
        throw new BotSubstrateError('Invalid memory import', 400, 'BOT_MEMORY_IMPORT_INVALID', false);
      }
      const agent = call(transcript, 'listAgentsSync')().find((item: any) => item.id === args.id);
      if (!agent || agent.isGroup) throw new BotSubstrateError('Bot does not exist', 404, 'BOT_NOT_FOUND', false);
      return call(transcript, 'importAgentProfileMemories')(args.id, facts);
    },
    deleteAgentMemory: (args: any) =>
      call(transcript, "deleteAgentMemory")(args.id, args.memoryId),
    clearAgentMemories: (args: any) =>
      call(transcript, "clearAgentMemories")(args.id),
    getAgentAutomations: (args: any) =>
      call(transcript, "getAgentAutomations")(args.id),
    listAllAutomations: () => call(transcript, "listAllAutomations")(),
    isAgentNetworkEnabled: () =>
      call(ports.extensions.api("experiments"), "isAgentNetworkEnabled")(),
    isGlobalSearchEnabled: () =>
      call(ports.extensions.api("content-search"), "isEnabled")(),
    isEgressTunnelAvailable: async () =>
      process.env.SLATE_EGRESS_TUNNEL_ENABLED === "1",

    getSharingState: () => call(crossUser, "getSharingState")(),
    createRoomFromAgent: (args: any) =>
      share("createRoomFromAgent", args),
    createRoomInvite: (args: any) =>
      share("createRoomInvite", args),
    joinSharedRoom: (args: any) => share("joinSharedRoom", args),
    respondToRoomJoinRequest: (args: any) =>
      share("respondToRoomJoinRequest", args),
    createSharedRoom: (args: any) =>
      share("createSharedRoom", args),
    addOwnAgentToSharedRoom: (args: any) =>
      share("addOwnAgentToSharedRoom", args),
    removeOwnAgentFromSharedRoom: (args: any) =>
      share("removeOwnAgentFromSharedRoom", args),
    setSharedRoomTyping: (args: any) =>
      call(crossUser, "setSharedRoomTyping")(args),
    leaveSharedRoom: (args: any) => share("leaveSharedRoom", args),

    setAgentAutomationEnabled: (args: any) =>
      call(transcript, "setAgentAutomationEnabled")(
        args.id,
        args.automationId,
        args.isEnabled
      ),
    createAgentAutomation: async (args: any) => {
      noteActivity("user_action");
      const countBefore = (await call(transcript, "getAgentAutomations")(
        args.id
      )).length;
      const created = await call(transcript, "createAgentAutomation")(
        args.id,
        args.spec
      );
      if (created.length > countBefore) {
        call(observability.analytics, "trackEvent")("slate.automation.created", {
          agent_id: args.id,
          trigger_type: args.spec.trigger.type,
          source: "automations_ui"
        });
      }
      return created;
    },
    updateAgentAutomation: (args: any) =>
      call(transcript, "updateAgentAutomation")(
        args.id,
        args.automationId,
        args.spec
      ),
    deleteAgentAutomation: (args: any) =>
      call(transcript, "deleteAgentAutomation")(args.id, args.automationId),
    runAgentAutomationNow: (args: any) => {
      noteActivity("user_action");
      return call(transcript, "runAgentAutomationNow")(
        args.id,
        args.automationId
      );
    },
    broadcastToAgents: async (args: any) => {
      noteActivity("user_action");
      const result = await call(transcript, "broadcastToAgents")(
        args.targets,
        args.message
      );
      call(observability.analytics, "trackEvent")("slate.broadcast.sent", {
        total: result.total,
        scheduled: result.scheduled,
        targets: args.targets === "all" ? "all" : "subset"
      });
      return result;
    },

    getAgentWorkflows: (args: any) =>
      call(transcript, "getAgentWorkflows")(args.id),
    createAgentWorkflow: async (args: any) => {
      const isAutomation = args.spec.trigger != null;
      if (isAutomation) noteActivity("user_action");
      const countBefore = isAutomation
        ? (await call(transcript, "getAgentAutomations")(args.id)).length
        : 0;
      const workflows = await call(transcript, "createAgentWorkflow")(
        args.id,
        args.spec
      );
      if (isAutomation) {
        const countAfter = (await call(transcript, "getAgentAutomations")(
          args.id
        )).length;
        if (countAfter > countBefore) {
          call(observability.analytics, "trackEvent")(
            "slate.automation.created",
            {
              agent_id: args.id,
              trigger_type: "cron",
              source: "workflow_ui"
            }
          );
        }
      }
      return workflows;
    },
    updateAgentWorkflow: (args: any) =>
      call(transcript, "updateAgentWorkflow")(
        args.id,
        args.workflowId,
        args.spec
      ),
    setAgentWorkflowEnabled: (args: any) =>
      call(transcript, "setAgentWorkflowEnabled")(
        args.id,
        args.workflowId,
        args.isEnabled
      ),
    deleteAgentWorkflow: (args: any) =>
      call(transcript, "deleteAgentWorkflow")(args.id, args.workflowId),
    runAgentWorkflowNow: (args: any) =>
      call(transcript, "runAgentWorkflowNow")(args.id, args.workflowId),
    importAgentWorkflowText: (args: any) =>
      call(transcript, "importAgentWorkflowMarkdown")(
        args.id,
        args.markdown,
        args.name
      ),
    importAgentWorkflowUrl: (args: any) =>
      call(transcript, "importAgentWorkflowUrl")(args.id, args.url, args.name),
    portAgentLocalSkills: (args: any) =>
      call(transcript, "portAgentLocalSkills")(args.id),
    getConversationOutline: (args: any) => {
      const delegated = typeof args?.parentAgentId === 'string' && typeof args?.id === 'string'
        ? ports.botRuntime?.subagents?.outline(args.parentAgentId, args.id) : undefined;
      return delegated ?? call(transcript, "getConversationOutline")(args.id);
    },

    skillsCatalog: () => call(setup, "skillsCatalog")(),
    syncPluginSkills: () =>
      call(ports.extensions.api("mcp"), "syncPluginSkills")(),
    getPluginSyncStatus: () =>
      call(ports.extensions.api("mcp"), "pluginSyncStatus")(),
    getSkillPublishTargets: () =>
      call(ports.extensions.api("mcp").skillPublish, "listTargets")(),
    publishSkill: (args: any) =>
      call(ports.extensions.api("mcp").skillPublish, "publish")(args),
    resyncPublishedSkill: (args: any) =>
      call(ports.extensions.api("mcp").skillPublish, "resync")(args),
    unpublishSkill: (args: any) =>
      call(ports.extensions.api("mcp").skillPublish, "unpublish")(args),

    getAgentChannels: (args: any) =>
      call(schedules, "getAgentChannels")(args.id),
    connectChannel: async (args: any) => {
      call(transcript, "connectChannel")(args.id, args.platform, args.token);
      return call(schedules, "getAgentChannels")(args.id);
    },
    disconnectChannel: async (args: any) => {
      call(transcript, "disconnectChannel")(args.id, args.platform);
      return call(schedules, "getAgentChannels")(args.id);
    },
    refreshChannel: (args: any) =>
      call(schedules, "getAgentChannels")(args.id),
    getListenerIntegrations: () =>
      call(schedules, "getListenerIntegrations")(),
    getListenerConnectUrl: async (args: any) => ({
      url: await call(schedules, "getListenerConnectUrl")(args.platform)
    }),
    getSubagents: async (args: any) => [
      ...await call(transcript, "getSubagents")(args.id),
      ...ports.botRuntime?.subagents?.list(args.id) ?? [],
    ],
    getAsyncTasks: async (args: any) => [
      ...await call(transcript, "getAsyncTasks")(args.id),
      ...ports.botRuntime?.subagents?.list(args.id).filter(row => row.status === 'running').map(row => ({
        kind: 'subagent', id: row.subagentId, label: row.title, status: row.status, startedAtMs: row.startedAtMs,
      })) ?? [],
    ],
    setAgentAvatarBytes: (args: any) =>
      call(transcript, "setAgentAvatarBytes")(
        args.id,
        args.pngBase64 == null
          ? null
          : Uint8Array.from(Buffer.from(args.pngBase64, "base64"))
      ),
    getAgentAvatar: (args: any) => call(transcript, "getAgentAvatar")(args.id),

    getForeverBoxStatus: async (args: any) =>
      ports.decorateForeverBoxStatus(
        await call(ports.extensions.api("forever-box"), "getStatus")(args)
      ),
    getCloudAgentInfo: (args: any) =>
      call(ports.extensions.api("cloud-agents"), "getInfo")(
        args.agentId,
        args.includeFiles
      ),
    ensureForeverBox: async (args: any) =>
      ports.decorateForeverBoxStatus(
        await call(ports.extensions.api("forever-box"), "ensure")(args)
      ),
    resetForeverBox: async (args: any) =>
      ports.decorateForeverBoxStatus(
        await call(ports.extensions.api("forever-box"), "reset")(args)
      ),
    updateForeverBox: async (args: any) =>
      ports.decorateForeverBoxStatus(
        await call(ports.extensions.api("forever-box"), "update")(args)
      ),
    autoUpdateBoxNow: () =>
      call(ports.extensions.api("forever-box"), "autoUpdateNow")(),
    snapshotBoxStoreNow: (args: any) =>
      call(ports.extensions.api("box-store-sync"), "snapshotBoxStoreNow")(
        args
      ),
    getBoxStoreStatus: () =>
      call(ports.extensions.api("box-store-sync"), "getBoxStoreStatus")(),
    clearBoxStoreNow: () =>
      call(ports.extensions.api("box-store-sync"), "clearBoxStoreNow")(),
    updateHostNow: (args: any) =>
      call(ports.extensions.api("host-upgrade"), "updateHostNow")(args),
    getHostStatus: async () => ({
      ...call(ports.extensions.api("host-upgrade"), "getVersionState")(),
      isBusy: ports.getHealth().isBusy,
      capabilities: HOST_CAPABILITIES
    }),
    setBoxMigrating: async (args: any) => {
      call(ports.extensions.api("forever-box"), "setMigrating")({
        migrating: args.migrating === true
      });
      return { ok: true };
    },
    prepareBoxForRecreate: async () => {
      await call(schedules, "suspendWakes")();
      return await call(transcript, "quiesceForRecreate")();
    },
    resumeBoxAfterRecreate: async (args: any) => {
      call(schedules, "resumeWakes")();
      await call(crossUser, "resumeAfterRecreate")();
      return await call(transcript, "resumeAfterRecreate")(
        args.agentIds ?? [],
        args.pendingWakes
      );
    },
    handBackForeverBox: (args: any) =>
      call(ports.extensions.api("session"), "endHandoff")(
        args.id,
        args.trigger ?? "button"
      ),

    startTeachRecording: (args: any) =>
      call(ports.extensions.api("teach-recording"), "start")(args),
    stopTeachRecording: (args: any) =>
      call(ports.extensions.api("teach-recording"), "stop")(args),
    getTeachRecordingStatus: () =>
      call(ports.extensions.api("teach-recording"), "getStatus")(),
    getTrays: () => call(ports.extensions.api("trays"), "list")(),
    dismissTray: (args: any) =>
      call(ports.extensions.api("trays"), "dismiss")(args),
    clearTrays: () => call(ports.extensions.api("trays"), "clearAll")(),

    uploadAttachment: (args: any) => call(uploads, "upload")(args),
    readAttachmentImage: (args: any) => call(uploads, "readImage")(args),
    readAttachmentText: (args: any) => call(uploads, "readText")(args),
    readAttachmentChunk: (args: any) => call(uploads, "readChunk")(args),
    getHostSettings: () => call(hostSettings, "getHostSettings")(),
    setHostSettings: (args: any) => {
      const result = call(hostSettings, "setHostSettings")(args);
      if (args.localToolPermission !== undefined) {
        call(toolPermission, "notePermissionChanged")();
      }
      if (args.webauthnProxyEnabled !== undefined) {
        call(ports.extensions.api("webauthn-proxy"), "applyEnablement")(
          args.webauthnProxyEnabled
        );
      }
      return result;
    },

    refreshMcp: async ({ completion, routedAction, routedArgs }: any) => {
      if (routedAction === "list-tools") return await routedTools();
      if (routedAction === "execute-tool") return await routedExecute(routedArgs);
      if (completion != null) {
        await ports.handleDesktopMcpAuthCompletion(completion);
        return;
      }
      await call(ports.extensions.api("mcp").management, "restart")();
    },
    listRoutedMcpTools: routedTools,
    executeRoutedMcpTool: routedExecute,
    listBoxMcpServers: async ({ serverIdentifiers }: any) => {
      const servers = await call(
        ports.extensions.api("mcp"),
        "listBoxServers"
      )(serverIdentifiers);
      return {
        servers: servers.map((server: any) => ({
          serverIdentifier: server.serverIdentifier,
          status: server.status,
          ...(server.statusDetail == null
            ? {}
            : { statusDetail: server.statusDetail }),
          toolCount: server.toolCount
        }))
      };
    },
    completeMcpOAuth: async () => undefined,
    requestWebAuthnCeremony: (args: any) =>
      call(ports.extensions.api("webauthn-proxy"), "requestCeremony")(args),
    setBoxSecrets: ({ secrets }: any) =>
      call(ports.extensions.api("secrets"), "set")({ secrets }),
    getBoxSecretsStatus: () =>
      call(ports.extensions.api("secrets"), "getStatus")(),
    ensureBotBox: (args: any) => {
      if (ports.botRuntime == null) throw new Error("Bot runtime is unavailable");
      return ports.botRuntime.ensure(args);
    },
    restartBotBox: (args: any) => {
      const runtime = ports.botRuntime;
      if (!runtime?.restart) throw new BotSubstrateError('Bot restart is unavailable', 503, 'BOT_RUNTIME_UNAVAILABLE', true);
      if (typeof args?.agentId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(args.agentId)) {
        throw new BotSubstrateError('Invalid Agent id', 400, 'BOT_RUNTIME_ARGS_INVALID', false);
      }
      const agent = call(transcript, 'listAgentsSync')().find((item: any) => item.id === args.agentId);
      if (!agent || agent.isGroup) throw new BotSubstrateError('Bot runtime is unavailable', 404, 'BOT_NOT_FOUND', false);
      if (agent.isRunning || runtime.subagents?.list(args.agentId).some(task => task.status === 'running')) {
        throw new BotSubstrateError('The Bot runtime is busy', 409, 'BOT_RUNTIME_BUSY', true);
      }
      return runtime.restart(args);
    },
    manageBotSnapshotMetadata: (args: any) => {
      const runtime = ports.botRuntime;
      if (!runtime?.snapshots) throw new BotSubstrateError('Bot snapshots are unavailable', 503, 'BOT_RUNTIME_UNAVAILABLE', true);
      const agent = call(transcript, 'listAgentsSync')().find((item: any) => item.id === args?.agentId);
      if (!agent || agent.isGroup) throw new BotSubstrateError('Bot runtime is unavailable', 404, 'BOT_NOT_FOUND', false);
      return runtime.snapshots(args);
    },
    getBotBoxStatus: (args: any) => {
      if (ports.botRuntime == null) throw new Error("Bot runtime is unavailable");
      return ports.botRuntime.status(args);
    },
    releaseBotBox: async (args: any) => {
      if (ports.botRuntime == null) throw new Error("Bot runtime is unavailable");
      if (typeof args?.agentId === 'string') await ports.botRuntime.subagents?.cancelAll(args.agentId).catch(() => undefined);
      return ports.botRuntime.release(args);
    },
    respondBotExtensionUi: (args: any) => {
      if (ports.botRuntime == null) throw new Error("Bot runtime is unavailable");
      if (args?.group === true) {
        const memberId = call(transcript, 'groupQuestionMember')(args.agentId, args.id);
        if (!memberId) throw new BotSubstrateError('This question is no longer available', 410, 'BOT_QUESTION_EXPIRED', false);
        return ports.botRuntime.respondExtensionUi({ ...args, agentId: memberId }, true);
      }
      return ports.botRuntime.respondExtensionUi(args);
    },
    configureBotConnectors: (args: unknown) => {
      if (!ports.botRuntime?.connectors) throw new Error('Bot connectors are unavailable');
      return ports.botRuntime.connectors.configure(args);
    },
    configureAccountVault: (args: unknown) => {
      if (!ports.botRuntime?.accountVault) throw new Error('Account vault is unavailable');
      return ports.botRuntime.accountVault.configure(args);
    },
    submitBotVaultLogin: botVaultSubmission(ports.botRuntime, { read: (agentId) => call(transcript, "getAgentTranscript")(agentId) }),
    readBotAttachment: async (args: { agentId?: string; entryId?: string }) => {
      if (typeof args?.agentId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(args.agentId) || typeof args.entryId !== 'string' || !args.entryId.length || args.entryId.length > 256) return null;
      return findBotAttachment(args.agentId, await call(transcript, "getAgentTranscript")(args.agentId), args.entryId);
    },
    receiveBotConnectorEvent: async (args: { agentId?: string; botId?: string }) => {
      const runtime = ports.botRuntime;
      if (!runtime?.connectors || typeof args?.agentId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(args.agentId)) {
        return { outcome: 'unauthorized' };
      }
      const delivery = runtime.connectors.incoming(args.agentId, args);
      if (delivery.outcome !== 'event') return delivery;
      const binding = runtime.readBinding(args.agentId);
      if (!binding || binding.botId !== args.botId) return { outcome: 'unavailable' };
      const clientNonce = `connector-${args.agentId}-${delivery.nonce}`;
      const lookup = () => call(transcript, 'promptAcceptanceStatus')({ accountSlot: HOST_ACCOUNT_SLOT, clientNonce });
      if (lookup().record?.status !== 'accepted') {
        await call(transcript, 'sendPrompt')(delivery.prompt, {
          agentId: args.agentId, clientNonce, externalChannel: delivery.provider,
          directAddressedAcceptance: true, queueUserTurn: true,
        });
      }
      const receipt = lookup();
      return { outcome: receipt.record?.agentId === args.agentId && receipt.record?.status === 'accepted' ? 'accepted' : 'unavailable' };
    },
    getInspirationState: (args: any) =>
      call(transcript, "getInspirationState")(args.id),
    setInspirationConfig: (args: any) =>
      call(transcript, "setInspirationConfig")(args.id, args.config),
    runInspirationNow: (args: any) =>
      call(transcript, "runInspirationNow")(args.id),
    recordInspirationFeedback: (args: any) =>
      call(transcript, "recordInspirationFeedback")(args.id, args.recordId, args.feedback),
    nominateInspiration: (args: any) =>
      call(transcript, "nominateInspiration")(args.fromAgentId, args.targetAgentId, args.task)
  };
}
