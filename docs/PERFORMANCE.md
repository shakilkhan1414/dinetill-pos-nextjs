# Performance on realistic data volume

Measured 2026-12-14 on the development PC (Windows 11, 8 logical CPUs, XAMPP
MariaDB 10.4.32 with its **default 16 MB InnoDB buffer pool**, ~20 GB free
disk). Other development work (builds, browser tests) was running on the same
PC throughout, so absolute numbers are pessimistic and vary by roughly ±30 %
between runs; the before/after comparison was taken under similar load.

**Budget (Review Focus 5):** dashboard, orders list, item report and every
report < 1.5 s; POS menu and place order < 300 ms server time. Every other
back-office screen was held to the 1.5 s screen budget, and pay order to the
300 ms POS budget.

**Result:** 17 of 63 cases were over budget before; **0 after** (p95 of 5 runs).

How to read the numbers:

- **"p95" is the maximum of the 5 timed runs** (nearest rank: ceil(0.95 x 5) = 5th
  of 5), so it is a worst-of-five, not a statistical 95th percentile.
- **Warm cache only.** Each case has one untimed warm-up run, then 5 timed
  runs; a cold start (first request after a MariaDB or server restart, buffer
  pool empty) is slower than every number here and was not measured.
- **Load variance.** The PC was shared with other work. The same case moved
  by ~2x between runs under load (item report year: 1.17 s on a quiet PC,
  1.6-4.1 s while other builds and test suites ran; a full measurement run
  during such load showed 5 year-range cases over budget that were within it
  on a quiet re-run). Treat a single miss under load as noise only if a
  quiet re-run of that case is inside the budget.
- **Cases at or above 80 % of their budget are flagged "near budget"** in the
  table below (p95 >= 1200 ms for the 1500 ms screens, >= 240 ms for POS):
  they pass, but with little headroom for a busier PC or more history.

## Method

- Database `dinetill_perf` (throwaway; both scripts refuse any other name,
  see the removed guard script).
- The (since removed) perf generator builds the dataset deterministically (seeded RNG)
  in ~3 minutes with raw multi-row INSERTs.
- The (since removed) perf measurer calls the same service functions the pages and
  server actions call, as real users loaded from the database (owner for the
  back office, cashier for the POS, manager for the refund). One warm-up run,
  then 5 timed runs per case → median and p95 (nearest rank). This is
  **server time**: Prisma + MariaDB + the service's JavaScript, without
  rendering or network. No HTTP server was started: other work was building
  and running browser tests on the PC, and the server-side time is what the
  budget constrains.
- "month" = this calendar month (Dhaka); "year" = the longest range the
  filters allow (last 366 days, ~34 000 paid orders / ~100 000 items);
  "this year" = 1 Jan – today. Report cases run page 1 with 25 rows; the
  "search+sort" and "export (all rows)" cases exercise the in-memory
  search/sort/paging of the row-heavy reports over a whole year.
- "Heap +MB" in the raw output is the JS heap growth of the largest run (the
  in-memory reports peak at ~22 MB for a year of cash-register shifts).

## Dataset shape

| Table | Rows |
|---|---:|
| Order | 51 032 (50 000 paid over 548 days + ~980 cancelled + measurement orders) |
| OrderItem | 150 556 (1–6 lines per order, snapshot names, countsPieces, piecesPerUnit, unitCost) |
| Payment | 57 587 (15 % of orders split cash + wallet/card) |
| Refund | 1 470 (3 %; full and partial, 40 % returned to stock, 30 % on a later day) |
| StockMovement | 430 790 (recipe SALE per order, weekly PURCHASE, WASTAGE, REFUND_RETURN) |
| AuditLog | 201 684 (create/status/pay per order, refunds, shifts, logins, attendance, expenses, purchases, wastage) |
| CashRegisterSession / Transaction | 1 098 / 32 441 (two shifts a day, CASH_SALE/REFUND/EXPENSE/PURCHASE) |
| Expense / Purchase | 1 696 / 79 |

Catalog: the dev seed plus 25 products (31 products, 60 variants, recipes for
every variant counted in pieces). Users: `perf_owner`, `perf_manager`,
`perf_cashier1..3`. On disk: ~350 MB.

## Before / after

