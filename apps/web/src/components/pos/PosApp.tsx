"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Alert from "@mui/material/Alert";
import Badge from "@mui/material/Badge";
import Box from "@mui/material/Box";
import GlobalStyles from "@mui/material/GlobalStyles";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import ListItemIcon from "@mui/material/ListItemIcon";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Snackbar from "@mui/material/Snackbar";
import Typography from "@mui/material/Typography";
import { ArrowLeftRight, ChevronDown, ClipboardList, LayoutDashboard, Lock, PackagePlus, ReceiptText } from "lucide-react";
import CloseShiftDialog from "@/app/(admin)/admin/register/CloseShiftDialog";
import MovementDialog from "@/app/(admin)/admin/register/MovementDialog";
import { formatBDT } from "@/lib/money";
import {
  addItemsAction,
  currentShiftAction,
  payOrderAction,
  cancelOrderAction,
  getOrderAction,
  listOpenOrdersAction,
  placeOrderAction,
  removeItemAction,
  setOrderStatusAction,
  updateItemAction,
} from "@/app/(pos)/pos/actions";
import Logo from "@/components/brand/Logo";
import LinkButton from "@/components/LinkButton";
import type { ActionResult } from "@/server/action";
import type { Campaign } from "@/server/campaigns/rules";
import { useCampaigns } from "./use-campaigns";
import type { MenuCategory, MenuVariant } from "@/server/pos/menu";
import type { OpenOrderCard, OrderLineView, OrderView } from "@/server/pos/orders";
import type { PricingSettings } from "@/server/pos/pricing";
import type { PayOrderResult } from "@/server/pos/payments";
import { SHIFT_ALREADY_CLOSED } from "@/server/register/schemas";
import { ALREADY_PAID, OPEN_SHIFT_FIRST, ORDER_CLOSED, ORDER_NOT_FOUND, type OpenOrderStatus } from "@/server/pos/schemas";
import type { OpenShift, RegisterOption } from "@/server/pos/shifts";
import { brand } from "@/theme/theme";
import BillPreview from "./BillPreview";
import Cart from "./Cart";
import {
  cartReducer,
  cartStorageKey,
  createCart,
  deserializeCart,
  newIdempotencyKey,
  serializeCart,
  toCartItems,
  toPlaceOrderInput,
  cartDiscount,
  previewTotals,
  priceChangedNotice,
  type CartProduct,
} from "./cart-store";
import CategoryRail, { type RailItem } from "./CategoryRail";
import { remainingAfterSubmit } from "./draft-submit";
import MySalesDrawer from "./MySalesDrawer";
import MyShiftsDrawer from "./MyShiftsDrawer";
import OpenOrders, { orderTitle } from "./OpenOrders";
import OrderDetailsPanel, { type PanelBusy } from "./OrderDetailsPanel";
import PaymentDialog from "./PaymentDialog";
import ProductGrid, { type PosProduct } from "./ProductGrid";
import type { ReceiptShop } from "./receipt-lines";
import ShiftDialog from "./ShiftDialog";
import VariantPicker from "./VariantPicker";
import { kitchenRetry, kitchenToast, shouldSendKitchen, usePrinting } from "./use-printing";

export type PosSettings = {
  pricing: PricingSettings;
  requireRegisterSession: boolean;
  receipt: ReceiptShop;
};

export type PosUser = {
  id: number;
  canDiscount: boolean;
  canModify: boolean;
  canCancel: boolean;
  canAdmin: boolean;
  /** orders.view_own: the "My sales" drawer. */
  canViewSales: boolean;
  /** register.manage: may open the printable cash report after closing. */
  canManageRegister: boolean;
  /** Own discount limit: Employee.maxDiscountPercent. */
  maxDiscountPercent: string;
};

type Props = {
  user: PosUser;
  userMenu: ReactNode;
  menu: MenuCategory[];
  settings: PosSettings;
  initialShift: OpenShift | null;
  registers: RegisterOption[];
  initialOpenOrders: OpenOrderCard[];
  initialCampaigns: Campaign[];
  serverNow: string;
};

/** One opening of the payment dialog; `key` is its payment idempotency key. */
type PaySession = { order: OrderView; key: string; open: boolean; paid?: PayOrderResult };

type Toast = { id: number; message: string; severity: "success" | "error" | "info"; action?: { label: string; run: () => void } };

const NETWORK_ERROR = "Couldn't reach the server — nothing was lost. Try again.";
const OPEN_STATES = new Set(["PENDING", "PREPARING", "READY", "SERVED"]);
const ALL = "all";
const POPULAR = "popular";

const timeFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Dhaka" });

