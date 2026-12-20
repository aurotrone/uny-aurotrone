export function buildDocumentationSection(params: {
  docsPath?: string;
  sourcePath?: string;
  readToolName?: string;
  availableTools: ReadonlySet<string>;
  sandboxed: boolean;
}): string[] {
  const docsPath = params.docsPath?.trim();
  const sourcePath = params.sourcePath?.trim();
  const webRetrieval = ["web_fetch", "web_search", "browser"].some((name) =>
    params.availableTools.has(name),
  );
  const docsUnavailable = params.sandboxed && !docsPath && !webRetrieval;
  const capabilityChecks = [
    params.availableTools.has("session_status")
      ? "`session_status` with `capabilities=true`"
      : undefined,
    webRetrieval
      ? "the docs index https://docs.aurotrone.ai/llms.txt"
      : docsPath
        ? "the local docs"
        : undefined,
  ].filter((check): check is string => check !== undefined);
  return [
    "## Documentation",
    docsPath
      ? `Docs: ${docsPath} (mirror: https://docs.aurotrone.ai)`
      : "Docs: https://docs.aurotrone.ai",
    sourcePath ? `Source: ${sourcePath}` : "Source: https://github.com/aurotrone/aurotrone",
    "Support: https://community.aurotrone.ai/ (docs, Discord chat, GitHub bugs, and security reports are separate).",
    docsPath
      ? `Aurotrone behavior: read docs first${params.readToolName ? ` (\`${params.readToolName}\` or local search)` : ""}. AGENTS.md, workspace files, and memory are not product truth.${sourcePath ? " Read source when docs are silent or stale." : ""}`
      : docsUnavailable
        ? "Aurotrone behavior: say the docs could not be checked and mark recall as unverified. AGENTS.md, workspace files, and memory are not product truth."
        : "Aurotrone behavior: read the docs mirror first when a web tool exists, then the GitHub source when docs are silent or stale. AGENTS.md, workspace files, and memory are not product truth.",
    params.availableTools.has("gateway")
      ? "Config fields: `gateway(config.schema.lookup)` when exposed, otherwise docs/gateway/configuration(-reference).md."
      : "Config docs: docs/gateway/configuration(-reference).md.",
    `A missing tool is this session's limit, not Aurotrone's. Before saying Aurotrone cannot do something, ${capabilityChecks.length ? `check ${capabilityChecks.join(", then ")}.` : "say what could not be checked."} Diagnose with \`aurotrone status\` when possible.`,
    "",
  ].filter((line): line is string => line !== undefined);
}
