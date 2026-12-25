# Running the shop with Momobucks

Everyday tasks for the owner and managers: what to check every day, week and month, how to close a shift, the month-end reports, and what to do when something breaks. Installation is in [INSTALLATION.md](INSTALLATION.md); deeper technical fixes are in [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## Checklists

### Every day

**Opening**

- [ ] Switch on the till PC and the receipt printer. Momobucks starts by itself within 5 minutes.
- [ ] Sign in to Windows with the till account, open the browser at <http://localhost:3000> and sign in to Momobucks.
- [ ] On the POS screen the printer chip is green (not **Bridge offline**). If not: [The printer or the print bridge is down](#the-printer-or-the-print-bridge-is-down).
- [ ] Each cashier opens their shift: **Open shift**, choose the register, enter the **Opening cash** actually in the drawer.

**During the day**

- [ ] Every person uses their own Momobucks account. Never share passwords.
- [ ] Refunds and large discounts are done by a manager (signed in with their own account).
- [ ] Cash taken out of or put into the drawer is recorded with **Cash in / out** (for example change brought from the bank, or cash paid to a supplier).

**Closing**

- [ ] Finish or cancel every open order (unpaid orders are listed when the shift is closed).
- [ ] Each cashier closes their shift ([Closing a shift](#closing-a-shift)).
- [ ] Glance at the **Dashboard**: today's sales, orders and momo pieces look right.
- [ ] Leave the PC **on** (or asleep is not enough: switched on) at the backup time if you can. If you switch it off, the backup runs as soon as the PC is on again.

### Every week

- [ ] Copy the newest backup zip from the backup folder (for example `D:\Momobucks\Backups`) to a second place outside the shop (another building or trusted cloud storage). **Settings > Backup** shows the newest backup and its time.
- [ ] Run the status check (PowerShell, as the owner):

  ```powershell
  cd C:\Momobucks\POS
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\status.ps1 -BackupFolder D:\Momobucks\Backups
  ```

  It should say **Health OK**, show the three tasks, and a backup less than a day old.
- [ ] **Inventory**: look at low-stock items and record purchases and wastage that were missed.
- [ ] **Audit Log**: look through refunds, cancelled orders, discount overrides and price changes. Ask about anything you do not recognise.
- [ ] Install Windows updates and restart the PC **after closing time**, then check that Momobucks came back (status check above).

### Every month

- [ ] Month-end reports ([Month-end reports](#month-end-reports)).
- [ ] Stock count: count the ingredients and record it in **Inventory**, so the stock and cost figures stay true.
- [ ] **Employees**: deactivate accounts of people who left; check each person's role.
- [ ] Check free disk space on the PC and the backup drive (at least 5 GB free).
- [ ] Optional, once or twice a year: list leftover upload files with `npm run uploads:cleanup` (a dry run: it only lists files no product, category or expense uses and that are over 7 days old). Add `-- --apply` to delete them, after a fresh backup.
- [ ] Every three months: the **restore drill** in [DEPLOYMENT.md](DEPLOYMENT.md#restore-drill), so you know the backups really work.

## Closing a shift

**Cashier**

1. Finish or cancel your open orders.
2. On the POS screen click **Close shift**.
3. Count the cash in the drawer and enter it as **Counted cash**. Add a **Note** if something unusual happened.
4. Confirm. The shift is closed and the shift report can be printed.

**Manager** (permission *register.manage*)

- **Cash Register** shows every register and shift. Open a shift to see its opening cash, cash sales, cash in/out, the expected cash and the difference with the counted cash.
- A manager can close a shift that a cashier forgot to close (for example the next morning), with the counted cash.
- Look into every difference: re-count, check **Cash in / out** entries and refunds paid in cash.

**What to do if it goes wrong**

- **Open orders block or warn**: each unpaid order is listed. Take payment or cancel it (cancelling needs the *orders.cancel* permission), then close the shift again.
- **Big difference between counted and expected cash**: count again; check whether a cash payment was entered as card (or the reverse), and whether cash in/out was recorded. Record the explanation in the note. Differences stay in the shift report; they are not hidden.
- **The cashier went home without closing**: a manager closes it from **Cash Register**.

## Month-end reports

Open **Reports**, choose the report, set the period to **Last month** (or a custom range), and use the export buttons for **Excel**, **CSV** or **PDF**.

| Report | What it tells you | Who can see it (default roles) |
| --- | --- | --- |
| Monthly sales / Daily sales | Orders, gross and net sales, discounts, tax, refunds, average order, momo pieces | Super Admin, Manager |
| Momo Sales Report | Momo pieces and revenue per product and variant | Super Admin, Manager |
| Product sales / Category sales | What sells, what does not | Super Admin, Manager |
| Payment methods | Cash vs card vs mobile payments; compare with the bank and mobile wallet statements | Super Admin, Manager |
| Cash register | Every shift: expected vs counted cash | Super Admin, Manager |
| Expenses | Expenses by category | Super Admin, Manager |
| Refunds & cancellations | Who refunded or cancelled what, and why | Super Admin, Manager |
| Inventory / Stock wastage | Stock value and losses | Super Admin, Manager |
| Employee sales | Sales per cashier | Super Admin, Manager |
| Profit & loss | Net sales minus cost of goods, wastage and expenses | Super Admin only (*reports.financial*) |

Suggested routine: export **Profit & loss**, **Monthly sales**, **Payment methods**, **Expenses** and **Cash register** for last month as Excel, and keep them in one folder per month (also for your accountant).

**What to do if it goes wrong**

- **"The export is too large"**: PDF is limited to 5 000 rows and any export to 50 000 rows. Choose Excel or CSV, or a shorter period.
- **Numbers look wrong**: check that last month's shifts are closed and the purchases, expenses and stock counts are entered; then run the report again. Reports use Bangladesh time (Asia/Dhaka) for days.
- **A report is missing from the list**: your role does not include its permission. The owner can change roles in **Roles**.

## The printer or the print bridge is down

Payments always work: a failed print never loses the sale. You can reprint the receipt later from **My sales** on the POS or from **Orders**.

1. Look at the printer: power on, paper loaded, cover closed, cable or Bluetooth connected. Switch it off and on.
2. Open <http://127.0.0.1:17777/health> in the browser **on the till PC**.
   - It shows `"ok":true`: the bridge runs. The problem is the printer or its settings: press **Test print** in **Printers** and read the message (for example *is offline*, *out of paper*, *not found*). The [print bridge troubleshooting table](../apps/print-bridge/README.md#troubleshooting) explains each message.
   - It does not load: the bridge is not running. Start it: open PowerShell and run `Start-ScheduledTask "Momobucks Print Bridge"`, wait 10 seconds and reload. (It also restarts by itself within 5 minutes.)
3. Until it is fixed: if the printer has **Use browser printing if it fails** switched on, receipts open the browser's print dialog instead. Choose the receipt printer there.
4. If the chip says **Wrong token**, the token in **Printers** does not match the bridge (for example after the bridge was reinstalled for another Windows account). Copy it again ([INSTALLATION.md, step 8](INSTALLATION.md#step-8-receipt-printer-and-print-bridge)).

**What to do if it goes wrong**

- The bridge does not start at all: see [TROUBLESHOOTING.md](TROUBLESHOOTING.md#the-print-bridge-does-not-start).
- Garbage characters on the paper: the Windows driver is changing the data. Use the maker's ESC/POS driver or *Generic / Text Only*.

## A password is forgotten

**An employee forgot their password**

1. A manager or the owner opens **Employees**, finds the person and clicks **Reset password** (the key icon).
2. Choose a temporary password and tell it to the employee in person.
3. The employee signs in with it; Momobucks then makes them choose a new password before they can do anything else.

Resetting a password signs that person out everywhere immediately.

**"Too many attempts. Try again in 15 minutes."** - after five wrong passwords the account is locked for 15 minutes. Wait, then try again. (If Momobucks runs behind a reverse proxy with `TRUST_PROXY=true`, many wrong attempts from one device also block wrong attempts from that device for a while.)

**The owner forgot their password**

- If there is a second Super Admin account, that person resets the owner's password as above.
- If the owner is the only Super Admin, a technician resets it on the till PC:
  1. In PowerShell (as the owner), create a password hash for a temporary password. The password is typed hidden and handed to Node.js in memory, so it does not appear on screen, in the command history or in the process list:

     ```powershell
     cd C:\Momobucks\POS\apps\web
     $secure = Read-Host 'Temporary password' -AsSecureString
     $env:MB_TEMP_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
     node -e "console.log(require('bcryptjs').hashSync(process.env.MB_TEMP_PASSWORD, 12))"
     Remove-Item Env:MB_TEMP_PASSWORD
     ```

     It prints a hash starting with `$2b$12$`. Close the window afterwards.
  2. Open the SQL prompt as root (MariaDB: Start menu > MariaDB folder > **MySQL Client**, or `mariadb.exe -u root -p` in its `bin` folder) and run, pasting the hash between the quotes and using the owner's username:

     ```sql
     UPDATE momobucks.`User`
        SET passwordHash = 'PASTE-THE-HASH-HERE', mustChangePassword = 1,
            sessionVersion = sessionVersion + 1, failedLoginCount = 0, lockedUntil = NULL
      WHERE username = 'owner';
     ```

  3. Sign in with the temporary password; Momobucks asks for a new one.

> [!TIP]
> Create a second Super Admin account for a trusted person (or a sealed envelope with the password in a safe), so a forgotten owner password never needs a technician.

## Someone leaves the shop

1. **Employees** > the person > deactivate their account. They are signed out immediately and cannot sign in again. Their past sales stay in the reports.
2. If they knew the Windows password of the till account, change it.

## Adding branches later

Momobucks is installed for **one shop** today. The database already stores a branch for every order, shift, stock item and user, so a second branch does not need a new system, but it is a planned project with a technician, not a setting:

1. The database moves from the till PC to a central server that both shops can reach securely (HTTPS and a VPN or a hosted server). Backups then run on that server.
2. The technician creates the new branch with its settings, registers, printers and user accounts (there is no screen for this yet), and each shop's till opens the central address.
3. Reports and data stay per branch: each user sees their own branch.

Do **not** install a second independent copy in the new shop with the plan of merging later: two databases cannot be merged automatically.

## Updating Momobucks

When your technician gives you a new version, the update is one command that first makes a backup. See [DEPLOYMENT.md, Updating](DEPLOYMENT.md#updating). Do it after closing time.
