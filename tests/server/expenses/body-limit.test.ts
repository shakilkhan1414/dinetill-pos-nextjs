import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";
import { RECEIPT_MAX_BYTES } from "@/server/uploads";

/** Next's size strings ("6mb", "500kb", or a number of bytes) → bytes. */
function toBytes(v: string | number | undefined): number {
  if (typeof v === "number") return v;
  const m = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i.exec(String(v ?? "").trim());
  if (!m) throw new Error(`Unparseable bodySizeLimit: ${v}`);
  const mult = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[(m[2] ?? "b").toLowerCase() as "b"];
  return Number(m[1]) * mult;
}

describe("server action body size limit", () => {
  it("fits a max-size receipt plus multipart/form overhead", () => {
    const limit = toBytes(nextConfig.experimental?.serverActions?.bodySizeLimit as string | number | undefined);
    expect(limit).toBeGreaterThanOrEqual(RECEIPT_MAX_BYTES + 512 * 1024);
  });
});
