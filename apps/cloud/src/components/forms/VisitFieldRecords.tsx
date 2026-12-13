"use client";

import Link from "next/link";
import useSWR from "swr";
import { Check, ClipboardPenLine, FileText } from "lucide-react";
import { hasSubmittedOriginal, type VisitFieldRequirement } from "./visit-field-record-data";
import { useI18n } from "@/i18n/locale-provider";
import { fieldRecordLabel, submissionStatusLabel } from "./field-record-label";

interface VisitAccess {
  workspaceRole: string;
  currentUser: { userId: string };
  accessSummary: { permissions: string[] };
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
  const { data, error, isLoading, mutate } = useSWR<{requirements: VisitFieldRequirement[]}>(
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
            const status = requirement.submission_status;
            const delivered = (status === "submitted" || status === "accepted") && !!requirement.submission_id;
            const correction = status === "draft" && !!requirement.returned_submission_id;
            const original = correction ? requirement.returned_submission_id : hasSubmittedOriginal(status) && requirement.submission_id;
            const draft = status === "draft";
            const stateLabel = correction ? (zh ? "退回待修改" : "Correction needed") : status ? submissionStatusLabel(status, locale) : (zh ? "待填写" : "Not submitted");
            const action = delivered ? (zh ? "完成交付任务" : "Finish delivery task")
              : correction ? (zh ? "修改并重新提交" : "Correct and resubmit")
              : draft ? (zh ? "继续现场记录" : "Continue field record")
              : (zh ? "填写现场记录" : "Fill in field record");
            const canOpen = canWrite && (!correction || requirement.assigned_to_me === true) && status !== "void" && requirement.work_item_status !== "cancelled"
              && (requirement.work_item_status !== "completed" || draft);
            const date = requirement.submitted_at && new Date(requirement.submitted_at);
            const time = original && date && !Number.isNaN(+date) && date.toLocaleString(zh ? "zh-CN" : "en-US", {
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
                {correction && <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                  <strong>{zh ? "退回原因 · " : "Reason · "}</strong>{requirement.return_reason}
                </p>}
                {time && <p className="mt-1 text-xs text-slate-500">{time}{requirement.submission_revision ? ` · v${requirement.submission_revision}` : ""}</p>}
                {original && (
                  <Link href={`/m/w/${encodeURIComponent(workspaceId)}/visits/${encodeURIComponent(visitId)}/records/${encodeURIComponent(original)}`}
                    className="mt-1 flex min-h-11 items-center gap-2 text-sm font-semibold text-indigo-700">
                    <FileText size={16} aria-hidden />{correction ? (zh ? "查看原件" : "View original") : (zh ? "查看记录" : "View record")}
                  </Link>
                )}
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
