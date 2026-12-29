"use client";

import { useState } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import ListItemIcon from "@mui/material/ListItemIcon";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Typography from "@mui/material/Typography";
import { Armchair, Plus, ReceiptText, Users } from "lucide-react";
import LinkButton from "@/components/LinkButton";
import EmptyState from "@/components/ui/EmptyState";
import type { OpenOrderCard } from "@/server/pos/orders";
import type { FloorTable } from "@/server/tables/tables";
import { tabular, ui } from "@/theme/tokens";
import { taka } from "./cart-store";
import { elapsed, StatusBadge } from "./order-ui";
import { LONG_WAIT_MIN, minutesSince } from "./OrdersView";

type Props = {
  tables: FloorTable[];
  orders: OpenOrderCard[];
  now: number;
  loadingId: number | null;
  activeId: number | null;
  /** Table chosen for the order being taken. */
  chosenId: number | null;
  canManage: boolean;
  onStart: (table: FloorTable) => void;
  onOpenOrder: (id: number) => void;
};

/** The floor: free tables start an order, tables in use open theirs. */
export default function FloorView({ tables, orders, now, loadingId, activeId, chosenId, canManage, onStart, onOpenOrder }: Props) {
  const [menu, setMenu] = useState<{ anchor: HTMLElement; table: FloorTable } | null>(null);
  const at = (id: number) => orders.filter((o) => o.tableId === id);
  const areas = [...new Set(tables.map((t) => t.area))];
  const inUse = tables.filter((t) => at(t.id).length > 0).length;

  if (tables.length === 0) {
    return (
      <EmptyState
        icon={<Armchair size={24} />}
        title="No tables set up"
        hint="With a floor plan you can see which tables are free and open a table's bill with one tap."
        action={canManage ? <LinkButton href="/admin/tables" variant="contained">Set up tables</LinkButton> : undefined}
      />
    );
  }

  return (
    <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 1.5, md: 2 }, py: { xs: 1.5, md: 2 }, display: "grid", gap: 2.5, alignContent: "start" }}>
      <Typography role="status" sx={{ fontSize: 14, color: ui.muted }}>
        {inUse} of {tables.length} tables in use
      </Typography>
      {areas.map((area) => (
        <Box component="section" key={area} aria-label={area || "Tables"}>
          {area ? (
            <Typography component="h2" sx={{ fontSize: 15.5, fontWeight: 700, mb: 1 }}>
              {area}
            </Typography>
          ) : null}
          <Box sx={{ display: "grid", gap: 1.25, gridTemplateColumns: "repeat(auto-fill, minmax(142px, 1fr))" }}>
            {tables
              .filter((t) => t.area === area)
              .map((t) => {
                const open = at(t.id);
                const busy = open.length > 0;
                const oldest = open[0];
                const late = busy && minutesSince(oldest.createdAt, now) >= LONG_WAIT_MIN;
                const active = open.some((o) => o.id === activeId) || (!busy && t.id === chosenId);
                return (
                  <ButtonBase
                    key={t.id}
                    disabled={loadingId !== null}
                    aria-haspopup={busy ? "menu" : undefined}
                    onClick={(e) => (busy ? setMenu({ anchor: e.currentTarget, table: t }) : onStart(t))}
                    sx={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "stretch",
                      textAlign: "left",
                      minHeight: 116,
                      p: 1.5,
                      borderRadius: "16px",
                      border: `1px solid ${active ? ui.primary : busy ? "transparent" : ui.line}`,
                      boxShadow: active ? `0 0 0 1px ${ui.primary}` : "none",
                      bgcolor: busy ? ui.accentSoft : ui.surface,
                      "&:hover": { borderColor: ui.primary },
                      "&:focus-visible": { outline: `3px solid ${ui.primary}`, outlineOffset: 2 },
                    }}
                  >
                    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                      <Typography component="span" sx={{ fontSize: 20, fontWeight: 750, letterSpacing: "-0.02em" }}>
                        {t.name}
                      </Typography>
                      <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, fontSize: 13, color: busy ? ui.accentInk : ui.muted }}>
                        <Users size={14} aria-hidden />
                        {t.seats}
                      </Box>
                    </Box>
                    {busy ? (
                      <Box sx={{ mt: "auto", color: ui.accentInk }}>
                        <Typography component="span" sx={{ display: "block", fontSize: 13, fontWeight: late ? 700 : 550 }}>
                          {open.length > 1 ? `${open.length} orders · ` : ""}
                          {elapsed(oldest.createdAt, now)}
                        </Typography>
                        <Typography component="span" sx={{ display: "block", fontSize: 16.5, fontWeight: 750, color: ui.text, ...tabular }}>
                          {taka(open.reduce((n, o) => n + Number(o.total), 0).toFixed(2))}
                        </Typography>
                      </Box>
                    ) : (
                      <Typography component="span" sx={{ mt: "auto", fontSize: 13.5, fontWeight: 600, color: ui.good }}>
                        Free
                      </Typography>
                    )}
                    {open.some((o) => o.id === loadingId) ? <CircularProgress size={16} sx={{ position: "absolute", right: 12, bottom: 12 }} /> : null}
                  </ButtonBase>
                );
              })}
          </Box>
        </Box>
      ))}
      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        {menu
          ? at(menu.table.id).map((o) => (
              <MenuItem
                key={o.id}
                onClick={() => {
                  setMenu(null);
                  onOpenOrder(o.id);
                }}
                sx={{ gap: 1 }}
              >
                <ListItemIcon>
                  <ReceiptText size={18} />
                </ListItemIcon>
                <Box component="span" sx={{ flex: 1, fontWeight: 600, ...tabular }}>
                  Open {o.invoiceNo} · {taka(o.total)}
                </Box>
                <StatusBadge status={o.status} />
              </MenuItem>
            ))
          : null}
        <Divider />
        <MenuItem
          onClick={() => {
            if (menu) onStart(menu.table);
            setMenu(null);
          }}
        >
          <ListItemIcon>
            <Plus size={18} />
          </ListItemIcon>
          New order at this table
        </MenuItem>
      </Menu>
    </Box>
  );
}
