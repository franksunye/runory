import type { FormBlock } from "@runory/contracts";

export interface ChecklistItemAnswer {
  result: "pass" | "fail" | "na" | null;
  notes: string;
}

export interface SignatureAnswer {
  signerLabel: string;
  acknowledged: boolean;
  timestamp: string;
}

interface EvidenceEntryLike {
  id: string;
  status: string;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Legacy scalar answers and current result/notes objects share one UI shape. */
export function checklistItemAnswer(value: unknown): ChecklistItemAnswer {
  const result = object(value) ? value.result : value;
  return {
    result: result === "pass" || result === "fail" || result === "na" ? result : null,
    notes: object(value) && typeof value.notes === "string" ? value.notes : "",
  };
}

export function uploadedEvidenceCount(files: EvidenceEntryLike[]): number {
  return new Set(files.filter((file) => file.status === "uploaded"
    && typeof file.id === "string" && file.id.trim()).map((file) => file.id)).size;
}

/** UI validation mirrors configured requirements; server commands remain authoritative. */
export function validateMobileFormAnswers(
  blocks: FormBlock[],
  answers: Record<string, unknown>,
  zh = false,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const block of blocks) {
    switch (block.block_type) {
      case "field": {
        const key = block.field_key ?? block.id;
        const value = answers[key];
        if (block.required && (value === undefined || value === null || value === "")) {
          errors[key] = zh ? "此项为必填项" : "This field is required";
        }
        break;
      }
      case "checklist": {
        const blockAnswers = object(answers[block.id]) ? answers[block.id] as Record<string, unknown> : {};
        for (const item of block.items ?? []) {
          const answer = checklistItemAnswer(blockAnswers[item.id]);
          const validResults = item.pass_fail_na ? ["pass", "fail", "na"] : ["pass", "fail"];
          if (item.required && (!answer.result || !validResults.includes(answer.result))) {
            errors[block.id] = zh ? "请完成每个必填检查项" : "Complete every required checklist item";
            break;
          }
          if (item.note_required_on_fail && answer.result === "fail" && !answer.notes.trim()) {
            errors[block.id] = zh ? "未通过的检查项需要填写备注" : "Add notes for the failed checklist item";
            break;
          }
        }
        break;
      }
      case "evidence": {
        const required = block.required ? (block.required_count ?? 1) : 0;
        const files = (answers[block.id] as EvidenceEntryLike[] | undefined) ?? [];
        const pending = files.filter((file) => file.status !== "uploaded");
        if (pending.length) {
          errors[block.id] = pending.some((file) => file.status === "error")
            ? (zh ? "部分附件上传失败，请重试或移除。" : "Retry or remove the attachments that failed to upload.")
            : (zh ? "请等待附件上传完成。" : "Wait for uploads to finish.");
        } else if (uploadedEvidenceCount(files) < required) {
          errors[block.id] = zh ? `请添加至少 ${required} 个不同的文件。` : `Add at least ${required} distinct files.`;
        }
        break;
      }
      case "signature": {
        const signature = answers[block.id] as SignatureAnswer | undefined;
        if (block.required && (!signature || !signature.acknowledged || !signature.signerLabel?.trim())) {
          errors[block.id] = zh ? "请确认并填写签收人姓名" : "Acknowledgment and signer name are required";
        }
        break;
      }
    }
  }
  return errors;
}

/** Convert renderer answers into the shared Forms submission/draft payload. */
export function transformMobileFormAnswers(
  blocks: FormBlock[],
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const block of blocks) {
    switch (block.block_type) {
      case "field": {
        const key = block.field_key ?? block.id;
        out[key] = raw[key];
        break;
      }
      case "checklist": {
        const blockAnswers = raw[block.id];
        if (object(blockAnswers)) {
          const stored: Record<string, ChecklistItemAnswer> = {};
          for (const [itemId, value] of Object.entries(blockAnswers)) {
            const answer = checklistItemAnswer(value);
            // A draft may contain notes before the technician chooses a result.
            if (answer.result !== null || answer.notes !== "") stored[itemId] = answer;
          }
          out[block.id] = stored;
        }
        break;
      }
      case "evidence": {
        const entries = raw[block.id] as EvidenceEntryLike[] | undefined;
        if (entries && entries.length > 0) {
          out[block.id] = {
            attachments: [...new Set(entries.filter((entry) => entry.status === "uploaded").map((entry) => entry.id))],
          };
        }
        break;
      }
      case "signature": {
        const signature = raw[block.id] as SignatureAnswer | undefined;
        if (signature) {
          out[block.id] = {
            acknowledged: signature.acknowledged,
            signedBy: signature.signerLabel,
            timestamp: signature.timestamp,
          };
        }
        break;
      }
    }
  }
  return out;
}

/** Recover server drafts without files, preview URLs, uploads, or mutations. */
export function restoreMobileDraftAnswers(
  blocks: FormBlock[],
  backend: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const block of blocks) {
    switch (block.block_type) {
      case "field": {
        const key = block.field_key ?? block.id;
        if (backend[key] !== undefined) out[key] = backend[key];
        break;
      }
      case "checklist": {
        const blockAnswers = backend[block.id];
        if (object(blockAnswers)) {
          out[block.id] = Object.fromEntries(Object.entries(blockAnswers)
            .map(([itemId, value]) => [itemId, checklistItemAnswer(value)]));
        }
        break;
      }
      case "evidence": {
        const evidence = backend[block.id] as { attachments?: string[] } | undefined;
        if (evidence?.attachments?.length) {
          out[block.id] = evidence.attachments.map((id, index) => ({
            localId: `rec-${index}-${id}`,
            id,
            attachmentId: id,
            status: "uploaded" as const,
            progress: 100,
            previewUrl: "",
          }));
        }
        break;
      }
      case "signature": {
        const signature = backend[block.id] as
          | { acknowledged?: boolean; signedBy?: string; timestamp?: string }
          | undefined;
        if (signature) {
          out[block.id] = {
            signerLabel: signature.signedBy ?? "",
            acknowledged: signature.acknowledged ?? false,
            timestamp: signature.timestamp ?? "",
          };
        }
        break;
      }
    }
  }
  return out;
}
