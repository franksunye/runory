"use client";

import UserAvatar from "@/components/UserAvatar";
import { usePlanningTimeZone } from "./PlanningTimeZone";
import { useI18n } from "@/i18n/locale-provider";
import { entryContext, entryTone, timeRangeLabel, clockParts, zonedBoundary, calendarDateForInstant, type PlanningDisplayEntry as PlanningEntry } from "./planning-presentation";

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

const ROW_HEIGHT = 64;

interface CalendarBlock {
  entry: PlanningEntry;
  top: number;
  height: number;
  lane: number;
  lanes: number;
  group: number;
}

// Place simultaneous appointments side by side. Same-day blocked and overnight
// records keep their original times in the inspector even when the grid clips them.
function arrange(entries: PlanningEntry[], day: Date, first: number, last: number, timeZone?: string): CalendarBlock[] {
  const visibleStart = zonedBoundary(day, timeZone, first).getTime();
  const visibleEnd = zonedBoundary(day, timeZone, last).getTime();
  const maxHeight = (last - first) * ROW_HEIGHT;
  const toPixels = (timestamp: number) => {
    if (timestamp <= visibleStart) return 0;
    if (timestamp >= visibleEnd) return maxHeight;
    const parts = clockParts(new Date(timestamp), timeZone);
    return (parts.hour - first + parts.minute / 60) * ROW_HEIGHT;
  };
  const blocks = entries.map((entry) => {
    const top = Math.min(toPixels(Date.parse(entry.start_at)), maxHeight - 20);
    const end = Math.max(toPixels(Date.parse(entry.end_at)), top + 20);
    return { entry, top, height: end - top, lane: 0, lanes: 1, group: 0 };
  }).sort((a, b) => a.top - b.top || b.height - a.height);

  let laneEnds: number[] = [];
  let group: CalendarBlock[] = [];
  let groupIndex = 0;
  function finishGroup() {
    for (const block of group) { block.lanes = laneEnds.length; block.group = groupIndex; }
    groupIndex += 1;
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
  const timeZone = usePlanningTimeZone();
  const columns = mode === "day"
    ? resources.map((resource) => ({
        id: resource.id, date: days[0], name: resource.name, avatarUrl: resource.avatarUrl, entries: resource.entries,
      }))
    : days.map((date, index) => ({
        id: date.toDateString(), date, name: date.toLocaleDateString(locale, { weekday: "short" }), avatarUrl: null, entries: dayEntries[index],
      }));
  const gridTemplateColumns = `3.25rem repeat(${columns.length}, minmax(0,1fr))`;
  const hours = Array.from({ length: lastHour - firstHour }, (_, index) => index + firstHour);
  const zoneLabel = Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "short" }).formatToParts(zonedBoundary(days[0], timeZone)).find((part) => part.type === "timeZoneName")?.value;

  return (
    <div className="app-card overflow-hidden">
      <div className="overflow-x-auto">
        <div style={{ minWidth: 52 + columns.length * (mode === "day" ? 168 : 136) }}>
          <div className="grid border-b border-slate-200 bg-slate-50/60" style={{ gridTemplateColumns }}>
            <div className="sticky left-0 z-10 flex items-center justify-center border-r border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-500" title={timeZone ? (locale === "zh" ? "业务时间" : "Business time") : t("planning.localTime")}>{zoneLabel}</div>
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
                <span className={`block text-base font-semibold ${col.date.toDateString() === calendarDateForInstant(new Date(), timeZone).toDateString() ? "text-indigo-700" : "text-slate-900"}`}>{col.date.getDate()}</span>
              </button>
            ))}
          </div>
          <div className="grid" style={{ gridTemplateColumns }}>
            <div className="sticky left-0 z-10 border-r border-slate-200 bg-white">
              {hours.map((hour) => <div key={hour} style={{ height: ROW_HEIGHT }} className="pt-1 pr-2 text-right text-[10px] font-medium tabular-nums text-slate-500">{String(hour).padStart(2, "0")}:00</div>)}
            </div>
            {columns.map((col) => {
              const blocks = arrange(col.entries, col.date, firstHour, lastHour, timeZone);
              const crowded = new Map<number, CalendarBlock[]>();
              if (mode === "week") for (const block of blocks) {
                if (block.lanes < 3) continue;
                const group = crowded.get(block.group) ?? [];
                group.push(block);
                crowded.set(block.group, group);
              }
              return <div key={col.id} className="relative border-r border-slate-200 last:border-r-0">
                {hours.map((hour) => (
                  <div key={hour} aria-hidden="true" style={{ height: ROW_HEIGHT }} className="border-b border-slate-200">
                    <div className="h-1/2 border-b border-dashed border-slate-100" />
                  </div>
                ))}
                {blocks.filter(block => !crowded.has(block.group)).map(({ entry, top, height, lane, lanes }) => {
                  const active = selectedId === entry.id;
                  const title = entry.subject_name || t("planning.untitled");
                  const time = timeRangeLabel(entry, locale, timeZone);
                  const palette = active ? "border-indigo-800 bg-indigo-700 text-white" : entryTone(entry);
                  const context = entryContext(entry);
                  return (
                    <button key={entry.id} type="button" aria-pressed={active} onClick={() => onSelect(entry)}
                      title={[title, time, context, entry.resource_name].filter(Boolean).join(" · ")}
                      aria-label={[title, time, context, entry.resource_name].filter(Boolean).join(", ")}
                      style={{ top: top + 1, height: height - 2, left: `calc(${100 * lane / lanes}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}
                      className={`absolute flex min-w-0 flex-col items-start overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left text-[11px] leading-tight hover:z-10 hover:shadow-md focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-indigo-600 ${palette}`}>
                      <span className={`block w-full font-semibold ${height > 48 ? "line-clamp-2" : "truncate"}`}>{title}</span>
                      {height > 48 && <span className="mt-1 block w-full truncate text-[10px] tabular-nums opacity-90">{time}</span>}
                      {height > 72 && entry.customer_name && <span className="mt-1 block w-full truncate text-[10px] opacity-75">{entry.customer_name}</span>}
                      {height > 92 && mode === "week" && <span className="mt-1 block w-full truncate text-[10px] opacity-75">{entry.resource_name}</span>}
                    </button>
                  );
                })}
                {[...crowded.entries()].map(([groupId, group]) => {
                  const top = Math.min(...group.map(block => block.top));
                  const height = Math.max(...group.map(block => block.top + block.height)) - top;
                  const ordered = group.map(block => block.entry).sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
                  const last = ordered.reduce((latest, entry) => Date.parse(entry.end_at) > Date.parse(latest.end_at) ? entry : latest);
                  const time = timeRangeLabel({ ...ordered[0], end_at: last.end_at }, locale, timeZone);
                  const people = new Set(ordered.map(entry => entry.resource_id).filter(Boolean)).size;
                  const customers = [...new Set(ordered.map(entry => entry.customer_name).filter((name): name is string => Boolean(name)))];
                  const count = locale === "zh" ? `${group.length} 次预约` : `${group.length} appointments`;
                  const action = locale === "zh" ? "查看团队当天安排" : "Open team day";
                  return <button key={`group-${groupId}`} type="button" data-calendar-overlap-summary
                    onClick={() => onDay(col.date)}
                    aria-label={`${count}, ${time}. ${action}: ${col.date.toLocaleDateString(locale, { weekday: "long", month: "short", day: "numeric" })}`}
                    title={[count, time, ...customers, action].join(" · ")}
                    style={{ top: top + 1, height: height - 2, left: 2, right: 2 }}
                    className="absolute flex min-w-0 flex-col items-start overflow-hidden rounded-md border border-indigo-200 bg-indigo-50/95 px-2 py-1 text-left text-indigo-950 hover:z-10 hover:border-indigo-400 hover:shadow-sm focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-indigo-600">
                    <span className="text-[11px] font-semibold leading-4">{count}</span>
                    {height > 48 && <span className="mt-1 text-[10px] tabular-nums text-indigo-800">{time}</span>}
                    {height > 96 && <span className="mt-2 text-[10px] text-slate-500">{locale === "zh" ? `${people} 位团队成员` : `${people} team members`}</span>}
                    {height > 144 && customers.length > 0 && <span className="mt-2 line-clamp-3 text-[11px] leading-4 text-slate-600">{customers.slice(0, 2).join(" · ")}{customers.length > 2 ? ` +${customers.length - 2}` : ""}</span>}
                    {height > 72 && <span className="mt-auto pt-2 text-[10px] font-semibold text-indigo-700">{action} ↗</span>}
                  </button>;
                })}
              </div>;
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
