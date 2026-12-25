# Troubleshooting

Find the symptom, then follow the steps in order. Most problems are one of: the database (MariaDB) is not running, the app is not running, or the print bridge is not running.

> [!TIP]
> **Start here.** Open PowerShell and run the status check. It changes nothing and tells you which part is down:
>
> ```powershell
> cd C:\Momobucks\POS
> powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\status.ps1
> ```
>
> For setup problems also run `scripts\deploy\preflight.ps1` the same way.

## "Running scripts is disabled on this system"

PowerShell refuses to run a `.ps1` file that was started directly (`.\install-backup-task.ps1`). Start every Momobucks script like this instead, which allows it for that one run without changing any Windows setting:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\status.ps1
```

(from `C:\Momobucks\POS`; replace `scripts\deploy\status.ps1` with the script you need). If a downloaded release zip's scripts are still refused, right-click the zip > **Properties** > tick **Unblock** before extracting it.

## Momobucks does not open in the browser

The browser says *This site can't be reached* at <http://localhost:3000>.

1. Wait 5 minutes after switching on the PC: the **Momobucks POS Server** task starts the app within 5 minutes.
2. Run `status.ps1`. If it says *does not answer*, start the app by hand to see the error:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\start.ps1
   ```

3. Read what it prints:
   - `Maintenance lock present` (only from the task): someone ran `stop.ps1 -KeepStopped`, or an update failed. Starting by hand (step 2) removes the lock. If an update failed, read [DEPLOYMENT.md, Rollback](DEPLOYMENT.md#rollback) first.
   - `No build found`: the build is missing. Run `npm run build` in `C:\Momobucks\POS` (takes a few minutes), then start again.
   - `Port 3000 is used by another program`: another program took the port. Restart the PC; if it happens again, set `PORT="3001"` in `apps\web\.env` and use <http://localhost:3001>.
   - The window opens and closes, or shows an error: look at the end of `C:\Momobucks\POS\logs\web.log`.

## "Database down" or errors on every page

`status.ps1` says *cannot reach the DATABASE*, or `/api/health` shows `"db":"down"`.

1. Start the database: press **Win+R**, type `services.msc`, find **MariaDB** (or **mysql** for XAMPP), click **Start**. Set its *Startup type* to **Automatic**.
2. Reload the page after 10 seconds.
3. If it still fails, check `DATABASE_URL` in `apps\web\.env` (user, password, database name). After changing `.env`, restart the app (`stop.ps1`, then `start.ps1`).

## The database will not start

1. Look at the database error log: MariaDB `C:\Program Files\MariaDB <version>\data\<PC name>.err`, XAMPP `C:\xampp\mysql\data\mysql_error.log`. The last lines say why.
2. Common causes:
   - **The disk is full**: free space (empty the Recycle Bin, move old backups to another drive) and start again.
   - **Port 3306 in use**: another database (MySQL, XAMPP) is running. Stop it in `services.msc` or the XAMPP Control Panel.
   - **XAMPP after a power cut**: the error log mentions `Aria` or a crashed table. Do **not** delete the `data` folder. Call your technician; the last backup can be restored if needed ([scripts/backup/restore.md](../scripts/backup/restore.md)).
3. Never "fix" a start problem by adding `skip-grant-tables`: it switches off all passwords.

## Sign-in problems

| What you see | Why | What to do |
| --- | --- | --- |
| "Too many attempts. Try again in 15 minutes." | Five wrong passwords for this username (behind a reverse proxy with `TRUST_PROXY=true` also: many wrong attempts from this device) | Wait 15 minutes. If the password is forgotten: [OPERATIONS.md](OPERATIONS.md#a-password-is-forgotten). |
| "Invalid username or password", but you are sure it is right | Caps Lock; account deactivated; password was reset by a manager | Check Caps Lock; ask a manager to check **Employees**. |
| Every page sends you to **Change password** | The account has a temporary password (new owner account, or a manager reset it) | Choose a new password. Then sign in again with it. |
| You are suddenly signed out | Your password, role or account was changed by a manager, the session time ran out, or `AUTH_SECRET` was changed | Sign in again. |
| "You are not allowed to do this." / the Forbidden page | Your role lacks that permission | The owner can change it in **Roles**. |

## The print bridge does not start

The POS shows **Bridge offline** and <http://127.0.0.1:17777/health> does not load on the till PC.

1. Make sure you are signed in to Windows with the account the bridge was installed for (the task starts it at that account's sign-in).
2. Start it now: PowerShell > `Start-ScheduledTask "Momobucks Print Bridge"`. Wait 10 seconds and reload the health page.
3. Look at `%APPDATA%\MomobucksPrintBridge\bridge.log` (Win+R, paste the path, Enter). Common lines:
   - `Port 17777 is already in use`: another copy is running. Restart the PC.
   - Node.js not found: Node.js was uninstalled or upgraded. Reinstall Node.js 22 and re-run `install-bridge.ps1` (it records where node.exe is).
4. Check the task exists: `Get-ScheduledTask "Momobucks Print Bridge"`. If not, reinstall the bridge ([INSTALLATION.md, step 8](INSTALLATION.md#step-8-receipt-printer-and-print-bridge)).

Printer messages (offline, out of paper, COM port busy, not found) are explained in the [print bridge README](../apps/print-bridge/README.md#troubleshooting).

## Backups fail or are missing

**Settings > Backup** shows no recent backup, or `status.ps1 -BackupFolder ...` warns.

1. Open `backup.log` in the backup folder and read the last lines.
2. `mysqldump / mariadb-dump not found`: the task was registered with the wrong database folder. Re-run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup\install-backup-task.ps1` (from `C:\Momobucks\POS`) with the same values and `-MysqlBin "C:\Program Files\MariaDB 11.4\bin"` (your MariaDB version), or without `-MysqlBin` for XAMPP.
3. `Access denied`: the password in `apps\web\.env` is wrong, or the `momobucks` user lacks a right. Compare with [DEPLOYMENT.md, Secure database setup](DEPLOYMENT.md#secure-database-setup).
4. No log line at the backup time: the PC was off or the USB drive was not connected. The task catches up when the PC is on; check that the drive letter is the same.
5. Test now: `Start-ScheduledTask -TaskName 'Momobucks POS Backup'`, then look at `backup.log` again.

## An update failed

`update.ps1` printed **UPDATE FAILED** with the step, the backup it took and the previous version.

1. Do not run more commands at random. Copy the whole PowerShell window text into a file for your technician.
2. If it says *The code was not changed*, the old version was started again: nothing else to do; retry later.
3. Otherwise the app stays stopped on purpose. Follow [DEPLOYMENT.md, Rollback](DEPLOYMENT.md#rollback).

## Tablets or other PCs cannot connect

1. The till PC works at <http://localhost:3000>? If not, fix that first.
2. The tablet is on the same Wi-Fi (not the guest Wi-Fi)?
3. Use the till PC's IP address (`ipconfig`, *IPv4 Address*): `http://192.168.1.20:3000`.
4. The till PC's network profile is **Private**, and the firewall rule exists ([INSTALLATION.md, step 10](INSTALLATION.md#step-10-tablets-and-other-pcs)).
5. `apps\web\.env` does not say `BIND_ADDRESS="127.0.0.1"` (that limits Momobucks to the till PC).

## Wrong day in reports or on receipts

Momobucks counts days in Bangladesh time (Asia/Dhaka). If times are off, check the PC clock: *Settings > Time & language > Date & time*, **Set time automatically** on. A wrong clock also breaks sign-in sessions.

## The PC or disk is full or very slow

- Free disk space: old files in the backup folder are deleted automatically after the keep-days; copy older ones to another drive if you need them. `logs\web.log` is limited to about 60 MB in total.
- Restart the PC after closing time once a week (with Windows updates).

## What to send to your technician

- The output of `status.ps1` and `preflight.ps1` (they never print passwords or the bridge token).
- The last 100 lines of the app log: `Get-Content C:\Momobucks\POS\logs\web.log -Tail 100`.
- For backup problems: the last lines of `backup.log` in the backup folder.
- For printing problems: the last 50 lines of `bridge.log` **without the token** (every start writes `Bridge token: ...` into it). Signed in as the till account, this prints them with token lines removed:

  ```powershell
  Get-Content "$env:APPDATA\MomobucksPrintBridge\bridge.log" -Tail 50 | Where-Object { $_ -notmatch 'token' -and $_ -notmatch '[0-9a-f]{32}' }
  ```

- What you did just before the problem, and the time it happened.

> [!CAUTION]
> Never send `apps\web\.env`, the whole `bridge.log`, passwords, the bridge token or backup zips by email or chat: they give full access to the shop's data. If the token was sent by mistake, delete the `token` line from `%APPDATA%\MomobucksPrintBridge\config.json`, restart the bridge (a new token is made) and enter the new token in **Printers**.
