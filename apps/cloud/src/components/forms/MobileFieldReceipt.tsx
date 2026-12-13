"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, Check, Clock, Image as ImageIcon, Lock, Paperclip } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { ApiFetchError } from "@/lib/api-fetch";
import { DEVICE_DRAFT_CLEAR_EVENT, DEVICE_DRAFT_IDENTITY_KEY } from "@/lib/mobile-device-draft";
import { lifecycleStateLabel } from "@/lib/record-lifecycle";
import { fieldRecordLabel, fieldRecordStatus, submissionStatusLabel } from "./field-record-label";
import { FieldRecordContext, MobileFieldRecordFrame } from "./MobileFieldRecordFrame";
import { loadVisitFieldReceipt, type VisitFieldReceipt } from "./visit-field-record-data";
import type { FieldRecordOriginalBlock } from "./field-record-original";
import frame from "./mobile-field-record.module.css";
import styles from "./mobile-field-receipt.module.css";

function localTime(timestamp: string, zh: boolean) {
  const date = new Date(timestamp);
  if (!Number.isFinite(+date)) return timestamp;
  const locale = zh ? "zh-CN" : "en-US";
  const day = date.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const zone = new Intl.DateTimeFormat("en-US", { timeZoneName: "shortOffset" }).formatToParts(date)
    .find(part => part.type === "timeZoneName")?.value.replace("GMT", "UTC");
  return `${day} · ${time}${zone ? ` (${zone})` : ""}`;
}

function OriginalBlock({ block, workspaceId }: { block: FieldRecordOriginalBlock; workspaceId: string }) {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const label = fieldRecordLabel(block.label, locale);
  switch (block.kind) {
    case "header":
      return <h3 className={styles.sectionTitle}>{label}</h3>;
    case "field": {
      const value = typeof block.value === "boolean"
        ? (block.value ? (zh ? "是" : "Yes") : (zh ? "否" : "No"))
        : block.key === "system_status_after_service" ? fieldRecordStatus(String(block.value), locale) : String(block.value);
      return <dl className={styles.row}><dt>{label}</dt><dd>{value}</dd></dl>;
    }
    case "checklist":
      return <section className={styles.row}>
        <h3>{label || (zh ? "检查项" : "Checklist")}</h3>
        {block.items.map(item => <dl key={item.id} className={styles.check}>
          <dt>{fieldRecordLabel(item.label, locale)}</dt>
          <dd>{item.result === "pass" ? (zh ? "通过" : "Pass")
            : item.result === "fail" ? (zh ? "未通过" : "Fail")
            : item.result === "na" ? (zh ? "不适用" : "N/A") : (zh ? "未填写" : "No result")}</dd>
          {item.notes && <dd className={styles.notes}>{item.notes}</dd>}
        </dl>)}
      </section>;
    case "signature":
      return <section className={styles.row}>
        <h3>{label || (zh ? "签收" : "Signature")}</h3>
        {block.acknowledgmentText && <p className={styles.notes}>{fieldRecordLabel(block.acknowledgmentText, locale)}</p>}
        <p>{block.acknowledged ? (zh ? "已确认" : "Acknowledged") : (zh ? "未确认" : "Not acknowledged")}</p>
        {block.enteredName && <p>{block.enteredName}</p>}
        {block.acknowledged && block.timestamp && <time dateTime={block.timestamp}>{localTime(block.timestamp, zh)}</time>}
      </section>;
    case "evidence": {
      const Icon = block.imagesOnly ? ImageIcon : Paperclip;
      return <section className={styles.evidence}>
        <Icon size={17} aria-hidden />
        <div>
          <h3>{label || (zh ? "附件" : "Attachments")}</h3>
          {!block.attachments.length && <p>{block.imagesOnly ? (zh ? "未附照片" : "No photos attached") : (zh ? "未附文件" : "No attachments")}</p>}
          {block.attachments.map((id, index) => (
            <a key={id} target="_blank" rel="noreferrer" href={`/api/workspaces/${encodeURIComponent(workspaceId)}/uploads/${encodeURIComponent(id)}`}>
              {zh ? "附件" : "Attachment"} {index + 1}
            </a>
          ))}
        </div>
      </section>;
    }
  }
}

