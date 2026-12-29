"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { Bell, BellOff, Check, CheckCheck, ChefHat, Flame, History, Undo2 } from "lucide-react";
import Logo, { AppMark } from "@/components/brand/Logo";
import { elapsed, orderTitle, OrderTypeIcon, orderTypeLabel } from "@/components/pos/order-ui";
import Badge from "@/components/ui/Badge";
import DrawerHeader from "@/components/ui/DrawerHeader";
import EmptyState from "@/components/ui/EmptyState";
import Segmented from "@/components/ui/Segmented";
import type { KitchenBoard, KitchenItem, KitchenTicket } from "@/server/kitchen/kitchen";
import { tabular, TONES, ui, type Tone } from "@/theme/tokens";
import { useKitchen } from "./use-kitchen";

type Filter = "ALL" | "NEW" | "PREPARING" | "READY";

/** Minutes until a waiting ticket turns amber, then red. */
const SLOW = 10;
const LATE = 20;

const NEXT = {
  NEW: { to: "PREPARING", label: "Start", icon: Flame, color: "secondary" },
  PREPARING: { to: "READY", label: "Ready", icon: Check, color: "primary" },
  READY: { to: "DONE", label: "Handed over", icon: CheckCheck, color: "success" },
} as const;

const LABEL: Record<string, { label: string; tone: Tone }> = {
  NEW: { label: "New", tone: "accent" },
  PREPARING: { label: "Preparing", tone: "info" },
  READY: { label: "Ready", tone: "good" },
};

function Item({ item, disabled, onToggle }: { item: KitchenItem; disabled: boolean; onToggle: () => void }) {
  return (
    <ButtonBase
      role="checkbox"
      aria-checked={item.done}
      disabled={disabled}
      onClick={onToggle}
      sx={{
        width: "100%",
        display: "grid",
        gridTemplateColumns: "auto minmax(0, 1fr) auto",
        alignItems: "start",
        justifyContent: "stretch",
        textAlign: "left",
        gap: 1.25,
        px: 1.75,
        py: 1.1,
        minHeight: 52,
        borderBottom: `1px solid ${ui.line}`,
        opacity: item.done ? 0.55 : 1,
        "&:hover": { bgcolor: ui.hover },
        "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: -3 },
      }}
    >
      <Typography component="span" sx={{ minWidth: 26, fontSize: 19, fontWeight: 750, lineHeight: 1.3, ...tabular }}>
        {item.quantity}×
      </Typography>
      <Box component="span" sx={{ minWidth: 0 }}>
        <Typography component="span" sx={{ display: "block", fontSize: 17, fontWeight: 650, lineHeight: 1.35, textDecoration: item.done ? "line-through" : "none", overflowWrap: "anywhere" }}>
          {item.name}
          {item.variant ? (
            <Box component="span" sx={{ fontWeight: 500, color: ui.muted }}>
              {" "}
              {item.variant}
            </Box>
          ) : null}
        </Typography>
        {item.modifiers.map((m) => (
          <Typography component="span" key={`${m.group}:${m.name}`} sx={{ display: "block", fontSize: 15.5, fontWeight: 600, color: ui.accentInk, lineHeight: 1.35 }}>
            {m.name}
          </Typography>
        ))}
        {item.note ? (
          <Typography component="span" sx={{ display: "block", mt: 0.25, fontSize: 15, fontWeight: 600, color: ui.bad, overflowWrap: "anywhere" }}>
            “{item.note}”
          </Typography>
        ) : null}
      </Box>
      <Box component="span" aria-hidden sx={{ width: 24, height: 24, mt: "2px", borderRadius: "7px", display: "grid", placeItems: "center", border: `2px solid ${item.done ? ui.good : ui.lineStrong}`, bgcolor: item.done ? ui.good : "transparent", color: ui.surface }}>
        {item.done ? <Check size={15} strokeWidth={3.5} /> : null}
      </Box>
    </ButtonBase>
  );
}

