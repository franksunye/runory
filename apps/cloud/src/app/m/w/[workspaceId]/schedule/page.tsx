"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Clock3, MapPin, User, ChevronRight, ChevronLeft } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { Header, Notice, styles, markPosition, useRead, useRestorePosition } from "@/components/mobile/Reading";
import { dayKey, dayWindow, label, scheduleLink, scheduleState, workspaceApi, type Row } from "@/components/mobile/reading-data";

const states: Record<string, [string,string]> = {
  scheduled: ["Scheduled","已排期"], confirmed: ["Confirmed","已确认"], tentative: ["Tentative","暂定"],
  in_progress: ["In progress","进行中"], completed: ["Completed","已完成"], blocked: ["Blocked","受阻"],
  cancelled: ["Cancelled","已取消"], en_route: ["En route","在途"], on_site: ["On site","已到场"],
};

function time(value: string, day: string, locale: string) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "—";
  return d.toLocaleString(locale, { hour: "2-digit", minute:"2-digit", hourCycle:"h23",
    ...(dayKey(d) !== day ? {month:"short", day:"numeric"} : {}) });
}

function Schedule() {
  const {workspaceId} = useParams<{workspaceId:string}>();
  const {t,locale} = useI18n();
  const zh = locale === "zh";
  const search = useSearchParams();
  const [today,setToday] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const update = () => setToday(dayKey(new Date()));
    const timer = window.setInterval(update, 60_000);
    window.addEventListener("focus",update);
    return () => { clearInterval(timer); window.removeEventListener("focus",update); };
  },[]);
  const {start,previous,next,query} = dayWindow(search.get("date") || today);
  const selected = dayKey(start);
  const change = (day: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("date",day);
    window.history.replaceState(null,"",url);
    window.scrollTo(0,0);
  };
  const {value,retry} = useRead<{ entries: Row[]; truncated?: boolean }>(
    workspaceApi(workspaceId) + "/planning/entries?" + query, data => {
      if (!Array.isArray(data?.entries) || data.entries.some(row => !row?.id)) throw new Error("Invalid planning data");
      return data;
    });
  useRestorePosition(value.type === "loaded");
  return <div className={styles.page}>
    <Header title={t("mobile.scheduleTitle")} refresh={retry} busy={value.type === "loading"}/>
    <div className={styles.day}>
      <button aria-label={zh ? "前一天" : "Previous day"} onClick={() => change(previous)}><ChevronLeft size={19}/></button>
      <time dateTime={selected}>{start.toLocaleDateString(locale,{weekday:"short",month:"short",day:"numeric",...(start.getFullYear() !== new Date().getFullYear() ? {year:"numeric"} : {})})}</time>
      <button aria-label={zh ? "后一天" : "Next day"} onClick={() => change(next)}><ChevronRight size={19}/></button>
      <button onClick={() => change(today)}>{zh ? "今天" : "Today"}</button>
    </div>
    {value.type !== "loaded" ? <Notice status={value.type} retry={retry}/> : <>
      {value.data.truncated && <Notice>{zh ? "仅展示部分日程。" : "Only part of the schedule could be shown."}</Notice>}
      {!value.data.entries.length && !value.data.truncated && <Notice>{zh ? "这一天没有日程" : "No appointments for this day"}</Notice>}
      {value.data.entries.map(row => {
        const href = scheduleLink(workspaceId,row);
        const state = scheduleState(row);
        const booking = label(row.scheduleStatus,row.schedule_status);
        const conflict = label(row.conflictState,row.conflict_state) === "conflict";
        const customer = label(row.customerName,row.customer_name);
        const title = label(row.subjectName,row.subject_name,row.workOrderNumber,row.work_order_number);
        const location = label(row.address,row.locationName,row.location_name);
        const resource = label(row.resourceName,row.resource_name);
        const content = <>
          <div className={styles.top}><Clock3 size={16}/>
            {time(label(row.startAt,row.start_at),selected,locale)} – {time(label(row.endAt,row.end_at),selected,locale)}
            <span className={styles.badge} data-status={state}>{states[state]?.[zh ? 1 : 0] ?? (state.replaceAll("_"," ") || "—")}</span>
          </div>
          {booking !== state && ["tentative","cancelled"].includes(booking) && <p>{zh ? "预约" : "Appointment"} · {states[booking][zh ? 1 : 0]}</p>}
          {conflict && <p>{zh ? "排期冲突，请联系调度" : "Scheduling conflict. Contact dispatch."}</p>}
          <h2>{customer || title || (zh ? "预约" : "Appointment")}</h2>
          {customer && title && title !== customer && <p>{title}</p>}
          {label(row.notes) && <p>{label(row.notes)}</p>}
          {resource && <div className={styles.row}><User size={16}/><span>{resource}</span></div>}
          {(location || href) && <div className={styles.row}>{location && <MapPin size={16}/>}<span>{location || (zh ? "查看详情" : "View details")}</span>{href && <ChevronRight size={18}/>}</div>}
        </>;
        return href ? <Link key={row.id} href={href} onClick={markPosition} className={styles.card}>{content}</Link>
          : <article key={row.id} className={styles.card}>{content}</article>;
      })}
    </>}
  </div>;
}

export default function SchedulePage() {
  // The server and device may be on different calendar days or time zones.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return <Notice status="loading"/>;
  return <Suspense fallback={<Notice status="loading"/>}><Schedule/></Suspense>;
}
