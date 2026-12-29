import Decimal from "decimal.js";
import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import { Prisma, type PaymentMethod, type PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/auth/login";
import { DHAKA_TZ, dhakaIsoDay, type DateRange } from "@/lib/dates";
import { displayName } from "@/lib/display";
import { assertPermission, hasPermission } from "@/lib/rbac/check";
import { DHAKA_DAY_SQL, PAID_SQL } from "@/server/analytics/sql";
import { toDhakaYmd } from "@/server/expenses/expenses";
import { computeExpected, subtotalsByType } from "@/server/register/schemas";
import { registerReport, type ReportColumn, type ReportDefinition, type ReportParams, type ReportResult } from "./framework";
import { dec, filterRows, money, sumMoneyOf, yesNo, type Row } from "./report-rows";

dayjs.extend(utc);
dayjs.extend(timezone);

/*
 * Finance reports (10, 11, 15): profit & loss, expenses, cash register.
 * Branch = the user's branch; Dhaka days; end-exclusive ranges.
 *
 * Profit (binding, design §5.6, identical to the dashboard's estimatedProfit):
 *   net sales = Σ paid Order.total − Σ tax − Σ Refund.amount (by Refund.createdAt)
 *   COGS      = Σ OrderItem.unitCost × (quantity − refundedQty) of paid orders
 *   purchases = Σ non-deleted Purchase.total by Purchase.purchaseDate (ingredients bought)
 *   expenses  = Σ non-deleted Expense.amount by Expense.date (rent, salary, gas …)
 *   profit    = net sales − COGS − purchases − expenses
 */

/* ------------------------------------------------------------- profit-loss */

const PL_COLUMNS: ReportColumn[] = [
  { key: "period", label: "Period", kind: "date" },
  { key: "orders", label: "Orders", kind: "number", align: "right" },
  { key: "grossSales", label: "Sales", kind: "money", align: "right", financial: true },
  { key: "tax", label: "Tax", kind: "money", align: "right", financial: true },
  { key: "refunds", label: "Refunds", kind: "money", align: "right", financial: true },
  { key: "netSales", label: "Net sales", kind: "money", align: "right", financial: true },
  { key: "cogs", label: "Cost of goods sold", kind: "money", align: "right", financial: true },
  { key: "purchases", label: "Purchases", kind: "money", align: "right", financial: true },
  { key: "expenses", label: "Expenses", kind: "money", align: "right", financial: true },
  { key: "profit", label: "Profit", kind: "money", align: "right", financial: true },
];

type Bucket = { orders: number; gross: Decimal; tax: Decimal; refunds: Decimal; cogs: Decimal; purchases: Decimal; expenses: Decimal };
const emptyBucket = (): Bucket => ({
  orders: 0,
  gross: new Decimal(0),
  tax: new Decimal(0),
  refunds: new Decimal(0),
  cogs: new Decimal(0),
  purchases: new Decimal(0),
  expenses: new Decimal(0),
});
const netOf = (b: Bucket) => b.gross.sub(b.tax).sub(b.refunds);
const profitOf = (b: Bucket) => netOf(b).sub(b.cogs).sub(b.purchases).sub(b.expenses);

/** Dhaka calendar day (YYYY-MM-DD) of a UTC timestamp column. */
const dayOf = (col: Prisma.Sql) => Prisma.sql`DATE_FORMAT(DATE(CONVERT_TZ(${col},'+00:00','+06:00')),'%Y-%m-%d')`;

/** Every Dhaka day (YYYY-MM-DD) whose start lies in [start, end). */
function dhakaDays(range: DateRange): string[] {
  const days: string[] = [];
  let d = dayjs(range.start).tz(DHAKA_TZ).startOf("day");
  if (d.toDate() < range.start) d = d.add(1, "day");
  for (; d.toDate() < range.end; d = d.add(1, "day")) days.push(d.format("YYYY-MM-DD"));
  return days;
}

type KeyedSum = { k: string; a: unknown; b?: unknown; n?: unknown };

/** Per Dhaka day: orders, Σ total, Σ tax, COGS, refunds, purchases, expenses. */
async function plByDay(db: PrismaClient, branchId: number, range: DateRange): Promise<Map<string, Bucket>> {
  const { start, end } = range;
  const [sales, cogs, refunds, purchases, expenses] = await Promise.all([
    db.$queryRaw<KeyedSum[]>`
      SELECT ${DHAKA_DAY_SQL} AS k, COUNT(*) AS n, COALESCE(SUM(o.total), 0) AS a, COALESCE(SUM(o.taxAmount), 0) AS b
      FROM \`Order\` o
      WHERE o.branchId = ${branchId} AND o.completedAt >= ${start} AND o.completedAt < ${end} AND ${PAID_SQL}
      GROUP BY k`,
    db.$queryRaw<KeyedSum[]>`
      SELECT ${DHAKA_DAY_SQL} AS k, COALESCE(SUM(oi.unitCost * (oi.quantity - oi.refundedQty)), 0) AS a
      FROM \`OrderItem\` oi
      JOIN \`Order\` o ON o.id = oi.orderId
      WHERE o.branchId = ${branchId} AND o.completedAt >= ${start} AND o.completedAt < ${end} AND ${PAID_SQL}
      GROUP BY k`,
    db.$queryRaw<KeyedSum[]>`
      SELECT ${dayOf(Prisma.sql`r.createdAt`)} AS k, COALESCE(SUM(r.amount), 0) AS a
      FROM \`Refund\` r
      WHERE r.branchId = ${branchId} AND r.createdAt >= ${start} AND r.createdAt < ${end}
      GROUP BY k`,
    db.$queryRaw<KeyedSum[]>`
      SELECT DATE_FORMAT(p.purchaseDate, '%Y-%m-%d') AS k, COALESCE(SUM(p.total), 0) AS a
      FROM \`Purchase\` p
      WHERE p.branchId = ${branchId} AND p.deletedAt IS NULL AND p.purchaseDate >= ${dhakaIsoDay(start)} AND p.purchaseDate < ${dhakaIsoDay(end)}
      GROUP BY k`,
    db.$queryRaw<KeyedSum[]>`
      SELECT ${dayOf(Prisma.sql`e.date`)} AS k, COALESCE(SUM(e.amount), 0) AS a
      FROM \`Expense\` e
      WHERE e.branchId = ${branchId} AND e.deletedAt IS NULL AND e.date >= ${start} AND e.date < ${end}
      GROUP BY k`,
  ]);
  const out = new Map<string, Bucket>();
  const get = (k: unknown) => {
    const key = String(k);
    let b = out.get(key);
    if (!b) out.set(key, (b = emptyBucket()));
    return b;
  };
  for (const r of sales) {
    const b = get(r.k);
    b.orders += Number(String(r.n ?? 0));
    b.gross = b.gross.add(dec(r.a));
    b.tax = b.tax.add(dec(r.b));
  }
  for (const r of cogs) get(r.k).cogs = get(r.k).cogs.add(dec(r.a));
  for (const r of refunds) get(r.k).refunds = get(r.k).refunds.add(dec(r.a));
  for (const r of purchases) get(r.k).purchases = get(r.k).purchases.add(dec(r.a));
  for (const r of expenses) get(r.k).expenses = get(r.k).expenses.add(dec(r.a));
  return out;
}

function addInto(t: Bucket, b: Bucket) {
  t.orders += b.orders;
  t.gross = t.gross.add(b.gross);
  t.tax = t.tax.add(b.tax);
  t.refunds = t.refunds.add(b.refunds);
  t.cogs = t.cogs.add(b.cogs);
  t.purchases = t.purchases.add(b.purchases);
  t.expenses = t.expenses.add(b.expenses);
}

const bucketRow = (period: string, b: Bucket): Row => ({
  period,
  orders: b.orders,
  grossSales: money(b.gross),
  tax: money(b.tax),
  refunds: money(b.refunds),
  netSales: money(netOf(b)),
  cogs: money(b.cogs),
  purchases: money(b.purchases),
  expenses: money(b.expenses),
  profit: money(profitOf(b)),
});

export const profitLossReport: ReportDefinition = {
  slug: "profit-loss",
  title: "Profit & loss",
  description: "Net sales, purchases (ingredients), expenses and profit by day or month.",
  group: "Finance",
  permission: "reports.financial",
  filters: [
    {
      key: "groupBy",
      label: "Group by",
      options: [
        { value: "day", label: "Day" },
        { value: "month", label: "Month" },
      ],
    },
  ],
  async run(db: PrismaClient, user: AuthUser, p: ReportParams): Promise<ReportResult> {
    assertPermission(user, "reports.financial");
    const byMonth = p.extra?.groupBy === "month";
    const days = await plByDay(db, user.branchId, p.range);
    // Zero-filled periods of the range (a day key outside the list cannot occur: all queries use the same bounds).
    const periods = new Map<string, Bucket>();
    for (const d of dhakaDays(p.range)) {
      const k = byMonth ? d.slice(0, 7) : d;
      if (!periods.has(k)) periods.set(k, emptyBucket());
    }
    for (const [d, b] of days) {
      const k = byMonth ? d.slice(0, 7) : d;
      let t = periods.get(k);
      if (!t) periods.set(k, (t = emptyBucket()));
      addInto(t, b);
    }
    const rows = [...periods.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, b]) => bucketRow(k, b));
    const f = filterRows(rows, PL_COLUMNS, p);
    // Totals follow the search (over the matching periods).
    const total = emptyBucket();
    for (const r of f.filtered) addInto(total, periods.get(String(r.period))!);
    return {
      columns: PL_COLUMNS,
      rows: f.rows,
      total: f.total,
      totals: bucketRow("Total", total),
      notes: [
        "Net sales = sales − tax − refunds; refunds count on the day they were issued.",
        "Profit = net sales − cost of goods sold − purchases − expenses (same as the dashboard's estimated profit).",
        "Purchases = ingredients you bought (Purchases menu); Expenses = rent, salary, gas and other running costs. Both reduce profit on the day they are recorded.",
      ],
    };
  },
};

