import type { Line, LaidOutLine, Size, TextOut } from "./types";
import { width } from "./text";

const chars = (s: string) => [...s];

/** Tabs, NBSP and other whitespace → plain spaces (newlines handled by the caller). */
const spaces = (s: string) => s.replace(/[^\S\r\n]/g, " ");
/** A row is a single logical line: every whitespace character, newlines included, becomes a space. */
const oneLine = (s: string) => s.replace(/\s/g, " ");

const startsWithDigit = (w: string) => /^[-+]?\d/.test(w);
/** Short unit words that belong to the number before them ("5 pcs", "3 x", "250 ml"). */
const isUnit = (w: string) => /^[A-Za-z]{1,4}$/.test(w);

/**
 * Words grouped into units that should not be broken: a word followed by a
 * number ("Tk 4,115.00", "Qty: 3", "Wings 5") and a number followed by a short
 * unit ("5 pcs", "3 x"). Groups wider than `w` fall back to single words.
 */
function groups(text: string, w: number): string[] {
  const words = text.split(/ +/).filter(Boolean);
  const out: string[][] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const prev = words[i - 1];
    const glue = i > 0 && (startsWithDigit(word) || (startsWithDigit(prev) && isUnit(word)));
    if (glue) out[out.length - 1].push(word);
    else out.push([word]);
  }
  return out.flatMap((g) => (width(g.join(" ")) <= w ? [g.join(" ")] : g));
}

/** Greedy wrap of groups to `w` columns; single words longer than `w` are hard-broken. */
function wrapPlain(text: string, w: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const unit of groups(text, w)) {
    if (cur && width(cur) + 1 + width(unit) <= w) {
      cur += ` ${unit}`;
      continue;
    }
    if (cur) out.push(cur);
    let rest = chars(unit);
    while (rest.length > w) {
      out.push(rest.slice(0, w).join(""));
      rest = rest.slice(w);
    }
    cur = rest.join("");
  }
  if (cur || out.length === 0) out.push(cur);
  return out;
}

/** Wrap one paragraph, keeping a short leading indent (e.g. "  Cash") on every line. */
export function wrap(text: string, w: number): string[] {
  const t = oneLine(text).replace(/ +$/, "");
  if (width(t) <= w) return [t];
  const indent = /^ */.exec(t)![0];
  const pad = indent.length <= w / 4 ? indent : "";
  return wrapPlain(t.trimStart(), w - pad.length).map((l) => pad + l);
}

const columns = (cpl: number, size: Size | undefined) => (size === "double" ? Math.max(1, Math.floor(cpl / 2)) : cpl);
const alignRight = (s: string, w: number) => " ".repeat(Math.max(0, w - width(s))) + s;

/**
 * Label on the left, amount right-aligned on the label's last line.
 * - A one-line label that does not fit beside the amount stays whole; the
 *   amount goes right-aligned on the next line.
 * - A wrapped label keeps its leading words at full width; only the last
 *   unbreakable group of its last line moves down beside the amount, if it fits.
 * - An amount wider than the row breaks at its spaces ("Tk" / "12,345.00"),
 *   each piece right-aligned.
 */
function layoutRow(leftRaw: string, rightRaw: string, w: number): string[] {
  const left = oneLine(leftRaw).replace(/ +$/, "");
  const right = oneLine(rightRaw).trim();
  const rw = width(right);
  const label = left.trim() ? wrap(left, w) : [];
  if (rw > w) return [...label, ...wrapPlain(right, w).map((p) => alignRight(p, w))];
  if (label.length === 0) return [alignRight(right, w)];

  const room = w - rw - 1;
  const last = label.pop()!;
  if (width(last) <= room) return [...label, last + " ".repeat(w - width(last) - rw) + right];

  if (label.length > 0) {
    const indent = /^ */.exec(last)![0];
    const parts = groups(last.trim(), w);
    const tail = parts[parts.length - 1];
    if (parts.length > 1) {
      for (const moved of [indent + tail, tail]) {
        if (width(moved) <= room) {
          return [...label, indent + parts.slice(0, -1).join(" "), moved + " ".repeat(w - width(moved) - rw) + right];
        }
      }
    }
  }
  return [...label, last, alignRight(right, w)];
}

/** Fit `lines` to `charsPerLine` columns (double-size text gets half as many). */
export function layout(lines: Line[], charsPerLine: number): LaidOutLine[] {
  const cpl = Math.max(1, Math.floor(charsPerLine));
  const out: LaidOutLine[] = [];
  for (const l of lines) {
    switch (l.kind) {
      case "text": {
        const size = l.size ?? "normal";
        const base = { align: l.align ?? "left", bold: !!l.bold, size } satisfies Omit<TextOut, "text">;
        // Each newline starts a new printed line; other whitespace is a space.
        const paragraphs = spaces(l.text).split(/\r?\n|\r/);
        for (const text of paragraphs.flatMap((p) => wrap(p, columns(cpl, size)))) out.push({ text, ...base });
        break;
      }
      case "row": {
        const size = l.size ?? "normal";
        for (const text of layoutRow(l.left, l.right, columns(cpl, size))) out.push({ text, align: "left", bold: !!l.bold, size });
        break;
      }
      case "separator":
        out.push({ text: (l.char ?? "-").repeat(cpl), align: "left", bold: false, size: "normal" });
        break;
      case "feed":
        out.push({ kind: "feed", lines: Math.max(1, l.lines ?? 1) });
        break;
      case "logo":
      case "cut":
        out.push({ kind: l.kind });
        break;
    }
  }
  return out;
}
