/**
 * The Bot runtime commands the application BFF calls.
 *
 * The gateway is a thin command adapter over the Bot box port. It validates
 * the wire arguments, keeps worker credentials on the host, and returns only
 * the desktop capability the surface needs.
 */
import type { BotRuntimeBinding } from "./bot-runtime-store.ts";
import { BotRuntimeStore } from "./bot-runtime-store.ts";
import { BotConnectors } from './bot-connectors.ts';
import { BotConnectorStore } from './bot-connector-store.ts';
import { AccountVault } from './account-vault.ts';
import { BotWorkspaceSkills } from '../skills/bot-workspace-skills.ts';
import { BotRuntimeActivity } from './bot-runtime-activity.ts';
import { parseBotSnapshotAction, type BotSnapshotResult } from '../../shared/bot-snapshots.ts';
import type { BotSubagents } from './bot-subagents.ts';
import { dirname, join } from 'node:path';
import { createSubstrateBotBoxProvider, type BotBoxProvider } from "./bot-box-provider.ts";
import {
  BotSubstrateError,
  respondBotWorkerExtensionUi,
  type BotSubstrateRuntimeConfiguration,
} from "./substrate-client.ts";

export interface BotRuntimeGateway {
  readonly subagents?: BotSubagents;
  readonly connectors?: BotConnectors;
  readonly accountVault?: AccountVault;
  readonly workspaceSkills?: BotWorkspaceSkills;
  readonly activity?: BotRuntimeActivity;
  ensure(args: unknown): Promise<Record<string, unknown>>;
  restart?(args: unknown): Promise<Record<string, unknown>>;
  snapshots?(args: unknown): Promise<BotSnapshotResult>;
  status(args: unknown): Promise<Record<string, unknown>>;
  release(args: unknown): Promise<Record<string, unknown>>;
  respondExtensionUi(args: unknown, groupMember?: boolean): Promise<Record<string, unknown>>;
  readBinding(agentId: string): BotRuntimeBinding | null;
}

function recordOf(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new BotSubstrateError(`${label} is invalid`, 400, "BOT_RUNTIME_ARGS_INVALID", false);
  }
  return value as Record<string, unknown>;
}

function textOf(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  if (typeof value !== "string" || value.length === 0 || value.length > 256) {
    throw new BotSubstrateError(`${name} is invalid`, 400, "BOT_RUNTIME_ARGS_INVALID", false);
  }
  return value;
}

function runtimeConfigurationOf(value: unknown): BotSubstrateRuntimeConfiguration {
  const record = recordOf(value, "runtimeConfiguration");
  return {
    providerId: textOf(record, "providerId"),
    modelId: textOf(record, "modelId"),
    apiKey: textOf(record, "apiKey"),
    baseUrl: textOf(record, "baseUrl"),
    revision: textOf(record, "revision"),
  };
}

function bindingPayload(binding: BotRuntimeBinding): Record<string, unknown> {
  return {
    ok: true,
    state: "running",
    boxKey: binding.boxKey,
    sandboxId: binding.sandboxId,
    desktopUrl: binding.desktopUrl,
    vncUrl: binding.vncUrl,
  };
}

export function createBotRuntimeGateway(store: BotRuntimeStore): BotRuntimeGateway {
  return {
    ...createBotRuntimeGatewayWithProvider(createSubstrateBotBoxProvider(store)),
    connectors: new BotConnectors(new BotConnectorStore(store.rootDir)),
    accountVault: new AccountVault(join(dirname(store.rootDir), 'account-vault')),
    workspaceSkills: new BotWorkspaceSkills(join(dirname(store.rootDir), 'workspace-skills'), store.rootDir),
  };
}

