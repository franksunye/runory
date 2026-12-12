"use client";

import { ArrowUpRight, MapPin } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import UserAvatar from "@/components/UserAvatar";
import { usePlanningTimeZone } from "./PlanningTimeZone";
import { entryContext, entryTone, timeRangeLabel, type PlanningDisplayEntry } from "./planning-presentation";

export function PlanningStatusBadge({ entry }: { entry: PlanningDisplayEntry }) {
  const { t } = useI18n();
  const final = entry.status === "completed" || entry.status === "cancelled";
  const label = !final && entry.conflictState === "conflict" ? t("planning.bookingConflict")
    : !final && entry.schedule_status === "tentative" ? t("planning.tentativeSlot")
    : entry.status === "completed" ? t("planning.statusCompleted")
    : entry.status === "cancelled" ? t("planning.statusCancelled")
    : entry.status === "in_progress" ? t("planning.statusInProgress")
    : entry.schedule_status === "confirmed" ? t("planning.confirmedSlot") : t("planning.statusScheduled");
  return <span className={`inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-4 ${entryTone(entry)}`}>
    <span className="size-1 shrink-0 rounded-full bg-current opacity-70" />{label}
  </span>;
}

/** The same actual appointment context is used in the agenda, team and map views. */
export function PlanningAppointment({ entry, selected, compact = false, showResource = false, showDate = false, onSelect }: {
  entry: PlanningDisplayEntry;
  selected?: boolean;
  compact?: boolean;
  showResource?: boolean;
  showDate?: boolean;
  onSelect: (entry: PlanningDisplayEntry) => void;
}) {
  const { t, locale } = useI18n();
  const timeZone = usePlanningTimeZone();
  const title = entry.subject_name || t("planning.untitled");
  const time = timeRangeLabel(entry, locale, timeZone);
  const date = showDate ? new Date(entry.start_at).toLocaleDateString(locale, { timeZone, weekday: "short", month: "short", day: "numeric" }) : null;
  const context = entryContext(entry);
  return <button type="button" onClick={() => onSelect(entry)} aria-pressed={selected === true}
    aria-label={[date, time, title, context, entry.resource_name].filter(Boolean).join(", ")}
    title={[date, time, title, context, entry.work_order_number].filter(Boolean).join(" · ")}
    className={`group block w-full min-w-0 rounded-lg border bg-white text-left transition hover:border-indigo-400 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-indigo-600 ${compact ? "p-2" : "p-3"} ${selected ? "border-indigo-500 ring-1 ring-indigo-500" : "border-slate-200"}`}>
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <time dateTime={entry.start_at} className="text-[11px] font-semibold tabular-nums text-slate-600">{date && <span className="mb-0.5 block text-[10px] font-medium text-slate-500">{date}</span>}{time}</time>
      {!compact && <PlanningStatusBadge entry={entry} />}
    </div>
    <div className="mt-1.5 flex items-start gap-2">
      <span className={`min-w-0 flex-1 font-semibold leading-5 text-slate-900 ${compact ? "line-clamp-3 text-xs" : "text-[13px]"} ${entry.status === "cancelled" ? "line-through opacity-60" : ""}`}>{title}</span>
      {!compact && <ArrowUpRight size={13} className="mt-1 shrink-0 text-slate-300 group-hover:text-indigo-600" />}
    </div>
    {entry.customer_name && <p className="mt-1 break-words text-[11px] font-medium leading-4 text-slate-600">{entry.customer_name}</p>}
    {entry.location_name && entry.location_name !== entry.customer_name && <p className={`mt-1 flex gap-1 text-[11px] leading-4 text-slate-500 ${compact ? "line-clamp-2" : ""}`}><MapPin size={11} className="mt-0.5 shrink-0" /><span>{entry.location_name}</span></p>}
    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      {compact ? <PlanningStatusBadge entry={entry} /> : entry.work_order_number ? <span className="text-[10px] font-medium tracking-wide text-slate-400">{entry.work_order_number}</span> : null}
      {showResource && entry.resource_name && <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-slate-500"><UserAvatar name={entry.resource_name} avatarUrl={entry.resource_avatar_url} size="xs" /><span className="truncate">{entry.resource_name}</span></span>}
    </div>
  </button>;
}
