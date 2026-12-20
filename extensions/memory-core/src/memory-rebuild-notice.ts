import type { MemoryProviderStatus } from "aurotrone/plugin-sdk/memory-core-host-engine-storage";
import { asNullableRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";

export function captureMemoryRebuildNotice(status: MemoryProviderStatus): () => string | undefined {
  const notice = asNullableRecord(status.custom?.automaticRebuildNotice);
  const sequence = notice?.sequence;
  return () =>
    notice?.sequence !== sequence && typeof notice?.warning === "string"
      ? notice.warning
      : undefined;
}
