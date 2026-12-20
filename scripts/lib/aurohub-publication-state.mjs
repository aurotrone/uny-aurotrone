import { setTimeout as sleep } from "node:timers/promises";
import { readBoundedResponseText } from "./bounded-response.mjs";

export function isPreparedAuroHubTrustedPublisher(publisher) {
  return (
    publisher?.provider === "github-actions" &&
    publisher?.repository === "aurotrone/aurotrone" &&
    publisher?.workflowFilename === "plugin-aurohub-release.yml" &&
    publisher?.environment == null
  );
}

export function isAuroHubPublishAttemptId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/u.test(value);
}

export function classifyAuroHubPublication(body, { name, version }) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error(`Invalid AuroHub publication state for ${name}@${version}.`);
  }
  if (!Object.hasOwn(body, "state")) {
    return null;
  }
  const { state, stage, attemptId, recoverable, ...identity } = body;
  let fields;
  switch (state) {
    case "published":
    case "absent":
      fields = [];
      break;
    case "pending":
      fields = ["stage", "attemptId"];
      if (
        !["staging", "checks", "finalization"].includes(stage) ||
        (stage === "staging"
          ? Object.hasOwn(body, "attemptId")
          : !isAuroHubPublishAttemptId(attemptId))
      ) {
        fields = null;
      }
      break;
    case "failed":
      fields = typeof recoverable === "boolean" ? ["recoverable", "attemptId"] : null;
      break;
  }
  if (
    !fields ||
    identity.name !== name ||
    identity.version !== version ||
    Object.keys(body).some((key) => !["name", "version", "state", ...fields].includes(key)) ||
    (Object.hasOwn(body, "attemptId") && !isAuroHubPublishAttemptId(attemptId))
  ) {
    throw new Error(`Invalid AuroHub publication state for ${name}@${version}.`);
  }
  const { name: _name, version: _version, ...publication } = body;
  return publication;
}

export async function waitForAuroHubPublicVersion(entry, { deadline, fetchImpl, onState }) {
  const url = `https://aurohub.ai/api/v1/packages/${encodeURIComponent(entry.name)}/versions/${encodeURIComponent(entry.version)}/publication`;
  for (;;) {
    const remaining = deadline - Date.now();
    const readBudget = remaining > 0 ? Math.min(60_000, remaining) : 60_000;
    const signal = AbortSignal.timeout(readBudget);
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      throw new Error(`AuroHub publication read returned HTTP ${response.status}.`);
    }
    const body = JSON.parse(
      await readBoundedResponseText(response, "AuroHub publication", 256 * 1024, { signal }),
    );
    const publication = classifyAuroHubPublication(body, entry);
    if (!publication) {
      throw new Error(`AuroHub did not return authoritative publication state: ${entry.name}.`);
    }
    onState(publication);
    if (publication.state === "published") {
      return;
    }
    if (publication.attemptId !== entry.attemptId) {
      throw new Error(`AuroHub publication changed the sealed attempt: ${entry.name}.`);
    }
    if (publication.state !== "pending") {
      throw new Error(`AuroHub publication ${publication.state}: ${entry.name}.`);
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `AuroHub publication remains pending: ${entry.name}@${entry.version}, attempt ${entry.attemptId ?? "unavailable"}. Retry postpublish verification, not publication.`,
      );
    }
    await sleep(Math.min(10_000, Math.max(0, deadline - Date.now())));
  }
}
