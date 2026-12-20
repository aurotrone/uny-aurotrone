import { registerSecretValueForRedaction } from "../../logging/secret-redaction-registry.js";
import { executeExistingAurotroneStateRead } from "../../state/aurotrone-state-db-readonly.js";
import {
  captureAurotroneStateReadWorkerContext,
  captureAurotroneStateWorkerContext,
} from "../../state/aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "../../state/aurotrone-state-worker-store.js";
import { secretStoreWriteAdmission } from "./secret-store-admission.js";
import type { TemplateAuroHubCredentialTarget } from "./secret-store-aurohub-template.worker.js";

export async function readPersonalTemplateAuroHubToken({
  profileId,
  baseUrl,
}: TemplateAuroHubCredentialTarget): Promise<string | undefined> {
  const context = captureAurotroneStateReadWorkerContext();
  const reply = await executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    { type: "templateAuroHub.read", input: { profileId, baseUrl } },
    { context, current: true },
  );
  if (reply?.value !== undefined) {
    registerSecretValueForRedaction(reply.value);
  }
  context.admission.assertCurrent();
  return reply?.value;
}

export async function savePersonalTemplateAuroHubToken(
  {
    profileId,
    baseUrl,
    assertCurrent,
  }: TemplateAuroHubCredentialTarget & { assertCurrent: () => void },
  value: string,
): Promise<void> {
  registerSecretValueForRedaction(value);
  const context = captureAurotroneStateWorkerContext();
  await runAurotroneStateWorkerOperation(
    context,
    (scope) =>
      scope.execute({ type: "templateAuroHub.write", input: { profileId, baseUrl, value } }),
    secretStoreWriteAdmission(context, assertCurrent),
  );
}
