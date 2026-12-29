import { describe, expect, it } from "vitest";
import { authConfig } from "@/lib/auth/auth.config";

const cb = (url: string) => authConfig.callbacks.redirect({ url, baseUrl: "http://shop.lan:3000" });

describe("auth redirect callback", () => {
  it("allows safe relative paths", () => expect(cb("/admin/products?x=1")).toBe("http://shop.lan:3000/admin/products?x=1"));
  it("passes exact /login (sign-out)", () => expect(cb("/login")).toBe("http://shop.lan:3000/login"));
  it("allows same-origin absolute", () => expect(cb("http://shop.lan:3000/pos")).toBe("http://shop.lan:3000/pos"));
  it.each(["//evil.com", "/\\evil.com", "https://evil.com/x", "/login?next=/x", "javascript:alert(1)"])("rejects %s", (u) =>
    expect(cb(u)).toBe("http://shop.lan:3000"),
  );
});
