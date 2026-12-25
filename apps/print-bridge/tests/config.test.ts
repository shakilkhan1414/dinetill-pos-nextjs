import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { configDir, loadOrCreateConfig } from "../src/config.js";

const dirs: string[] = [];
function tmpDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "mb-bridge-test-"));
  dirs.push(d);
  return path.join(d, "nested");
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("config", () => {
  it("creates config.json with defaults and a 32-byte hex token on first run", () => {
    const dir = tmpDir();
    const { config, created, file } = loadOrCreateConfig(dir);
    expect(created).toBe(true);
    expect(file).toBe(path.join(dir, "config.json"));
    expect(config.port).toBe(17777);
    expect(config.token).toMatch(/^[0-9a-f]{64}$/);
    expect(config.allowedOrigins).toEqual(["http://localhost:3000", "http://127.0.0.1:3000"]);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(config);
  });

  it("reuses the existing token on later runs", () => {
    const dir = tmpDir();
    const first = loadOrCreateConfig(dir);
    const second = loadOrCreateConfig(dir);
    expect(second.created).toBe(false);
    expect(second.config).toEqual(first.config);
  });

  it("keeps user edits and fills missing fields", () => {
    const dir = tmpDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "config.json"),
      JSON.stringify({ allowedOrigins: ["http://pos.local:3000"], port: 18000 }),
    );
    const { config } = loadOrCreateConfig(dir);
    expect(config.port).toBe(18000);
    expect(config.allowedOrigins).toEqual(["http://pos.local:3000"]);
    expect(config.token).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8")).token).toBe(config.token);
  });

  it("throws a clear error for a broken config file", () => {
    const dir = tmpDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "config.json"), "{ nope");
    expect(() => loadOrCreateConfig(dir)).toThrow(/config\.json/);
  });

  it("uses MB_BRIDGE_CONFIG_DIR, else %APPDATA%/MomobucksPrintBridge", () => {
    expect(configDir({ MB_BRIDGE_CONFIG_DIR: "D:\\x" })).toBe("D:\\x");
    expect(configDir({ APPDATA: "C:\\Users\\u\\AppData\\Roaming" })).toBe(
      path.join("C:\\Users\\u\\AppData\\Roaming", "MomobucksPrintBridge"),
    );
  });
});
