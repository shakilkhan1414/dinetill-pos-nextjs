import { describe, expect, it } from "vitest";
import { createDevicesLister, parsePrinters } from "../src/devices.js";

describe("devices", () => {
  it("parses Get-Printer JSON (array, single object, empty)", () => {
    expect(
      parsePrinters(
        JSON.stringify([
          { Name: "Microsoft Print to PDF", DriverName: "Microsoft Print To PDF", PortName: "PORTPROMPT:" },
          { Name: "EPSON TM-T20II", DriverName: "EPSON TM-T20II Receipt5", PortName: "USB001" },
        ]),
      ),
    ).toEqual([
      { name: "Microsoft Print to PDF", driver: "Microsoft Print To PDF", port: "PORTPROMPT:" },
      { name: "EPSON TM-T20II", driver: "EPSON TM-T20II Receipt5", port: "USB001" },
    ]);
    expect(parsePrinters(JSON.stringify({ Name: "P", DriverName: null, PortName: "LPT1:" }))).toEqual([
      { name: "P", driver: "", port: "LPT1:" },
    ]);
    expect(parsePrinters("")).toEqual([]);
    expect(parsePrinters("  \r\n")).toEqual([]);
  });

  it("lists printers and serial ports; one failing source does not hide the other", async () => {
    const list = createDevicesLister({
      listPrintersRaw: async () => {
        throw new Error("spooler stopped");
      },
      listSerialPorts: async () => [
        { path: "COM5", friendlyName: "Standard Serial over Bluetooth link (COM5)" },
        { path: "COM1" },
      ],
      log: () => {},
    });
    expect(await list()).toEqual({
      printers: [],
      serialPorts: [{ path: "COM5", friendlyName: "Standard Serial over Bluetooth link (COM5)" }, { path: "COM1" }],
    });
  });
});
