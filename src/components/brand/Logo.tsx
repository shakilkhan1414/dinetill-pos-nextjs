/** Fixed brand colours: the mark looks the same in light and dark mode. Same drawing as public/brand/dinetill-mark.svg. */
const TILE = "#0B7C70";
const ACCENT = "#F58A3C";
const WHITE = "#FFFFFF";

/** DineTill mark: a serving cloche on a till slot with the receipt coming out. */
export function AppMark({ size = 40, title }: { size?: number; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      style={{ flexShrink: 0, display: "block" }}
    >
      <rect width="48" height="48" rx="13" fill={TILE} />
      {/* cloche */}
      <circle cx="24" cy="9.6" r="2.6" fill={WHITE} />
      <path d="M10.5 24.5a13.5 13.5 0 0 1 27 0Z" fill={WHITE} />
      <path d="M15.6 21.6a8.8 8.8 0 0 1 5.2-5.7" fill="none" stroke={TILE} strokeWidth="1.9" strokeLinecap="round" />
      {/* till slot */}
      <rect x="7" y="26.3" width="34" height="4.4" rx="2.2" fill={ACCENT} />
      {/* receipt */}
      <path d="M15.5 32.5h17v9.2l-2.83-2-2.84 2-2.83-2-2.83 2-2.84-2-2.83 2Z" fill={WHITE} />
      <path d="M19.5 35.8h9" fill="none" stroke={TILE} strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

/** Mark and wordmark. The lettering takes the surrounding text colour, so it works on any background. */
export default function Logo({ size = 36, caption }: { size?: number; caption?: string }) {
  return (
    <span role="img" aria-label={caption ? `DineTill ${caption}` : "DineTill"} style={{ display: "inline-flex", alignItems: "center", gap: size * 0.3 }}>
      <AppMark size={size} />
      <span aria-hidden style={{ display: "grid", lineHeight: 1.1 }}>
        <span style={{ fontSize: size * 0.58, fontWeight: 750, letterSpacing: "-0.035em" }}>
          Dine<span style={{ color: "var(--ui-accent)" }}>Till</span>
        </span>
        {caption ? <span style={{ fontSize: Math.max(11, size * 0.32), fontWeight: 500, opacity: 0.7 }}>{caption}</span> : null}
      </span>
    </span>
  );
}
