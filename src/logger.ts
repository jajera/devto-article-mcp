import type { ServerConfig } from "./types.js";

const levels = { debug: 10, info: 20, warn: 30, error: 40 } as const;

export function createLogger(config: Pick<ServerConfig, "logLevel" | "devtoApiKey">) {
  return (level: keyof typeof levels, component: string, msg: string): void => {
    if (levels[level] < levels[config.logLevel]) return;
    const redacted = config.devtoApiKey ? msg.replaceAll(config.devtoApiKey, "[REDACTED]") : msg;
    process.stderr.write(`${JSON.stringify({ ts: new Date().toISOString(), level, component, msg: redacted })}\n`);
  };
}
