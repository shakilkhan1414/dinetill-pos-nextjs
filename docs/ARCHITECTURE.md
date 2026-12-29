# Architecture

For developers changing DineTill. Deployment is in [DEPLOYMENT.md](DEPLOYMENT.md).

One Next.js app at the repository root (App Router, `cacheComponents`): pages, server actions and API routes in `src/app`, business logic in `src/server`, shared code in `src/lib` and `src/components`. The [README](../README.md#repository-layout) lists every folder.

## Layers

```text
 Browser (React client components, src/components, src/app/**/*Client.tsx)
   |  server actions (POST, Next-Action header)          route handlers (GET /api/..., /media/...)
   v                                                      v
 src/app/**/actions.ts  -- runAction({ permission, schema, input, run }) --+
 src/app/**/route.ts    -- requirePermission(...) / toHttpError(e) --------+
                                                                           v
 src/server/<area>/*.ts   domain services: (db, user, input) -> result; assert permissions again,
                          validate with Zod, run Prisma transactions
                                                                           v
 src/lib/db.ts (PrismaClient + MariaDB adapter)  ->  MariaDB (tested; MySQL 8.4 untested)
```

- **Pages** (`src/app/(admin)`, `(pos)`, `(kitchen)`, `(auth)`) are server components that call `requirePageUser`/`requirePermission` and load data through services. `src/proxy.ts` redirects signed-out users and blocks routes by the JWT's permission snapshot (cosmetic speed-up only; `/api` and `/media` are skipped by the proxy and check for themselves).
- **Server actions** (`actions.ts`, `*-actions.ts`, first line `"use server"`) are thin: `runAction` checks the permission against the database, parses the input with the service's Zod schema, runs the service and maps every error to a safe `ActionResult` (`src/server/action.ts`). Nothing is thrown to the client.
- **Route handlers** (`route.ts`) are used for downloads and reads that need plain HTTP (report exports, media, health). They call `requirePermission` themselves and map errors with `toHttpError` (`src/server/http.ts`).
- **Services** (`src/server/*`) take `db` (a `PrismaClient` or a transaction client) and the `AuthUser`, so tests call them directly against a test database. They assert permissions again (defence in depth) and scope every query to `user.branchId`.
- `src/lib`: `auth` (Auth.js config, password/throttle, session versioning), `rbac` (permission catalogue, guards, route map), `money.ts` and `dates.ts` (rules below), `receipt` (receipt, kitchen ticket and refund slip layout as HTML), `print.ts` (browser printing).
- `src/theme`: `tokens.ts` holds the colours, radii and type rules as CSS variables with light and dark values; `src/components/ui` holds the small building blocks (panel, badge, segmented control, stat tile). Screens use these instead of raw colours.
- Server components must not pass functions (icon components, `component={Link}`) to client components: TypeScript accepts it, the build or the page fails.

## Data model overview

Defined in [prisma/schema.prisma](../prisma/schema.prisma). Every operational table has `branchId`; ids are auto-increment integers.

| Area | Models |
| --- | --- |
| People and access | `Branch`, `User` (bcrypt password, `sessionVersion`, `mustChangePassword`), `Role`, `Permission`, `RolePermission`, `Employee`, `LoginAttempt` |
| Menu | `Category`, `Product`, `ProductVariant` (a size), `ModifierGroup`, `ModifierOption`, `ProductModifierGroup` (add-ons), `DiscountCampaign`, `DiscountCampaignProduct` |
| Stock | `ProductVariant.stockQty`, `StockMovement` |
| Service | `DiningTable`, `Customer` |
| Sales | `Order`, `OrderItem`, `OrderRequest`, `Payment`, `Refund`, `RefundItem`, `InvoiceSequence` |
| Printing | `Printer`, `PrintJob` |
| Buying | `Purchase`, `PurchaseItem` |
| Money out and cash | `ExpenseCategory`, `Expense`, `CashRegister`, `CashRegisterSession`, `CashRegisterTransaction` |
| Settings | `ShopSettings` (per branch) |

### Rules every change must keep

- **Money is exact.** Amounts are `Decimal(12,2)` in the database and `decimal.js` / `Prisma.Decimal` in code (`src/lib/money.ts`: half-up rounding to 2 places, optional rounding of totals to 1 or 5). Never use JavaScript floats for money; services return money as 2-decimal strings.
- **Days are Dhaka days.** Business days, report ranges and "today" use Asia/Dhaka (`src/lib/dates.ts`), never the server's local zone.
- **Orders are snapshots.** `OrderItem` copies the product name, variant name, category, `countsPieces`, `piecesPerUnit`, the chosen add-ons, the note and the unit price (add-ons included). `Order` copies the table name, customer name, phone and address. Reports read these snapshots, so later menu or price edits never change past sales. Pieces sold = quantity x `piecesPerUnit`, minus refunded quantity.
- **Server prices win.** The till sends variant ids, add-on option ids and quantities; the server re-reads prices, discount limits, tax, service charge, delivery charge and rounding settings from the database and recomputes totals.
- **Exactly once.** Every request that creates money effects carries a client-generated idempotency key (`newIdempotencyKey()` in `src/components/pos/cart-store.ts`): `Order.idempotencyKey`, `Order.paymentIdempotencyKey`, `OrderRequest.key` (add/update item requests), and `idempotencyKey` on `Refund`, `Purchase`, `Expense`, `CashRegisterSession` and cash movements. A repeated key returns the first result.
- **Soft delete.** Business records are deactivated or get `deletedAt`; history (orders, payments) is never deleted. Customers can be deleted for privacy: their orders stay, unlinked.
- **Kitchen state is separate.** `Order.kitchenStatus` drives the kitchen display and does not depend on payment, so a takeaway paid up front still reaches the kitchen.
- **Stock counts sizes, not ingredients.** Placing or changing an order moves the stock of sizes that are counted; cancelling an unpaid order puts it back; a refund does not (food is rarely resold). Every change writes a `StockMovement`.

### Locking and transactions

Money changes run in one database transaction and lock rows with `SELECT ... FOR UPDATE` before reading values they will change:

1. **The order row first.** Payment, item changes, cancel and refund lock the `Order` row (`lockOrder` in `src/server/pos/orders.ts`) before anything else of that order.
2. **Per-user serialisation** locks the `User` row (starting the day, expenses paid from the drawer); register changes lock the `CashRegister` / `CashRegisterSession` row.
3. Transactions that can still deadlock are retried (`isRetryableTxError`: Prisma `P2034` / MySQL 1213) a small number of times; unique-key races (`P2002`) are mapped to "already exists" or to the existing idempotent result.

When adding a transaction: take locks in the order above, keep the transaction short (no network calls, no file I/O inside), and add a concurrency test in `tests/db`.

## Printing

```text
 POS (browser)                             Server
 1. pay / reprint  -- createPrintJobAction --> PrintJob PENDING + printer settings + document data
 2. build the page with src/lib/receipt, print it through a hidden iframe (window.print)
 3. reportPrintJobAction --> PrintJob SUCCESS / FAILED
```

- The server decides *what* to print (receipt, bill, kitchen ticket, refund slip, test page). The browser lays it out for the printer's paper width and prints it; the operating system's print settings choose the device.
- SUCCESS means the page was handed to the browser's print window. The browser does not tell a page whether paper came out.
- A payment never depends on printing: a failed print leaves a FAILED job that can be reprinted.

## Authentication and authorization

- Auth.js v5 credentials provider, JWT session cookie (httpOnly). The JWT carries the user id, a permission snapshot and `sessionVersion`; every guard (`getSessionUser`, `requirePermission`) re-reads the user and rejects the session when the user is inactive/deleted or `sessionVersion` changed (password reset/change, role change, deactivation).
- Permission keys live in `src/lib/rbac/permissions.ts` (`PERMISSIONS`, default grants in `ROLE_PERMISSIONS`).
- `tests/server/authz-coverage.test.ts` fails when a server action or route handler has no permission gate (with a documented allowlist for sign-in, sign-out, public media and health).

## How to ...

### Add a report

1. Write a `ReportDefinition` (slug, title, description, group, `permission`, optional filters, `run(db, user, params)` returning columns/rows/totals) in `src/server/reports/sales-reports.ts`, `ops-reports.ts` or `finance-reports.ts`, and call `assertPermission` at the start of `run`.
2. Register it with `registerReport(def)` in that file (or `registry.ts`); the order of registration is the display order on the Reports page.
3. It is then served by `/admin/reports/<slug>` and `/api/reports/<slug>` with JSON, CSV, Excel and PDF exports, no extra route needed.
4. Add a DB test under `tests/db/reports`.

### Add a permission

1. Add the key to `PERMISSIONS` and to the right roles in `ROLE_PERMISSIONS` (`src/lib/rbac/permissions.ts`). The seeds (`npm run db:seed`, `npm run db:seed:prod`) add the new key to the database and always grant it to SUPER_ADMIN. Existing Manager/Cashier and custom roles are never changed by a re-run: grant the key to them in **Roles** (or in a migration if every shop needs it).
2. Use it in the service (`assertPermission`) and the action/route (`runAction({ permission })` / `requirePermission`). For a new page prefix also add it to `ROUTE_PERMISSIONS` (`src/lib/rbac/routes.ts`) and the sidebar (`src/components/admin/nav.ts`).

### Add a database migration

1. Change `prisma/schema.prisma`.
2. Create the migration without applying it: `npx prisma migrate dev --create-only --name <change>` (uses the shadow database). If Prisma cannot run non-interactively, write the SQL by hand in a new folder `prisma/migrations/<timestamp>_<name>/migration.sql` with a timestamp later than the newest one.
3. **Check the table names**: on Windows MariaDB, Prisma may emit lowercase names for existing tables (`orderitem`); change them to the PascalCase model names (`OrderItem`), as all existing migrations do.
4. Keep migrations additive (new nullable columns or columns with defaults, new tables) so that a code rollback still works against the migrated database ([DEPLOYMENT.md, Rollback](DEPLOYMENT.md#rollback)).
5. MariaDB commits every `CREATE`/`ALTER`/`DROP` immediately, so a migration that fails half way cannot roll back. Check what was applied, finish or undo the rest by hand, then run `prisma migrate resolve`.
6. Apply locally with `npm run db:migrate`. Production applies it with `npm run db:deploy` (`prisma migrate deploy`) during `update.ps1`. Never use `prisma migrate reset` (`npm run db:reset`) on a database with real data.

### Add a server action or route

Follow an existing `actions.ts`: `runAction({ permission, schema, input, run })`, with the service doing the work. Then run `npm test` (the authorization coverage test must pass).
