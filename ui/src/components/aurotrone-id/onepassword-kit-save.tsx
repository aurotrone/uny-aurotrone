import { createSignal, onSettled } from "solid-js";
import type { RecoveryKitDetails } from "../../lib/aurotrone-id/kit-export.ts";
import { mountOnePasswordKit } from "../../lib/aurotrone-id/onepassword-save.ts";
import { t } from "../../lib/reactive/i18n.ts";
import { auroNameFromHostname } from "./auro-name.ts";

export function OnePasswordKitSave(props: {
  details: RecoveryKitDetails;
  accountEmail?: string | null;
}) {
  const [enabled, setEnabled] = createSignal(false);
  let host!: HTMLDivElement;
  onSettled(() => {
    const name = auroNameFromHostname(props.details.hostname);
    const url = `https://${props.details.hostname}`;
    return mountOnePasswordKit(
      host,
      {
        title: t("aurotroneId.kitAccountFallback", { name }),
        username: props.accountEmail || t("aurotroneId.kitAccountFallback", { name }),
        code: props.details.kit.text,
        url,
        notes: t("aurotroneId.kitOnePasswordNotes", {
          url,
          id: props.details.kit.rootFingerprint,
        }),
      },
      setEnabled,
    );
  });
  return (
    <div class="secret-reveal__body" hidden={!enabled()}>
      <div ref={(element) => (host = element)} />
      <p class="secret-reveal__note">{t("aurotroneId.kitOtherPasswordManagers")}</p>
    </div>
  );
}
