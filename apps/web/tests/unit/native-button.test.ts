import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Regression (E2E bug 1): a MUI ButtonBase rendered as `motion.button` must say
 * `nativeButton`, or MUI 9 treats the <button> as a non-native one (role,
 * aria-disabled, no native `type`) and logs a console error on every render.
 */
function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "generated" ? [] : sources(p);
    return /\.tsx$/.test(e.name) ? [p] : [];
  });
}

describe("ButtonBase as motion.button", () => {
  it("always passes nativeButton", () => {
    const missing: string[] = [];
    for (const file of sources(path.resolve(import.meta.dirname, "../../src"))) {
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, i) => {
        if (!line.includes("component={motion.button}")) return;
        // The props of the same JSX element: up to its closing `>` line.
        const tag = lines.slice(Math.max(0, i - 3), i + 12).join("\n");
        if (!/\bnativeButton\b/.test(tag)) missing.push(`${path.relative(process.cwd(), file)}:${i + 1}`);
      });
    }
    expect(missing).toEqual([]);
  });
});
