import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface BridgeConfig {
  port: number;
  /** 32 random bytes, hex. Sent by the POS in the X-Bridge-Token header. */
  token: string;
  /** Exact origins (scheme://host:port) allowed to call the bridge from a browser. */
  allowedOrigins: string[];
}

export const DEFAULT_PORT = 17777;
export const DEFAULT_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"];

export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.MB_BRIDGE_CONFIG_DIR) return env.MB_BRIDGE_CONFIG_DIR;
  const appData = env.APPDATA ?? path.join(env.USERPROFILE ?? env.HOME ?? ".", "AppData", "Roaming");
  return path.join(appData, "MomobucksPrintBridge");
}

function newToken(): string {
  return randomBytes(32).toString("hex");
}

/**
 * Reads `<dir>/config.json`, creating it (with a fresh token) on first run.
 * Missing or invalid fields are filled with defaults and written back.
 */
export function loadOrCreateConfig(dir: string = configDir()): { config: BridgeConfig; file: string; created: boolean } {
  const file = path.join(dir, "config.json");
  let raw: Record<string, unknown> = {};
  let created = false;
  if (fs.existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
      else throw new Error("not an object");
    } catch (err) {
      throw new Error(`Could not read ${file}: ${(err as Error).message}. Fix or delete the file and start again.`);
    }
  } else {
    created = true;
  }

  const port =
    typeof raw.port === "number" && Number.isInteger(raw.port) && raw.port > 0 && raw.port < 65536
      ? raw.port
      : DEFAULT_PORT;
  const token = typeof raw.token === "string" && /^[0-9a-f]{32,}$/i.test(raw.token) ? raw.token : newToken();
  const allowedOrigins =
    Array.isArray(raw.allowedOrigins) && raw.allowedOrigins.every((o) => typeof o === "string")
      ? (raw.allowedOrigins as string[]).map((o) => o.replace(/\/+$/, ""))
      : [...DEFAULT_ORIGINS];

  const config: BridgeConfig = { port, token, allowedOrigins };
  const changed =
    created || raw.port !== port || raw.token !== token || JSON.stringify(raw.allowedOrigins) !== JSON.stringify(allowedOrigins);
  if (changed) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  }
  return { config, file, created };
}
