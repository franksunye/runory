"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, CalendarClock, Loader2 } from "lucide-react";
import type { ScheduleEntry } from "@runory/platform-core";
import { useI18n } from "@/i18n/locale-provider";
import { apiFetch, type ApiResult } from "@/lib/api-fetch";
import { dispatchSuggestionHref } from "@/lib/dispatch-continuity";
import styles from "./dispatch-intake.module.css";

const copy = {
  en: {
    title: "Compare time slots", date: "Service date", from: "Window starts", to: "Window ends",
    duration: "Visit length (minutes)", check: "Check schedule", checking: "Checking schedule…",
    edit: "Edit criteria", minutes: "min", calendar: "Open planning", invalid: "Enter a valid window on this date and a visit length that fits.",
    error: "The schedule could not be read. Check your access or try again.",
    none: "No technician schedules are visible for this date. Availability is unknown.",
    note: "Estimates use the bookings you can see. Verify shifts, qualifications and current availability before offering a time.",
    noGap: "No fitting gap in this window", busy: "Scheduled in this window",
    noBusy: "No overlapping entries visible", provisional: "Possible slot", localTime: "Times in",
    limited: "The calendar result is limited. Open planning to review the schedule.", unnamed: "Technician",
    choose: "Review and dispatch", noOrder: "Link a work order before dispatching a visit. Use the follow-up section to continue intake.",
    review: "This carries the proposed window to the work order. A permitted dispatcher must confirm it there.",
  },
  zh: {
    title: "比较上门时段", date: "服务日期", from: "客户最早时间", to: "客户最晚时间",
    duration: "服务时长（分钟）", check: "查询排班", checking: "正在查询排班…",
    edit: "修改条件", minutes: "分钟", calendar: "打开调度日历", invalid: "请填写有效的当天时间窗口，服务时长须在窗口内。",
    error: "无法读取排班。请确认访问权限，或稍后重试。",
    none: "当天没有可见的技师排班记录，暂时无法判断空档。",
    note: "时段按可见排班估算。提供给客户前，请核实技师班次、维修资质和最新日历。",
    noGap: "此窗口内没有足够时长", busy: "窗口内已登记排班",
    noBusy: "未查到重叠的排班记录", provisional: "参考空档", localTime: "显示时区",
    limited: "排班记录已达到查询上限，请到调度日历核对。", unnamed: "技师",
    choose: "采用此时段，前往确认", noOrder: "派工前需先关联工单。请在人工跟进区继续处理受理信息。",
    review: "此操作将候选时段带入工单，由有权限的调度人员核对并确认。",
  },
};

type CalendarRecord = Pick<ScheduleEntry, "id" | "resourceId" | "startAt" | "endAt" | "status"> & {
  resourceType: string | null;
  resourceName: string | null;
  subjectName: string | null;
  scheduleStatus?: string;
};

type Comparison = {
  resourceId: string;
  resourceName: string | null;
  bookings: CalendarRecord[];
  firstGap: { start: number; end: number } | null;
};

function compareSchedules(records: CalendarRecord[], start: number, end: number, durationMs: number): Comparison[] {
  const grouped = new Map<string, CalendarRecord[]>();
  for (const record of records) {
    if (record.resourceType !== "technician" || !record.resourceId) continue;
    if (["cancelled", "canceled"].includes(record.scheduleStatus ?? record.status)) continue;
    const entries = grouped.get(record.resourceId);
    if (entries) entries.push(record);
    else grouped.set(record.resourceId, [record]);
  }
  const rows: Comparison[] = [];
  for (const [resourceId, entries] of grouped) {
    const bookings = entries.filter(entry => Date.parse(entry.startAt) < end && Date.parse(entry.endAt) > start)
      .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
    let cursor = start;
    for (const entry of bookings) {
      if (Date.parse(entry.startAt) - cursor >= durationMs) break;
      cursor = Math.max(cursor, Date.parse(entry.endAt));
    }
    rows.push({
      resourceId, resourceName: entries.find(entry => entry.resourceName)?.resourceName ?? null, bookings,
      firstGap: cursor + durationMs <= end ? { start: cursor, end: cursor + durationMs } : null,
    });
  }
  return rows.sort((a, b) => (a.firstGap?.start ?? Infinity) - (b.firstGap?.start ?? Infinity)
    || (a.resourceName ?? a.resourceId).localeCompare(b.resourceName ?? b.resourceId));
}

interface AvailabilityProps { workspaceId: string; workOrderId?: string; callId?: string }