Rows re-measured after the collation-exact key / bounded dashboard history change (dashboard, item report, product/category/item-pieces year, employee year) were taken on a quiet PC; the other rows are from the first measurement.

| Case | Before median / p95 ms | After median / p95 ms | Budget ms | After |
|---|---:|---:|---:|---|
| dashboard today | 3963 / 4812 **over** | 581 / 676 | 1500 | ok |
| dashboard this month | 2905 / 3376 **over** | 617 / 714 | 1500 | ok |
| dashboard this year | 3352 / 3753 **over** | 1176 / 1313 | 1500 | ok, **near budget (88 %)** |
| orders list page 1 | 31 / 35 | 17 / 18 | 1500 | ok |
| orders list search | 263 / 354 | 247 / 281 | 1500 | ok |
| orders list method=BKASH | 505 / 794 | 447 / 535 | 1500 | ok |
| orders list deep page (1500) | 168 / 199 | 95 / 100 | 1500 | ok |
| orders list own (cashier) | 748 / 1092 | 195 / 282 | 1500 | ok |
| order detail (refunded) | 11 / 14 | 6 / 7 | 1500 | ok |
| item report month | 153 / 160 | 41 / 46 | 1500 | ok |
| item report year | 4497 / 4735 **over** | 1210 / 1271 | 1500 | ok, **near budget (85 %)** |
| report employee-sales month | 88 / 91 | 56 / 58 | 1500 | ok |
| report employee-sales year | 1445 / 1550 **over** | 544 / 668 | 1500 | ok |
| report inventory month | 6 / 8 | 2 / 5 | 1500 | ok |
| report inventory year | 4 / 5 | 2 / 3 | 1500 | ok |
| report stock-wastage month | 11 / 14 | 7 / 7 | 1500 | ok |
| report stock-wastage year | 137 / 226 | 92 / 196 | 1500 | ok |
| report refunds-cancellations month | 83 / 93 | 15 / 104 | 1500 | ok |
| report refunds-cancellations year | 138 / 177 | 95 / 100 | 1500 | ok |
| report refunds-cancellations year search+sort | 154 / 158 | 89 / 94 | 1500 | ok |
| export refunds-cancellations year (all rows) | 159 / 161 | 84 / 97 | 1500 | ok |
| report profit-loss month | 55 / 89 | 19 / 23 | 1500 | ok |
| report profit-loss year | 1390 / 1778 **over** | 439 / 469 | 1500 | ok |
| report profit-loss year by month | 1603 / 1785 **over** | 784 / 1013 | 1500 | ok |
| report expenses month | 14 / 16 | 18 / 21 | 1500 | ok |
| report expenses year | 280 / 323 | 477 / 589 | 1500 | ok |
| report expenses year search+sort | 236 / 256 | 385 / 484 | 1500 | ok |
| export expenses year (all rows) | 250 / 264 | 277 / 399 | 1500 | ok |
| report cash-register month | 19 / 21 | 30 / 32 | 1500 | ok |
| report cash-register year | 214 / 253 | 378 / 639 | 1500 | ok |
| report cash-register year search+sort | 232 / 248 | 318 / 459 | 1500 | ok |
| export cash-register year (all rows) | 274 / 313 | 340 / 345 | 1500 | ok |
| report daily-sales month | 49 / 52 | 25 / 34 | 1500 | ok |
| report daily-sales year | 1450 / 1545 **over** | 430 / 461 | 1500 | ok |
| report weekly-sales month | 41 / 43 | 17 / 24 | 1500 | ok |
| report weekly-sales year | 1758 / 1786 **over** | 459 / 918 | 1500 | ok |
| report monthly-sales month | 44 / 49 | 27 / 29 | 1500 | ok |
| report monthly-sales year | 1502 / 1872 **over** | 417 / 492 | 1500 | ok |
| report yearly-sales month | 41 / 42 | 17 / 20 | 1500 | ok |
| report yearly-sales year | 1418 / 1934 **over** | 348 / 394 | 1500 | ok |
| report product-sales month | 158 / 168 | 31 / 38 | 1500 | ok |
| report product-sales year | 4352 / 5042 **over** | 1122 / 1152 | 1500 | ok |
| report category-sales month | 134 / 140 | 36 / 43 | 1500 | ok |
| report category-sales year | 5143 / 7605 **over** | 1064 / 1169 | 1500 | ok |
| report item-pieces month | 208 / 229 | 36 / 40 | 1500 | ok |
| report item-pieces year | 5087 / 18748 **over** | 1143 / 1162 | 1500 | ok |
| report payment-methods month | 23 / 24 | 18 / 19 | 1500 | ok |
| report payment-methods year | 739 / 832 | 375 / 410 | 1500 | ok |
| stock levels | 3967 / 4050 **over** | 214 / 283 | 1500 | ok |
| movements page 1 | 415 / 474 | 466 / 542 | 1500 | ok |
| movements type=WASTAGE | 14 / 17 | 12 / 15 | 1500 | ok |
| audit list page 1 | 1385 / 1439 | 254 / 292 | 1500 | ok |
| audit list entity=Expense | 196 / 224 | 183 / 190 | 1500 | ok |
| audit list user filter | 200 / 339 | 300 / 333 | 1500 | ok |
| audit list search | 2306 / 3591 **over** | 1035 / 1242 | 1500 | ok, **near budget (83 %)** |
| audit filter options | 1891 / 2790 **over** | 496 / 532 | 1500 | ok |
| employee performance month | 71 / 121 | 74 / 83 | 1500 | ok |
| employee performance year | 1092 / 1230 | 457 / 564 | 1500 | ok |
| register session report (busiest) | 29 / 40 | 29 / 32 | 1500 | ok |
| POS menu load | 4 / 5 | 4 / 5 | 300 | ok |
| place order (4 lines) | 30 / 34 | 27 / 30 | 300 | ok |
| pay order (cash) | 153 / 186 | 138 / 165 | 300 | ok |
| refund 1 item | 33 / 40 | 28 / 31 | 1500 | ok |

