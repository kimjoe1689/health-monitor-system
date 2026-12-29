import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const collector = require("../../server/internal/web/collector.js");

const VECTOR = `{"clock_state":"NTP_SYNCED","device_id":"phone-1","event_id":"evt-0001","measurement_type":"blood_pressure","monotonic_us":1000,"operating_state":"NOMINAL","schema_version":"bylw-measure/1","sensor_address":"AA-BB-CC-DD-EE-01","sensor_kind":"blood_pressure","sensor_model":"Yuwell YE680B","session_id":"sess-1","unit":"mmHg","values":{"diastolic":80,"pulse":72,"systolic":120},"wall_time_utc":"2026-11-27T08:15:09Z"}`;
const VECTOR_HASH = "9b9e90354ba15670c60fdf194a44d52eda406ca85a6c8e9c14c8ea14043777e4";

describe("web bluetooth collector", () => {
  it("matches the Go canonical hash and stays bundled", async () => {
    const event = collector.buildEvent({
      eventId: "evt-0001",
      deviceId: "phone-1",
      sessionId: "sess-1",
      sensorAddress: "AA-BB-CC-DD-EE-01",
      sensorKind: "blood_pressure",
      sensorModel: "Yuwell YE680B",
      measurementType: "blood_pressure",
      unit: "mmHg",
      monotonicUs: 1000,
      wallTime: "2026-11-27T08:15:09Z",
      values: { systolic: 120, diastolic: 80, pulse: 72 },
    });
    const hashed = await collector.payloadHash(event);
    expect(hashed.canonical).toBe(VECTOR);
    expect(hashed.hash).toBe(VECTOR_HASH);
  });

  it("offers the Smart Ring in the browser picker", () => {
    const request = collector.bluetoothRequest();
    const services = request.optionalServices as string[];
    expect(request.acceptAllDevices).toBe(true);
    expect(request.filters).toBeUndefined();
    expect(services).toContain("heart_rate");
    expect(services).toContain("blood_pressure");
    expect(services).toContain("6e40fff0-b5a3-f393-e0a9-e50e24dcca9e");
    expect(services).toContain("de5bf728-d711-4e47-af26-65e3012a5dc7");
    expect(services).toContain("0000180d-0000-1000-8000-00805f9b34fb");
    expect(collector.isHeartRateName("H303")).toBe(true);
    expect(collector.isHeartRateName("h303")).toBe(true);
    expect(collector.isHeartRateName("Magene")).toBe(true);
    expect(collector.isHeartRateName("MAGENE H303")).toBe(true);
    expect(collector.isHeartRateName("MHR123")).toBe(true);
    expect(collector.isHeartRateName("strap H303")).toBe(true);
    expect(collector.isHeartRateName("YE680B")).toBe(false);
    expect(collector.interpretReading({ measurement_type: "blood_pressure", values: { systolic: 120, diastolic: 80 } }, { ageYears: 70 }).level).toBe("normal");
    expect(collector.interpretReading({ measurement_type: "blood_pressure", values: { systolic: 188, diastolic: 70 } }, { ageYears: 70 }).level).toBe("critical");
    expect(collector.interpretReading({ measurement_type: "heart_rate", values: { bpm: 96 } }, { ageYears: 70 }).level).toBe("attention");
    expect(collector.interpretReading({ measurement_type: "heart_rate", values: { bpm: 96 } }, { ageYears: 40 }).level).toBe("normal");
    expect(collector.interpretReading({ measurement_type: "spo2", values: { spo2: 88 } }, {}).level).toBe("critical");
    expect(collector.iso25010().map((item: { id: string }) => item.id)).toEqual([
      "functional", "performance", "compatibility", "usability", "reliability", "security", "maintainability", "portability",
    ]);
    expect(collector.isSmartRingName("Smart Ring")).toBe(true);
    expect(collector.isSmartRingName("R02_AB12")).toBe(true);
    expect(collector.isSmartRingName("YE680B")).toBe(false);
    expect(collector.isSmartRingName("smartphone")).toBe(false);
    expect(collector.matchLocale(["zh-HK", "en"])).toBe("zh-TW");
    expect(collector.matchLocale(["en-US"])).toBe("en");
    expect(collector.matchLocale(["tl-PH"])).toBe("fil");
    expect(collector.matchLocale(["fr-FR"])).toBe("fr");
    expect(collector.matchLocale([])).toBe("");
    expect(collector.autoRefreshMs).toBe(5000);
    expect(collector.shouldAutoRefresh({ loggedIn: true })).toBe(true);
    expect(collector.shouldAutoRefresh({ loggedIn: true, busy: true })).toBe(false);
    expect(collector.shouldAutoRefresh({ loggedIn: true, hidden: true })).toBe(false);
    expect(collector.shouldAutoRefresh({ loggedIn: true, modal: true })).toBe(false);
    expect(collector.shouldAutoRefresh({ loggedIn: true, editing: true })).toBe(false);
    expect(collector.shouldAutoRefresh({ loggedIn: false })).toBe(false);
    const minute = 60_000;
    expect(collector.refreshDue(10 * minute, 9 * minute, 10 * minute - 5000), "in use").toBe(true);
    expect(collector.refreshDue(10 * minute, 5 * minute, 10 * minute - 5000), "left open").toBe(false);
    expect(collector.refreshDue(10 * minute, 5 * minute, 9 * minute), "left open, a minute later").toBe(true);
    expect(collector.autoRefreshView("users")).toBe("users");
    expect(collector.autoRefreshView("settings")).toBe("");
    expect(collector.autoRefreshView("collect")).toBe("");
    expect(collector.autoRefreshView("research")).toBe("");
    expect(collector.autoRefreshView("reconcile")).toBe("");
    const activity = collector.ringCommand([0x43, 0x26, 0x11, 0x27, 36, 0x00, 0x01, 0x64, 0x00, 0xe8, 0x03, 0x2c, 0x01]);
    expect(activity[15]).toBe(0x42);
    const steps = collector.parseRingPacket(activity, new Date(2026, 10, 27, 12));
    expect(steps[0].values.steps).toBe(1000);
    expect(steps[0].values.calories).toBe(100);
    expect(steps[0].measurementType).toBe("steps");
    const live = collector.ringCommand([0x1e, 72]);
    expect(collector.parseRingPacket(live, new Date())[0].values.bpm).toBe(72);
    const history = collector.ringCommand([0x15, 0x01, 0, 0, 0, 0, 70, 0, 71]);
    const morning = new Date(2026, 10, 27, 0, 5);
    expect(collector.parseRingPacket(history, morning).map((item: { values: { bpm: number } }) => item.values.bpm)).toEqual([70]);
    const prepared = collector.prepareSample(steps[0], new Date(2026, 10, 27, 12));
    expect(prepared.sensorKind).toBe("ring");
    expect(prepared.unit).toBe("steps");
  });

  it("parses standard heart-rate and blood-pressure packets", () => {
    expect(collector.parseHeartRate([0x00, 0x48]).bpm).toBe(72);
    expect(collector.parseHeartRate([0x01, 0x2c, 0x01]).bpm).toBe(300);
    const withRr = collector.parseHeartRate([0x10, 0x3c, 0x00, 0x04]);
    expect(withRr.bpm).toBe(60);
    expect(withRr.rrIntervalsMs).toEqual([1000]);
    const bp = collector.parseBloodPressure([0x06, 0x78, 0x00, 0x50, 0x00, 0x5d, 0x00, 0xea, 0x07, 0x0b, 0x1b, 0x08, 0x0f, 0x09, 0x46, 0x00]);
    expect(bp.unit).toBe("mmHg");
    expect(bp.systolic).toBe(120);
    expect(bp.diastolic).toBe(80);
    expect(bp.meanArterial).toBe(93);
    expect(bp.pulse).toBe(70);
    expect(bp.deviceTime).toBe("2026-11-27T08:15:09");
    const prepared = collector.prepareMeasurement("heart_rate", [0x00, 0x48], new Date("2026-12-05T00:00:00Z"));
    expect(prepared.unit).toBe("bpm");
    expect(prepared.values.bpm).toBe(72);
    expect(prepared.wallTime).toBe("2026-12-05T00:00:00Z");
  });

  it("uploads one reading at a time and retries a busy server", async () => {
    let active = 0;
    let max = 0;
    const calls: string[] = [];
    const queue = collector.createSyncQueue({
      maxAttempts: 3,
      delay: () => Promise.resolve(),
      send: async (item: { event_id: string }) => {
        active += 1;
        max = Math.max(max, active);
        calls.push(item.event_id);
        await Promise.resolve();
        active -= 1;
        if (item.event_id === "busy" && calls.filter((id) => id === "busy").length === 1) return { status: 503 };
        if (item.event_id === "down") throw new Error("offline");
        if (item.event_id === "bad") return { status: 400 };
        if (item.event_id === "same") return { status: 200 };
        if (item.event_id === "clash") return { status: 409 };
        return { status: 201 };
      },
    });
    expect(queue.enqueue({ event_id: "a" })).toBe(true);
    expect(queue.enqueue({ event_id: "a" })).toBe(false);
    expect(queue.enqueue({ event_id: "busy" })).toBe(true);
    expect(queue.enqueue({ event_id: "bad" })).toBe(true);
    expect(queue.enqueue({ event_id: "same" })).toBe(true);
    expect(queue.enqueue({ event_id: "clash" })).toBe(true);
    expect(queue.enqueue({ event_id: "down" })).toBe(true);
    const stats = await queue.idle();
    expect(max).toBe(1);
    expect(stats.stored).toBe(2);
    expect(stats.duplicate).toBe(1);
    expect(stats.conflict).toBe(1);
    expect(stats.failed).toBe(2);
    expect(stats.queued).toBe(0);
  });

  it("drops the oldest queued reading when the buffer is full", async () => {
    const sent: string[] = [];
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queue = collector.createSyncQueue({
      maxQueue: 2,
      send: async (item: { event_id: string }) => {
        if (item.event_id === "hold") await gate;
        sent.push(item.event_id);
        return { status: 201 };
      },
    });
    expect(queue.enqueue({ event_id: "hold" })).toBe(true);
    await Promise.resolve();
    expect(queue.enqueue({ event_id: "q1" })).toBe(true);
    expect(queue.enqueue({ event_id: "q2" })).toBe(true);
    expect(queue.enqueue({ event_id: "q3" })).toBe(true);
    expect(queue.snapshot().overflow).toBe(1);
    release!();
    const stats = await queue.idle();
    expect(stats.stored).toBe(3);
    expect(sent).not.toContain("q1");
    expect(sent).toEqual(["hold", "q2", "q3"]);
  });
});

