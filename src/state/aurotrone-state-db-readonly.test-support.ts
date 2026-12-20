import {
  createRetainedOperation,
  type RetainedOperation,
} from "@aurotrone/worker-runtime/lifecycle";
import type {
  AurotroneStateReadAuthority,
  AurotroneStateReadLocation,
  AurotroneStateReadOutcome,
} from "./aurotrone-state-read.types.js";

export function observeAsyncFixture<T>(run: () => Promise<T>): RetainedOperation<T> {
  const completion = createRetainedOperation<T>(() => undefined);
  try {
    void run().then(completion.resolve, completion.reject);
  } catch (error) {
    completion.reject(error);
  }
  return completion.operation;
}

export function retainFixturePreparation<T>(preparation: RetainedOperation<T>) {
  const close = createRetainedOperation<void>(() => {
    if (preparation.read().status !== "pending") {
      close.resolve(undefined);
    }
  });
  void preparation.result.then(
    () => close.operation.service(),
    () => close.operation.service(),
  );
  return { ...preparation, startClose: () => close.operation };
}

export function createReadWorkerFixture(
  read: (
    source: AurotroneStateReadLocation,
    authority: AurotroneStateReadAuthority,
  ) => Promise<AurotroneStateReadOutcome>,
  close: () => Promise<void>,
) {
  return {
    captureAurotroneStateReadSource: () => ({
      createTransport: () => ({
        startRead: async (
          source: AurotroneStateReadLocation,
          authority: AurotroneStateReadAuthority,
        ) => {
          authority.assertCurrent();
          return await read(source, authority);
        },
        startValidateFresh: async (
          _context: AurotroneStateReadLocation["context"],
          authority: AurotroneStateReadAuthority,
        ) => authority.assertCurrent(),
        startClose: close,
      }),
      own: () => () => {},
    }),
  };
}
