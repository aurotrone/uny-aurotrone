/* @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { openAuroIdUiError } from "./ui-error.ts";

function refusal(code: string, message = "internal diagnostic") {
  return Object.assign(new Error(message), { details: { code } });
}

describe("Aurotrone ID display errors", () => {
  it.each([
    ["issuer_invalid", "Aurotrone couldn’t verify the sign-in information from Aurotrone ID."],
    ["target_mismatch", "could not be verified"],
    ["invite_not_pending", "no longer waiting for approval"],
    ["expired", "This access approval expired"],
  ])("maps %s while keeping raw detail separate", (code, expected) => {
    const result = openAuroIdUiError(refusal(code));
    expect(result.message).toContain(expected);
    expect(result.message).not.toContain("internal diagnostic");
    expect(result.detail).toBe("internal diagnostic");
  });

  it.each([
    [
      "not_owner",
      "devices",
      "only an owner device of this auro sees people",
      "Use a browser that’s approved to manage access to this Auro.",
    ],
    [
      "already_linked",
      undefined,
      "internal diagnostic",
      "This Auro is already linked to Aurotrone ID. Close this dialog and check remote access in the account menu.",
    ],
    [
      "not_prepared",
      "setup",
      "prepare the link first",
      "Aurotrone hasn’t prepared this Auro for remote access. Close this dialog and start setup again.",
    ],
    [
      "wrong_domain",
      "setup",
      "Discovery offered auro-fixture.other.example.test",
      "Aurotrone ID returned an address that doesn’t match this Auro’s setup. Ask the person who manages this Auro to check it.",
    ],
    [
      "seq_conflict",
      "remove",
      "the key was listed again after seq 7; sign a new revocation",
      "Access changed before Aurotrone could finish this update. Review the device list before trying again.",
    ],
    [
      "not_yet_valid",
      "setup",
      "certificate: certificate is issued in the future",
      "Aurotrone found a timestamp that appears to be in the future. Check that the date and time are correct before trying again.",
    ],
    [
      "malformed",
      "signIn",
      "redirectUri must be a loopback URL ending with /aurotrone-id/callback",
      "Sign-in can’t finish from this address. Open the Control UI at localhost on the computer running Aurotrone and sign in there.",
    ],
    [
      "device_unsupported",
      "signIn",
      "the Aurotrone ID issuer offers no device sign-in",
      "Aurotrone ID doesn’t offer this kind of sign-in. On the computer running Aurotrone, open the Control UI at its localhost address and sign in there.",
    ],
  ] as const)("explains %s during %s", (code, context, detail, message) => {
    expect(openAuroIdUiError(refusal(code, detail), context)).toEqual({ message, detail });
  });

  it("explains how to sign in again after a refused link code or approval read", () => {
    const message =
      "Aurotrone can’t use your Aurotrone ID sign-in. In the account menu, sign out if that option is available, then sign in again.";
    const linkDiagnostic = "your Aurotrone ID sign-in expired; sign in again";
    const approvalDiagnostic = "Aurotrone ID sign-in expired. Sign in again to continue.";
    const error = refusal("signed_out", linkDiagnostic);
    expect(openAuroIdUiError(error, "linkCode")).toEqual({ message, detail: linkDiagnostic });
    expect(openAuroIdUiError(error, "setup")).toEqual({ message, detail: linkDiagnostic });
    expect(openAuroIdUiError(approvalDiagnostic, "approvalRead")).toEqual({
      message,
      detail: approvalDiagnostic,
    });
  });

  it("reports a missing link without steering the operator to another action", () => {
    const diagnostic = "this auro is not linked";
    const expected = {
      message: "Aurotrone couldn’t find a remote-access link for this Auro.",
      detail: diagnostic,
    };
    expect(openAuroIdUiError(refusal("not_linked", diagnostic), "setup")).toEqual(expected);
    expect(openAuroIdUiError(refusal("not_linked", diagnostic), "remove")).toEqual(expected);
    expect(openAuroIdUiError({ code: "not_linked", message: diagnostic }, "linkCode")).toEqual(
      expected,
    );
  });

  describe("when the local link changes", () => {
    const publication = {
      state: "failed",
      code: "auro_changed",
      message: "this auro was unlinked, so its registration was not sent",
      retryable: false,
    };

    it("keeps stale Unlink recovery tied to the Unlink action", () => {
      const error = refusal("auro_changed", "this auro changed since the warning: check it again");
      expect(openAuroIdUiError(error, "unlink").message).toContain(
        "Select Cancel, then reopen Unlink from Aurotrone ID",
      );
    });

    it.each([
      ["setup publication", publication, "setup"],
      ["manual publication", publication, "linkCode"],
    ] as const)("explains the refusal during %s", (_surface, error, context) => {
      expect(openAuroIdUiError(error, context)).toEqual({
        message: "Aurotrone stopped this action because the Auro’s remote-access link changed.",
        detail: error.message,
      });
    });
  });

  it("distinguishes an unverified account from an unfinished sign-in", () => {
    const diagnostic = "Sign-in did not finish. Try again.";
    expect(openAuroIdUiError(refusal("id_token_invalid", diagnostic), "signIn")).toEqual({
      message: "Aurotrone couldn’t verify your Aurotrone ID account. Start sign-in again.",
      detail: diagnostic,
    });
    expect(openAuroIdUiError(new Error(diagnostic), "signIn").message).toBe(
      "Sign-in with Aurotrone ID didn’t finish. You can start sign-in again.",
    );
  });

  it("keeps local-only instructions specific to sign-in and setup", () => {
    const error = refusal("not_local_operator");
    expect(openAuroIdUiError(error, "signIn").message).toMatch(/^Sign in through Tailscale/);
    expect(openAuroIdUiError(refusal("not_personal_connection"), "signIn").message).toMatch(
      /^Sign in through Tailscale/,
    );
    expect(openAuroIdUiError(refusal("access_denied"), "signIn").message).toBe(
      "Sign-in was cancelled in Aurotrone ID.",
    );
    expect(openAuroIdUiError(error, "setup").message).toMatch(/^To turn on remote access/);
  });

  it("does not infer causes or success from arbitrary prose or shared codes", () => {
    expect(openAuroIdUiError(new Error("issuer_invalid: all fine"), "remove").message).toBe(
      "Aurotrone couldn’t confirm that access was removed. Check whether the device still appears in Signed-in devices before trying again.",
    );
    expect(openAuroIdUiError(refusal("malformed", "certificate expired")).message).toContain(
      "request could not be accepted",
    );
    expect(openAuroIdUiError(refusal("expired")).message).not.toContain("This browser’s");
    expect(openAuroIdUiError(new Error("failed"), "approval").message).toContain(
      "If the new browser has access",
    );
  });

  it("explains how to continue when another tab owns the approval reader", () => {
    const diagnostic =
      "Another tab is listening for owner approval. Use that tab, or close it and Retry here.";
    expect(openAuroIdUiError(diagnostic, "approvalRead")).toEqual({
      message:
        "Another tab is handling access requests. Use that tab, or close it and try again here.",
      detail: diagnostic,
    });
  });

  it("reads publication codes and redacts secrets before bounding diagnostic text", () => {
    const result = openAuroIdUiError({
      code: "registration_mismatch",
      message:
        "token=private-token https://example.test/?code=private-code#private-fragment OCK1" +
        "A".repeat(38) +
        "\n" +
        "x".repeat(3000),
    });
    expect(result.message).toBe(
      "Aurotrone couldn’t match this Auro to its registration in Aurotrone ID. Ask the person who manages this Auro to check its setup.",
    );
    expect(result.detail).not.toMatch(/private-token|private-code|private-fragment|OCK1A/);
    expect(result.detail.length).toBeLessThanOrEqual(2000);
  });
});
