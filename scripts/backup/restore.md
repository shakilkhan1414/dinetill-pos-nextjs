# Momobucks POS — backup & restore

## What a backup contains

`backup.ps1` writes one archive per run into the backup folder:

```
<BackupFolder>\momobucks-YYYYMMDD-HHMM.zip
  momobucks-YYYYMMDD-HHMM.sql   mysqldump of the app database (utf8mb4, routines, triggers)
  uploads\                      copy of apps\web\storage\uploads (product/category images, expense receipts)
<BackupFolder>\backup.log       one line per step, every run
```

A `-DryRun` writes `momobucks-dryrun-YYYYMMDD-HHMM.zip` instead (placeholder dump); the app's
Backup tab and the retention step ignore it, so it can be deleted by hand.

Archives older than the "keep" days are deleted at the end of each run. The
Settings → Backup tab in the app shows the newest archive's name, time and size.

## Setting it up (once, on the shop PC)

1. In the app, open **Settings → Backup** and save the folder (e.g. `D:\Momobucks\Backups`),
   daily time and keep-days. The folder must be on a local drive letter (network `\\server\share`
   paths are refused); prefer a second disk or a USB drive — a backup on the same disk does
   not survive a disk failure — and copy archives off-site separately.
2. Make sure the Momobucks folder (with `scripts\backup`) and the backup folder are readable and
   writable only by SYSTEM, Administrators and the owner's account (the `icacls` commands in
   [docs/INSTALLATION.md](../../docs/INSTALLATION.md), steps 4 and 9): the scheduled task runs
   `backup.ps1` from there every day, and a backup contains all the shop's data. Then, signed in as
   the Windows user that should run the backups, open **Windows PowerShell** and run (values as in
   the app):

   ```powershell
   cd C:\Momobucks\POS
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup\install-backup-task.ps1 -BackupFolder D:\Momobucks\Backups -Time 02:00 -KeepDays 30 -MysqlBin "C:\Program Files\MariaDB 11.4\bin"
   # XAMPP: leave out -MysqlBin (default C:\xampp\mysql\bin)
   Start-ScheduledTask -TaskName 'Momobucks POS Backup'   # test run now
   Get-Content D:\Momobucks\Backups\backup.log -Tail 20
   ```

   The task runs hidden as the current user with limited (non-administrator) rights, whether
   or not that user is signed in, daily at the time given, and also catches up after the PC
   was off. Changing the folder/time/keep-days in the app does **not** change the task: re-run
   `install-backup-task.ps1` with the new values (it replaces the old task).
   Remove it with `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup\uninstall-backup-task.ps1`
   (archives are kept).

`backup.ps1 -DryRun` runs every step except the dump and deletions (useful to test a folder).
The uploads folder is the one set by `UPLOAD_DIR` in `apps\web\.env` (relative to `apps\web`),
default `apps\web\storage\uploads`. The dump uses `mariadb-dump.exe` when the `-MysqlBin` folder
has it (MariaDB 11), otherwise `mysqldump.exe`.

## Database account and passwords

The script reads `DATABASE_URL` from `apps\web\.env` (`mysql://user:password@host:port/db`)
and hands the password to mysqldump through the `MYSQL_PWD` environment variable, so it never
appears on a command line or in `backup.log`. In production that is the least-privilege
`momobucks` user with a password ([docs/DEPLOYMENT.md](../../docs/DEPLOYMENT.md#secure-database-setup));
its grants include what mysqldump needs, and the dump uses `--no-tablespaces` so no global
right is required. If you change the password, update `DATABASE_URL` in `apps\web\.env` —
URL-encode special characters (`@` → `%40`, `#` → `%23`, `:` → `%3A`).

The restore commands below run as `root`, which needs a password on a production PC (a
development XAMPP may have none): they use `-p`, so type the root password when asked.
With MariaDB the programs are in `C:\Program Files\MariaDB <version>\bin` (use `mariadb.exe` where
the commands below say `mysql.exe`; XAMPP: `C:\xampp\mysql\bin`).

## Restoring

> Restoring replaces **all** data with the backup's. Do it with the app stopped.

1. Stop the app and keep it stopped: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\stop.ps1 -KeepStopped`
   (from the Momobucks folder; on a development PC close the `npm run dev` / `next start` window).
2. Unzip the archive, e.g. to `D:\restore\`.
3. Recreate the database and load the dump (XAMPP shell or PowerShell):

   ```powershell
   cd C:\xampp\mysql\bin
   .\mysql.exe -u root -p -e "DROP DATABASE IF EXISTS momobucks; CREATE DATABASE momobucks CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
   cmd /c ".\mysql.exe -u root -p --default-character-set=utf8mb4 momobucks < D:\restore\momobucks-20261213-0200.sql"
   ```

   (`cmd /c` with `<` is used because PowerShell's own `<` redirection is not supported.)
   To try a backup without touching live data, load it into another name (e.g. `momobucks_check`)
   — the dump has no `USE` statement, so it goes wherever you point it.
4. Put the images back: copy `D:\restore\uploads\*` into `apps\web\storage\uploads\`
   (or the `UPLOAD_DIR` folder if `.env` sets one; create the folder if missing).
5. If the backup is older than the app version, apply the newer migrations: `npm run db:deploy`
   in the Momobucks folder (`prisma migrate deploy`; never `db:reset` — that wipes data).
6. Start the app: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\start.ps1`
   (this also clears the maintenance lock, so the scheduled task keeps it running again).
7. Sign in and check today's orders, the dashboard and a product image.

Practise this regularly on a scratch database: the **restore drill** in
[docs/DEPLOYMENT.md](../../docs/DEPLOYMENT.md#restore-drill).

## Moving to Linux (`lower_case_table_names`)

Windows MariaDB stores table names in lower case (`lower_case_table_names=1`), while the
app's tables are PascalCase (`Order`, `ShopSettings`). A dump made on Windows therefore has
**lower-case table names** (`order`, `shopsettings`). On Linux the default is case-sensitive
(`0`), so the app (which queries `Order`, `ShopSettings`) fails with "table doesn't exist"
after restoring such a dump. A Linux target therefore needs `lower_case_table_names=1`: before
creating any database on the Linux server set, in `my.cnf` under `[mysqld]`:

```
lower_case_table_names=1
```

This must be set **before the data directory is initialised** (on a fresh install); MariaDB
refuses to start if it is changed later on an existing data directory.
