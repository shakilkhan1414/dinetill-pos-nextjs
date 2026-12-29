import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import Box from "@mui/material/Box";
import { ReceiptText } from "lucide-react";
import LinkButton from "@/components/LinkButton";
import EmptyState from "@/components/ui/EmptyState";
import Panel from "@/components/ui/Panel";
import { DHAKA_TZ } from "@/lib/dates";
import { formatBDT } from "@/lib/money";
import type { RecentOrderRow } from "@/server/analytics/types";
import { ui, tabular } from "@/theme/tokens";
import { paymentLabel } from "./chart-utils";

dayjs.extend(utc);
dayjs.extend(timezone);

/** Latest paid orders in the selected range (Dhaka time). `allHref`: the Orders page, for roles that may open it. */
export default function RecentOrders({ rows, allHref }: { rows: RecentOrderRow[]; allHref?: string }) {
  return (
    <Panel
      title="Latest sales"
      action={
        allHref ? (
          <LinkButton href={allHref} size="small">
            All orders
          </LinkButton>
        ) : null
      }
    >
      {rows.length === 0 ? (
        <EmptyState compact icon={<ReceiptText size={24} />} title="No sales in this period" />
      ) : (
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
          {rows.slice(0, 7).map((o) => (
            <Box component="li" key={o.id} sx={{ display: "flex", justifyContent: "space-between", gap: 2, py: 1.1, "&:not(:last-of-type)": { borderBottom: `1px solid ${ui.line}` } }}>
              <Box sx={{ minWidth: 0 }}>
                <Box sx={{ fontWeight: 600, ...tabular }}>{o.invoiceNo}</Box>
                <Box sx={{ fontSize: 13.5, color: ui.muted }}>
                  {dayjs(o.completedAt).tz(DHAKA_TZ).format("D MMM, h:mm A")} by {o.cashierName}
                </Box>
              </Box>
              <Box sx={{ textAlign: "right", whiteSpace: "nowrap" }}>
                <Box sx={{ fontWeight: 650, ...tabular }}>{formatBDT(o.total)}</Box>
                <Box sx={{ fontSize: 13.5, color: ui.muted }}>{o.paymentMethods.map(paymentLabel).join(" + ")}</Box>
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </Panel>
  );
}
