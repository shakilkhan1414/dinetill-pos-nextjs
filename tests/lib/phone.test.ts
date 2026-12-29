import { describe, expect, it } from "vitest";
import { isPhone, normalisePhone } from "@/lib/phone";

describe("phone numbers", () => {
  it.each(["+880 1711-000000", "8801711000000", "00880 1711 000000", "01711-000000", " (01711) 000000 "])("stores %s as the local number", (raw) => {
    expect(normalisePhone(raw)).toBe("01711000000");
  });
  it("leaves foreign and landline numbers alone", () => {
    expect(normalisePhone("+44 20 7946 0000")).toBe("+442079460000");
    expect(normalisePhone("02-9876543")).toBe("029876543");
  });
  it("tells a phone number from other text", () => {
    expect(isPhone("01711000000")).toBe(true);
    expect(["", "12345", "call me", "0171x000000"].some(isPhone)).toBe(false);
  });
});
