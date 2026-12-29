/**
 * Design tokens. Every colour in the app goes through these CSS variables, so a
 * component never has to know whether the page is light or dark. The values live
 * in src/app/globals.css (`:root` and `[data-theme="dark"]`).
 */
const v = (name: string) => `var(--ui-${name})`;

export const ui = {
  /** Page background, cards, and quiet fills inside cards. */
  bg: v("bg"),
  surface: v("surface"),
  sunken: v("sunken"),
  hover: v("hover"),
  line: v("line"),
  lineStrong: v("line-strong"),

  text: v("text"),
  muted: v("muted"),

  primary: v("primary"),
  primaryStrong: v("primary-strong"),
  primarySoft: v("primary-soft"),
  onPrimary: v("on-primary"),

  accent: v("accent"),
  accentSoft: v("accent-soft"),
  accentInk: v("accent-ink"),
  onAccent: v("on-accent"),

  /** Dark chrome (sidebar, till header): dark in both modes. */
  ink: v("ink"),
  inkRaised: v("ink-raised"),
  inkLine: v("ink-line"),
  onInk: v("on-ink"),
  onInkMuted: v("on-ink-muted"),

  /** Status pairs: text/icon colour on its soft fill. Always shown with a label. */
  good: v("good"),
  goodSoft: v("good-soft"),
  warn: v("warn"),
  warnSoft: v("warn-soft"),
  bad: v("bad"),
  badSoft: v("bad-soft"),
  info: v("info"),
  infoSoft: v("info-soft"),

  shadowSm: v("shadow-sm"),
  shadowMd: v("shadow-md"),
  shadowLg: v("shadow-lg"),
} as const;

/** Chart series in fixed order (validated for colour-blind separation in both modes). Never cycled. */
export const series = [v("series-1"), v("series-2"), v("series-3"), v("series-4"), v("series-5")] as const;

export type Tone = "neutral" | "primary" | "accent" | "good" | "warn" | "bad" | "info";

/** Text and fill of a tinted badge, tile or banner. */
export const TONES: Record<Tone, { fg: string; bg: string }> = {
  neutral: { fg: ui.muted, bg: ui.sunken },
  primary: { fg: ui.primaryStrong, bg: ui.primarySoft },
  accent: { fg: ui.accentInk, bg: ui.accentSoft },
  good: { fg: ui.good, bg: ui.goodSoft },
  warn: { fg: ui.warn, bg: ui.warnSoft },
  bad: { fg: ui.bad, bg: ui.badSoft },
  info: { fg: ui.info, bg: ui.infoSoft },
};

/** Hidden visually, still read by screen readers. Explicit px: in `sx` a bare 1 means 100%. */
export const srOnly = {
  position: "absolute",
  width: "1px",
  height: "1px",
  p: 0,
  m: "-1px",
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
  border: 0,
} as const;

/** Figures that line up in columns and don't jump when they change. */
export const tabular = { fontVariantNumeric: "tabular-nums" } as const;
