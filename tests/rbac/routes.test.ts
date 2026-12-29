import { describe, expect, it } from "vitest";
import { postLoginRedirect, proxyRedirectFor, requiredPermissionFor, ROUTE_PERMISSIONS } from "@/lib/rbac/routes";
import { canonicalIp, clientIp, ipBucket, proxyTrustFromEnv, UNKNOWN_IP } from "@/lib/auth/client-ip";
import { PERMISSIONS } from "@/lib/rbac/permissions";

describe("requiredPermissionFor", () => {
  it("longest prefix wins", () => {
    expect(requiredPermissionFor("/admin/settings/printer")).toBe("settings.manage");
    expect(requiredPermissionFor("/admin/reports/financial/2026")).toBe("reports.financial");
    expect(requiredPermissionFor("/admin/printers")).toBe("printers.manage");
    expect(requiredPermissionFor("/admin/employees/3")).toBe("employees.manage");
    expect(requiredPermissionFor("/admin/roles")).toBe("roles.manage");
    expect(requiredPermissionFor("/admin/roles")).toBe("roles.manage");
  });

  it("falls back to the /admin prefix", () => {
    expect(requiredPermissionFor("/admin/orders")).toBe("dashboard.view");
    expect(requiredPermissionFor("/admin")).toBe("dashboard.view");
    expect(requiredPermissionFor("/admin/reports/sales")).toBe("dashboard.view");
  });

  it("protects /pos", () => {
    expect(requiredPermissionFor("/pos")).toBe("pos.sell");
    expect(requiredPermissionFor("/pos/orders")).toBe("pos.sell");
  });

  it("returns null for public routes", () => {
    expect(requiredPermissionFor("/login")).toBeNull();
    expect(requiredPermissionFor("/forbidden")).toBeNull();
    expect(requiredPermissionFor("/")).toBeNull();
  });

  it("matches on path-segment boundaries only", () => {
    expect(requiredPermissionFor("/administrator")).toBeNull();
    expect(requiredPermissionFor("/posters")).toBeNull();
    expect(requiredPermissionFor("/admin/settingsx")).toBe("dashboard.view");
  });

  it("maps only to catalog permissions", () => {
    for (const r of ROUTE_PERMISSIONS) expect(PERMISSIONS).toContain(r.permission);
  });
});

describe("postLoginRedirect", () => {
  it("sends dashboard viewers to /admin, others to /pos", () => {
    expect(postLoginRedirect({ permissions: ["dashboard.view", "pos.sell"] })).toBe("/admin");
    expect(postLoginRedirect({ permissions: ["pos.sell"] })).toBe("/pos");
  });

  it("sends an account with a temporary password to /change-password (Phase 9)", () => {
    expect(postLoginRedirect({ permissions: ["dashboard.view"], mustChangePassword: true })).toBe("/change-password");
  });
});

describe("proxyRedirectFor (JWT snapshot, cosmetic)", () => {
  const cashier = { permissions: ["pos.sell" as const] };
  it("public paths pass, including /change-password", () => {
    expect(proxyRedirectFor("/login", "", undefined)).toBeNull();
    expect(proxyRedirectFor("/change-password", "", { ...cashier, mustChangePassword: true })).toBeNull();
  });
  it("signed out → /login?next=…", () => {
    expect(proxyRedirectFor("/admin/orders", "?page=2", undefined)).toBe("/login?next=%2Fadmin%2Forders%3Fpage%3D2");
  });
  it("mustChangePassword → /change-password on every guarded path", () => {
    for (const p of ["/pos", "/admin", "/admin/settings", "/admin/roles"]) {
      expect(proxyRedirectFor(p, "", { permissions: ["pos.sell", "dashboard.view"], mustChangePassword: true })).toBe("/change-password");
    }
  });
  it("missing permission → /forbidden, otherwise continue", () => {
    expect(proxyRedirectFor("/admin", "", cashier)).toBe("/forbidden");
    expect(proxyRedirectFor("/pos", "", cashier)).toBeNull();
  });
});

describe("clientIp", () => {
  const h = (xff?: string) => new Headers(xff === undefined ? {} : { "x-forwarded-for": xff });
  const untrusted = { trustProxy: false, hops: 1 };
  const trusted = (hops = 1) => ({ trustProxy: true, hops });
  it("untrusted: last hop (Next's socket address), canonicalised", () => {
    expect(clientIp(h("10.0.0.7"), untrusted)).toBe("10.0.0.7");
    expect(clientIp(h("1.2.3.4, 10.0.0.7"), untrusted)).toBe("10.0.0.7");
    expect(clientIp(h("::ffff:192.168.1.5"), untrusted)).toBe("192.168.1.5");
    expect(clientIp(h("::1"), untrusted)).toBe("0000:0000:0000:0000:0000:0000:0000:0001");
    expect(clientIp(h("2001:DB8::1"), untrusted)).toBe("2001:0db8:0000:0000:0000:0000:0000:0001");
  });
  it("TRUST_PROXY: the TRUST_PROXY_HOPS-th hop from the right (default 1 = appended by the proxy)", () => {
    expect(clientIp(h("6.6.6.6, 203.0.113.9"), trusted())).toBe("203.0.113.9");
    expect(clientIp(h("6.6.6.6, 203.0.113.9, 10.0.0.1"), trusted(2))).toBe("203.0.113.9");
    expect(clientIp(h("203.0.113.9"), trusted(2))).toBe(UNKNOWN_IP);
  });
  it("env parsing", () => {
    expect(proxyTrustFromEnv({})).toEqual({ trustProxy: false, hops: 1 });
    expect(proxyTrustFromEnv({ TRUST_PROXY: "true", TRUST_PROXY_HOPS: "2" })).toEqual({ trustProxy: true, hops: 2 });
    expect(proxyTrustFromEnv({ TRUST_PROXY: "1", TRUST_PROXY_HOPS: "abc" })).toEqual({ trustProxy: false, hops: 1 });
    expect(proxyTrustFromEnv({ TRUST_PROXY: "true", TRUST_PROXY_HOPS: "0" }).hops).toBe(1);
  });
  it("missing, garbage or over-long values map to 'unknown', which has no bucket", () => {
    expect(clientIp(h(), untrusted)).toBe(UNKNOWN_IP);
    expect(clientIp(h("not-an-ip"), untrusted)).toBe(UNKNOWN_IP);
    expect(clientIp(h("1".repeat(60)), trusted())).toBe(UNKNOWN_IP);
    expect(clientIp(h("<script>"), trusted())).toBe(UNKNOWN_IP);
    expect(ipBucket(UNKNOWN_IP)).toBeNull();
  });
  it("buckets: IPv4 exact, IPv6 by /64", () => {
    expect(ipBucket("10.0.0.7")).toEqual({ equals: "10.0.0.7" });
    expect(ipBucket(canonicalIp("2001:db8:1:2:aaaa::1"))).toEqual({ startsWith: "2001:0db8:0001:0002:" });
    expect(ipBucket(canonicalIp("2001:db8:1:2:ffff:1:2:3"))).toEqual(ipBucket(canonicalIp("2001:db8:1:2::9")));
    expect(ipBucket(canonicalIp("2001:db8:1:3::1"))).not.toEqual(ipBucket(canonicalIp("2001:db8:1:2::1")));
  });
});
