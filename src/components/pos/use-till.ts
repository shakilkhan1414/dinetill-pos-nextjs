"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  addItemsAction,
  cancelOrderAction,
  currentShiftAction,
  getOrderAction,
  listOpenOrdersAction,
  menuAction,
  payOrderAction,
  placeOrderAction,
  removeItemAction,
  setOrderStatusAction,
  updateItemAction,
  updateOrderDetailsAction,
} from "@/app/(pos)/pos/actions";
import type { ActionResult } from "@/server/action";
import type { Campaign } from "@/server/campaigns/rules";
import type { MenuCategory } from "@/server/pos/menu";
import { chosenModifiers, priceWithModifiers } from "@/server/pos/modifiers";
import type { OpenOrderCard, OrderLineView, OrderView } from "@/server/pos/orders";
import type { PayOrderResult } from "@/server/pos/payments";
import type { PricingSettings } from "@/server/pos/pricing";
import { ALREADY_PAID, OPEN_SHIFT_FIRST, ORDER_CLOSED, ORDER_NOT_FOUND, type OpenOrderStatus } from "@/server/pos/schemas";
import type { OpenShift } from "@/server/pos/shifts";
import {
  cartDiscount,
  cartReducer,
  cartStorageKey,
  createCart,
  deserializeCart,
  detailsMissing,
  newIdempotencyKey,
  previewTotals,
  priceChangedNotice,
  serializeCart,
  toCartItems,
  toDetailsInput,
  toPlaceOrderInput,
  type CartProduct,
  type OrderDetails,
} from "./cart-store";
import { remainingAfterSubmit } from "./draft-submit";
import { orderTitle } from "./order-ui";
import { flattenMenu, type PosProduct } from "./product";
import type { ReceiptShop } from "./receipt-lines";
import { useCampaigns } from "./use-campaigns";
import { kitchenRetry, kitchenToast, shouldSendKitchen, usePrinting } from "./use-printing";

/** Everything the till knows and does; PosApp only lays it out. */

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
  /** kitchen.view: the kitchen display. */
  canKitchen: boolean;
  /** orders.view_own: the "My sales" drawer. */
  canViewSales: boolean;
  /** register.manage: may open the printable cash report after closing. */
  canManageRegister: boolean;
  /** Own discount limit: Employee.maxDiscountPercent. */
  maxDiscountPercent: string;
};

export type TillView = "menu" | "tables" | "orders";
export type PanelBusy = "add" | "status" | "cancel" | "details" | `item:${number}` | null;
export type Placing = "send" | "charge" | null;

/** What the item sheet hands over: a size with its add-ons, request, quantity and discount. */
export type ItemChoice = { variantId: number; modifierIds: number[]; note: string; quantity: number; itemDiscount: string };

/** One opening of the payment dialog; `key` is its payment idempotency key. */
type PaySession = { order: OrderView; key: string; open: boolean; paid?: PayOrderResult };

export type Toast = { id: number; message: string; severity: "success" | "error" | "info"; action?: { label: string; run: () => void } };

type Options = {
  user: PosUser;
  menu: MenuCategory[];
  settings: PosSettings;
  initialShift: OpenShift | null;
  initialOpenOrders: OpenOrderCard[];
  initialCampaigns: Campaign[];
  serverNow: string;
};

const NETWORK_ERROR = "Couldn't reach the server. Nothing was lost, so try again.";
const OPEN_STATES = new Set(["PENDING", "PREPARING", "READY", "SERVED"]);
const ORDERS_POLL_MS = 15_000;
const MENU_POLL_MS = 120_000;

