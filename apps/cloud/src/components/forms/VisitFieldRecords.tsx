"use client";

import Link from "next/link";
import useSWR from "swr";
import { Check, ClipboardPenLine, FileText, Paperclip } from "lucide-react";
import type { FormBlock } from "@runory/contracts";
import { useI18n } from "@/i18n/locale-provider";
import { fieldRecordLabel } from "./field-record-label";

interface Requirement {
  id: string;
  label: string;
  form_key: string;
  form_version_id: string;
  work_item_id: string | null;
  work_item_status: string | null;
  submission_id: string | null;
  submission_status: string | null;
  submission_revision: number | null;
  submitted_at: string | null;
}

interface Submission {
  id: string;
  subject_type: string | null;
  subject_id: string | null;
  form_version_id: string;
  answers_json: string;
  status: string;
}

interface VisitAccess {
  workspaceRole: string;
  currentUser: { userId: string };
  accessSummary: { permissions: string[] };
}

function submitted(status: string | null) {
  return status === "submitted" || status === "accepted";
}

function receiptValues(blocks: FormBlock[], answers: Record<string, unknown>, locale: string) {
  const rows: { key: string; label: string; text: string }[] = [];
  const attachments = new Set<string>();
  for (const block of blocks) {
    if (block.block_type === "evidence") {
      const record = answers[block.id] as { attachments?: unknown } | null;
      if (Array.isArray(record?.attachments)) {
        for (const id of record.attachments) {
          if (typeof id === "string" && id) attachments.add(id);
        }
      }
    }
    if (block.block_type !== "field") continue;
    const key = block.field_key || block.id;
    const value = answers[key];
    if (value == null || value === "" || typeof value === "object") continue;
    let text = String(value);
    if (typeof value === "boolean") {
      text = value ? (locale === "zh" ? "是" : "Yes") : (locale === "zh" ? "否" : "No");
    } else if (key === "system_status_after_service") {
      text = fieldRecordLabel(text, locale);
    }
    rows.push({ key, label: fieldRecordLabel(block.label ?? key, locale), text });
  }
  return { rows, attachments: [...attachments] };
}

function FieldReceipt({ api, visitId, requirement }: { api: string; visitId: string; requirement: Requirement }) {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const { data: source, error: sourceError, mutate: reloadSource } = useSWR<Submission>(
    `${api}/forms/submissions/${encodeURIComponent(requirement.submission_id!)}`,
  );
  const { data: form, error: formError, mutate: reloadSchema } = useSWR<{ schema: { blocks: FormBlock[] } }>(
    `${api}/forms/definitions/${encodeURIComponent(requirement.form_key)}?versionId=${encodeURIComponent(requirement.form_version_id)}`,
  );
  const matchesVisit = source?.id === requirement.submission_id && source?.subject_type === "service_visit"
    && source.subject_id === visitId && source.form_version_id === requirement.form_version_id && submitted(source.status);
  let answers: Record<string, unknown> | null = null;
  if (source && matchesVisit) {
    try {
      const parsed = JSON.parse(source.answers_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) answers = parsed;
    } catch {
      // A malformed historical record must not look like an empty submission.
    }
  }
  if (sourceError || formError || (source && !answers)) {
    return (
      <div role="status" className="mt-3 text-sm text-slate-600">
        {zh ? "无法读取已提交的原文。" : "The submitted record could not be read."}{" "}
        <button type="button" className="font-medium text-indigo-700 underline" onClick={() => { void reloadSource(); void reloadSchema(); }}>
          {zh ? "重试" : "Retry"}
        </button>
      </div>
    );
  }
  if (!form || !answers) {
    return <p aria-live="polite" className="mt-3 text-sm text-slate-500">{zh ? "正在读取现场记录…" : "Loading field record…"}</p>;
  }

  const { rows, attachments } = receiptValues(form.schema.blocks, answers, locale);
  return (
    <div className="mt-3 space-y-3 border-t border-slate-200 pt-3">
      {rows.length > 0 && (
        <dl className="space-y-2">
          {rows.map((row) => (
            <div key={row.key}>
              <dt className="text-xs font-medium text-slate-500">{row.label}</dt>
              <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-slate-900">{row.text}</dd>
            </div>
          ))}
        </dl>
      )}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachments.map((id, index) => (
            <a key={id} href={`${api}/uploads/${encodeURIComponent(id)}`} target="_blank" rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-indigo-100 bg-white px-3 text-sm text-indigo-700">
              <Paperclip size={14} aria-hidden/>{zh ? "现场附件" : "Attachment"} {index + 1}
            </a>
          ))}
        </div>
      )}
      {!rows.length && !attachments.length && (
        <p className="text-sm text-slate-500">{zh ? "本次提交不含文字字段或附件。" : "This submission contains no field values or attachments."}</p>
      )}
    </div>
  );
}

