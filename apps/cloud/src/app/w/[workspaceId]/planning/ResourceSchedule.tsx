"use client";

import UserAvatar from "@/components/UserAvatar";
import { useI18n } from "@/i18n/locale-provider";
import { usePlanningTimeZone } from "./PlanningTimeZone";
import { PlanningAppointment } from "./PlanningAppointment";
import { bookedMinutes, durationLabel, entriesForDay, zonedBoundary, type PlanningDisplayEntry, type PlanningResource } from "./planning-presentation";

interface Props {
  resources: PlanningResource[];
  days: Date[];
  mode: "day" | "week" | "month";
  selectedId: string | null;
  onSelect: (entry: PlanningDisplayEntry) => void;
  onDay: (day: Date, resourceId: string) => void;
}

function ResourceIdentity({ resource, minutes }: { resource: PlanningResource; minutes: number }) {
  const { locale } = useI18n();
  return <div className="flex items-center gap-2.5">
    <UserAvatar name={resource.name} avatarUrl={resource.avatarUrl} size="sm" />
    <div className="min-w-0">
      <p className="text-xs font-semibold leading-5 text-slate-800">{resource.name}</p>
      <p className="text-[10px] font-normal leading-4 text-slate-500">{resource.entries.length} {locale === "zh" ? "次预约" : resource.entries.length === 1 ? "visit" : "visits"} · {durationLabel(minutes, locale)}</p>
    </div>
  </div>;
}

