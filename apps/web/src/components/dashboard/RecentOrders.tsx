import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import { DHAKA_TZ } from "@/lib/dates";
import { formatBDT } from "@/lib/money";
import type { RecentOrderRow } from "@/server/analytics/types";
import { tableSx } from "./EmployeeTable";
import Panel, { EmptyState } from "./Panel";
import { paymentLabel } from "./chart-utils";

dayjs.extend(utc);
dayjs.extend(timezone);

/** Latest paid orders in the selected range (time shown in Asia/Dhaka). */
export default function RecentOrders({ rows }: { rows: RecentOrderRow[] }) {
  return (
    <Panel title="Recent transactions" subtitle="Latest paid orders in this period">
      {rows.length === 0 ? (
        <EmptyState title="No sales yet in this period" hint="Completed orders will be listed here." height={180} />
      ) : (
        <Box sx={{ overflowX: "auto" }}>
          <Table size="small" sx={tableSx}>
            <TableHead>
              <TableRow>
                <TableCell>Invoice</TableCell>
                <TableCell>Time</TableCell>
                <TableCell>Cashier</TableCell>
                <TableCell>Paid by</TableCell>
                <TableCell align="right">Total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((o) => {
                const t = dayjs(o.completedAt).tz(DHAKA_TZ);
                return (
                  <TableRow key={o.id}>
                    <TableCell sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>{o.invoiceNo}</TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>
                      <Typography variant="body2" component="span">
                        {t.format("h:mm A")}
                      </Typography>
                      <Typography variant="caption" component="span" sx={{ color: "text.secondary", ml: 0.75 }}>
                        {t.format("D MMM")}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>{o.cashierName}</TableCell>
                    <TableCell>
                      <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
                        {o.paymentMethods.length === 0 ? (
                          <Typography variant="body2" sx={{ color: "text.secondary" }}>
                            —
                          </Typography>
                        ) : (
                          o.paymentMethods.map((m) => (
                            <Chip
                              key={m}
                              size="small"
                              label={paymentLabel(m)}
                              variant="outlined"
                              sx={{ height: 22, fontSize: 12, borderColor: "divider" }}
                            />
                          ))
                        )}
                      </Box>
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                      {formatBDT(o.total)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      )}
    </Panel>
  );
}
