import type { LogRecord } from "@opentelemetry/api-logs";
import { normalizeDiagnosticValue } from "aurotrone/plugin-sdk/diagnostic-runtime";
import type {
  DiagnosticEventPayload,
  DiagnosticTraceContext,
} from "aurotrone/plugin-sdk/diagnostic-runtime";
import { redactSensitiveText } from "aurotrone/plugin-sdk/security-runtime";
import { SECURITY_TARGET_NAME_VALUE_RE } from "./service-constants.js";
import { normalizeOtelLogString } from "./service-content-normalization.js";
import type { SecuritySeverityText } from "./service-types.js";

const DROPPED_OTEL_ATTRIBUTE_KEYS = new Set([
  "aurotrone.callId",
  "aurotrone.call_id",
  "aurotrone.chatId",
  "aurotrone.chat_id",
  "aurotrone.messageId",
  "aurotrone.message_id",
  "aurotrone.parentSpanId",
  "aurotrone.parent_span_id",
  "aurotrone.runId",
  "aurotrone.run_id",
  "aurotrone.sessionId",
  "aurotrone.session_id",
  "aurotrone.sessionKey",
  "aurotrone.session_key",
  "aurotrone.spanId",
  "aurotrone.span_id",
  "aurotrone.toolCallId",
  "aurotrone.tool_call_id",
  "aurotrone.traceId",
  "aurotrone.trace_id",
]);
const IDENTITY_DETAIL_KEYS = new Set(
  [...DROPPED_OTEL_ATTRIBUTE_KEYS].map((key) => key.slice("aurotrone.".length)),
);
const MAX_OTEL_LOG_ATTRIBUTE_COUNT = 64;
const MAX_OTEL_LOG_ATTRIBUTE_VALUE_CHARS = 4 * 1024;
const OTEL_LOG_RAW_ATTRIBUTE_KEY_RE = /^[A-Za-z0-9_.:-]{1,64}$/u;
const OTEL_LOG_ATTRIBUTE_KEY_RE = /^[A-Za-z0-9_.:-]{1,96}$/u;
const BLOCKED_OTEL_LOG_ATTRIBUTE_KEYS = new Set(["__proto__", "prototype", "constructor"]);

export function assignOptionalNumberAttrs(
  attributes: Record<string, string | number | boolean>,
  prefix: string,
  values: Record<string, number | undefined>,
): void {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      attributes[`${prefix}${key}`] = value;
    }
  }
}

export function isOtelIdentityDetailKey(key: string): boolean {
  return IDENTITY_DETAIL_KEYS.has(key);
}

export function redactOtelAttributes(attributes: Record<string, string | number | boolean>) {
  const redactedAttributes: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (DROPPED_OTEL_ATTRIBUTE_KEYS.has(key)) {
      continue;
    }
    redactedAttributes[key] = typeof value === "string" ? redactSensitiveText(value) : value;
  }
  return redactedAttributes;
}

function securityTargetNameAttr(value: string): string {
  const redacted = redactSensitiveText(value.trim());
  const redactedLower = redacted.toLowerCase();
  if (redactedLower.startsWith("agent:") || redactedLower.includes(":agent:")) {
    return "unknown";
  }
  return SECURITY_TARGET_NAME_VALUE_RE.test(redacted) ? redacted : "unknown";
}

function otelLogTimestampIso(timestamp: LogRecord["timestamp"]): string {
  if (timestamp instanceof Date) {
    return timestamp.toISOString();
  }
  if (typeof timestamp === "number" && Number.isFinite(timestamp)) {
    return new Date(timestamp).toISOString();
  }
  if (Array.isArray(timestamp)) {
    const [seconds, nanoseconds] = timestamp;
    if (Number.isFinite(seconds) && Number.isFinite(nanoseconds)) {
      return new Date(seconds * 1000 + Math.trunc(nanoseconds / 1_000_000)).toISOString();
    }
  }
  return new Date().toISOString();
}