/* ---------------------------------------------------------------- purchases */

const METHODS: PaymentMethod[] = ["CASH", "CARD", "BKASH", "NAGAD", "ROCKET"];

const PURCHASE_COLUMNS: ReportColumn[] = [
  { key: "date", label: "Date", kind: "date" },
  { key: "item", label: "Item", kind: "text" },
  { key: "quantity", label: "Quantity", kind: "number", align: "right" },
  { key: "unit", label: "Unit", kind: "text" },
  { key: "unitPrice", label: "Price per unit", kind: "money", align: "right" },
  { key: "amount", label: "Amount", kind: "money", align: "right" },
  { key: "method", label: "Paid by", kind: "text" },
  { key: "note", label: "Note", kind: "text" },
  { key: "createdBy", label: "Recorded by", kind: "text" },
];

export const purchasesReport: ReportDefinition = {
  slug: "purchases",
  title: "Purchases",
  description: "Every ingredient bought in the period (onion, oil, sauce, chicken …) with item totals.",
  group: "Finance",
  permission: "purchases.manage",
  filters: [{ key: "method", label: "Paid by", options: [{ value: "", label: "All" }, ...METHODS.map((m) => ({ value: m, label: m }))] }],
  async run(db: PrismaClient, user: AuthUser, p: ReportParams): Promise<ReportResult> {
    assertPermission(user, "purchases.manage");
    const method = METHODS.find((m) => m === p.extra?.method);
    const list = await db.purchase.findMany({
      where: {
        branchId: user.branchId,
        deletedAt: null,
        purchaseDate: { gte: new Date(`${dhakaIsoDay(p.range.start)}T00:00:00Z`), lt: new Date(`${dhakaIsoDay(p.range.end)}T00:00:00Z`) },
        ...(method ? { paymentMethod: method } : {}),
      },
      orderBy: [{ purchaseDate: "desc" }, { id: "desc" }],
      select: {
        purchaseDate: true,
        paymentMethod: true,
        note: true,
        createdBy: { select: { name: true } },
        items: { orderBy: { id: "asc" }, select: { name: true, quantity: true, unit: true, unitPrice: true, lineTotal: true } },
      },
    });
    const rows: Row[] = list.flatMap((pu) =>
      pu.items.map((i) => ({
        date: pu.purchaseDate.toISOString().slice(0, 10),
        item: i.name,
        quantity: Number(dec(i.quantity).toFixed(3)),
        unit: i.unit,
        unitPrice: money(dec(i.unitPrice)),
        amount: money(dec(i.lineTotal)),
        method: pu.paymentMethod,
        note: pu.note,
        createdBy: displayName(pu.createdBy.name),
      })),
    );
    // Totals and the per-item breakdown follow the search (matching rows only).
    const f = filterRows(rows, PURCHASE_COLUMNS, p);
    const byItem = new Map<string, Decimal>();
    for (const r of f.filtered) {
      const name = String(r.item);
      byItem.set(name, (byItem.get(name) ?? new Decimal(0)).add(dec(r.amount)));
    }
    const itemNotes = [...byItem.entries()]
      .sort(([an, a], [bn, b]) => b.comparedTo(a) || an.localeCompare(bn))
      .map(([name, amt]) => `${name}: ${money(amt)}`);
    return {
      columns: PURCHASE_COLUMNS,
      rows: f.rows,
      total: f.total,
      totals: { item: `${f.filtered.length} lines`, amount: sumMoneyOf(f.filtered, "amount") },
      notes: [...(itemNotes.length ? [`By item: ${itemNotes.join("; ")}`] : []), "Purchases reduce profit on the purchase date (see Profit & loss)."],
    };
  },
};