function cardOf(o: OrderView): OpenOrderCard {
  return {
    id: o.id,
    invoiceNo: o.invoiceNo,
    orderType: o.orderType,
    tableId: o.tableId,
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

/** The cart line for a choice made in the item sheet. */
export function choiceToItem(p: PosProduct, c: Pick<ItemChoice, "variantId" | "modifierIds" | "note">): CartProduct | null {
  const v = p.variants.find((x) => x.id === c.variantId);
  if (!v) return null;
  const modifiers = chosenModifiers(p.modifierGroups, c.modifierIds);
  return {
    productId: p.id,
    variantId: v.id,
    productName: p.name,
    variantName: v.name,
    unitPrice: priceWithModifiers(v.price, modifiers),
    modifierIds: c.modifierIds,
    modifiers,
    note: c.note,
  };
}

export function useTill({ user, menu: initialMenu, settings, initialShift, initialOpenOrders, initialCampaigns, serverNow }: Options) {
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
  const [view, setView] = useState<TillView>("menu");
  /** Phones and small tablets: the order is a sheet over the menu. */
  const [sheetOpen, setSheetOpen] = useState(false);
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

  const [menu, setMenu] = useState(initialMenu);
  const [openOrders, setOpenOrders] = useState(initialOpenOrders);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [activeOrder, setActiveOrder] = useState<OrderView | null>(null);
  const [loadingOrderId, setLoadingOrderId] = useState<number | null>(null);
  const [busy, setBusy] = useState<PanelBusy>(null);
  /** The panel action in flight (mirrors `busy` synchronously); null when idle. */
  const busyRef = useRef<PanelBusy>(null);
  const [placing, setPlacing] = useState<Placing>(null);
  const placingRef = useRef(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [pay, setPay] = useState<PaySession | null>(null);
  const [kitchenPrintingId, setKitchenPrintingId] = useState<number | null>(null);
  const printing = usePrinting();

  const activeRef = useRef<OrderView | null>(null);
  useEffect(() => {
    activeRef.current = activeOrder;
  }, [activeOrder]);

  const notify = useCallback((message: string, severity: Toast["severity"] = "success", action?: Toast["action"]) => {
    setToast({ id: Date.now(), message, severity, action });
  }, []);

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
  const refreshMenu = useCallback(() => {
    menuAction()
      .then((res) => {
        if (res.ok) setMenu(res.data);
      })
      .catch(() => {}); // offline: keep what we have
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") refreshMenu();
    }, MENU_POLL_MS);
    return () => window.clearInterval(t);
  }, [refreshMenu]);

  const { unitOff } = campaigns;
  const products = useMemo<PosProduct[]>(
    () =>
      flattenMenu(menu).map((p) => ({
        ...p,
        variants: p.variants.map((v) => {
          const off = unitOff(p.id, v.price);
          return Number(off) > 0 ? { ...v, salePrice: (Number(v.price) - Number(off)).toFixed(2) } : v;
        }),
      })),
    [menu, unitOff],
  );

  /* ---------------------------------------------------- open orders */
  const syncCard = useCallback((o: OrderView) => {
    setOpenOrders((list) => {
      const rest = list.filter((c) => c.id !== o.id);
      if (!isOpen(o)) return rest;
      const next = [...rest, cardOf(o)];
      return next.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id - b.id);
    });
  }, []);

  /** After a network error or a change elsewhere: show the order as it is now. */
  const refetchOrder = useCallback(
    async (orderId: number) => {
      try {
        const res = await getOrderAction({ id: orderId });
        if (!res.ok) return;
        syncCard(res.data);
        setActiveOrder((a) => (a?.id === orderId ? (isOpen(res.data) ? res.data : null) : a));
      } catch {
        /* still offline: the next action retries */
      }
    },
    [syncCard],
  );

  const refreshOrders = useCallback(
    async (silent = false) => {
      if (!silent) setOrdersLoading(true);
      try {
        const res = await listOpenOrdersAction();
        if (res.ok) {
          setOpenOrders(res.data);
          // The kitchen or another till changed the order on this screen.
          const shown = activeRef.current;
          const card = shown && res.data.find((c) => c.id === shown.id);
          if (shown && !busyRef.current && (!card || card.status !== shown.status || card.total !== shown.total || card.tableId !== shown.tableId)) {
            void refetchOrder(shown.id);
          }
        } else if (!silent) notify(res.error, "error");
      } catch {
        if (!silent) notify(NETWORK_ERROR, "error");
      } finally {
        if (!silent) setOrdersLoading(false);
      }
    },
    [notify, refetchOrder],
  );

  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshOrders(true);
    }, ORDERS_POLL_MS);
    return () => window.clearInterval(t);
  }, [refreshOrders]);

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
        setSheetOpen(true);
      } catch {
        notify(NETWORK_ERROR, "error");
      } finally {
        setLoadingOrderId(null);
      }
    },
    [notify, refreshOrders, syncCard],
  );

  /* -------------------------------------------------------- printing */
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
        // A job marks the items sent (even if printing then failed): show the order as it is now.
        if (run.ticket && !reprint) void refetchOrder(orderId);
        if (manual && run.nothing) {
          notify(reprint ? "Nothing has been sent to the kitchen yet" : "Everything is already in the kitchen", "info");
          if (!reprint) void refetchOrder(orderId);
          return;
        }
        const t = kitchenToast(run.outcome);
        if (t) {
          const retry = kitchenRetry(run);
          notify(t.message, t.severity, {
            label: retry.reprint ? "Reprint" : "Retry",
            run: () => sendKitchen(orderId, { reprint: retry.reprint, manual: true }),
          });
        } else if (manual) notify(reprint ? "Kitchen ticket reprinted" : "Sent to the kitchen");
      })
      .finally(() => {
        if (manual) setKitchenPrintingId((id) => (id === orderId ? null : id));
      });
  }

  /* ---------------------------------------------------- cart actions */
  // Taps go to the open order's draft when one is loaded; refs keep the callback stable.
  const cartRef = useRef(cart);
  const draftCartRef = useRef(draft);
  useEffect(() => {
    cartRef.current = cart;
    draftCartRef.current = draft;
  });

  const addItem = useCallback(
    (p: PosProduct, choice: Pick<ItemChoice, "variantId"> & Partial<ItemChoice>): boolean => {
      // Locked while a place / add-to-order request is in flight: taps would land in a cart being sent.
      if (placingRef.current || (activeRef.current && busyRef.current)) {
        notify("One moment, the order is being saved…", "info");
        return false;
      }
      const item = choiceToItem(p, { modifierIds: [], note: "", ...choice });
      const variant = p.variants.find((v) => v.id === choice.variantId);
      if (!item || !variant) return false;
      const quantity = choice.quantity ?? 1;
      if (variant.stock !== null) {
        const target = activeRef.current ? draftCartRef.current : cartRef.current;
        const inCart = target.lines.reduce((n, l) => n + (l.variantId === variant.id ? l.quantity : 0), 0);
        if (inCart + quantity > variant.stock) {
          notify(variant.stock <= 0 ? `${p.name} is sold out` : `Only ${variant.stock} of ${p.name} left`, "info");
          refreshMenu();
          return false;
        }
      }
      const to = activeRef.current ? draftDispatch : dispatch;
      to({ type: "add", item, quantity });
      return true;
    },
    [notify, refreshMenu],
  );

  /** Sends the cart as an unpaid order; `charge` goes straight on to payment. */
  async function placeOrder(charge = false) {
    if (placingRef.current || cart.lines.length === 0) return;
    if (shiftRequired) {
      notify(OPEN_SHIFT_FIRST, "error");
      return;
    }
    const missing = detailsMissing(cart);
    if (missing) {
      notify(missing, "error");
      return;
    }
    placingRef.current = true;
    setPlacing(charge ? "charge" : "send");
    // Mark the attempt: an unchanged retry keeps the key, a later edit rotates it.
    dispatch({ type: "attempted", nextKey: newIdempotencyKey() });
    const shown = previewTotals(cart.lines, pricingFor(cart), canDiscount ? cartDiscount(cart) : undefined, cart.orderType, unitOff).totals?.total;
    try {
      const res = await placeOrderAction(toPlaceOrderInput(cart));
      if (res.ok) {
        const o = res.data;
        dispatch({ type: "placed", newKey: newIdempotencyKey() });
        syncCard(o);
        refreshMenu();
        const changed = priceChangedNotice(shown, o.total);
        if (changed) campaigns.refresh();
        if (charge) {
          setActiveOrder(o);
          if (changed) notify(changed, "info");
          takePayment(o);
        } else {
          setSheetOpen(false);
          notify(`Order ${o.invoiceNo} sent · ${changed ?? orderTitle(o)}`, changed ? "info" : "success", {
            label: "Open",
            run: () => void openOrder(o.id),
          });
        }
        sendKitchen(o.id);
      } else {
        notify(res.error, "error");
        campaigns.refresh(); // the refusal may be a campaign that just started
        refreshMenu(); // … or an item that just sold out
        if (res.error === OPEN_SHIFT_FIRST) setShift(null);
      }
    } catch {
      notify(NETWORK_ERROR, "error");
      // The server may have placed it: show it in the open list before the cashier edits and retries.
      void refreshOrders(true);
    } finally {
      placingRef.current = false;
      setPlacing(null);
    }
  }

  const clearCart = () => dispatch({ type: "clear", newKey: newIdempotencyKey() });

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
    const shown = previewTotals(sent, settings.pricing, undefined, activeOrder.orderType, unitOff).totals?.subtotal;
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
    refreshMenu();
    if (!ok) return;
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

  const setStatus = (status: OpenOrderStatus) =>
    activeOrder && runPanel("status", () => setOrderStatusAction({ orderId: activeOrder.id, status }));

  const setQuantity = (item: OrderLineView, quantity: number) =>
    activeOrder &&
    runPanel(`item:${item.id}`, () => updateItemAction({ orderId: activeOrder.id, itemId: item.id, patch: { quantity } })).then(refreshMenu);

  const removeItem = (item: OrderLineView) =>
    activeOrder &&
    runPanel(`item:${item.id}`, () => removeItemAction({ orderId: activeOrder.id, itemId: item.id }), `${item.productName} removed`).then(refreshMenu);

  const saveDetails = async (d: OrderDetails): Promise<boolean> =>
    activeOrder
      ? runPanel("details", () => updateOrderDetailsAction({ orderId: activeOrder.id, details: toDetailsInput(d) }), "Order updated")
      : false;

  const cancelOrder = async (): Promise<boolean> => {
    if (!activeOrder) return false;
    const ok = await runPanel("cancel", () => cancelOrderAction({ orderId: activeOrder.id }), "Order cancelled");
    if (ok) {
      setSheetOpen(false);
      refreshMenu();
    }
    return ok;
  };

  /* ------------------------------------------------------ draft guard */
  const [discardAsk, setDiscardAsk] = useState<null | { count: number; run: () => void }>(null);
  /** Leaving an open order drops the items not sent yet: ask first when there are any. */
  function leaveOrder(run: () => void) {
    const count = draft.lines.reduce((n, l) => n + l.quantity, 0);
    if (activeOrder && count > 0) setDiscardAsk({ count, run });
    else run();
  }
  function discardDraft() {
    const run = discardAsk?.run;
    setDiscardAsk(null);
    draftDispatch({ type: "clear", newKey: "" });
    run?.();
  }
  const newOrder = () => leaveOrder(() => {
    setActiveOrder(null);
    setSheetOpen(false);
    setView("menu");
  });
  const selectOrder = (id: number) => {
    if (id === activeOrder?.id) setSheetOpen(true);
    else leaveOrder(() => void openOrder(id));
  };
  const startAtTable = (table: { id: number; name: string }) =>
    leaveOrder(() => {
      setActiveOrder(null);
      dispatch({ type: "setMeta", patch: { orderType: "DINE_IN", tableId: table.id, tableNo: table.name } });
      setView("menu");
    });

  /* -------------------------------------------------------- checkout */
  /** Payment keys whose request got no answer (network error), per order id. */
  const pendingPayKeys = useRef(new Map<number, string>());

  function takePayment(order: OrderView) {
    if (shiftRequired) {
      notify(OPEN_SHIFT_FIRST, "error");
      return;
    }
    if (activeOrder && draftCartRef.current.lines.length > 0) {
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
        // Our own payment may have finished first: its success screen stays.
        if (!paidIds.current.has(o.id)) closePaidElsewhere(key, o, o.paymentStatus !== "UNPAID" ? ALREADY_PAID : ORDER_CLOSED);
      })
      .catch(() => {});
  }

  /** Orders paid from this screen. */
  const paidIds = useRef(new Set<number>());

  /** The order was paid or cancelled elsewhere: close the payment dialog and say so. */
  function closePaidElsewhere(key: string, o: OrderView, message: string) {
    setPay((p) => (p && p.key === key ? { ...p, open: false } : p));
    notify(message, "info");
    syncCard(o);
    setActiveOrder((a) => (a?.id === o.id ? null : a));
  }

  function onPaid({ order }: PayOrderResult) {
    paidIds.current.add(order.id);
    pendingPayKeys.current.delete(order.id);
    syncCard(order);
    setActiveOrder((a) => (a?.id === order.id ? null : a));
    draftDispatch({ type: "clear", newKey: "" });
    setSheetOpen(false);
    setView((v) => (v === "orders" ? v : "menu"));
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

  /** A delivery order's own fee replaces the shop's usual one. */
  function pricingFor(d: Pick<OrderDetails, "orderType" | "deliveryCharge">): PricingSettings {
    const fee = d.deliveryCharge.trim();
    return d.orderType === "DELIVERY" && fee !== "" ? { ...settings.pricing, deliveryCharge: fee } : settings.pricing;
  }

  return {
    cart,
    dispatch,
    draft,
    draftDispatch,
    hydrated,
    view,
    setView,
    sheetOpen,
    setSheetOpen,
    shift,
    setShift,
    shiftChecked,
    shiftRequired,
    menu,
    products,
    unitOff,
    canDiscount,
    openOrders,
    ordersLoading,
    refreshOrders,
    activeOrder,
    loadingOrderId,
    busy,
    placing,
    now,
    printing,
    kitchenPrintingId,
    sendKitchen,
    addItem,
    placeOrder,
    clearCart,
    addToOrder,
    setStatus,
    setQuantity,
    removeItem,
    saveDetails,
    cancelOrder,
    newOrder,
    selectOrder,
    startAtTable,
    discardAsk,
    keepDraft: () => setDiscardAsk(null),
    discardDraft,
    takePayment,
    pay,
    closePay: () => setPay((p) => (p ? { ...p, open: false } : p)),
    clearPay: () => setPay((p) => (p && !p.open ? null : p)),
    onPaid,
    onPayError,
    onPayNetworkError: () => {
      if (pay) pendingPayKeys.current.set(pay.order.id, pay.key);
    },
    pricingFor,
    toast,
    setToast,
    notify,
  };
}

export type Till = ReturnType<typeof useTill>;
