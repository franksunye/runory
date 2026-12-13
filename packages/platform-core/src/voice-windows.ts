interface VoiceHours {
  timeZone: string;
  weekdays: number[];
  opensAt: string;
  closesAt: string;
  durationMinutes: number;
}

const minute = 60_000;
const day = 1_440 * minute;

function minutesAfterMidnight(value: string): number {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

/** Seven local calendar days. Capacity and authorization must be checked separately. */
export function voiceWindows(policy: VoiceHours, from: Date) {
  const windows: Array<{ startsAt: string; endsAt: string; spokenLabel: string }> = [];
  // Extended years do not round-trip through the calendar's four-digit ISO timestamps.
  if (!policy || !(from instanceof Date) || !(from.getUTCFullYear() >= 1000 && from.getUTCFullYear() <= 9999)) return windows;
  const { timeZone, weekdays, durationMinutes } = policy;
  const open = minutesAfterMidnight(policy.opensAt);
  const close = minutesAfterMidnight(policy.closesAt);
  if (!(close > open) || !Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 480
    || !Array.isArray(weekdays) || !weekdays.length || weekdays.some(d => !Number.isInteger(d) || d < 0 || d > 6)
    || typeof timeZone !== "string" || !timeZone || /^[+-]/.test(timeZone)) return windows;

  let clock: Intl.DateTimeFormat;
  try {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23", minute: "numeric",
    });
  } catch {
    return windows;
  }
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });

  // Use UTC arithmetic on local calendar fields so the next opening still falls
  // on the same wall clock minute after a 23- or 25-hour day.
  function wallTime(instant: number): number {
    const parts = Object.fromEntries(clock.formatToParts(instant).map(p => [p.type, Number(p.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  }
  const firstDay = Math.floor(wallTime(from.getTime()) / day) * day;
  // Both sides of a clock change have to be tried. A spring gap has no
  // round trip, and a repeated autumn minute has two. Neither is an offer.
  const offsets = new Set<number>();
  for (let d = -1; d <= 8; d++) {
    const probe = firstDay + d * day;
    offsets.add(wallTime(probe) - probe);
  }
  function uniqueInstant(local: number): number | undefined {
    let result: number | undefined;
    for (const offset of offsets) {
      const instant = local - offset;
      if (wallTime(instant) !== local) continue;
      if (result !== undefined) return undefined;
      result = instant;
    }
    return result;
  }

  for (let d = 0; d < 7; d++) {
    const date = firstDay + d * day;
    if (!weekdays.includes(new Date(date).getUTCDay())) continue;
    let start = uniqueInstant(date + open * minute);
    for (let m = open + durationMinutes; m <= close; m += durationMinutes) {
      const end = uniqueInstant(date + m * minute);
      if (start !== undefined && end !== undefined && start >= from.getTime() && end - start === durationMinutes * minute) {
        windows.push({
          startsAt: new Date(start).toISOString(),
          endsAt: new Date(end).toISOString(),
          spokenLabel: label.formatRange(start, end).replace(/\s*–\s*/g, " to ").replace(/\s+/g, " "),
        });
      }
      start = end;
    }
  }
  return windows;
}