function Ticket({ ticket: t, now, busy, disabled, onStatus, onItem }: { ticket: KitchenTicket; now: number; busy: boolean; disabled: boolean; onStatus: (s: "PREPARING" | "READY" | "DONE") => void; onItem: (id: number, done: boolean) => void }) {
  const mins = (now - new Date(t.since).getTime()) / 60_000;
  const wait: Tone = t.kitchenStatus === "READY" ? "good" : mins >= LATE ? "bad" : mins >= SLOW ? "warn" : "neutral";
  const next = NEXT[t.kitchenStatus as keyof typeof NEXT];
  const status = LABEL[t.kitchenStatus];
  return (
    <Box
      component="article"
      aria-label={`${orderTitle(t)}, ${t.invoiceNo}`}
      sx={{ breakInside: "avoid", mb: 1.5, borderRadius: "16px", overflow: "hidden", bgcolor: ui.surface, border: `1px solid ${wait === "bad" ? ui.bad : ui.line}`, boxShadow: ui.shadowSm }}
    >
      <Box sx={{ px: 1.75, py: 1.25, bgcolor: TONES[wait].bg, borderBottom: `1px solid ${ui.line}` }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <OrderTypeIcon type={t.orderType} size={20} />
          <Typography component="h2" noWrap sx={{ flex: 1, fontSize: 19, fontWeight: 750, letterSpacing: "-0.015em" }}>
            {orderTitle(t)}
          </Typography>
          <Typography component="span" sx={{ fontSize: 17, fontWeight: 750, color: wait === "neutral" ? ui.text : TONES[wait].fg, ...tabular }}>
            {elapsed(t.since, now)}
          </Typography>
        </Box>
        <Box sx={{ mt: 0.75, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.75, fontSize: 13.5, color: ui.muted }}>
          <Badge tone={status.tone} sx={{ bgcolor: ui.surface }}>
            {status.label}
          </Badge>
          <span>
            {t.invoiceNo} · {orderTypeLabel(t.orderType)}
            {t.tableNo && t.customerName ? ` · ${t.customerName}` : ""}
          </span>
        </Box>
      </Box>
      {t.note ? <Typography sx={{ px: 1.75, py: 1, fontSize: 15, fontWeight: 600, color: ui.accentInk, bgcolor: ui.accentSoft, overflowWrap: "anywhere" }}>{t.note}</Typography> : null}
      {t.items.map((i) => (
        <Item key={i.id} item={i} disabled={disabled} onToggle={() => onItem(i.id, !i.done)} />
      ))}
      <Box sx={{ p: 1.25 }}>
        <Button
          fullWidth
          size="large"
          variant="contained"
          color={next.color}
          disabled={disabled}
          onClick={() => onStatus(next.to)}
          startIcon={busy ? <CircularProgress size={18} sx={{ color: "inherit" }} /> : <next.icon size={20} />}
          sx={{ minHeight: 54, fontSize: 17 }}
        >
          {next.label}
        </Button>
      </Box>
    </Box>
  );
}

/** Kitchen screen: tickets oldest first; tap items off, then start, ready, handed over. */
export default function KitchenDisplay({ initialBoard, serverNow, exit, userMenu }: { initialBoard: KitchenBoard; serverNow: string; exit: { href: string; label: string } | null; userMenu: ReactNode }) {
  const k = useKitchen(initialBoard, serverNow);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [recentOpen, setRecentOpen] = useState(false);
  const { active, recent } = k.board;
  const count = (f: Filter) => (f === "ALL" ? active.length : active.filter((t) => t.kitchenStatus === f).length);
  const shown = filter === "ALL" ? active : active.filter((t) => t.kitchenStatus === filter);
  const option = (value: Filter, label: string) => ({ value, label: `${label} ${count(value)}` });

  return (
    <Box sx={{ minHeight: "100dvh", bgcolor: ui.bg, display: "flex", flexDirection: "column" }}>
      <Box component="header" sx={{ position: "sticky", top: 0, zIndex: 2, bgcolor: ui.ink, color: ui.onInk, px: { xs: 1.5, md: 2 }, pt: "env(safe-area-inset-top, 0px)", minHeight: 62, display: "flex", alignItems: "center", gap: { xs: 0.5, sm: 1 } }}>
        <Box sx={{ display: { xs: "none", sm: "flex" } }}>
          <Logo size={34} caption="Kitchen" />
        </Box>
        <Box sx={{ display: { xs: "flex", sm: "none" } }}>
          <AppMark size={34} title="DineTill kitchen" />
        </Box>
        <Box sx={{ flex: 1 }} />
        <IconButton aria-label={k.sound ? "Sound for new orders is on" : "Sound for new orders is off"} aria-pressed={k.sound} onClick={k.toggleSound} sx={{ color: k.sound ? ui.accent : ui.onInkMuted, width: 44, height: 44 }}>
          {k.sound ? <Bell size={20} /> : <BellOff size={20} />}
        </IconButton>
        <Button onClick={() => setRecentOpen(true)} startIcon={<History size={18} />} sx={{ color: ui.onInk, minHeight: 44, "&:hover": { bgcolor: ui.inkRaised } }}>
          Done
        </Button>
        {exit ? (
          <Button component={Link} href={exit.href} sx={{ display: { xs: "none", md: "inline-flex" }, color: ui.onInk, minHeight: 44, "&:hover": { bgcolor: ui.inkRaised } }}>
            {exit.label}
          </Button>
        ) : null}
        {userMenu}
      </Box>

      <Box component="main" sx={{ flex: 1, p: { xs: 1.5, md: 2 } }}>
        <Box sx={{ mb: 1.75, overflowX: "auto", scrollbarWidth: "none" }}>
          <Segmented ariaLabel="Show" value={filter} onChange={setFilter} options={[option("ALL", "All"), option("NEW", "New"), option("PREPARING", "Preparing"), option("READY", "Ready")]} />
        </Box>
        {k.offline ? (
          <Alert severity="warning" sx={{ mb: 1.75 }}>
            No connection to the server. New orders will show once it is back; retrying every few seconds.
          </Alert>
        ) : null}
        {shown.length === 0 ? (
          <EmptyState icon={<ChefHat size={24} />} title={active.length === 0 ? "All caught up" : "Nothing in this list"} hint={active.length === 0 ? "New orders appear here by themselves." : "Choose All to see every ticket."} />
        ) : (
          <Box sx={{ columnWidth: { xs: "100%", sm: 300 }, columnGap: 1.5 }}>
            {shown.map((t) => (
              <Ticket key={t.id} ticket={t} now={k.now} busy={k.busyId === t.id} disabled={k.busyId !== null} onStatus={(s) => k.setStatus(t.id, s)} onItem={(id, done) => k.setItemDone(t.id, id, done)} />
            ))}
          </Box>
        )}
      </Box>

      <Drawer anchor="right" open={recentOpen} onClose={() => setRecentOpen(false)} slotProps={{ paper: { sx: { width: { xs: "100%", sm: 420 } } } }}>
        <DrawerHeader title="Recently done" subtitle="The last 3 hours" onClose={() => setRecentOpen(false)} />
        {recent.length === 0 ? (
          <EmptyState icon={<History size={24} />} title="Nothing yet" hint="Handed-over orders stay here for a while, in case one has to come back." />
        ) : (
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 2, display: "grid", gap: 1.25 }}>
            {recent.map((t) => (
              <Box component="li" key={t.id} sx={{ display: "flex", alignItems: "center", gap: 1.5, p: 1.5, borderRadius: "14px", border: `1px solid ${ui.line}` }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 650 }}>{orderTitle(t)}</Typography>
                  <Typography sx={{ fontSize: 13.5, color: ui.muted }}>
                    {t.invoiceNo} · {t.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}
                  </Typography>
                </Box>
                <Button variant="outlined" size="small" disabled={k.busyId !== null} onClick={() => k.setStatus(t.id, "READY")} startIcon={<Undo2 size={16} />}>
                  Bring back
                </Button>
              </Box>
            ))}
          </Box>
        )}
      </Drawer>
    </Box>
  );
}
