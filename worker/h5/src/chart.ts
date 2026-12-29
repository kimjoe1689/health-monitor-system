import type { Reading } from "./api";
import { h, s } from "./dom";
import { dateOnly, dateTime, shortDate, t, word } from "./i18n";

export type Series = { key: string; label: string; tone: 1 | 2 };
type Point = { at: number; values: Record<string, number> };

const W = 340;
const H = 200;
const PAD = { left: 38, right: 12, top: 14, bottom: 26 };
/** Readings further apart than this are not joined, so a gap never looks measured. */
const GAP_MS = 3 * 24 * 60 * 60 * 1000;

function ticks(low: number, high: number): number[] {
  const step = [5, 10, 20, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000].find((n) => (high - low) / n <= 4) ?? 25000;
  const out: number[] = [];
  for (let v = Math.floor(low / step) * step; v < high + step; v += step) out.push(v);
  return out;
}

export function trend(type: string, readings: Reading[], series: Series[]): HTMLElement {
  const points: Point[] = [];
  for (const reading of readings) {
    const values: Record<string, number> = {};
    for (const item of series) {
      const value = reading.values[item.key];
      if (typeof value === "number") values[item.key] = value;
    }
    if (Object.keys(values).length === series.length) points.push({ at: Date.parse(reading.measured_at ?? reading.received_at), values });
  }
  if (points.length === 0) return h("p", { class: "empty" }, t("empty"));
  const all = points.flatMap((p) => Object.values(p.values));
  const marks = ticks(Math.min(...all), Math.max(...all));
  const [low, high] = [marks[0], marks[marks.length - 1]];
  const first = points[0].at;
  const last = points[points.length - 1].at;
  const x = (at: number) => (last === first ? (PAD.left + W - PAD.right) / 2 : PAD.left + ((at - first) / (last - first)) * (W - PAD.left - PAD.right));
  const y = (v: number) => H - PAD.bottom - ((v - low) / (high - low || 1)) * (H - PAD.top - PAD.bottom);

  const svg = s("svg", {
    viewBox: `0 0 ${W} ${H}`,
    class: "chart",
    role: "img",
    "aria-label": t("chart.summary", { type: word("type", type), n: points.length, from: dateOnly(first), to: dateOnly(last) }),
  });
  for (const v of marks) {
    svg.append(
      s("line", { x1: PAD.left, x2: W - PAD.right, y1: y(v), y2: y(v), class: "grid" }),
      s("text", { x: PAD.left - 6, y: y(v) + 4, "text-anchor": "end" }, String(v)),
    );
  }
  svg.append(s("text", { x: last === first ? x(first) : PAD.left, y: H - 6, "text-anchor": last === first ? "middle" : "start" }, shortDate(first)));
  if (shortDate(first) !== shortDate(last)) svg.append(s("text", { x: W - PAD.right, y: H - 6, "text-anchor": "end" }, shortDate(last)));
  for (const item of series) {
    let path = "";
    points.forEach((p, i) => {
      const joined = i > 0 && p.at - points[i - 1].at <= GAP_MS;
      path += `${joined ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p.values[item.key]).toFixed(1)}`;
    });
    svg.append(s("path", { d: path, class: `line tone${item.tone}` }));
    if (points.length <= 60) for (const p of points) svg.append(s("circle", { cx: x(p.at), cy: y(p.values[item.key]), r: 4, class: `dot tone${item.tone}` }));
  }
  const cursor = s("line", { y1: PAD.top, y2: H - PAD.bottom, class: "cursor", visibility: "hidden" });
  svg.append(cursor);

  const describe = (p: Point) => `${dateTime(p.at)}: ${series.map((i) => `${i.label} ${p.values[i.key]}`).join(", ")}`;
  const readout = h("p", { class: "readout" }, describe(points[points.length - 1]));
  const pick = (event: PointerEvent) => {
    const box = svg.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * W;
    const near = points.reduce((best, p) => (Math.abs(x(p.at) - at) < Math.abs(x(best.at) - at) ? p : best));
    cursor.setAttribute("x1", String(x(near.at)));
    cursor.setAttribute("x2", String(x(near.at)));
    cursor.setAttribute("visibility", "visible");
    readout.textContent = describe(near);
  };
  svg.addEventListener("pointermove", pick as EventListener);
  svg.addEventListener("pointerdown", pick as EventListener);

  return h(
    "figure",
    null,
    series.length > 1 && h("figcaption", { class: "legend" }, ...series.map((i) => h("span", { class: `key tone${i.tone}` }, i.label))),
    svg,
    readout,
    h(
      "details",
      null,
      h("summary", null, t("chart.table")),
      h(
        "table",
        null,
        h("thead", null, h("tr", null, h("th", { scope: "col" }, t("chart.time")), ...series.map((i) => h("th", { scope: "col" }, i.label)))),
        h("tbody", null, ...[...points].reverse().map((p) => h("tr", null, h("td", null, dateTime(p.at)), ...series.map((i) => h("td", null, String(p.values[i.key])))))),
      ),
    ),
  );
}
