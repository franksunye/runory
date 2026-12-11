"use client";

import UserAvatar from "@/components/UserAvatar";
import { useI18n } from "@/i18n/locale-provider";
import type { PlanningEntry } from "@/lib/api-hooks";

interface ResourceColumn {
  id: string;
  name: string;
  avatarUrl: string | null;
  entries: PlanningEntry[];
}

interface Props {
  days: Date[];
  dayEntries: PlanningEntry[][];
  resources: ResourceColumn[];
  mode: "day" | "week";
  firstHour: number;
  lastHour: number;
  selectedId: string | null;
  onSelect: (entry: PlanningEntry) => void;
  onDay: (date: Date) => void;
}

const ROW_HEIGHT = 52;

interface CalendarBlock {
  entry: PlanningEntry;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

// Place simultaneous appointments side by side. Same-day blocked and overnight
// records keep their original times in the inspector even when the grid clips them.
function arrange(entries: PlanningEntry[], day: Date, first: number, last: number): CalendarBlock[] {
  const visibleStart = new Date(day).setHours(first, 0, 0, 0);
  const visibleEnd = new Date(day).setHours(last, 0, 0, 0);
  const maxHeight = (last - first) * ROW_HEIGHT;
  const toPixels = (timestamp: number) => {
    if (timestamp <= visibleStart) return 0;
    if (timestamp >= visibleEnd) return maxHeight;
    const date = new Date(timestamp);
    return (date.getHours() - first + date.getMinutes() / 60) * ROW_HEIGHT;
  };
  const blocks = entries.map((entry) => {
    const top = Math.min(toPixels(Date.parse(entry.start_at)), maxHeight - 20);
    const end = Math.max(toPixels(Date.parse(entry.end_at)), top + 20);
    return { entry, top, height: end - top, lane: 0, lanes: 1 };
  }).sort((a, b) => a.top - b.top || b.height - a.height);

  let laneEnds: number[] = [];
  let group: CalendarBlock[] = [];
  function finishGroup() {
    for (const block of group) block.lanes = laneEnds.length;
    laneEnds = [];
    group = [];
  }
  for (const block of blocks) {
    if (laneEnds.length && laneEnds.every((end) => end <= block.top)) finishGroup();
    const openLane = laneEnds.findIndex((end) => end <= block.top);
    block.lane = openLane < 0 ? laneEnds.length : openLane;
    laneEnds[block.lane] = block.top + block.height;
    group.push(block);
  }
  finishGroup();
  return blocks;
}

export function CalendarDayGrid({ days, dayEntries, resources, mode, firstHour, lastHour, selectedId, onSelect, onDay }: Props) {
  const { t, locale } = useI18n();
  const formatTime = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  const columns = mode === "day"
    ? resources.map((resource) => ({
        id: resource.id, date: days[0], name: resource.name, avatarUrl: resource.avatarUrl, entries: resource.entries,
      }))
    : days.map((date, index) => ({
        id: date.toDateString(), date, name: date.toLocaleDateString(locale, { weekday: "short" }), avatarUrl: null, entries: dayEntries[index],
      }));
  const gridTemplateColumns = `3.25rem repeat(${columns.length}, minmax(0,1fr))`;
  const hours = Array.from({ length: lastHour - firstHour }, (_, index) => index + firstHour);
  const timeZone = Intl.DateTimeFormat(locale, { timeZoneName: "short" }).formatToParts(days[0]).find((part) => part.type === "timeZoneName")?.value;

  return (
    <div className="app-card overflow-hidden">
      <div className="overflow-x-auto">
        <div style={{ minWidth: 52 + columns.length * (mode === "day" ? 112 : 90) }}>
          <div className="grid border-b border-slate-200 bg-slate-50/60" style={{ gridTemplateColumns }}>
            <div className="sticky left-0 z-10 flex items-center justify-center border-r border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-500" title={t("planning.localTime")}>{timeZone}</div>
            {columns.map((col) => mode === "day" ? (
              <div key={col.id} className="flex min-h-14 items-center gap-2 border-r border-slate-200 px-2.5 last:border-r-0">
                <UserAvatar name={col.name} avatarUrl={col.avatarUrl} size="sm" />
                <span className="min-w-0 truncate text-xs font-semibold text-slate-800" title={col.name}>{col.name}</span>
              </div>
            ) : (
              <button type="button" key={col.id} onClick={() => onDay(col.date)}
                aria-label={t("planning.dayDetail", { date: col.date.toLocaleDateString(locale) })}
                className="min-h-14 border-r border-slate-200 px-2 py-2 text-center hover:bg-indigo-50 focus-visible:outline-indigo-600 last:border-r-0">
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">{col.name}</span>
                <span className={`block text-base font-semibold ${col.date.toDateString() === new Date().toDateString() ? "text-indigo-700" : "text-slate-900"}`}>{col.date.getDate()}</span>
              </button>
            ))}
          </div>
          <div className="grid" style={{ gridTemplateColumns }}>
            <div className="sticky left-0 z-10 border-r border-slate-200 bg-white">
              {hours.map((hour) => <div key={hour} style={{ height: ROW_HEIGHT }} className="pt-1 pr-2 text-right text-[10px] font-medium tabular-nums text-slate-500">{String(hour).padStart(2, "0")}:00</div>)}
            </div>
            {columns.map((col) => (
              <div key={col.id} className="relative border-r border-slate-200 last:border-r-0">
                {hours.map((hour) => (
                  <div key={hour} aria-hidden="true" style={{ height: ROW_HEIGHT }} className="border-b border-slate-200">
                    <div className="h-1/2 border-b border-dashed border-slate-100" />
                  </div>
                ))}
                {arrange(col.entries, col.date, firstHour, lastHour).map(({ entry, top, height, lane, lanes }) => {
                  const active = selectedId === entry.id;
                  const title = entry.subject_name || t("planning.untitled");
                  const time = `${formatTime(entry.start_at)}–${formatTime(entry.end_at)}`;
                  const palette = active ? "border-indigo-800 bg-indigo-700 text-white"
                    : entry.conflictState === "conflict" || entry.schedule_status === "tentative" ? "border-amber-400 bg-amber-50 text-amber-950"
                    : entry.status === "cancelled" ? "border-slate-300 bg-slate-100 text-slate-500 line-through"
                    : entry.status === "in_progress" || entry.status === "completed" ? "border-emerald-400 bg-emerald-50 text-emerald-950"
                    : "border-indigo-200 bg-indigo-50 text-indigo-950";
                  return (
                    <button key={entry.id} type="button" aria-pressed={active} onClick={() => onSelect(entry)}
                      title={[title, time, entry.resource_name].filter(Boolean).join(" · ")}
                      aria-label={[title, time, entry.resource_name].filter(Boolean).join(", ")}
                      style={{ top: top + 1, height: height - 2, left: `calc(${100 * lane / lanes}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}
                      className={`absolute flex min-w-0 flex-col items-start overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left text-[11px] leading-tight hover:z-10 hover:shadow-md focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-indigo-600 ${palette}`}>
                      <span className="block w-full truncate font-semibold">{title}</span>
                      {height > 35 && <span className="mt-0.5 block w-full truncate tabular-nums opacity-90">{time}</span>}
                      {height > 52 && mode === "week" && <span className="mt-1 block w-full truncate opacity-75">{entry.resource_name}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
