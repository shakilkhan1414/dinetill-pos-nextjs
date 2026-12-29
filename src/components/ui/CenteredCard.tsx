import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import Logo from "@/components/brand/Logo";
import { ui } from "@/theme/tokens";

/** Full-page card for screens outside the app chrome (password, not allowed, not found). */
export default function CenteredCard({ children, width = 440 }: { children: ReactNode; width?: number }) {
  return (
    <Box component="main" sx={{ minHeight: "100dvh", display: "grid", alignContent: "center", justifyItems: "center", gap: 3, px: 2, py: 5, bgcolor: ui.bg }}>
      <Logo size={38} />
      <Box sx={{ width: "100%", maxWidth: width, p: { xs: 2.5, sm: 4 }, borderRadius: "20px", border: `1px solid ${ui.line}`, bgcolor: ui.surface, boxShadow: ui.shadowMd }}>
        {children}
      </Box>
    </Box>
  );
}
