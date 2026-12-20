import {
  isKeyFingerprint,
  type MailboxMessage,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import type { AuthorityRefusal } from "./authority-result.js";
import type { DiscoveryClient } from "./discovery-client.js";

type StaleSeqLogger = { info: (message: string) => void; warn: (message: string) => void };

export function isStaleSeqRefusal(message: MailboxMessage, refusal: AuthorityRefusal): boolean {
  return message.payload.kind === "root_statement" && refusal.code === "seq_conflict";
}

export async function handleStaleSeqRefusal(params: {
  message: MailboxMessage;
  currentSeq: number;
  republish: () => Promise<void>;
  target: () => Promise<
    { auroId: string; client: Pick<DiscoveryClient, "sendDeviceNotice"> } | undefined
  >;
  log: StaleSeqLogger;
}): Promise<void> {
  params.log.info(
    `aurotrone-id: root statement refused for a stale seq (current ${params.currentSeq}); republishing`,
  );
  await params.republish();
  const deviceFp = params.message.from.device_fp;
  if (!isKeyFingerprint(deviceFp)) {
    return;
  }
  const target = await params.target();
  if (!target) {
    return;
  }
  try {
    await target.client.sendDeviceNotice(target.auroId, deviceFp, {
      kind: "notice",
      event: "seq_conflict",
      ref: String(params.currentSeq),
    });
    params.log.info(`aurotrone-id: told ${deviceFp} its statement used a stale seq`);
  } catch (error) {
    params.log.warn(
      `aurotrone-id: could not mail the seq_conflict notice: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