describe("reading interpretation", () => {
  it("does not treat a missing value as zero", () => {
    expect(collector.interpretReading({ measurement_type: "spo2", values: { spo2: null } }, {})).toBeNull();
    expect(collector.interpretReading({ measurement_type: "spo2", values: { spo2: "" } }, {})).toBeNull();
    expect(collector.interpretReading({ measurement_type: "heart_rate", values: {} }, {})).toBeNull();
    expect(collector.interpretReading({ measurement_type: "heart_rate", values: { bpm: "72" } }, {}).level).toBe("normal");
  });

  it("reports the range it used and whether the age was known", () => {
    const older = collector.interpretReading({ measurement_type: "blood_pressure", values: { systolic: 145, diastolic: 80 } }, { ageYears: 70 });
    expect(older.level).toBe("normal");
    expect(older.range).toBe("90–149 / <90 mmHg");
    expect(older.ageKnown).toBe(true);
    const unknown = collector.interpretReading({ measurement_type: "blood_pressure", values: { systolic: 145, diastolic: 80 } }, { ageYears: 0 });
    expect(unknown.level).toBe("attention");
    expect(unknown.range).toBe("90–139 / <90 mmHg");
    expect(unknown.ageKnown).toBe(false);
    expect(collector.interpretReading({ measurement_type: "heart_rate", values: { bpm: 95 } }, { ageYears: 70 }).range).toBe("50–90 bpm");
  });

  it("does not apply adult ranges under 18", () => {
    const child = collector.interpretReading({ measurement_type: "heart_rate", values: { bpm: 120 } }, { ageYears: 9 });
    expect(child.level).toBe("unrated");
    expect(child.recommendation).toBe("unrated");
    expect(child.range).toBe("");
  });
});

