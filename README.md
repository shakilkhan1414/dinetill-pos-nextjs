# POS: Next.js

A point-of-sale and back-office system for restaurants, cafes and shops: fast selling on the till (dine-in and takeaway, split payments, discounts within each cashier's limit, refunds), receipt and kitchen printing on USB, Bluetooth and network printers, a menu or product catalog with variants, purchases and expenses, employees, roles and permissions, reports with Excel, CSV and PDF export, and daily backups.

It runs on one Windows PC in the shop (the "till PC") with a local MariaDB database (MySQL-compatible). Tablets and other PCs on the shop network can use it in the browser.

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Documentation](#documentation)
- [Repository layout](#repository-layout)
- [Development](#development)
- [App map](#app-map)

## Features

- **Till (`/pos`):** cart, dine-in and takeaway orders, split payments (cash, card, mobile banking), discount limits per cashier, discount campaigns, open orders that stay unpaid until the customer pays, cancel and refund.
- **Printing:** receipts and kitchen tickets over a local print bridge (USB, Bluetooth, LAN), with a browser fallback.
- **Back office:** dashboard, orders, menu (categories, products, variants), purchases, expenses, daily cash register with shift close, employees and performance, roles and permissions, shop settings.
- **Reports:** sales and profit-and-loss reports with Excel, CSV and PDF export.
- **Safety:** server-side permission checks on every action, login lockout, and daily backups with a restore guide.

## Tech stack

| Part | Stack |
| --- | --- |
| Web app | Next.js 16, React, MUI + Tailwind |
| Auth | Auth.js v5 (credentials, signed session cookie) |
| Data | Prisma 7 on MySQL / MariaDB |
| Printing | Standalone Node.js print bridge (ESC/POS) |
| Tests | Vitest (unit and database integration) |
| Platform | Windows till PC, PowerShell 5.1 scripts for install, start, update and backup |

## Documentation

| I want to ... | Read |
| --- | --- |
| Install on the shop PC (step by step) | [docs/INSTALLATION.md](docs/INSTALLATION.md) |
| Know the daily, weekly and monthly routine; close shifts; month-end reports; reset a password | [docs/OPERATIONS.md](docs/OPERATIONS.md) |
| Fix a problem (app does not open, printer down, backup failed) | [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) |
| Secure the database, update, roll back, restore a backup, monitor (technician) | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Back up and restore by hand | [scripts/backup/restore.md](scripts/backup/restore.md) |
| Set up or debug the print bridge | [apps/print-bridge/README.md](apps/print-bridge/README.md) |
| Understand the code: layers, data rules, locking, printing, how to add things | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| See measured speed on a year of data, indexes and MariaDB tuning | [docs/PERFORMANCE.md](docs/PERFORMANCE.md) |
| See every endpoint and the permission it needs | [docs/API.md](docs/API.md) (generated) |

**Owners: start with [docs/INSTALLATION.md](docs/INSTALLATION.md).** The rest of this page is for developers.

## Repository layout

| Path | What |
| --- | --- |
| `apps/web` | The POS and back-office web app (Next.js, MUI + Tailwind, Auth.js, Prisma, MySQL/MariaDB) |
| `apps/print-bridge` | Local print service for the till PC (`127.0.0.1:17777`) |
| `packages/receipt` | Receipt and kitchen ticket layout, ESC/POS and HTML rendering |
| `scripts/deploy` | Production install, start/stop, status, update, preflight and auto-start scripts (PowerShell 5.1) |
| `scripts/bridge` | Print bridge packaging and installer |
| `scripts/backup` | Daily backup script, its scheduled task and the restore guide |
| `docs` | Documentation (above) |

Commands below run from the **repository root**; npm workspaces forward them to `apps/web`.

## Development

> [!WARNING]
> This section sets up a **development** machine with demo accounts and an open local database. Never run a shop like this: production installs follow [docs/INSTALLATION.md](docs/INSTALLATION.md) (dedicated database user with a password, no demo users, `npm run db:seed:prod -w apps/web`).

### 1. Prerequisites (Windows)

- **Node.js 22 LTS** (<https://nodejs.org>, check with `node -v`).
- **XAMPP** with MariaDB 10.4 (the development database) from <https://www.apachefriends.org>, or a current MariaDB LTS.
- **Git**.

### 2. Databases

Start MySQL in the XAMPP Control Panel (it listens on `127.0.0.1:3306`) and create three empty databases (Prisma never creates or drops databases itself) with `utf8mb4` and `utf8mb4_unicode_ci`, using the names in `apps/web/.env.example` (`DATABASE_URL`, `DATABASE_URL_TEST`, `SHADOW_DATABASE_URL`), in the **Shell** or phpMyAdmin:

```sql
CREATE DATABASE IF NOT EXISTS <app_db>    CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS <app_db>_test   CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS <app_db>_shadow CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

| Database | Used for |
| --- | --- |
| app database | The app's data |
| `…_test` | DB integration tests: **emptied on every `npm test` run** (a per-agent copy `…_test_<suffix>` also works) |
| `…_shadow` | Scratch database for `prisma migrate dev` |

The development machine's XAMPP may run with `skip-grant-tables` and `root` without a password, which is why the example connection strings use `root`. That is acceptable only on an isolated development PC. The production setup is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#secure-database-setup).

> [!NOTE]
> **Table-name casing.** MySQL/MariaDB on Windows store table names in lowercase (`lower_case_table_names=1`). New migrations created with `prisma migrate dev` may contain lowercase names for existing tables: create them with `--create-only` and change the names to PascalCase, as the existing migrations do ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#add-a-database-migration)). A Linux server needs `lower_case_table_names=1` set before it is initialised.

### 3. Environment (`apps/web/.env`)

```bash
cp apps/web/.env.example apps/web/.env
```

| Key | Purpose |
| --- | --- |
| `DATABASE_URL` | App database |
| `DATABASE_URL_TEST` | Integration tests (emptied each run) |
| `SHADOW_DATABASE_URL` | Shadow database for `prisma migrate dev` |
| `AUTH_SECRET` | Signs and encrypts session cookies. Ships empty on purpose (the app refuses to start without it): run `npx auth secret` in `apps/web`. |

Optional keys (`AUTH_URL`, `TRUST_PROXY`, `UPLOAD_DIR`, `PORT`, `BIND_ADDRESS`) are described in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#environment-variables); production uses [apps/web/.env.production.example](apps/web/.env.production.example). Uploaded images live in `apps/web/storage/uploads` (git-ignored, not in the database). Never commit `.env`.

### 4. Install, migrate, seed, run

```bash
npm install          # also runs prisma generate
npm run db:deploy    # applies all committed migrations (prisma migrate deploy)
npm run db:seed      # DEV seed: roles, demo users, branch, starter menu (refuses when NODE_ENV=production)
npm run dev          # http://localhost:3000
```

- `npm run db:migrate` (`prisma migrate dev`) is only for **creating** a migration after changing `prisma/schema.prisma`.
- Never run `npm run db:reset` against a database with real data: it drops every table.
- Production-like run: `npm run build`, then `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\start.ps1` (or `npm run start -w apps/web`).

### 5. Dev sign-in accounts

Created by `npm run db:seed` only (never by the production seed). The demo passwords are listed in `apps/web/prisma/seed.ts`.

| Username | Role | Lands on |
| --- | --- | --- |
| `admin` | Super Admin | `/admin` |
| `manager` | Manager | `/admin` |
| `cashier` | Cashier | `/pos` |

### 6. Tests and checks

```bash
npm test                          # Vitest: receipt package, web unit + DB integration tests, print bridge
npm run lint
npx tsc --noEmit -p apps/web
npm run check:docs                # documentation links/paths/npm scripts + docs/API.md up to date
npm run docs:api                  # regenerate docs/API.md after changing actions or routes
npm run check:secrets -w apps/web # no secrets committed
npm run build
```

The DB integration tests apply migrations to `DATABASE_URL_TEST` (`prisma migrate deploy`), empty it and seed it before they run; MySQL must be running. They refuse any database that is not the dedicated test database (the name in `DATABASE_URL_TEST`, or a per-agent copy with a short suffix).

## App map

| Route | Permission | What |
| --- | --- | --- |
| `/login`, `/change-password` | - | Sign in; change your own password (forced for temporary passwords) |
| `/pos` | `pos.sell` | Selling screen: orders, payments, printing |
| `/admin` | `dashboard.view` (needed for every `/admin` page) | Dashboard |
| `/admin/orders` | `orders.view_own` / `orders.view_all` | Orders, receipts, refunds (`orders.refund`) |
| `/admin/products`, `/admin/categories` | `products.manage`, `categories.manage` | Menu, variants, prices |
| `/admin/expenses` | `expenses.manage` | Expenses and categories |
| `/admin/employees` | `employees.manage` | Employees, accounts, performance |
| `/admin/reports` | `reports.sales` (profit & loss: `reports.financial`) | Reports with Excel/CSV/PDF export |
| `/admin/printers`, `/admin/settings` | `printers.manage`, `settings.manage` | Printers and bridge; shop settings, tax, receipts, security, backup |
| `/admin/roles` | `roles.manage` | Roles and permissions |
| `/api/health` | public | Monitoring probe (`{ ok, version, db, time }`) |

Permissions are always enforced on the server; hiding menu items is cosmetic. The full list of endpoints and their permissions is in [docs/API.md](docs/API.md).
