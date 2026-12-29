import { describe, expect, it, vi } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config } from "@/proxy";

// next-auth can't load under Vitest (bare `next/server` import from node_modules).
// Only the exported `config` matters here, so stub NextAuth.
vi.mock("next-auth", () => ({ default: () => ({ auth: (fn: unknown) => fn }) }));

// Compiles config.matcher with Next's own matcher logic (path-to-regexp, as at build time).
const runs = (url: string) => unstable_doesMiddlewareMatch({ config, url });

describe("proxy matcher", () => {
  it.each(["/pos", "/pos/new", "/admin", "/admin/overview", "/admin/reports.csv", "/apiary", "/mediafoo", "/login", "/"])(
    "runs on %s",
    (url) => expect(runs(url)).toBe(true),
  );

  it.each([
    "/api/auth/session",
    "/api",
    "/_next/static/x.js",
    "/_next/image",
    "/favicon.ico",
    "/logo.png",
    "/fonts/a.woff2",
    "/media/products/a.bin",
    "/media",
  ])("skips %s", (url) => expect(runs(url)).toBe(false));
});