/* ----------------------------------------------------------------- expenses */

const EXPENSE_COLUMNS: ReportColumn[] = [
  { key: "date", label: "Date", kind: "date" },
  { key: "category", label: "Category", kind: "text" },
  { key: "method", label: "Method", kind: "text" },
  { key: "amount", label: "Amount", kind: "money", align: "right" },
  { key: "note", label: "Note", kind: "text" },
  { key: "receipt", label: "Receipt", kind: "text" },
  { key: "paidFromRegister", label: "Paid from register", kind: "text" },
  { key: "createdBy", label: "Recorded by", kind: "text" },
];


export const expensesReport: ReportDefinition = {
  slug: "expenses",
  title: "Expenses",
  description: "Every expense in the period with category totals.",
  group: "Finance",
  permission: "expenses.manage",
  filters: [{ key: "method", label: "Method", options: [{ value: "", label: "All" }, ...METHODS.map((m) => ({ value: m, label: m }))] }],
  async run(db: PrismaClient, user: AuthUser, p: ReportParams): Promise<ReportResult> {
    assertPermission(user, "expenses.manage");
    const method = METHODS.find((m) => m === p.extra?.method);
    const list = await db.expense.findMany({
      where: {
        branchId: user.branchId,
        deletedAt: null,
        date: { gte: p.range.start, lt: p.range.end },
        ...(method ? { paymentMethod: method } : {}),
      },
      orderBy: [{ date: "desc" }, { id: "desc" }],
      select: {
        amount: true,
        date: true,
        paymentMethod: true,
        paidFromRegister: true,
        note: true,
        attachment: true,
        category: { select: { name: true } },
        createdBy: { select: { name: true } },
      },
    });
    const rows: Row[] = list.map((e) => ({
      // Expense.date is a Dhaka calendar day stored as its midnight instant: emit the day itself.
      date: toDhakaYmd(e.date),
      category: displayName(e.category.name),
      method: e.paymentMethod,
      amount: money(dec(e.amount)),
      note: e.note,
      receipt: yesNo(!!e.attachment),
      paidFromRegister: yesNo(e.paidFromRegister),
      createdBy: displayName(e.createdBy.name),
    }));
    // Totals and the category breakdown follow the search (matching rows only).
    const f = filterRows(rows, EXPENSE_COLUMNS, p);
    const byCategory = new Map<string, Decimal>();
    for (const r of f.filtered) {
      const name = String(r.category);
      byCategory.set(name, (byCategory.get(name) ?? new Decimal(0)).add(dec(r.amount)));
    }
    const categoryNotes = [...byCategory.entries()]
      .sort(([an, a], [bn, b]) => b.comparedTo(a) || an.localeCompare(bn))
      .map(([name, amt]) => `${name}: ${money(amt)}`);
    return {
      columns: EXPENSE_COLUMNS,
      rows: f.rows,
      total: f.total,
      totals: { category: `${f.filtered.length} expenses`, amount: sumMoneyOf(f.filtered, "amount") },
      notes: [
        ...(categoryNotes.length ? [`By category: ${categoryNotes.join("; ")}`] : []),
        "Ingredients bought are in the Purchases report, not here.",
      ],
    };
  },
};

