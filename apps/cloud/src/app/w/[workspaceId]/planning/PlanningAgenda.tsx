"use client";

import { CalendarDays, ChevronRight } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { usePlanningTimeZone } from "./PlanningTimeZone";
import { PlanningAppointment } from "./PlanningAppointment";
import { bookedMinutes, durationLabel, zonedBoundary, type PlanningDisplayEntry } from "./planning-presentation";

export function PlanningAgenda({ days, dayEntries, selectedId, onSelect, onDay }: {
  days: Date[];
  dayEntries: PlanningDisplayEntry[][];
  selectedId: string | null;
  onSelect: (entry: PlanningDisplayEntry) => void;
  onDay: (date: Date) => void;
}) {
  const { locale, t } = useI18n();
  const timeZone = usePlanningTimeZone();
  const emptyDays = days.filter((_, index) => !dayEntries[index]?.length);
  return <div className="space-y-4" aria-label={locale === "zh" ? "预约时间线" : "Appointment agenda"}>
    {days.map((day, index) => {
      const entries = dayEntries[index] ?? [];
      if (!entries.length) return null;
      const nextDay = new Date(day);
      nextDay.setDate(nextDay.getDate() + 1);
      const label = day.toLocaleDateString(locale, { weekday: "long", month: "short", day: "numeric" });
      return <section key={day.toDateString()} className="app-card overflow-hidden" aria-label={label}>
        <button type="button" onClick={() => onDay(day)} className="flex w-full flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-3 text-left hover:bg-indigo-50/50">
          <CalendarDays size={15} className="text-slate-400" />
          <span className="text-sm font-semibold text-slate-800">{label}</span>
          <span className="ml-auto text-xs text-slate-500">{t("planning.appointmentCount", { count: entries.length })} · {durationLabel(bookedMinutes(entries, zonedBoundary(day, timeZone), zonedBoundary(nextDay, timeZone)), locale)}</span>
          <ChevronRight size={14} className="text-slate-400" />
        </button>
        <div className="grid gap-2.5 p-3 md:grid-cols-2 2xl:grid-cols-3">
          {entries.map(entry => <PlanningAppointment key={entry.id} entry={entry} selected={entry.id === selectedId} showResource onSelect={onSelect} />)}
        </div>
      </section>;
    })}
    {emptyDays.length > 0 && <details className="rounded-lg border border-dashed border-slate-200 bg-white/70 px-4 py-3 text-xs text-slate-500">
      <summary className="cursor-pointer font-medium">{locale === "zh" ? `${emptyDays.length} 天没有预约` : `${emptyDays.length} ${emptyDays.length === 1 ? "day" : "days"} without bookings`}</summary>
      <div className="mt-3 flex flex-wrap gap-2">
        {emptyDays.map(day => <button type="button" key={day.toDateString()} onClick={() => onDay(day)} className="rounded border border-slate-200 px-2 py-1 text-slate-600 hover:border-indigo-300 hover:text-indigo-700">{day.toLocaleDateString(locale, { month: "short", day: "numeric" })}</button>)}
      </div>
    </details>}
  </div>;
}