function ReceiptContent({ receipt, workspaceId }: { receipt: VisitFieldReceipt; workspaceId: string }) {
  const { locale, t } = useI18n();
  const zh = locale === "zh";
  const { form, context, original, requirement, submission } = receipt;
  const { status, submitted_at: submittedAt } = submission;
  const delivered = status === "submitted" || status === "accepted";
  const task = requirement.work_item_status;
  const taskLabel = task === "completed" ? t("myWork.statusCompleted")
    : task === "ready" ? t("myWork.statusReady") : task === "active" || task === "claimed" ? t("myWork.statusClaimed")
    : task === "returned" ? submissionStatusLabel(task, locale)
    : task === "cancelled" ? (zh ? "已取消" : "Cancelled") : task || "—";
  const visit = typeof context.visit.status === "string" ? context.visit.status : "";
  return <>
    <FieldRecordContext formName={fieldRecordLabel(form.definition.name, locale)} context={context} />
    <div className={styles.content}>
      <div className={styles.meta}>
        <span className={delivered ? styles.delivered : styles.other}>
          {delivered && <Check size={12} aria-hidden />}{submissionStatusLabel(status, locale)}
        </span>
        <span>{zh ? "修订 " : "Revision "}{submission.revision_number}</span>
      </div>
      {submittedAt && <time className={styles.submittedAt} dateTime={submittedAt}><Clock size={12} aria-hidden />{localTime(submittedAt, zh)}</time>}
      {status === "returned" && submission.return_reason && <section className={styles.reason}>
        <h2>{zh ? "退回原因" : "Return reason"}</h2><p>{submission.return_reason}</p>
      </section>}
      <section className={styles.original} aria-labelledby="original-title">
        <div className={styles.heading}>
          <h2 id="original-title">{zh ? "提交原文" : "Submitted original"}</h2>
          <span><Lock size={11} aria-hidden />{zh ? "只读" : "Read-only"}</span>
        </div>
        {original.map(block => <OriginalBlock key={block.id} block={block} workspaceId={workspaceId} />)}
        {!original.length && <p className={styles.row}>{zh ? "本次未填写选填项。" : "No responses recorded."}</p>}
      </section>
      <section className={styles.states}>
        <dl><div><dt>{zh ? "表单任务" : "Form task"}</dt><dd>{taskLabel}</dd></div>
          <div><dt>{zh ? "上门" : "Visit"}</dt><dd>{visit ? lifecycleStateLabel("service_visit", visit, t) : "—"}</dd></div></dl>
        <p>{zh ? "返回上门详情查看后续操作。" : "Return to the visit to see available actions."}</p>
      </section>
    </div>
  </>;
}

type ReadState = { status: "loading" | "failed" | "denied" } | { status: "ready"; data: VisitFieldReceipt };

export function MobileFieldReceipt({ workspaceId, visitId, submissionId }: {
  workspaceId: string; visitId: string; submissionId: string;
}) {
  const { locale, t } = useI18n();
  const zh = locale === "zh";
  const backHref = `/m/w/${encodeURIComponent(workspaceId)}/visits/${encodeURIComponent(visitId)}`;
  const [state, setState] = useState<ReadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const invalidate = () => {
      controller.abort();
      setState({ status: "denied" });
    };
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === DEVICE_DRAFT_IDENTITY_KEY) invalidate();
    };
    const refresh = () => {
      if (document.visibilityState === "visible" && !signal.aborted) {
        controller.abort();
        setState({ status: "loading" });
        setAttempt(value => value + 1);
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(DEVICE_DRAFT_CLEAR_EVENT, invalidate);
    document.addEventListener("visibilitychange", refresh);
    loadVisitFieldReceipt(workspaceId, visitId, submissionId, { signal }).then(data => {
      if (!signal.aborted) setState({ status: "ready", data });
    }).catch(error => {
      if (!signal.aborted) setState({ status: error instanceof ApiFetchError && [401, 403, 404].includes(error.status) ? "denied" : "failed" });
    });
    return () => {
      controller.abort();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(DEVICE_DRAFT_CLEAR_EVENT, invalidate);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [workspaceId, visitId, submissionId, attempt]);

  return <MobileFieldRecordFrame backHref={backHref}>
    {state.status === "ready" ? <ReceiptContent receipt={state.data} workspaceId={workspaceId} />
      : <div className={styles.message} role="status">
        {state.status === "loading" ? (zh ? "正在读取现场记录…" : "Loading field record…") : <>
          <p>{state.status === "denied" ? (zh ? "记录不可用或当前账号无权查看。" : "This record is unavailable or you no longer have access.")
            : (zh ? "无法读取已提交的原文。" : "The submitted record could not be read.")}</p>
          <button type="button" onClick={() => { setState({ status: "loading" }); setAttempt(value => value + 1); }}>{t("mobile.retry")}</button>
        </>}
      </div>}
    <footer className={frame.dock}>
      <Link className={frame.primaryAction} href={backHref}><ArrowLeft size={17} aria-hidden />{zh ? "返回上门详情" : "Back to Visit"}</Link>
    </footer>
  </MobileFieldRecordFrame>;
}
