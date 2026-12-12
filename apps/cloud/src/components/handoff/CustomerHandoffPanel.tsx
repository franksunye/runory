"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { ArrowUpRight, Bot, Camera, Check, CircleCheck, ClipboardList, FileText, LoaderCircle, Pencil, Smartphone } from "lucide-react";
import type { FieldHandoffAction, FieldHandoffSource, FieldHandoffView } from "@runory/platform-core";
import { useI18n } from "@/i18n/locale-provider";
import { notifyWorkspaceDataChanged } from "@/lib/workspace-events";
import { fieldRecordLabel, fieldRecordStatus } from "@/components/forms/field-record-label";
import UserAvatar from "@/components/UserAvatar";
import styles from "./customer-handoff.module.css";

const words = {
  en: {
    loading: "Loading field records…", denied: "Your account does not have access to this handoff.", unavailable: "Customer handoff is unavailable.",
    retry: "Try again", noSource: "Waiting for a field record", archive: "Browse reports for this work order", noSourceDetail: "A submitted completion record from a visit on this work order will appear here.",
    source: "Technician’s field record", select: "Choose a field record", agent: "Authorized Agent", member: "Team member", work: "Work performed", result: "Recorded result", noResult: "No result recorded",
    noWork: "No work description recorded", photos: "Attached evidence", visit: "Open visit", record: "Source record", submitted: "Submitted",
    equipment: "Equipment", customer: "Customer", site: "Service site", workOrder: "Work order", serviceReport: "Service report", preparedBy: "Prepared by",
    report: "Customer report", history: "Handoff activity", draft: "Draft", published: "Published",
    prepare: "Prepare draft", prepared: "Report drafted from the field record", started: "Field record submitted",
    beforeDraft: "Ready to prepare a report", beforeDraftDetail: "The draft uses the work and result recorded in this submission.", waitingDraft: "Waiting for an authorized user or Agent to prepare the report.",
    summary: "Work summary", resolution: "Service result", noResolution: "No result recorded", reportLink: "Open published report",
    approve: "Approve and publish", visible: "Approval makes this version visible to customers with report access.",
    edit: "Edit", save: "Save draft", cancel: "Cancel edit", saved: "Draft saved.", done: "Report published.",
    newDraft: "Draft ready for review.", ownerReview: "Awaiting owner review",
    failed: "Your change could not be completed. Review the record and try again.", stale: "This report has changed. Read the latest version before saving again.",
    compare: "Show latest saved version", compareRefresh: "Load latest version", keep: "Use my text with the latest version", discard: "Discard my edits",
    revision: "Revision", editHint: "Only the customer report changes. The submitted field record stays available alongside it.",
    changed: "Your edits are still here.", pendingRefresh: "Refresh field records", publishedHistory: "Owner approved and published", missingSummary: "Enter a work summary.",
    sourceChanged: "This field revision is no longer available", copyEdits: "You can copy your unsaved text before opening the current field records.", continueReview: "Discard local edits and open current records",
    noNote: "Field note needed", noNoteDetail: "Ask the technician to submit the work performed before preparing a customer report.", permissions: "Your access no longer permits this action.",
  },
  zh: {
    loading: "正在读取现场记录…", denied: "当前账号无权查看客户交接。", unavailable: "暂时无法读取客户交接。",
    retry: "重试", noSource: "等待现场提交", archive: "查看本工单的服务报告", noSourceDetail: "技师提交这张工单的上门完工记录后，便可在这里核对并起草客户报告。",
    source: "技师现场记录", select: "选择现场记录", agent: "获授权的 Agent", member: "团队成员", work: "现场处理", result: "现场结果", noResult: "未记录结果",
    noWork: "未填写现场处理", photos: "随记录提交的附件", visit: "打开上门记录", record: "来源表单", submitted: "已提交",
    equipment: "设备", customer: "客户", site: "服务地点", workOrder: "工单", serviceReport: "服务报告", preparedBy: "起草人",
    report: "客户报告", history: "交接记录", draft: "草稿", published: "已发布",
    prepare: "起草报告", prepared: "已根据现场记录起草报告", started: "已提交现场记录",
    beforeDraft: "可以起草客户报告", beforeDraftDetail: "从这次现场提交的处理内容和结果生成草稿。", waitingDraft: "等待获授权的人员或 Agent 起草报告。",
    summary: "处理摘要", resolution: "维修结果", noResolution: "未记录结果", reportLink: "打开已发布报告",
    approve: "核准并发布", visible: "发布后，拥有报告访问权限的客户可看到此版本。",
    edit: "编辑", save: "保存草稿", cancel: "取消编辑", saved: "草稿已保存。", done: "报告已发布。",
    newDraft: "草稿已生成，可核对后发布。", ownerReview: "等待负责人审核",
    failed: "本次操作未能完成。请核对记录后重试。", stale: "这份报告已经更新，请核对最新版本。",
    compare: "查看最新已保存内容", compareRefresh: "读取最新版本", keep: "在最新版本上继续我的修改", discard: "放弃我的修改",
    revision: "修订", editHint: "在此编辑客户报告，可随时对照旁边的原始现场记录。",
    changed: "你的修改仍保留在编辑框内。", pendingRefresh: "刷新现场记录", publishedHistory: "负责人已核准并发布", missingSummary: "请填写处理摘要。",
    sourceChanged: "这版现场记录已不可用于交接", copyEdits: "打开当前记录前，可以复制你尚未保存的内容。", continueReview: "放弃本地修改并打开当前记录",
    noNote: "等待补充处理记录", noNoteDetail: "请技师补充实际处理内容后，再起草客户报告。", permissions: "当前权限无法执行此操作。",
  },
};

