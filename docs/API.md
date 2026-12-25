# Momobucks POS - API reference

> **Generated file.** Written by `scripts/gen-api-docs.mjs` from the source code; do not edit by hand.
> After adding or changing a server action or route handler run `npm run docs:api` (`npm run check:docs` fails while this file is out of date).

Momobucks is a Next.js app. The browser talks to the server in two ways:

- **Route handlers** - plain HTTP endpoints under `/api` and `/media` (reports, exports, health check, images). They answer JSON (or a file) and use HTTP status codes.
- **Server actions** - functions the app's own pages call through Next.js (a `POST` to the page URL with a `Next-Action` header). They are internal to the app: there is no stable public URL for them, and their ids change with every build. They are listed so a developer can see what each screen can do and which permission guards it.

Every endpoint checks the session and permission **on the server**, on every call (hiding a button is only cosmetic). A user's permissions come from their role (Admin > Roles); the default roles are shown in [Permissions](#permissions). All data is scoped to the signed-in user's branch.

## Errors

**Route handlers** answer `{ "error": "<message for people>" }` with:

| Status | Meaning |
| --- | --- |
| 400 | Invalid request (bad parameter, unknown format, invalid date range, business rule) |
| 401 | Not signed in (`Please sign in.`) |
| 403 | Signed in but the role lacks the permission |
| 404 | Unknown report / file, or a file of another branch |
| 409 | Already exists (unique value taken) |
| 500 | Unexpected error; details are only in the server log, never in the response |
| 503 | `/api/health` only: the database is unreachable |

**Server actions** never throw to the page. They return `ActionResult<T>`:

```ts
type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };
```

`error` is safe to show to the user: `Please check the highlighted fields.` (validation, with `fieldErrors` per field), the not-allowed message (no session or missing permission), a business-rule message (for example `Not enough cash in the drawer`), `Already exists`, or a generic message for unexpected errors (details only in the server log). Actions that change money or stock take an idempotency key, so a retried request returns the first result instead of acting twice.

## Route handlers

| Method | Path | Access | Summary |
| --- | --- | --- | --- |
| GET | `/api/auth/[...nextauth]` | public (no sign-in) | Auth.js session/CSRF endpoints used by the sign-in form. Not for direct use. |
| POST | `/api/auth/[...nextauth]` | public (no sign-in) | Auth.js sign-in/sign-out endpoints used by the app. Not for direct use. |
| GET | `/api/health` | public (no sign-in) | Monitoring probe. 200 `{ ok: true, version, db: "up", time }` or 503 `{ ok: false, version, db: "down", time }`. Never returns error details. |
| GET | `/api/register/[id]/pdf` | `register.manage` | GET /api/register/<id>/pdf — the cash closing report of one day as a PDF download. |
| GET | `/api/reports/[slug]` | signed in + the report's own permission (see [Reports](#reports)) | GET /api/reports/<slug>?preset=…\|preset=custom&from&to (≤ 366 days) &q=&sort=&dir=&page=&pageSize=25\|50\|100\|all&<filters>&format=json\|csv\|xlsx\|pdf Any registered report. |
| GET | `/api/reports/employee-performance` | `employees.manage` | GET /api/reports/employee-performance?preset=today\|…\|custom&from=&to=&format=json\|csv Needs employees.manage (the proxy skips /api, so it is checked here). |
| GET | `/api/reports/expenses` | `expenses.manage` | GET /api/reports/expenses?format=csv&q=&category=&method=&from=&to= — the Expenses page's current view (same URL params, paging ignored) as CSV. |
| GET | `/api/reports/export/[slug]` | signed in + the report's own permission (see [Reports](#reports)) | Same handler as `/api/reports/[slug]`, under a path the static report routes cannot shadow. |
| GET | `/api/reports/momo-sales` | `reports.sales` | GET /api/reports/momo-sales?preset=today\|yesterday\|this_week\|this_month\|last_month \| preset=custom&from=YYYY-MM-DD&to=YYYY-MM-DD (≤ 366 days) &format=json\|csv\|xlsx\|pdf The proxy skips /api, so the permission check (reports.sales) happens here; the report is always scoped to the session user's branch. |
| GET | `/media/[...path]` | public (no sign-in) | Product/category images are public. Expense receipts (`/media/receipts/...`) need `expenses.manage` and an expense of the user's own branch, otherwise 404. |

### GET /api/health

Source: `apps/web/src/app/api/health/route.ts` - access: public (no sign-in)

