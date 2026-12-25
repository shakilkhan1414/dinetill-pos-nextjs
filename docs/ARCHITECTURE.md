# Architecture

For developers changing Momobucks. Deployment is in [DEPLOYMENT.md](DEPLOYMENT.md); the endpoint catalogue is [API.md](API.md).

## Repository layout

| Path | What |
| --- | --- |
| `apps/web` | The POS and back office: Next.js 16 (App Router, `cacheComponents`), MUI + Tailwind, Auth.js v5 (credentials, JWT cookie), Prisma 7 with the MariaDB driver adapter |
| `apps/print-bridge` | Local Windows print service on `127.0.0.1:17777` (Node.js, no framework): USB via the Windows spooler, Bluetooth via COM ports, LAN via TCP 9100 |
| `packages/receipt` | Receipt / kitchen ticket / refund slip layout, rendered to ESC/POS bytes and to HTML (shared by the browser and tests) |
| `scripts/deploy`, `scripts/bridge`, `scripts/backup` | Windows PowerShell 5.1 operations scripts (install, start/stop, update, bridge packaging, backups) |
| `scripts/gen-api-docs.mjs`, `scripts/check-docs.mjs` | Generate [API.md](API.md); check documentation links, paths and npm scripts |
| `docs` | Owner and developer documentation |

## Layers in apps/web

```text
 Browser (React client components, src/components, src/app/**/*Client.tsx)
   |  server actions (POST, Next-Action header)          route handlers (GET /api/..., /media/...)
   v                                                      v
 src/app/**/actions.ts  -- runAction({ permission, schema, input, run }) --+
 src/app/**/route.ts    -- requirePermission(...) / toHttpError(e) --------+
                                                                           v
 src/server/<area>/*.ts   domain services: (db, user, input) -> result; assert permissions again,
                          validate with Zod, run Prisma transactions, write AuditLog rows
                                                                           v
 src/lib/db.ts (PrismaClient + MariaDB adapter)  ->  MariaDB (tested; MySQL 8.4 untested)
```

- **Pages** (`src/app/(admin)`, `(pos)`, `(auth)`) are server components that call `requirePageUser`/`requirePermission` and load data through services. `src/proxy.ts` redirects signed-out users and blocks routes by the JWT's permission snapshot (cosmetic speed-up only; `/api` and `/media` are skipped by the proxy and check for themselves).
- **Server actions** (`actions.ts`, `*-actions.ts`, first line `"use server"`) are thin: `runAction` checks the permission against the database, parses the input with the service's Zod schema, runs the service and maps every error to a safe `ActionResult` (`src/server/action.ts`). Nothing is thrown to the client.
- **Route handlers** (`route.ts`) are used for downloads and reads that need plain HTTP (report exports, media, health). They call `requirePermission` themselves and map errors with `toHttpError` (`src/server/http.ts`).
- **Services** (`src/server/*`) take `db` (a `PrismaClient` or a transaction client) and the `AuthUser`, so tests call them directly against a test database. They assert permissions again (defence in depth) and scope every query to `user.branchId`.
- `src/lib`: `auth` (Auth.js config, password/throttle, session versioning), `rbac` (permission catalogue, guards, route map), `money.ts` and `dates.ts` (rules below), `print` (bridge client and print orchestrator).

## Data model overview

Defined in [apps/web/prisma/schema.prisma](../apps/web/prisma/schema.prisma). Every operational table has `branchId`; ids are auto-increment integers.

| Area | Models |
| --- | --- |
| People and access | `Branch`, `User` (bcrypt password, `sessionVersion`, `mustChangePassword`), `Role`, `Permission`, `RolePermission`, `Employee`, `Attendance`, `LoginAttempt` |
| Menu | `Category`, `Product`, `ProductVariant`, `VariantBranchPrice` |
| Sales | `Order`, `OrderItem`, `OrderRequest`, `Payment`, `Refund`, `RefundItem`, `InvoiceSequence` |
| Printing | `Printer`, `PrintJob` |
| Stock and buying | `Ingredient`, `Inventory`, `Recipe`, `RecipeIngredient`, `StockMovement`, `StockRequest`, `Supplier`, `Purchase`, `PurchaseItem` |
| Money out and cash | `ExpenseCategory`, `Expense`, `CashRegister`, `CashRegisterSession`, `CashRegisterTransaction` |
| Settings and history | `ShopSettings` (per branch), `AuditLog` |

### Rules every change must keep

- **Money is exact.** Amounts are `Decimal(12,2)` in the database and `decimal.js` / `Prisma.Decimal` in code (`src/lib/money.ts`: half-up rounding to 2 places, optional rounding of totals to 1 or 5). Never use JavaScript floats for money; services return money as 2-decimal strings.
- **Days are Dhaka days.** Business days, report ranges and "today" use Asia/Dhaka (`src/lib/dates.ts`), never the server's local zone.
- **Orders are snapshots.** `OrderItem` copies the product name, variant name, category, `isMomo`, `piecesPerUnit`, unit price and (at payment) unit cost. Reports read these snapshots, so later menu or price edits never change past sales. Momo pieces = quantity x `piecesPerUnit`, minus refunded quantity.
- **Server prices win.** The POS sends product/variant ids and quantities; the server re-reads prices, discount limits, tax and rounding settings from the database and recomputes totals.
- **Exactly once.** Every request that creates money or stock effects carries a client-generated idempotency key (`newIdempotencyKey()` in `src/components/pos/cart-store.ts`): `Order.idempotencyKey`, `Order.paymentIdempotencyKey`, `OrderRequest.key` (add/update item requests), and `idempotencyKey` on `Refund`, `Purchase`, `Expense`, `CashRegisterSession` and cash movements. A repeated key returns the first result. Stock is deducted once per order, guarded by `Order.stockDeductedAt` under the order row lock.
- **Soft delete.** Business records are deactivated or get `deletedAt`; history (orders, payments, audit) is never deleted.
- **Audit.** Every change of money, stock, prices, users, roles or settings writes an `AuditLog` row in the same transaction (passwords and tokens are redacted).

