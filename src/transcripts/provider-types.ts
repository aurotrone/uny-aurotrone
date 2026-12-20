import type { Result } from "@aurotrone/normalization-core/result";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type {
  TranscriptSourceKind,
  TranscriptSourceLocator,
  TranscriptUtterance,
  TranscriptSessionDescriptor,
} from "./types.js";

export type TranscriptStartRequest = {
  cfg?: AurotroneConfig;
  session: TranscriptSessionDescriptor;
  abortSignal?: AbortSignal;
  startupWaitMs?: number;
  onUtterance: (utterance: TranscriptUtterance) => void | Promise<void>;
  onStatus?: (status: TranscriptSourceStatus) => void | Promise<void>;
};

export type TranscriptOccupancyWatchRequest = {
  cfg?: AurotroneConfig;
  source: TranscriptSourceLocator;
  abortSignal?: AbortSignal;
  startupWaitMs?: number;
  onOccupied: () => void;
  onEmpty: () => void;
};

export type TranscriptOccupancyWatchHandle = { stop: () => void | Promise<void> };

export type TranscriptsStartResult =
  | {
      ok: true;
      session: TranscriptSessionDescriptor;
    }
  | {
      ok: false;
      error: string;
    };

export type TranscriptStopRequest = {
  cfg?: AurotroneConfig;
  sessionId: string;
  source: TranscriptSourceLocator;
  reason?: string;
};

export type TranscriptsStopResult =
  | {
      ok: true;
      sessionId: string;
      stoppedAt?: string;
    }
  | {
      ok: false;
      error: string;
    };

export type TranscriptSourceStatus = {
  sessionId?: string;
  active: boolean;
  message?: string;
  source?: TranscriptSourceLocator;
};

export type TranscriptImportRequest = {
  cfg?: AurotroneConfig;
  session: TranscriptSessionDescriptor;
  text: string;
  speakerLabel?: string;
};

export type TranscriptToolCaller =
  | {
      kind: "operator";
      source: "channel-owner" | "local" | "scheduled";
    }
  | {
      kind: "channel";
      channel: string;
      accountId?: string;
      senderId: string;
      groupId?: string;
      groupSpace?: string;
      roleIds: readonly string[];
    };

export type TranscriptToolAction =
  | "import"
  | "start"
  | "status"
  | "stop"
  | "summarize"
  | "list"
  | "show";

export type TranscriptSourceAccessControl = {
  channelId: string;
  resolveAccountId: (params: {
    cfg?: AurotroneConfig;
    source: TranscriptSourceLocator;
  }) => Result<string | undefined, string>;
  authorize: (params: {
    action: TranscriptToolAction;
    caller: TranscriptToolCaller;
    cfg?: AurotroneConfig;
    source: TranscriptSourceLocator;
  }) => Promise<Result<void, string>>;
};

export type TranscriptSourceProvider = {
  id: string;
  aliases?: readonly string[];
  accessControl?: TranscriptSourceAccessControl;
  name: string;
  sourceKinds: readonly TranscriptSourceKind[];
  start?: (request: TranscriptStartRequest) => Promise<TranscriptsStartResult>;
  watchOccupancy?: (
    request: TranscriptOccupancyWatchRequest,
  ) => Promise<Result<TranscriptOccupancyWatchHandle, string>>;
  stop?: (request: TranscriptStopRequest) => Promise<TranscriptsStopResult>;
  status?: (
    source: TranscriptSourceLocator,
    cfg?: AurotroneConfig,
  ) => Promise<TranscriptSourceStatus[]>;
  importTranscript?: (request: TranscriptImportRequest) => Promise<TranscriptUtterance[]>;
};
