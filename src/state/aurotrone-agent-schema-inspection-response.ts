import { toStringifiedError } from "@aurotrone/normalization-core/error-coercion";
import type { NativeErrorResponse } from "../infra/native-error-response-schema.js";
import {
  restoreNativeErrorResponse,
  serializeNativeErrorResponse,
} from "../infra/native-error-response.js";
import { formatSqliteReadOnlyInspectionFailure } from "../infra/sqlite-error-diagnostics.js";
import type { AgentSchemaInspection } from "./aurotrone-agent-schema-inspection.js";
import type { StateSchemaInspection } from "./aurotrone-state-schema-preflight.js";
import {
  encodeAurotroneStateWorkerError,
  hydrateAurotroneStateWorkerError,
  retainAurotroneStateWorkerErrorPayload,
  type AurotroneStateWorkerErrorPayload,
} from "./aurotrone-state-worker-error.js";

type InspectionError = NativeErrorResponse & { stateError?: AurotroneStateWorkerErrorPayload };

export type AgentSchemaInspectionResponse =
  | { requestId: number; ok: false; error: InspectionError }
  | {
      requestId: number;
      ok: true;
      inspection: (Omit<AgentSchemaInspection, "failure"> & { failure?: InspectionError }) | null;
      stateInspection?:
        | (Omit<StateSchemaInspection, "inspectionErrors"> & {
            inspectionErrors: InspectionError[];
          })
        | null;
    };

export function serializeAgentSchemaInspectionError(value: unknown): InspectionError {
  const error = toStringifiedError(value);
  return {
    ...serializeNativeErrorResponse(error),
    message: formatSqliteReadOnlyInspectionFailure(error),
    stateError: encodeAurotroneStateWorkerError(error),
  };
}

export function restoreAgentSchemaInspectionError(value: InspectionError): Error {
  const error = restoreNativeErrorResponse(value);
  if (value.stateError) {
    retainAurotroneStateWorkerErrorPayload(error, value.stateError);
  }
  const restored = hydrateAurotroneStateWorkerError(error);
  restored.message = value.message;
  return restored;
}
