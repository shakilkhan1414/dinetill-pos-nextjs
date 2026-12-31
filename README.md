<div align="center">

<img src=".github/assets/banner.svg" width="100%" alt="DineTill: point of sale and back office for restaurants, cafes and shops"/>

<br/>

<img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 16"/>
<img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19"/>
<img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5"/>
<img src="https://img.shields.io/badge/Prisma-7-2D3748?style=flat-square&logo=prisma&logoColor=white" alt="Prisma 7"/>
<img src="https://img.shields.io/badge/MariaDB-MySQL%20compatible-003545?style=flat-square&logo=mariadb&logoColor=white" alt="MariaDB"/>
<img src="https://img.shields.io/badge/Auth.js-v5-8b5cf6?style=flat-square" alt="Auth.js v5"/>
<img src="https://img.shields.io/badge/MUI-9-007FFF?style=flat-square&logo=mui&logoColor=white" alt="MUI 9"/>
<img src="https://img.shields.io/badge/Zod-4-3E67B1?style=flat-square&logo=zod&logoColor=white" alt="Zod 4"/>

</div>

**DineTill** is a point-of-sale and back-office system for restaurants, cafes and fast-food shops. It covers the whole day: a touch-friendly till, a kitchen display, stock, daily cash, purchases, employees and reports.

It runs on one Windows PC in the shop (the "till PC") with a local MariaDB database (MySQL-compatible). Tablets and other PCs on the shop network can use it in the browser.

<p align="center"><img src=".github/assets/screenshot-till.webp" width="100%" alt="DineTill till: menu on the left, a dine-in order on the right"/></p>

## ✨ Features

<table>
<tr><td valign="top" width="50%">

**🧾 Till**
- Dine-in with a **floor plan**, takeaway and delivery orders
- Sizes, add-ons and a note on any item
- One-tap charge and **split payments** (cash, card, mobile banking)
- Discount limits per cashier, and campaigns
- Open orders that stay unpaid until the customer pays

**👨‍🍳 Kitchen display**
- New, preparing and ready orders with their age, add-ons and notes, on any screen in the kitchen

**🖨️ Printing**
- Receipts, bills, refund slips and kitchen tickets through the browser, to any printer installed in Windows
- 58 mm, 80 mm or custom paper

</td><td valign="top" width="50%">

**📦 Back office**
- Orders and refunds, tables, customers
- Products with sizes and photos, categories, add-ons
- **Stock counts** with low-stock warnings
- Daily cash, expenses and purchases
- Employees, performance, roles and permissions
- Shop settings: tax, service charge, delivery charge, rounding, receipts

**📊 Reports**
- Sales, products, categories, payment methods, employees, refunds, purchases, expenses, cash, and profit and loss
- **Excel, CSV and PDF** export

**🛡️ Safety**
- Server-side permission checks on every action, and login lockout
- **Daily backups** with a restore guide
- Phone, tablet and desktop layouts, light and dark mode

</td></tr>
</table>

## 🏗️ Architecture

```mermaid
flowchart LR
  B[Browser<br/>till · kitchen · back office] -- server actions --> A[actions.ts<br/>permission + Zod check]
  B -- GET /api · /media --> R[route handlers<br/>exports · media · health]
  A --> S[src/server<br/>domain services]
  R --> S
  S --> P[Prisma 7<br/>transactions]
  P --> DB[(MariaDB)]
  T[Windows tasks<br/>PowerShell] --> BK[(Daily backups)]
  DB --> T
```

The rules that keep the money right:

- **Exact money:** decimal columns and `decimal.js`, never floats
- **Server prices win:** the till sends ids and quantities; the server re-reads prices, discounts, tax and charges and works out the total
- **Exactly once:** payments, refunds, expenses and cash movements carry an idempotency key, so a double tap never charges twice
- **Row locks:** money changes run in one transaction with `SELECT ... FOR UPDATE`, and deadlocks are retried
- **Orders are snapshots:** later menu or price changes never alter past sales

The full picture, with the data model and locking order, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## 📚 Documentation

| I want to ... | Read |
| --- | --- |
| Install on the shop PC (step by step) | [docs/INSTALLATION.md](docs/INSTALLATION.md) |
| Know the daily, weekly and monthly routine; close the day; month-end reports; reset a password | [docs/OPERATIONS.md](docs/OPERATIONS.md) |
| Fix a problem (app does not open, printer down, backup failed) | [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) |
| Secure the database, update, roll back, restore a backup, monitor (technician) | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Back up and restore by hand | [scripts/backup/restore.md](scripts/backup/restore.md) |
| Understand the code: layers, data rules, locking, printing, how to add things | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |

**Shop owners: start with [docs/INSTALLATION.md](docs/INSTALLATION.md).** The rest of this page is for developers.

## 📁 Repository layout

| Path | What |
| --- | --- |
| `src/app` | Pages, layouts, server actions and API routes (Next.js App Router) |
| `src/components` | React components shared by the pages |
| `src/server` | Server-only business logic: orders, payments, reports, settings |
| `src/lib` | Shared helpers: database client, sign-in, permissions, money, dates, receipts, printing |
| `src/theme`, `src/types` | Design tokens, MUI theme and type declarations |
| `prisma` | Database schema, migrations and seeds |
| `public` | Logo and other static files |
| `scripts` | Install, start, update and backup scripts for the shop PC (PowerShell 5.1), uploads clean-up |
| `docs` | Documentation (above) |

## 🚀 Development

