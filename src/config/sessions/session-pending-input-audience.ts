import { asOptionalRecord } from "@aurotrone/normalization-core/record-coerce";
import { expressionBuilder } from "kysely";
import { jsonPathValue } from "../../infra/database-engine/json-values.js";
import type { DB } from "../../state/aurotrone-agent-db.generated.js";
import type { AurotroneAgentDatabase } from "../../state/aurotrone-agent-db.js";
import { parseSessionPendingInputMessage } from "./session-pending-input-value.js";
import type { SessionPendingInput } from "./session-pending-input.types.js";

export type PendingInputAudience = { profileId: string; revokedOnly?: true };

export function markParticipationRevokedMessageJson(messageJson: string): string {
  const message = parseSessionPendingInputMessage(messageJson);
  return JSON.stringify({
    ...message,
    __aurotrone: { ...asOptionalRecord(message["__aurotrone"]), participationRevoked: true },
  });
}

export function pendingInputAudienceEligibility(
  database: Pick<AurotroneAgentDatabase, "db">,
  audience: PendingInputAudience,
) {
  const eb = expressionBuilder<Pick<DB, "session_pending_inputs">, "session_pending_inputs">();
  const own = eb(
    jsonPathValue(
      database.db,
      eb.ref("message_json"),
      eb.val("$.__aurotrone.requesterOrigin.operatorProfileId"),
    ),
    "=",
    audience.profileId,
  );
  const shared = eb(
    jsonPathValue(database.db, eb.ref("message_json"), eb.val("$.__aurotrone.participationRevoked")),
    "is",
    null,
  );
  return audience.revokedOnly
    ? eb.and([eb("state", "=", "cancelled"), eb("end_cause", "=", "revoked"), own])
    : eb.or([eb("end_cause", "is", null), eb("end_cause", "!=", "revoked"), shared, own]);
}

export function isPendingInputVisibleToProfile(
  input: Pick<SessionPendingInput, "endCause" | "message">,
  profileId: string | undefined,
) {
  const metadata = asOptionalRecord(input.message["__aurotrone"]);
  return (
    input.endCause !== "revoked" ||
    metadata?.participationRevoked !== true ||
    (Boolean(profileId) &&
      asOptionalRecord(metadata.requesterOrigin)?.operatorProfileId === profileId)
  );
}
