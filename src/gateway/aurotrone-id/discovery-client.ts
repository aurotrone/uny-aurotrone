import {
  DISCOVERY_ENDPOINTS,
  DISCOVERY_SIGNATURE_HEADER,
  signDiscoveryRequest,
  type CheckAuroNameResponse,
  type AuroDescriptor,
  type DiscoveryEndpoint,
  type KeyFingerprint,
  type MailboxPayload,
  type ReceiveMailResponse,
  type RegisterAuroResponse,
  type GetRegistrationResponse,
  type SendMailResponse,
  type SignedStatement,
  type StatementSigner,
  type UnlinkAuroResponse,
} from "../../../packages/aurotrone-id-protocol/src/index.js";

export class DiscoveryRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly binding?: unknown,
  ) {
    super(message);
  }
}

const REQUEST_DEADLINE_MS = 30_000;

export function createDiscoveryClient(params: {
  baseUrl: string;
  signer: StatementSigner;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}) {
  const fetchImpl = params.fetchImpl ?? fetch;

  const call = async <T>(
    endpoint: DiscoveryEndpoint,
    vars: Record<string, string>,
    body?: unknown,
    query = "",
    signal?: AbortSignal,
    deadlineMs = REQUEST_DEADLINE_MS,
  ): Promise<T> => {
    const spec = DISCOVERY_ENDPOINTS[endpoint];
    const path =
      spec.path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(vars[name] ?? "")) +
      query;
    const bytes =
      body === undefined ? new Uint8Array(0) : new TextEncoder().encode(JSON.stringify(body));
    const signature = await signDiscoveryRequest(
      { method: spec.method, path, body: bytes, ts: Math.floor(Date.now() / 1000) },
      params.signer,
    );
    const response = await fetchImpl(new URL(path, params.baseUrl), {
      method: spec.method,
      headers: {
        [DISCOVERY_SIGNATURE_HEADER]: signature,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: bytes }),
      signal: AbortSignal.any([
        AbortSignal.timeout(deadlineMs),
        ...(params.signal ? [params.signal] : []),
        ...(signal ? [signal] : []),
      ]),
    });
    const text = await response.text();
    if (!response.ok) {
      let code = "unavailable";
      let message = `Discovery ${endpoint} failed with HTTP ${response.status}`;
      let binding: unknown;
      try {
        // SAFETY: every field is optional and read with ?? fallbacks; a non-object body throws into the catch.
        const parsed = JSON.parse(text) as {
          error?: { code?: string; message?: string; binding?: unknown };
        };
        code = parsed.error?.code ?? code;
        message = parsed.error?.message ?? message;
        binding = parsed.error?.binding;
      } catch {}
      throw new DiscoveryRequestError(response.status, code, message, binding);
    }
    // SAFETY: T is the response shape Discovery's API documents for this endpoint; callers read it defensively.
    return (text ? JSON.parse(text) : undefined) as T;
  };

  return {
    checkAuroName: (code: string, name: string) =>
      call<CheckAuroNameResponse>("checkAuroName", {}, { code, name }),
    registerAuro: (code: string, descriptor: AuroDescriptor) =>
      call<RegisterAuroResponse>("registerAuro", {}, { code, descriptor }),
    getRegistration: (auroId: string) =>
      call<GetRegistrationResponse>("getRegistration", { auro_id: auroId }),
    publishDescriptor: (
      descriptor: AuroDescriptor,
      rebind?: { snapshot: SignedStatement<"MembershipSnapshot">; code: string },
    ) =>
      call<void>(
        "publishDescriptor",
        { auro_id: descriptor.auro_id },
        rebind ? { descriptor, ...rebind } : { descriptor },
      ),
    getPublishedDescriptor: (auroId: string, code: string) =>
      call<{ descriptor: unknown }>("getPublishedDescriptor", { auro_id: auroId }, { code }),
    publishSnapshot: (auroId: string, snapshot: SignedStatement<"MembershipSnapshot">) =>
      call<void>("publishSnapshot", { auro_id: auroId }, { snapshot }),
    receiveMail: (
      auroId: string,
      cursor: string | null,
      waitSeconds: number,
      signal?: AbortSignal,
    ) =>
      call<ReceiveMailResponse>(
        "receiveMail",
        { auro_id: auroId },
        undefined,
        `?${new URLSearchParams({ ...(cursor ? { after: cursor } : {}), wait: String(waitSeconds) })}`,
        signal,
        waitSeconds * 1000 + REQUEST_DEADLINE_MS,
      ),
    ackMail: (auroId: string, cursor: string) =>
      call<void>("ackMail", { auro_id: auroId }, { cursor }),
    unlinkAuro: (unlink: SignedStatement<"AuroUnlink">) =>
      call<UnlinkAuroResponse>("unlinkAuro", { auro_id: unlink.body.auro_id }, { unlink }),
    sendOwnerNotice: (auroId: string, payload: Extract<MailboxPayload, { kind: "notice" }>) =>
      call<SendMailResponse>("sendMail", { auro_id: auroId }, { to: "owners", payload }),
    sendDeviceNotice: (
      auroId: string,
      deviceFp: KeyFingerprint,
      payload: Extract<MailboxPayload, { kind: "notice" }>,
    ) => call<SendMailResponse>("sendMail", { auro_id: auroId }, { to: deviceFp, payload }),
  };
}

export type DiscoveryClient = ReturnType<typeof createDiscoveryClient>;
