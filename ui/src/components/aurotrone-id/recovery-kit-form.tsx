import type { JSX } from "@solidjs/web";
import { createSignal, onSettled } from "solid-js";
import { registerAurotroneIdDialogsEnglish } from "../../i18n/locales/en-aurotrone-id-dialogs.ts";
import type { RecoveryKitDetails } from "../../lib/aurotrone-id/kit-export.ts";
import { registerEnglishCatalog, t } from "../../lib/reactive/i18n.ts";
import { listen } from "../../lib/reactive/listener.ts";
import { auroNameFromHostname } from "./auro-name.ts";
import { OnePasswordKitSave } from "./onepassword-kit-save.tsx";

registerEnglishCatalog(registerAurotroneIdDialogsEnglish);

export function RecoveryKitForm(props: {
  details: RecoveryKitDetails;
  accountEmail?: string | null;
  saved: boolean;
  onContinue: () => void;
  children: JSX.Element;
}) {
  let retired = false;
  const submitTask = new MessageChannel();
  onSettled(() => {
    const stop = listen(submitTask.port1, "message", () => props.onContinue(), { once: true });
    submitTask.port1.start();
    return () => {
      retired = true;
      stop();
      submitTask.port1.close();
      submitTask.port2.close();
    };
  });
  return (
    <>
      <OnePasswordKitSave details={props.details} accountEmail={props.accountEmail} />
      <form
        id="aurotrone-recovery-kit"
        name="aurotrone-recovery-kit"
        aria-label={t("aurotroneId.kitTitle")}
        onSubmit={(event) => {
          event.preventDefault();
          if (retired || !props.saved) {
            return;
          }
          retired = true;
          submitTask.port2.postMessage(null);
        }}
      >
        {props.children}
      </form>
    </>
  );
}

export function RecoveryAccountField(props: { accountEmail?: string | null; hostname: string }) {
  let input!: HTMLInputElement;
  onSettled(() => () => {
    input.value = "";
    input.defaultValue = "";
  });
  return (
    <label class="oc-dialog__row">
      <span class="oc-dialog__row-label">{t("aurotroneId.kitAccount")}</span>
      <input
        ref={(element) => (input = element)}
        id="aurotrone-recovery-kit-username"
        class="aurotrone-id-kit__account"
        name="username"
        type="text"
        autocomplete="username"
        readonly
        value={
          props.accountEmail ||
          t("aurotroneId.kitAccountFallback", { name: auroNameFromHostname(props.hostname) })
        }
      />
    </label>
  );
}

export function RecoveryCodeField(props: { code: string }) {
  const [shown, setShown] = createSignal(false);
  let input!: HTMLInputElement;
  onSettled(() => () => {
    input.value = "";
    input.defaultValue = "";
    input.type = "password";
  });
  return (
    <div class="field">
      <label for="aurotrone-recovery-kit-password">{t("aurotroneId.kitRecoveryCode")}</label>
      <div class="row">
        <input
          ref={(element) => (input = element)}
          id="aurotrone-recovery-kit-password"
          name="password"
          class="settings-input secret-reveal__code aurotrone-id-kit__secret"
          type={shown() ? "text" : "password"}
          autocomplete="new-password"
          readonly
          spellcheck="false"
          value={props.code}
        />
        <button
          type="button"
          class="btn btn--sm"
          aria-controls="aurotrone-recovery-kit-password"
          onClick={() => setShown((value) => !value)}
        >
          {t(shown() ? "aurotroneId.kitHideCode" : "aurotroneId.kitShowCode")}
        </button>
      </div>
      <p class="muted">{t("aurotroneId.kitPasswordManagerHint")}</p>
    </div>
  );
}
