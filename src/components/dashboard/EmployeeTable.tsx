import Box from "@mui/material/Box";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import { formatBDT } from "@/lib/money";
import type { EmployeeRow } from "@/server/analytics/types";
import Panel, { EmptyState } from "./Panel";

export const tableSx = {
  "& th": {
    color: "text.secondary",
    fontWeight: 700,
    fontSize: 12,
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    borderBottomColor: "divider",
    py: 1,
    whiteSpace: "nowrap",
  },
  "& td": { borderBottomColor: "#F1E8DA", py: 1.25, fontVariantNumeric: "tabular-nums" },
  "& tbody tr:last-of-type td": { borderBottom: 0 },
  "& tbody tr:hover": { bgcolor: "#FDFAF5" },
} as const;

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

/** Sales per cashier in the selected range. */
export default function EmployeeTable({ rows }: { rows: EmployeeRow[] }) {
  return (
    <Panel title="Employee performance" subtitle="Paid orders by cashier">
      {rows.length === 0 ? (
        <EmptyState title="No sales yet in this period" hint="Each cashier's orders and takings will show up here." height={180} />
      ) : (
        <Box sx={{ overflowX: "auto" }}>
          <Table size="small" sx={tableSx}>
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell align="right">Orders</TableCell>
                <TableCell align="right">Sales</TableCell>
                <TableCell align="right">Pieces</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.userId}>
                  <TableCell>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
                      <Box
                        aria-hidden
                        sx={{
                          width: 28,
                          height: 28,
                          borderRadius: "50%",
                          bgcolor: "#FCEFD9",
                          color: "#8A5A14",
                          display: "grid",
                          placeItems: "center",
                          fontSize: 11,
                          fontWeight: 700,
                          flexShrink: 0,
                        }}
                      >
                        {initials(r.name)}
                      </Box>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {r.name}
                      </Typography>
                    </Box>
                  </TableCell>
                  <TableCell align="right">{r.orders}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>
                    {formatBDT(r.sales)}
                  </TableCell>
                  <TableCell align="right">{r.pieces}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
    </Panel>
  );
}
