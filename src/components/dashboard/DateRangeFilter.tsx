"use client";

import { useState, useTransition, type FormEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import DateField from "@/components/ui/DateField";
import Segmented from "@/components/ui/Segmented";
import { ui } from "@/theme/tokens";
import { PRESET_LABELS, PRESET_ORDER, type DashboardPreset } from "./range";

/**
 * Date range in the URL: every change is a navigation and the server renders
 * the page again.
 */
export default function DateRangeFilter({
  preset,
  from,
  to,
  label,
  keep,
}: {
  preset: DashboardPreset;
  /** Inclusive Dhaka dates (YYYY-MM-DD) of the active range. */
  from: string;
  to: string;
  label: string;
  /** Other search params carried over on every range change (e.g. the Orders page filters). */
  keep?: Record<string, string>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [showCustom, setShowCustom] = useState(preset === "custom");
  const [customFrom, setCustomFrom] = useState(from);
  const [customTo, setCustomTo] = useState(to);

  const go = (qs: URLSearchParams) => {
    for (const [k, v] of Object.entries(keep ?? {})) if (!qs.has(k)) qs.set(k, v);
    startTransition(() => router.push(`${pathname}?${qs.toString()}`, { scroll: false }));
  };

  const onPreset = (value: DashboardPreset) => {
    setShowCustom(value === "custom");
    if (value !== "custom") go(new URLSearchParams({ preset: value }));
  };

  const backwards = Boolean(customFrom && customTo && customFrom > customTo);
  const invalid = !customFrom || !customTo || backwards;
  const onApply = (e: FormEvent) => {
    e.preventDefault();
    if (!invalid) go(new URLSearchParams({ preset: "custom", from: customFrom, to: customTo }));
  };

  return (
    <Box sx={{ position: "relative" }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.25, alignItems: "center", justifyContent: "space-between" }}>
        {/* One row that scrolls sideways on a phone, running to the screen's edge. */}
        <Box sx={{ overflowX: "auto", scrollbarWidth: "none", mx: { xs: -2, sm: 0 }, px: { xs: 2, sm: 0 }, maxWidth: { xs: "calc(100% + 32px)", sm: "100%" } }}>
          <Segmented ariaLabel="Dates" value={showCustom ? "custom" : preset} onChange={onPreset} options={PRESET_ORDER.map((value) => ({ value, label: PRESET_LABELS[value] }))} sx={{ gridAutoColumns: "auto" }} />
        </Box>
        <Box aria-live="polite" sx={{ fontSize: 14, fontWeight: 550, color: ui.muted }}>
          {label}
        </Box>
      </Box>

      {showCustom ? (
        <Box component="form" onSubmit={onApply} sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "190px 190px auto" }, justifyContent: "start", gap: 1.25, alignItems: "start", mt: 1.5 }}>
          <DateField label="From" value={customFrom} onChange={setCustomFrom} max={customTo || undefined} />
          <DateField label="To" value={customTo} onChange={setCustomTo} min={customFrom || undefined} error={backwards} helperText={backwards ? "Must be on or after the start date" : undefined} />
          <Button type="submit" variant="contained" disabled={invalid || pending} sx={{ gridColumn: { xs: "1 / -1", sm: "auto" } }}>
            Show
          </Button>
        </Box>
      ) : null}

      {pending ? <LinearProgress aria-label="Loading" sx={{ position: "absolute", left: 0, right: 0, bottom: -9, height: 2, borderRadius: 1 }} /> : null}
    </Box>
  );
}