export function createBotRuntimeGatewayWithProvider(provider: BotBoxProvider): BotRuntimeGateway {
  const activity = new BotRuntimeActivity();
  const identity = (body: Record<string, unknown>) => ({
    agentId: textOf(body, 'agentId'), botId: textOf(body, 'botId'), projectId: textOf(body, 'projectId'),
    userId: textOf(body, 'userId'), workspaceId: textOf(body, 'workspaceId'),
  });
  const configure = async (args: unknown, restart: boolean) => {
    const body = recordOf(args, "Bot runtime configuration");
    const snapshot = body.snapshot === undefined ? undefined : parseBotSnapshotAction(body.snapshot);
    if (body.snapshot !== undefined && (!snapshot || !restart || (snapshot.action !== 'create' && snapshot.action !== 'restore'))) {
      throw new BotSubstrateError('Bot snapshot operation is invalid', 400, 'BOT_RUNTIME_ARGS_INVALID', false);
    }
    const input = {
      ...identity(body),
      runtimeConfiguration: runtimeConfigurationOf(body.runtimeConfiguration),
      ...(body.nativeSession === undefined ? {} : { nativeSession: body.nativeSession as { header: Record<string, unknown>; entries: ReadonlyArray<Record<string, unknown>> } }),
      agent: "pi" as const,
      accessMode: "restricted" as const,
      ...(snapshot?.action === 'create' || snapshot?.action === 'restore' ? { snapshot } : {}),
    };
    const restartProvider = provider.restart;
    if (restart && !restartProvider) throw new BotSubstrateError('Bot restart is unavailable', 503, 'BOT_RUNTIME_UNAVAILABLE', true);
    const endpoint = restart && restartProvider
      ? await activity.restart(input.agentId, () => restartProvider.call(provider, input))
      : await activity.use(input.agentId, () => provider.ensure(input));
    return {
      ok: true,
      boxKey: endpoint.boxKey,
      sandboxId: endpoint.sandboxId,
      desktopUrl: endpoint.desktopUrl,
      vncUrl: endpoint.vncUrl,
      ...(endpoint.snapshotResult ? { snapshotResult: endpoint.snapshotResult } : {}),
    };
  };
  return {
    activity,
    ensure: args => configure(args, false),
    restart: args => configure(args, true),
    async snapshots(args) {
      const body = recordOf(args, 'Bot snapshot metadata');
      const action = parseBotSnapshotAction(body.snapshot);
      if (!action || (action.action !== 'list' && action.action !== 'delete')) {
        throw new BotSubstrateError('Bot snapshot operation is invalid', 400, 'BOT_RUNTIME_ARGS_INVALID', false);
      }
      const input = identity(body);
      const snapshots = provider.snapshots;
      return snapshots ? activity.use(input.agentId, () => snapshots.call(provider, input, action)) : { status: 'unavailable' };
    },

    async status(args: unknown) {
      const body = recordOf(args, "Bot runtime status");
      const status = await provider.status(textOf(body, "agentId"));
      return status.binding === null ? { ok: true, state: "absent" } : bindingPayload(status.binding);
    },

    async release(args: unknown) {
      const body = recordOf(args, "Bot runtime release");
      const agentId = textOf(body, "agentId");
      await activity.waitForRestart(agentId);
      return { ok: true, released: await activity.use(agentId, () => provider.release(agentId)) };
    },

    async respondExtensionUi(args: unknown, groupMember = false) {
      const body = recordOf(args, "Bot extension response");
      const agentId = textOf(body, "agentId");
      const binding = provider.readBinding(agentId);
      if (binding === null) throw new BotSubstrateError("Bot runtime is not provisioned", 409, "BOT_RUNTIME_NOT_READY", true);
      const id = textOf(body, "id");
      const confirmed = body.confirmed;
      const value = body.value;
      const cancelled = body.cancelled;
      const computerHandoff = body.computerHandoff;
      if (confirmed !== undefined && typeof confirmed !== "boolean") throw new BotSubstrateError("confirmed is invalid", 400, "BOT_RUNTIME_ARGS_INVALID", false);
      if (value !== undefined && (typeof value !== "string" || value.length > 100_000)) throw new BotSubstrateError("value is invalid", 400, "BOT_RUNTIME_ARGS_INVALID", false);
      if (cancelled !== undefined && cancelled !== true) throw new BotSubstrateError("cancelled is invalid", 400, "BOT_RUNTIME_ARGS_INVALID", false);
      if (computerHandoff !== undefined && (computerHandoff !== true || groupMember || (confirmed !== true && cancelled !== true) || value !== undefined)) {
        throw new BotSubstrateError('The computer handoff response is invalid', 400, 'BOT_RUNTIME_ARGS_INVALID', false);
      }
      await respondBotWorkerExtensionUi(binding, {
        id,
        ...(confirmed === undefined ? {} : { confirmed }),
        ...(value === undefined ? {} : { value }),
        ...(cancelled === true ? { cancelled: true as const } : {}),
        ...(computerHandoff === true ? { computerHandoff: true as const } : {}),
      }, groupMember);
      return { ok: true };
    },

    readBinding(agentId: string) {
      return provider.readBinding(agentId);
    },
  };
}
