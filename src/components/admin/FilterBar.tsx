import type { ReactNode } from "react";
import Box from "@mui/material/Box";
import LinearProgress from "@mui/material/LinearProgress";

/** Search and filters above a list: one wrapping row, two abreast on phones (the search takes a full row). */
export default function FilterBar({ children, loading, label = "list" }: { children: ReactNode; loading?: boolean; label?: string }) {
  return (
    <Box
      role="search"
      aria-label={`Filter ${label}`}
      sx={{
        position: "relative",
        mb: 2,
        display: { xs: "grid", sm: "flex" },
        flexWrap: "wrap",
        alignItems: "center",
        gap: 1.25,
        gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
        "&& > .MuiFormControl-root:not(:first-of-type)": { width: { sm: 170 } }, // && beats the control's own width and min-width
        "& > :first-of-type, & > .wide": { gridColumn: "1 / -1" },
        "& > .MuiButton-root": { minWidth: 0 },
      }}
    >
      {children}
      {loading ? <LinearProgress aria-label={`Loading ${label}`} sx={{ position: "absolute", inset: "auto 0 -9px 0", height: 2, borderRadius: 1 }} /> : null}
    </Box>
  );
}
