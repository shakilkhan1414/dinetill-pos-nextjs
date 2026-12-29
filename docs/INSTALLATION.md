# Installing DineTill POS on the shop PC

This guide takes you from a fresh Windows PC to a working till: the database, the DineTill app, your owner account, the receipt printer, the daily backup and automatic start. Follow the steps in order. Each step ends with **What to do if it goes wrong**.

You need about two hours, the first time.

> [!IMPORTANT]
> **What you need before you start**
>
> - A Windows 10 or 11 PC (64-bit) with at least 8 GB of memory and 10 GB of free disk space. This PC is the "till PC": it keeps all the shop's data.
> - A Windows account with administrator rights (the owner's account), and internet access during installation.
> - A second disk or a USB drive for backups (a backup on the same disk does not survive a disk failure).
> - Your receipt printer, its USB cable (or Bluetooth pairing / network address) and its Windows driver.
> - A pen and paper, or a password manager, for the passwords you will choose.

**How to open PowerShell.** Many steps say "open PowerShell". Click **Start**, type `powershell`, and click **Windows PowerShell**. When a step says **PowerShell (Admin)**, right-click **Start** and choose **Windows PowerShell (Admin)** or **Terminal (Admin)**, and click **Yes**. Type (or paste) each command and press **Enter**. Scripts are always started as `powershell -NoProfile -ExecutionPolicy Bypass -File <script>`, so you do not need to change any Windows script setting.

**Windows accounts (important).** Use the owner's account (administrator) for installation and the back office, and create a separate **standard** Windows account, for example `Cashier`, for the till (*Settings > Accounts > Other users > Add account*). The steps below lock the DineTill folder, the settings file `.env` (database password and secret key) and the backups to the owner's account, Administrators and Windows itself, so the `Cashier` account cannot read or change them.

> [!WARNING]
> If cashiers use the **same** Windows account as the owner, they have the same access as the owner: they can open the settings file and the backups. Always give cashiers their own standard account.

---

## Step 1: Install Node.js 22

DineTill runs on Node.js.

1. Open <https://nodejs.org> and download **Node.js 22 LTS** for Windows (the `.msi` installer, 64-bit). Use version 22, not a newer "Current" version.
2. Run it and click **Next** until it is installed. Keep **Add to PATH** ticked. You do not need the optional "tools for native modules".
3. Open a **new** PowerShell window and type `node -v`. It should show `v22.` followed by numbers.

**What to do if it goes wrong**

- `node` is not recognised: close every PowerShell window and open a new one. If it is still not found, restart the PC.
- It shows another version (for example `v20` or `v24`): uninstall Node.js in *Settings > Apps*, then install the 22 LTS version.

## Step 2: Install the database (MariaDB)

DineTill keeps its data in a **MariaDB** database on this PC. MariaDB is what DineTill is developed and tested with. Use **a current MariaDB LTS release** (long-term support, for example 11.4 or 10.11).

1. Open <https://mariadb.org/download/>, choose the newest **LTS** version, **MS Windows (64-bit)**, package **MSI**, and download it.
2. Run the installer and click **Next**. Keep the default features.
3. On the **User settings** page:
   - Tick **Modify password for database user 'root'** and choose a strong **root password**. Write it down. This is the database's master password; DineTill itself will use a separate account (step 3).
   - Leave **Enable access from remote machines for 'root' user** UNTICKED.
   - Tick **Use UTF8 as default server's character set**.
4. On the **Default instance properties** page: keep **Install as service** with the service name **MariaDB**, keep port **3306**, and leave **Enable networking** on. Do not open the firewall for it.
5. Click **Install**, then **Finish**.
6. Make MariaDB listen on this PC only: open Notepad **as administrator**, open `C:\Program Files\MariaDB 11.4\data\my.ini` (your version number may differ), add the line `bind-address=127.0.0.1` under `[mysqld]`, save, and restart the **MariaDB** service (press **Win+R**, type `services.msc`, right-click **MariaDB** > **Restart**).

The database programs are in `C:\Program Files\MariaDB 11.4\bin` (with your version number). You need this folder for the backup in step 9.

> [!NOTE]
> **Other databases.** XAMPP's MariaDB 10.4 works but no longer gets security fixes; use it only if it is already installed, with a root password and without `skip-grant-tables` ([DEPLOYMENT.md](DEPLOYMENT.md#which-database)). MySQL 8.4 is an **untested** alternative with extra settings, described in the same section.

> [!WARNING]
> If this PC was used for development, make sure no `my.ini` contains a line `skip-grant-tables`: with it anyone can read and change every database. Step 5 checks this for you (it also tries a live login that a correctly secured database refuses).

**What to do if it goes wrong**

- The installer complains about a missing "Visual C++ Redistributable": install it from the link it shows and run the installer again.
- Port 3306 is already in use: another database (often an old XAMPP or MySQL) is running. Stop or uninstall it, or ask your technician.
- MariaDB does not start: see [TROUBLESHOOTING.md](TROUBLESHOOTING.md#the-database-will-not-start).

## Step 3: Create the database and its user

DineTill needs one empty database and its own database user **with a password**. Never let the app use `root`.

1. Open the SQL prompt: in the Start menu open the **MariaDB 11.4 (x64)** folder (your version) and click **MySQL Client** (called **MariaDB Client** in some versions), then type the root password. Or, in PowerShell: `& "C:\Program Files\MariaDB 11.4\bin\mariadb.exe" -u root -p`. (XAMPP: Control Panel > **Shell**, then `mysql -u root -p`.)
2. Paste these lines, replacing `CHOOSE-A-STRONG-PASSWORD` with a new password (letters and numbers are easiest; avoid quotes and spaces). Write it down.

   ```sql
   CREATE DATABASE dinetill CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'dinetill'@'localhost' IDENTIFIED BY 'CHOOSE-A-STRONG-PASSWORD';
   CREATE USER 'dinetill'@'127.0.0.1' IDENTIFIED BY 'CHOOSE-A-STRONG-PASSWORD';
   GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, INDEX, REFERENCES,
         CREATE TEMPORARY TABLES, LOCK TABLES, SHOW VIEW, TRIGGER
     ON dinetill.* TO 'dinetill'@'localhost', 'dinetill'@'127.0.0.1';
   FLUSH PRIVILEGES;
   ```

3. Type `exit` to leave.

The user can only touch the `dinetill` database. It can create and change tables because the installer and updates set them up (`prisma migrate deploy`), and it can make backups. Why each right is needed: [DEPLOYMENT.md](DEPLOYMENT.md#secure-database-setup).

**What to do if it goes wrong**

- `ERROR 1007 ... database exists`: the database is already there (for example from an earlier try). If it is empty or a test, that is fine; continue with the `CREATE USER` lines.
- `ERROR 1396 ... CREATE USER failed`: the user already exists. Set a new password instead: `ALTER USER 'dinetill'@'localhost' IDENTIFIED BY '...';` (and the same for `'dinetill'@'127.0.0.1'`).
- `Access denied for user 'root'`: the root password is wrong.

## Step 4: Put the DineTill files on the PC

1. Create the folder `C:\DineTill`.
2. Get the files into `C:\DineTill\POS`:
   - **From a release zip** (most shops): right-click the zip > **Extract All...** and extract so that `C:\DineTill\POS\package.json` exists (not `C:\DineTill\POS\dinetill-pos-1.0.0\package.json`; move the files up if needed).
   - **With git** (your technician): `git clone <repository address> C:\DineTill\POS`.
3. Lock the folder so that only Windows, Administrators and your own account can read or change it. The cashier's account does not need it: the till uses DineTill through the browser. Sign in as the owner, open **PowerShell (Admin)** and run:

   ```powershell
   $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
   icacls C:\DineTill /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" /grant:r "*S-1-5-32-544:(OI)(CI)F" /grant:r "*$($me):(OI)(CI)F"
   ```

   (`S-1-5-18` is Windows itself, `S-1-5-32-544` the Administrators group, `$me` your own account.) The installer additionally locks the settings file `.env` the same way.

**What to do if it goes wrong**

- If the owner's Windows account is not an administrator and "PowerShell (Admin)" asks for another account's password, `$me` would be that other account. Run the first line in a normal PowerShell, note the `S-1-5-...` value it shows when you type `$me`, and use that value instead of `$($me)` in the admin window.
- You extracted to the wrong place: just move the folder; nothing is installed yet.

## Step 5: Run the installer

The installer checks everything, creates the settings file `.env` (with a new secret key), installs the program packages, creates the tables, creates your owner account and builds the app.

1. Open a normal **PowerShell** (not Admin) as the owner and run:

   ```powershell
   cd C:\DineTill\POS
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\install.ps1
   ```

2. Answer the questions:
   - **Database server / Port / Database name / Database user**: press Enter to keep `127.0.0.1`, `3306`, `dinetill`, `dinetill`.
   - **Database password**: the `dinetill` password from step 3 (nothing appears while you type).
   - **Owner username**: for example `owner` (3 to 32 lowercase letters, numbers, dot, dash or underscore).
   - **Owner password**: a temporary password, at least 8 characters, typed twice. You will change it at the first sign-in.
3. Wait. Installing packages and building take several minutes. The installer ends with **Installation finished.**

Want to see what it would do first? Add `-DryRun` to the command: it prints every step and changes nothing.

> [!NOTE]
> `.env` holds the database password and the secret key. The installer makes it readable only by Windows, Administrators and your account (on every run). Do not email it or copy it to a USB stick. The owner password is **not** stored anywhere; it is only used once to create your account. When you run the installer again later, it notices that an owner exists and does not ask for one.

**What to do if it goes wrong**

The installer stops at the first problem and says which step failed. Fix it and run the same command again: every step is safe to repeat, and an existing `.env` is never overwritten.

| Message | What to do |
| --- | --- |
| `Node.js was not found` / `too old` | Step 1. |
| `The database does not answer on 127.0.0.1:3306` | Start the database: **Win+R** > `services.msc` > **MariaDB** > Start (XAMPP: Control Panel > MySQL > Start). |
| `root WITHOUT a password` / `has no password` | Use the `dinetill` user from step 3. To change the answers, delete `C:\DineTill\POS\.env` and run the installer again. |
| `Preflight found problems` | Read the `[FAIL]` lines above it; each says what to fix (for example `skip-grant-tables`, or a database that accepts `root` without a password). |
| `icacls failed` | The folder permissions of step 4 are not right for your account; repeat step 4 signed in as the owner. |
| `npm ci` failed | Check the internet connection and run again. Antivirus software sometimes locks files: run again once more. |
| `db:deploy` failed with `Access denied` | The database password in `.env` is wrong, or the `GRANT` in step 3 was skipped. |
| `db:seed:prod` failed: `Refusing to seed: demo account(s) ...` | The database has demo accounts from development still active. Use a fresh, empty database (step 3). |
| `build` failed | Run again. If it fails twice, send the last 50 lines of the window to your technician. |

## Step 6: Start DineTill and sign in

1. Start the app (in a normal PowerShell):

   ```powershell
   cd C:\DineTill\POS
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\start.ps1
   ```

   Leave this window open for now. (Step 7 makes DineTill start by itself, without a window.)
2. Open **Chrome** or **Edge** and go to <http://localhost:3000>.
3. Sign in with your owner username and the temporary password.
4. DineTill asks you to **choose a new password**. Choose a strong one that only you know. After saving, sign in again with the new password.
5. Go to **Settings** and fill in the shop name, address, phone, tax and receipt options, and upload your logo if you want it printed on receipts. Then set up what the till needs: **Categories**, **Products** and **Add-ons** for the menu, **Tables** for the dining room, and **Daily cash > Tills** if you have more than one cash drawer. Then **Employees** to create accounts for your manager, cashiers and kitchen (each person gets their own account) and **Roles** if you want to adjust what each role may do.

**What to do if it goes wrong**

- The page does not open: look at the start window. `No build found` means step 5 did not finish. `Port 3000 is used by another program` means another program uses the port: close it, or set `PORT="3001"` in `.env` and use <http://localhost:3001>.
- "Too many attempts. Try again in 15 minutes.": five wrong passwords lock the account for 15 minutes. Wait, then try again.
- You forgot the temporary password before changing it: see [OPERATIONS.md](OPERATIONS.md#a-password-is-forgotten).

## Step 7: Start automatically with Windows

Close the start window from step 6 (this stops the app), then, in a normal PowerShell as the owner:

```powershell
cd C:\DineTill\POS
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\install-service-task.ps1 -StartNow
```

This creates the Windows task **DineTill POS Server**. It starts DineTill hidden when Windows starts (within 5 minutes, even before anyone signs in) and restarts it within 5 minutes if it ever stops. No window is shown, so nobody can close it by accident.

Check it after a minute:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\status.ps1
```

The first lines should say **Health OK**.

**What to do if it goes wrong**

- `Access is denied` when registering: run the same command once from **PowerShell (Admin)** while signed in as the owner. The task still runs as your account, without administrator rights.
- Status says the app does not answer: wait 2 minutes and check again, then look at the end of `C:\DineTill\POS\logs\web.log`.
- To stop DineTill (and keep it stopped): `scripts\deploy\stop.ps1 -KeepStopped`. To remove the task: `scripts\deploy\uninstall-service-task.ps1`.

## Step 8: Receipt printer

DineTill prints through the browser, so any printer that works in Windows works with DineTill.

1. Install the printer in Windows with the maker's driver. It must appear in *Settings > Bluetooth & devices > Printers & scanners*. Print a Windows test page from there.
2. In the driver's **Printing preferences**, choose the paper width (58 or 80 mm). If the driver offers it, also switch on *cut paper* and *open cash drawer* there: DineTill cannot do those itself.
3. Make it the **default printer** in Windows.
4. In DineTill open **Printers**, click **Add printer** (or edit the existing one), set the same paper width, and switch on **Default receipt printer** and **Auto-print after payment** as you like.
5. Click **Test print**. In the print window choose the receipt printer, set *Margins* to **None** and switch off *Headers and footers*. The browser remembers this.

**Print without the print window (optional).** Close Chrome completely, then start it from a shortcut whose target ends with `--kiosk-printing`, for example:

```text
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing http://localhost:3000
```

Chrome then prints straight to the Windows default printer.

**What to do if it goes wrong**

- Nothing comes out: print a Windows test page first. If that fails too, the problem is the printer or its driver.
- The text is cut off or too small: the paper width in **Printers** and in the Windows driver must be the same.

## Step 9: Daily backup

A backup is a zip with the whole database and the uploaded pictures and receipts. Set it up now, not later.

1. Create the backup folder on the second disk or USB drive and lock it like the DineTill folder (a backup contains all the shop's data). In **PowerShell (Admin)**, signed in as the owner:

   ```powershell
   New-Item -ItemType Directory -Force D:\DineTill\Backups
   $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
   icacls D:\DineTill\Backups /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" /grant:r "*S-1-5-32-544:(OI)(CI)F" /grant:r "*$($me):(OI)(CI)F"
   ```

2. In DineTill open **Settings > Backup**: enter that folder, the time (for example `02:00`, when the PC is on but the shop is closed) and how many days to keep (for example 30). Save.
3. In a normal PowerShell as the owner run (with the same values; `-MysqlBin` is the MariaDB `bin` folder from step 2):

   ```powershell
   cd C:\DineTill\POS
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup\install-backup-task.ps1 -BackupFolder D:\DineTill\Backups -Time 02:00 -KeepDays 30 -MysqlBin "C:\Program Files\MariaDB 11.4\bin"
   Start-ScheduledTask -TaskName 'DineTill POS Backup'
   ```

   For XAMPP leave out `-MysqlBin` (it defaults to `C:\xampp\mysql\bin`).
4. After a minute, check that a file `dinetill-YYYYMMDD-HHMM.zip` appeared in the folder and that **Settings > Backup** shows it.
5. Once a week copy the newest zip somewhere else (another building, or cloud storage you trust). A fire or theft takes the PC and the USB drive together.

Details, and how to restore: [scripts/backup/restore.md](../scripts/backup/restore.md). Practise a restore once (the **restore drill** in [DEPLOYMENT.md](DEPLOYMENT.md#restore-drill)).

**What to do if it goes wrong**

- No zip appears: open `backup.log` in the backup folder. `mysqldump / mariadb-dump not found` means the `-MysqlBin` folder is wrong; `Access denied` means the database password in `.env` is wrong.
- `running scripts is disabled on this system`: you started a script without `powershell -NoProfile -ExecutionPolicy Bypass -File`; use the command exactly as shown.
- `Access is denied` when registering the task: run the command once from PowerShell (Admin) as the owner.

## Step 10: Tablets and other PCs

Other devices on the shop's network (a manager's laptop, a tablet for orders) can use DineTill in their browser at `http://<till PC name>:3000`, for example `http://SHOP-PC:3000`. Find the name under *Settings > System > About > Device name*, or use the PC's IP address from `ipconfig`.

For a kitchen screen, open the same address on a tablet in the kitchen and sign in with an account that has the **Kitchen** role: it opens the kitchen display and nothing else.

1. Make sure the shop Wi-Fi is set to **Private** on the till PC (*Settings > Network & internet > Wi-Fi/Ethernet > Network profile type > Private*).
2. Allow the app through the firewall, once, in **PowerShell (Admin)**:

   ```powershell
   New-NetFirewallRule -DisplayName 'DineTill POS' -Direction Inbound -Protocol TCP -LocalPort 3000 -Profile Private -Action Allow
   ```

3. Open `http://SHOP-PC:3000` on the tablet and sign in.

> [!CAUTION]
> - Only allow the **Private** profile, and protect the shop Wi-Fi with a strong WPA2/WPA3 password. Customers should use a separate guest Wi-Fi.
> - **Never** open port 3306 (the database) in the firewall, and never forward any port on the internet router to this PC.
> - Receipts print on the device that is being used: a tablet needs its own printer set up.

To keep DineTill on this PC only, set `BIND_ADDRESS="127.0.0.1"` (the only other supported value is `0.0.0.0`, the default) in `.env` and restart (`scripts\deploy\stop.ps1`, then `scripts\deploy\start.ps1`, or wait for the task).

**What to do if it goes wrong**

- The tablet cannot open the page: check that it is on the same Wi-Fi, try the IP address instead of the name, and check that the network profile is **Private**.

## Step 11 (optional): HTTPS

On a closed shop network plain `http://` is acceptable. If DineTill must be reached over the internet or an untrusted network, it **must** use HTTPS through a reverse proxy. This is a job for a technician: see [DEPLOYMENT.md](DEPLOYMENT.md#https-with-a-reverse-proxy).

## Step 12: Final check

Run the safety check. It changes nothing; every line should be `[OK]` (a few `[WARN]` lines are acceptable if you understand them):

```powershell
cd C:\DineTill\POS
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\preflight.ps1
```

Then go through this list:

- [ ] You signed in as the owner and changed the temporary password.
- [ ] Every employee has their own account; nobody shares passwords.
- [ ] A test order was placed, paid in cash, and the receipt printed.
- [ ] **DineTill POS Server** and **DineTill POS Backup** appear in `status.ps1`.
- [ ] The first backup zip exists and you copied one off the PC.
- [ ] You restarted the PC once and DineTill came back by itself (within 5 minutes).

Day-to-day use is in [OPERATIONS.md](OPERATIONS.md). Problems: [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
