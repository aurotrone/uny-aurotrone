type PreparedModelRuntimeTestApi = {
  resetPreparedModelRuntimeSnapshotsForTest(): Promise<void>;
};

type ModelCatalogTestApi = {
  resetModelCatalogBuilderCacheForTest(): void;
};

export async function resetPreparedModelRuntimeSnapshotsForTest(): Promise<void> {
  const api = (globalThis as Record<PropertyKey, unknown>)[
    Symbol.for("aurotrone.preparedModelRuntimeTestApi")
  ] as PreparedModelRuntimeTestApi | undefined;
  await api?.resetPreparedModelRuntimeSnapshotsForTest();
}

export async function resetPreparedModelCatalogStateForTest(): Promise<void> {
  await resetPreparedModelRuntimeSnapshotsForTest();
  const api = (globalThis as Record<PropertyKey, unknown>)[
    Symbol.for("aurotrone.modelCatalogTestApi")
  ] as ModelCatalogTestApi | undefined;
  api?.resetModelCatalogBuilderCacheForTest();
}