function cardOf(o: OrderView): OpenOrderCard {
  return {
    id: o.id,
    invoiceNo: o.invoiceNo,
    orderType: o.orderType,
    tableNo: o.tableNo,
    customerName: o.customerName,
    status: o.status,
    total: o.total,
    itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
    createdAt: o.createdAt,
    cashierName: o.cashierName,
  };
}

const isOpen = (o: OrderView) => o.paymentStatus === "UNPAID" && OPEN_STATES.has(o.status);

function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/** Size of the whole till (text, buttons, popups). 1 = normal; lower fits more on screen. */
const POS_SCALE = 0.9;

/** The selling screen: top bar, category rail, product grid, cart / open-order panel. */
export default function PosApp({ user, userMenu, menu, settings, initialShift, registers, initialOpenOrders, initialCampaigns, serverNow }: Props) {
  /* ------------------------------------------------------------ cart */
  const [cart, dispatch] = useReducer(cartReducer, "", createCart);
  const [draft, draftDispatch] = useReducer(cartReducer, "", createCart);
  // The cart has no key until it is restored from localStorage after mount.
  const hydrated = cart.idempotencyKey !== "";
  const storageKey = cartStorageKey(user.id);

  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(storageKey);
    } catch {
      /* storage unavailable: start fresh */
    }
    dispatch({ type: "replace", cart: deserializeCart(raw, newIdempotencyKey()) });
  }, [storageKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(storageKey, serializeCart(cart));
    } catch {
      /* quota / private mode: the in-memory cart still works */
    }
  }, [cart, hydrated, storageKey]);

  /* ----------------------------------------------------------- state */
  const [shift, setShift] = useState(initialShift);
  // A page served from the browser's cache can carry a stale "no open day": confirm with the server before asking for opening cash.
  const [shiftChecked, setShiftChecked] = useState(initialShift !== null || !settings.requireRegisterSession);
  useEffect(() => {
    if (shiftChecked) return;
    let alive = true;
    currentShiftAction()
      .then((res) => {
        if (alive && res.ok && res.data) setShift(res.data);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setShiftChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [shiftChecked]);
  const [shiftMenu, setShiftMenu] = useState<HTMLElement | null>(null);
  const [closingShift, setClosingShift] = useState<OpenShift | null>(null);
  const [movementOpen, setMovementOpen] = useState(false);
  const [openOrders, setOpenOrders] = useState(initialOpenOrders);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [salesOpen, setSalesOpen] = useState(false);
  const [shiftsOpen, setShiftsOpen] = useState(false);
  const [activeOrder, setActiveOrder] = useState<OrderView | null>(null);
  const [loadingOrderId, setLoadingOrderId] = useState<number | null>(null);
  const [busy, setBusy] = useState<PanelBusy>(null);
  /** The panel action in flight (mirrors `busy` synchronously); null when idle. */
  const busyRef = useRef<PanelBusy>(null);
  const [placing, setPlacing] = useState(false);
  const placingRef = useRef(false);
  const [category, setCategory] = useState(ALL);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [picker, setPicker] = useState<PosProduct | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const searchRef = useRef<HTMLInputElement>(null);
  const [pay, setPay] = useState<PaySession | null>(null);
  const [bill, setBill] = useState<OrderView | null>(null);

  const notify = useCallback((message: string, severity: Toast["severity"] = "success", action?: Toast["action"]) => {
    setToast({ id: Date.now(), message, severity, action });
  }, []);

  /* -------------------------------------------------------- printing */
  const printing = usePrinting();
  const [kitchenPrintingId, setKitchenPrintingId] = useState<number | null>(null);

  /**
   * Kitchen ticket, fire-and-forget: new items after place / add (the server sends
   * each item once), "Send to kitchen" for items never sent, or a REPRINT of
   * everything sent. Only a toast on trouble. `manual` = from a panel button (spinner).
   */
  function sendKitchen(orderId: number, opts: { reprint?: boolean; manual?: boolean } = {}) {
    const { reprint = false, manual = reprint } = opts;
    if (!manual && !shouldSendKitchen(printing.status)) return;
    if (manual) setKitchenPrintingId(orderId);
    void printing
      .print({ kind: "KITCHEN", orderId, ...(reprint ? { reprint: true } : {}) })
      .then((run) => {
        // A job marks the items sent (even if printing then failed): show the order as it is now (O4).
        if (run.ticket && !reprint) void refetchOrder(orderId);
        if (manual && run.nothing) {
          notify(reprint ? "Nothing has been sent to the kitchen yet" : "Everything is already in the kitchen", "info");
          if (!reprint) void refetchOrder(orderId);
          return;
        }
        const t = kitchenToast(run.outcome);
        if (t) {
          const retry = kitchenRetry(run);
          notify(
            t.message,
            t.severity,
            run.outcome.status === "FAILED"
              ? { label: retry.reprint ? "Reprint" : "Retry", run: () => sendKitchen(orderId, { reprint: retry.reprint, manual: true }) }
              : undefined,
          );
        } else if (manual) notify(reprint ? "Kitchen ticket reprinted" : "Sent to the kitchen");
      })
      .finally(() => {
        if (manual) setKitchenPrintingId((id) => (id === orderId ? null : id));
      });
  }

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const shiftRequired = settings.requireRegisterSession && !shift;

  /* ------------------------------------------------------- campaigns */
  const campaigns = useCampaigns(initialCampaigns, serverNow);
  // While a campaign runs the cashier gives no discount of their own.
  const canDiscount = user.canDiscount && !campaigns.live;
  useEffect(() => {
    if (campaigns.live && cart.discountValue !== "") dispatch({ type: "dropDiscount" });
  }, [campaigns.live, cart.discountValue]);

  /* ------------------------------------------------------------ menu */
  const products = useMemo<PosProduct[]>(
    () => menu.flatMap((c) => c.products.map((p) => ({ ...p, categoryId: c.id, categoryName: c.name, isMomo: c.isMomo }))),
    [menu],
  );

  const railItems = useMemo<RailItem[]>(
    () => [
      { id: ALL, label: "All items", count: products.length, kind: "all" },
      { id: POPULAR, label: "Popular", count: products.filter((p) => p.isPopular).length, kind: "popular" },
      ...menu.map<RailItem>((c) => ({
        id: `c${c.id}`,
        label: c.name,
        count: c.products.length,
        isMomo: c.isMomo,
        kind: "category",
      })),
    ],
    [menu, products],
  );

  const visible = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (q) {
      const words = q.split(/\s+/);
      return products.filter((p) => {
        const hay = `${p.name} ${p.categoryName}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    if (category === POPULAR) return products.filter((p) => p.isPopular);
    if (category === ALL) return products;
    return products.filter((p) => `c${p.categoryId}` === category);
  }, [products, deferredQuery, category]);

  const { unitOff } = campaigns;
  const priced = useMemo(
    () =>
      visible.map((p) => ({
        ...p,
        variants: p.variants.map((v) => {
          const off = unitOff(p.id, v.price);
          return Number(off) > 0 ? { ...v, salePrice: (Number(v.price) - Number(off)).toFixed(2) } : v;
        }),
      })),
    [visible, unitOff],
  );

  const heading = deferredQuery.trim()
    ? "Search results"
    : (railItems.find((r) => r.id === category)?.label ?? "All items");

  /* ---------------------------------------------------- open orders */
  const refreshOrders = useCallback(async (silent = false) => {
    if (!silent) setOrdersLoading(true);
    try {
      const res = await listOpenOrdersAction();
      if (res.ok) setOpenOrders(res.data);
      else if (!silent) notify(res.error, "error");
    } catch {
      if (!silent) notify(NETWORK_ERROR, "error");
    } finally {
      if (!silent) setOrdersLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshOrders(true);
    }, 30_000);
    return () => window.clearInterval(t);
  }, [refreshOrders]);

  const syncCard = useCallback((o: OrderView) => {
    setOpenOrders((list) => {
      const rest = list.filter((c) => c.id !== o.id);
      if (!isOpen(o)) return rest;
      const next = [...rest, cardOf(o)];
      return next.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id - b.id);
    });
  }, []);

  const openOrder = useCallback(
    async (id: number) => {
      setLoadingOrderId(id);
      try {
        const res = await getOrderAction({ id });
        if (!res.ok) {
          notify(res.error, "error");
          void refreshOrders(true);
          return;
        }
        if (!isOpen(res.data)) {
          notify(ORDER_CLOSED, "info");
          syncCard(res.data);
          return;
        }
        setActiveOrder(res.data);
        draftDispatch({ type: "clear", newKey: "" });
        setDrawerOpen(false);
      } catch {
        notify(NETWORK_ERROR, "error");
      } finally {
        setLoadingOrderId(null);
      }
    },
    [notify, refreshOrders, syncCard],
  );

  /* ---------------------------------------------------- cart actions */
  // Product taps go to the open order's draft when one is loaded; a ref keeps the callbacks stable.
  const activeRef = useRef<OrderView | null>(null);
  useEffect(() => {
    activeRef.current = activeOrder;
  }, [activeOrder]);

  const addVariant = useCallback((p: PosProduct, v: MenuVariant) => {
    // Locked while a place / add-to-order request is in flight: taps would land in a cart being sent.
    if (placingRef.current || (activeRef.current && busyRef.current === "add")) {
      notify("Please wait — sending items…", "info");
      return;
    }
    if (activeRef.current && busyRef.current) {
      notify("Please wait — saving the order…", "info");
      return;
    }
    const item: CartProduct = {
      productId: p.id,
      variantId: v.id,
      productName: p.name,
      variantName: v.name,
      unitPrice: v.price,
    };
    (activeRef.current ? draftDispatch : dispatch)({ type: "add", item });
  }, [notify]);

  const pick = useCallback(
    (p: PosProduct) => {
      if (p.variants.length === 1) addVariant(p, p.variants[0]);
      else setPicker(p);
    },
    [addVariant],
  );

  async function placeOrder() {
    if (placingRef.current || cart.lines.length === 0) return;
    if (shiftRequired) {
      notify(OPEN_SHIFT_FIRST, "error");
      return;
    }
    placingRef.current = true;
    setPlacing(true);
    // Mark the attempt: an unchanged retry keeps the key, a later edit rotates it.
    dispatch({ type: "attempted", nextKey: newIdempotencyKey() });
    const shown = previewTotals(
      cart.lines,
      settings.pricing,
      canDiscount ? cartDiscount(cart) : undefined,
      cart.orderType,
      campaigns.unitOff,
    ).totals?.total;
    try {
      const res = await placeOrderAction(toPlaceOrderInput(cart));
      if (res.ok) {
        const o = res.data;
        dispatch({ type: "placed", newKey: newIdempotencyKey() });
        syncCard(o);
        const changed = priceChangedNotice(shown, o.total);
        if (changed) campaigns.refresh();
        notify(`Order ${o.invoiceNo} placed · ${changed ?? orderTitle(o)}`, changed ? "info" : "success", {
          label: "Open",
          run: () => void openOrder(o.id),
        });
        sendKitchen(o.id);
      } else {
        notify(res.error, "error");
        campaigns.refresh(); // the refusal may be a campaign that just started
        if (res.error === OPEN_SHIFT_FIRST) setShift(null);
      }
    } catch {
      notify(NETWORK_ERROR, "error");
      // The server may have placed it: show it in the open list before the cashier edits and retries.
      void refreshOrders(true);
    } finally {
      placingRef.current = false;
      setPlacing(false);
    }
  }

  function clearCart() {
    dispatch({ type: "clear", newKey: newIdempotencyKey() });
  }

  /* ---------------------------------------------- open-order actions */
  async function runPanel(
    key: Exclude<PanelBusy, null>,
    call: () => Promise<ActionResult<OrderView>>,
    success?: string,
    onNetworkError?: () => void,
  ): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = key;
    setBusy(key);
    try {
      const res = await call();
      if (res.ok) {
        syncCard(res.data);
        setActiveOrder(isOpen(res.data) ? res.data : null);
        if (success) notify(success);
        return true;
      }
      notify(res.error, "error");
      if (res.error === ORDER_CLOSED || res.error === ORDER_NOT_FOUND) {
        setActiveOrder(null);
        void refreshOrders(true);
      }
      return false;
    } catch {
      notify(NETWORK_ERROR, "error");
      onNetworkError?.();
      return false;
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  }

  /** One request key per draft submission: reused on retry, renewed when the draft or order changes. */
  const addRequest = useRef<{ key: string; sig: string } | null>(null);

  async function addToOrder() {
    if (!activeOrder || draft.lines.length === 0) return;
    const orderId = activeOrder.id;
    const items = toCartItems(draft.lines);
    const sig = JSON.stringify([orderId, items]);
    if (addRequest.current?.sig !== sig) addRequest.current = { key: newIdempotencyKey(), sig };
    const requestKey = addRequest.current.key;
    const sent = draft.lines;
    const lineSum = (lines: { lineTotal: string }[]) => lines.reduce((n, l) => n + Number(l.lineTotal), 0);
    const shown = previewTotals(sent, settings.pricing, undefined, activeOrder.orderType, campaigns.unitOff).totals?.subtotal;
    const before = lineSum(activeOrder.items);
    let added: string | undefined;
    const ok = await runPanel(
      "add",
      async () => {
        const res = await addItemsAction({ orderId, items, requestKey });
        if (res.ok) added = (lineSum(res.data.items) - before).toFixed(2);
        return res;
      },
      "Items added to the order",
      () => void refetchOrder(orderId),
    );
    if (ok) {
      addRequest.current = null;
      const changed = added === undefined ? null : priceChangedNotice(shown, added);
      if (changed) {
        campaigns.refresh();
        notify(`Items added · ${changed}`, "info");
      }
      sendKitchen(orderId);
      // Clear only what was sent; anything added meanwhile stays in the draft.
      const latest = draftCartRef.current;
      const rest = remainingAfterSubmit(latest.lines, sent);
      draftDispatch(rest.length ? { type: "replace", cart: { ...latest, lines: rest } } : { type: "clear", newKey: "" });
    }
  }

  /** After a network error: the server may have applied the request, so show the order as it is now. */
  async function refetchOrder(orderId: number) {
    try {
      const res = await getOrderAction({ id: orderId });
      if (!res.ok) return;
      syncCard(res.data);
      setActiveOrder((a) => (a?.id === orderId ? (isOpen(res.data) ? res.data : null) : a));
    } catch {
      /* still offline: the next action retries */
    }
  }

  const setStatus = (status: OpenOrderStatus) =>
    activeOrder && runPanel("status", () => setOrderStatusAction({ orderId: activeOrder.id, status }));

  const setQuantity = (item: OrderLineView, quantity: number) =>
    activeOrder &&
    runPanel(`item:${item.id}`, () => updateItemAction({ orderId: activeOrder.id, itemId: item.id, patch: { quantity } }));

  const removeItem = (item: OrderLineView) =>
    activeOrder &&
    runPanel(
      `item:${item.id}`,
      () => removeItemAction({ orderId: activeOrder.id, itemId: item.id }),
      `${item.productName} removed`,
    );

  const cancelOrder = async () =>
    activeOrder
      ? runPanel("cancel", () => cancelOrderAction({ orderId: activeOrder.id }), "Order cancelled")
      : false;

  /* ------------------------------------------------------ draft guard */
  const [discardAsk, setDiscardAsk] = useState<null | { count: number; run: () => void }>(null);
  /** Leaving open-order mode drops the unsent draft: ask first when there is one. */
  function leaveOrder(run: () => void) {
    const count = draft.lines.reduce((n, l) => n + l.quantity, 0);
    if (activeOrder && count > 0) setDiscardAsk({ count, run });
    else run();
  }

  /* -------------------------------------------------------- checkout */
  function takePayment(order: OrderView) {
    if (shiftRequired) {
      notify(OPEN_SHIFT_FIRST, "error");
      return;
    }
    if (draftRef.current > 0) {
      notify("Add the new items to the order (or remove them) before taking payment", "info");
      return;
    }
    // After a network error the payment may have gone through: reuse that key so a
    // retry returns the first result instead of risking a second payment.
    const pending = pendingPayKeys.current.get(order.id);
    const key = pending ?? newIdempotencyKey();
    setPay({ order, key, open: true });
    // Refresh in the background: another till may have changed (or paid) the order since it was opened.
    void getOrderAction({ id: order.id })
      .then((res) => {
        if (!res.ok) return;
        const o = res.data;
        if (isOpen(o)) {
          setActiveOrder((a) => (a?.id === o.id ? o : a));
          setPay((p) => (p && p.key === key && p.open ? { ...p, order: o } : p));
          return;
        }
        if (o.paymentStatus !== "UNPAID" && pendingPayKeys.current.get(o.id) === key) {
          // Was it our earlier (unanswered) attempt? Replaying the request with the same key returns
          // the first result only if that key paid this order; otherwise the server answers
          // "already paid" (no tenders are applied either way).
          void payOrderAction({ orderId: o.id, paymentIdempotencyKey: key, tenders: [] })
            .then((r) => {
              if (r.ok) {
                setPay((p) => (p && p.key === key && p.open ? { ...p, order: r.data.order, paid: r.data } : p));
                onPaid(r.data);
              } else {
                pendingPayKeys.current.delete(o.id);
                closePaidElsewhere(key, o, "Paid on another till");
              }
            })
            .catch(() => closePaidElsewhere(key, o, ALREADY_PAID));
          return;
        }
        closePaidElsewhere(key, o, o.paymentStatus !== "UNPAID" ? ALREADY_PAID : ORDER_CLOSED);
      })
      .catch(() => {});
  }

  /** The order was paid or cancelled elsewhere: close the payment dialog and say so. */
  function closePaidElsewhere(key: string, o: OrderView, message: string) {
    setPay((p) => (p && p.key === key ? { ...p, open: false } : p));
    notify(message, "info");
    syncCard(o);
    setActiveOrder((a) => (a?.id === o.id ? null : a));
  }
  /** Payment keys whose request got no answer (network error), per order id. */
  const pendingPayKeys = useRef(new Map<number, string>());
  const takePaymentRef = useRef(takePayment);
  const draftRef = useRef(0);
  const draftCartRef = useRef(draft);
  useEffect(() => {
    takePaymentRef.current = takePayment;
    draftRef.current = draft.lines.length;
    draftCartRef.current = draft;
  });

  function onPaid({ order }: PayOrderResult) {
    pendingPayKeys.current.delete(order.id);
    syncCard(order);
    setActiveOrder((a) => (a?.id === order.id ? null : a));
    draftDispatch({ type: "clear", newKey: "" });
  }

  function onPayError(orderId: number, message: string) {
    // A definitive answer: nothing was charged with that key.
    pendingPayKeys.current.delete(orderId);
    if (message === OPEN_SHIFT_FIRST) setShift(null);
    if (message === ORDER_CLOSED || message === ORDER_NOT_FOUND || message === ALREADY_PAID) {
      setActiveOrder(null);
      void refreshOrders(true);
    }
  }

  /* -------------------------------------------------------- keyboard */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !isTyping(e.target) && !document.querySelector(".MuiDialog-root, .MuiDrawer-modal")) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
      if (e.key === "F9") {
        e.preventDefault();
        const o = activeRef.current;
        if (o && !busyRef.current && !document.querySelector(".MuiDialog-root, .MuiDrawer-modal")) takePaymentRef.current(o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ---------------------------------------------------------- render */
  const panel = { borderRadius: "18px", display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden" } as const;

  return (
    <Box sx={{ height: `calc(100dvh / ${POS_SCALE})`, display: "flex", flexDirection: "column", bgcolor: "background.default", "@media print": { height: "auto" } }}>
      {/* On <html> so dialogs and menus scale too; screen only, so receipts print at full size. */}
      <GlobalStyles styles={{ "@media screen": { html: { zoom: POS_SCALE } } }} />
      <Box
        component="header"
        sx={{
          height: 64,
          flexShrink: 0,
          px: 2.5,
          display: "flex",
          alignItems: "center",
          gap: 2,
          bgcolor: brand.charcoal,
          color: brand.cream,
          backgroundImage: "radial-gradient(28rem 10rem at 0% 0%, rgba(178,58,40,0.55), transparent 70%)",
        }}
      >
        <Logo size={34} tone="light" horizontal />
        <Box sx={{ flex: 1 }} />
        {shift && settings.requireRegisterSession ? (
          <ButtonBase
            title={`Day started on ${shift.registerName} at ${timeFmt.format(new Date(shift.openedAt))}`}
            aria-haspopup="menu"
            aria-expanded={shiftMenu !== null}
            aria-label={`${shift.registerName} · opened ${timeFmt.format(new Date(shift.openedAt))}: menu (end day, cash in/out)`}
            onClick={(e) => setShiftMenu(e.currentTarget)}
            sx={{
              color: "inherit",
              "&:hover": { bgcolor: "rgba(251,246,238,0.18)" },
              display: "flex",
              minWidth: 0,
              flexShrink: 1,
              whiteSpace: "nowrap",
              alignItems: "center",
              gap: 1,
              px: 1.5,
              height: 34,
              borderRadius: 99,
              bgcolor: "rgba(251,246,238,0.1)",
              border: "1px solid rgba(251,246,238,0.14)",
              fontSize: 13.5,
              fontWeight: 700,
            }}
          >
            <Box
              sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: "#5BD38A", boxShadow: "0 0 0 3px rgba(91,211,138,0.25)" }}
            />
            {shift.registerName}
            <Box component="span" sx={{ display: { xs: "none", md: "inline" } }}>
              · opened {timeFmt.format(new Date(shift.openedAt))}
            </Box>
            <ChevronDown size={16} />
          </ButtonBase>
        ) : null}
        <Menu
          anchorEl={shiftMenu}
          open={shiftMenu !== null && shift !== null}
          onClose={() => setShiftMenu(null)}
          slotProps={{ paper: { sx: { borderRadius: "14px", minWidth: 220 } } }}
        >
          <MenuItem
            onClick={() => {
              setShiftMenu(null);
              setMovementOpen(true);
            }}
            sx={{ minHeight: 48 }}
          >
            <ListItemIcon>
              <ArrowLeftRight size={18} />
            </ListItemIcon>
            Cash in / out
          </MenuItem>
          <MenuItem
            onClick={() => {
              setShiftMenu(null);
              setClosingShift(shift);
            }}
            sx={{ minHeight: 48 }}
          >
            <ListItemIcon>
              <Lock size={18} />
            </ListItemIcon>
            End day
          </MenuItem>
          <MenuItem
            onClick={() => {
              setShiftMenu(null);
              setShiftsOpen(true);
            }}
            sx={{ minHeight: 48 }}
          >
            <ListItemIcon>
              <ClipboardList size={18} />
            </ListItemIcon>
            Past days
          </MenuItem>
        </Menu>
        {user.canViewSales ? (
          <Button
            onClick={() => setSalesOpen(true)}
            startIcon={<ReceiptText size={20} />}
            sx={{
              color: brand.cream,
              minHeight: 44,
              px: 2,
              whiteSpace: "nowrap",
              flexShrink: 0,
              bgcolor: "rgba(251,246,238,0.08)",
              "&:hover": { bgcolor: "rgba(251,246,238,0.16)" },
            }}
          >
            My sales
          </Button>
        ) : null}
        <Button
          onClick={() => {
            setDrawerOpen(true);
            void refreshOrders();
          }}
          startIcon={
            <Badge
              badgeContent={openOrders.length}
              color="secondary"
              max={99}
              sx={{ "& .MuiBadge-badge": { fontWeight: 800, color: brand.charcoal } }}
            >
              <ClipboardList size={20} />
            </Badge>
          }
          sx={{
            color: brand.cream,
            minHeight: 44,
            px: 2,
            whiteSpace: "nowrap",
            flexShrink: 0,
            bgcolor: "rgba(251,246,238,0.08)",
            "&:hover": { bgcolor: "rgba(251,246,238,0.16)" },
          }}
        >
          Open orders
        </Button>
        {user.canAdmin ? (
          <LinkButton
            href="/admin"
            size="small"
            startIcon={<LayoutDashboard size={16} />}
            sx={{ color: brand.cream, display: { xs: "none", lg: "inline-flex" } }}
          >
            Back office
          </LinkButton>
        ) : null}
        {userMenu}
      </Box>

      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          p: 2,
          gap: 2,
          display: "grid",
          gridTemplateColumns: { xs: "1fr", md: "230px minmax(0,1fr) 380px", xl: "260px minmax(0,1fr) 420px" },
          gridTemplateRows: { xs: "auto 1fr auto", md: "minmax(0,1fr)" },
        }}
      >
        <Paper variant="outlined" component="section" aria-label="Categories" sx={panel}>
          <CategoryRail items={railItems} selected={category} onSelect={(id) => {
            setCategory(id);
            setQuery("");
          }} />
        </Paper>

        <Paper variant="outlined" component="section" aria-label="Products" sx={panel}>
          {activeOrder ? (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1.25,
                px: 2,
                py: 1,
                bgcolor: "rgba(232,163,61,0.16)",
                borderBottom: "1px solid rgba(232,163,61,0.35)",
              }}
            >
              <PackagePlus size={18} color={brand.redDark} />
              <Typography sx={{ flex: 1, fontWeight: 700, fontSize: 14.5 }} noWrap>
                Adding items to {orderTitle(activeOrder)} · {activeOrder.invoiceNo}
              </Typography>
              <Button size="small" onClick={() => leaveOrder(() => setActiveOrder(null))} sx={{ minHeight: 44, px: 1.5 }}>
                Back to new order
              </Button>
            </Box>
          ) : null}
          <ProductGrid
            products={priced}
            heading={heading}
            query={query}
            onQuery={setQuery}
            onPick={pick}
            searchRef={searchRef}
          />
        </Paper>

        <Paper variant="outlined" component="section" aria-label={activeOrder ? "Open order" : "Cart"} sx={panel}>
          {activeOrder ? (
            <OrderDetailsPanel
              key={activeOrder.id}
              order={activeOrder}
              draft={draft}
              draftDispatch={draftDispatch}
              settings={settings}
              canDiscount={canDiscount}
              campaignOff={campaigns.unitOff}
              canModify={user.canModify || activeOrder.status === "PENDING"}
              canCancel={user.canCancel || activeOrder.status === "PENDING"}
              busy={busy}
              now={now}
              onBack={() => leaveOrder(() => setActiveOrder(null))}
              onAddItems={addToOrder}
              onSetStatus={setStatus}
              onSetQuantity={setQuantity}
              onRemoveItem={removeItem}
              onCancel={cancelOrder}
              onBillPreview={setBill}
              onTakePayment={takePayment}
              kitchenTickets={printing.status?.kitchenTickets ?? false}
              onSendKitchen={(o) => sendKitchen(o.id, { manual: true })}
              onReprintKitchen={printing.status?.kitchenTickets ? (o) => sendKitchen(o.id, { reprint: true }) : undefined}
              kitchenPrinting={kitchenPrintingId === activeOrder.id}
            />
          ) : hydrated ? (
            <Cart
              cart={cart}
              dispatch={dispatch}
              settings={settings}
              canDiscount={canDiscount}
              campaignOff={campaigns.unitOff}
              discountLimit={user.maxDiscountPercent}
              placing={placing}
              locked={placing}
              onPlace={placeOrder}
              onClear={clearCart}
            />
          ) : (
            <Box aria-busy="true" sx={{ flex: 1 }} />
          )}
        </Paper>
      </Box>

      <VariantPicker
        product={picker}
        onClose={() => setPicker(null)}
        onChoose={(p, v) => {
          addVariant(p, v);
          setPicker(null);
        }}
      />

      <OpenOrders
        open={drawerOpen}
        orders={openOrders}
        now={now}
        loading={ordersLoading}
        loadingId={loadingOrderId}
        activeId={activeOrder?.id ?? null}
        onClose={() => setDrawerOpen(false)}
        onRefresh={() => void refreshOrders()}
        onSelect={(id) => (id === activeOrder?.id ? setDrawerOpen(false) : leaveOrder(() => void openOrder(id)))}
      />

      {user.canViewSales ? <MySalesDrawer open={salesOpen} onClose={() => setSalesOpen(false)} printing={printing} /> : null}

      {pay ? (
        <PaymentDialog
          key={pay.key}
          open={pay.open}
          order={pay.order}
          paymentKey={pay.key}
          settings={settings}
          canDiscount={canDiscount}
          myLimit={user.maxDiscountPercent}
          onClose={() => setPay((p) => (p ? { ...p, open: false } : p))}
          onExited={() => setPay((p) => (p && !p.open ? null : p))}
          onPaid={onPaid}
          onServerError={(message) => onPayError(pay.order.id, message)}
          onNetworkError={() => pendingPayKeys.current.set(pay.order.id, pay.key)}
          paid={pay.paid}
          printing={printing}
        />
      ) : null}

      <Dialog
        open={discardAsk !== null}
        onClose={() => setDiscardAsk(null)}
        maxWidth="xs"
        fullWidth
        slotProps={{ paper: { sx: { borderRadius: "20px" } } }}
      >
        <DialogTitle sx={{ fontFamily: "var(--font-display), Georgia, serif", fontSize: 24 }}>Discard new items?</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: "text.secondary" }}>
            {discardAsk?.count ?? 0} {discardAsk?.count === 1 ? "item hasn't" : "items haven't"} been added to{" "}
            {activeOrder ? orderTitle(activeOrder) : "the order"} yet. Leaving now throws {discardAsk?.count === 1 ? "it" : "them"} away.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
          <Button autoFocus onClick={() => setDiscardAsk(null)} sx={{ minHeight: 44 }}>
            Keep editing
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => {
              const run = discardAsk?.run;
              setDiscardAsk(null);
              draftDispatch({ type: "clear", newKey: "" });
              run?.();
            }}
            sx={{ minHeight: 44 }}
          >
            Discard items
          </Button>
        </DialogActions>
      </Dialog>

      <BillPreview
        order={bill}
        shop={settings.receipt}
        paper={printing.paper}
        onClose={() => setBill(null)}
      />

      <MovementDialog
        open={movementOpen}
        registerName={shift?.registerName}
        onClose={() => setMovementOpen(false)}
        onError={(m) => {
          if (m === OPEN_SHIFT_FIRST) {
            setMovementOpen(false);
            setShift(null);
          }
        }}
        onDone={(r) => {
          setMovementOpen(false);
          notify(`${r.type === "DEPOSIT" ? "Cash in" : "Cash out"} of ${formatBDT(r.amount)} recorded`);
        }}
      />
      <CloseShiftDialog
        open={closingShift !== null}
        session={closingShift}
        pdfHref={user.canManageRegister ? (id) => `/api/register/${id}/pdf` : undefined}
        onClose={() => setClosingShift(null)}
        onClosed={() => setShift(null)}
        onError={(m) => {
          // Closed elsewhere (another tab or a manager): the chip must not stay on.
          if (m === SHIFT_ALREADY_CLOSED || m === OPEN_SHIFT_FIRST) {
            setClosingShift(null);
            setShift(null);
            notify("That day is already closed", "error");
          }
        }}
      />
      <MyShiftsDrawer open={shiftsOpen} onClose={() => setShiftsOpen(false)} />

      <ShiftDialog
        open={shiftRequired && shiftChecked && closingShift === null}
        registers={registers}
        canAdmin={user.canAdmin}
        onOpened={(s) => {
          setShift(s);
          notify(`Day started — opening cash ${s.openingBalance}`);
        }}
      />

      <Snackbar
        key={toast?.id}
        open={toast !== null}
        autoHideDuration={toast?.severity === "error" ? 6000 : 3500}
        onClose={(_, reason) => reason !== "clickaway" && setToast(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        {toast ? (
          <Alert
            variant="filled"
            severity={toast.severity}
            onClose={() => setToast(null)}
            action={
              toast.action ? (
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    toast.action?.run();
                    setToast(null);
                  }}
                  sx={{ fontWeight: 800 }}
                >
                  {toast.action.label}
                </Button>
              ) : undefined
            }
            sx={{
              minWidth: 320,
              borderRadius: "14px",
              fontWeight: 600,
              alignItems: "center",
              ...(toast.severity === "success" ? { bgcolor: brand.charcoal, color: brand.cream } : {}),
            }}
          >
            {toast.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