```text
GET /api/health — public liveness/readiness probe for monitoring and the
deploy scripts (scripts/deploy/status.ps1, update.ps1).
200 `{ ok: true, version, db: "up", time }` when a `SELECT 1` succeeds
within 3 s, otherwise 503 with `ok: false, db: "down"`. Never returns error
text, hosts or credentials, and never throws. No session needed (the proxy
skips /api); it reveals nothing but the app version.
```

### GET /api/register/[id]/pdf

Source: `apps/web/src/app/api/register/[id]/pdf/route.ts` - access: `register.manage`

```text
GET /api/register/<id>/pdf — the cash closing report of one day as a PDF download.
The proxy skips /api, so the permission (register.manage, like the old print page)
is checked here; the report is scoped to the user's branch.
```

### GET /api/reports/[slug]

Source: `apps/web/src/app/api/reports/[slug]/route.ts` - access: signed in + the report's own permission (see [Reports](#reports))

```text
GET /api/reports/<slug>?preset=…|preset=custom&from&to (≤ 366 days)
  &q=&sort=&dir=&page=&pageSize=25|50|100|all&<filters>&format=json|csv|xlsx|pdf
Any registered report. The proxy skips /api, so the session and the
definition's permission are checked here (401 → 404 unknown → 403); the
report runs for the session user's branch. File formats always export every
row (pageSize all; more than 50 000 rows → 400 with a clear message; PDF
more than 5 000 → 400 suggesting CSV / Excel).
Static siblings (momo-sales, expenses, employee-performance) take precedence.
```

### GET /api/reports/employee-performance

Source: `apps/web/src/app/api/reports/employee-performance/route.ts` - access: `employees.manage`

```text
GET /api/reports/employee-performance?preset=today|…|custom&from=&to=&format=json|csv
Needs employees.manage (the proxy skips /api, so it is checked here). The cash
difference column is only included for users with reports.financial.
```

### GET /api/reports/expenses

Source: `apps/web/src/app/api/reports/expenses/route.ts` - access: `expenses.manage`

```text
GET /api/reports/expenses?format=csv&q=&category=&method=&from=&to= — the
Expenses page's current view (same URL params, paging ignored) as CSV.
The proxy skips /api, so expenses.manage is checked here; always scoped to
the session user's branch. Text cells go through the formula-safe writer.
```

### GET /api/reports/export/[slug]

Source: `apps/web/src/app/api/reports/export/[slug]/route.ts` - access: signed in + the report's own permission (see [Reports](#reports))

```text
Same handler as /api/reports/[slug], under a path no static sibling can
shadow: /api/reports/expenses (the Expenses page CSV), momo-sales,
employee-performance is a static route that win over [slug], so
the generic report page exports those slugs through here.
```

### GET /api/reports/momo-sales

Source: `apps/web/src/app/api/reports/momo-sales/route.ts` - access: `reports.sales`

```text
GET /api/reports/momo-sales?preset=today|yesterday|this_week|this_month|last_month
  | preset=custom&from=YYYY-MM-DD&to=YYYY-MM-DD (≤ 366 days) &format=json|csv|xlsx|pdf
The proxy skips /api, so the permission check (reports.sales) happens here;
the report is always scoped to the session user's branch.
```

## Reports

Served by `GET /api/reports/<slug>` (JSON, or a file with `format=csv|xlsx|pdf`) and `GET /api/reports/export/<slug>`. The permission is checked per report:

| Slug | Title | Permission |
| --- | --- | --- |
| `cash-register` | Cash register | `reports.sales` |
| `category-sales` | Category sales | `reports.sales` |
| `daily-sales` | Daily sales | `reports.sales` |
| `employee-sales` | Employee sales | `reports.sales` |
| `expenses` | Expenses | `expenses.manage` |
| `momo-pieces` | Momo Sales Report | `reports.sales` |
| `monthly-sales` | Monthly sales | `reports.sales` |
| `payment-methods` | Payment methods | `reports.sales` |
| `product-sales` | Product sales | `reports.sales` |
| `profit-loss` | Profit & loss | `reports.financial` |
| `purchases` | Purchases | `purchases.manage` |
| `refunds-cancellations` | Refunds & cancellations | `reports.sales` |
| `weekly-sales` | Weekly sales | `reports.sales` |
| `yearly-sales` | Yearly sales | `reports.sales` |

`/api/reports/momo-sales`, `/api/reports/expenses`, `/api/reports/employee-performance` and `/api/reports/audit` are separate routes (see the table above) that take precedence over the `[slug]` route.

