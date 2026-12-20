// oxfmt-ignore
import { emptyReply, mock, queueTask, source } from "./aurotrone-state-read-worker.test-harness.js";
import { expect, it } from "vitest";
import { closeAurotroneStateDatabaseByPathAsync } from "./aurotrone-state-db-cache.js";
import { executeExistingAurotroneStateRead } from "./aurotrone-state-db-readonly.js";

it("uses completed admission for later resource closes through the same pool owner", async () => {
  const { pathname, options } = source();
  mock.capabilities.mockReturnValue({
    explicitSqliteCloseReleasesNativeResources: false,
    decided: false,
    reason: "admission pending",
  });
  const early = queueTask();
  early.result.resolve(emptyReply);
  await executeExistingAurotroneStateRead(options, { type: "backup.runs" });
  await closeAurotroneStateDatabaseByPathAsync(pathname);
  expect(mock.rotate).toHaveBeenCalledOnce();
  expect(mock.closeResources).not.toHaveBeenCalled();

  mock.capabilities.mockReturnValue({
    explicitSqliteCloseReleasesNativeResources: true,
    decided: true,
    reason: "native close confirmed",
  });
  const admitted = queueTask();
  admitted.result.resolve(emptyReply);
  await executeExistingAurotroneStateRead(options, { type: "backup.runs" });
  const request = await admitted.captured;
  await closeAurotroneStateDatabaseByPathAsync(pathname);
  expect(mock.closeResources).toHaveBeenCalledExactlyOnceWith(request.expectedIdentity);
  expect(mock.rotate).toHaveBeenCalledOnce();
  expect(mock.create).toHaveBeenCalledOnce();
  expect(mock.closePool).not.toHaveBeenCalled();
});