/* ------------------------------------------------------------ cash-register */

const REGISTER_COLUMNS: ReportColumn[] = [
  { key: "register", label: "Register", kind: "text" },
  { key: "cashier", label: "Cashier", kind: "text" },
  { key: "status", label: "Status", kind: "text" },
  { key: "openedAt", label: "Opened", kind: "datetime" },
  { key: "closedAt", label: "Closed", kind: "datetime" },
  { key: "opening", label: "Opening", kind: "money", align: "right" },
  { key: "sales", label: "Cash sales", kind: "money", align: "right" },
  { key: "refunds", label: "Cash refunds", kind: "money", align: "right" },
  { key: "expenses", label: "Expenses paid", kind: "money", align: "right" },
  { key: "purchases", label: "Purchases paid", kind: "money", align: "right" },
  { key: "deposits", label: "Deposits", kind: "money", align: "right" },
  { key: "withdrawals", label: "Withdrawals", kind: "money", align: "right" },
  { key: "expected", label: "Expected", kind: "money", align: "right" },
  { key: "counted", label: "Counted", kind: "money", align: "right" },
  { key: "difference", label: "Difference", kind: "money", align: "right" },
];

/**
 * Ruling P8-R4: the cash count (expected, counted, difference) follows the
 * /admin/register page: shown with register.manage or reports.financial,
 * otherwise all three are omitted together (never computed into a row).
 */
