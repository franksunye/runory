"use client";

import { useState } from "react";
import { useI18n } from "@/i18n/locale-provider";
import { PlanningAppointment } from "./PlanningAppointment";
import type { PlanningDisplayEntry } from "./planning-presentation";

/** Keep a month of map results browsable without opening hundreds of cards. */
export function PlanningMapList({ entries, selectedId, showDate, onSelect }: {
  entries: PlanningDisplayEntry[];
  selectedId: string | null;
  showDate: boolean;
  onSelect: (entry: PlanningDisplayEntry) => void;
}) {
  const { locale } = useI18n();
  const [limit, setLimit] = useState(24);
  if (!entries.length) return null;
  return <div className="space-y-3">
    <div className="grid gap-2.5 md:grid-cols-2 2xl:grid-cols-3">
      {entries.slice(0, limit).map(entry => <PlanningAppointment key={entry.id} entry={entry} selected={entry.id === selectedId} showResource showDate={showDate} onSelect={onSelect} />)}
    </div>
    {entries.length > limit && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-500">
      <span>{locale === "zh" ? `已显示 ${limit} / ${entries.length} 次预约` : `Showing ${limit} of ${entries.length} appointments`}</span>
      <button type="button" onClick={() => setLimit(value => value + 24)} className="rounded-md px-2 py-1.5 font-semibold text-indigo-700 hover:bg-indigo-50">{locale === "zh" ? "显示更多预约" : "Show more appointments"}</button>
    </div>}
  </div>;
}
