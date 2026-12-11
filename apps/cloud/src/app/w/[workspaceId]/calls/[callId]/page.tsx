"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import useSWR from "swr";
import { ArrowLeft, CalendarDays, Check, Clock3, FileText, Headphones, PhoneCall, Workflow } from "lucide-react";
import { DispatchAvailability } from "@/components/dispatch-availability";
import { VoiceFollowUpPanel } from "@/components/VoiceFollowUpPanel";
import s from "@/components/dispatch-intake.module.css";
import { useI18n } from "@/i18n/locale-provider";
import { useRecord, useRecords, useWorkspaceChangeEvent } from "@/lib/api-hooks";
import { objectKeyToRouteSegment } from "@/lib/route-conversion";
import { dispatchScheduleState, selectedCallVisit, type DispatchScheduleEntry } from "@/lib/dispatch-continuity";

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const statusNames: Record<string, [string, string]> = {
  initiated: ["来电接入", "Call initiated"], ringing: ["响铃中", "Ringing"], answered: ["通话中", "Answered"],
  ended: ["通话结束", "Call ended"], analyzed: ["已分析", "Analyzed"], failed: ["失败", "Failed"],
  pending: ["待处理", "Pending"], work_order_created: ["工单已创建", "Work order created"],
  visit_scheduled: ["已安排上门", "Visit scheduled"], follow_up_created: ["待回访", "Follow-up created"],
  transferred: ["已转接", "Transferred"], incomplete: ["受理未完成", "Intake incomplete"],
  unreviewed: ["待审核", "Unreviewed"], needs_review: ["需复核", "Needs review"],
  not_required: ["无需复核", "Review not required"], resolved: ["已处理", "Resolved"],
  confirmed: ["已确认", "Confirmed"], partially_confirmed: ["部分已确认", "Partially confirmed"],
  unconfirmed: ["待确认", "Unconfirmed"], rejected: ["未被接受", "Rejected"],
  scheduled: ["已排期", "Scheduled"], completed: ["已完成", "Completed"],
  cancelled: ["已取消", "Cancelled"], in_progress: ["进行中", "In progress"],
};

// Voice Intake stores the entire intake payload. Only explicitly confirmed fields
// can be shown as confirmed; older sessions may contain partial or malformed JSON.
function confirmedIntakeDetails(payload: unknown, locale: string) {
  if (typeof payload !== "string") return [];
  try {
    const data = JSON.parse(payload);
    if (!Array.isArray(data?.confirmedFields)) return [];
    const labels = [
      ["serviceAddress", "服务地址", "Service address"], ["serviceCategory", "服务类型", "Service type"],
      ["urgency", "紧急程度", "Urgency"], ["issueDescription", "报修描述", "Reported issue"],
    ];
    return labels.filter(([key]) => data.confirmedFields.includes(key) && text(data[key]))
      .map(([key, zh, en]) => ({label: locale === "zh" ? zh : en, value: text(data[key])}));
  } catch {
    return [];
  }
}

function Readout({ title, source, children, recorded }: {
  title: string; source: ReactNode; children: ReactNode; recorded: boolean;
}) {
  return <li className={s.evidenceItem}>
    <span className={s.evidenceIcon} data-tone={recorded ? "success" : "neutral"} aria-hidden>
      {recorded ? <Check /> : <Clock3 />}
    </span>
    <div className={s.evidenceBody}>
      <div className={s.evidenceMeta}><h3 className={s.evidenceTitle}>{title}</h3><span>{source}</span></div>
      <div className="mt-1.5">{children}</div>
    </div>
  </li>;
}

