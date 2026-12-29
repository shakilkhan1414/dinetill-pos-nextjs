"use client";

import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Snackbar from "@mui/material/Snackbar";
import { useTheme } from "@mui/material/styles";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import { ChevronDown, PackagePlus, ShoppingBasket } from "lucide-react";
import CloseShiftDialog from "@/app/(admin)/admin/register/CloseShiftDialog";
import MovementDialog from "@/app/(admin)/admin/register/MovementDialog";
import SearchField from "@/components/ui/SearchField";
import { formatBDT } from "@/lib/money";
import type { Campaign } from "@/server/campaigns/rules";
import type { MenuCategory } from "@/server/pos/menu";
import type { OpenOrderCard, OrderView } from "@/server/pos/orders";
import { OPEN_SHIFT_FIRST } from "@/server/pos/schemas";
import type { OpenShift, RegisterOption } from "@/server/pos/shifts";
import { SHIFT_ALREADY_CLOSED } from "@/server/register/schemas";
import type { FloorTable } from "@/server/tables/tables";
import { tabular, ui } from "@/theme/tokens";
import BillPreview from "./BillPreview";
import CartPanel from "./CartPanel";
import { cartDiscount, previewTotals, taka, type CartLine, type OrderDetails } from "./cart-store";
import DetailsDialog from "./DetailsDialog";
import FloorView from "./FloorView";
import ItemSheet, { type SheetTarget } from "./ItemSheet";
import MySalesDrawer from "./MySalesDrawer";
import MyShiftsDrawer from "./MyShiftsDrawer";
import OrderPanel from "./OrderPanel";
import OrdersView from "./OrdersView";
import { itemsLabel, orderTitle } from "./order-ui";
import PaymentDialog from "./PaymentDialog";
import { findBySku, hasChoices, searchProducts, type PosProduct } from "./product";
import ProductGrid, { CategoryStrip, type CategoryItem } from "./ProductGrid";
import ShiftDialog from "./ShiftDialog";
import TillHeader, { ViewTabs } from "./TillHeader";
import { choiceToItem, useTill, type ItemChoice, type PosSettings, type PosUser } from "./use-till";

type Props = {
  user: PosUser;
  userMenu: ReactNode;
  menu: MenuCategory[];
  tables: FloorTable[];
  settings: PosSettings;
  initialShift: OpenShift | null;
  registers: RegisterOption[];
  initialOpenOrders: OpenOrderCard[];
  initialCampaigns: Campaign[];
  serverNow: string;
};

const ALL = "all";
const POPULAR = "popular";

