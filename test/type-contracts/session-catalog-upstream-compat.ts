import type {
  deleteSessionUpstreamLink,
  deleteSessionUpstreamLinkAsync,
  upsertSessionUpstreamLink,
  upsertSessionUpstreamLinkAsync,
  SessionUpstreamJsonValue,
  SessionUpstreamKind,
} from "aurotrone/plugin-sdk/session-catalog";
import { expectTypeOf } from "vitest";
import type { AurotroneStateDatabaseOptions } from "../../src/state/aurotrone-state-db.js";

type ReleasedInput = {
  sessionKey: string;
  agentId: string;
  catalogId: string;
  hostId: string;
  threadId: string;
  upstreamKind: SessionUpstreamKind;
  upstreamRef: SessionUpstreamJsonValue;
  marker: SessionUpstreamJsonValue | null;
};
type ReleasedLink = ReleasedInput & {
  lastScannedAt?: number;
  createdAt: number;
  updatedAt: number;
};
type ReleasedUpsert = (
  input: ReleasedInput,
  options?: AurotroneStateDatabaseOptions & {
    now?: number;
    ifAbsent?: true;
    assertCommitAllowed?: () => void;
  },
) => boolean;
type ReleasedDelete = (
  sessionKey: string,
  agentId: string,
  options?: AurotroneStateDatabaseOptions & {
    expected?: ReleasedLink;
    assertCommitAllowed?: () => void;
  },
) => "deleted" | "absent" | "changed" | undefined;

expectTypeOf<typeof upsertSessionUpstreamLink>().toExtend<ReleasedUpsert>();
expectTypeOf<typeof deleteSessionUpstreamLink>().toExtend<ReleasedDelete>();
expectTypeOf<ReturnType<typeof upsertSessionUpstreamLink>>().toEqualTypeOf<boolean>();
expectTypeOf<ReturnType<typeof deleteSessionUpstreamLink>>().toEqualTypeOf<
  ReturnType<ReleasedDelete>
>();
expectTypeOf<typeof upsertSessionUpstreamLinkAsync>().toExtend<
  (...args: Parameters<ReleasedUpsert>) => Promise<boolean>
>();
expectTypeOf<typeof deleteSessionUpstreamLinkAsync>().toExtend<
  (...args: Parameters<ReleasedDelete>) => Promise<ReturnType<ReleasedDelete>>
>();
expectTypeOf<ReturnType<typeof upsertSessionUpstreamLinkAsync>>().toEqualTypeOf<Promise<boolean>>();
expectTypeOf<ReturnType<typeof deleteSessionUpstreamLinkAsync>>().toEqualTypeOf<
  Promise<ReturnType<ReleasedDelete>>
>();
