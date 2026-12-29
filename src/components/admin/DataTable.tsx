"use client";

import type { KeyboardEvent, ReactNode } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowData,
} from "@tanstack/react-table";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableFooter from "@mui/material/TableFooter";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import type { SxProps, Theme } from "@mui/material/styles";
import { brand } from "@/theme/theme";

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    /** Cell alignment for header and body. */
    align?: "left" | "right" | "center";
    /** Fixed/min width for the column (CSS value). */
    width?: number | string;
    /** Hide on narrow screens (below `md`). */
    hideOnMobile?: boolean;
  }
}

export type DataTableProps<T> = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- TanStack's own idiom for mixed-value columns
  columns: ColumnDef<T, any>[];
  data: T[];
  getRowId: (row: T) => string;
  /** Rendered instead of the table body when `data` is empty. */
  emptyState?: ReactNode;
  /** Accessible table label. */
  ariaLabel: string;
  /** Extra styles per row (e.g. dim inactive rows). */
  rowSx?: (row: T) => SxProps<Theme> | undefined;
  /** Makes rows clickable (pointer + Enter/Space when focused); `rowLabel` names the row for screen readers. */
  onRowClick?: (row: T) => void;
  rowLabel?: (row: T) => string;
  /** A bold last row (e.g. totals): cell content by column id; columns without an entry stay empty. Hidden when there are no rows. */
  footerRow?: Record<string, ReactNode>;
};

/** Generic read-only table on TanStack Table v8 + MUI. Sorting/paging are left to the caller. */
export default function DataTable<T>({ columns, data, getRowId, emptyState, ariaLabel, rowSx, onRowClick, rowLabel, footerRow }: DataTableProps<T>) {
  // TanStack returns non-memoisable functions; the React Compiler lint knows to skip it.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({ data, columns, getRowId, getCoreRowModel: getCoreRowModel() });
  const hide = (h?: boolean) => (h ? { display: { xs: "none", md: "table-cell" } } : {});

  return (
    <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: "14px", overflowX: "auto" }}>
      <Table aria-label={ariaLabel} sx={{ minWidth: 560 }}>
        <TableHead>
          {table.getHeaderGroups().map((hg) => (
            <TableRow key={hg.id}>
              {hg.headers.map((h) => {
                const meta = h.column.columnDef.meta;
                return (
                  <TableCell
                    key={h.id}
                    align={meta?.align}
                    sx={{
                      width: meta?.width,
                      bgcolor: brand.creamDeep,
                      color: "text.secondary",
                      fontWeight: 700,
                      fontSize: 12,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      whiteSpace: "nowrap",
                      ...hide(meta?.hideOnMobile),
                    }}
                  >
                    {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableHead>
        <TableBody>
          {data.length === 0 && emptyState ? (
            <TableRow>
              <TableCell colSpan={table.getAllLeafColumns().length} sx={{ py: 6, textAlign: "center", border: 0 }}>
                {emptyState}
              </TableCell>
            </TableRow>
          ) : (
            table.getRowModel().rows.map((row) => (
              <TableRow
                key={row.id}
                hover
                sx={[
                  onRowClick ? { cursor: "pointer", "&:focus-visible": { outline: "2px solid", outlineOffset: -2 } } : {},
                  ...[rowSx?.(row.original) ?? {}].flat(),
                ] as SxProps<Theme>}
                {...(onRowClick
                  ? {
                      tabIndex: 0,
                      "aria-label": rowLabel?.(row.original),
                      onClick: () => onRowClick(row.original),
                      onKeyDown: (e: KeyboardEvent) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onRowClick(row.original);
                        }
                      },
                    }
                  : {})}
              >
                {row.getVisibleCells().map((cell) => {
                  const meta = cell.column.columnDef.meta;
                  return (
                    <TableCell key={cell.id} align={meta?.align} sx={hide(meta?.hideOnMobile)}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          )}
        </TableBody>
        {footerRow && data.length > 0 ? (
          <TableFooter>
            <TableRow sx={{ bgcolor: brand.creamDeep }}>
              {table.getVisibleLeafColumns().map((col) => {
                const meta = col.columnDef.meta;
                return (
                  <TableCell
                    key={col.id}
                    align={meta?.align}
                    sx={{ fontWeight: 800, color: "text.primary", fontSize: 14, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", ...hide(meta?.hideOnMobile) }}
                  >
                    {footerRow[col.id] ?? null}
                  </TableCell>
                );
              })}
            </TableRow>
          </TableFooter>
        ) : null}
      </Table>
    </TableContainer>
  );
}
