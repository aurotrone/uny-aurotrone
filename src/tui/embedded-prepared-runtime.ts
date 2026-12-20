import { refreshPreparedModelRuntimeSnapshots } from "../agents/prepared-model-runtime.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";

export class EmbeddedPreparedModelRuntimeHost {
  private ready: Promise<void> = Promise.resolve();

  publish(config: AurotroneConfig): void {
    this.ready = refreshPreparedModelRuntimeSnapshots(config);
    void this.ready.catch(() => undefined);
  }

  async waitUntilReady(): Promise<void> {
    for (;;) {
      const ready = this.ready;
      await ready;
      if (ready === this.ready) {
        return;
      }
    }
  }
}
