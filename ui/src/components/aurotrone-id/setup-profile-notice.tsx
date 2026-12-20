import { createSignal } from "solid-js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { resolveControlUiPaths } from "../../app/browser.ts";
import { retryControlUiImport } from "../../app/stale-chunk-reload.ts";
import { registerAurotroneIdDialogsEnglish } from "../../i18n/locales/en-aurotrone-id-dialogs.ts";
import { registerProfileEnglish } from "../../i18n/locales/en-profile.ts";
import { openAuroIdUiError } from "../../lib/aurotrone-id/ui-error.ts";
import { registerEnglishCatalog, t } from "../../lib/reactive/i18n.ts";
import { InlineAlert } from "../solid/inline-alert.tsx";

registerEnglishCatalog(registerAurotroneIdDialogsEnglish);
registerEnglishCatalog(registerProfileEnglish);

const loadDeviceSignIn = () => retryControlUiImport(() => import("./device-sign-in-dialog.tsx"));

export type ProfileNotice = { message: string; canLink: boolean };

export function profileNotice(outcome: string | null): ProfileNotice | null {
  switch (outcome) {
    case "linked":
      return null;
    case "sign_in_not_held":
      return { message: t("aurotroneId.profileLinkSignIn"), canLink: true };
    case "linked_elsewhere":
      return { message: t("profilePage.aurotroneId.linkedElsewhere"), canLink: false };
    case "link_approval_required":
      return { message: t("aurotroneId.stepProfileLinkSteps"), canLink: false };
    case "profile_linked":
      return { message: t("profilePage.aurotroneId.profileLinked"), canLink: false };
    default:
      return { message: t("aurotroneId.stepProfileNotLinked"), canLink: false };
  }
}

export function SetupProfileNotice(props: {
  notice: ProfileNotice;
  client: GatewayBrowserClient;
  active: () => boolean;
  onChange: (notice: ProfileNotice | null) => void;
}) {
  const [linking, setLinking] = createSignal(false);
  const link = async () => {
    if (linking() || !props.active()) {
      return;
    }
    setLinking(true);
    try {
      const { showDeviceSignInDialog } = await loadDeviceSignIn();
      if (!props.active()) {
        return;
      }
      const done = await showDeviceSignInDialog({
        client: props.client,
        basePath: resolveControlUiPaths(window.location.pathname)[0],
        link: true,
      });
      if (done && props.active()) {
        props.onChange(profileNotice(done.link ?? null));
      }
    } catch (error) {
      if (props.active()) {
        props.onChange({ message: openAuroIdUiError(error, "signIn").message, canLink: true });
      }
    } finally {
      setLinking(false);
    }
  };
  return (
    <InlineAlert
      tone="warning"
      class="aurotrone-id-setup__profile"
      action={
        props.notice.canLink ? (
          <button
            type="button"
            class="btn btn--sm"
            disabled={linking()}
            onClick={() => void link()}
          >
            {t("aurotroneId.linkProfile")}
          </button>
        ) : undefined
      }
    >
      {props.notice.message}
    </InlineAlert>
  );
}