export function writeStdoutDiagnosticLogRecord(params: {
  logRecord: LogRecord;
  serviceName: string;
  traceContext?: DiagnosticTraceContext;
}): void {
  const { logRecord, serviceName, traceContext } = params;
  const line = {
    ts: otelLogTimestampIso(logRecord.timestamp),
    signal: "aurotrone.diagnostic.log",
    "service.name": serviceName,
    severityText: logRecord.severityText,
    severityNumber: logRecord.severityNumber,
    body: logRecord.body,
    attributes: logRecord.attributes ?? {},
    ...(traceContext?.traceId ? { trace_id: traceContext.traceId } : {}),
    ...(traceContext?.spanId ? { span_id: traceContext.spanId } : {}),
    ...(traceContext?.traceFlags ? { trace_flags: traceContext.traceFlags } : {}),
  };
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

export function assignOtelLogAttribute(
  attributes: Record<string, string | number | boolean>,
  key: string,
  value: string | number | boolean,
): void {
  if (Object.keys(attributes).length >= MAX_OTEL_LOG_ATTRIBUTE_COUNT) {
    return;
  }
  if (BLOCKED_OTEL_LOG_ATTRIBUTE_KEYS.has(key)) {
    return;
  }
  if (redactSensitiveText(key) !== key) {
    return;
  }
  if (!OTEL_LOG_ATTRIBUTE_KEY_RE.test(key)) {
    return;
  }
  if (typeof value === "string") {
    attributes[key] = normalizeOtelLogString(value, MAX_OTEL_LOG_ATTRIBUTE_VALUE_CHARS);
    return;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    attributes[key] = value;
    return;
  }
  if (typeof value === "boolean") {
    attributes[key] = value;
  }
}

function assignOtelEventAttributes(
  attributes: Record<string, string | number | boolean>,
  eventAttributes: Record<string, string | number | boolean> | undefined,
  keyPrefix: string,
  normalizeString?: (value: string) => string,
): void {
  if (!eventAttributes) {
    return;
  }
  for (const [rawKey, value] of Object.entries(eventAttributes)) {
    if (Object.keys(attributes).length >= MAX_OTEL_LOG_ATTRIBUTE_COUNT) {
      break;
    }
    const key = rawKey.trim();
    if (
      BLOCKED_OTEL_LOG_ATTRIBUTE_KEYS.has(key) ||
      redactSensitiveText(key) !== key ||
      !OTEL_LOG_RAW_ATTRIBUTE_KEY_RE.test(key)
    ) {
      continue;
    }
    const normalized =
      typeof value === "string" && normalizeString ? normalizeString(value) : value;
    assignOtelLogAttribute(attributes, `${keyPrefix}${key}`, normalized);
  }
}

export function assignOtelLogEventAttributes(
  attributes: Record<string, string | number | boolean>,
  eventAttributes: Record<string, string | number | boolean> | undefined,
): void {
  assignOtelEventAttributes(attributes, eventAttributes, "aurotrone.");
}

export function securitySeverityText(
  severity: Extract<DiagnosticEventPayload, { type: "security.event" }>["severity"],
): SecuritySeverityText {
  switch (severity) {
    case "critical":
      return "FATAL";
    case "high":
      return "ERROR";
    case "medium":
      return "WARN";
    case "info":
    case "low":
      return "INFO";
  }
  const unreachable: never = severity;
  return unreachable;
}

export function assignOtelSecurityAttributes(
  attributes: Record<string, string | number | boolean>,
  evt: Extract<DiagnosticEventPayload, { type: "security.event" }>,
): void {
  const assignOptionalNormalized = (key: string, value: string | undefined) => {
    if (value) {
      assignOtelLogAttribute(attributes, key, normalizeDiagnosticValue(value));
    }
  };
  assignOtelLogAttribute(attributes, "aurotrone.security.event_id", evt.eventId);
  assignOtelLogAttribute(attributes, "aurotrone.security.category", evt.category);
  assignOtelLogAttribute(
    attributes,
    "aurotrone.security.action",
    normalizeDiagnosticValue(evt.action),
  );
  assignOtelLogAttribute(attributes, "aurotrone.security.outcome", evt.outcome);
  assignOtelLogAttribute(attributes, "aurotrone.security.severity", evt.severity);
  assignOptionalNormalized("aurotrone.security.reason", evt.reason);
  if (evt.actor) {
    assignOtelLogAttribute(attributes, "aurotrone.security.actor.kind", evt.actor.kind);
    assignOptionalNormalized("aurotrone.security.actor.id_hash", evt.actor.idHash);
    assignOptionalNormalized("aurotrone.security.actor.device_id_hash", evt.actor.deviceIdHash);
    assignOptionalNormalized("aurotrone.security.actor.channel", evt.actor.channel);
    assignOptionalNormalized("aurotrone.security.actor.role", evt.actor.role);
    if (evt.actor.scopes?.length) {
      assignOtelLogAttribute(
        attributes,
        "aurotrone.security.actor.scopes",
        evt.actor.scopes.map((scope) => normalizeDiagnosticValue(scope)).join(","),
      );
    }
  }
  if (evt.target) {
    assignOtelLogAttribute(attributes, "aurotrone.security.target.kind", evt.target.kind);
    assignOptionalNormalized("aurotrone.security.target.id_hash", evt.target.idHash);
    if (evt.target.name) {
      assignOtelLogAttribute(
        attributes,
        "aurotrone.security.target.name",
        securityTargetNameAttr(evt.target.name),
      );
    }
    assignOptionalNormalized("aurotrone.security.target.owner", evt.target.owner);
  }
  if (evt.policy) {
    assignOptionalNormalized("aurotrone.security.policy.id", evt.policy.id);
    if (evt.policy.decision) {
      assignOtelLogAttribute(attributes, "aurotrone.security.policy.decision", evt.policy.decision);
    }
    assignOptionalNormalized("aurotrone.security.policy.reason", evt.policy.reason);
  }
  if (evt.control) {
    assignOptionalNormalized("aurotrone.security.control.id", evt.control.id);
    if (evt.control.family) {
      assignOtelLogAttribute(attributes, "aurotrone.security.control.family", evt.control.family);
    }
  }
  assignOtelEventAttributes(
    attributes,
    evt.attributes,
    "aurotrone.security.attribute.",
    normalizeDiagnosticValue,
  );
}