type Labels = typeof words.en;
type Editor = { version: number; summary: string; resolution: string };
type LocalEdits = { submissionId: string; editor: Editor };
type Notice = { kind: "ok" | "error" | "conflict"; text: string };

class RequestFailure extends Error {
  constructor(readonly status: number) {
    super("Customer handoff request failed");
  }
}

async function requestView(url: string, body?: FieldHandoffAction): Promise<FieldHandoffView> {
  const response = await fetch(url, body ? {
    method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body: JSON.stringify(body), cache: "no-store",
  } : { cache: "no-store" });
  if (!response.ok) throw new RequestFailure(response.status);
  const json = await response.json();
  if (!json.success || !json.data) throw new RequestFailure(response.status);
  return json.data;
}

function stamp(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(locale, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function reportDate(value: string, locale: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
}

function ReportText({ summary, resolution, labels }: Pick<Editor, "summary" | "resolution"> & { labels: Labels }) {
  return <dl className={styles.answers}>
    <div><dt>{labels.summary}</dt><dd>{summary || "—"}</dd></div>
    <div><dt>{labels.resolution}</dt><dd className={resolution ? undefined : styles.muted}>{resolution || labels.noResolution}</dd></div>
  </dl>;
}

function SubmittedRecord({ source, workspaceId, locale, labels }: {
  source: FieldHandoffSource; workspaceId: string; locale: string; labels: Labels;
}) {
  const visitHref = `/w/${encodeURIComponent(workspaceId)}/service-visits/${encodeURIComponent(source.visitId)}`;
  const recordedResult = source.resultFieldKey === "system_status_after_service" ? fieldRecordStatus(source.result, locale) : source.result;
  return <section className={styles.source} aria-label={labels.source}>
    <header className={styles.sectionHeading}><Smartphone size={17} aria-hidden/><h2>{labels.source}</h2></header>
    <div className={styles.sourceBody}>
      <div className={styles.sourceHead}>
        <div className={styles.person}>
          {source.submittedBy && <UserAvatar name={source.submittedBy} avatarUrl={source.submittedByAvatarUrl} size="md" />}
          <div><strong>{source.submittedBy || source.visitTitle}</strong><time dateTime={source.submittedAt}>{stamp(source.submittedAt, locale)}</time></div>
        </div>
        <span className={styles.status} data-tone="done"><Check size={12} aria-hidden/>{labels.submitted}</span>
      </div>
      <dl className={styles.sourceFacts}>
        <div><dt>{labels.record}</dt><dd>{fieldRecordLabel(source.formName, locale)} <span className={styles.muted}>· {labels.revision} {source.revision}</span></dd></div>
        <div><dt>{labels.work}</dt><dd>{source.workPerformed || labels.noWork}</dd></div>
        <div><dt>{labels.result}</dt><dd className={recordedResult ? undefined : styles.muted}>{recordedResult || labels.noResult}</dd></div>
      </dl>
      {source.photos.length > 0 && <div className={styles.files}><h3>{labels.photos}</h3>
        <ul>{source.photos.map(photo => <li key={photo.id}>
          <a className={styles.textLink} href={`/api/workspaces/${encodeURIComponent(workspaceId)}/uploads/${encodeURIComponent(photo.id)}`} target="_blank" rel="noreferrer">
            <Camera size={15} aria-hidden/><span>{photo.name}</span><ArrowUpRight size={12} aria-hidden/>
          </a>
        </li>)}</ul>
      </div>}
      <Link className={styles.textLink} href={visitHref}>{source.visitTitle || labels.visit}<ArrowUpRight size={13} aria-hidden/></Link>
    </div>
  </section>;
}

function CustomerReport({ view, source, workspaceId, url, onUpdate, onRefresh, onLocalEdits }: {
  view: FieldHandoffView; source: FieldHandoffSource; workspaceId: string; url: string;
  onUpdate: (next: FieldHandoffView) => Promise<unknown>; onRefresh: () => Promise<unknown>; onLocalEdits: (value: LocalEdits | null) => void;
}) {
  const { locale } = useI18n();
  const labels = words[locale];
  const storedDraft = source.draft;
  // An untouched report copies the field enum. Review, editing and approval
  // must use the same wording; saved or published report text is authoritative.
  const draft = storedDraft?.status === "draft" && storedDraft.version === 1 &&
    source.resultFieldKey === "system_status_after_service" && storedDraft.resolution === source.result
    ? { ...storedDraft, resolution: fieldRecordStatus(source.result, locale) }
    : storedDraft;
  const published = draft?.status === "published";
  const hasWorkNote = Boolean(source.workPerformed.trim());
  const [editor, setEditor] = useState<Editor | null>(null);
  const [editingOriginal, setEditingOriginal] = useState<Editor | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [working, setWorking] = useState(false);
  const running = useRef(false);
  const dirty = Boolean(editor && editingOriginal && (editor.summary !== editingOriginal.summary || editor.resolution !== editingOriginal.resolution));
  const stale = Boolean(editor && draft && (editor.version !== draft.version || published));
  const canSave = Boolean(editor?.summary.trim() && (dirty || editor.resolution !== storedDraft?.resolution));

  useEffect(() => {
    onLocalEdits(dirty && editor ? { submissionId: source.submissionId, editor } : null);
  }, [dirty, editor, source.submissionId, onLocalEdits]);

  function startEdit() {
    if (!draft) return;
    const current = { version: draft.version, summary: draft.summary, resolution: draft.resolution };
    setEditor(current);
    setEditingOriginal(current);
    setNotice(null);
  }
  function endEdit() { setEditor(null); setEditingOriginal(null); }
  async function act(action: FieldHandoffAction) {
    if (running.current) return;
    if (action.action !== "prepare" && !action.summary.trim()) {
      setNotice({ kind: "error", text: labels.missingSummary });
      return;
    }
    running.current = true;
    setWorking(true);
    setNotice(null);
    try {
      const data = await requestView(url, action);
      await onUpdate(data);
      endEdit();
      setNotice({ kind: "ok", text: action.action === "save" ? labels.saved : action.action === "publish" ? labels.done : labels.newDraft });
      if (action.action === "publish") notifyWorkspaceDataChanged();
    } catch (e) {
      const status = e instanceof RequestFailure ? e.status : 0;
      setNotice({ kind: status === 409 ? "conflict" : "error", text: status === 409 ? labels.stale : status === 403 ? labels.permissions : labels.failed });
      if (status === 409 || status === 403) await onRefresh().catch(() => undefined);
    } finally {
      running.current = false;
      setWorking(false);
    }
  }
  const events = [
    { title: labels.started, actor: source.submittedBy, avatarUrl: source.submittedByAvatarUrl, human: true, at: source.submittedAt },
    ...(draft ? [{ title: labels.prepared, actor: draft.preparedByType === "api_key" ? [labels.agent, draft.preparedByName].filter(Boolean).join(" · ") : draft.preparedByName || labels.member,
      avatarUrl: draft.preparedByAvatarUrl, human: draft.preparedByType === "user", at: draft.preparedAt }] : []),
    ...(draft?.publishedAt ? [{ title: labels.publishedHistory, actor: null, avatarUrl: null, human: false, at: draft.publishedAt }] : []),
  ];
  return <div className={styles.review}>
    <section className={styles.activity}>
      <header className={styles.sectionHeading}><ClipboardList size={17} aria-hidden/><h2>{labels.history}</h2></header>
      <ol>{events.map(item => <li key={item.title}><CircleCheck size={15} aria-hidden/><span>{item.title}{item.actor && <small className={styles.actor}>
        {item.human ? <UserAvatar name={item.actor} avatarUrl={item.avatarUrl} size="xs" /> : <Bot size={13} aria-hidden/>}{item.actor}
      </small>}</span><time dateTime={item.at}>{stamp(item.at, locale)}</time></li>)}</ol>
    </section>
    <section className={styles.report} aria-busy={working}>
      <header className={styles.reportHead}>
        <div className={styles.sectionHeading}><FileText size={17} aria-hidden/><h2>{labels.report}</h2>
          {draft && <span className={styles.status} data-tone={published ? "done" : "draft"}>{published ? labels.published : labels.draft}</span>}
        </div>
        {draft && !published && view.canPublish && !editor && <button className={styles.secondary} onClick={startEdit} disabled={working}><Pencil size={14} aria-hidden/>{labels.edit}</button>}
      </header>
      {draft ? <>
        <div className={styles.paper}>
          <div className={styles.paperMeta}><span>{labels.serviceReport}</span><time dateTime={draft.preparedAt}>{reportDate(draft.preparedAt, locale)}</time></div>
          <h3>{view.workOrder.title}</h3>
          {view.workOrder.customer && <p className={styles.customer}><Link href={`/w/${encodeURIComponent(workspaceId)}/companies/${encodeURIComponent(view.workOrder.customer.id)}`}>{view.workOrder.customer.name || labels.customer}</Link></p>}
          {(view.workOrder.number || view.workOrder.asset || view.workOrder.site) && <dl className={styles.context}>
            {view.workOrder.number && <div><dt>{labels.workOrder}</dt><dd>{view.workOrder.number}</dd></div>}
            {view.workOrder.site && <div><dt>{labels.site}</dt><dd><Link href={`/w/${encodeURIComponent(workspaceId)}/service-sites/${encodeURIComponent(view.workOrder.site.id)}`}>{view.workOrder.site.name || labels.site}</Link></dd></div>}
            {view.workOrder.asset && <div><dt>{labels.equipment}</dt><dd><Link href={`/w/${encodeURIComponent(workspaceId)}/assets/${encodeURIComponent(view.workOrder.asset.id)}`}>{view.workOrder.asset.name || labels.equipment}</Link></dd></div>}
          </dl>}
          {editor ? <form id="handoff-edit-form" onSubmit={event => {
            event.preventDefault();
            if (!stale && view.canPublish) void act({ action: "save", submissionId: source.submissionId, expectedVersion: editor.version, summary: editor.summary, resolution: editor.resolution });
          }}>
            <p className={styles.editHint}>{labels.editHint}</p>
            <label>{labels.summary}<textarea required rows={3} value={editor.summary} disabled={working} onChange={event => setEditor({ ...editor, summary: event.target.value })}/></label>
            <label>{labels.resolution}<textarea rows={3} value={editor.resolution} disabled={working} onChange={event => setEditor({ ...editor, resolution: event.target.value })}/></label>
          </form> : <ReportText summary={draft.summary} resolution={draft.resolution} labels={labels}/>}
          <div className={styles.preparedBy}>
            {draft.preparedByType === "user" ? <UserAvatar name={draft.preparedByName || labels.member} avatarUrl={draft.preparedByAvatarUrl} size="sm" /> : <Bot size={20} aria-hidden/>}
            <div><span>{labels.preparedBy}</span><strong>{draft.preparedByType === "api_key" ? [labels.agent, draft.preparedByName].filter(Boolean).join(" · ") : draft.preparedByName || labels.member}</strong></div>
          </div>
        </div>
        {(stale || notice?.kind === "conflict") && editor && <div className={styles.conflict} role="alert">
          <strong>{labels.stale}</strong> {labels.changed}
          <details><summary>{labels.compare}</summary><ReportText summary={draft.summary} resolution={draft.resolution} labels={labels}/></details>
          {!published && view.canPublish && draft.version !== editor.version && <button className={styles.secondary} onClick={() => {
            setEditor({...editor, version: draft.version});
            setEditingOriginal({version: draft.version, summary: draft.summary, resolution: draft.resolution});
            setNotice(null);
          }}>{labels.keep}</button>}
        </div>}
      </> : <div className={styles.emptyDraft}>
        <h3>{hasWorkNote ? labels.beforeDraft : labels.noNote}</h3><p>{!hasWorkNote ? labels.noNoteDetail : view.canPrepare ? labels.beforeDraftDetail : labels.waitingDraft}</p>
      </div>}
      {notice && !(editor && notice.kind === "conflict") && <div role={notice.kind === "ok" ? "status" : "alert"} className={styles.notice} data-error={notice.kind !== "ok"}>
        {notice.text} {notice.kind === "conflict" && <button className={styles.textLink} onClick={() => void onRefresh().catch(() => undefined)}>{labels.compareRefresh}</button>}
      </div>}
      <div className={styles.actions}>
        <div className={styles.actionInfo}>{published ? <><Check size={15} aria-hidden/>{labels.published}</> : draft ? <>
          <span>{labels.ownerReview}</span>{view.canPublish && !editor && <small>{labels.visible}</small>}
        </> : null}</div>
        {editor ? <div className={styles.buttons}>
          <button className={styles.secondary} onClick={() => {endEdit();setNotice(null);}} disabled={working}>{stale ? labels.discard : labels.cancel}</button>
          {!published && view.canPublish && <button className={styles.primary} type="submit" form="handoff-edit-form" disabled={working || stale || !canSave}>{labels.save}</button>}
        </div> : !draft && hasWorkNote && view.canPrepare ?
          <button className={styles.primary} disabled={working} onClick={() => void act({action: "prepare", submissionId: source.submissionId})}>{working && <LoaderCircle size={14} className="animate-spin"/>}{labels.prepare}</button> :
          draft && !published && view.canPublish ? <button className={styles.primary} disabled={working} onClick={() => void act({
            action: "publish", submissionId: source.submissionId, expectedVersion: draft.version, summary: draft.summary, resolution: draft.resolution,
          })}><Check size={15} aria-hidden/>{labels.approve}</button> : published && draft?.reportId &&
          <Link className={styles.textLink} href={`/w/${encodeURIComponent(workspaceId)}/service-reports/${encodeURIComponent(draft.reportId)}`}>{labels.reportLink}<ArrowUpRight size={13} aria-hidden/></Link>}
      </div>
    </section>
  </div>;
}

export default function CustomerHandoffPanel({ workspaceId, workOrderId, onDirtyChange }: {
  workspaceId: string; workOrderId: string; onDirtyChange: (value: boolean) => void;
}) {
  const { locale } = useI18n();
  const labels = words[locale];
  const url = `/api/workspaces/${encodeURIComponent(workspaceId)}/work-orders/${encodeURIComponent(workOrderId)}/handoff`;
  const { data, error, isLoading, mutate } = useSWR<FieldHandoffView, RequestFailure>(url, (key: string) => requestView(key));
  const [selectedId, setSelectedId] = useState("");
  const [localEdits, setLocalEdits] = useState<LocalEdits | null>(null);
  const dirty = Boolean(localEdits);
  useEffect(() => {
    onDirtyChange(dirty);
    if (!dirty) return;
    function beforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ""; }
    window.addEventListener("beforeunload", beforeUnload);
    return () => { window.removeEventListener("beforeunload", beforeUnload); onDirtyChange(false); };
  }, [dirty, onDirtyChange]);

  if (isLoading) return <div role="status" className={styles.state}><LoaderCircle className="animate-spin" size={19}/>{labels.loading}</div>;
  const denied = error?.status === 403 || error?.status === 401;
  if (denied || error?.status === 404 || !data) {
    return <div role="alert" className={styles.state}>{denied ? labels.denied : labels.unavailable}
      {!denied && <button className={styles.secondary} onClick={() => void mutate().catch(() => undefined)}>{labels.retry}</button>}</div>;
  }
  const editedSource = localEdits && data.sources.find(item => item.submissionId === localEdits.submissionId);
  if (localEdits && !editedSource && data.canPublish) return <section className={styles.blank} role="alert">
    <h2>{labels.sourceChanged}</h2><p>{labels.copyEdits}</p>
    <div className={styles.paper}><ReportText summary={localEdits.editor.summary} resolution={localEdits.editor.resolution} labels={labels}/></div>
    <div className={styles.emptyActions}><button className={styles.secondary} onClick={() => setLocalEdits(null)}>{labels.continueReview}</button></div>
  </section>;
  if (!data.sources.length) return <section className={styles.blank}><ClipboardList size={22}/><h2>{labels.noSource}</h2><p>{labels.noSourceDetail}</p>
    <div className={styles.emptyActions}><button className={styles.secondary} onClick={() => void mutate().catch(() => undefined)}>{labels.pendingRefresh}</button>
      <Link className={styles.textLink} href={`/w/${encodeURIComponent(workspaceId)}/service-reports?filter.work_order_id=${encodeURIComponent(workOrderId)}`}>{labels.archive}<ArrowUpRight size={13} aria-hidden/></Link></div></section>;
  const source = editedSource || data.sources.find(item => item.submissionId === selectedId) || data.sources[0];
  return <div className={styles.shell}>
    {error && <div role="alert" className={styles.state}>{labels.unavailable}
      <button className={styles.secondary} onClick={() => void mutate().catch(() => undefined)}>{labels.retry}</button></div>}
    {data.sources.length > 1 && <label className={styles.select}>{labels.select}
      <select value={source.submissionId} disabled={dirty} onChange={event => setSelectedId(event.target.value)}>
        {data.sources.map(item => <option key={item.submissionId} value={item.submissionId}>
          {item.visitTitle} · {fieldRecordLabel(item.formName, locale)} · {labels.revision} {item.revision} · {stamp(item.submittedAt, locale)}
        </option>)}
      </select></label>}
    <div className={styles.columns}>
      <SubmittedRecord source={source} workspaceId={workspaceId} locale={locale} labels={labels}/>
      <CustomerReport key={source.submissionId} source={source} view={data} workspaceId={workspaceId} url={url} onLocalEdits={setLocalEdits}
        onUpdate={next => mutate(next, { revalidate: false })} onRefresh={() => mutate()}/>
    </div>
  </div>;
}
