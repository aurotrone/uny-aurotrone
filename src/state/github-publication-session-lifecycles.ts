import {
  captureGitHubPublicationLifecycle,
  prepareGitHubPublicationMaintenanceRead,
} from "./github-publication-receipts.js";
import { executeExistingAurotroneStateRead } from "./aurotrone-state-db-readonly.js";
import {
  captureAurotroneStateReadContext,
  captureAurotroneStateReadWorkerContext,
} from "./aurotrone-state-worker-context.js";

type PublicationIdentity = Parameters<typeof captureGitHubPublicationLifecycle>[1];

export async function prepareGitHubPublicationSessionLifecycle(input: PublicationIdentity) {
  const authority = captureGitHubPublicationLifecycle(captureAurotroneStateReadContext(), input);
  if (!authority.loaded) {
    authority.observe(await readGitHubPublicationSessionLifecycleInWorker(input));
  }
  return { readCurrent: authority.readCurrent };
}

export async function readGitHubPublicationSessionLifecycleInWorker(input: PublicationIdentity) {
  const { publicationKind, requestId } = input;
  const result = await executeExistingAurotroneStateRead(
    {},
    { type: "githubPublication.lifecycle", publicationKind, requestId },
    { current: true },
  );
  if (!result) {
    throw new Error("GitHub publication requester metadata is unavailable.");
  }
  return result.lifecycle;
}

export async function prepareUnfinishedGitHubPublicationKeys(env?: NodeJS.ProcessEnv) {
  const context = captureAurotroneStateReadWorkerContext({ env });
  return prepareGitHubPublicationMaintenanceRead(context.admission, async () => {
    const result = await executeExistingAurotroneStateRead(
      { env },
      { type: "githubPublications.maintenanceKeys", input: undefined },
      { context, current: true },
    );
    return result?.sessionKeys ?? [];
  });
}
