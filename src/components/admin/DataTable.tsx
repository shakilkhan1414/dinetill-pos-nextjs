"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type RowData } from "@tanstack/react-table";
import Box from "@mui/material/Box";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableFooter from "@mui/material/TableFooter";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import type { SxProps, Theme } from "@mui/material/styles";
import { tabular, ui } from "@/theme/tokens";

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    /** Cell alignment for header and body. */
    align?: "left" | "right" | "center";
    /** Fixed/min width for the column (CSS value). */
    width?: number | string;
    /** Card label when the header isn't plain text; "" shows the value without a label. */
    label?: string;
    /** Left out of the phone card (the row opens a detail view that has it). */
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

/** The table's own width decides, so it also becomes cards in a narrow panel on a wide screen. */
const CARDS = "@container (max-width: 639.95px)";

/**
 * Read-only table (TanStack + MUI) that turns into a list of cards when it is
 * narrow: the first column becomes the card's heading, the others "label: value"
 * lines. Explicit roles keep it a table for screen readers once CSS changes its
 * display. Sorting and paging are left to the caller.
 */
export default function DataTable<T>({ columns, data, getRowId, emptyState, ariaLabel, rowSx, onRowClick, rowLabel, footerRow }: DataTableProps<T>) {
  // TanStack returns non-memoisable functions; the React Compiler lint knows to skip it.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({ data, columns, getRowId, getCoreRowModel: getCoreRowModel() });

  const label = (def: ColumnDef<T>) => def.meta?.label ?? (typeof def.header === "string" ? def.header : "");
  const cardCell = (first: boolean, hidden?: boolean) => ({
    [CARDS]: hidden
      ? { display: "none" }
      : {
          display: "flex",
          flexDirection: "row", // MUI reverses right-aligned cells
          alignItems: "center",
          justifyContent: "space-between",
          gap: 2,
          width: "auto",
          border: 0,
          p: 0,
          minHeight: first ? 32 : 28,
          ...(first
            ? { fontSize: 15.5, fontWeight: 650, textAlign: "left", mb: 0.5 }
            : { textAlign: "right", "&:not([data-label=''])::before": { content: "attr(data-label)", color: ui.muted, fontSize: 13.5, fontWeight: 500, textAlign: "left", flexShrink: 0 } }),
          "&[data-label='']": { justifyContent: first ? "flex-start" : "flex-end" },
          "&:empty": { display: "none" },
        },
  });
  const empty = data.length === 0 && emptyState;

  return (
    <Box
      role="region"
      aria-label={ariaLabel}
      tabIndex={0}
      sx={{ containerType: "inline-size", overflowX: "auto", borderRadius: "16px", border: `1px solid ${ui.line}`, bgcolor: ui.surface }}
    >
      <Table role="table" aria-label={ariaLabel} sx={{ [CARDS]: { display: "block" } }}>
        <TableHead role="rowgroup" sx={{ [CARDS]: { display: "none" } }}>
          {table.getHeaderGroups().map((hg) => (
            <TableRow key={hg.id} role="row">
              {hg.headers.map((h) => (
                <TableCell
                  key={h.id}
                  role="columnheader"
                  align={h.column.columnDef.meta?.align}
                  sx={{ width: h.column.columnDef.meta?.width, py: 1.25, bgcolor: ui.sunken, color: ui.muted, fontWeight: 600, fontSize: 13, whiteSpace: "nowrap" }}
                >
                  {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableHead>
        <TableBody role="rowgroup" sx={{ "& > tr:last-child > td": { borderBottom: footerRow ? undefined : 0 }, [CARDS]: { display: "block" } }}>
          {empty ? (
            <TableRow role="row" sx={{ [CARDS]: { display: "block" } }}>
              <TableCell role="cell" colSpan={table.getAllLeafColumns().length} sx={{ textAlign: "center", border: 0, [CARDS]: { display: "block" } }}>
                {emptyState}
              </TableCell>
            </TableRow>
          ) : (
            table.getRowModel().rows.map((row) => (
              <TableRow
                key={row.id}
                role="row"
                sx={
                  [
                    { "&:hover": { bgcolor: onRowClick ? ui.hover : undefined }, [CARDS]: { display: "block", position: "relative", px: 2, py: 1.5, borderBottom: `1px solid ${ui.line}`, "&:last-child": { borderBottom: 0 } } },
                    onRowClick ? { cursor: "pointer", "&:focus-visible": { outline: `2px solid ${ui.primary}`, outlineOffset: -2 } } : {},
                    ...[rowSx?.(row.original) ?? {}].flat(),
                  ] as SxProps<Theme>
                }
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
                {row.getVisibleCells().map((cell, i) => {
                  const def = cell.column.columnDef;
                  return (
                    <TableCell
                      key={cell.id}
                      role="cell"
                      align={def.meta?.align}
                      data-label={i === 0 ? "" : label(def as ColumnDef<T>)}
                      sx={{ fontSize: 14.5, ...(def.meta?.align === "right" ? tabular : {}), ...cardCell(i === 0, def.meta?.hideOnMobile) }}
                    >
                      {flexRender(def.cell, cell.getContext())}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          )}
        </TableBody>
        {footerRow && data.length > 0 ? (
          <TableFooter role="rowgroup" sx={{ [CARDS]: { display: "block" } }}>
            <TableRow role="row" sx={{ bgcolor: ui.sunken, [CARDS]: { display: "block", px: 2, py: 1.5 } }}>
              {table.getVisibleLeafColumns().map((col, i) => {
                const meta = col.columnDef.meta;
                const content = footerRow[col.id] ?? null;
                return (
                  <TableCell
                    key={col.id}
                    role="cell"
                    align={meta?.align}
                    data-label={i === 0 ? "" : label(col.columnDef as ColumnDef<T>)}
                    sx={{ fontWeight: 700, color: ui.text, fontSize: 14.5, whiteSpace: "nowrap", border: 0, ...tabular, ...cardCell(i === 0, content === null) }}
                  >
                    {content}
                  </TableCell>
                );
              })}
            </TableRow>
          </TableFooter>
        ) : null}
      </Table>
    </Box>
  );
}
