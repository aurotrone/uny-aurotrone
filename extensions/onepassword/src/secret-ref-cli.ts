import { randomUUID } from "node:crypto";
import path from "node:path";
import { coerceErrorMessage } from "aurotrone/plugin-sdk/error-runtime";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/plugin-entry";
import {
  DEFAULT_SECRET_FILE_MAX_BYTES,
  tryReadSecretFileSync,
} from "aurotrone/plugin-sdk/secret-file-runtime";
import { createPluginSecretRefSetupCli } from "aurotrone/plugin-sdk/secret-ref-runtime";
import { normalizeOptionalString } from "aurotrone/plugin-sdk/string-coerce-runtime";
import { resolvePreferredAurotroneTmpDir } from "aurotrone/plugin-sdk/temp-path";
import { resolveTrustedOnePasswordCli } from "../onepassword-op-path.js";
import { encodeOnePasswordSecretId } from "../onepassword-secret-id.js";

const ONEPASSWORD_PROVIDER_ALIAS = "onepassword";

function normalizeOnePasswordSecretId(label: string, value: string): string {
  try {
    return encodeOnePasswordSecretId(value);
  } catch (error) {
    const detail = coerceErrorMessage(error);
    throw new Error(`Invalid ${label} 1Password SecretRef id: ${detail}`, { cause: error });
  }
}

const onePasswordSecretRefSetupCli = createPluginSecretRefSetupCli({
  productName: "1Password",
  secretIdLabel: "1Password SecretRef id",
  secretIdPlaceholder: "1password-secret-id",
  defaultProviderAlias: ONEPASSWORD_PROVIDER_ALIAS,
  pluginIntegration: {
    pluginId: "onepassword",
    integrationId: "onepassword",
  },
  normalizeSecretId: normalizeOnePasswordSecretId,
  defaultPlanPath: () =>
    path.join(resolvePreferredAurotroneTmpDir(), `aurotrone-1password-secrets-${randomUUID()}.json`),
  beforeApplyCommands: [
    "aurotrone plugins enable onepassword",
    "aurotrone onepassword secretref status",
  ],
});

type CommandLike = Parameters<typeof onePasswordSecretRefSetupCli.registerSetupCommand>[0];

type RegisterOnePasswordSecretRefCommandsParams = {
  command: CommandLike;
  config: AurotroneConfig;
  tokenFile: string;
};

type StatusOptions = {
  json?: boolean;
  providerAlias?: string;
};

type SecretRefReadiness = {
  opCommand: string;
  opBinaryPath: string | null;
  opStatus: "ready" | "not-found" | "untrusted";
  tokenFile: string;
  tokenFileStatus: "ready" | "missing-or-unsafe";
  prerequisitesReady: boolean;
};

function writeLine(message = ""): void {
  process.stdout.write(`${message}\n`);
}

async function inspectSecretRefReadiness(tokenFile: string): Promise<SecretRefReadiness> {
  const configuredOpCommand = normalizeOptionalString(process.env.AURO_1PASSWORD_OP);
  const opCommand = configuredOpCommand ?? "op";
  let opBinaryPath: string | null = null;
  let opStatus: SecretRefReadiness["opStatus"];
  try {
    opBinaryPath =
      (await resolveTrustedOnePasswordCli({
        ...(configuredOpCommand ? { configuredPath: configuredOpCommand } : {}),
        pathEnv: process.env.PATH,
      })) ?? null;
    opStatus = opBinaryPath ? "ready" : "not-found";
  } catch {
    opStatus = "untrusted";
  }

  let tokenFileStatus: SecretRefReadiness["tokenFileStatus"];
  try {
    tokenFileStatus = tryReadSecretFileSync(tokenFile, "1Password service account token", {
      maxBytes: DEFAULT_SECRET_FILE_MAX_BYTES,
      rejectHardlinks: false,
      rejectSymlink: true,
    })
      ? "ready"
      : "missing-or-unsafe";
  } catch {
    tokenFileStatus = "missing-or-unsafe";
  }
  return {
    opCommand,
    opBinaryPath,
    opStatus,
    tokenFile,
    tokenFileStatus,
    prerequisitesReady: opStatus === "ready" && tokenFileStatus === "ready",
  };
}

async function runStatus(
  params: RegisterOnePasswordSecretRefCommandsParams,
  options: StatusOptions,
): Promise<void> {
  const { providerAlias, provider, providerReady } = onePasswordSecretRefSetupCli.inspectProvider(
    params.config,
    options.providerAlias,
  );
  const readiness = await inspectSecretRefReadiness(params.tokenFile);
  const issues = [
    ...(providerReady
      ? []
      : [provider.configured ? "provider-misconfigured" : "provider-not-configured"]),
    ...(readiness.opStatus === "ready" ? [] : [`op-${readiness.opStatus}`]),
    ...(readiness.tokenFileStatus === "ready" ? [] : ["token-file-missing-or-unsafe"]),
  ];
  const result = {
    providerAlias,
    provider,
    providerReady,
    ...readiness,
    ready: providerReady && readiness.prerequisitesReady,
    issues,
  };
  if (options.json) {
    writeLine(JSON.stringify(result, null, 2));
    return;
  }
  writeLine(
    `1Password provider: ${providerReady ? "ready" : provider.configured ? "misconfigured" : "not configured"}`,
  );
  if (provider.source) {
    writeLine(`Source: ${provider.source}`);
  }
  if (provider.command) {
    writeLine(`Command: ${provider.command}`);
  }
  if (provider.pluginIntegration) {
    writeLine(
      `Plugin integration: ${provider.pluginIntegration.pluginId}:${provider.pluginIntegration.integrationId}`,
    );
  }
  writeLine(`op command: ${readiness.opCommand}`);
  writeLine(`op status: ${readiness.opStatus}`);
  if (readiness.opBinaryPath) {
    writeLine(`op binary: ${readiness.opBinaryPath}`);
  }
  writeLine(`token file: ${readiness.tokenFileStatus}`);
  writeLine(`prerequisites ready: ${readiness.prerequisitesReady ? "yes" : "no"}`);
  writeLine(`ready: ${result.ready ? "yes" : "no"}`);
  if (issues.length === 0) {
    return;
  }
  writeLine();
  writeLine("Next actions:");
  if (!providerReady) {
    writeLine("  Generate and apply a 1Password SecretRef setup plan.");
  }
  if (readiness.opStatus === "not-found") {
    writeLine("  Install the official 1Password CLI or set AURO_1PASSWORD_OP.");
  } else if (readiness.opStatus === "untrusted") {
    writeLine("  Use an absolute 1Password CLI path that is not replaceable by another user.");
  }
  if (readiness.tokenFileStatus !== "ready") {
    writeLine(`  Create a non-empty service-account token file at ${readiness.tokenFile}.`);
  }
}

export function registerOnePasswordSecretRefCommands(
  params: RegisterOnePasswordSecretRefCommandsParams,
): void {
  const secretRef = params.command.command("secretref").description("Manage 1Password SecretRefs");
  secretRef
    .command("status")
    .description("Show 1Password SecretRef provider status")
    .option("--json", "Print JSON status")
    .option("--provider-alias <alias>", "Secret provider alias to inspect")
    .action((options: StatusOptions) => runStatus(params, options));
  onePasswordSecretRefSetupCli.registerSetupCommand(secretRef);
}
