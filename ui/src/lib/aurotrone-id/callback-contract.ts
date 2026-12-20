export const AUROTRONE_ID_CALLBACK_KEY_PREFIX = "aurotrone.aurotroneId.callback.";
export const AUROTRONE_ID_CALLBACK_PATH = "/aurotrone-id/callback";

export type AurotroneIdCallbackMessage = {
  state: string | null;
  code: string | null;
  error: string | null;
};