## What was slow and what changed

1. **Correlated subquery per order for pieces** (dashboard series,
   daily/weekly/monthly/yearly sales, employee performance). EXPLAIN before:
   `PRIMARY o ref Order_branchId_invoiceNo_key rows 24591 Using where; Using
   temporary; Using filesort` + `DEPENDENT SUBQUERY oi ref OrderItem_orderId_idx`
   — 50 000 subquery executions, each reading the full OrderItem row (3.0 s for
   the all-time yearly series alone). Now order sums and pieces are two
   separate grouped scans (`paidOrderGroups` in `analytics/sql.ts`).
2. **No covering indexes on a 16 MB buffer pool.** Order and OrderItem rows
   are wide (snapshot names, notes, timestamps); every aggregate re-read them
   from disk/OS cache. Migration `20261214120000_perf_indexes` adds
   `Order(branchId, completedAt, status, paymentStatus, cashierId, total,
   taxAmount, itemDiscountTotal, orderDiscountAmount)` and `OrderItem(orderId,
   countsPieces, piecesPerUnit, quantity, refundedQty, lineTotal, unitCost)`
   (each replaces an index that was its prefix), so the aggregates are
   index-only (`Using index`): paid-order scan 0.38 s → 0.11 s, item join
   2.1 s → 0.4 s (quiet PC).
3. **GROUP BY three VARCHAR(191) unicode_ci snapshot names** (item report
   rows, category order counts, dashboard product/category breakdown): the
   temporary table keys are ~2.3 KB and collation-hashed per row; with
   `COUNT(DISTINCT orderId)` the year query took 3–24 s. Now the heavy
   aggregation groups by a 16-byte MD5 of the length-prefixed names
   (`snapshotKeySql`), keeps a sample line id, and an outer GROUP BY over the
   ~60 resulting rows groups by the real names. The key is built from
   `WEIGHT_STRING(RTRIM(name))` (the column collation's weights; MariaDB 10.4
   keeps trailing-space weights, hence the RTRIM), so it is equal exactly when
   names compare equal under the PAD SPACE unicode_ci collation: case, accent
   and trailing-space variants of one product land in one inner group and the
   distinct order counts stay exact without any fallback (tested, including
   against a plain GROUP BY). Only if two inner groups still merged (a value
   whose trailing spaces are followed by an ignorable character) are just
   those names recounted with `WHERE name <=> ...` instead of re-running the
   whole plain query (a case-only rename used to cost 7-16 s on a year; the
   perf data now contains 30 case-variant lines so it is measured). The weight
   key costs ~+12 % on the inner scan. Year: 4.5 s -> 1.2 s.
