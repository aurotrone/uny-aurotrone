import { reserveExternalWindowForDeferredNavigation } from "../open-external-url.ts";
import type { AurotroneIdKit } from "./link.ts";

export type RecoveryKitDetails = {
  kit: AurotroneIdKit;
  hostname: string;
  owner: string | null;
  createdAt: Date;
};

function recoveryKitLines(details: RecoveryKitDetails): string[] {
  return [
    "Aurotrone Recovery Kit",
    "",
    `Recovery code: ${details.kit.text}`,
    `Recovery kit ID: ${details.kit.rootFingerprint}`,
    ...(details.owner ? [`Owner: ${details.owner}`] : []),
    `Created: ${details.createdAt.toISOString().slice(0, 10)}`,
    `First auro: https://${details.hostname}`,
    "",
    "Anyone with this kit can control the auros it protects. Never share it or read it to anyone.",
  ];
}

export function downloadRecoveryKit(details: RecoveryKitDetails): void {
  const blob = new Blob([`${recoveryKitLines(details).join("\n")}\n`], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "aurotrone-recovery-kit.txt";
  link.click();
  URL.revokeObjectURL(url);
}

export function printRecoveryKit(details: RecoveryKitDetails): boolean {
  const view = reserveExternalWindowForDeferredNavigation({ popup: true });
  if (!view) {
    return false;
  }
  const doc = view.document;
  doc.title = "Aurotrone Recovery Kit";
  const main = doc.createElement("main");
  main.style.cssText = "font: 14px/1.6 system-ui, sans-serif; padding: 32px; max-width: 560px";
  for (const line of recoveryKitLines(details)) {
    const paragraph = doc.createElement("p");
    paragraph.style.margin = "0 0 6px";
    paragraph.textContent = line || "\u00a0";
    main.append(paragraph);
  }
  doc.body.replaceChildren(main);
  view.focus();
  view.print();
  return true;
}