function isTyping(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

const dialogOpen = () => document.querySelector(".MuiDialog-root, .MuiDrawer-modal, .MuiPopover-root") !== null;

const detailsOf = (o: OrderView): OrderDetails => ({
  orderType: o.orderType,
  tableId: o.tableId,
  tableNo: o.tableNo ?? "",
  customerId: o.customerId,
  customerName: o.customerName ?? "",
  customerPhone: o.customerPhone ?? "",
  deliveryAddress: o.deliveryAddress ?? "",
  deliveryCharge: o.orderType === "DELIVERY" ? o.deliveryCharge : "",
  note: o.note ?? "",
});

/** The selling screen: menu, floor and open orders on the left, the current order on the right (a sheet on phones). */
export default function PosApp({ user, userMenu, menu, tables, settings, initialShift, registers, initialOpenOrders, initialCampaigns, serverNow }: Props) {
  const till = useTill({ user, menu, settings, initialShift, initialOpenOrders, initialCampaigns, serverNow });
  const { cart, draft, activeOrder, products, view, setView, notify, printing } = till;

  const router = useRouter();
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up("md"), { defaultMatches: true });

  const [category, setCategory] = useState(ALL);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const searchRef = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<SheetTarget | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [bill, setBill] = useState<OrderView | null>(null);
  const [salesOpen, setSalesOpen] = useState(false);
  const [pastDaysOpen, setPastDaysOpen] = useState(false);
  const [movementOpen, setMovementOpen] = useState(false);
  const [closingShift, setClosingShift] = useState<OpenShift | null>(null);

  /* ------------------------------------------------------------ menu */
  const categories = useMemo<CategoryItem[]>(() => {
    const popular = products.filter((p) => p.isPopular).length;
    return [
      { id: ALL, label: "All", count: products.length },
      ...(popular ? [{ id: POPULAR, label: "Popular", count: popular }] : []),
      ...till.menu.map((c) => ({ id: `c${c.id}`, label: c.name, count: c.products.length })),
    ];
  }, [till.menu, products]);

  const searching = deferredQuery.trim() !== "";
  const visible = useMemo(() => {
    if (searching) return searchProducts(products, deferredQuery);
    if (category === POPULAR) return products.filter((p) => p.isPopular);
    const inCategory = products.filter((p) => `c${p.categoryId}` === category);
    // A category can disappear when the menu refreshes.
    return category === ALL || inCategory.length === 0 ? products : inCategory;
  }, [products, deferredQuery, searching, category]);

  const lines = activeOrder ? draft.lines : cart.lines;
  const inCart = useMemo(() => {
    const m = new Map<number, number>();
    for (const l of lines) m.set(l.productId, (m.get(l.productId) ?? 0) + l.quantity);
    return m;
  }, [lines]);

  const { addItem } = till;
  const pick = useMemo(
    () => (p: PosProduct) => {
      if (hasChoices(p)) setSheet({ product: p });
      else addItem(p, { variantId: p.variants[0].id });
    },
    [addItem],
  );

  function onSearchEnter() {
    // A scanner types the SKU and presses Enter: the exact item goes straight in.
    const hit = findBySku(products, query);
    if (hit && hit.product.modifierGroups.every((g) => g.minSelect === 0)) {
      if (addItem(hit.product, { variantId: hit.variant.id })) setQuery("");
      return;
    }
    const first = hit?.product ?? searchProducts(products, query)[0];
    if (query.trim() && first) pick(first);
  }

  const editLine = (line: CartLine) => {
    const product = products.find((p) => p.id === line.productId);
    if (product) setSheet({ product, line });
    else notify(`${line.productName} is no longer on the menu`, "info");
  };

  function saveItem(target: SheetTarget, choice: ItemChoice) {
    if (!target.line) {
      if (addItem(target.product, choice)) setSheet(null);
      return;
    }
    const item = choiceToItem(target.product, choice);
    if (!item) return;
    (activeOrder ? till.draftDispatch : till.dispatch)({ type: "editLine", key: target.line.key, item, quantity: choice.quantity, itemDiscount: choice.itemDiscount });
    setSheet(null);
  }

  /* -------------------------------------------------------- keyboard */
  const keys = useRef({ send: () => {}, charge: () => {}, search: () => {} });
  useEffect(() => {
    keys.current = {
      send: () => void (activeOrder ? till.addToOrder() : till.placeOrder()),
      charge: () => void (activeOrder ? till.busy === null && till.takePayment(activeOrder) : till.placeOrder(true)),
      search: () => {
        setView("menu");
        requestAnimationFrame(() => searchRef.current?.select());
      },
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialogOpen()) return;
      const run = e.key === "F8" ? "send" : e.key === "F9" ? "charge" : e.key === "/" && !isTyping(e.target) ? "search" : null;
      if (!run) return;
      e.preventDefault();
      keys.current[run]();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ----------------------------------------------------------- order */
  const cartPricing = till.pricingFor(cart);
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const cartTotal = previewTotals(cart.lines, cartPricing, cartDiscount(cart), cart.orderType, till.unitOff).totals?.total;
  const occupied = useMemo(
    () => new Set(till.openOrders.flatMap((o) => (o.tableId !== null && o.id !== activeOrder?.id ? [o.tableId] : []))),
    [till.openOrders, activeOrder?.id],
  );

  const panel = activeOrder ? (
    <OrderPanel
      key={activeOrder.id}
      order={activeOrder}
      draft={draft}
      draftDispatch={till.draftDispatch}
      settings={settings}
      campaignOff={till.unitOff}
      canModify={user.canModify || activeOrder.status === "PENDING"}
      canCancel={user.canCancel || activeOrder.status === "PENDING"}
      busy={till.busy}
      now={till.now}
      onBack={till.newOrder}
      onBrowse={() => {
        setView("menu");
        till.setSheetOpen(false);
      }}
      onAddItems={() => void till.addToOrder()}
      onDetails={() => setDetailsOpen(true)}
      onEditLine={editLine}
      onSetStatus={till.setStatus}
      onSetQuantity={till.setQuantity}
      onRemoveItem={till.removeItem}
      onCancel={till.cancelOrder}
      onBillPreview={setBill}
      onTakePayment={till.takePayment}
      kitchenTickets={printing.status?.kitchenTickets ?? false}
      onSendKitchen={(o) => till.sendKitchen(o.id, { manual: true })}
      onReprintKitchen={(o) => till.sendKitchen(o.id, { reprint: true })}
      kitchenPrinting={till.kitchenPrintingId === activeOrder.id}
    />
  ) : till.hydrated ? (
    <CartPanel
      cart={cart}
      dispatch={till.dispatch}
      pricing={cartPricing}
      canDiscount={till.canDiscount}
      campaignOff={till.unitOff}
      discountLimit={user.maxDiscountPercent}
      placing={till.placing}
      onSend={() => void till.placeOrder()}
      onCharge={() => void till.placeOrder(true)}
      onClear={till.clearCart}
      onDetails={() => setDetailsOpen(true)}
      onEditLine={editLine}
    />
  ) : (
    <Box aria-busy="true" sx={{ flex: 1 }} />
  );

  return (
    <Box sx={{ height: "100dvh", display: "flex", flexDirection: "column", bgcolor: ui.bg, "@media print": { height: "auto" } }}>
      <TillHeader
        user={user}
        userMenu={userMenu}
        view={view}
        orderCount={till.openOrders.length}
        shift={settings.requireRegisterSession ? till.shift : null}
        onView={(v) => {
          setView(v);
          if (v === "orders") void till.refreshOrders(true);
        }}
        onCash={() => setMovementOpen(true)}
        onEndDay={() => setClosingShift(till.shift)}
        onPastDays={() => setPastDaysOpen(true)}
        onSales={() => setSalesOpen(true)}
      />

      <Box sx={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) 372px", xl: "minmax(0, 1fr) 420px" }, gridTemplateRows: "minmax(0, 1fr)" }}>
        <Box component="main" sx={{ minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
          {view === "menu" ? (
            <>
              {activeOrder ? (
                <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1.25, pl: { xs: 1.5, md: 2 }, pr: 1, minHeight: 48, bgcolor: ui.accentSoft, color: ui.accentInk }}>
                  <PackagePlus size={18} aria-hidden />
                  <Typography noWrap sx={{ flex: 1, fontWeight: 600, fontSize: 14.5 }}>
                    Adding to {orderTitle(activeOrder)}
                  </Typography>
                  <Button size="small" color="inherit" onClick={till.newOrder}>
                    New order
                  </Button>
                </Box>
              ) : null}
              <Box sx={{ px: { xs: 1.5, md: 2 }, pt: { xs: 1.5, md: 2 }, pb: 1 }}>
                <SearchField value={query} onChange={setQuery} onEnter={onSearchEnter} inputRef={searchRef} placeholder="Search the menu or scan a code" sx={{ width: { xs: "100%", sm: "100%" } }} />
              </Box>
              <CategoryStrip
                items={categories}
                selected={searching ? null : category}
                onSelect={(id) => {
                  setCategory(id);
                  setQuery("");
                }}
              />
              <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 1.5, md: 2 }, pt: 1.25, pb: 2 }}>
                <ProductGrid products={visible} inCart={inCart} query={deferredQuery.trim()} onPick={pick} />
              </Box>
            </>
          ) : view === "tables" ? (
            <FloorView
              tables={tables}
              orders={till.openOrders}
              now={till.now}
              loadingId={till.loadingOrderId}
              activeId={activeOrder?.id ?? null}
              chosenId={!activeOrder && cart.orderType === "DINE_IN" ? cart.tableId : null}
              canManage={user.canAdmin}
              onStart={till.startAtTable}
              onOpenOrder={till.selectOrder}
            />
          ) : (
            <OrdersView
              orders={till.openOrders}
              now={till.now}
              loading={till.ordersLoading}
              loadingId={till.loadingOrderId}
              activeId={activeOrder?.id ?? null}
              onRefresh={() => void till.refreshOrders()}
              onSelect={till.selectOrder}
            />
          )}
        </Box>

        {wide ? (
          <Box component="aside" aria-label={activeOrder ? "Open order" : "New order"} sx={{ minHeight: 0, display: { xs: "none", md: "flex" }, bgcolor: ui.surface, borderLeft: `1px solid ${ui.line}` }}>
            {panel}
          </Box>
        ) : null}
      </Box>

      {/* Phones: the order is one tap away, above the tabs. */}
      {activeOrder || count > 0 ? (
        <Box sx={{ display: { xs: "block", md: "none" }, px: 1.5, py: 1, bgcolor: ui.surface, borderTop: `1px solid ${ui.line}` }}>
          <ButtonBase
            onClick={() => till.setSheetOpen(true)}
            aria-haspopup="dialog"
            sx={{ width: "100%", minHeight: 52, px: 2, gap: 1.25, borderRadius: "13px", bgcolor: ui.primary, color: ui.onPrimary, fontSize: 15.5, fontWeight: 650, "&:focus-visible": { outline: `3px solid ${ui.primary}`, outlineOffset: 2 } }}
          >
            <ShoppingBasket size={19} aria-hidden />
            <Box component="span" sx={{ flex: 1, minWidth: 0, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {activeOrder ? `${orderTitle(activeOrder)}${count ? ` · ${count} new` : ""}` : itemsLabel(count)}
            </Box>
            <Box component="span" sx={tabular}>
              {activeOrder ? taka(activeOrder.total) : cartTotal ? taka(cartTotal) : ""}
            </Box>
          </ButtonBase>
        </Box>
      ) : null}
      <ViewTabs placement="bottom" view={view} orderCount={till.openOrders.length} onView={setView} />

      {!wide ? (
        <Drawer
          anchor="bottom"
          open={till.sheetOpen}
          onClose={() => till.setSheetOpen(false)}
          slotProps={{ paper: { "aria-label": activeOrder ? "Open order" : "New order", role: "dialog", sx: { height: "calc(100dvh - 16px)", borderRadius: "18px 18px 0 0", pb: "env(safe-area-inset-bottom, 0px)" } } }}
        >
          <Box sx={{ display: "grid", placeItems: "center", pt: 0.5, mb: -1 }}>
            <IconButton aria-label="Back to the menu" onClick={() => till.setSheetOpen(false)} sx={{ width: 64, color: ui.muted }}>
              <ChevronDown size={22} />
            </IconButton>
          </Box>
          {panel}
        </Drawer>
      ) : null}

      <ItemSheet target={sheet} canDiscount={till.canDiscount && !activeOrder} campaignOff={till.unitOff} onClose={() => setSheet(null)} onSave={saveItem} />

      <DetailsDialog
        open={detailsOpen}
        value={activeOrder ? detailsOf(activeOrder) : cart}
        tables={tables}
        occupied={occupied}
        usualFee={settings.pricing.deliveryCharge ?? "0.00"}
        saveLabel={activeOrder ? "Save" : "Done"}
        onClose={() => setDetailsOpen(false)}
        onSave={(d) => {
          if (activeOrder) return till.saveDetails(d);
          const { orderType, tableId, tableNo, customerId, customerName, customerPhone, deliveryAddress, deliveryCharge, note } = d;
          till.dispatch({ type: "setMeta", patch: { orderType, tableId, tableNo, customerId, customerName, customerPhone, deliveryAddress, deliveryCharge, note } });
          return true;
        }}
      />

      {till.pay ? (
        <PaymentDialog
          key={till.pay.key}
          open={till.pay.open}
          order={till.pay.order}
          paymentKey={till.pay.key}
          settings={settings}
          canDiscount={till.canDiscount}
          myLimit={user.maxDiscountPercent}
          onClose={till.closePay}
          onExited={till.clearPay}
          onPaid={till.onPaid}
          onServerError={(message) => till.pay && till.onPayError(till.pay.order.id, message)}
          onNetworkError={till.onPayNetworkError}
          paid={till.pay.paid}
          printing={printing}
        />
      ) : null}

      <Dialog open={till.discardAsk !== null} onClose={till.keepDraft} maxWidth="xs" fullWidth>
        <DialogTitle>Leave without sending?</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: ui.muted }}>
            {itemsLabel(till.discardAsk?.count ?? 0)} not sent yet for {activeOrder ? orderTitle(activeOrder) : "this order"} will be thrown away.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={till.keepDraft}>
            Keep editing
          </Button>
          <Button variant="contained" color="error" onClick={till.discardDraft}>
            Discard items
          </Button>
        </DialogActions>
      </Dialog>

      <BillPreview order={bill} shop={settings.receipt} paper={printing.paper} onClose={() => setBill(null)} />
      {user.canViewSales ? <MySalesDrawer open={salesOpen} onClose={() => setSalesOpen(false)} printing={printing} /> : null}
      <MyShiftsDrawer open={pastDaysOpen} onClose={() => setPastDaysOpen(false)} />
      <MovementDialog
        open={movementOpen}
        registerName={till.shift?.registerName}
        onClose={() => setMovementOpen(false)}
        onError={(m) => {
          if (m === OPEN_SHIFT_FIRST) {
            setMovementOpen(false);
            till.setShift(null);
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
        onClosed={() => {
          till.setShift(null);
          router.refresh(); // which tills are free has changed
        }}
        onError={(m) => {
          // Closed elsewhere (another tab or a manager): the till must not stay on.
          if (m === SHIFT_ALREADY_CLOSED || m === OPEN_SHIFT_FIRST) {
            setClosingShift(null);
            till.setShift(null);
            notify("That day is already closed", "error");
          }
        }}
      />
      <ShiftDialog
        open={till.shiftRequired && till.shiftChecked && closingShift === null}
        registers={registers}
        canAdmin={user.canAdmin}
        onOpened={(s) => {
          till.setShift(s);
          notify(`Day started with ${formatBDT(s.openingBalance)} in the drawer`);
        }}
      />

      <Snackbar
        key={till.toast?.id}
        open={till.toast !== null}
        autoHideDuration={till.toast?.severity === "error" ? 6000 : 3500}
        onClose={(_, reason) => reason !== "clickaway" && till.setToast(null)}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        sx={{ top: { xs: 72, sm: 76 } }}
      >
        {till.toast ? (
          <Alert
            severity={till.toast.severity}
            onClose={() => till.setToast(null)}
            action={
              till.toast.action ? (
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    till.toast?.action?.run();
                    till.setToast(null);
                  }}
                >
                  {till.toast.action.label}
                </Button>
              ) : undefined
            }
            sx={{ minWidth: { sm: 320 }, border: `1px solid ${ui.line}`, bgcolor: ui.surface, color: ui.text, boxShadow: ui.shadowLg, fontWeight: 550 }}
          >
            {till.toast.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
