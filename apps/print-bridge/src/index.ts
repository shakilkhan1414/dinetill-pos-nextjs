import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configDir, loadOrCreateConfig } from "./config.js";
import { createDevicesLister } from "./devices.js";
import { createServer } from "./server.js";
import { createNetworkTransport } from "./transports/network.js";
import { createSerialTransport } from "./transports/serial.js";
import { createWindowsTransport } from "./transports/windows.js";

const LOG_MAX_BYTES = 1024 * 1024;
const logFile = path.join(configDir(), "bridge.log");

/** Console + %APPDATA%/MomobucksPrintBridge/bridge.log (rotated at 1 MB to bridge.log.old). */
function log(msg: string): void {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > LOG_MAX_BYTES) {
      fs.renameSync(logFile, `${logFile}.old`);
    }
    fs.appendFileSync(logFile, line + "\n");
  } catch {
    // Logging must never stop printing.
  }
}

function readVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")) as {
      version?: string;
    };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function main(): void {
  let loaded: ReturnType<typeof loadOrCreateConfig>;
  try {
    loaded = loadOrCreateConfig(configDir());
  } catch (err) {
    log((err as Error).message);
    process.exit(1);
  }
  const { config, file, created } = loaded;
  const version = readVersion();

  const server = createServer({
    config,
    version,
    log,
    transports: {
      WINDOWS: createWindowsTransport(),
      SERIAL: createSerialTransport(),
      NETWORK: createNetworkTransport(),
    },
    devices: createDevicesLister({ log }),
  });

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      log(
        `Port ${config.port} is already in use - is the Momobucks Print Bridge already running? ` +
          `(Change "port" in ${file} if another program needs it.)`,
      );
    } else {
      log(`Could not start the print bridge: ${err.message}`);
    }
    process.exit(1);
  });

  server.listen(config.port, "127.0.0.1", () => {
    log(`Momobucks Print Bridge ${version} listening on http://127.0.0.1:${config.port}`);
    log(`Config: ${file}${created ? " (created now)" : ""}`);
    log(`Bridge token: ${config.token}`);
    log(`Allowed origins: ${config.allowedOrigins.join(", ") || "(none)"}`);
  });

  // A print bridge on a POS PC must keep running: log stray errors (e.g. a
  // serial driver emitting late) instead of crashing mid-shift.
  process.on("uncaughtException", (err) => log(`uncaught error: ${err.stack ?? err.message}`));
  process.on("unhandledRejection", (reason) => log(`unhandled rejection: ${String(reason)}`));

  const stop = () => {
    log("stopping");
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main();