describe("bluetooth device order", () => {
  it("puts health devices connected before first, then other health devices, then the rest", () => {
    const ordered = collector.orderBleDevices([
      { id: "phone", name: "Pixel Buds", known: true, lastAt: 900, rssi: -30 },
      { id: "strap-new", name: "H303", known: false, rssi: -70 },
      { id: "cuff-old", name: "YE680B", known: true, lastAt: 100, rssi: -80 },
      { id: "tv", name: "Living room TV", known: false, rssi: -40 },
      { id: "ring-recent", name: "R02_AB12", known: true, lastAt: 500, rssi: -90 },
      { id: "cuff-new", name: "Yuwell BP", known: false, rssi: -50 },
      { id: "mystery", name: "", known: true, lastAt: 700, health: true, rssi: -60 },
    ]);
    expect(ordered.map((item: { id: string }) => item.id)).toEqual([
      "mystery", "ring-recent", "cuff-old", // known health, most recent first
      "cuff-new", "strap-new", // other health, strongest signal first
      "phone", "tv", // everything else, even when connected before
    ]);
  });

  it("recognizes health sensors by name", () => {
    expect(collector.isHealthDeviceName("YE680B")).toBe(true);
    expect(collector.isHealthDeviceName("鱼跃血压计")).toBe(true);
    expect(collector.isHealthDeviceName("Magene H303")).toBe(true);
    expect(collector.isHealthDeviceName("Smart Ring")).toBe(true);
    expect(collector.isHealthDeviceName("JBL Flip 5")).toBe(false);
    expect(collector.isHealthDeviceName("")).toBe(false);
    expect(collector.orderBleDevices([])).toEqual([]);
    expect(collector.orderBleDevices(undefined)).toEqual([]);
  });
});
