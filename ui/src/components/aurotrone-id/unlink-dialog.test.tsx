/* @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { startAurotroneIdFeatureLifetime } from "../../lib/aurotrone-id/feature-lifetime.ts";
import * as toast from "../../lib/toast.ts";
import { cleanupSolid } from "../../test-helpers/mount-solid.ts";
import { showUnlinkDialog } from "./unlink-dialog.tsx";

const preview = {
  auro_id: "c".repeat(32),
  hostname: "studio-k7x2q.auros.example.test",
  people: 1,
  devices: 3,
  ownerDevices: 1,
  memberDevices: 2,
  nodes: 0,
};

let endFeature = () => {};
beforeEach(() => {
  endFeature = startAurotroneIdFeatureLifetime();
});
afterEach(() => {
  endFeature();
  cleanupSolid();
  vi.restoreAllMocks();
});

function client(answer: (action: string, auroId: string | undefined) => unknown) {
  const actions: string[] = [];
  const request = vi.fn(async (_method: string, params: { action: string; auroId?: string }) => {
    actions.push(params.auroId ? `${params.action}:${params.auroId}` : params.action);
    return answer(params.action, params.auroId);
  });
  // SAFETY: the dialog only calls request("aurotroneId.authority", ...).
  return { client: { request } as unknown as GatewayBrowserClient, actions };
}

async function click(label: string) {
  await vi.waitFor(() => {
    const button = [...document.querySelectorAll("button")].find(
      (candidate) => candidate.textContent?.trim() === label && !candidate.disabled,
    );
    expect(button).toBeDefined();
    button!.click();
  });
}

it("shows the live counts, the address and the retired name before unlinking", async () => {
  const notice = vi.spyOn(toast, "showToast").mockReturnValue(true);
  const { client: gateway, actions } = client((action) =>
    action === "unlink_preview"
      ? preview
      : { ok: true, unlinked: true, hostname: preview.hostname, discovery: "confirmed" },
  );
  const result = showUnlinkDialog({ client: gateway, hostname: preview.hostname });
  await vi.waitFor(() =>
    expect(document.querySelector("[data-testid=aurotrone-id-unlink-warning]")).not.toBeNull(),
  );
  const items = [...document.querySelectorAll("[data-testid=aurotrone-id-unlink-warning] li")].map(
    (item) => item.textContent,
  );
  expect(items).toEqual([
    "1 person and 3 devices lose access now. Every member is removed; linking again starts with no one.",
    "https://studio-k7x2q.auros.example.test stops working at once.",
    "The name “studio” can never be used again, by any account, including yours.",
    "Conversations and everything else on this computer stay. You can link it again later as a new auro.",
  ]);
  expect(actions).toEqual(["unlink_preview"]);
  await click("Unlink");
  await expect(result).resolves.toBe(true);
  expect(actions).toEqual(["unlink_preview", `unlink:${preview.auro_id}`]);
  expect(notice).toHaveBeenCalledWith({
    severity: "success",
    message: "studio-k7x2q.auros.example.test is unlinked from Aurotrone ID.",
  });
});

it("shows host recovery guidance when the Gateway key cannot sign the unlink", async () => {
  const { client: gateway, actions } = client((action) => {
    if (action === "unlink_preview") {
      return preview;
    }
    throw Object.assign(new Error("Fixture: the Gateway key cannot sign"), {
      details: { code: "keys_refused" },
    });
  });
  const result = showUnlinkDialog({ client: gateway, hostname: preview.hostname });
  await click("Unlink");
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
  const alert = document.querySelector('[role="alert"]');
  expect(alert?.firstElementChild?.textContent).toBe(
    "If you have the original key files, restore them on the computer running Aurotrone and restart the Gateway. Or use your recovery kit to move to new keys on that computer.",
  );
  expect(alert?.querySelector("details")?.open).toBe(false);
  expect(alert?.querySelector("button, a")).toBeNull();
  await click("Cancel");
  await expect(result).resolves.toBe(false);
  expect(actions).toEqual(["unlink_preview", `unlink:${preview.auro_id}`]);
});

it("explains how to get a fresh preview when the link changes before unlinking", async () => {
  let currentPreview = preview;
  const { client: gateway, actions } = client((action, auroId) => {
    if (action === "unlink_preview") {
      return currentPreview;
    }
    if (auroId !== currentPreview.auro_id) {
      throw Object.assign(new Error("Fixture: the preview is stale"), {
        details: { code: "auro_changed" },
      });
    }
    return { ok: true, unlinked: true, hostname: currentPreview.hostname, discovery: "confirmed" };
  });
  const stale = showUnlinkDialog({ client: gateway, hostname: preview.hostname });
  await vi.waitFor(() =>
    expect(document.querySelector("[data-testid=aurotrone-id-unlink-warning]")).not.toBeNull(),
  );
  currentPreview = { ...preview, auro_id: "d".repeat(32) };
  await click("Unlink");
  await vi.waitFor(() =>
    expect(document.querySelector('[role="alert"]')?.firstElementChild?.textContent).toBe(
      "Aurotrone stopped the unlink because the Auro’s remote-access link changed. Select Cancel, then reopen Unlink from Aurotrone ID to review the current link.",
    ),
  );
  await click("Cancel");
  await expect(stale).resolves.toBe(false);

  const fresh = showUnlinkDialog({ client: gateway, hostname: currentPreview.hostname });
  await click("Unlink");
  await expect(fresh).resolves.toBe(true);
  expect(actions).toEqual([
    "unlink_preview",
    `unlink:${preview.auro_id}`,
    "unlink_preview",
    `unlink:${currentPreview.auro_id}`,
  ]);
});

it("unlinks nothing when cancelled, and says when Discovery still needs the unlink", async () => {
  const notice = vi.spyOn(toast, "showToast").mockReturnValue(true);
  const first = client(() => preview);
  const cancelled = showUnlinkDialog({ client: first.client, hostname: preview.hostname });
  await click("Cancel");
  await expect(cancelled).resolves.toBe(false);
  expect(first.actions).toEqual(["unlink_preview"]);
  const second = client((action) =>
    action === "unlink_preview"
      ? preview
      : { ok: true, unlinked: true, hostname: preview.hostname, discovery: "pending" },
  );
  const unlinked = showUnlinkDialog({ client: second.client, hostname: preview.hostname });
  await click("Unlink");
  await expect(unlinked).resolves.toBe(true);
  expect(notice).toHaveBeenCalledWith(
    expect.objectContaining({
      severity: "warning",
      description:
        "Aurotrone ID hasn’t confirmed the unlink. This computer retries automatically while Aurotrone ID is enabled.",
    }),
  );
  const third = client((action) =>
    action === "unlink_preview"
      ? preview
      : { ok: true, unlinked: true, hostname: preview.hostname, discovery: "local_only" },
  );
  const local = showUnlinkDialog({ client: third.client, hostname: preview.hostname });
  await click("Unlink");
  await expect(local).resolves.toBe(true);
  expect(notice).toHaveBeenLastCalledWith({
    severity: "success",
    message: "studio-k7x2q.auros.example.test is unlinked from Aurotrone ID.",
    description: "Aurotrone ID never registered this auro, so it had no address to retire.",
  });
  const fourth = client((action) =>
    action === "unlink_preview"
      ? preview
      : { ok: true, unlinked: true, hostname: preview.hostname, discovery: "refused" },
  );
  const refused = showUnlinkDialog({ client: fourth.client, hostname: preview.hostname });
  await click("Unlink");
  await expect(refused).resolves.toBe(true);
  expect(notice).toHaveBeenLastCalledWith({
    severity: "warning",
    message: "studio-k7x2q.auros.example.test is unlinked from Aurotrone ID.",
    description:
      "Aurotrone ID refused to retire the address. It may still be listed, but this computer no longer accepts connections through it.",
  });
});