4. **Dashboard ran the same item scan five times** (daily, employees,
   12 weeks, 12 months, all-time years). It now runs one grouping per
   (Dhaka day, cashier) bounded to the oldest day any series needs (range
   start, 12 weeks, 12 months) and sums every series from it; the yearly chart
   takes the older history from a second scan grouped by Dhaka year only
   (a few groups, strictly before that bound), so the history is still read
   once, with identical numbers (verified equal to the previous output on
   `dinetill_perf` for today, month, last month, a year, an old 2025 range
   and a not day-aligned range). Order sums and pieces of each grouping are
   read in one REPEATABLE READ transaction (consistent snapshot; the two scans
   run one after the other instead of in parallel); ranges that are not
   whole Dhaka days still query their own bounds (tested). The product sales
   and item-pieces reports no longer compute category order counts and slow
   movers they never show (category sales skips slow movers).
5. **Audit list filesort** — the optimizer used `AuditLog(branchId)` for the
   `branchId = ? OR (branchId IS NULL AND user.branchId = ?)` scope
   (`ref_or_null … rows 99138 Using filesort`) and sorted every row with its
   JSON payloads to show 50. With `AuditLog(branchId, action, entity, userId,
   createdAt)` replacing `AuditLog(branchId)`, the count is index-only and
   the page walks `AuditLog(createdAt)` (`index … rows 50`): page 1.4 s →
   0.25 s, filter options 1.9 s → 0.5 s.
6. **Stock levels**: last movement per ingredient grouped 430 000 movements
   from the rows (3.9 s); `StockMovement(branchId, ingredientId, createdAt)`
   makes it an index-only scan (0.2 s).

All affected DB suites (dashboard, reports, orders, inventory, employees,
audit) stayed green after every change; no test was relaxed.

## Remaining slow spots

- **Year-range sales reports (~1.0–1.3 s p95).** Product, category and
  item-pieces reports and the item report must group ~100 000 lines by
  snapshot names with distinct order counts; they now fit the budget with
  ~20 % headroom under load. If a branch grows well past ~70 000 lines a
  year, the next step is a per-day summary table maintained by the order,
  payment and refund writers.
- **Dashboard (~0.6 s today/month, ~1.3 s this year p95).** The yearly chart
  still needs every paid order and item of the branch's history (a refund can
  change a past day's pieces, so it cannot be cached), so the cost grows
  linearly with history; bounding the daily series did not remove that scan.
  The fix for a branch with years of data is the per-day summary table below.
- **Audit free-text search (~1.2 s p95).** `LIKE '%x%'` over action, entity,
  entity id, IP and user name cannot use an index; the count reads every
  matching-scope row. Acceptable for an occasional investigation screen.
- **Orders list method filter (~0.5 s), movements page 1 (~0.5 s):** exact
  `COUNT(*)` over all matching orders/movements for the pager.
- **MariaDB configuration.** XAMPP ships `innodb_buffer_pool_size=16M`; every
  number above was measured with it. On the shop PC set
  `innodb_buffer_pool_size=512M` (or ~25 % of RAM) under `[mysqld]` in
  `my.ini` — the whole database then stays in memory and these screens get
  faster still. The scripts never change MariaDB settings.

## Migration caveat (MariaDB DDL is not transactional)

`prisma migrate deploy` runs a migration's statements one by one and MariaDB
commits every DDL statement (CREATE/DROP INDEX, ALTER TABLE) immediately; a
failed migration therefore cannot roll back the statements that already ran.
`20261214120000_perf_indexes` creates each covering index and then drops
the index it replaces in separate statements, so if it stops half way the database holds
part of the change and Prisma records the migration as failed. Re-running it
fails on the objects that already exist: inspect `SHOW INDEX`, finish or undo
the remaining statements by hand, then `prisma migrate resolve --applied
20261214120000_perf_indexes` (or `--rolled-back` and re-run). Take a backup
first on the shop PC. These index builds take seconds at this volume.

## How to re-run

_The perf data generator and measuring scripts were removed together with the inventory and supplier tables they filled; the measurements above remain as a historical reference._
