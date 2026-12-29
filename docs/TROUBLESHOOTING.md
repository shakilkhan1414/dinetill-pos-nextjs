# Troubleshooting

Find the symptom, then follow the steps in order. Most problems are one of: the database (MariaDB) is not running, or the app is not running.

> [!TIP]
> **Start here.** Open PowerShell and run the status check. It changes nothing and tells you which part is down:
>
> ```powershell
> cd C:\DineTill\POS
> powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\status.ps1
> ```
>
> For setup problems also run `scripts\deploy\preflight.ps1` the same way.

## "Running scripts is disabled on this system"

PowerShell refuses to run a `.ps1` file that was started directly (`.\install-backup-task.ps1`). Start every DineTill script like this instead, which allows it for that one run without changing any Windows setting:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\status.ps1
```

(from `C:\DineTill\POS`; replace `scripts\deploy\status.ps1` with the script you need). If a downloaded release zip's scripts are still refused, right-click the zip > **Properties** > tick **Unblock** before extracting it.

## DineTill does not open in the browser

The browser says *This site can't be reached* at <http://localhost:3000>.

1. Wait 5 minutes after switching on the PC: the **DineTill POS Server** task starts the app within 5 minutes.
2. Run `status.ps1`. If it says *does not answer*, start the app by hand to see the error:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\start.ps1
   ```

3. Read what it prints:
   - `Maintenance lock present` (only from the task): someone ran `stop.ps1 -KeepStopped`, or an update failed. Starting by hand (step 2) removes the lock. If an update failed, read [DEPLOYMENT.md, Rollback](DEPLOYMENT.md#rollback) first.
   - `No build found`: the build is missing. Run `npm run build` in `C:\DineTill\POS` (takes a few minutes), then start again.
   - `Port 3000 is used by another program`: another program took the port. Restart the PC; if it happens again, set `PORT="3001"` in `.env` and use <http://localhost:3001>.
   - The window opens and closes, or shows an error: look at the end of `C:\DineTill\POS\logs\web.log`.

## "Database down" or errors on every page

`status.ps1` says *cannot reach the DATABASE*, or `/api/health` shows `"db":"down"`.

1. Start the database: press **Win+R**, type `services.msc`, find **MariaDB** (or **mysql** for XAMPP), click **Start**. Set its *Startup type* to **Automatic**.
2. Reload the page after 10 seconds.
3. If it still fails, check `DATABASE_URL` in `.env` (user, password, database name). After changing `.env`, restart the app (`stop.ps1`, then `start.ps1`).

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

## Receipts do not print

DineTill prints through the browser and Windows. Follow [OPERATIONS.md, The printer does not print](OPERATIONS.md#the-printer-does-not-print).

## The till says "Start your day at the till first"

No day is open for this drawer. The cashier starts the day (choose the till, enter the opening cash) and tries again. If the till is "already open" by someone else, a manager ends that day under **Daily cash**. If no till is listed, a manager adds one under **Daily cash > Tills**.

## An order does not appear on the kitchen screen

1. The screen refreshes by itself every few seconds. If it says *No connection to the server*, check its Wi-Fi.
2. Look under **Ready** or in **Orders**: it may already be marked ready, or was cancelled.
3. Orders are sent when they are placed at the till, not while they are still being typed in.

## Backups fail or are missing

**Settings > Backup** shows no recent backup, or `status.ps1 -BackupFolder ...` warns.

1. Open `backup.log` in the backup folder and read the last lines.
2. `mysqldump / mariadb-dump not found`: the task was registered with the wrong database folder. Re-run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup\install-backup-task.ps1` (from `C:\DineTill\POS`) with the same values and `-MysqlBin "C:\Program Files\MariaDB 11.4\bin"` (your MariaDB version), or without `-MysqlBin` for XAMPP.
3. `Access denied`: the password in `.env` is wrong, or the `dinetill` user lacks a right. Compare with [DEPLOYMENT.md, Secure database setup](DEPLOYMENT.md#secure-database-setup).
4. No log line at the backup time: the PC was off or the USB drive was not connected. The task catches up when the PC is on; check that the drive letter is the same.
5. Test now: `Start-ScheduledTask -TaskName 'DineTill POS Backup'`, then look at `backup.log` again.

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
5. `.env` does not say `BIND_ADDRESS="127.0.0.1"` (that limits DineTill to the till PC).

## Wrong day in reports or on receipts

DineTill counts days in Bangladesh time (Asia/Dhaka). If times are off, check the PC clock: *Settings > Time & language > Date & time*, **Set time automatically** on. A wrong clock also breaks sign-in sessions.

## The PC or disk is full or very slow

- Free disk space: old files in the backup folder are deleted automatically after the keep-days; copy older ones to another drive if you need them. `logs\web.log` is limited to about 60 MB in total.
- Restart the PC after closing time once a week (with Windows updates).

## What to send to your technician

- The output of `status.ps1` and `preflight.ps1` (they never print passwords).
- The last 100 lines of the app log: `Get-Content C:\DineTill\POS\logs\web.log -Tail 100`.
- For backup problems: the last lines of `backup.log` in the backup folder.
- For printing problems: whether a Windows test page prints, and a photo of the receipt.
- What you did just before the problem, and the time it happened.

> [!CAUTION]
> Never send `.env`, passwords or backup zips by email or chat: they give full access to the shop's data.