## Server actions

### /admin/campaigns (`apps/web/src/app/(admin)/admin/campaigns/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `createCampaignAction` | `campaigns.manage` | `input: CampaignInput` | `ActionResult<Campaign>` |
| `updateCampaignAction` | `campaigns.manage` | `id: number, input: CampaignInput` | `ActionResult<Campaign>` |
| `stopCampaignAction` | `campaigns.manage` | `id: number` | `ActionResult<null>` |
| `playCampaignAction` | `campaigns.manage` | `id: number` | `ActionResult<null>` |
| `deleteCampaignAction` | `campaigns.manage` | `id: number` | `ActionResult<null>` |

### /admin/categories (`apps/web/src/app/(admin)/admin/categories/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `createCategoryAction` | `categories.manage` | `input: Payload` | `ActionResult<CategoryRow>` |
| `updateCategoryAction` | `categories.manage` | `input: Payload` | `ActionResult<CategoryRow>` |
| `toggleCategoryAction` | `categories.manage` | `input: { id: number; active: boolean }` | `ActionResult<CategoryRow>` |
| `deleteCategoryAction` | `categories.manage` | `input: { id: number }` | `ActionResult<null>` |
| `reorderCategoriesAction` | `categories.manage` | `input: { ids: number[] }` | `ActionResult<null>` |

### /admin/employees (`apps/web/src/app/(admin)/admin/employees/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `createEmployeeAction` | `employees.manage` | `input: unknown` | `ActionResult<EmployeeRow>` |
| `updateEmployeeAction` | `employees.manage` | `input: unknown` | `ActionResult<EmployeeRow>` |
| `setEmployeeActiveAction` | `employees.manage` | `input: { id: number; active: boolean }` | `ActionResult<EmployeeRow>` |
| `deleteEmployeeAction` | `employees.manage` | `input: { id: number }` | `ActionResult<null>` |
| `createAccountAction` | `employees.manage` | `input: unknown` | `ActionResult<EmployeeRow>` |
| `changeRoleAction` | `employees.manage` | `input: { id: number; roleId: number }` | `ActionResult<EmployeeRow>` |
| `resetPasswordAction` | `employees.manage` | `input: { id: number; password: string }` | `ActionResult<EmployeeRow>` |

### /admin/expenses (`apps/web/src/app/(admin)/admin/expenses/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `createExpenseAction` | `expenses.manage` | `form: FormData` | `ActionResult<ExpenseView>` |
| `updateExpenseAction` | `expenses.manage` | `form: FormData` | `ActionResult<ExpenseView>` |
| `deleteExpenseAction` | `expenses.delete` | `input: { id: number }` | `ActionResult<null>` |
| `createExpenseCategoryAction` | `expenses.manage` | `input: { name: string }` | `ActionResult<ExpenseCategoryRow>` |
| `updateExpenseCategoryAction` | `expenses.manage` | `input: { id: number; name: string; isActive: boolean; }` | `ActionResult<ExpenseCategoryRow>` |
| `removeExpenseCategoryAction` | `expenses.manage` | `input: { id: number }` | `ActionResult<{ deleted: boolean }>` |

### /admin/orders (`apps/web/src/app/(admin)/admin/orders/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `listOrdersAction` | `orders.view_own` | `input: OrderListFilter` | `ActionResult<{ rows: OrderListRow[]; total: number; totals: OrderListTotals }>` |
| `getOrderDetailAction` | `orders.view_own` | `input: { id: number }` | `ActionResult<OrderDetail>` |
| `refundOrderAction` | `orders.refund` | `input: RefundOrderInput` | `ActionResult<{ refund: RefundView; order: OrderDetail }>` |

- `refundOrderAction`: Refunds items of a paid order (`orders.refund`); returns the refund and the refreshed order detail. Retrying with the same idempotencyKey returns the first refund.

### /admin/printers (`apps/web/src/app/(admin)/admin/printers/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `savePrintSettingsAction` | `printers.manage` | `input: PrintSettingsInput` | `ActionResult<PrintSettings>` |
| `createPrinterAction` | `printers.manage` | `input: PrinterInput` | `ActionResult<PrinterConfig>` |
| `updatePrinterAction` | `printers.manage` | `input: { id: number; printer: PrinterInput }` | `ActionResult<PrinterConfig>` |
| `setDefaultPrinterAction` | `printers.manage` | `input: { id: number }` | `ActionResult<PrinterConfig>` |
| `deletePrinterAction` | `printers.manage` | `input: { id: number }` | `ActionResult<{ deleted: boolean }>` |
| `createTestPrintAction` | `printers.manage` | `input: { printerId: number }` | `ActionResult<CreatePrintJobResult>` |
| `reportTestPrintAction` | `printers.manage` | `input: { jobId: number } & PrintJobReportInput` | `ActionResult<PrintJobView>` |

