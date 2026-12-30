// Judges one stored reading against the general adult reference ranges. The Go
// server reads the same file and follows the same steps (server/internal/rules);
// testdata/vectors.json there holds both to the same results.
// Sources and limits: docs/health-rules.md.
import file from "../../server/internal/rules/health-rules.json";

type Status = "within_range" | "needs_attention" | "prompt_assessment" | "not_rated" | "invalid_data" | "no_data";
type Reason = "" | "age" | "site" | "unit" | "type" | "impossible" | "incomplete";
type Indicator = {
  unit: string;
  reference_range: string;
  source: string;
  higher_first?: string[];
  /** Sensors that measure at a place the range was not made for, with the advice to show. */
  not_rated_sensors?: Record<string, string>;
  values: Record<string, { possible: number[]; bands: { op: string; limit: number; status: string }[] }>;
};

/** What a client shows next to a reading. It is display information about one reading, not a diagnosis. */
export type Assessment = {
  indicator: string;
  unit: string;
  /** Empty when the adult range was not applied. */
  reference_range: string;
  status: Status;
  reason: Reason;
  severity: number | null;
  label_key: string;
  color: string;
  icon: string;
  recommendation_key: string;
  rule_version: string;
  review_status: string;
  source: string;
};

const indicators = new Map<string, Indicator>(Object.entries(file.indicators));

/** Null for a type without a reference range. `ageYears` is 0 when unknown. */
export function evaluate(kind: string, unit: string, values: Record<string, unknown>, ageYears: number, sensor = ""): Assessment | null {
  const rule = indicators.get(kind);
  if (!rule) return null;
  const [status, reason] = judge(rule, unit, values, ageYears, sensor);
  const look = file.statuses[status];
  return {
    indicator: kind,
    unit: rule.unit,
    reference_range: status === "not_rated" ? "" : rule.reference_range,
    status,
    reason,
    severity: look.severity,
    label_key: look.label_key,
    color: look.color,
    icon: look.icon,
    recommendation_key: (reason === "site" && rule.not_rated_sensors?.[sensor]) || look.recommendation_key,
    rule_version: file.rule_version,
    review_status: file.review_status,
    source: rule.source,
  };
}

function judge(rule: Indicator, unit: string, values: Record<string, unknown>, ageYears: number, sensor: string): [Status, Reason] {
  const keys = Object.keys(rule.values);
  const missing = keys.filter((key) => values[key] === null || values[key] === undefined).length;
  if (missing === keys.length) return ["no_data", ""];
  if (unit !== rule.unit) return ["not_rated", "unit"];
  if (missing > 0) return ["invalid_data", "incomplete"];
  if (keys.some((key) => typeof values[key] !== "number")) return ["invalid_data", "type"];
  const numbers = values as Record<string, number>;
  if (keys.some((key) => numbers[key] < rule.values[key].possible[0] || numbers[key] > rule.values[key].possible[1])) return ["invalid_data", "impossible"];
  if (rule.higher_first && numbers[rule.higher_first[0]] <= numbers[rule.higher_first[1]]) return ["invalid_data", "impossible"];
  if (ageYears > 0 && ageYears < file.adult_min_age) return ["not_rated", "age"];
  if (rule.not_rated_sensors && Object.hasOwn(rule.not_rated_sensors, sensor)) return ["not_rated", "site"];
  const found = keys.flatMap((key) => rule.values[key].bands.filter((band) => holds(band.op, numbers[key], band.limit)).map((band) => band.status));
  if (found.includes("prompt_assessment")) return ["prompt_assessment", ""];
  return [found.includes("needs_attention") ? "needs_attention" : "within_range", ""];
}

function holds(op: string, n: number, limit: number): boolean {
  if (op === "lt") return n < limit;
  if (op === "le") return n <= limit;
  if (op === "ge") return n >= limit;
  return n > limit;
}

/** The older yes/no field, kept for released healthApp versions. */
export function outOfRange(a: Assessment | null): boolean {
  return a !== null && a.severity !== null && a.severity > 0;
}

/** Clocks differ a little and a request takes time. This is a technical tolerance, not a medical limit. */
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

/** The device says it measured after the server already had the reading, so its clock was ahead. */
export function clockAhead(wall: string | null | undefined, received: string): boolean {
  return Boolean(wall) && Date.parse(wall!) - Date.parse(received) > CLOCK_TOLERANCE_MS;
}

/** When the reading was taken, as far as the server can trust it: never later than its receipt. */
export function takenAt(wall: string | null | undefined, received: string): string {
  return wall && Date.parse(wall) < Date.parse(received) ? wall : received;
}

/** Too old to describe the person now. Separate from the status: an old reading keeps its status. */
export function outOfDate(at: string, now = Date.now()): boolean {
  return now - Date.parse(at) > file.stale_after_hours * 60 * 60 * 1000;
}