> [!WARNING]
> This section sets up a **development** machine with demo accounts and an open local database. Never run a shop like this: production installs follow [docs/INSTALLATION.md](docs/INSTALLATION.md) (dedicated database user with a password, no demo users, `npm run db:seed:prod`).

### 1. Prerequisites (Windows)

- **Node.js 22 LTS** (<https://nodejs.org>, check with `node -v`).
- **XAMPP** with MariaDB 10.4 (the development database) from <https://www.apachefriends.org>, or a current MariaDB LTS.
- **Git**.

### 2. Databases

Start MySQL in the XAMPP Control Panel (it listens on `127.0.0.1:3306`) and create two empty databases (Prisma never creates or drops databases itself) with `utf8mb4` and `utf8mb4_unicode_ci`, using the names in `.env.example` (`DATABASE_URL`, `SHADOW_DATABASE_URL`), in the **Shell** or phpMyAdmin:

```sql
CREATE DATABASE IF NOT EXISTS <app_db>        CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS <app_db>_shadow CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

| Database | Used for |
| --- | --- |
| app database | The app's data |
| `…_shadow` | Scratch database for `prisma migrate dev` |

The development machine's XAMPP may run with `skip-grant-tables` and `root` without a password, which is why the example connection strings use `root`. That is acceptable only on an isolated development PC. The production setup is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#secure-database-setup).

> [!NOTE]
> **Table-name casing.** MySQL/MariaDB on Windows store table names in lowercase (`lower_case_table_names=1`). New migrations created with `prisma migrate dev` may contain lowercase names for existing tables: create them with `--create-only` and change the names to PascalCase, as the existing migrations do ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#add-a-database-migration)). A Linux server needs `lower_case_table_names=1` set before it is initialised.

### 3. Environment (`.env`)

```bash
cp .env.example .env
```

| Key | Purpose |
| --- | --- |
| `DATABASE_URL` | App database |
| `SHADOW_DATABASE_URL` | Shadow database for `prisma migrate dev` |
| `AUTH_SECRET` | Signs and encrypts session cookies. Ships empty on purpose (the app refuses to start without it): run `npx auth secret`. |

Optional keys (`AUTH_URL`, `TRUST_PROXY`, `UPLOAD_DIR`, `PORT`, `BIND_ADDRESS`) are described in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#environment-variables); production uses [.env.production.example](.env.production.example). Uploaded images live in `storage/uploads` (git-ignored, not in the database). Never commit `.env`.

### 4. Install, migrate, seed, run

```bash
npm install          # also runs prisma generate
npm run db:deploy    # applies all committed migrations (prisma migrate deploy)
npm run db:seed      # DEV seed: roles, demo users, branch, starter menu (refuses when NODE_ENV=production)
npm run dev          # http://localhost:3000
```

- `npm run db:migrate` (`prisma migrate dev`) is only for **creating** a migration after changing `prisma/schema.prisma`.
- Never run `npm run db:reset` against a database with real data: it drops every table.
- Production-like run: `npm run build`, then `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\start.ps1` (or `npm run start`).

### 5. Dev sign-in accounts

Created by `npm run db:seed` only (never by the production seed). The demo passwords are listed in `prisma/seed-data.ts`.

| Username | Role | Lands on |
| --- | --- | --- |
| `admin` | Super Admin | `/admin` |
| `manager` | Manager | `/admin` |
| `cashier` | Cashier | `/pos` |
| `kitchen` | Kitchen | `/kitchen` |

### 6. Checks

```bash
npm run lint
npx tsc --noEmit
npm run build
```

## 🗺️ App map

| Route | Permission | What |
| --- | --- | --- |
| `/login`, `/change-password` | - | Sign in; change your own password (forced for temporary passwords) |
| `/pos` | `pos.sell` | Till: orders, tables, payments, printing |
| `/kitchen` | `kitchen.view` | Kitchen display |
| `/admin` | `dashboard.view` (needed for every `/admin` page) | Dashboard |
| `/admin/orders` | `orders.view_all` | Orders, receipts, refunds (`orders.refund`) |
| `/admin/tables`, `/admin/customers` | `tables.manage`, `customers.manage` | Floor plan; customers and their orders |
| `/admin/products`, `/admin/categories`, `/admin/addons` | `products.manage`, `categories.manage` | Menu, sizes, prices, add-ons |
| `/admin/stock`, `/admin/campaigns` | `stock.manage`, `campaigns.manage` | Stock counts and movements; discount campaigns |
| `/admin/register` | `register.manage` | Daily cash and tills |
| `/admin/expenses`, `/admin/purchases` | `expenses.manage`, `purchases.manage` | Money out |
| `/admin/employees` | `employees.manage` | Employees, accounts, performance |
| `/admin/reports` | `reports.sales` (profit & loss: `reports.financial`) | Reports with Excel/CSV/PDF export |
| `/admin/printers`, `/admin/settings` | `printers.manage`, `settings.manage` | Printers and receipt layout; shop settings, tax, receipts, security, backup |
| `/admin/roles` | `roles.manage` | Roles and permissions |
| `/api/health` | public | Monitoring probe (`{ ok, version, db, time }`) |

Permissions are always enforced on the server; hiding menu items is cosmetic.

<div align="center">
<br/>

Built by **[MD Shakil Khan](https://github.com/shakilkhan1414)** · [Portfolio](https://shakildev.com) · [LinkedIn](https://www.linkedin.com/in/shakilkhan19/)

</div>
