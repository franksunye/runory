"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ChevronRight, FileText, Headphones, PhoneIncoming, Search } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { useRecords } from "@/lib/api-hooks";
import s from "@/components/dispatch-intake.module.css";

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
type Filter = "all" | "review" | "scheduled";

export default function CallsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { locale } = useI18n();
  const copy = (zh: string, en: string) => locale === "zh" ? zh : en;
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const { data: calls = [], isLoading, error, mutate } = useRecords(workspaceId, "voice_call", { sortBy: "created_at", sortOrder: "desc", limit: 100 });
  const term = query.trim().toLowerCase();
  const visible = calls.filter(call => {
    if (filter === "review" && call.review_status !== "needs_review") return false;
    if (filter === "scheduled" && !call.service_visit_id) return false;
    return !term || [call.caller_phone, call.summary, call.primary_intent].some(value => text(value).toLowerCase().includes(term));
  });
  const filters: [Filter, string][] = [["all", copy("全部", "All")], ["review", copy("需复核", "Needs review")], ["scheduled", copy("已关联上门", "Linked visit")]];

  return <section className={s.shell}>
    <header className={s.titleRow}>
      <h1 className={s.title}>{copy("客户来电", "Service calls")}</h1>
      {!error && !isLoading && <span className={s.meta}>{copy(`最近 ${calls.length} 条来电`, `${calls.length} recent calls`)}</span>}
    </header>
    <div className="overflow-hidden rounded-xl border border-[var(--dispatch-line)] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--dispatch-line)] p-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label={copy("筛选来电", "Filter calls")}>
          {filters.map(([id, label]) => <button key={id} type="button" aria-pressed={id === filter}
            className={`rounded-md px-3 py-2 text-sm font-medium ${id === filter ? "bg-[var(--dispatch-tint)] text-[var(--dispatch-accent)]" : "text-slate-600 hover:bg-slate-50"}`}
            onClick={() => setFilter(id)}>{label}</button>)}
        </div>
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-[var(--dispatch-line)] px-3 text-slate-500 sm:max-w-64">
          <Search size={15} aria-hidden/><input type="search" value={query} onChange={e => setQuery(e.target.value)}
            aria-label={copy("搜索最近来电", "Search recent calls")} placeholder={copy("搜索号码、报修内容", "Search number or request")}
            className="w-full min-w-0 bg-transparent py-2 text-sm"/>
        </label>
      </div>
      {isLoading ? <div aria-busy="true" className="space-y-3 p-5">{[1,2,3].map(id => <div key={id} className="app-skeleton h-14"/>)}</div> :
        error ? <div className="space-y-3 p-6"><p>{copy("无法读取来电列表。", "Calls could not be loaded.")}</p><button className={s.actionButton} onClick={() => void mutate()}>{copy("重试", "Try again")}</button></div> :
        !visible.length ? <div className="p-8 text-center"><PhoneIncoming className="mx-auto mb-3 text-slate-400" size={24}/><p>{!calls.length ? copy("还没有来电记录", "No calls yet") : copy("没有符合条件的来电", "No matching calls")}</p>
          {calls.length > 0 && <button className={s.relatedLink + " mt-2"} onClick={() => {setFilter("all"); setQuery("");}}>{copy("清除筛选", "Clear filters")}</button>}</div> :
        <ul className="divide-y divide-[var(--dispatch-line)]">{visible.map(call => {
          const started = new Date(text(call.started_at) || text(call.created_at));
          const date = Number.isFinite(started.getTime()) ? started.toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"}) : "";
          return <li key={call.id as string}><Link className="flex items-center gap-3 px-4 py-4 hover:bg-[var(--dispatch-tint)] sm:px-5" href={`/w/${encodeURIComponent(workspaceId)}/calls/${encodeURIComponent(String(call.id))}`}>
            <span className={s.squareIcon}><PhoneIncoming size={16}/></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2">
              <strong className="text-sm">{text(call.caller_phone) || copy("未知号码", "Unknown caller")}</strong>
              {call.review_status === "needs_review" && <span className={s.status} data-tone="warning">{copy("需复核", "Needs review")}</span>}
              {call.review_status === "resolved" && <span className={s.status}>{copy("已处理", "Resolved")}</span>}
              {call.service_visit_id && <span className={s.status}>{copy("已关联上门", "Linked visit")}</span>}
            </div><p className="mt-1 truncate text-sm text-slate-600">{text(call.summary) || text(call.primary_intent) || copy("暂无来电摘要", "No call summary yet")}</p>
            <div className={s.meta + " mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1"}>
              {date && <time dateTime={started.toISOString()}>{date}</time>}{call.duration_seconds != null && <span>{call.duration_seconds} s</span>}
              {call.recording_reference && <span className="inline-flex items-center gap-1"><Headphones size={13}/>{copy("录音", "Recording")}</span>}
              {call.transcript_text && <span className="inline-flex items-center gap-1"><FileText size={13}/>{copy("文字记录", "Transcript")}</span>}
            </div></div><ChevronRight size={16} className="text-slate-400" aria-hidden/>
          </Link></li>;
        })}</ul>}
    </div>
  </section>;
}
