# Momobucks Print Bridge

A small local service for the POS PC. The Momobucks web POS (in the browser on the same PC) sends finished ESC/POS bytes to `http://127.0.0.1:17777`, and the bridge sends them silently, with no print dialog, to:

| POS connection | Bridge target | How it is sent |
| --- | --- | --- |
| USB | `{ "type": "WINDOWS", "printerName": "EPSON TM-T20II" }` | RAW spool job to an installed Windows printer (`scripts/raw-print.ps1`, winspool `WritePrinter`) |
| Bluetooth | `{ "type": "SERIAL", "path": "COM5", "baudRate": 9600 }` | Paired printer's outgoing COM port (`serialport`) |
| LAN / Wi-Fi | `{ "type": "NETWORK", "host": "192.168.1.50", "port": 9100 }` | TCP socket (5 s connect timeout) |

Jobs for the same printer run one at a time. Each job has a 15 s limit. If a job times out, the next job for that printer waits until the old one has really stopped (at most about 3 s more), so two jobs never overlap on the same COM port or spooler. A job that has to wait more than 4 s for earlier jobs on the same printer is refused (`503`, "Printer was busy ... - try again") without printing. A queued job whose browser request has already disconnected is dropped. Together these keep wait + print under the POS's 20 s timeout, so a job the POS has given up on (and may retry or print via the browser) never prints later.

**What "printed" means for USB printers:** for a WINDOWS target, `{ "ok": true }` means the job was handed to the Windows print spooler. The bridge does not know whether paper came out. Before spooling, it asks Windows for the printer's status and refuses with a clear message if the printer is offline, paused, out of paper, jammed, has its cover open, is in an error state, or is set to *Use Printer Offline*. Windows sets *Use Printer Offline* by itself when a USB printer is unplugged. Some drivers only update this status after a failed job, so an unplugged printer can still accept one job into the queue. SERIAL and NETWORK success means the bytes were written to the port or socket.

## Requirements

- Windows 10/11 with Windows PowerShell 5.1 (built in)
- Node.js 22 LTS (`node` on PATH)
- USB printers: install the maker's Windows driver (or the "Generic / Text Only" driver) so the printer appears in *Settings > Printers & scanners*. Use that exact name in the POS printer settings.
- Bluetooth printers: pair in Windows, then find the **Outgoing** COM port under *More Bluetooth settings > COM Ports*.

## Install on a shop PC (packaged, recommended)

A shop till runs the bridge from an administrator-protected copy, not from the repository:

1. On the development machine: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bridge\package-bridge.ps1` builds `dist-bridge\momobucks-print-bridge.zip` (compiled bridge, production dependencies only, helper scripts and `install-bridge.ps1`).
2. On the till PC (Node.js 22 installed): unzip it, open **Windows PowerShell (Admin)** in the unzipped folder and run `powershell -NoProfile -ExecutionPolicy Bypass -File .\install-bridge.ps1 -User <PC>\<till account>`. It installs to `C:\ProgramData\Momobucks\print-bridge` (Administrators/SYSTEM full control, Users read and run only) and registers the task below for that account with `scripts\install-task.ps1 -User`. `-DryRun` shows the steps without changing anything.

The owner's step-by-step version is in [docs/INSTALLATION.md, step 8](../../docs/INSTALLATION.md#step-8-receipt-printer-and-print-bridge).

## Install from the repository (development)

From the repo root:

```powershell
npm install
npm run build -w apps/print-bridge
npm start -w apps/print-bridge        # run in this window (Ctrl+C to stop)
```

To start the bridge automatically when you log on to Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File apps\print-bridge\scripts\install-task.ps1 -StartNow
```

This registers a Task Scheduler task named **Momobucks Print Bridge**:

- It runs for the current user at logon (or the account given with `-User DOMAIN\name`, from an administrator PowerShell), using the `node.exe` found on PATH and `dist\index.js`.
- It runs **hidden**: `wscript.exe scripts\launch-hidden.vbs` starts node with no console window, so there is no window a cashier could close. Output goes to `bridge.log` (see Troubleshooting).
- It **comes back by itself**. A second trigger fires every 5 minutes. If the bridge has stopped for any reason (crash, killed in Task Manager), that tick starts it again. While it is running, the tick is skipped (*MultipleInstances: IgnoreNew*), so there is never a second copy.
- It has no time limit.

