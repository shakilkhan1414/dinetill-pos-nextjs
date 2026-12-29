/** Device-independent receipt content; `layout` fits it to a printer's columns. */
export type Align = "left" | "center" | "right";
export type Size = "normal" | "double";

export type Line =
  | { kind: "text"; text: string; align?: Align; bold?: boolean; size?: Size }
  | { kind: "row"; left: string; right: string; bold?: boolean; size?: Size }
  | { kind: "separator"; char?: "-" | "=" }
  | { kind: "feed"; lines?: number }
  | { kind: "logo"; src: string }
  | { kind: "cut" };

/** A physical printed line (`text` already fits the columns for its size). */
export type TextOut = { text: string; align: Align; bold: boolean; size: Size };
export type LaidOutLine = TextOut | { kind: "logo"; src: string } | { kind: "cut" } | { kind: "feed"; lines: number };

/** Amounts are 2dp decimal strings, formatted but never recomputed here. */
export type ReceiptData = {
  shop: {
    name: string;
    /** The shop's own logo (`/media/shop/…`), printed above the name. */
    logoUrl?: string | null;
    tagline?: string | null;
    address?: string | null;
    phone?: string | null;
    footer?: string | null;
    header?: string | null;
    /** BIN / VAT registration, trade licence…; printed under the phone line on receipts and bills. */
    businessInfo?: string | null;
    currencySymbol: string;
  };
  invoiceNo: string;
  /** ISO timestamp; printed in Dhaka time (UTC+6). */
  issuedAt: string;
  cashierName: string;
  orderType: string;
  tableNo?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  items: {
    name: string;
    variant: string;
    quantity: number;
    /** Including the add-ons. */
    unitPrice: string;
    /** Add-ons, one row each. */
    extras?: string[];
    lineTotal: string;
    /** Before the item discount (unitPrice × qty); shown instead of lineTotal when given. */
    gross?: string;
    /** Item discount amount; a row is added when > 0. */
    discount?: string;
  }[];
  subtotal: string;
  discount: string;
  tax: string;
  /** e.g. "VAT 5%" or "Incl. VAT 5%"; default "Tax". */
  taxLabel?: string;
  /** Packaging, service charge and delivery fee; a row each when non-zero. */
  packaging?: string;
  serviceCharge?: string;
  deliveryCharge?: string;
  /** Grand-total rounding; a row is added when non-zero. */
  rounding?: string;
  total: string;
  paid: string;
  change: string;
  payments: { method: string; amount: string }[];
  isBill: boolean;
  isReprint?: boolean;
};

/** A refund slip: what was given back on an earlier sale. Amounts are 2dp strings. */
export type RefundSlipData = {
  shop: ReceiptData["shop"];
  /** The original sale's invoice. */
  invoiceNo: string;
  refundId: number;
  /** ISO timestamp of the refund; printed in Dhaka time. */
  refundedAt: string;
  /** Who made the refund. */
  staffName: string;
  items: { name: string; variant: string; quantity: number; amount: string }[];
  total: string;
  /** Payment method code, e.g. "CASH". */
  method: string;
  reason: string;
};

export type KitchenTicketData = {
  invoiceNo: string;
  issuedAt: string;
  orderType: string;
  tableNo?: string | null;
  customerName?: string | null;
  cashierName: string;
  items: { name: string; variant: string; quantity: number; extras?: string[]; note?: string | null }[];
  orderNote?: string | null;
  isReprint?: boolean;
};

export type TestPageInfo = { printerName: string; charsPerLine: number; paperWidthMm: number };
