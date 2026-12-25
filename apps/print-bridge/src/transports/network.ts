import net from "node:net";
import type { NetworkTarget, Transport } from "./types.js";

export interface NetworkOptions {
  /** Give up if the TCP connection is not established within this time. */
  connectTimeoutMs?: number;
  /**
   * After all bytes are flushed and we have sent FIN, wait this long for the
   * printer to close its side before destroying the socket ourselves (many
   * printers keep the connection open).
   */
  closeGraceMs?: number;
}

function friendly(err: NodeJS.ErrnoException, where: string): Error {
  switch (err.code) {
    case "ECONNREFUSED":
      return new Error(`Printer at ${where} refused the connection - check the IP address and port`);
    case "ETIMEDOUT":
    case "EHOSTUNREACH":
    case "ENETUNREACH":
    case "EHOSTDOWN":
      return new Error(`Could not reach the printer at ${where} - is it switched on and on the same network?`);
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return new Error(`Printer host not found: ${where}`);
    case "ECONNRESET":
    case "EPIPE":
      return new Error(`Printer at ${where} closed the connection while printing`);
    default:
      return new Error(`Network printer ${where}: ${err.message}`);
  }
}

export function createNetworkTransport(options: NetworkOptions = {}): Transport<NetworkTarget> {
  const connectTimeoutMs = options.connectTimeoutMs ?? 5000;
  const closeGraceMs = options.closeGraceMs ?? 2000;

  return (target, data, _jobName, signal) =>
    new Promise<void>((resolve, reject) => {
      const where = `${target.host}:${target.port}`;
      const socket = new net.Socket();
      let settled = false;
      let flushed = false;
      let graceTimer: NodeJS.Timeout | undefined;

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        clearTimeout(graceTimer);
        signal?.removeEventListener("abort", onAbort);
        socket.destroy();
        if (err) reject(err);
        else resolve();
      };

      const onAbort = () => {
        const reason: unknown = signal?.reason;
        finish(reason instanceof Error ? reason : new Error(`Print to ${where} was cancelled`));
      };

      const connectTimer = setTimeout(() => {
        finish(new Error(`Could not reach the printer at ${where} (timed out after ${connectTimeoutMs / 1000} s)`));
      }, connectTimeoutMs);

      if (signal?.aborted) return onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });

      socket.setNoDelay(true);
      socket.on("error", (err: NodeJS.ErrnoException) => finish(friendly(err, where)));
      // Ignore anything the printer sends back (status bytes), but keep reading
      // so the connection does not stall.
      socket.on("data", () => {});
      socket.on("close", () =>
        finish(flushed ? undefined : new Error(`Printer at ${where} closed the connection before all data was sent`)),
      );
      socket.connect({ host: target.host, port: target.port }, () => {
        clearTimeout(connectTimer);
        socket.end(data, () => {
          // All bytes are flushed to the OS; give the printer a moment to close.
          flushed = true;
          graceTimer = setTimeout(() => finish(), closeGraceMs);
        });
      });
    });
}
