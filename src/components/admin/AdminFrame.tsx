"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { Menu, X } from "lucide-react";
import Logo, { AppMark } from "@/components/brand/Logo";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { ui } from "@/theme/tokens";
import { isActivePath, quickNav, visibleNav, type NavItem } from "./nav";

export const SIDEBAR_WIDTH = 244;
const TAB_BAR = 60;

function NavLink({ item, onClick }: { item: NavItem; onClick?: () => void }) {
  const active = isActivePath(usePathname(), item.href);
  const Icon = item.icon;
  return (
    <ButtonBase
      component={Link}
      href={item.href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      sx={{
        width: "100%",
        justifyContent: "flex-start",
        gap: 1.5,
        px: 1.5,
        minHeight: 40,
        "@media (pointer: coarse)": { minHeight: 46 },
        borderRadius: "10px",
        fontSize: 14.5,
        fontWeight: active ? 650 : 500,
        color: active ? ui.onInk : ui.onInkMuted,
        bgcolor: active ? ui.inkRaised : "transparent",
        "&:hover": { bgcolor: ui.inkRaised, color: ui.onInk },
        "& svg": { color: active ? ui.accent : "inherit", flexShrink: 0 },
      }}
    >
      <Icon size={19} strokeWidth={1.9} aria-hidden />
      {item.label}
    </ButtonBase>
  );
}

function SidebarPanel({ permissions, onClose }: { permissions: readonly PermissionKey[]; onClose?: () => void }) {
  return (
    <Box sx={{ height: "100%", display: "flex", flexDirection: "column", bgcolor: ui.ink, color: ui.onInk, pb: "env(safe-area-inset-bottom, 0px)" }}>
      <Box sx={{ height: 64, px: 2.5, display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
        <Link href="/admin" onClick={onClose} style={{ color: "inherit", textDecoration: "none" }}>
          <Logo size={34} />
        </Link>
        {onClose ? (
          <IconButton aria-label="Close menu" onClick={onClose} sx={{ color: ui.onInk, mr: -1 }}>
            <X size={20} />
          </IconButton>
        ) : null}
      </Box>
      <Box component="nav" aria-label="Back office" sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 1.5, pb: 3, scrollbarWidth: "thin", scrollbarColor: `${ui.inkLine} transparent` }}>
        {visibleNav(permissions).map((g) => (
          <Box key={g.title} sx={{ mt: 1.5 }}>
            <Typography component="h2" sx={{ px: 1.5, pb: 0.5, fontSize: 12, fontWeight: 600, color: ui.onInkMuted, opacity: 0.8 }}>
              {g.title}
            </Typography>
            <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: "2px" }}>
              {g.items.map((item) => (
                <li key={item.href}>
                  <NavLink item={item} onClick={onClose} />
                </li>
              ))}
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

/** Phone tab bar: thumb-reachable shortcuts, with the full menu as the last tab. */
function TabBar({ permissions, onMenu }: { permissions: readonly PermissionKey[]; onMenu: () => void }) {
  const pathname = usePathname();
  const items = quickNav(permissions);
  const tab = (active: boolean) => ({
    flex: 1,
    flexDirection: "column",
    gap: "3px",
    height: TAB_BAR,
    fontSize: 12,
    fontWeight: active ? 700 : 550,
    color: active ? ui.primary : ui.muted,
  });
  return (
    <Box
      component="nav"
      aria-label="Shortcuts"
      sx={{
        display: { xs: "flex", sm: "none" },
        position: "fixed",
        inset: "auto 0 0 0",
        zIndex: 5,
        bgcolor: ui.surface,
        borderTop: `1px solid ${ui.line}`,
        pb: "env(safe-area-inset-bottom, 0px)",
      }}
    >
      {items.map(({ href, label, icon: Icon }) => {
        const active = isActivePath(pathname, href);
        return (
          <ButtonBase key={href} component={Link} href={href} aria-current={active ? "page" : undefined} sx={tab(active)}>
            <Icon size={21} strokeWidth={active ? 2.3 : 1.9} aria-hidden />
            {label}
          </ButtonBase>
        );
      })}
      <ButtonBase onClick={onMenu} aria-haspopup="dialog" sx={tab(false)}>
        <Menu size={21} strokeWidth={1.9} aria-hidden />
        Menu
      </ButtonBase>
    </Box>
  );
}

/** Back-office chrome: fixed sidebar on desktops, drawer on tablets, drawer plus tab bar on phones. */
export default function AdminFrame({ permissions, topbar, children }: { permissions: readonly PermissionKey[]; topbar: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Box sx={{ minHeight: "100dvh", bgcolor: ui.bg }}>
      <Box component="aside" sx={{ display: { xs: "none", lg: "block" }, position: "fixed", inset: "0 auto 0 0", width: SIDEBAR_WIDTH, zIndex: 4 }}>
        <SidebarPanel permissions={permissions} />
      </Box>
      <Drawer open={open} onClose={() => setOpen(false)} sx={{ display: { lg: "none" } }} slotProps={{ paper: { "aria-label": "Menu", sx: { width: 280, maxWidth: "86vw", border: 0 } } }}>
        <SidebarPanel permissions={permissions} onClose={() => setOpen(false)} />
      </Drawer>

      <Box sx={{ ml: { lg: `${SIDEBAR_WIDTH}px` }, minWidth: 0, minHeight: "100dvh", display: "flex", flexDirection: "column" }}>
        <Box
          component="header"
          sx={{
            position: "sticky",
            top: 0,
            zIndex: 3,
            height: 64,
            px: { xs: 1.5, sm: 2.5, xl: 4 },
            display: "flex",
            alignItems: "center",
            gap: 1,
            bgcolor: ui.surface,
            borderBottom: `1px solid ${ui.line}`,
          }}
        >
          <IconButton aria-label="Open menu" onClick={() => setOpen(true)} sx={{ display: { xs: "none", sm: "inline-flex", lg: "none" }, color: ui.text }}>
            <Menu size={22} />
          </IconButton>
          <Box component={Link} href="/admin" aria-label="Dashboard" sx={{ display: { lg: "none" } }}>
            <AppMark size={32} />
          </Box>
          <Box sx={{ flex: 1 }} />
          {topbar}
        </Box>
        <Box
          component="main"
          sx={{ flex: 1, minWidth: 0, px: { xs: 1.75, sm: 2.5, xl: 4 }, pt: { xs: 2, sm: 3 }, pb: { xs: `calc(${TAB_BAR + 24}px + env(safe-area-inset-bottom, 0px))`, sm: 5 } }}
        >
          <Box sx={{ maxWidth: 1480, mx: "auto" }}>{children}</Box>
        </Box>
      </Box>
      <TabBar permissions={permissions} onMenu={() => setOpen(true)} />
    </Box>
  );
}
