import type { PluginRuntime } from "aurotrone/plugin-sdk/channel-core";
import type { ChannelIngressMonitorLifecycle } from "aurotrone/plugin-sdk/channel-outbound";
import type {
  DmPolicy,
  GroupPolicy,
  AurotroneConfig,
  SignalReactionNotificationMode,
} from "aurotrone/plugin-sdk/config-contracts";
import type { HistoryEntry } from "aurotrone/plugin-sdk/reply-history";
import type { ReplyPayload } from "aurotrone/plugin-sdk/reply-runtime";
import type { RuntimeEnv } from "aurotrone/plugin-sdk/runtime-env";
import type { SignalSender } from "../identity.js";

export type SignalIngressLifecycle = Omit<ChannelIngressMonitorLifecycle, "admission">;

type SignalEnvelope = {
  sourceNumber?: string | null;
  sourceUuid?: string | null;
  sourceName?: string | null;
  timestamp?: number | null;
  dataMessage?: SignalDataMessage | null;
  editMessage?: {
    targetSentTimestamp?: number | null;
    dataMessage?: SignalDataMessage | null;
  } | null;
  syncMessage?: unknown;
  reactionMessage?: SignalReactionMessage | null;
};

export type SignalMention = {
  name?: string | null;
  number?: string | null;
  uuid?: string | null;
  start?: number | null;
  length?: number | null;
};

export type SignalDataMessage = {
  timestamp?: number;
  message?: string | null;
  attachments?: Array<SignalAttachment>;
  viewOnce?: boolean | null;
  expiresInSeconds?: number | null;
  remoteDelete?: (SignalDeleteTarget & { timestamp?: number | null }) | null;
  adminDelete?: SignalDeleteTarget | null;
  mentions?: Array<SignalMention> | null;
  groupInfo?: {
    groupId?: string | null;
    groupName?: string | null;
  } | null;
  quote?: {
    id?: number | null;
    text?: string | null;
    mentions?: Array<SignalMention> | null;
    author?: string | null;
    authorNumber?: string | null;
    authorUuid?: string | null;
  } | null;
  reaction?: SignalReactionMessage | null;
};

export type SignalReactionMessage = {
  emoji?: string | null;
  targetAuthor?: string | null;
  targetAuthorUuid?: string | null;
  targetSentTimestamp?: number | null;
  isRemove?: boolean | null;
  groupInfo?: {
    groupId?: string | null;
    groupName?: string | null;
  } | null;
};

type SignalAttachment = {
  id?: string | null;
  contentType?: string | null;
  filename?: string | null;
  size?: number | null;
};

type SignalDeleteTarget = {
  targetTimestamp?: number | null;
  targetSentTimestamp?: number | null;
};

export type SignalHistoryEntry = HistoryEntry & {
  imageSource?: {
    sender: SignalSender;
    attachments: SignalAttachment[];
  };
};

export type SignalReceivePayload = {
  envelope?: SignalEnvelope | null;
  exception?: { message?: string } | null;
};

export type SignalNativeReplyContext = {
  replyToId?: string;
  author?: string;
  body?: string;
  allowImplicitCurrentMessage?: boolean;
  state?: {
    hasReplied: boolean;
  };
};

export type SignalEventHandlerDeps = {
  runtime: RuntimeEnv;
  channelRuntime?: PluginRuntime["channel"];
  abortSignal?: AbortSignal;
  runTrackedTask?: (task: () => Promise<void>) => void;
  cfg: AurotroneConfig;
  baseUrl: string;
  account?: string;
  accountUuid?: string;
  accountId: string;
  blockStreaming?: boolean;
  historyLimit: number;
  groupHistories: Map<string, SignalHistoryEntry[]>;
  textLimit: number;
  dmPolicy: DmPolicy;
  allowFrom: string[];
  groupAllowFrom: string[];
  groupPolicy: GroupPolicy;
  reactionMode: SignalReactionNotificationMode;
  reactionAllowlist: string[];
  mediaMaxBytes: number;
  ignoreAttachments: boolean;
  sendReadReceipts: boolean;
  readReceiptsViaDaemon: boolean;
  fetchAttachment: (params: {
    baseUrl: string;
    account?: string;
    attachment: SignalAttachment;
    sender?: string;
    groupId?: string;
    maxBytes: number;
  }) => Promise<{ path: string; contentType?: string } | null>;
  deliverReplies: (params: {
    cfg: AurotroneConfig;
    replies: ReplyPayload[];
    target: string;
    baseUrl: string;
    account?: string;
    accountUuid?: string;
    accountId?: string;
    runtime: RuntimeEnv;
    maxBytes: number;
    textLimit: number;
    replyContext?: SignalNativeReplyContext;
    chatType?: "direct" | "group";
  }) => Promise<void>;
};
