"use client";

import { useState } from "react";
import Link from "next/link";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Divider from "@mui/material/Divider";
import ListItemIcon from "@mui/material/ListItemIcon";
import MenuItem from "@mui/material/MenuItem";
import MenuList from "@mui/material/MenuList";
import Popover from "@mui/material/Popover";
import Typography from "@mui/material/Typography";
import { ChevronDown, KeyRound, LogOut } from "lucide-react";
import ThemeSwitch from "@/components/ui/ThemeSwitch";
import { signOutAction } from "@/lib/auth/actions";
import { ui } from "@/theme/tokens";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? "?").slice(0, 2)).toUpperCase();
}

/** Who is signed in, the colour theme, password and sign-out. `onDark` for the till and kitchen headers. */
export default function AccountMenu({ name, role, canChangePassword, onDark }: { name: string; role: string; canChangePassword: boolean; onDark?: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  return (
    <>
      <ButtonBase
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        aria-label={`Account: ${name}`}
        sx={{
          gap: 1,
          minHeight: 44,
          pl: 0.5,
          pr: 1,
          borderRadius: "12px",
          color: onDark ? ui.onInk : ui.text,
          "&:hover": { bgcolor: onDark ? ui.inkRaised : ui.hover },
        }}
      >
        <Box aria-hidden sx={{ width: 34, height: 34, borderRadius: "11px", display: "grid", placeItems: "center", fontSize: 13, fontWeight: 700, bgcolor: ui.accent, color: ui.onAccent }}>
          {initials(name)}
        </Box>
        <Typography component="span" sx={{ display: { xs: "none", md: "block" }, fontSize: 14, fontWeight: 600, maxWidth: 160 }} noWrap>
          {name}
        </Typography>
        <Box component={ChevronDown} size={16} aria-hidden sx={{ display: { xs: "none", md: "block" }, opacity: 0.7 }} />
      </ButtonBase>
      <Popover
        anchorEl={anchor}
        open={!!anchor}
        onClose={close}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { "aria-label": "Account", role: "dialog", sx: { width: 304, mt: 0.75, pt: 1.5, borderRadius: "16px", border: `1px solid ${ui.line}`, boxShadow: ui.shadowMd } } }}
      >
        <Box sx={{ px: 2, pb: 1.5 }}>
          <Typography sx={{ fontWeight: 700 }} noWrap>
            {name}
          </Typography>
          <Typography sx={{ fontSize: 13.5, color: ui.muted }}>{role}</Typography>
        </Box>
        <Box sx={{ px: 1.5, pb: 1.5 }}>
          <ThemeSwitch />
        </Box>
        <Divider />
        <MenuList>
        {canChangePassword ? (
          <MenuItem component={Link} href="/change-password" onClick={close}>
            <ListItemIcon>
              <KeyRound size={18} />
            </ListItemIcon>
            Change password
          </MenuItem>
        ) : null}
        <MenuItem onClick={() => void signOutAction()}>
          <ListItemIcon>
            <LogOut size={18} />
          </ListItemIcon>
          Sign out
        </MenuItem>
        </MenuList>
      </Popover>
    </>
  );
}
