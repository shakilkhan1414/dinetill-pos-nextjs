"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import Box from "@mui/material/Box";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import { Menu, X } from "lucide-react";
import Logo from "@/components/brand/Logo";
import { brand } from "@/theme/theme";

export const SIDEBAR_WIDTH = 264;

function SidebarPanel({ sidebar, onClose }: { sidebar: ReactNode; onClose?: () => void }) {
  return (
    <Box
      sx={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        bgcolor: brand.charcoal,
        color: brand.cream,
        backgroundImage:
          "radial-gradient(30rem 18rem at -20% -10%, rgba(178,58,40,0.45), transparent 70%), radial-gradient(20rem 14rem at 120% 110%, rgba(232,163,61,0.16), transparent 70%)",
      }}
    >
      <Box sx={{ position: "relative", px: 3, pt: 3, pb: 2.5, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Link href="/admin" style={{ textDecoration: "none" }}>
          <Logo size={36} tone="light" caption="Back office" />
        </Link>
        {onClose ? (
          <IconButton aria-label="Close menu" onClick={onClose} sx={{ color: brand.cream, position: "absolute", top: 8, right: 8 }}>
            <X size={20} />
          </IconButton>
        ) : null}
      </Box>
      {/* Clicking a link inside the mobile drawer closes it. */}
      <Box
        sx={{
          px: 1.5,
          pl: 2.25,
          pb: 3,
          overflowY: "auto",
          overflowX: "hidden",
          flex: 1,
          // Thin, low-contrast scrollbar (Firefox + WebKit/Blink).
          scrollbarWidth: "thin",
          scrollbarColor: "#c0402d transparent",
          "&::-webkit-scrollbar": { width: 6 },
          "&::-webkit-scrollbar-track": { background: "transparent" },
          "&::-webkit-scrollbar-thumb": { background: "#c0402d", borderRadius: 3 },
          "&::-webkit-scrollbar-thumb:hover": { background: "#d9583f" },
        }}
        onClick={onClose}
      >
        {sidebar}
      </Box>
    </Box>
  );
}

/** Responsive admin chrome: permanent sidebar on md+, drawer below. */
export default function AdminFrame({
  sidebar,
  topbar,
  children,
}: {
  sidebar: ReactNode;
  topbar: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Box sx={{ minHeight: "100dvh", bgcolor: "background.default" }}>
      <Box
        component="aside"
        sx={{
          display: { xs: "none", md: "block" },
          position: "fixed",
          inset: "0 auto 0 0",
          width: SIDEBAR_WIDTH,
          zIndex: 2,
        }}
      >
        <SidebarPanel sidebar={sidebar} />
      </Box>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        sx={{ display: { md: "none" } }}
        slotProps={{ paper: { sx: { width: SIDEBAR_WIDTH, border: 0 } } }}
      >
        <SidebarPanel sidebar={sidebar} onClose={() => setOpen(false)} />
      </Drawer>

      {/* overflowX: clip stops wide content adding a page-level horizontal scrollbar without making this a scroll container (the sticky header keeps working). */}
      <Box sx={{ ml: { md: `${SIDEBAR_WIDTH}px` }, minWidth: 0, overflowX: "clip", minHeight: "100dvh", display: "flex", flexDirection: "column" }}>
        <Box
          component="header"
          sx={{
            position: "sticky",
            top: 0,
            zIndex: 1,
            height: 68,
            px: { xs: 1.5, sm: 3, md: 4 },
            display: "flex",
            alignItems: "center",
            gap: 1.5,
            bgcolor: "background.default",
            borderBottom: 1,
            borderColor: "divider",
          }}
        >
          <IconButton
            aria-label="Open menu"
            onClick={() => setOpen(true)}
            sx={{ display: { md: "none" }, color: "text.primary" }}
          >
            <Menu size={22} />
          </IconButton>
          <Box sx={{ display: { md: "none" } }}>
            <Logo size={30} glyphOnly />
          </Box>
          <Box sx={{ flex: 1 }} />
          {topbar}
        </Box>
        <Box component="main" sx={{ flex: 1, px: { xs: 2, sm: 3, md: 5 }, pt: { xs: 1.5, md: 2 }, pb: { xs: 3, md: 4 } }}>
          {children}
        </Box>
      </Box>
    </Box>
  );
}
