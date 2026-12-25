import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

export const DHAKA_TZ = "Asia/Dhaka";

export type DateRange = { start: Date; end: Date };
export type RangePreset = "today" | "yesterday" | "this_week" | "this_month" | "last_month";

const inDhaka = (d: Date) => dayjs(d).tz(DHAKA_TZ);

export function dhakaDayRange(d: Date): DateRange {
  const s = inDhaka(d).startOf("day");
  return { start: s.toDate(), end: s.add(1, "day").toDate() };
}

export function dhakaYmd(d: Date): string {
  return inDhaka(d).format("YYYYMMDD");
}

/** Dhaka calendar day of `d` as YYYY-MM-DD (dhakaYmd above is the compact YYYYMMDD form). */
export function dhakaIsoDay(d: Date): string {
  return inDhaka(d).format("YYYY-MM-DD");
}

export function presetRange(p: RangePreset, now: Date, weekStartDay = 6): DateRange {
  const n = inDhaka(now);
  switch (p) {
    case "today":
      return dhakaDayRange(now);
    case "yesterday": {
      const s = n.startOf("day").subtract(1, "day");
      return { start: s.toDate(), end: n.startOf("day").toDate() };
    }
    case "this_week": {
      const back = (n.day() - weekStartDay + 7) % 7;
      const s = n.startOf("day").subtract(back, "day");
      return { start: s.toDate(), end: s.add(7, "day").toDate() };
    }
    case "this_month": {
      const s = n.startOf("month");
      return { start: s.toDate(), end: s.add(1, "month").toDate() };
    }
    case "last_month": {
      const s = n.startOf("month");
      return { start: s.subtract(1, "month").toDate(), end: s.toDate() };
    }
  }
}

/** Inclusive of toYmd (end is exclusive instant at start of the following Dhaka day). */
export function customRange(fromYmd: string, toYmd: string): DateRange {
  const start = dayjs.tz(fromYmd, DHAKA_TZ).startOf("day");
  const end = dayjs.tz(toYmd, DHAKA_TZ).startOf("day").add(1, "day");
  return { start: start.toDate(), end: end.toDate() };
}
