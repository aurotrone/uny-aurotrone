import { Container } from "@cloudflare/containers";

interface AurotroneContainerEnv {
  ANTHROPIC_API_KEY?: string;
  DISCORD_BOT_TOKEN?: string;
  LITESTREAM_ACCESS_KEY_ID: string;
  LITESTREAM_BUCKET: string;
  LITESTREAM_ENDPOINT: string;
  LITESTREAM_REGION: string;
  LITESTREAM_SECRET_ACCESS_KEY: string;
  OPENAI_API_KEY?: string;
  AUROTRONE_GATEWAY_TOKEN: string;
  AUROTRONE_WEBHOOK_ONLY: string;
  SLACK_APP_TOKEN?: string;
  SLACK_BOT_TOKEN?: string;
  TELEGRAM_BOT_TOKEN?: string;
}

const OPTIONAL_SECRET_NAMES = [
  "ANTHROPIC_API_KEY",
  "DISCORD_BOT_TOKEN",
  "OPENAI_API_KEY",
  "SLACK_APP_TOKEN",
  "SLACK_BOT_TOKEN",
  "TELEGRAM_BOT_TOKEN",
] as const;

function buildContainerEnv(env: AurotroneContainerEnv): Record<string, string> {
  const containerEnv: Record<string, string> = {
    LITESTREAM_ACCESS_KEY_ID: env.LITESTREAM_ACCESS_KEY_ID,
    LITESTREAM_BUCKET: env.LITESTREAM_BUCKET,
    LITESTREAM_ENDPOINT: env.LITESTREAM_ENDPOINT,
    LITESTREAM_REGION: env.LITESTREAM_REGION,
    LITESTREAM_SECRET_ACCESS_KEY: env.LITESTREAM_SECRET_ACCESS_KEY,
    AUROTRONE_GATEWAY_TOKEN: env.AUROTRONE_GATEWAY_TOKEN,
  };

  for (const [name, value] of Object.entries(containerEnv)) {
    if (!value) {
      throw new Error(`missing required Worker variable or secret: ${name}`);
    }
  }

  for (const name of OPTIONAL_SECRET_NAMES) {
    const value = env[name];
    if (value) {
      containerEnv[name] = value;
    }
  }

  return containerEnv;
}

export class AurotroneContainer extends Container<AurotroneContainerEnv> {
  override defaultPort = 8080;
  override pingEndpoint = "localhost/healthz";
  override sleepAfter = "10m";

  private readonly webhookOnly: boolean;

  constructor(ctx: unknown, env: AurotroneContainerEnv) {
    super(ctx, env);
    this.envVars = buildContainerEnv(env);
    this.webhookOnly = env.AUROTRONE_WEBHOOK_ONLY === "true";
  }

  override async onActivityExpired(): Promise<void> {
    if (this.webhookOnly) {
      await super.onActivityExpired();
    }
  }
}
