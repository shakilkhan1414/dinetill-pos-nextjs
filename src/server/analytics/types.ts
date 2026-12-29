/**
 * Dashboard read-model. Money is serialised as 2-dp strings (safe to pass to
 * client components); counts are numbers. Stock quantities are 3-dp strings.
 */

export type Money = string;

export type DashboardKpis = {
  totalSales: Money;
  orders: number;
  piecesSold: number;
  netSales: Money;
  discounts: Money;
  tax: Money;
  refunds: Money;
  avgOrderValue: Money;
  /** Present only with `reports.financial`. */
  expenses?: Money;
  purchases?: Money;
  cogs?: Money;
  estimatedProfit?: Money;
};

export type RecentOrderRow = {
  id: number;
  invoiceNo: string;
  /** ISO instant (UTC). */
  completedAt: string;
  cashierName: string;
  total: Money;
  paymentMethods: string[];
};

export type SeriesPoint = { sales: Money; orders: number; pieces: number };
export type DailyPoint = SeriesPoint & { date: string };
/** `start` = Dhaka date (YYYY-MM-DD) of the week's first day. */
export type WeeklyPoint = SeriesPoint & { start: string };
export type MonthlyPoint = SeriesPoint & { month: string };
export type YearlyPoint = SeriesPoint & { year: string };

export type CategoryRow = { name: string; sales: Money; pieces: number };
export type ProductRow = { name: string; sales: Money; quantity: number; pieces: number };
export type PaymentMethodRow = { method: string; amount: Money; count: number };
export type EmployeeRow = { userId: number; name: string; orders: number; sales: Money; pieces: number };

export type DashboardSeries = {
  daily: DailyPoint[];
  weekly: WeeklyPoint[];
  monthly: MonthlyPoint[];
  yearly: YearlyPoint[];
  byCategory: CategoryRow[];
  byProduct: ProductRow[];
  byPaymentMethod: PaymentMethodRow[];
  byEmployee: EmployeeRow[];
};

export type DashboardData = {
  range: { start: string; end: string };
  kpis: DashboardKpis;
  bestSellingItem: { name: string; pieces: number } | null;
  bestCategory: { name: string; sales: Money } | null;
  /** Unpaid, non-cancelled orders right now (not range-filtered, never counted as sales). */
  openOrders: { count: number; total: Money; oldestOpenedAt: string | null };
  recentOrders: RecentOrderRow[];
  series: DashboardSeries;
};
