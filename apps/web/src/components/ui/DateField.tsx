"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import Popover from "@mui/material/Popover";
import TextField from "@mui/material/TextField";
import type { SxProps, Theme } from "@mui/material/styles";
import Typography from "@mui/material/Typography";
import dayjs, { type Dayjs } from "dayjs";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { brand } from "@/theme/theme";

const ISO = "YYYY-MM-DD";
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

type Props = {
  label: string;
  /** "YYYY-MM-DD" or "" */
  value: string;
  onChange: (value: string) => void;
  /** "YYYY-MM-DD" bounds (inclusive). */
  min?: string;
  max?: string;
  size?: "small" | "medium";
  disabled?: boolean;
  error?: boolean;
  helperText?: ReactNode;
  required?: boolean;
  fullWidth?: boolean;
  /** Show a clear (×) button while a date is set. */
  clearable?: boolean;
  sx?: SxProps<Theme>;
  name?: string;
  onBlur?: () => void;
};

/** A styled date picker (popover calendar) with `YYYY-MM-DD` string values. Replaces the browser's native date input. */
export default function DateField({
  label,
  value,
  onChange,
  min,
  max,
  size,
  disabled,
  error,
  helperText,
  required,
  fullWidth = true,
  clearable = false,
  sx,
  name,
  onBlur,
}: Props) {
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [view, setView] = useState<Dayjs>(() => dayjs());
  const [mode, setMode] = useState<"days" | "months">("days");

  const selected = value && dayjs(value, ISO, true).isValid() ? dayjs(value, ISO) : null;
  const minD = min ? dayjs(min, ISO) : null;
  const maxD = max ? dayjs(max, ISO) : null;
  const today = dayjs();
  const isOff = (d: Dayjs) => Boolean((minD && d.isBefore(minD, "day")) || (maxD && d.isAfter(maxD, "day")));

  const open = (el: HTMLElement) => {
    if (disabled) return;
    setView(selected ?? (maxD && today.isAfter(maxD) ? maxD : minD && today.isBefore(minD) ? minD : today));
    setMode("days");
    setAnchor(el);
  };
  const close = () => {
    setAnchor(null);
    onBlur?.();
  };
  const pick = (d: Dayjs) => {
    onChange(d.format(ISO));
    close();
  };

  const cells = useMemo(() => {
    const start = view.startOf("month");
    const lead = start.day();
    return Array.from({ length: 42 }, (_, i) => start.add(i - lead, "day"));
  }, [view]);

  const todayOff = isOff(today);

  return (
    <>
      <TextField
        id={id}
        name={name}
        label={label}
        size={size}
        required={required}
        fullWidth={fullWidth}
        disabled={disabled}
        error={error}
        helperText={helperText}
        value={selected ? selected.format("DD MMM YYYY") : ""}
        placeholder="Select date"
        onClick={(e) => open(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
            e.preventDefault();
            open(e.currentTarget);
          }
        }}
        sx={sx}
        slotProps={{
          inputLabel: { shrink: true },
          htmlInput: { readOnly: true, style: { cursor: disabled ? "default" : "pointer" }, "aria-haspopup": "dialog" },
          input: {
            endAdornment: (
              <InputAdornment position="end">
                {clearable && selected && !disabled ? (
                  <IconButton
                    size="small"
                    aria-label={`Clear ${label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange("");
                    }}
                  >
                    <X size={15} />
                  </IconButton>
                ) : null}
                <Box sx={{ display: "grid", placeItems: "center", color: selected ? "primary.main" : "text.secondary" }}>
                  <CalendarDays size={18} />
                </Box>
              </InputAdornment>
            ),
          },
        }}
      />
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "left" }}
        slotProps={{
          paper: {
            role: "dialog",
            "aria-label": `Choose ${label}`,
            sx: {
              mt: 0.75,
              width: 304,
              borderRadius: "18px",
              border: 1,
              borderColor: brand.line,
              boxShadow: "0 18px 44px rgba(43,37,35,0.22)",
              overflow: "hidden",
            },
          },
        }}
      >
        <Box sx={{ background: `linear-gradient(135deg, ${brand.red} 0%, ${brand.redDark} 100%)`, color: "#fff", px: 2, py: 1.5 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 700, opacity: 0.8, letterSpacing: 0.6, textTransform: "uppercase" }}>
            {label}
          </Typography>
          <Typography sx={{ fontFamily: "var(--font-display), Georgia, serif", fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>
            {selected ? selected.format("ddd, D MMM YYYY") : "Pick a date"}
          </Typography>
        </Box>

        <Box sx={{ p: 1.5 }}>
          <Box sx={{ display: "flex", alignItems: "center", mb: 0.75 }}>
            <IconButton
              size="small"
              aria-label={mode === "days" ? "Previous month" : "Previous year"}
              onClick={() => setView((v) => v.subtract(1, mode === "days" ? "month" : "year"))}
            >
              <ChevronLeft size={18} />
            </IconButton>
            <ButtonBase
              onClick={() => setMode((m) => (m === "days" ? "months" : "days"))}
              aria-label="Switch between days and months"
              sx={{ flex: 1, py: 0.5, borderRadius: "10px", fontWeight: 800, fontSize: 15, "&:hover": { bgcolor: brand.cream } }}
            >
              {mode === "days" ? view.format("MMMM YYYY") : view.format("YYYY")}
            </ButtonBase>
            <IconButton
              size="small"
              aria-label={mode === "days" ? "Next month" : "Next year"}
              onClick={() => setView((v) => v.add(1, mode === "days" ? "month" : "year"))}
            >
              <ChevronRight size={18} />
            </IconButton>
          </Box>

          {mode === "days" ? (
            <>
              <Box sx={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", mb: 0.5 }}>
                {WEEKDAYS.map((w) => (
                  <Typography key={w} sx={{ textAlign: "center", fontSize: 12, fontWeight: 700, color: "text.secondary", py: 0.5 }}>
                    {w}
                  </Typography>
                ))}
              </Box>
              <Box sx={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", rowGap: 0.25 }}>
                {cells.map((d) => {
                  const inMonth = d.month() === view.month();
                  const isSel = selected ? d.isSame(selected, "day") : false;
                  const isToday = d.isSame(today, "day");
                  const off = isOff(d);
                  return (
                    <ButtonBase
                      key={d.format(ISO)}
                      disabled={off}
                      onClick={() => pick(d)}
                      aria-label={d.format("D MMMM YYYY")}
                      aria-pressed={isSel}
                      sx={{
                        width: 38,
                        height: 38,
                        mx: "auto",
                        borderRadius: "12px",
                        fontSize: 14,
                        fontWeight: isSel || isToday ? 800 : 600,
                        fontVariantNumeric: "tabular-nums",
                        color: isSel ? "#fff" : !inMonth ? "text.disabled" : "text.primary",
                        bgcolor: isSel ? brand.red : "transparent",
                        boxShadow: isSel ? "0 6px 14px rgba(142,44,30,0.32)" : "none",
                        border: isToday && !isSel ? `1.5px solid ${brand.saffron}` : "1.5px solid transparent",
                        "&:hover": { bgcolor: isSel ? brand.redDark : brand.creamDeep },
                        "&.Mui-disabled": { opacity: 0.3 },
                      }}
                    >
                      {d.date()}
                    </ButtonBase>
                  );
                })}
              </Box>
            </>
          ) : (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 0.75, py: 0.5 }}>
              {Array.from({ length: 12 }, (_, m) => {
                const first = view.month(m).startOf("month");
                const off = Boolean((minD && first.endOf("month").isBefore(minD, "day")) || (maxD && first.isAfter(maxD, "day")));
                const isCur = m === view.month();
                return (
                  <ButtonBase
                    key={m}
                    disabled={off}
                    onClick={() => {
                      setView(first);
                      setMode("days");
                    }}
                    sx={{
                      py: 1.25,
                      borderRadius: "12px",
                      fontWeight: 700,
                      fontSize: 14,
                      color: isCur ? "#fff" : "text.primary",
                      bgcolor: isCur ? brand.red : brand.cream,
                      "&:hover": { bgcolor: isCur ? brand.redDark : brand.creamDeep },
                      "&.Mui-disabled": { opacity: 0.3 },
                    }}
                  >
                    {first.format("MMM")}
                  </ButtonBase>
                );
              })}
            </Box>
          )}

          <Box sx={{ display: "flex", justifyContent: "space-between", mt: 1, pt: 1, borderTop: 1, borderColor: "divider" }}>
            <Button size="small" onClick={() => pick(today)} disabled={todayOff} sx={{ fontWeight: 700 }}>
              Today
            </Button>
            {clearable && selected ? (
              <Button
                size="small"
                color="inherit"
                onClick={() => {
                  onChange("");
                  close();
                }}
                sx={{ fontWeight: 700, color: "text.secondary" }}
              >
                Clear
              </Button>
            ) : null}
          </Box>
        </Box>
      </Popover>
    </>
  );
}
