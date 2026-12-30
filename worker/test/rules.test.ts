import { env } from "cloudflare:test";
import { clockAhead, takenAt } from "../src/rules";
import { describe, expect, it } from "vitest";
import { evaluate, outOfDate, outOfRange, type Assessment } from "../src/rules";
import { listEvents, ownerAges } from "../src/store";
import rules from "../../server/internal/rules/health-rules.json";
import vectors from "../../server/internal/rules/testdata/vectors.json";
import { admin as signInAdmin, call, collector, person, upload } from "./helpers";

type Vector = { name: string; type: string; unit: string; sensor?: string; values: Record<string, unknown>; age: number; status: string | null; reason: string };

describe("the shared rule set", () => {
  it("gives the result of every shared vector", () => {
    expect(vectors.length).toBeGreaterThan(80);
    for (const v of vectors as unknown as Vector[]) {
      const got = evaluate(v.type, v.unit, v.values, v.age, v.sensor);
      if (v.status === null) {
        expect(got, v.name).toBeNull();
        expect(outOfRange(got)).toBe(false);
        continue;
      }
      expect({ status: got?.status, reason: got?.reason }, v.name).toEqual({ status: v.status, reason: v.reason });
      expect(outOfRange(got), v.name).toBe(v.status === "needs_attention" || v.status === "prompt_assessment");
      expect(got?.reference_range === "", v.name).toBe(v.status === "not_rated");
      expect(got).toMatchObject({ rule_version: rules.rule_version, review_status: "pending_medical_validation" });
    }
  });

  it("keeps the age of a reading apart from its status", () => {
    const now = Date.parse("2026-01-02T12:00:00Z");
    expect(outOfDate("2026-01-01T12:00:00Z", now)).toBe(false);
    expect(outOfDate("2026-01-01T11:59:59Z", now)).toBe(true);
  });
});

describe("where clients read the assessment", () => {
  it("adds it to the console list and leaves the exports alone", async () => {
    const owner = await person("rules.owner", "patient");
    const device = "rules-phone";
    const sent = await upload(device, await collector(device, owner.token), "rules-1", { measurement_type: "heart_rate", sensor_kind: "heart_rate", unit: "bpm", values: { bpm: 135 } });
    expect(sent.status, sent.text).toBe(201);
    const admin = await signInAdmin();
    const mine = async () => (await call("GET", "/api/v1/dashboard/events", undefined, admin)).json.events.find((e: { event: { event_id: string } }) => e.event.event_id === "rules-1");
    const adult = await mine();
    expect(adult.out_of_date).toBe(true);
    expect((adult.assessment as Assessment).status).toBe("prompt_assessment");
    await env.DB.prepare("INSERT INTO patient_profiles(app_user_id, age_years, sex) VALUES (?, 9, 'female') ON CONFLICT(app_user_id) DO UPDATE SET age_years = 9").bind(owner.id).run();
    expect((await mine()).assessment).toMatchObject({ status: "not_rated", reason: "age", reference_range: "" });

    const rows = await listEvents(env.DB, 100);
    expect([...(await ownerAges(env.DB, rows)).values()]).toContain(9);
    for (const path of ["events.json", "events.csv", "rq1.json", "rq2.json", "rq3.json", "rq4.json", "reconciliation.json"]) {
      const file = await call("GET", `/api/v1/exports/${path}`, undefined, admin);
      expect(file.status, path).toBe(200);
      expect(file.text, path).not.toMatch(/assessment|out_of_|rule_version/);
    }
  });
});

describe("the time of a reading", () => {
  const received = "2026-12-29T16:00:30.5Z";
  it("is never later than its receipt", () => {
    expect(takenAt("2026-12-29T15:59:59Z", received)).toBe("2026-12-29T15:59:59Z");
    expect(takenAt("2026-12-29T16:00:31Z", received)).toBe(received);
    expect(takenAt("2036-01-01T00:00:00Z", received)).toBe(received);
    expect(takenAt(null, received)).toBe(received);
  });
  it("is marked only when the device clock is more than five minutes ahead", () => {
    expect(clockAhead("2026-12-29T16:05:30Z", received)).toBe(false);
    expect(clockAhead("2026-12-29T16:05:31Z", received)).toBe(true);
    expect(clockAhead("2020-01-01T00:00:00Z", received)).toBe(false);
    expect(clockAhead(null, received)).toBe(false);
  });
});
