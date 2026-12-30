export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfter = 0,
  ) {
    super(code);
  }
}

export type Reading = {
  id: string;
  type: string;
  unit: string;
  values: Record<string, unknown>;
  model: string;
  device_id: string;
  measured_at: string | null;
  received_at: string;
  /** The time to sort and draw by: never later than the receipt. */
  at: string;
  /** The device clock was ahead of the server. */
  clock_ahead: boolean;
  uploaded_late: boolean;
  out_of_range: boolean | null;
  out_of_date: boolean;
  /** Judged by the server. null for a type without a reference range, such as steps. Not sent with trends. */
  assessment?: Assessment | null;
};
export type Assessment = {
  status: string;
  severity: number | null;
  label_key: string;
  color: string;
  icon: string;
  recommendation_key: string;
  reference_range: string;
  rule_version: string;
};
export type Person = { id: number; display_name: string; relation: "self" | "caregiver" };
export type Account = { id: number; display_name: string; email: string; username: string };
export type Me = {
  user: Account;
  roles: string[];
  people: Person[];
  profile: { age_years: number | null; sex: string | null };
  doctor: { display_name: string; specialty: string; hospital: string } | null;
};
export type Medication = {
  id: number;
  name: string;
  dosage: string;
  frequency: string;
  duration_days: number;
  instructions: string;
  status: string;
  doctor_name: string;
  created_at: string;
  ends_at: string;
  reminders: { id: number; time: string; zone: string }[];
};
export type Intake = { id: number; prescription_id: number; scheduled_time: string; status: string; confirmed_by_role: string };
export type Collector = {
  id: string;
  name: string;
  added_at: string;
  authorised: boolean;
  last_received_at: string | null;
  sensors: { model: string; kind: string; last_received_at: string }[];
};

export const BASE = "/api/v1/h5";

// Requests still open when the page goes away would hold a connection.
let page = new AbortController();
addEventListener("pagehide", () => page.abort());
addEventListener("pageshow", () => {
  if (page.signal.aborted) page = new AbortController();
});

/** status 0 means the server could not be reached. */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const stop = new AbortController();
  const cancel = () => stop.abort();
  const timer = setTimeout(cancel, 15_000);
  page.signal.addEventListener("abort", cancel, { once: true });
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(BASE + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { "X-H5-Client": "1", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: stop.signal,
    });
    // A body that is not JSON is a server fault. A body that stops coming is a network fault.
    const text = await response.text();
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  } catch {
    throw new ApiError(0, "network");
  } finally {
    clearTimeout(timer);
    page.signal.removeEventListener("abort", cancel);
  }
  if (!response.ok) {
    const code = data && typeof data === "object" && "error" in data ? String(data.error) : "";
    throw new ApiError(response.status, code, Number(response.headers.get("retry-after") ?? 0));
  }
  if (data === null) throw new ApiError(502, "empty");
  return data as T;
}

export function query(params: Record<string, string | number | null | undefined>): string {
  const out = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value !== null && value !== undefined && value !== "") out.set(name, String(value));
  const text = out.toString();
  return text ? `?${text}` : "";
}
