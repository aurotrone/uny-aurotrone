type CancelAfterCommit = () => void;
export type AfterCommitEffect = (complete: () => void) => CancelAfterCommit | void;

export interface RenderLifecycle {
  invalidate(): void;
  afterCommit(effect: AfterCommitEffect, onCancel?: () => void): CancelAfterCommit;
}

export function notifyRenderLifecycleForTest(host: object, phase: "invalidate" | "commit"): void {
  // SAFETY: The E2E probe installs this optional property using the shared hook type.
  const scope = globalThis as typeof globalThis & {
    aurotroneRenderLifecycleTestHook?: typeof notifyRenderLifecycleForTest;
  };
  scope.aurotroneRenderLifecycleTestHook?.(host, phase);
}