Run the installer again after moving the repo or upgrading Node. To start the bridge at once, without waiting: `Start-ScheduledTask "Momobucks Print Bridge"`. To remove the task (this also stops the hidden bridge process):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File apps\print-bridge\scripts\uninstall-task.ps1
```

For development, `npm run dev -w apps/print-bridge` runs the TypeScript directly with `tsx`.

## Config, token and allowed origins

On first start the bridge creates `%APPDATA%\MomobucksPrintBridge\config.json`:

```json
{
  "port": 17777,
  "token": "<64 hex characters>",
  "allowedOrigins": ["http://localhost:3000", "http://127.0.0.1:3000"]
}
```

- **token**: 32 random bytes, shown in the console and in `bridge.log` on every start. Copy it into the POS printer settings. Every request except `GET /health` must send it in the `X-Bridge-Token` header. To change it, delete the `token` line and restart the bridge; a new one is generated.
- **allowedOrigins**: the exact address (scheme, host and port, no trailing slash) the POS is opened from in the browser. Requests from any other website are refused (403, no CORS headers). Add your address if you open the POS at e.g. `http://192.168.1.10:3000` or `https://pos.example.com`.
- **port**: change it only if 17777 is taken, and update the POS settings to match.

Restart the bridge after editing the file. The bridge listens on `127.0.0.1` only, so other computers on the network cannot reach it. It also rejects requests whose `Host` is not `127.0.0.1`/`localhost` (DNS-rebinding guard), accepts bodies up to 1 MB, and answers Chrome's Private Network Access preflight.

Set `MB_BRIDGE_CONFIG_DIR` to use a different config folder (used by tests).

## API

| Request | Response |
| --- | --- |
| `GET /health` (no token) | `{ "ok": true, "version": "0.1.0", "name": "momobucks-print-bridge" }` |
| `GET /devices` | `{ "printers": [{ "name", "driver", "port" }], "serialPorts": [{ "path", "friendlyName"? }] }` |
| `POST /print` `{ "target": {...}, "data": "<base64 ESC/POS>", "jobName"?: "Receipt INV-1" }` | `200 { "ok": true }`, or `{ "ok": false, "error": "..." }` with `400` bad request, `403` token/origin, `413` too large, `502` printer error, `503` printer busy too long, `504` timed out |

## Troubleshooting

Logs: `%APPDATA%\MomobucksPrintBridge\bridge.log` (rotated at 1 MB to `bridge.log.old`). When run with `npm start`, the same lines also appear in the console. The scheduled task has no window.

| Message / symptom | What to do |
| --- | --- |
| POS chip says *Bridge offline* | Open `http://127.0.0.1:17777/health` in the browser. If it does not load, start the bridge (`Start-ScheduledTask "Momobucks Print Bridge"`, or `npm start -w apps/print-bridge`). |
| `Port 17777 is already in use` | The bridge is already running (or another program uses the port). Check Task Manager for `node.exe`. |
| `Missing or wrong bridge token` | The token in the POS settings does not match `config.json`. Copy it again. |
| `Origin not allowed` | Add the POS address exactly as shown in the browser's address bar to `allowedOrigins`, then restart. |
| `Printer "X" not found` | The name must match *Printers & scanners* exactly. `GET /devices` (with the token) lists the installed names. |
| `Printer "X" is offline` / `is paused` / `is out of paper` / `has a paper jam` / `cover is open` / `is in an error state` | Windows reports the printer cannot print. Check the cable, power, paper and cover. For *offline*, also open *Printers & scanners > printer > Open print queue > Printer* and untick *Use Printer Offline*, and for *paused*, untick *Pause Printing*. To check without printing: `powershell -NoProfile -ExecutionPolicy Bypass -File apps\print-bridge\scripts\raw-print.ps1 -PrinterName:"X" -CheckOnly`. |
| `Could not load the Windows printing helper` | PowerShell could not compile the small printing helper (for example, it is blocked by security software). Run the `-CheckOnly` command above to see the full error. |
| `COM5 is busy` | Another program (or a stuck job) has the port open, or the Bluetooth printer is still connecting. Close other apps, switch the printer off and on, try again. |
| `COM5 was not found` | The printer is not paired, or you used the *Incoming* COM port. Use the *Outgoing* one. |
| `refused the connection` / `Could not reach the printer` | Check the printer's IP (print its self-test page), that the PC is on the same network, and port 9100. |
| `Print job timed out after 15 s` | The printer did not accept the data. Check paper, cover and power. The next job still runs. |
| Garbage characters on a USB printer | The Windows driver is converting the data. Use the maker's ESC/POS driver or *Generic / Text Only*. |

## Development

```powershell
npm test -w apps/print-bridge        # vitest (fake transports + fake TCP printer; nothing is printed)
npm run typecheck -w apps/print-bridge
npm run lint -w apps/print-bridge
npm run build -w apps/print-bridge   # tsc -> dist/
```
