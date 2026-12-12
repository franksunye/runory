import type { PlanningEntry } from "@/lib/api-hooks";

/** Optional names are projected by the normal permission-filtered Planning API. */
export type PlanningDisplayEntry = PlanningEntry & {
  resource_avatar_url?: string | null;
  customer_name?: string | null;
  location_name?: string | null;
  work_order_number?: string | null;
  address?: string | null;
};

export interface PlanningResource {
  id: string;
  name: string;
  avatarUrl: string | null;
  entries: PlanningDisplayEntry[];
}

interface ClockParts { year: number; month: number; day: number; hour: number; minute: number; second: number }
const zoneFormatters = new Map<string, Intl.DateTimeFormat>();
export function clockParts(date: Date, timeZone?: string): ClockParts {
  if (!timeZone) return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds() };
  let formatter = zoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    zoneFormatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}

/** A Date used by the picker is a civil date, not an instant in its timezone.
 * Convert its wall-clock boundary before querying or bucketing stored UTC data.
 * The offset is resolved for each boundary, so DST days may be 23 or 25 hours. */
export function zonedBoundary(day: Date, timeZone?: string, hour = 0): Date {
  if (!timeZone) { const date = new Date(day); date.setHours(hour, 0, 0, 0); return date; }
  const target = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), hour);
  let instant = target;
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = clockParts(new Date(instant), timeZone);
    const represented = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const correction = target - represented;
    if (!correction) break;
    instant += correction;
  }
  return new Date(instant);
}

export function calendarDateForInstant(instant: Date, timeZone?: string): Date {
  const parts = clockParts(instant, timeZone);
  return new Date(parts.year, parts.month - 1, parts.day);
}

/** Explicit civil dates take precedence; linked instants follow the active
 * business timezone (or the browser timezone for ordinary workspaces). */
export function planningLinkDate(query: URLSearchParams, timeZone?: string): Date | null {
  const civil = query.get("date");
  if (civil && /^\d{4}-\d{2}-\d{2}$/.test(civil)) {
    const [year, month, day] = civil.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) return date;
  }
  const at = query.get("at");
  if (at && /^\d{4}-\d{2}-\d{2}T/.test(at) && /(?:Z|[+-]\d{2}:\d{2})$/.test(at)) {
    const instant = new Date(at);
    if (Number.isFinite(instant.getTime())) return calendarDateForInstant(instant, timeZone);
  }
  return null;
}

/** Iterate civil days so a DST transition cannot add a 43rd grid cell. */
export function monthGridDays(monthStart: Date): Date[] {
  const first = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1);
  first.setDate(first.getDate() - (first.getDay() + 6) % 7);
  const last = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1);
  last.setDate(last.getDate() + (7 - last.getDay()) % 7);
  const days: Date[] = [];
  for (const date = new Date(first); date <= last || days.length < 35; date.setDate(date.getDate() + 1)) days.push(new Date(date));
  return days;
}

export function entriesForDay(entries: PlanningDisplayEntry[], day: Date, timeZone?: string): PlanningDisplayEntry[] {
  const next = new Date(day); next.setDate(next.getDate() + 1);
  const start = zonedBoundary(day, timeZone).getTime();
  const end = zonedBoundary(next, timeZone).getTime();
  return entries.filter(entry => Date.parse(entry.start_at) < end && Date.parse(entry.end_at) > start)
    .sort((a, b) => a.start_at.localeCompare(b.start_at));
}

/** Booked appointment time, not staff capacity or a claim of live availability. */
export function bookedMinutes(entries: PlanningDisplayEntry[], from?: Date, to?: Date): number {
  return entries.reduce((sum, entry) => {
    if (entry.status === "cancelled") return sum;
    const start = Math.max(Date.parse(entry.start_at), from?.getTime() ?? -Infinity);
    const end = Math.min(Date.parse(entry.end_at), to?.getTime() ?? Infinity);
    return sum + (Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) / 60_000 : 0);
  }, 0);
}

export function durationLabel(minutes: number, locale: string): string {
  const whole = Math.round(minutes);
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (locale === "zh") return hours ? `${hours}小时${rest ? ` ${rest}分` : ""}` : `${rest}分`;
  return hours ? `${hours}h${rest ? ` ${rest}m` : ""}` : `${rest}m`;
}

export function timeLabel(value: string, locale: string, timeZone?: string): string {
  return new Date(value).toLocaleTimeString(locale, { timeZone, hour: "2-digit", minute: "2-digit", hour12: false });
}

export function timeRangeLabel(entry: PlanningDisplayEntry, locale: string, timeZone?: string): string {
  const start = clockParts(new Date(entry.start_at), timeZone), end = clockParts(new Date(entry.end_at), timeZone);
  const nextDate = start.year !== end.year || start.month !== end.month || start.day !== end.day;
  const endDate = nextDate ? `${new Date(entry.end_at).toLocaleDateString(locale, { timeZone, month: "short", day: "numeric" })} ` : "";
  return `${timeLabel(entry.start_at, locale, timeZone)}–${endDate}${timeLabel(entry.end_at, locale, timeZone)}`;
}

export function entryContext(entry: PlanningDisplayEntry): string {
  return [...new Set([entry.customer_name, entry.location_name].filter((value): value is string => Boolean(value?.trim())))].join(" · ");
}

export function entryTone(entry: PlanningDisplayEntry): string {
  if (entry.status === "cancelled") return "border-slate-200 bg-slate-50 text-slate-500";
  if (entry.status === "completed") return "border-slate-200 bg-slate-50 text-slate-800";
  if (entry.conflictState === "conflict" || entry.schedule_status === "tentative") return "border-amber-300 bg-amber-50/70 text-amber-950";
  if (entry.status === "in_progress") return "border-emerald-200 bg-emerald-50/70 text-emerald-950";
  return "border-indigo-200 bg-indigo-50/60 text-indigo-950";
}

/** Moving from Jan 31 must open February, rather than overflowing into March. */
export function moveMonth(date: Date, amount: number): Date {
  const next = new Date(date);
  const day = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + amount);
  const last = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(day, last));
  return next;
}

export function calendarHours(entries: PlanningDisplayEntry[], days: Date[], timeZone?: string): { first: number; last: number } {
  let first = 7;
  let last = 18;
  for (const day of days) {
    const next = new Date(day); next.setDate(next.getDate() + 1);
    const start = zonedBoundary(day, timeZone).getTime();
    const end = zonedBoundary(next, timeZone).getTime();
    for (const entry of entriesForDay(entries, day, timeZone)) {
      const a = clockParts(new Date(Math.max(start, Date.parse(entry.start_at))), timeZone);
      const endInstant = Math.min(end, Date.parse(entry.end_at));
      const b = clockParts(new Date(endInstant), timeZone);
      first = Math.min(first, a.hour);
      last = Math.max(last, endInstant === end ? 24 : b.hour + (b.minute ? 1 : 0));
    }
  }
  return { first, last };
}