- `createTestPrintAction`: Creates a TEST print job for `printerId`; the browser prints it and reports back.

### /admin/products (`apps/web/src/app/(admin)/admin/products/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `createProductAction` | `products.manage` | `input: Payload` | `ActionResult<ProductListRow>` |
| `updateProductAction` | `products.manage` | `input: Payload` | `ActionResult<ProductListRow>` |
| `setProductAvailabilityAction` | `products.manage` | `input: { id: number; available: boolean }` | `ActionResult<ProductListRow>` |
| `setProductFlagsAction` | `products.manage` | `input: { id: number; isPopular?: boolean; isFeatured?: boolean; }` | `ActionResult<ProductListRow>` |
| `deleteProductAction` | `products.manage` | `input: { id: number }` | `ActionResult<null>` |

### /admin/purchases (`apps/web/src/app/(admin)/admin/purchases/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `createPurchaseAction` | `purchases.manage` | `input: z.input<typeof createPurchaseInput>` | `ActionResult<PurchaseView>` |
| `deletePurchaseAction` | `purchases.manage` | `input: { id: number }` | `ActionResult<null>` |

### /admin/register (`apps/web/src/app/(admin)/admin/register/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `closeShiftAction` | any of `pos.sell`, `register.manage` | `input: CloseShiftInput` | `ActionResult<CloseShiftResult>` |
| `expectedCashAction` | any of `pos.sell`, `register.manage` | `input: { sessionId: number }` | `ActionResult<string \| null>` |
| `correctCountAction` | `register.manage` | `input: CorrectCountInput` | `ActionResult<SessionSummary>` |
| `recordCashMovementAction` | any of `pos.sell`, `register.manage` | `input: CashMovementInput` | `ActionResult<CashMovementResult>` |
| `listMyShiftsAction` | any of `pos.sell`, `register.manage` |  | `ActionResult<{ rows: MyShift[]; total: number }>` |
| `createRegisterAction` | `register.manage` | `input: z.input<typeof createRegisterInput>` | `ActionResult<RegisterView>` |
| `renameRegisterAction` | `register.manage` | `input: z.input<typeof renameRegisterInput>` | `ActionResult<RegisterView>` |
| `setRegisterActiveAction` | `register.manage` | `input: z.input<typeof setRegisterActiveInput>` | `ActionResult<RegisterView>` |

- `expectedCashAction`: The live expected cash, to pre-fill the counted cash at "End day".
- `listMyShiftsAction`: The POS "My shifts" list: the signed-in user's own shifts, figures only once closed.

### /admin/roles (`apps/web/src/app/(admin)/admin/roles/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `createRoleAction` | `roles.manage` | `input: unknown` | `ActionResult<RoleRow>` |
| `updateRoleAction` | `roles.manage` | `input: unknown` | `ActionResult<RoleRow>` |
| `deleteRoleAction` | `roles.manage` | `input: { id: number }` | `ActionResult<null>` |

### /admin/settings (`apps/web/src/app/(admin)/admin/settings/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `saveSettingsAction` | `settings.manage` | `input: SettingsInput` | `ActionResult<SettingsView>` |
| `backupStatusAction` | `settings.manage` |  | `ActionResult<BackupStatus>` |

### /change-password (`apps/web/src/app/(auth)/change-password/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `changePasswordAction` | any signed-in user | `input: unknown` | `ActionFailure \| undefined` |

- `changePasswordAction`: Changes the signed-in user's own password. Deliberately not `runAction` with a permission: an account with a temporary password (mustChangePassword) has to reach it. It still requires a live session (getSessionUser checks the user and its sessionVersion). On success every session of the account is revoked, so this one is signed out and sent to the login page.

### /login (`apps/web/src/app/(auth)/login/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `loginAction` | public (no sign-in) | `input: { username: string; password: string; next?: string \| null; }` | `LoginActionResult` |

- `loginAction`: Sign-in form. Throttled per username and per IP address; a locked account gets the same generic error.

