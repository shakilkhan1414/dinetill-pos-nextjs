"use client";

import { useState, type ReactNode } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Divider from "@mui/material/Divider";
import ListItemIcon from "@mui/material/ListItemIcon";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Link from "next/link";
import { Armchair, ArrowLeftRight, CalendarClock, ChefHat, ChevronDown, LayoutDashboard, LayoutGrid, Lock, ReceiptText, Rows3 } from "lucide-react";
import Logo, { AppMark } from "@/components/brand/Logo";
import type { OpenShift } from "@/server/pos/shifts";
import { srOnly, tabular, ui } from "@/theme/tokens";
import type { PosUser, TillView } from "./use-till";

const timeFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Dhaka" });

const VIEWS = [
  { id: "menu", label: "Menu", icon: LayoutGrid },
  { id: "tables", label: "Tables", icon: Armchair },
  { id: "orders", label: "Orders", icon: Rows3 },
] as const;

/** Menu / Tables / Orders: in the header on wide screens, at the bottom on phones. */
export function ViewTabs({ view, orderCount, onView, placement }: { view: TillView; orderCount: number; onView: (v: TillView) => void; placement: "header" | "bottom" }) {
  const bottom = placement === "bottom";
  return (
    <Box
      component="nav"
      aria-label="Till"
      sx={
        bottom
          ? { display: { xs: "grid", md: "none" }, gridTemplateColumns: "repeat(3, 1fr)", borderTop: `1px solid ${ui.line}`, bgcolor: ui.surface, pb: "env(safe-area-inset-bottom, 0px)", flexShrink: 0 }
          : { display: { xs: "none", md: "flex" }, gap: 0.5 }
      }
    >
      {VIEWS.map((v) => {
        const on = v.id === view;
        const Icon = v.icon;
        return (
          <ButtonBase
            key={v.id}
            aria-current={on ? "page" : undefined}
            onClick={() => onView(v.id)}
            sx={
              bottom
                ? { flexDirection: "column", gap: 0.25, minHeight: 56, fontSize: 12.5, fontWeight: on ? 700 : 550, color: on ? ui.primary : ui.muted, "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: -3 } }
                : {
                    gap: 1,
                    px: 1.75,
                    minHeight: 44,
                    borderRadius: "11px",
                    fontSize: 14.5,
                    fontWeight: 600,
                    color: on ? ui.onInk : ui.onInkMuted,
                    bgcolor: on ? ui.inkRaised : "transparent",
                    "&:hover": { color: ui.onInk, bgcolor: ui.inkRaised },
                    "&:focus-visible": { outline: `2px solid ${ui.accent}`, outlineOffset: 1 },
                  }
            }
          >
            <Box sx={{ position: "relative", display: "grid" }}>
              <Icon size={bottom ? 21 : 18} aria-hidden />
              {bottom && v.id === "orders" && orderCount > 0 ? (
                <Box component="span" aria-hidden sx={{ position: "absolute", top: -6, left: 13, minWidth: 18, height: 18, px: 0.5, borderRadius: "9px", display: "grid", placeItems: "center", fontSize: 11, fontWeight: 700, bgcolor: ui.accent, color: ui.onAccent, ...tabular }}>
                  {orderCount}
                </Box>
              ) : null}
            </Box>
            {v.label}
            {v.id === "orders" && orderCount > 0 ? (
              <>
                {bottom ? null : (
                  <Box component="span" aria-hidden sx={{ minWidth: 22, height: 22, px: 0.75, borderRadius: "7px", display: "grid", placeItems: "center", fontSize: 12.5, fontWeight: 700, bgcolor: ui.accent, color: ui.onAccent, ...tabular }}>
                    {orderCount}
                  </Box>
                )}
                <Box component="span" sx={srOnly}>
                  , {orderCount} open
                </Box>
              </>
            ) : null}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

type Props = {
  user: PosUser;
  userMenu: ReactNode;
  view: TillView;
  orderCount: number;
  shift: OpenShift | null;
  onView: (v: TillView) => void;
  onCash: () => void;
  onEndDay: () => void;
  onPastDays: () => void;
  onSales: () => void;
};

export default function TillHeader({ user, userMenu, view, orderCount, shift, onView, onCash, onEndDay, onPastDays, onSales }: Props) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const pick = (run: () => void) => () => {
    setAnchor(null);
    run();
  };
  const opened = shift ? timeFmt.format(new Date(shift.openedAt)) : "";
  return (
    <Box component="header" sx={{ flexShrink: 0, minHeight: 62, px: { xs: 1.5, md: 2 }, pt: "env(safe-area-inset-top, 0px)", display: "flex", alignItems: "center", gap: { xs: 1, md: 2.5 }, bgcolor: ui.ink, color: ui.onInk }}>
      <Box sx={{ display: { xs: "none", lg: "flex" } }}>
        <Logo size={34} />
      </Box>
      <Box sx={{ display: { xs: "flex", lg: "none" } }}>
        <AppMark size={34} title="DineTill" />
      </Box>
      <ViewTabs placement="header" view={view} orderCount={orderCount} onView={onView} />
      <Box sx={{ flex: 1 }} />
      <ButtonBase
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        aria-label={shift ? `${shift.registerName}, open since ${opened}. Till menu` : "Till menu"}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ minWidth: 0, gap: 1, px: 1.5, minHeight: 44, borderRadius: "11px", bgcolor: ui.inkRaised, fontSize: 14, fontWeight: 600, "&:hover": { filter: "brightness(1.15)" }, "&:focus-visible": { outline: `2px solid ${ui.accent}`, outlineOffset: 1 } }}
      >
        {shift ? <Box aria-hidden sx={{ width: 8, height: 8, flexShrink: 0, borderRadius: "50%", bgcolor: "#4ED08A" }} /> : null}
        <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {shift?.registerName ?? "Till"}
          {shift ? (
            <Box component="span" sx={{ display: { xs: "none", lg: "inline" }, color: ui.onInkMuted, fontWeight: 500 }}>
              {" "}
              since {opened}
            </Box>
          ) : null}
        </Box>
        <ChevronDown size={16} aria-hidden />
      </ButtonBase>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { minWidth: 230 } } }}>
        {user.canViewSales ? (
          <MenuItem onClick={pick(onSales)}>
            <ListItemIcon>
              <ReceiptText size={18} />
            </ListItemIcon>
            My sales today
          </MenuItem>
        ) : null}
        {shift ? (
          <MenuItem onClick={pick(onCash)}>
            <ListItemIcon>
              <ArrowLeftRight size={18} />
            </ListItemIcon>
            Cash in / out
          </MenuItem>
        ) : null}
        <MenuItem onClick={pick(onPastDays)}>
          <ListItemIcon>
            <CalendarClock size={18} />
          </ListItemIcon>
          Past days
        </MenuItem>
        {shift ? (
          <MenuItem onClick={pick(onEndDay)}>
            <ListItemIcon>
              <Lock size={18} />
            </ListItemIcon>
            End day
          </MenuItem>
        ) : null}
        {user.canKitchen || user.canAdmin ? <Divider /> : null}
        {user.canKitchen ? (
          <MenuItem component={Link} href="/kitchen">
            <ListItemIcon>
              <ChefHat size={18} />
            </ListItemIcon>
            Kitchen display
          </MenuItem>
        ) : null}
        {user.canAdmin ? (
          <MenuItem component={Link} href="/admin">
            <ListItemIcon>
              <LayoutDashboard size={18} />
            </ListItemIcon>
            Back office
          </MenuItem>
        ) : null}
      </Menu>
      {userMenu}
    </Box>
  );
}
