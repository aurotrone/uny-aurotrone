/** @jsxImportSource @solidjs/web */
import { render } from "@solidjs/web";
import { defineControlUiPlugin, type ControlUiView } from "aurotrone/plugin-sdk/control-ui";
import { createMemo, createSignal, createStore, Errored, For, Loading } from "solid-js";
import type { AuroRouterPool, AuroRouterPoolResult } from "../pool.js";
import "./control-ui.css";
import { createTranslator } from "./i18n/index.ts";

type Grant = AuroRouterPool["grants"][number];
type Traffic = AuroRouterPool["usage"]["lanes"][number];
type TrafficMetric =
  | "requests"
  | "inputTokens"
  | "outputTokens"
  | "cacheReadTokens"
  | "cacheWriteTokens"
  | "costMicros";
type ViewState = {
  result?: AuroRouterPoolResult;
  busy: boolean;
  connected: boolean;
  canRead: boolean;
};

const mountPool: ControlUiView = (container, initialContext) => {
  const host = initialContext.host;
  const t = createTranslator(() => host.locale);
  let context = initialContext;
  let result: AuroRouterPoolResult | undefined;
  let busy = false;
  let generation = 0;
  let available = false;
  let disposed = false;
  const [completion, setCompletion] = createSignal<Promise<void>>();
  const [view, setView] = createStore<ViewState>({
    busy,
    connected: host.connection.connected,
    canRead: host.connection.canRead,
  });
  const number = new Intl.NumberFormat(host.locale, { maximumFractionDigits: 1 });
  const integer = new Intl.NumberFormat(host.locale, { maximumFractionDigits: 0 });
  const usd = new Intl.NumberFormat(host.locale, { style: "currency", currency: "USD" });
  const dateTime = new Intl.DateTimeFormat(host.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const canRead = () => host.connection.connected && host.connection.canRead;
  const isCurrent = (id: number) =>
    !disposed && !context.signal.aborted && context.presented && generation === id && canRead();
  const notReported = () => t("aurorouter.values.notReported");
  const count = (value: number | undefined) =>
    value === undefined ? notReported() : integer.format(value);
  const cost = (value: number | undefined) =>
    value === undefined ? notReported() : usd.format(value / 1_000_000);
  const date = (value: string | undefined) =>
    value ? dateTime.format(new Date(value)) : notReported();
  const enabledState = (value: boolean) =>
    t(value ? "aurorouter.values.enabled" : "aurorouter.values.disabled");

  function sum(rows: readonly Traffic[], field: TrafficMetric): number | undefined {
    if (!rows.length) {
      return undefined;
    }
    let total = 0;
    for (const row of rows) {
      const value = row[field];
      if (value === undefined) {
        return undefined;
      }
      total += value;
    }
    return total;
  }

  function money(value: number | undefined, currency: string | undefined) {
    if (value === undefined) {
      return notReported();
    }
    if (currency) {
      try {
        const format = new Intl.NumberFormat(host.locale, { style: "currency", currency });
        const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
        return format.format(value / 10 ** digits);
      } catch {}
    }
    const amount = integer.format(value);
    return currency
      ? t("aurorouter.values.minorUnitsWithCurrency", { amount, currency })
      : t("aurorouter.values.minorUnits", { amount });
  }

  function windowLabel(window: { window?: string; id?: string; models?: string[] | null }) {
    const value = window.window ?? window.id;
    if (!value) {
      return t("aurorouter.windows.fallback");
    }
    if (value === "5h" || value === "5_hour" || value === "five_hour") {
      return t("aurorouter.windows.fiveHour");
    }
    const families = window.models?.filter(Boolean) ?? [];
    if (families.length) {
      const names = families.map((family) => family.charAt(0).toUpperCase() + family.slice(1));
      return t("aurorouter.windows.modelWeekly", { models: names.join(", ") });
    }
    if (value === "weekly" || value === "7d" || value === "seven_day") {
      return t("aurorouter.windows.weekly");
    }
    return value.replaceAll("_", " ");
  }

  const remaining = (value: number | undefined) =>
    value === undefined
      ? notReported()
      : t("aurorouter.values.percentFree", { value: number.format(value) });

  function refresh() {
    if (busy || !available) {
      return;
    }
    const id = ++generation;
    busy = true;
    publish();
    const pending = readPool(id);
    void setCompletion(pending);
    void pending.catch(() => undefined);
  }

  async function readPool(id: number) {
    try {
      const next = await host.request<AuroRouterPoolResult>("aurorouter.pool.get");
      if (isCurrent(id)) {
        result = next;
      }
    } catch {
      if (isCurrent(id)) {
        throw new Error("AuroRouter pool request failed");
      }
    } finally {
      if (isCurrent(id)) {
        busy = false;
        publish();
      }
    }
  }

  function TrafficStats(props: { rows: readonly Traffic[] }) {
    return (
      <dl class="aurorouter-pool__stats aurorouter-pool__traffic">
        <div>
          <dt>{t("aurorouter.traffic.requests")}</dt>
          <dd>{count(sum(props.rows, "requests"))}</dd>
        </div>
        <div>
          <dt>{t("aurorouter.traffic.inputTokens")}</dt>
          <dd>{count(sum(props.rows, "inputTokens"))}</dd>
        </div>
        <div>
          <dt>{t("aurorouter.traffic.outputTokens")}</dt>
          <dd>{count(sum(props.rows, "outputTokens"))}</dd>
        </div>
        <div>
          <dt>{t("aurorouter.traffic.cacheReadTokens")}</dt>
          <dd>{count(sum(props.rows, "cacheReadTokens"))}</dd>
        </div>
        <div>
          <dt>{t("aurorouter.traffic.cacheWriteTokens")}</dt>
          <dd>{count(sum(props.rows, "cacheWriteTokens"))}</dd>
        </div>
        <div>
          <dt>{t("aurorouter.traffic.apiValue")}</dt>
          <dd>{cost(sum(props.rows, "costMicros"))}</dd>
        </div>
      </dl>
    );
  }

  function GrantCard(props: { grant: Grant; pool: AuroRouterPool; index: number }) {
    const traffic = createMemo(() => {
      const key = props.grant.key;
      const provider = props.grant.provider;
      if (!key || !provider) {
        return [];
      }
      const grantKey = key.split("/").at(-1);
      return props.pool.usage.grants.filter(
        (row) => row.grantKey === grantKey && row.provider === provider,
      );
    });
    return (
      <article class="aurorouter-pool__grant" aria-labelledby={`aurorouter-grant-${props.index}`}>
        <header class="aurorouter-pool__grant-header">
          <div>
            <h3 id={`aurorouter-grant-${props.index}`}>
              {props.grant.label ??
                props.grant.account?.email ??
                props.grant.key ??
                t("aurorouter.grant.subscription")}
            </h3>
            <p class="aurorouter-pool__hint">
              {[props.grant.provider, props.grant.kind].filter(Boolean).join(" · ")}
            </p>
          </div>
          <span class="aurorouter-pool__badge">
            {props.grant.enabled === undefined
              ? t("aurorouter.values.enabledNotReported")
              : enabledState(props.grant.enabled)}
          </span>
        </header>
        <dl class="aurorouter-pool__stats">
          <div>
            <dt>{t("aurorouter.grant.account")}</dt>
            <dd>{props.grant.account?.email ?? notReported()}</dd>
          </div>
          <div>
            <dt>{t("aurorouter.grant.plan")}</dt>
            <dd>{props.grant.plan ?? notReported()}</dd>
          </div>
          <div>
            <dt>{t("aurorouter.grant.credential")}</dt>
            <dd>{props.grant.credentialStatus ?? notReported()}</dd>
          </div>
          <div>
            <dt>{t("aurorouter.grant.subscription")}</dt>
            <dd>{props.grant.account?.subscriptionStatus ?? notReported()}</dd>
          </div>
          <div>
            <dt>{t("aurorouter.grant.rateLimitTier")}</dt>
            <dd>{props.grant.account?.rateLimitTier ?? notReported()}</dd>
          </div>
          <div>
            <dt>{t("aurorouter.grant.lastSelected")}</dt>
            <dd>{date(props.grant.lastSelectedAt)}</dd>
          </div>
        </dl>
        <section class="aurorouter-pool__section" aria-label={t("aurorouter.grant.quotaLabel")}>
          <h4>{t("aurorouter.grant.quotaTitle")}</h4>
          {props.grant.windows.length ? (
            <div class="aurorouter-pool__windows">
              <For each={props.grant.windows}>
                {(window) => (
                  <div class="aurorouter-pool__window">
                    <div class="aurorouter-pool__window-heading">
                      <strong>{windowLabel(window)}</strong>
                      <span>{remaining(window.remainingPercent)}</span>
                    </div>
                    {window.remainingPercent !== undefined ? (
                      <progress
                        max="100"
                        value={window.remainingPercent}
                        aria-label={t("aurorouter.grant.quotaRemaining", {
                          window: windowLabel(window),
                        })}
                      />
                    ) : null}
                    <p class="aurorouter-pool__hint">
                      {window.models === null
                        ? t("aurorouter.grant.allModels")
                        : window.models?.join(", ") || t("aurorouter.grant.modelScopeNotReported")}
                    </p>
                    <p class="aurorouter-pool__hint">
                      {t("aurorouter.grant.resets", { date: date(window.resetAt) })}
                    </p>
                    {window.observedAt ? (
                      <p class="aurorouter-pool__hint">
                        {t("aurorouter.pool.observed", { date: date(window.observedAt) })}
                      </p>
                    ) : null}
                  </div>
                )}
              </For>
            </div>
          ) : (
            <p class="aurorouter-pool__hint">{t("aurorouter.grant.noQuotaWindows")}</p>
          )}
        </section>
        <section class="aurorouter-pool__section" aria-label={t("aurorouter.grant.extraUsage")}>
          <h4>{t("aurorouter.grant.extraUsage")}</h4>
          {props.grant.extraUsage ? (
            <>
              <p>
                {props.grant.extraUsage.enabled === undefined
                  ? t("aurorouter.values.enabledNotReported")
                  : enabledState(props.grant.extraUsage.enabled)}
                {" · "}
                {t("aurorouter.grant.extraUsageSpend", {
                  used: money(props.grant.extraUsage.usedCredits, props.grant.extraUsage.currency),
                  limit: money(
                    props.grant.extraUsage.monthlyLimit,
                    props.grant.extraUsage.currency,
                  ),
                })}
              </p>
              {props.grant.extraUsage.spendLimitReached ? (
                <p class="aurorouter-pool__warning">{t("aurorouter.grant.spendLimitReached")}</p>
              ) : null}
            </>
          ) : (
            <p class="aurorouter-pool__hint">{notReported()}</p>
          )}
        </section>
        <section
          class="aurorouter-pool__section"
          aria-label={t("aurorouter.grant.eligibilityLabel")}
        >
          <h4>{t("aurorouter.grant.eligibilityTitle")}</h4>
          {props.pool.models.length ? (
            <ul class="aurorouter-pool__models">
              <For each={props.pool.models}>
                {(model) => (
                  <li>
                    <span>{model}</span>
                    <span class="aurorouter-pool__badge">
                      {props.grant.eligibility[model]?.replaceAll("_", " ") ?? notReported()}
                    </span>
                  </li>
                )}
              </For>
            </ul>
          ) : (
            <p class="aurorouter-pool__hint">{t("aurorouter.grant.noModels")}</p>
          )}
        </section>
        <section class="aurorouter-pool__section" aria-label={t("aurorouter.grant.trafficLabel")}>
          <h4>{t("aurorouter.grant.trafficTitle")}</h4>
          <TrafficStats rows={traffic()} />
          <p class="aurorouter-pool__hint">
            {t("aurorouter.grant.selections", { count: count(props.grant.selectedCount) })}
          </p>
        </section>
      </article>
    );
  }

  function PoolContent(props: { pool: AuroRouterPool }) {
    const subscriptions = () =>
      props.pool.grants.filter((grant) => grant.kind === "subscription" || grant.kind === "oauth");
    const paidFallback = () =>
      props.pool.usage.lanes.filter(
        (lane) => lane.grantLane === "api_key" || lane.grantLane === "environment",
      );
    const eligible = (model: string) =>
      subscriptions().filter(
        (grant) => grant.enabled !== false && grant.eligibility[model] === "eligible",
      ).length;
    const unknown = (model: string) =>
      subscriptions().filter((grant) => grant.enabled !== false && !grant.eligibility[model])
        .length;
    return (
      <>
        <p class="aurorouter-pool__hint">
          {props.pool.policyId
            ? t("aurorouter.pool.observedWithPolicy", {
                date: date(props.pool.observedAt),
                policy: props.pool.policyId,
              })
            : t("aurorouter.pool.observed", { date: date(props.pool.observedAt) })}
        </p>
        <section class="aurorouter-pool__summary" aria-labelledby="aurorouter-summary-title">
          <h2 id="aurorouter-summary-title">{t("aurorouter.summary.title")}</h2>
          <dl class="aurorouter-pool__stats">
            <div>
              <dt>{t("aurorouter.summary.subscriptions")}</dt>
              <dd>{integer.format(subscriptions().length)}</dd>
            </div>
            <div>
              <dt>{t("aurorouter.summary.routingStrategy")}</dt>
              <dd>{props.pool.routing?.strategy ?? notReported()}</dd>
            </div>
            <div>
              <dt>{t("aurorouter.summary.includedQuotaReserve")}</dt>
              <dd>
                {props.pool.routing?.includedQuotaReservePercent === undefined
                  ? notReported()
                  : t("aurorouter.values.percent", {
                      value: number.format(props.pool.routing.includedQuotaReservePercent),
                    })}
              </dd>
            </div>
            <div>
              <dt>{t("aurorouter.summary.environmentFallback")}</dt>
              <dd>
                {props.pool.routing?.environmentFallback === undefined
                  ? notReported()
                  : enabledState(props.pool.routing.environmentFallback)}
              </dd>
            </div>
            <div>
              <dt>{t("aurorouter.summary.paidFallbackRequests")}</dt>
              <dd>{count(sum(paidFallback(), "requests"))}</dd>
            </div>
            <div>
              <dt>{t("aurorouter.summary.paidFallbackValue")}</dt>
              <dd>{cost(sum(paidFallback(), "costMicros"))}</dd>
            </div>
          </dl>
          <p class="aurorouter-pool__hint">{t("aurorouter.summary.paidFallbackHint")}</p>
          <h3>{t("aurorouter.summary.modelsTitle")}</h3>
          <p class="aurorouter-pool__hint">{t("aurorouter.summary.modelsHint")}</p>
          {props.pool.models.length ? (
            <ul class="aurorouter-pool__models">
              <For each={props.pool.models}>
                {(model) => (
                  <li>
                    <span>{model}</span>
                    <span>
                      {unknown(model)
                        ? t("aurorouter.summary.modelHeadroomWithUnknown", {
                            count: integer.format(eligible(model)),
                            unknown: integer.format(unknown(model)),
                          })
                        : t("aurorouter.summary.modelHeadroom", {
                            count: integer.format(eligible(model)),
                          })}
                    </span>
                  </li>
                )}
              </For>
            </ul>
          ) : (
            <p>{t("aurorouter.summary.noModels")}</p>
          )}
          <h3>
            {props.pool.usage.days === undefined
              ? t("aurorouter.summary.trafficTitle")
              : t("aurorouter.summary.trafficTitleWithDays", {
                  days: number.format(props.pool.usage.days),
                })}
          </h3>
          <p class="aurorouter-pool__hint">{t("aurorouter.summary.trafficHint")}</p>
          {props.pool.usage.lanes.length ? (
            <div class="aurorouter-pool__lanes">
              <For each={props.pool.usage.lanes}>
                {(lane) => (
                  <section class="aurorouter-pool__lane">
                    <h4>
                      {[lane.provider, lane.grantLane].filter(Boolean).join(" · ") ||
                        t("aurorouter.summary.unspecifiedLane")}
                    </h4>
                    <TrafficStats rows={[lane]} />
                  </section>
                )}
              </For>
            </div>
          ) : (
            <p class="aurorouter-pool__hint">{t("aurorouter.summary.noTraffic")}</p>
          )}
        </section>
        <section aria-labelledby="aurorouter-subscriptions-title">
          <h2 id="aurorouter-subscriptions-title">{t("aurorouter.summary.grantsTitle")}</h2>
          {props.pool.grants.length ? (
            <div class="aurorouter-pool__grants">
              <For each={props.pool.grants}>
                {(grant, index) => <GrantCard grant={grant} pool={props.pool} index={index()} />}
              </For>
            </div>
          ) : (
            <p class="aurorouter-pool__empty">{t("aurorouter.summary.noGrants")}</p>
          )}
        </section>
      </>
    );
  }

  function PoolPage() {
    const completed = createMemo(() => completion()?.then(() => null) ?? null);
    return (
      <section
        class="aurorouter-pool"
        aria-labelledby="aurorouter-pool-title"
        aria-busy={view.busy ? "true" : "false"}
      >
        <header class="aurorouter-pool__header">
          <div>
            <h1 id="aurorouter-pool-title" class="plugin-page-title">
              AuroRouter
            </h1>
            <p>{t("aurorouter.pool.subtitle")}</p>
          </div>
          <button
            class="aurorouter-pool__refresh"
            type="button"
            disabled={!view.connected || !view.canRead}
            aria-disabled={view.busy ? "true" : undefined}
            onClick={() => refresh()}
          >
            <span>{t("common.refresh")}</span>
            <span>{t("aurorouter.pool.refreshing")}</span>
          </button>
        </header>
        {!view.connected ? (
          <p class="aurorouter-pool__empty" role="status">
            {t("aurorouter.pool.disconnected")}
          </p>
        ) : !view.canRead ? (
          <p class="aurorouter-pool__empty" role="status">
            {t("aurorouter.pool.readAccessRequired")}
          </p>
        ) : (
          <>
            <Loading on={completion()}>
              <Errored
                fallback={() => (
                  <p class="aurorouter-pool__error" role="alert">
                    {t("aurorouter.pool.loadFailed")}
                  </p>
                )}
              >
                {completed()}
                {!view.result && !view.busy ? (
                  <p class="aurorouter-pool__empty">{t("aurorouter.pool.notLoaded")}</p>
                ) : null}
              </Errored>
            </Loading>
            {view.busy && !view.result ? (
              <p class="aurorouter-pool__hint" role="status">
                {t("aurorouter.pool.loading")}
              </p>
            ) : null}
            {view.result?.status === "ok" ? (
              <PoolContent pool={view.result.pool} />
            ) : view.result ? (
              <p class="aurorouter-pool__empty" role="status">
                {host.redact(view.result.message)}
              </p>
            ) : null}
          </>
        )}
      </section>
    );
  }

  function publish() {
    if (!disposed) {
      setView(() => ({
        result,
        busy,
        connected: host.connection.connected,
        canRead: host.connection.canRead,
      }));
    }
  }

  function sync() {
    const next = canRead() && context.presented && !context.signal.aborted;
    if (next !== available) {
      available = next;
      generation += 1;
      busy = false;
      result = undefined;
      setCompletion(undefined);
      if (next) {
        refresh();
        return;
      }
    }
    publish();
  }
  const disposeRoot = render(() => <PoolPage />, container);
  const unsubscribe = host.subscribe(sync);
  sync();
  return {
    update(next) {
      context = next;
      sync();
    },
    dispose() {
      disposed = true;
      generation += 1;
      unsubscribe();
      disposeRoot();
    },
  };
};

export default defineControlUiPlugin({
  id: "aurorouter",
  activate(host) {
    const disposePage = host.ui.registerPage({ id: "pool", label: "AuroRouter", mount: mountPool });
    const disposeNavigation = host.ui.registerNavigation({
      id: "pool",
      label: "AuroRouter",
      page: { id: "pool" },
      icon: "aurorouter",
      order: 45,
    });
    return () => {
      disposeNavigation();
      disposePage();
    };
  },
});