const COUNT_KEYS: ReadonlySet<string> = new Set(["expected", "counted", "difference"]);
export const canSeeCashCount = (user: AuthUser) =>
  hasPermission(user, "register.manage") || hasPermission(user, "reports.financial");

const MONEY_KEYS = ["opening", "sales", "refunds", "expenses", "purchases", "deposits", "withdrawals", "expected", "counted", "difference"] as const;

export const cashRegisterReport: ReportDefinition = {
  slug: "cash-register",
  title: "Cash register",
  description: "Every day opened at the till in the period: cash in and out, expected, counted and difference.",
  group: "Finance",
  permission: "reports.sales",
  async run(db: PrismaClient, user: AuthUser, p: ReportParams): Promise<ReportResult> {
    assertPermission(user, "reports.sales");
    const showCount = canSeeCashCount(user);
    const columns = showCount ? REGISTER_COLUMNS : REGISTER_COLUMNS.filter((c) => !COUNT_KEYS.has(c.key));
    const sessions = await db.cashRegisterSession.findMany({
      where: { branchId: user.branchId, openedAt: { gte: p.range.start, lt: p.range.end } },
      orderBy: [{ openedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        status: true,
        openedAt: true,
        closedAt: true,
        openingBalance: true,
        expectedBalance: true,
        countedBalance: true,
        difference: true,
        register: { select: { name: true } },
        user: { select: { name: true } },
      },
    });
    const txns = sessions.length
      ? await db.cashRegisterTransaction.findMany({
          where: { sessionId: { in: sessions.map((s) => s.id) } },
          select: { sessionId: true, type: true, amount: true },
        })
      : [];
    const bySession = new Map<number, { type: string; amount: { toString(): string } }[]>();
    for (const t of txns) {
      const list = bySession.get(t.sessionId) ?? [];
      list.push(t);
      bySession.set(t.sessionId, list);
    }
    const rows: Row[] = sessions.map((s) => {
      const list = bySession.get(s.id) ?? [];
      const sub = subtotalsByType(list);
      const row: Row = {
        register: displayName(s.register.name),
        cashier: displayName(s.user.name),
        status: s.status === "OPEN" ? "Open" : "Closed",
        openedAt: s.openedAt.toISOString(),
        closedAt: s.closedAt?.toISOString() ?? null,
        opening: money(dec(s.openingBalance)),
        sales: sub.CASH_SALE,
        refunds: sub.CASH_REFUND,
        expenses: sub.CASH_EXPENSE,
        purchases: sub.CASH_PURCHASE,
        deposits: sub.DEPOSIT,
        withdrawals: sub.WITHDRAWAL,
      };
      if (showCount) {
        // Closed: the expected stored at close (computed by the same formula); open: live.
        row.expected = s.expectedBalance ? money(dec(s.expectedBalance)) : computeExpected(s.openingBalance, list);
        row.counted = s.countedBalance ? money(dec(s.countedBalance)) : null;
        row.difference = s.difference ? money(dec(s.difference)) : null;
      }
      return row;
    });
    // Totals follow the search (matching days only).
    const f = filterRows(rows, columns, p);
    const totals: Row = { register: "Total", cashier: `${f.filtered.length} ${f.filtered.length === 1 ? "day" : "days"}` };
    for (const k of MONEY_KEYS) if (showCount || !COUNT_KEYS.has(k)) totals[k] = sumMoneyOf(f.filtered, k);
    return {
      columns,
      rows: f.rows,
      total: f.total,
      totals,
      notes: [
        ...(showCount ? [] : ["Expected, counted and difference need the till or financial reports permission."]),
        "Days opened in the period. Expected = opening + cash sales − cash refunds − expenses − purchases + deposits − withdrawals.",
        "Closed days show the expected cash stored at close; open days show it live.",
      ],
    };
  },
};

for (const def of [profitLossReport, purchasesReport, expensesReport, cashRegisterReport]) registerReport(def);
