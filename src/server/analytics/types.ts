/**
 * Dashboard read-model. Money is serialised as 2-dp strings (safe to pass to
 * client components); counts are numbers.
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

/** One Dhaka hour of the day (0 to 23) over the whole range. */
export type HourPoint = { hour: number; orders: number; sales: Money };
export type OrderTypeRow = { type: string; orders: number; sales: Money };
/** The same stretch of time just before the range. */
export type PreviousPeriod = { sales: Money; orders: number };

export type DashboardSeries = {
  byHour: HourPoint[];
  byOrderType: OrderTypeRow[];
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
  previous: PreviousPeriod;
  bestSellingItem: { name: string; pieces: number } | null;
  bestCategory: { name: string; sales: Money } | null;
  /** Unpaid, non-cancelled orders right now (not range-filtered, never counted as sales). */
  openOrders: { count: number; total: Money; oldestOpenedAt: string | null };
  recentOrders: RecentOrderRow[];
  series: DashboardSeries;
};
