import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { brand } from "@/theme/theme";

export type TooltipRow = { label: string; value: string; color?: string };

/** Shared Recharts tooltip card (title + label/value rows, text in text inks). */
export default function ChartTooltip({ title, rows }: { title: string; rows: TooltipRow[] }) {
  return (
    <Box
      sx={{
        bgcolor: "#FFFFFF",
        border: `1px solid ${brand.line}`,
        borderRadius: "10px",
        boxShadow: "0 8px 24px rgba(43,37,35,0.12)",
        px: 1.5,
        py: 1.25,
        minWidth: 160,
      }}
    >
      <Typography variant="caption" sx={{ fontWeight: 700, color: "text.primary", display: "block", mb: 0.5 }}>
        {title}
      </Typography>
      {rows.map((r) => (
        <Box key={r.label} sx={{ display: "flex", alignItems: "center", gap: 1, justifyContent: "space-between" }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
            {r.color ? <Box sx={{ width: 8, height: 8, borderRadius: "2px", bgcolor: r.color }} aria-hidden /> : null}
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {r.label}
            </Typography>
          </Box>
          <Typography variant="caption" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
            {r.value}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}