export default function VoiceCallDetailPage() {
  const { workspaceId, callId } = useParams<{ workspaceId: string; callId: string }>();
  useWorkspaceChangeEvent(workspaceId);
  const { locale } = useI18n();
  const copy = (zh: string, en: string) => locale === "zh" ? zh : en;
  const status = (value: unknown) => {
    const key = text(value);
    return statusNames[key]?.[locale === "zh" ? 0 : 1] || key.replaceAll("_", " ");
  };
  const formatDate = (value: unknown) => {
    const str = text(value);
    const date = new Date(str);
    if (!str || !Number.isFinite(date.getTime())) return "";
    return date.toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short"});
  };
  const base = `/w/${encodeURIComponent(workspaceId)}`;
  const href = (key: string, id: string) => `${base}/${objectKeyToRouteSegment(key)}/${encodeURIComponent(id)}`;
  const recordLink = (key: string, id: string, label: string) =>
    <Link href={href(key, id)} className={s.relatedLink}>{label}</Link>;
  const {data: call, isLoading, error, mutate} = useRecord(workspaceId, "voice_call", callId);
  const contactId = text(call?.contact_id);
  const siteId = text(call?.service_site_id);
  const workId = text(call?.work_order_id);
  const directVisitId = text(call?.service_visit_id);
  const [visitSelection, setVisitSelection] = useState<{ callId: string; id: string } | null>(null);
  const relatedVisits = useRecords(workspaceId, "service_visit", {
    filters: { work_order_id: workId }, sortBy: "scheduled_start", sortOrder: "desc", limit: 21,
  }, Boolean(workId));
  const visitChoices = (relatedVisits.data ?? []).filter(row => row.work_order_id === workId);
  const visitId = selectedCallVisit(directVisitId, visitSelection?.callId === callId ? visitSelection.id : "", visitChoices);
  const {data: contact} = useRecord(workspaceId, "contact", contactId, Boolean(contactId));
  const {data: site} = useRecord(workspaceId, "service_site", siteId, Boolean(siteId));
  const {data: work} = useRecord(workspaceId, "work_order", workId, Boolean(workId));
  const {data: visit, error: visitError, isLoading: loadingVisit} = useRecord(workspaceId, "service_visit", visitId, Boolean(visitId));
  const assetId = text(work?.asset_id);
  const techId = text(visit?.technician_id);
  const {data: asset} = useRecord(workspaceId, "asset", assetId, Boolean(assetId));
  const {data: tech} = useRecord(workspaceId, "technician", techId, Boolean(techId));
  const scheduleId = text(visit?.schedule_entry_id);
  const scheduleStart = text(visit?.scheduled_start);
  const scheduleEnd = text(visit?.scheduled_end);
  const scheduleWindowValid = Number.isFinite(Date.parse(scheduleStart)) && Date.parse(scheduleEnd) > Date.parse(scheduleStart);
  const scheduleQuery = new URLSearchParams({ from: scheduleStart, to: scheduleEnd, overlap: "true", subjectType: "service_visit" });
  if (text(tech?.resource_id)) scheduleQuery.set("resourceIds", text(tech?.resource_id));
  const { data: calendar, isLoading: loadingSchedule } = useSWR<{ entries: DispatchScheduleEntry[] }>(
    scheduleId && scheduleWindowValid ? `/api/workspaces/${encodeURIComponent(workspaceId)}/planning/entries?${scheduleQuery}` : null,
  );
  const scheduleState = dispatchScheduleState(calendar?.entries?.find(entry => entry.id === scheduleId && entry.subjectId === visitId));
  const intake = useRecords(workspaceId, "voice_intake_session", {filters: {voice_call_id: callId}, limit: 1}, Boolean(call));
  const session = intake.data?.[0];

  if (isLoading) return <div aria-busy="true" className="space-y-4"><div className="app-skeleton h-8 w-52" /><div className="app-skeleton h-64 w-full" /></div>;
  if (error || !call) return <section className="app-card space-y-4 p-6">
    <Link className={s.back} href={base + "/calls"}><ArrowLeft size={15}/>{copy("所有来电", "All calls")}</Link>
    <h1>{copy("无法读取此来电记录", "This call is unavailable")}</h1>
    {error && <button className={s.actionButton} onClick={() => void mutate()}>{copy("重试", "Try again")}</button>}
  </section>;

  const siteName = text(site?.name) || copy("服务地点", "Service site");
  const contactName = text(contact?.name) || copy("联系人档案", "Contact record");
  const summary = text(call.summary);
  const transcript = text(call.transcript_text);
  const recording = Boolean(text(call.recording_reference));
  const review = text(call.review_status);
  const outcome = text(call.outcome);
  const title = text(work?.title) || text(call.primary_intent) || copy("来电受理", "Service call");
  const assetName = text(asset?.name);
  const serialNumber = text(asset?.serial_number);
  const equipmentLabel = [assetName, serialNumber && !assetName.includes(serialNumber) ? serialNumber : ""].filter(Boolean).join(" · ");
  const start = text(visit?.scheduled_start);
  const atDate = new Date(start);
  const planningParams = new URLSearchParams();
  if (Number.isFinite(atDate.getTime())) {
    const parts = [atDate.getFullYear(), String(atDate.getMonth() + 1).padStart(2,"0"), String(atDate.getDate()).padStart(2,"0")];
    planningParams.set("date", parts.join("-"));
    if (text(visit?.schedule_entry_id)) planningParams.set("entry", text(visit?.schedule_entry_id));
  }
  const planHref = base + "/planning" + (planningParams.size ? "?" + planningParams : "");
  const confirmedDetails = confirmedIntakeDetails(session?.confirmed_values_json, locale);
  const lifecycle = review === "needs_review" || review === "resolved" ? review : outcome || text(call.status);
  const visitTitle = text(visit?.title) || copy("上门记录", "Visit record");

  return <article className={s.shell}>
    <nav className={s.topLine} aria-label={copy("来电导航", "Call navigation")}>
      <Link href={base + "/calls"} className={s.back}><ArrowLeft size={15}/>{copy("所有来电", "All calls")}</Link>
      <span className={s.caseNumber}>{formatDate(call.started_at)}</span>
    </nav>
    <header className={s.titleRow}>
      <h1 className={s.title}>{title}</h1>
      {lifecycle && <span className={s.status} data-tone={lifecycle === "needs_review" ? "warning" : undefined}><span className={s.statusDot}/>{status(lifecycle)}</span>}
    </header>
    <div className={s.layout}>
      <div className={s.mainColumn}>
        <section className={s.summaryPanel} aria-label={copy("来电摘要", "Call summary")}>
          <span className={s.squareIcon} aria-hidden><PhoneCall/></span>
          <div><h2 className={s.evidenceTitle}>{copy("客户来电", "Inbound call")} · {text(contact?.name) || text(call.caller_phone) || copy("未知号码", "Unknown caller")}</h2>
            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed">{summary || copy("暂未收到来电摘要。", "No call summary available yet.")}</p></div>
        </section>
        <section>
          <h2 className={s.sectionTitle}><Workflow/>{copy("受理过程", "Intake activity")}</h2>
          <ol className={s.evidenceList}>
            <Readout title={copy("客户与服务地点", "Customer and service site")} recorded={Boolean(contactId || siteId)} source={copy("来电关联档案", "Call records")}>
              {contactId && recordLink("contact", contactId, contactName)}
              {contactId && siteId && " · "}{siteId && recordLink("service_site", siteId, siteName)}
              {!contactId && !siteId && copy("尚未关联客户或地点。", "No customer or site is linked yet.")}
            </Readout>
            <Readout title={copy("报修信息确认", "Intake confirmation")} recorded={session?.confirmation_state === "confirmed"} source={copy("语音受理会话", "Voice intake session")}>
              {intake.isLoading ? copy("正在读取…", "Loading…") : intake.error ? copy("无法读取受理会话。", "Intake session unavailable.") : status(session?.confirmation_state) || copy("暂未记录确认结果。", "No recorded confirmation yet.")}
              {text(call.primary_intent) && <span> · {text(call.primary_intent)}</span>}
              {confirmedDetails.length > 0 && <details className="mt-2">
                <summary className={s.evidenceLink + " cursor-pointer"}>{copy("查看已确认字段", "View confirmed fields")}</summary>
                <dl className={s.dataList + " mt-2"}>{confirmedDetails.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
              </details>}
            </Readout>
            <Readout title={copy("工单与维修设备", "Work order and equipment")} recorded={Boolean(workId)} source={copy("维修工单", "Work order")}>
              {workId ? recordLink("work_order",workId,text(work?.title) || copy("查看工单", "View work order")) : copy("尚未关联工单。", "No linked work order yet.")}
              {assetId && <> · {recordLink("asset",assetId,equipmentLabel || copy("设备档案", "Equipment record"))}</>}
            </Readout>
          </ol>
        </section>
        <section>
          <h2 className={s.sectionTitle}><Headphones/>{copy("通话记录", "Conversation")}</h2>
          {recording && <audio aria-label={copy("来电录音", "Call recording")} controls preload="none" src={`/api/workspaces/${encodeURIComponent(workspaceId)}/voice-calls/${encodeURIComponent(callId)}/recording`}/>}
          <details className="mt-1 rounded-lg border border-[var(--dispatch-line)] px-3.5 py-2.5">
            <summary className="cursor-pointer text-sm font-medium">{copy("通话文字记录", "Call transcript")}</summary>
            <div className={s.transcript + " mt-3"}>{transcript || copy("暂未收到文字记录。", "No transcript available yet.")}</div>
          </details>
          {!recording && <p className={s.meta + " mt-2"}>{copy("本次来电暂无录音。", "No recording available for this call.")}</p>}
        </section>
      </div>
      <aside className={s.sideColumn}>
        {visitChoices.length > 1 && <section className={s.sideCard}>
          <h2 className={s.sectionTitle}><CalendarDays/>{copy("工单的上门记录", "Work order visits")}</h2>
          <p className={s.meta}>{copy("此工单有多次上门，请选择要查看的安排。", "This work order has multiple visits. Choose the arrangement to review.")}</p>
          <label className="mt-3 block text-sm">
            {copy("选择上门记录", "Choose a visit")}
            <select value={visitId} onChange={event => setVisitSelection({ callId, id: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2 py-2">
              <option value="">{copy("请选择", "Select a visit")}</option>
              {directVisitId && !visitChoices.slice(0, 20).some(row => row.id === directVisitId) && <option value={directVisitId}>{copy("来电直接关联的上门记录", "Visit linked directly to this call")}</option>}
              {visitChoices.slice(0, 20).map(row => <option key={text(row.id)} value={text(row.id)}>{[formatDate(row.scheduled_start), text(row.title), status(row.status)].filter(Boolean).join(" · ")}</option>)}
            </select>
          </label>
          {visitChoices.length > 20 && <p className={s.meta + " mt-2"}>{copy("此处显示最近的 20 次上门。", "Showing the 20 most recent visits.")}</p>}
          {recordLink("work_order", workId, copy("查看工单全部安排", "View all visits on the work order"))}
        </section>}
        {visitId ? <section className={s.sideCard}>
          <h2 className={s.sectionTitle}><CalendarDays/>{copy("上门安排", "Scheduled visit")}</h2>
          {loadingVisit ? <div className="app-skeleton h-20"/> : visitError || !visit ? <p className={s.empty}>{copy("无法读取关联的上门记录。", "The linked visit could not be loaded.")}</p> : <>
            <p className={s.evidenceTitle}>{visitTitle}</p>
            <dl className={s.dataList + " my-4"}>
              <div><dt>{copy("开始", "Starts")}</dt><dd>{formatDate(start) || "—"}</dd></div>
              <div><dt>{copy("结束", "Ends")}</dt><dd>{formatDate(visit.scheduled_end) || "—"}</dd></div>
              <div><dt>{copy("技师", "Technician")}</dt><dd>{techId ? recordLink("technician", techId, text(tech?.name) || copy("技师档案", "Technician record")) : copy("待指派", "Unassigned")}</dd></div>
              <div><dt>{copy("状态", "Status")}</dt><dd>{status(visit.status) || "—"}</dd></div>
              <div><dt>{copy("排期确认", "Schedule confirmation")}</dt><dd>{loadingSchedule ? copy("正在核对…", "Checking…") : scheduleState === "confirmed" ? copy("排期已确认", "Schedule confirmed") : scheduleState === "conflict" ? copy("存在排班冲突，需处理", "Schedule conflict — review required") : copy("尚未核实，请查看调度日历", "Not verified — review in planning")}</dd></div>
            </dl></>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href={planHref} className={s.primaryLink}>{copy("查看调度日历", "Open dispatch calendar")}</Link>
            {recordLink("service_visit", visitId, copy("查看上门记录", "Visit record"))}
          </div>
        </section> : workId && (relatedVisits.isLoading || relatedVisits.error) ? <section className={s.sideCard}>
          <h2 className={s.sectionTitle}><CalendarDays/>{copy("上门安排", "Scheduled visits")}</h2>
          <p className={s.meta}>{relatedVisits.isLoading ? copy("正在读取工单的上门安排…", "Reading the work order’s visits…") : copy("无法读取关联的上门安排，请重试或查看工单。", "Linked visits could not be loaded. Retry or open the work order.")}</p>
          {relatedVisits.error && <button type="button" className={s.relatedLink} onClick={() => void relatedVisits.mutate()}>{copy("重试", "Try again")}</button>}
          {recordLink("work_order", workId, copy("查看工单", "View work order"))}
        </section> : visitChoices.length === 0 ? <DispatchAvailability workspaceId={workspaceId} workOrderId={workId} callId={callId}/> : null}
        <VoiceFollowUpPanel key={callId} workspaceId={workspaceId} callId={callId} workOrderId={workId || null}/>
        <section className={s.sideCard}>
          <h2 className={s.sectionTitle}><FileText/>{copy("来电详情", "Call details")}</h2>
          <dl className={s.dataList}>
            <div><dt>{copy("来电号码", "Caller")}</dt><dd>{text(call.caller_phone) || "—"}</dd></div>
            <div><dt>{copy("通话时长", "Duration")}</dt><dd>{call.duration_seconds != null ? copy(`${call.duration_seconds} 秒`, `${call.duration_seconds} s`) : "—"}</dd></div>
            <div><dt>{copy("通话状态", "Call status")}</dt><dd>{status(call.status) || "—"}</dd></div>
            <div><dt>{copy("审核状态", "Review")}</dt><dd>{status(review) || "—"}</dd></div>
          </dl>
        </section>
      </aside>
    </div>
  </article>;
}