export function ResourceSchedule({ resources, days, mode, selectedId, onSelect, onDay }: Props) {
  const { t, locale } = useI18n();
  const timeZone = usePlanningTimeZone();
  const from = days[0];
  const to = new Date(days[days.length - 1]);
  to.setDate(to.getDate() + 1);
  const rowMinutes = (resource: PlanningResource) => bookedMinutes(resource.entries, zonedBoundary(from, timeZone), zonedBoundary(to, timeZone));
  const heat = (count: number) => count === 0 ? "text-slate-300 hover:bg-slate-100" : count < 2 ? "bg-indigo-50 text-indigo-700 hover:bg-indigo-100" : count < 4 ? "bg-indigo-100 text-indigo-800 hover:bg-indigo-200" : "bg-indigo-600 text-white hover:bg-indigo-700";
  const dayTitle = (day: Date, resource: PlanningResource, count: number) => `${resource.name}, ${day.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" })}, ${count} ${locale === "zh" ? "次预约" : count === 1 ? "visit" : "visits"}`;

  if (!resources.length) return <div className="app-card px-5 py-12 text-center text-sm text-slate-500">{t("planning.noEntries")}</div>;

  if (mode === "day") return <div className="app-card overflow-hidden" aria-label={locale === "zh" ? "技术员当天安排" : "Team day schedule"}>
    <div className="hidden grid-cols-[12rem_minmax(0,1fr)] border-b border-slate-200 bg-slate-50/70 px-4 py-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:grid">
      <span>{t("planning.assignedTo")}</span><span>{locale === "zh" ? "预约与服务工作" : "Appointments & service work"}</span>
    </div>
    {resources.map(resource => <section key={resource.id} className="grid gap-3 border-b border-slate-200 p-3 last:border-b-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:p-4">
      <div className="pt-1"><ResourceIdentity resource={resource} minutes={rowMinutes(resource)} /></div>
      <div className="grid min-w-0 gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,14rem),1fr))" }}>
        {resource.entries.length ? resource.entries.map(entry => <PlanningAppointment key={entry.id} entry={entry} selected={entry.id === selectedId} onSelect={onSelect} />)
          : <p className="rounded-lg border border-dashed border-slate-200 px-3 py-5 text-xs text-slate-400">{locale === "zh" ? "当天没有预约" : "No bookings for this day"}</p>}
      </div>
    </section>)}
  </div>;

  if (mode === "month") return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
      <p>{locale === "zh" ? "每格显示预约数量，点击查看当天安排。" : "Visits per day. Select a day to inspect the schedule."}</p>
      <span>{locale === "zh" ? "时长为已排预约总时长" : "Hours reflect booked appointment time"}</span>
    </div>
    <div className="app-card hidden overflow-hidden md:block">
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-center" style={{ minWidth: 184 + days.length * 27 }} aria-label={locale === "zh" ? "月度团队工作量" : "Monthly team workload"}>
          <colgroup><col style={{ width: 184 }} />{days.map(day => <col key={day.toDateString()} />)}</colgroup>
          <thead><tr className="border-b border-slate-200 bg-slate-50/70">
            <th scope="col" className="sticky left-0 z-10 bg-slate-50 px-3 py-3 text-left text-[10px] font-semibold uppercase tracking-wider text-slate-500">{t("planning.resource")}</th>
            {days.map(day => <th scope="col" key={day.toDateString()} className="px-0 py-3 text-[10px] font-medium text-slate-500"><span className="block text-[9px] text-slate-400">{day.toLocaleDateString(locale, { weekday: "narrow" })}</span><span className="mt-1 block tabular-nums">{day.getDate()}</span></th>)}
          </tr></thead>
          <tbody>{resources.map(resource => <tr key={resource.id} className="border-b border-slate-100 last:border-b-0">
            <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-4 text-left"><ResourceIdentity resource={resource} minutes={rowMinutes(resource)} /></th>
            {days.map(day => {
              const count = entriesForDay(resource.entries, day, timeZone).length;
              return <td key={day.toDateString()} className="px-0.5 py-3"><button type="button" onClick={() => onDay(day, resource.id)} title={dayTitle(day, resource, count)} aria-label={dayTitle(day, resource, count)} className={`h-8 w-full rounded text-[11px] font-semibold tabular-nums transition focus-visible:outline-2 focus-visible:outline-indigo-500 ${heat(count)}`}>{count || "·"}</button></td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
    </div>
    <div className="grid gap-3 md:hidden">
      {resources.map(resource => <section key={resource.id} className="app-card p-3">
        <ResourceIdentity resource={resource} minutes={rowMinutes(resource)} />
        <div className="mt-3 grid grid-cols-7 gap-1">
          {Array.from({ length: 7 }, (_, index) => { const date = new Date(2026, 0, 5 + index); return <span key={index} className="py-1 text-center text-[10px] text-slate-400">{date.toLocaleDateString(locale, { weekday: "narrow" })}</span>; })}
          {Array.from({ length: (days[0].getDay() + 6) % 7 }, (_, index) => <span key={`blank-${index}`} />)}
          {days.map(day => { const count = entriesForDay(resource.entries, day, timeZone).length; return <button key={day.toDateString()} type="button" onClick={() => onDay(day, resource.id)} aria-label={dayTitle(day, resource, count)} className={`flex min-h-11 flex-col items-center rounded py-1 ${heat(count)}`}><span className="text-[10px] opacity-70">{day.getDate()}</span><span className="text-xs font-semibold">{count || "·"}</span></button>; })}
        </div>
      </section>)}
    </div>
  </div>;

  return <div className="app-card overflow-hidden">
    <div className="overflow-x-auto">
      <table className="w-full table-fixed border-collapse" style={{ minWidth: 180 + days.length * 136 }} aria-label={locale === "zh" ? "团队每周安排" : "Team week schedule"}>
        <colgroup><col style={{ width: 180 }} />{days.map(day => <col key={day.toDateString()} />)}</colgroup>
        <thead><tr className="border-b border-slate-200 bg-slate-50/70">
          <th scope="col" className="sticky left-0 z-10 bg-slate-50 px-3 py-3 text-left text-[10px] font-semibold uppercase tracking-wider text-slate-500">{t("planning.resource")}</th>
          {days.map(day => <th scope="col" key={day.toDateString()} className="border-l border-slate-100 px-2 py-2"><button type="button" onClick={() => onDay(day, "all")} className="w-full rounded py-1 text-center hover:bg-indigo-50"><span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{day.toLocaleDateString(locale, { weekday: "short" })}</span><span className="ml-1.5 text-sm font-semibold text-slate-800">{day.getDate()}</span></button></th>)}
        </tr></thead>
        <tbody>{resources.map(resource => <tr key={resource.id} className="border-b border-slate-200 last:border-b-0">
          <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-4 text-left align-top"><ResourceIdentity resource={resource} minutes={rowMinutes(resource)} /></th>
          {days.map(day => {
            const appointments = entriesForDay(resource.entries, day, timeZone);
            return <td key={day.toDateString()} className="border-l border-slate-100 p-1.5 align-top">
              <div className="space-y-1.5">
                {appointments.slice(0, 2).map(entry => <PlanningAppointment key={entry.id} entry={entry} compact selected={entry.id === selectedId} onSelect={onSelect} />)}
                {appointments.length > 2 && <button type="button" onClick={() => onDay(day, resource.id)} className="w-full rounded border border-dashed border-indigo-200 px-2 py-2 text-left text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50">+{appointments.length - 2} {locale === "zh" ? "次预约" : "more visits"}</button>}
                {!appointments.length && <span className="block px-2 py-3 text-xs text-slate-300">—</span>}
              </div>
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}
