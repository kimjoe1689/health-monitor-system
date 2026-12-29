import { describe, expect, it } from "vitest";
import { todayAt } from "../h5/src/zone";

describe("dose times", () => {
  const now = Date.parse("2026-12-29T01:00:00Z");
  it("is the same moment for every viewer", () => {
    expect(todayAt("08:00", "Asia/Manila", now).toISOString()).toBe("2026-12-29T00:00:00.000Z");
    expect(todayAt("08:00", "UTC", now).toISOString()).toBe("2026-12-29T08:00:00.000Z");
  });
  it("uses the patient's date, not the viewer's", () => {
    // 01:00 UTC is still the 28th in New York.
    expect(todayAt("20:00", "America/New_York", now).toISOString()).toBe("2026-12-29T01:00:00.000Z");
  });
  it("follows clock changes", () => {
    expect(todayAt("08:00", "America/New_York", Date.parse("2026-03-08T12:00:00Z")).toISOString()).toBe("2026-03-08T12:00:00.000Z");
    expect(todayAt("01:00", "America/New_York", Date.parse("2026-03-08T12:00:00Z")).toISOString()).toBe("2026-03-08T06:00:00.000Z");
  });
});