export function VisitFieldRecords({ workspaceId, visitId, technicianUserId }: {
  workspaceId: string; visitId: string; technicianUserId: string;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const api = `/api/workspaces/${encodeURIComponent(workspaceId)}`;
  const { data: access } = useSWR<VisitAccess>(api);
  const permissions = access?.accessSummary?.permissions ?? [];
  const assigned = technicianUserId === access?.currentUser?.userId;
  const canWrite = access?.workspaceRole !== "viewer" && (permissions.includes("*")
    || (assigned && permissions.includes("forms.submission.submit") && permissions.includes("visit.execute")));
  const { data, error, isLoading, mutate } = useSWR<{requirements: Requirement[]}>(
    `${api}/service-visits/${encodeURIComponent(visitId)}/execution`,
  );

  return (
    <section id="field-record" aria-labelledby="field-record-title" className="scroll-mt-20 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <header className="flex items-center gap-2.5">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-50 text-indigo-700">
          <ClipboardPenLine size={17} aria-hidden />
        </span>
        <h2 id="field-record-title" className="text-base font-semibold text-slate-900">{zh ? "现场记录" : "Field record"}</h2>
      </header>
      {isLoading && <p className="mt-3 text-sm text-slate-500" aria-live="polite">{zh ? "正在读取上门表单…" : "Loading visit forms…"}</p>}
      {error && (
        <div className="mt-3 text-sm text-slate-600">
          {zh ? "无法读取现场表单。" : "Visit forms could not be loaded."}{" "}
          <button type="button" onClick={() => void mutate()} className="text-indigo-700 underline">{zh ? "重试" : "Retry"}</button>
        </div>
      )}
      {data && !error && data.requirements.length === 0 && (
        <p className="mt-3 text-sm leading-6 text-slate-500">{zh ? "本次上门未分派现场表单。" : "No field form was assigned to this visit."}</p>
      )}
      {data && !error && data.requirements.length > 0 && (
        <ul className="mt-3 space-y-3">
          {data.requirements.map((requirement) => {
            const delivered = submitted(requirement.submission_status) && !!requirement.submission_id;
            const draft = requirement.submission_status === "draft";
            let stateLabel = zh ? "待填写" : "Not submitted";
            let action = zh ? "填写现场记录" : "Fill in field record";
            if (delivered) {
              stateLabel = zh ? "已提交" : "Submitted";
              action = zh ? "完成交付任务" : "Finish delivery task";
            } else if (draft) {
              stateLabel = zh ? "草稿" : "Draft";
              action = zh ? "继续现场记录" : "Continue field record";
            } else if (requirement.submission_status === "returned") {
              stateLabel = zh ? "已退回" : "Returned";
            }
            const canOpen = canWrite && requirement.work_item_status !== "cancelled" && (requirement.work_item_status !== "completed" || draft);
            const date = requirement.submitted_at && new Date(requirement.submitted_at);
            const time = delivered && date && !Number.isNaN(+date) && date.toLocaleString(zh ? "zh-CN" : "en-US", {
              month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
            });
            return (
              <li key={requirement.id} className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="break-words text-sm font-semibold text-slate-900">{fieldRecordLabel(requirement.label, locale)}</h3>
                  <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${delivered ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                    {delivered && <Check size={12} aria-hidden />}{stateLabel}
                  </span>
                </div>
                {time && <p className="mt-1 text-xs text-slate-500">{time}{requirement.submission_revision ? ` · v${requirement.submission_revision}` : ""}</p>}
                {delivered && <FieldReceipt api={api} visitId={visitId} requirement={requirement} />}
                {canOpen && requirement.work_item_id && (
                  <Link href={`/m/w/${encodeURIComponent(workspaceId)}/work/${encodeURIComponent(requirement.work_item_id)}/form`}
                    className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-indigo-700 px-4 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-indigo-600">
                    <FileText size={15} aria-hidden />{action}
                  </Link>
                )}
                {!requirement.work_item_id && !delivered && (
                  <p className="mt-2 text-xs text-amber-800">{zh ? "请联系调度员分派此表单。" : "Contact dispatch to assign this form."}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
