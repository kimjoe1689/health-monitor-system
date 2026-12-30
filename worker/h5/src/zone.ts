/** Wall-clock times in a named zone. A dose belongs to the patient's clock, not to the viewer's. */

/** The study takes place in the Philippines, so every page shows and asks for Philippine time. */
export const ZONE = "Asia/Manila";

const makers = new Map<string, Intl.DateTimeFormat>();

/** The clock in that zone, written as if it were UTC. */
function wall(at: number, zone: string): number {
  let maker = makers.get(zone);
  if (!maker) {
    maker = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    makers.set(zone, maker);
  }
  const part: Record<string, number> = {};
  for (const { type, value } of maker.formatToParts(at)) part[type] = Number(value);
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute);
}

/** The moment that clock shows `target`, itself written as if it were UTC. */
function moment(target: number, zone: string): Date {
  // Twice, because the offset at the first guess can be the one before a clock change.
  let at = target;
  for (let i = 0; i < 2; i++) at -= wall(at, zone) - target;
  return new Date(at);
}

/** The moment it is HH:MM today in that zone. */
export function todayAt(time: string, zone: string, now = Date.now()): Date {
  const day = Math.floor(wall(now, zone) / 86_400_000) * 86_400_000;
  const [hour, minute] = time.split(":").map(Number);
  return moment(day + (hour * 60 + minute) * 60_000, zone);
}

/** Midnight at the start of a calendar day (YYYY-MM-DD) in that zone, or some days after it. */
export function dayStart(day: string, zone: string, add = 0): Date {
  const [y, m, d] = day.split("-").map(Number);
  return moment(Date.UTC(y, m - 1, d + add), zone);
}
