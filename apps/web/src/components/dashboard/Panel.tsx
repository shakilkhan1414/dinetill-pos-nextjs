import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { MomoGlyph } from "@/components/brand/Logo";

/** Dashboard section card: title, optional subtitle and right-side action. */
export default function Panel({
  title,
  subtitle,
  action,
  children,
  minHeight,
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  minHeight?: number;
}) {
  return (
    <Paper
      variant="outlined"
      component="section"
      aria-label={title}
      sx={{ p: { xs: 2, md: 2.75 }, height: "100%", display: "flex", flexDirection: "column", minHeight }}
    >
      <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1.5, mb: 2, flexWrap: "wrap" }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h2" sx={{ fontWeight: 700, fontSize: 16, lineHeight: 1.3 }}>
            {title}
          </Typography>
          {subtitle ? (
            <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.25 }}>
              {subtitle}
            </Typography>
          ) : null}
        </Box>
        {action}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>{children}</Box>
    </Paper>
  );
}

/** Friendly "nothing yet" state used by every chart and list. */
export function EmptyState({ title, hint, height = 220 }: { title: string; hint?: string; height?: number }) {
  return (
    <Box
      role="status"
      sx={{
        flex: 1,
        minHeight: height,
        display: "grid",
        placeItems: "center",
        textAlign: "center",
        borderRadius: "12px",
        border: "1px dashed",
        borderColor: "divider",
        bgcolor: "#FDFAF5",
        px: 3,
        py: 4,
      }}
    >
      <Box>
        <Box sx={{ opacity: 0.55, mb: 1.25, display: "flex", justifyContent: "center" }} aria-hidden>
          <MomoGlyph size={40} />
        </Box>
        <Typography sx={{ fontWeight: 600 }}>{title}</Typography>
        {hint ? (
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5, maxWidth: 320 }}>
            {hint}
          </Typography>
        ) : null}
      </Box>
    </Box>
  );
}
