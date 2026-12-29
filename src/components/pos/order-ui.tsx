import { Bike, ShoppingBag, Utensils, type LucideProps } from "lucide-react";
import Badge from "@/components/ui/Badge";
import { ORDER_TYPE_LABELS, type OrderTypeKey } from "@/server/pos/schemas";
import type { Tone } from "@/theme/tokens";

/** How orders are named and labelled everywhere: the till, the floor, the kitchen and the back office. */

export const STATUS_META: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: "New", tone: "neutral" },
  PREPARING: { label: "Preparing", tone: "warn" },
  READY: { label: "Ready", tone: "good" },
  SERVED: { label: "Served", tone: "info" },
  COMPLETED: { label: "Paid", tone: "good" },
  CANCELLED: { label: "Cancelled", tone: "bad" },
};

export function StatusBadge({ status }: { status: string }) {
  const m = STATUS_META[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

export function OrderTypeIcon({ type, ...props }: { type: string } & LucideProps) {
  if (type === "DELIVERY") return <Bike aria-hidden {...props} />;
  if (type === "TAKEAWAY") return <ShoppingBag aria-hidden {...props} />;
  return <Utensils aria-hidden {...props} />;
}

export const orderTypeLabel = (type: string): string => ORDER_TYPE_LABELS[type as OrderTypeKey] ?? type;

/** "Table 4", the customer's name, or the order type. */
export function orderTitle(o: { tableNo: string | null; customerName: string | null; orderType: string }): string {
  if (o.tableNo) return `Table ${o.tableNo}`;
  return o.customerName ?? orderTypeLabel(o.orderType);
}

/** "just now", "12 min", "1 h 05". */
export function elapsed(from: Date | string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(from).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, "0")}`;
}

export const itemsLabel = (n: number): string => `${n} ${n === 1 ? "item" : "items"}`;