### Locking and transactions

Money and stock changes run in one database transaction and lock rows with `SELECT ... FOR UPDATE` before reading values they will change:

1. **The order row first.** Payment, item changes, cancel and refund lock the `Order` row (`lockOrder` in `src/server/pos/orders.ts`) before anything else of that order.
2. **Inventory rows in ascending ingredient id**, through `lockInventory` (`src/server/pos/stock.ts`). Every stock writer (sale, refund return, wastage, count, adjustment, purchase, purchase void) uses this order, so two stock transactions never wait on each other in a cycle.
3. **Per-user serialisation** locks the `User` row (shift opening, expenses paid from the drawer); register changes lock the `CashRegister` / `CashRegisterSession` row.
4. Transactions that can still deadlock are retried (`isRetryableTxError`: Prisma `P2034` / MySQL 1213) a small number of times; unique-key races (`P2002`) are mapped to "already exists" or to the existing idempotent result.

When adding a transaction: take locks in the order above, keep the transaction short (no network calls, no file I/O inside), and add a concurrency test in `apps/web/tests/db`.

## Printing

```text
 POS (browser)                          Server                          Till PC
 1. pay / reprint  -- createPrintJobAction --> PrintJob PENDING + payload
 2. build bytes with packages/receipt (ESC/POS, or HTML for the browser)
 3. POST http://127.0.0.1:17777/print  (X-Bridge-Token, allowed Origin) ---> print bridge -> printer
 4. on failure: browser print dialog (if "Use browser printing if it fails")
 5. reportPrintJobAction --> PrintJob SUCCESS / FALLBACK_BROWSER / FAILED
```

- The server decides *what* to print (receipt, kitchen ticket, refund slip, test page) and returns the printer settings and bridge token only with a job. The browser renders and sends the bytes, so the bridge has no access to the database.
- The bridge (`apps/print-bridge`) listens on 127.0.0.1 only, checks the token, `Origin` and `Host`, queues jobs per printer, and reports clear errors (offline, out of paper, COM busy). See [its README](../apps/print-bridge/README.md).
- A payment never depends on printing: a failed print leaves a FAILED job that can be reprinted.

## Authentication and authorization

- Auth.js v5 credentials provider, JWT session cookie (httpOnly). The JWT carries the user id, a permission snapshot and `sessionVersion`; every guard (`getSessionUser`, `requirePermission`) re-reads the user and rejects the session when the user is inactive/deleted or `sessionVersion` changed (password reset/change, role change, deactivation).
- Permission keys live in `src/lib/rbac/permissions.ts` (`PERMISSIONS`, default grants in `ROLE_PERMISSIONS`). See the table in [API.md](API.md#permissions).
- `tests/server/authz-coverage.test.ts` fails when a server action or route handler has no permission gate (with a documented allowlist for sign-in, sign-out, public media and health).

## How to ...

### Add a report

1. Write a `ReportDefinition` (slug, title, description, group, `permission`, optional filters, `run(db, user, params)` returning columns/rows/totals) in `apps/web/src/server/reports/sales-reports.ts`, `ops-reports.ts` or `finance-reports.ts`, and call `assertPermission` at the start of `run`.
2. Register it with `registerReport(def)` in that file (or `registry.ts`); the order of registration is the display order on the Reports page.
3. It is then served by `/admin/reports/<slug>` and `/api/reports/<slug>` with JSON, CSV, Excel and PDF exports, no extra route needed.
4. Add a DB test under `apps/web/tests/db/reports`, then run `npm run docs:api` (the report appears in API.md).

### Add a permission

1. Add the key to `PERMISSIONS` and to the right roles in `ROLE_PERMISSIONS` (`apps/web/src/lib/rbac/permissions.ts`). The seeds (`npm run db:seed`, `npm run db:seed:prod -w apps/web`) add the new key to the database and always grant it to SUPER_ADMIN. Existing Manager/Cashier and custom roles are never changed by a re-run: grant the key to them in **Roles** (or in a migration if every shop needs it).
2. Use it in the service (`assertPermission`) and the action/route (`runAction({ permission })` / `requirePermission`). For a new page prefix also add it to `ROUTE_PERMISSIONS` (`src/lib/rbac/routes.ts`) and the sidebar.
3. Run `npm run docs:api`.

### Add a database migration

1. Change `apps/web/prisma/schema.prisma`.
2. Create the migration without applying it: `npx prisma migrate dev --create-only --name <change>` in `apps/web` (uses the shadow database). If Prisma cannot run non-interactively, write the SQL by hand in a new folder `prisma/migrations/<timestamp>_<name>/migration.sql` with a timestamp later than the newest one.
3. **Check the table names**: on Windows MariaDB, Prisma may emit lowercase names for existing tables (`orderitem`); change them to the PascalCase model names (`OrderItem`), as all existing migrations do.
4. Keep migrations additive (new nullable columns or columns with defaults, new tables) so that a code rollback still works against the migrated database ([DEPLOYMENT.md, Rollback](DEPLOYMENT.md#rollback)).
5. Apply locally with `npm run db:migrate`. Production applies it with `npm run db:deploy` (`prisma migrate deploy`) during `update.ps1`. Never use `prisma migrate reset` (`npm run db:reset`) on a database with real data.

### Add a server action or route

Follow an existing `actions.ts`: `runAction({ permission, schema, input, run })`, with the service doing the work. Then run `npm test` (the authorization coverage test must pass) and `npm run docs:api`.
