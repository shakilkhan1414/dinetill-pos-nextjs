import { describe, expect, it } from "vitest";
import { displayName } from "@/lib/display";

describe("displayName", () => {
  it("strips --deleted-<id> and #deleted-<id>", () => {
    expect(displayName("Flour--deleted-12")).toBe("Flour");
    expect(displayName("ali#deleted-3")).toBe("ali");
  });
  it("leaves normal names and inner text alone", () => {
    expect(displayName("Chicken Momo")).toBe("Chicken Momo");
    expect(displayName("a--deleted-1 b")).toBe("a--deleted-1 b");
    expect(displayName("x--deleted-")).toBe("x--deleted-");
  });
  it("passes through null/undefined", () => {
    expect(displayName(null)).toBeNull();
    expect(displayName(undefined)).toBeNull();
  });
});
