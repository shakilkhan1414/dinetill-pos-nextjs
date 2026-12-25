"use client";

import DateField from "@/components/ui/DateField";
import { useState, useTransition, type FormEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { CalendarDays } from "lucide-react";
import { PRESET_LABELS, PRESET_ORDER, type DashboardPreset } from "./range";

/**
 * URL-driven range filter: every change is a navigation (search params), the
 * server re-renders the dashboard. No client-side data fetching.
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

  const onPreset = (_: unknown, value: DashboardPreset | null) => {
    if (!value) return;
    if (value === "custom") {
      setShowCustom(true);
      return;
    }
    setShowCustom(false);
    go(new URLSearchParams({ preset: value }));
  };

  const invalid = !customFrom || !customTo || customFrom > customTo;
  const onApply = (e: FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    go(new URLSearchParams({ preset: "custom", from: customFrom, to: customTo }));
  };

  const selected: DashboardPreset = showCustom ? "custom" : preset;

  return (
    <Box sx={{ position: "relative" }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, alignItems: "center", justifyContent: "space-between" }}>
        <ToggleButtonGroup
          exclusive
          size="small"
          value={selected}
          onChange={onPreset}
          aria-label="Date range"
          sx={{
            bgcolor: "#FFFFFF",
            flexWrap: "wrap",
            "& .MuiToggleButton-root": {
              px: 1.75,
              py: 0.75,
              textTransform: "none",
              fontWeight: 600,
              color: "text.secondary",
              borderColor: "divider",
            },
            "& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover": {
              bgcolor: "primary.main",
              color: "#FFFFFF",
            },
          }}
        >
          {PRESET_ORDER.map((p) => (
            <ToggleButton key={p} value={p}>
              {PRESET_LABELS[p]}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "text.secondary" }}>
          <CalendarDays size={16} aria-hidden />
          <Typography variant="body2" sx={{ fontWeight: 600 }} aria-live="polite">
            {label}
          </Typography>
        </Box>
      </Box>

      {showCustom ? (
        <Box
          component="form"
          onSubmit={onApply}
          sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, alignItems: "flex-start", mt: 1.5 }}
        >
          <DateField size="small" label="From" fullWidth={false} value={customFrom} onChange={setCustomFrom} max={customTo || undefined} sx={{ width: 190 }} />
          <DateField
            size="small"
            label="To"
            fullWidth={false}
            value={customTo}
            onChange={setCustomTo}
            min={customFrom || undefined}
            error={Boolean(customFrom && customTo && customFrom > customTo)}
            helperText={customFrom && customTo && customFrom > customTo ? "Must be on or after the start date" : undefined}
            sx={{ width: 190 }}
          />
          <Button type="submit" variant="contained" disabled={invalid || pending} sx={{ height: 40 }}>
            Apply
          </Button>
        </Box>
      ) : null}

      {pending ? (
        <LinearProgress
          aria-label="Updating dashboard"
          sx={{ position: "absolute", left: 0, right: 0, bottom: -10, height: 2, borderRadius: 1 }}
        />
      ) : null}
    </Box>
  );
}
