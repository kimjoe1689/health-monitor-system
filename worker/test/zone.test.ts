import { describe, expect, it } from "vitest";
import { dayStart, todayAt } from "../h5/src/zone";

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
  it("changes the day at midnight in Manila, not at midnight UTC", () => {
    // 15:59 UTC is 23:59 in Manila; one minute later it is the next day there.
    expect(todayAt("08:00", "Asia/Manila", Date.parse("2026-12-29T15:59:00Z")).toISOString()).toBe("2026-12-29T00:00:00.000Z");
    expect(todayAt("08:00", "Asia/Manila", Date.parse("2026-12-29T16:00:00Z")).toISOString()).toBe("2026-12-30T00:00:00.000Z");
    // A dose at 00:30 belongs to the Manila day, although it is still the day before in UTC.
    expect(todayAt("00:30", "Asia/Manila", Date.parse("2026-12-29T17:00:00Z")).toISOString()).toBe("2026-12-29T16:30:00.000Z");
  });
  it("starts a chosen day at midnight in Manila, also over a year's end", () => {
    expect(dayStart("2027-01-01", "Asia/Manila").toISOString()).toBe("2026-12-31T16:00:00.000Z");
    expect(dayStart("2026-12-31", "Asia/Manila", 1).toISOString()).toBe("2026-12-31T16:00:00.000Z");
    expect(dayStart("2028-02-28", "Asia/Manila", 1).toISOString()).toBe("2028-02-28T16:00:00.000Z");
  });
  it("follows clock changes", () => {
    expect(todayAt("08:00", "America/New_York", Date.parse("2026-03-08T12:00:00Z")).toISOString()).toBe("2026-03-08T12:00:00.000Z");
    expect(todayAt("01:00", "America/New_York", Date.parse("2026-03-08T12:00:00Z")).toISOString()).toBe("2026-03-08T06:00:00.000Z");
  });
});
