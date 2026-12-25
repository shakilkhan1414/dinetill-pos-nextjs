import { execFile } from "node:child_process";

export interface PrinterInfo {
  name: string;
  driver: string;
  port: string;
}

export interface SerialPortInfo {
  path: string;
  friendlyName?: string;
}

export interface Devices {
  printers: PrinterInfo[];
  serialPorts: SerialPortInfo[];
}

/** Parses `Get-Printer | Select-Object Name,DriverName,PortName | ConvertTo-Json`. */
export function parsePrinters(json: string): PrinterInfo[] {
  const text = json.trim();
  if (!text) return [];
  const parsed: unknown = JSON.parse(text);
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      name: String(r.Name ?? ""),
      driver: r.DriverName == null ? "" : String(r.DriverName),
      port: r.PortName == null ? "" : String(r.PortName),
    }))
    .filter((p) => p.name !== "");
}

const GET_PRINTERS =
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; " +
  "Get-Printer | Select-Object Name,DriverName,PortName | ConvertTo-Json -Compress";

export function listPrintersRaw(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", GET_PRINTERS],
      { windowsHide: true, timeout: 10_000, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) reject(new Error(String(stderr).trim() || error.message));
        else resolve(stdout);
      },
    );
  });
}

export async function listSerialPorts(): Promise<SerialPortInfo[]> {
  const { SerialPort } = await import("serialport");
  const ports = await SerialPort.list();
  return ports.map((p) => {
    const friendlyName = (p as { friendlyName?: string }).friendlyName;
    return friendlyName ? { path: p.path, friendlyName } : { path: p.path };
  });
}

export function createDevicesLister(
  deps: {
    listPrintersRaw?: () => Promise<string>;
    listSerialPorts?: () => Promise<SerialPortInfo[]>;
    log?: (msg: string) => void;
  } = {},
): () => Promise<Devices> {
  const getPrinters = deps.listPrintersRaw ?? listPrintersRaw;
  const getSerial = deps.listSerialPorts ?? listSerialPorts;
  const log = deps.log ?? ((m: string) => console.error(m));
  return async () => {
    const [printers, serialPorts] = await Promise.all([
      getPrinters()
        .then(parsePrinters)
        .catch((err: Error) => {
          log(`Could not list Windows printers: ${err.message}`);
          return [] as PrinterInfo[];
        }),
      getSerial().catch((err: Error) => {
        log(`Could not list serial ports: ${err.message}`);
        return [] as SerialPortInfo[];
      }),
    ]);
    return { printers, serialPorts };
  };
}
