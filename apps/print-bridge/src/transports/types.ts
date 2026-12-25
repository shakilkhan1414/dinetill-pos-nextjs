export interface WindowsTarget {
  type: "WINDOWS";
  printerName: string;
}

export interface SerialTarget {
  type: "SERIAL";
  path: string;
  baudRate: number;
}

export interface NetworkTarget {
  type: "NETWORK";
  host: string;
  port: number;
}

export type PrintTarget = WindowsTarget | SerialTarget | NetworkTarget;

/**
 * Sends raw bytes to one printer. Resolves when the bytes have been handed to
 * the printer / spooler, rejects with a user-friendly Error otherwise.
 * `signal` is aborted when the job times out so the transport can give up.
 */
export type Transport<T extends PrintTarget = PrintTarget> = (
  target: T,
  data: Buffer,
  jobName: string,
  signal?: AbortSignal,
) => Promise<void>;

export interface Transports {
  WINDOWS: Transport<WindowsTarget>;
  SERIAL: Transport<SerialTarget>;
  NETWORK: Transport<NetworkTarget>;
}
