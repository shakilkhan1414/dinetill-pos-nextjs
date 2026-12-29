# Running the shop with DineTill

Everyday tasks for the owner and managers: what to check every day, week and month, how to close the day, the month-end reports, and what to do when something breaks. Installation is in [INSTALLATION.md](INSTALLATION.md); deeper technical fixes are in [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## Checklists

### Every day

**Opening**

- [ ] Switch on the till PC and the receipt printer. DineTill starts by itself within 5 minutes.
- [ ] Sign in to Windows with the till account, open the browser at <http://localhost:3000> and sign in to DineTill.
- [ ] The receipt printer has paper. If it does not print: [The printer does not print](#the-printer-does-not-print).
- [ ] Each cashier starts their day at the till: choose the till, count the drawer and enter the **Opening cash**.
- [ ] The kitchen screen is on and shows the **Kitchen** page.

**During the day**

- [ ] Every person uses their own DineTill account. Never share passwords.
- [ ] Refunds and large discounts are done by a manager (signed in with their own account).
- [ ] Cash taken out of or put into the drawer is recorded with **Cash in / out** (for example change brought from the bank).

**Closing**

- [ ] Finish or cancel every open order.
- [ ] Each cashier ends their day ([Closing the day](#closing-the-day)).
- [ ] Glance at the **Dashboard**: today's sales, orders and pieces look right.
- [ ] Leave the PC **on** (or asleep is not enough: switched on) at the backup time if you can. If you switch it off, the backup runs as soon as the PC is on again.

### Every week

- [ ] Copy the newest backup zip from the backup folder (for example `D:\DineTill\Backups`) to a second place outside the shop (another building or trusted cloud storage). **Settings > Backup** shows the newest backup and its time.
- [ ] Run the status check (PowerShell, as the owner):

  ```powershell
  cd C:\DineTill\POS
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\status.ps1 -BackupFolder D:\DineTill\Backups
  ```

  It should say **Health OK**, show the three tasks, and a backup less than a day old.
- [ ] **Stock**: look at the low-stock items, count them and correct what is wrong. Record missed ingredient buys under **Purchases**.
- [ ] **Orders**: look through refunds, cancelled orders and large discounts. Ask about anything you do not recognise.
- [ ] Install Windows updates and restart the PC **after closing time**, then check that DineTill came back (status check above).

### Every month

- [ ] Month-end reports ([Month-end reports](#month-end-reports)).
- [ ] **Employees**: deactivate accounts of people who left; check each person's role.
- [ ] Check free disk space on the PC and the backup drive (at least 5 GB free).
- [ ] Optional, once or twice a year: list leftover upload files with `npm run uploads:cleanup` (a dry run: it only lists files no product, category or expense uses and that are over 7 days old). Add `-- --apply` to delete them, after a fresh backup.
- [ ] Every three months: the **restore drill** in [DEPLOYMENT.md](DEPLOYMENT.md#restore-drill), so you know the backups really work.

## Closing the day

**Cashier**

1. Finish or cancel your open orders.
2. At the till open the menu at the top right and choose **End day**.
3. Count the cash in the drawer and enter it (you can count by notes). Add a **Note** if something unusual happened.
4. Confirm. The closing report can be printed.

**Manager** (permission *Run the tills*)

- **Daily cash** shows every day and till. Open one to see its opening cash, cash sales, cash in and out, the expected cash and the difference with the count.
- A manager can end a day a cashier forgot (for example the next morning), and correct a wrong count afterwards with a reason.
- **Daily cash > Tills** adds, renames and switches off tills.

**What to do if it goes wrong**

- **Big difference between counted and expected cash**: count again; check whether a cash payment was entered as card (or the reverse), and whether cash in or out was recorded. Record the explanation in the note. Differences stay in the report; they are not hidden.
- **The cashier went home without ending the day**: a manager ends it from **Daily cash**.

## Stock

Open **Stock**, choose **Count an item** and pick a product size (drinks, packed items). From then on DineTill lowers its stock with each order and warns you when it runs low. At zero the till shows it as sold out.

- Change an item's stock with **Delivery** when goods arrive, **Count** after counting the shelf, or **Waste** for broken or expired items. Every change is kept in the item's history.
- Cancelling an unpaid order puts the items back. A refund does not: if the item can be sold again, correct the count by hand.
- DineTill counts finished items, not ingredients. Record ingredients under **Purchases**.

## Month-end reports

Open **Reports**, choose the report, set the period to **Last month** (or a custom range), and use the export buttons for **Excel**, **CSV** or **PDF**.

| Report | What it tells you | Who can see it (default roles) |
| --- | --- | --- |
| Daily, weekly, monthly and yearly sales | Orders, gross and net sales, discounts, tax, refunds, average order | Super Admin, Manager |
| Item sales | Pieces sold and revenue per product and size | Super Admin, Manager |
| Product sales / Category sales | What sells, what does not | Super Admin, Manager |
| Payment methods | Cash, card and mobile payments; compare with the bank and mobile wallet statements | Super Admin, Manager |
| Cash register | Every day at the till: expected and counted cash | Super Admin, Manager |
| Purchases | Ingredients bought, with totals per item | Super Admin, Manager |
| Expenses | Expenses by category | Super Admin, Manager |
| Refunds & cancellations | Who refunded or cancelled what, and why | Super Admin, Manager |
| Employee sales | Sales per cashier | Super Admin, Manager |
| Profit & loss | Net sales minus cost of goods, purchases and expenses | Super Admin only (*Financial reports*) |

> [!IMPORTANT]
> Profit subtracts both the **cost price** of what you sold and your **purchases**. If you record ingredient purchases, leave the cost price of cooked items at 0 (or the other way round), or the same food is counted twice.

Suggested routine: export **Profit & loss**, **Monthly sales**, **Payment methods**, **Expenses** and **Cash register** for last month as Excel, and keep them in one folder per month (also for your accountant).

**What to do if it goes wrong**

- **"The export is too large"**: PDF is limited to 5 000 rows and any export to 50 000 rows. Choose Excel or CSV, or a shorter period.
- **Numbers look wrong**: check that last month's till days are ended and the purchases and expenses are entered; then run the report again. Reports use Bangladesh time (Asia/Dhaka) for days.
- **A report is missing from the list**: your role does not include its permission. The owner can change roles in **Roles**.

## The printer does not print

Payments always work: a failed print never loses the sale. You can reprint the receipt later from **My sales today** at the till or from **Orders**.

1. Look at the printer: power on, paper loaded, cover closed, cable or Bluetooth connected. Switch it off and on.
2. In Windows open *Settings > Bluetooth & devices > Printers & scanners*, choose the printer and print a **test page**. If that fails, the problem is the printer or its driver: open its print queue, cancel stuck jobs and try again.
3. If the Windows test page prints, press **Test print** in DineTill under **Printers** and check that the right printer is chosen in the print window.
4. Wrong size or cut-off text: see [INSTALLATION.md, step 8](INSTALLATION.md#step-8-receipt-printer).

## A password is forgotten

**An employee forgot their password**

1. A manager or the owner opens **Employees**, finds the person and clicks **Reset password** (the key icon).
2. Choose a temporary password and tell it to the employee in person.
3. The employee signs in with it; DineTill then makes them choose a new password before they can do anything else.

Resetting a password signs that person out everywhere immediately.

**"Too many attempts. Try again in 15 minutes."** - after five wrong passwords the account is locked for 15 minutes. Wait, then try again. (If DineTill runs behind a reverse proxy with `TRUST_PROXY=true`, many wrong attempts from one device also block wrong attempts from that device for a while.)

**The owner forgot their password**

- If there is a second Super Admin account, that person resets the owner's password as above.
- If the owner is the only Super Admin, a technician resets it on the till PC:
  1. In PowerShell (as the owner), create a password hash for a temporary password. The password is typed hidden and handed to Node.js in memory, so it does not appear on screen, in the command history or in the process list:

     ```powershell
     cd C:\DineTill\POS
     $secure = Read-Host 'Temporary password' -AsSecureString
     $env:MB_TEMP_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
     node -e "console.log(require('@node-rs/bcrypt').hashSync(process.env.MB_TEMP_PASSWORD, { cost: 12 }))"
     Remove-Item Env:MB_TEMP_PASSWORD
     ```

     It prints a hash starting with `$2b$12$`. Close the window afterwards.
  2. Open the SQL prompt as root (MariaDB: Start menu > MariaDB folder > **MySQL Client**, or `mariadb.exe -u root -p` in its `bin` folder) and run, pasting the hash between the quotes and using the owner's username:

     ```sql
     UPDATE dinetill.`User`
        SET passwordHash = 'PASTE-THE-HASH-HERE', mustChangePassword = 1,
            sessionVersion = sessionVersion + 1, failedLoginCount = 0, lockedUntil = NULL
      WHERE username = 'owner';
     ```

  3. Sign in with the temporary password; DineTill asks for a new one.

> [!TIP]
> Create a second Super Admin account for a trusted person (or a sealed envelope with the password in a safe), so a forgotten owner password never needs a technician.

## Someone leaves the shop

1. **Employees** > the person > deactivate their account. They are signed out immediately and cannot sign in again. Their past sales stay in the reports.
2. If they knew the Windows password of the till account, change it.

## Adding branches later

DineTill is installed for **one shop** today. The database already stores a branch for every order, till day and user, so a second branch does not need a new system, but it is a planned project with a technician, not a setting:

1. The database moves from the till PC to a central server that both shops can reach securely (HTTPS and a VPN or a hosted server). Backups then run on that server.
2. The technician creates the new branch with its settings, tills, printers and user accounts (there is no screen for this yet), and each shop's till opens the central address.
3. Reports and data stay per branch: each user sees their own branch.

Do **not** install a second independent copy in the new shop with the plan of merging later: two databases cannot be merged automatically.

## Updating DineTill

When your technician gives you a new version, the update is one command that first makes a backup. See [DEPLOYMENT.md, Updating](DEPLOYMENT.md#updating). Do it after closing time.