### /pos (`apps/web/src/app/(pos)/pos/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `openShiftAction` | `pos.sell` | `input: OpenShiftInput` | `ActionResult<OpenShift>` |
| `currentShiftAction` | `pos.sell` |  | `ActionResult<OpenShift \| null>` |
| `placeOrderAction` | `pos.sell` | `input: PlaceOrderInput` | `ActionResult<OrderView>` |
| `addItemsAction` | `pos.sell` | `input: { orderId: number; items: CartItemInput[]; requestKey?: string; }` | `ActionResult<OrderView>` |
| `updateItemAction` | `pos.sell` | `input: { orderId: number; itemId: number; patch: UpdateItemInput; }` | `ActionResult<OrderView>` |
| `removeItemAction` | any of `orders.modify`, `pos.sell` | `input: { orderId: number; itemId: number }` | `ActionResult<OrderView>` |
| `setOrderStatusAction` | `pos.sell` | `input: { orderId: number; status: OpenOrderStatus }` | `ActionResult<OrderView>` |
| `cancelOrderAction` | any of `orders.cancel`, `pos.sell` | `input: { orderId: number } & CancelOrderInput` | `ActionResult<OrderView>` |
| `listOpenOrdersAction` | `pos.sell` |  | `ActionResult<OpenOrderCard[]>` |
| `getOrderAction` | `pos.sell` | `input: { id: number }` | `ActionResult<OrderView>` |
| `payOrderAction` | `pos.sell` | `input: PayOrderInput` | `ActionResult<PayOrderResult>` |

- `currentShiftAction`: The drawer's currently open day (or null), read fresh. The POS asks on load so a cached copy of the page — e.g. after sign-out and sign-in — can never show "Start your day" while a day is still open.
- `placeOrderAction`: Idempotent by `idempotencyKey`: a retry after a timeout returns the order placed the first time.
- `addItemsAction`: Idempotent by the optional `requestKey`: a retry after a timeout does not add the items twice.
- `updateItemAction`: Quantity decreases additionally need `orders.modify`, or a PENDING order (checked by the service).
- `payOrderAction`: Takes payment. Idempotent by `paymentIdempotencyKey` (a retry returns the first result). Discounts need `pos.discount` and stay within the payer's own limit; both are enforced by the service.

### /pos (`apps/web/src/app/(pos)/pos/campaign-actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `campaignsAction` | `pos.sell` |  | `ActionResult<{ campaigns: Campaign[]; now: string }>` |

- `campaignsAction`: Running and upcoming campaigns, so an open till picks up new and stopped ones.

### /pos (`apps/web/src/app/(pos)/pos/print-actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `createPrintJobAction` | depends on the input: one of `printers.manage`, `orders.refund`, `pos.sell` | `input: PrintJobInput` | `ActionResult<CreatePrintJobResult>` |
| `reportPrintJobAction` | any of `pos.sell`, `orders.refund`, `printers.manage` | `input: { jobId: number } & PrintJobReportInput` | `ActionResult<PrintJobView>` |
| `getPrinterStatusAction` | `pos.sell` |  | `ActionResult<PrinterStatus>` |

- `getPrinterStatusAction`: Bridge address + default printer summary for the POS status chip (no token).

### (`apps/web/src/lib/auth/actions.ts`)

| Action | Access | Input | Returns |
| --- | --- | --- | --- |
| `signOutAction` | public (no sign-in) |  | `void` |

- `signOutAction`: Ends the current session (if any) and redirects to /login.

## Permissions

Default grants of the built-in roles (custom roles can combine any of them in Admin > Roles). x = granted.

| Permission | SUPER_ADMIN | MANAGER | CASHIER |
| --- | :---: | :---: | :---: |
| `dashboard.view` |  | x |  |
| `pos.sell` |  |  | x |
| `pos.discount` |  | x | x |
| `orders.view_own` |  | x | x |
| `orders.view_all` |  | x |  |
| `orders.modify` |  | x |  |
| `orders.cancel` |  | x |  |
| `orders.refund` |  | x |  |
| `categories.manage` |  | x |  |
| `products.manage` |  | x |  |
| `campaigns.manage` |  |  |  |
| `expenses.manage` |  | x |  |
| `purchases.manage` |  | x |  |
| `expenses.delete` |  |  |  |
| `register.manage` |  | x |  |
| `employees.manage` |  | x |  |
| `roles.manage` |  |  |  |
| `reports.sales` |  | x |  |
| `reports.financial` |  |  |  |
| `printers.manage` |  |  |  |
| `settings.manage` |  |  |  |
