import { layout } from "./layout";
import type { LaidOutLine, Line } from "./types";

export type HtmlOptions = { paperWidthMm: number; charsPerLine: number; logoUrl?: string };

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Monospace font size (mm) so `charsPerLine` columns fill the printable width (≈0.6em per character). */
export function htmlFontSizeMm(paperWidthMm: number, charsPerLine: number): number {
  const printable = Math.max(10, paperWidthMm - 4);
  return Math.round((printable / (Math.max(1, charsPerLine) * 0.6)) * 100) / 100;
}

function lineHtml(l: LaidOutLine, logoUrl: string | undefined): string {
  if ("text" in l) {
    const style = [
      l.align !== "left" ? `text-align:${l.align}` : "",
      l.bold ? "font-weight:700" : "",
      l.size === "double" ? "font-size:2em;line-height:1.15" : "",
    ]
      .filter(Boolean)
      .join(";");
    return `<div class="l"${style ? ` style="${style}"` : ""}>${esc(l.text) || "&nbsp;"}</div>`;
  }
  if (l.kind === "feed") return `<div class="l">${"&nbsp;<br>".repeat(l.lines - 1)}&nbsp;</div>`;
  if (l.kind === "logo") return logoUrl ? `<div class="logo"><img src="${esc(logoUrl)}" alt=""></div>` : "";
  return `<div class="cut"></div>`;
}

/** Self-contained HTML page for browser printing (keeps `৳`). */
export function toHtml(lines: Line[], opts: HtmlOptions): string {
  const w = opts.paperWidthMm;
  const font = htmlFontSizeMm(w, opts.charsPerLine);
  const body = layout(lines, opts.charsPerLine)
    .map((l) => lineHtml(l, opts.logoUrl))
    .join("\n");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Receipt</title>
<style>
@page { size: ${w}mm auto; margin: 0 }
* { box-sizing: border-box }
html, body { margin: 0; padding: 0; background: #fff; color: #000 }
.receipt { width:${w}mm; padding: 2mm; font-family: ui-monospace, "Cascadia Mono", Consolas, "Courier New", monospace; font-size: ${font}mm; line-height: 1.3; font-variant-numeric: tabular-nums }
.l { white-space: pre; overflow: hidden }
.logo { text-align: center; margin-bottom: 1mm }
.logo img { max-width: 100%; max-height: 17mm }
.cut { border-top: 1px dashed #999; margin: 3mm 0; break-after: page }
.cut:last-child { border: 0; margin: 0; break-after: auto }
</style>
</head>
<body>
<div class="receipt">
${body}
</div>
</body>
</html>
`;
}
