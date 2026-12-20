import { createSignal, Show } from "solid-js";
import {
  downloadRecoveryKit,
  printRecoveryKit,
  type RecoveryKitDetails,
} from "../../lib/aurotrone-id/kit-export.ts";
import { openAuroIdUiError } from "../../lib/aurotrone-id/ui-error.ts";
import { t } from "../../lib/reactive/i18n.ts";
import { showToast } from "../../lib/toast.ts";
import { handleCopyButton } from "../copy-button-state.ts";
import { Checkbox } from "../solid/checkbox.tsx";
import { Icon } from "../solid/icon.tsx";
import { RecoveryAccountField, RecoveryCodeField } from "./recovery-kit-form.tsx";

export function RecoveryKitPanel(props: {
  details: RecoveryKitDetails;
  accountEmail?: string | null;
  saved: boolean;
  onSaved: (saved: boolean) => void;
}) {
  let copyLabel!: HTMLSpanElement;
  const [downloaded, setDownloaded] = createSignal(false);
  const [printed, setPrinted] = createSignal(false);
  const save = async (action: () => boolean | Promise<boolean>, onSuccess?: () => void) => {
    try {
      if (await action()) {
        onSuccess?.();
        props.onSaved(true);
      } else {
        showToast({ severity: "error", message: t("aurotroneId.kitActionUnavailable") });
      }
    } catch (error) {
      showToast({ severity: "error", message: openAuroIdUiError(error, "saveKit").message });
    }
  };
  return (
    <>
      <div class="aurotrone-id-kit">
        <RecoveryCodeField code={props.details.kit.text} />
        <div class="oc-dialog__rows">
          <RecoveryAccountField
            accountEmail={props.accountEmail}
            hostname={props.details.hostname}
          />
          <div class="oc-dialog__row">
            <span class="oc-dialog__row-label">{t("aurotroneId.kitOwnerFingerprint")}</span>
            <span>{props.details.kit.rootFingerprint}</span>
          </div>
          <div class="oc-dialog__row">
            <span class="oc-dialog__row-label">{t("aurotroneId.kitAuro")}</span>
            <span>https://{props.details.hostname}</span>
          </div>
          <div class="oc-dialog__row">
            <span class="oc-dialog__row-label">{t("aurotroneId.kitCreated")}</span>
            <span>{props.details.createdAt.toLocaleDateString()}</span>
          </div>
        </div>
      </div>
      <p class="aurotrone-id-kit__warning">{t("aurotroneId.kitWarning")}</p>
      <div class="aurotrone-id-kit__actions">
        <button
          type="button"
          class="btn btn--sm"
          onClick={() =>
            void save(
              () => {
                downloadRecoveryKit(props.details);
                return true;
              },
              () => setDownloaded(true),
            )
          }
        >
          <Show when={downloaded()}>
            <span class="aurotrone-id-kit__exported">
              <Icon name="check" />
            </span>
          </Show>
          {t("aurotroneId.downloadKit")}
        </button>
        <button
          type="button"
          class="btn btn--sm"
          onClick={() =>
            void save(
              () => printRecoveryKit(props.details),
              () => setPrinted(true),
            )
          }
        >
          <Show when={printed()}>
            <span class="aurotrone-id-kit__exported">
              <Icon name="check" />
            </span>
          </Show>
          {t("aurotroneId.printKit")}
        </button>
        <button
          type="button"
          class="btn btn--sm"
          onClick={(event) =>
            void save(() =>
              handleCopyButton(event, props.details.kit.text, t("common.copy"), {
                label: copyLabel,
              }),
            )
          }
        >
          <span ref={(element) => (copyLabel = element)}>{t("common.copy")}</span>
        </button>
      </div>
      <label class="field checkbox aurotrone-id-kit__saved">
        <Checkbox
          checked={props.saved}
          onChange={(event) => props.onSaved(event.currentTarget.checked)}
        />
        <span>{t("aurotroneId.kitSaved")}</span>
      </label>
    </>
  );
}
