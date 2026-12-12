"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { ArrowUpRight, Clock, Navigation, PhoneIncoming, X } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { useObjects, useRecord, useRecords } from "@/lib/api-hooks";
import UserAvatar from "@/components/UserAvatar";
import { usePlanningTimeZone } from "./PlanningTimeZone";
import { clockParts } from "./planning-presentation";
import { PlanningStatusBadge } from "./PlanningAppointment";
import type { PlanningDisplayEntry as PlanningEntry } from "./planning-presentation";
import { objectKeyToRouteSegment } from "@/lib/route-conversion";

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-2"><dt className="text-slate-500">{label}</dt><dd className="min-w-0 break-words font-medium text-slate-900">{children}</dd></div>;
}

function RelatedVisitOrder({ workspaceId, visitId }: { workspaceId: string; visitId: string }) {
  const { t } = useI18n();
  const { data } = useRecord(workspaceId, "service_visit", visitId);
  const orderId = data?.work_order_id;
  if (typeof orderId !== "string" || !orderId) return null;
  return <Link className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:underline" href={`/w/${encodeURIComponent(workspaceId)}/work-orders/${encodeURIComponent(orderId)}`}>{t("planning.openWorkOrder")} <ArrowUpRight size={13} /></Link>;
}

function RelatedCall({ workspaceId, entry }: { workspaceId: string; entry: PlanningEntry }) {
  const { t, locale } = useI18n();
  const timeZone = usePlanningTimeZone();
  const { data: objects } = useObjects(workspaceId);
  const field = entry.subject_type === "service_visit" ? "service_visit_id" : "work_order_id";
  const enabled = Boolean(entry.subject_id && ["service_visit", "work_order"].includes(entry.subject_type) &&
    objects?.some((object) => object.objectKey === "voice_call"));
  const { data: visit } = useRecord(workspaceId, "service_visit", entry.subject_id, enabled && entry.subject_type === "service_visit");
  const { data } = useRecords(workspaceId, "voice_call", {
    filters: { [field]: entry.subject_id }, sortBy: "started_at", sortOrder: "desc", limit: 1,
  }, enabled);
  const workOrderId = typeof visit?.work_order_id === "string" ? visit.work_order_id : "";
  const { data: workOrderCalls } = useRecords(workspaceId, "voice_call", {
    filters: { work_order_id: workOrderId }, sortBy: "started_at", sortOrder: "desc", limit: 3,
  }, enabled && Boolean(workOrderId) && Boolean(data && data.length === 0));
  const directCall = data?.find((row) => row[field] === entry.subject_id);
  const calls = directCall ? [directCall] : (workOrderCalls ?? []).filter(row => row.work_order_id === workOrderId);
  if (!calls.length) return null;
  return (
    <section className="border-t border-slate-200 pt-4">
      <h4 className="flex items-center gap-2 text-xs font-semibold"><PhoneIncoming size={14} />{t("planning.relatedCall")}</h4>
      {!directCall && <p className="mt-2 text-xs text-slate-500">{locale === "zh" ? "通过同一工单关联的最近来电" : "Recent calls linked through this work order"}</p>}
      {calls.map(call => {
        if (typeof call.id !== "string") return null;
        const started = typeof call.started_at === "string" ? new Date(call.started_at) : null;
        return <div key={call.id} className="mt-3">
          {started && !Number.isNaN(started.getTime()) && <p className="text-xs text-slate-500">{started.toLocaleString(locale, { timeZone, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</p>}
          {typeof call.summary === "string" && call.summary && <p className="mt-1 line-clamp-3 text-xs leading-5 text-slate-700">{call.summary}</p>}
          <Link href={`/w/${encodeURIComponent(workspaceId)}/calls/${encodeURIComponent(call.id)}`} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:underline">
            {t("planning.openCall")} <ArrowUpRight size={13} />
          </Link>
        </div>;
      })}
    </section>
  );
}

export function AppointmentDetails({ workspaceId, entry, onClose }: { workspaceId: string; entry: PlanningEntry; onClose: () => void }) {
  const { t, locale } = useI18n();
  const timeZone = usePlanningTimeZone();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const media = window.matchMedia("(min-width: 80rem)");
    const previousFocus = document.activeElement;
    const layout = () => {
      if (dialog.open) dialog.close();
      if (media.matches) dialog.show();
      else dialog.showModal();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && media.matches) closeRef.current();
    };
    layout();
    media.addEventListener("change", layout);
    document.addEventListener("keydown", escape);
    return () => {
      dialog.close();
      media.removeEventListener("change", layout);
      document.removeEventListener("keydown", escape);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  const base = `/w/${encodeURIComponent(workspaceId)}`;
  const dateOpts = { timeZone, month: "short", day: "numeric", weekday: "short" } as const;
  const timeOpts = { timeZone, hour: "2-digit", minute: "2-digit", hour12: false, timeZoneName: "short" } as const;
  const start = new Date(entry.start_at);
  const end = new Date(entry.end_at);
  const startDay = clockParts(start, timeZone), endDay = clockParts(end, timeZone);
  const endsOnAnotherDay = startDay.year !== endDay.year || startDay.month !== endDay.month || startDay.day !== endDay.day;
  const status = entry.status;
  const statusKey = {
    confirmed: "planning.confirmedSlot", tentative: "planning.tentativeSlot", scheduled: "planning.statusScheduled",
    in_progress: "planning.statusInProgress", completed: "planning.statusCompleted", cancelled: "planning.statusCancelled",
  } as const;
  const statusLabel = (value: string) => Object.hasOwn(statusKey, value)
    ? t(statusKey[value as keyof typeof statusKey]) : value;
  const isVisit = entry.subject_type === "service_visit";
  const date = start.toLocaleDateString(locale, dateOpts);
  const formatStamp = (iso: string) => new Date(iso).toLocaleString(locale, { month: "short", day: "numeric", year: "numeric", ...timeOpts });
  const hasLocation = entry.locationType === "service_site" && entry.locationId && entry.location_name;
  const relatedHref = entry.subject_id && entry.subject_type ? `${base}/${encodeURIComponent(objectKeyToRouteSegment(entry.subject_type))}/${encodeURIComponent(entry.subject_id)}` : null;
  return (
    <dialog ref={dialogRef} aria-labelledby="appointment-details-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) {
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
      } }}
      className="fixed inset-x-0 bottom-0 top-auto z-50 mx-auto max-h-[85dvh] w-full max-w-lg overflow-auto rounded-t-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/30 sm:inset-y-0 sm:left-auto sm:my-auto sm:mr-4 sm:w-80 sm:rounded-xl xl:sticky xl:inset-auto xl:top-4 xl:z-auto xl:m-0 xl:max-h-[calc(100dvh-2rem)] xl:w-full xl:self-start xl:shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
        <h3 id="appointment-details-title" className="text-sm font-semibold">{t("planning.details")}</h3>
        <button type="button" onClick={onClose} aria-label={t("planning.closeDetails")} className="grid size-8 place-items-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-indigo-600"><X size={16} /></button>
      </div>
      <div className="space-y-5 p-5">
        <div>
          <PlanningStatusBadge entry={entry} />
          <h4 className="mt-2 border-l-[3px] border-indigo-600 pl-2.5 text-lg font-semibold leading-tight tracking-tight">{entry.subject_name || t("planning.untitled")}</h4>
          {entry.conflictState === "conflict" && <p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">{t("planning.bookingConflict")}</p>}
        </div>
        <dl className="space-y-2.5 text-xs leading-5">
          {entry.customer_name && <DetailRow label={locale === "zh" ? "客户" : "Customer"}>{entry.customer_name}</DetailRow>}
          {entry.work_order_number && <DetailRow label={locale === "zh" ? "工单" : "Work order"}>{entry.work_order_number}</DetailRow>}
          {entry.schedule_status && entry.schedule_status !== status && <DetailRow label={locale === "zh" ? "预约状态" : "Booking"}>{statusLabel(entry.schedule_status)}</DetailRow>}
          <DetailRow label={t("planning.scheduledDate")}>{date}</DetailRow>
          <DetailRow label={t("planning.timeSlot")}>{start.toLocaleTimeString(locale, { timeZone, hour: "2-digit", minute: "2-digit", hour12: false })} – {endsOnAnotherDay ? end.toLocaleDateString(locale, dateOpts) + " " : ""}{end.toLocaleTimeString(locale, timeOpts)}</DetailRow>
          <DetailRow label={t("planning.assignedTo")}><span className="inline-flex items-center gap-2">{entry.resource_name && <UserAvatar name={entry.resource_name} avatarUrl={entry.resource_avatar_url} size="xs" />}{entry.resource_name || t("planning.unassigned")}</span></DetailRow>
          {entry.location_name && <DetailRow label={locale === "zh" ? "服务地点" : "Service site"}>{hasLocation ? <Link className="text-indigo-700 underline" href={`${base}/service-sites/${encodeURIComponent(entry.locationId!)}`}>{entry.location_name}</Link> : entry.location_name}</DetailRow>}
          {entry.address && <DetailRow label={locale === "zh" ? "地址" : "Address"}>{entry.address}</DetailRow>}
        </dl>
        <RelatedCall workspaceId={workspaceId} entry={entry} />
        {(entry.created_at || entry.updated_at) && <section className="border-t border-slate-200 pt-4">
          <h4 className="flex items-center gap-2 text-xs font-semibold"><Clock size={14} />{t("planning.scheduleRecord")}</h4>
          <ol className="mt-3 space-y-3 border-l border-indigo-200 pl-3 text-xs">
            {entry.created_at && <li><p>{t("planning.recordCreated")}</p><time dateTime={entry.created_at} className="mt-0.5 block text-slate-500">{formatStamp(entry.created_at)}</time></li>}
            {entry.updated_at && entry.updated_at !== entry.created_at && <li><p>{t("planning.recordUpdated")}</p><time dateTime={entry.updated_at} className="mt-0.5 block text-slate-500">{formatStamp(entry.updated_at)}</time></li>}
          </ol>
        </section>}
        {entry.notes && <div><h4 className="text-xs font-semibold">{t("planning.notes")}</h4><p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-slate-600">{entry.notes}</p></div>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {relatedHref && <Link href={relatedHref} className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:underline">{t(isVisit ? "planning.openVisit" : entry.subject_type === "work_order" ? "planning.openWorkOrder" : "planning.openRecord")} <ArrowUpRight size={13} /></Link>}
          {isVisit && entry.subject_id && <RelatedVisitOrder workspaceId={workspaceId} visitId={entry.subject_id} />}
          {entry.latitude != null && entry.longitude != null && <a href={`https://www.google.com/maps/dir/?api=1&destination=${entry.latitude},${entry.longitude}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:underline"><Navigation size={13} />{t("planning.directions")}</a>}
        </div>
      </div>
    </dialog>
  );
}
