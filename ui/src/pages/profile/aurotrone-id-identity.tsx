import { createSignal, For, Match, onSettled, Show, Switch } from "solid-js";
import {
  GatewayRequestError,
  resolveGatewayErrorDetailCode,
} from "../../api/gateway-connect-errors.ts";
import { auroNameFromHostname } from "../../components/aurotrone-id/auro-name.ts";
import { RetryAction, SettingsRow, SettingsStatus } from "../../components/solid/settings-ui.tsx";
import { registerProfileEnglish } from "../../i18n/locales/en-profile.ts";
import { formatUiError } from "../../lib/format-error.ts";
import { openAuroIdFeatureSignal } from "../../lib/aurotrone-id/feature-lifetime.ts";
import { linkAurotroneIdToProfile } from "../../lib/aurotrone-id/link-profile.ts";
import type { AurotroneIdStatusResult } from "../../lib/aurotrone-id/types.ts";
import { useApplication } from "../../lib/reactive/context.ts";
import { registerEnglishCatalog, t } from "../../lib/reactive/i18n.ts";

registerEnglishCatalog(registerProfileEnglish);

type Link = { email: string | null; owner: boolean };
type RowState =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "unavailable" }
  | { kind: "failed" }
  | { kind: "ready"; links: Link[]; auro: string | null; canLink: boolean };

export function AurotroneIdIdentity() {
  const context = useApplication();
  const [state, setState] = createSignal<RowState>(
    openAuroIdFeatureSignal().aborted ? { kind: "off" } : { kind: "loading" },
  );
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const client = () => context.gateway.snapshot.client;
  const load = async () => {
    const current = client();
    if (!current || openAuroIdFeatureSignal().aborted) {
      setState({ kind: "off" });
      return;
    }
    const status = await current.request<AurotroneIdStatusResult>("aurotroneId.status", {});
    if (status.status.state === "off") {
      setState({ kind: "off" });
      return;
    }
    const canLink = status.accountSignIn === "device";
    const { linked } = await current.request<{ linked: Link[] }>("aurotroneId.account", {
      action: "link_status",
    });
    if (!canLink && linked.length === 0) {
      setState({ kind: "unavailable" });
      return;
    }
    setState({
      kind: "ready",
      links: linked,
      canLink,
      auro: status.link.hostname ? auroNameFromHostname(status.link.hostname) : null,
    });
  };
  const reload = () => {
    setState({ kind: "loading" });
    void load().catch((cause: unknown) =>
      setState({
        kind:
          cause instanceof GatewayRequestError &&
          resolveGatewayErrorDetailCode(cause) === "not_personal_connection"
            ? "unavailable"
            : "failed",
      }),
    );
  };
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await operation();
      await load();
    } catch (cause) {
      setError(
        formatUiError(cause instanceof Error ? cause.message : t("profilePage.aurotroneId.failed")),
      );
    } finally {
      setBusy(false);
    }
  };
  const link = () =>
    run(async () => {
      const current = client();
      if (!current) {
        return;
      }
      const outcome = await linkAurotroneIdToProfile(current);
      if (outcome === "linked_elsewhere") {
        setError(t("profilePage.aurotroneId.linkedElsewhere"));
      } else if (outcome === "link_approval_required") {
        setError(t("profilePage.aurotroneId.approvalRequired"));
      } else if (outcome === "profile_linked") {
        setError(t("profilePage.aurotroneId.profileLinked"));
      } else if (outcome === "owner_profile" || outcome === "profile_changed") {
        setError(t("profilePage.aurotroneId.failed"));
      }
    });
  const unlink = () =>
    run(async () => {
      await client()?.request("aurotroneId.account", { action: "unlink" });
    });
  const label = (linked: Link, auro: string | null) => {
    const email = linked.email ?? t("profilePage.aurotroneId.title");
    return linked.owner && auro ? t("profilePage.aurotroneId.ownerOf", { email, auro }) : email;
  };
  const ready = () => {
    const current = state();
    return current.kind === "ready" ? current : undefined;
  };
  onSettled(reload);
  const linkButton = (disabled: boolean) => (
    <button
      class="btn btn--sm"
      disabled={disabled}
      aria-label={t("profilePage.aurotroneId.link")}
      onClick={() => void link()}
    >
      {t("profilePage.aurotroneId.linkShort")}
    </button>
  );
  return (
    <Show when={state().kind !== "off"}>
      <SettingsRow
        setting="profile.aurotroneId"
        title={t("profilePage.aurotroneId.title")}
        description={
          <Switch>
            <Match when={state().kind === "loading"}>
              <SettingsStatus kind="muted" label={t("common.loading")} />
            </Match>
            <Match when={state().kind === "unavailable"}>
              <SettingsStatus kind="muted" label={t("profilePage.aurotroneId.unavailable")} />
            </Match>
            <Match when={state().kind === "failed"}>
              <SettingsStatus kind="danger" label={t("profilePage.aurotroneId.loadFailed")} />
            </Match>
            <Match when={ready()}>
              {(current) => (
                <Show
                  when={current().links.length > 0}
                  fallback={
                    <>
                      <SettingsStatus kind="muted" label={t("profilePage.aurotroneId.notLinked")} />
                      <span> {t("profilePage.aurotroneId.notLinkedHelp")}</span>
                    </>
                  }
                >
                  <span class="identity-emails">
                    <For each={current().links}>
                      {(linked) => (
                        <span class="identity-account">{label(linked, current().auro)}</span>
                      )}
                    </For>
                  </span>
                </Show>
              )}
            </Match>
          </Switch>
        }
        control={
          <Switch fallback={linkButton(true)}>
            <Match when={state().kind === "failed"}>
              <RetryAction onRetry={reload} />
            </Match>
            <Match when={state().kind === "unavailable"}>{null}</Match>
            <Match when={ready()}>
              {(current) => (
                <Show when={current().canLink}>
                  <Show when={current().links.length > 0} fallback={linkButton(busy())}>
                    <button class="btn btn--sm" disabled={busy()} onClick={() => void unlink()}>
                      {t("profilePage.aurotroneId.unlink")}
                    </button>
                  </Show>
                </Show>
              )}
            </Match>
          </Switch>
        }
      />
      <Show when={error()}>
        <div class="settings-row identity-error" role="alert" data-settings-info>
          <span class="settings-row__desc">{error()}</span>
        </div>
      </Show>
    </Show>
  );
}
