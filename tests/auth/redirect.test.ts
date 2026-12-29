import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/auth/redirect";

describe("safeNextPath", () => {
  it("honours relative same-site paths, keeping query and hash", () => {
    expect(safeNextPath("/pos", "/admin")).toBe("/pos");
    expect(safeNextPath("/admin/orders?page=2#top", "/pos")).toBe("/admin/orders?page=2#top");
    expect(safeNextPath("/", "/pos")).toBe("/");
  });

  it("falls back when next is missing or empty", () => {
    expect(safeNextPath(null, "/pos")).toBe("/pos");
    expect(safeNextPath(undefined, "/admin")).toBe("/admin");
    expect(safeNextPath("", "/pos")).toBe("/pos");
  });

  it("rejects protocol-relative and backslash tricks", () => {
    expect(safeNextPath("//evil.example", "/pos")).toBe("/pos");
    expect(safeNextPath("/\\evil.example", "/pos")).toBe("/pos");
    expect(safeNextPath("\\\\evil.example", "/pos")).toBe("/pos");
  });

  it("rejects absolute URLs and non-path values", () => {
    expect(safeNextPath("https://evil.example/pos", "/pos")).toBe("/pos");
    expect(safeNextPath("javascript:alert(1)", "/pos")).toBe("/pos");
    expect(safeNextPath("pos", "/admin")).toBe("/admin");
  });

  it("rejects control characters that browsers strip (e.g. tab/newline before a second slash)", () => {
    expect(safeNextPath("/\t/evil.example", "/pos")).toBe("/pos");
    expect(safeNextPath("/\n/evil.example", "/pos")).toBe("/pos");
    expect(safeNextPath("/pos\r\n", "/admin")).toBe("/admin");
  });

  it("never loops back to the login page", () => {
    expect(safeNextPath("/login", "/pos")).toBe("/pos");
    expect(safeNextPath("/login?next=%2Fpos", "/admin")).toBe("/admin");
  });
});
