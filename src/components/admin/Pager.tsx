"use client";

import TablePagination from "@mui/material/TablePagination";
import { PAGE_SIZE_OPTIONS } from "@/lib/page-size";
import { ui } from "@/theme/tokens";

/** Page size and previous / next for a server-paged list. Pages count from 1. */
export default function Pager({ total, page, pageSize, onPage, onPageSize }: { total: number; page: number; pageSize: number; onPage: (page: number) => void; onPageSize: (size: number) => void }) {
  if (total === 0) return null;
  return (
    <TablePagination
      component="div"
      count={total}
      page={Math.min(page - 1, Math.max(0, Math.ceil(total / pageSize) - 1))}
      rowsPerPage={pageSize}
      rowsPerPageOptions={PAGE_SIZE_OPTIONS}
      onPageChange={(_, p) => onPage(p + 1)}
      onRowsPerPageChange={(e) => onPageSize(Number(e.target.value))}
      labelRowsPerPage="Per page"
      sx={{
        color: ui.muted,
        "& .MuiTablePagination-toolbar": { px: 0.5, flexWrap: "wrap", justifyContent: "flex-end" },
        "& .MuiTablePagination-spacer": { display: { xs: "none", sm: "block" } },
      }}
    />
  );
}