function AvailabilityForm({ workspaceId, workOrderId, callId }: AvailabilityProps) {
  const { locale } = useI18n();
  const labels = copy[locale];
  const [date, setDate] = useState("");
  const [timezone, setTimezone] = useState("");
  const [phase, setPhase] = useState<"idle" | "reading" | "invalid" | "error" | "limited" | "result">("idle");
  const [rows, setRows] = useState<Comparison[]>([]);
  const [windowSummary, setWindowSummary] = useState({ from: "", to: "", duration: 0 });
  const dateInput = useRef<HTMLInputElement>(null);
  const collapsed = phase === "result" && rows.length > 0;
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    return () => current.current?.abort();
  }, []);
  const formatter = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const dateTimeFormatter = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const busyTime = (value: string, other: string) => {
    const time = new Date(value);
    return (time.toDateString() === new Date(other).toDateString() ? formatter : dateTimeFormatter).format(time);
  };
  const planningUrl = "/w/" + encodeURIComponent(workspaceId) + "/planning" + (date ? "?date=" + encodeURIComponent(date) : "");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    current.current?.abort();
    const values = new FormData(event.currentTarget);
    const from = String(values.get("from") ?? "");
    const to = String(values.get("to") ?? "");
    const start = new Date(date + "T" + from);
    const end = new Date(date + "T" + to);
    const duration = Number(values.get("duration"));
    const durationMs = duration * 60_000;
    const clock = (d: Date) => String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    if (clock(start) !== from || clock(end) !== to || !Number.isInteger(duration) || duration < 1 || end.getTime() - start.getTime() < durationMs) {
      setPhase("invalid");
      return;
    }
    const dayStart = new Date(date + "T00:00");
    const nextDay = new Date(dayStart);
    nextDay.setDate(nextDay.getDate() + 1);
    const params = new URLSearchParams({ from: dayStart.toISOString(), to: nextDay.toISOString(), overlap: "true" });
    const controller = new AbortController();
    current.current = controller;
    setPhase("reading");
    try {
      const result = await apiFetch<ApiResult<{ entries: CalendarRecord[]; truncated: boolean }>>(
        "/api/workspaces/" + encodeURIComponent(workspaceId) + "/planning/entries?" + params,
        { signal: controller.signal, cache: "no-store" }
      );
      if (controller.signal.aborted) return;
      if (!result.success || !Array.isArray(result.data?.entries)) throw new Error("Unreadable schedule");
      if (result.data.truncated !== false) {
        setPhase("limited");
        return;
      }
      setWindowSummary({ from, to, duration });
      setRows(compareSchedules(result.data.entries, start.getTime(), end.getTime(), durationMs));
      setPhase("result");
    } catch {
      if (!controller.signal.aborted) setPhase("error");
    }
  }

  return <section className={styles.sideCard}>
    <h2 className={styles.sectionTitle}><CalendarClock size={16} aria-hidden="true" />{labels.title}</h2>
    {collapsed && <div className={styles.availabilityCriteria}>
      <div><strong>{new Date(date + "T00:00").toLocaleDateString(locale, { month: "short", day: "numeric" })}</strong>
        <span>{windowSummary.from}–{windowSummary.to} · {windowSummary.duration} {labels.minutes}</span></div>
      <button type="button" className={styles.relatedLink} onClick={() => {
        setPhase("idle");
        requestAnimationFrame(() => dateInput.current?.focus());
      }}>{labels.edit}</button>
    </div>}
    <form hidden={collapsed} className={styles.availabilityForm} onSubmit={submit} onChange={() => {
      current.current?.abort();
      setPhase("idle");
    }}>
      <label>{labels.date}<input ref={dateInput} type="date" name="date" required value={date} onChange={event => setDate(event.target.value)} /></label>
      <div className={styles.timeFields}>
        <label>{labels.from}<input type="time" name="from" required /></label>
        <label>{labels.to}<input type="time" name="to" required /></label>
      </div>
      <label>{labels.duration}<input type="number" name="duration" min={1} step={1} required inputMode="numeric" /></label>
      {timezone && <small>{labels.localTime} {timezone}</small>}
      <button type="submit" className={styles.actionButton} disabled={phase === "reading"}>
        {phase === "reading" && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
        {phase === "reading" ? labels.checking : labels.check}
      </button>
    </form>
    <div aria-live="polite" aria-atomic="true">
      {phase === "invalid" && <p className={styles.availabilityMessage}>{labels.invalid}</p>}
      {phase === "error" && <p className={styles.availabilityMessage}>{labels.error}</p>}
      {phase === "limited" && <p className={styles.availabilityMessage}>{labels.limited}</p>}
      {phase === "result" && (!rows.length
        ? <p className={styles.availabilityMessage}>{labels.none}</p>
        : <div className={styles.availabilityResults}>
          {rows.map(row => <details key={row.resourceId}>
            <summary>
              <strong>{row.resourceName || labels.unnamed}</strong>
              <span>{row.firstGap ? labels.provisional + " · " + formatter.format(row.firstGap.start) + "–" + formatter.format(row.firstGap.end) : labels.noGap}</span>
            </summary>
            {row.bookings.length
              ? <div><small>{labels.busy}</small><ul>{row.bookings.map(entry =>
                <li key={entry.id}>{busyTime(entry.startAt, entry.endAt)}–{busyTime(entry.endAt, entry.startAt)}{entry.subjectName ? " · " + entry.subjectName : ""}</li>)}</ul></div>
              : <p>{labels.noBusy}</p>}
            {row.firstGap && workOrderId && <Link className={styles.relatedLink} href={dispatchSuggestionHref(workspaceId, workOrderId, {
              resourceId: row.resourceId, startsAt: new Date(row.firstGap.start).toISOString(), endsAt: new Date(row.firstGap.end).toISOString(),
            }, callId)}>{labels.choose}<ArrowUpRight size={13} aria-hidden="true" /></Link>}
          </details>)}
          <p className={styles.meta}>{labels.note}</p>
          <p className={styles.meta}>{workOrderId ? labels.review : labels.noOrder}</p>
          {timezone && <small>{labels.localTime} {timezone}</small>}
        </div>)}
    </div>
    <Link className={styles.relatedLink} href={planningUrl}>{labels.calendar}<ArrowUpRight size={13} aria-hidden="true" /></Link>
  </section>;
}

export function DispatchAvailability(props: AvailabilityProps) {
  return <AvailabilityForm key={props.workspaceId + "/" + (props.callId ?? props.workOrderId ?? "")} {...props} />;
}
