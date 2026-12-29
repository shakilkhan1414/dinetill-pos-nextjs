import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";

/** Placeholder with the outline of a back-office page: heading, optional tiles and filters, then rows. */
export default function PageSkeleton({ label, tiles = 0, filters = false, rows = 8, rowHeight = 52 }: { label: string; tiles?: number; filters?: boolean; rows?: number; rowHeight?: number }) {
  return (
    <Box aria-busy="true" aria-label={`Loading ${label}`} role="status">
      <Skeleton variant="rounded" width={210} height={32} sx={{ mb: 1 }} />
      <Skeleton variant="rounded" width={320} height={18} sx={{ mb: 3, maxWidth: "80%" }} />
      {tiles ? (
        <Box sx={{ display: "grid", gap: 1.75, mb: 2.5, gridTemplateColumns: { xs: "repeat(2, 1fr)", sm: "repeat(auto-fit, minmax(200px, 1fr))" } }}>
          {Array.from({ length: tiles }, (_, i) => (
            <Skeleton key={i} variant="rounded" height={116} sx={{ borderRadius: "14px" }} />
          ))}
        </Box>
      ) : null}
      {filters ? <Skeleton variant="rounded" height={40} sx={{ mb: 2, maxWidth: 560 }} /> : null}
      <Box sx={{ display: "grid", gap: 1 }}>
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} variant="rounded" height={rowHeight} sx={{ borderRadius: "12px" }} />
        ))}
      </Box>
    </Box>
  );
}
