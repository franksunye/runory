import { acknowledgedFormSigner, type FormBlock } from "@runory/contracts";
import { checklistItemAnswer } from "./mobile-form-answers";

export type FieldRecordOriginalBlock =
  | { kind: "header"; id: string; label: string }
  | { kind: "field"; id: string; key: string; label: string; value: string | number | boolean }
  | { kind: "checklist"; id: string; label: string; items: { id: string; label: string; result: "pass" | "fail" | "na" | null; notes: string }[] }
  | { kind: "evidence"; id: string; label: string; attachments: string[]; imagesOnly: boolean }
  | { kind: "signature"; id: string; label: string; acknowledgmentText: string | null; acknowledged: boolean; enteredName: string | null; timestamp: string | null };

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalid(): never {
  throw new Error("The saved field record contains an unreadable answer.");
}

/** Project the pinned shared Forms contract without rewriting its originals. */
export function projectFieldRecordOriginal(blocks: FormBlock[], answers: Record<string, unknown>): FieldRecordOriginalBlock[] {
  return blocks.flatMap((block): FieldRecordOriginalBlock[] => {
    const label = block.label ?? "";
    switch (block.block_type) {
      case "header": return label ? [{ kind: "header", id: block.id, label }] : [];
      case "field": {
        const key = block.field_key ?? block.id;
        const value = answers[key];
        if (value == null || value === "") return block.required ? invalid() : [];
        if (!["string", "number", "boolean"].includes(typeof value)) return invalid();
        return [{ kind: "field", id: block.id, key, label: label || key, value: value as string | number | boolean }];
      }
      case "checklist": {
        const raw = answers[block.id];
        if (raw != null && !object(raw)) return invalid();
        const values = object(raw) ? raw : {};
        const items = (block.items ?? []).map((item) => {
          const value = values[item.id];
          if (value != null) {
            const result = object(value) ? value.result : value;
            if (result != null && result !== "pass" && result !== "fail" && result !== "na") invalid();
            if (object(value) && value.notes != null && typeof value.notes !== "string") invalid();
          }
          const answer = checklistItemAnswer(value);
          if (item.required && (!answer.result || (answer.result === "na" && !item.pass_fail_na))) invalid();
          return { id: item.id, label: item.label, ...answer };
        });
        return [{ kind: "checklist", id: block.id, label, items }];
      }
      case "evidence": {
        const raw = answers[block.id];
        if (raw != null && !object(raw)) return invalid();
        const attachments = object(raw) ? raw.attachments : undefined;
        if (raw != null && (!Array.isArray(attachments) || attachments.some((id) =>
          typeof id !== "string" || !id.trim() || id === "." || id === ".."))) return invalid();
        if (block.required && new Set((attachments ?? []) as string[]).size < (block.required_count ?? 1)) return invalid();
        return [{ kind: "evidence", id: block.id, label, attachments: [...new Set((attachments ?? []) as string[])], imagesOnly: !!block.accepted_types?.length && block.accepted_types.every((type) => type.startsWith("image/")) }];
      }
      case "signature": {
        const raw = answers[block.id];
        if (raw != null && !object(raw)) return invalid();
        const value = object(raw) ? raw : {};
        if (value.acknowledged != null && typeof value.acknowledged !== "boolean") return invalid();
        const name = value.signedBy ?? value.signerLabel;
        const timestamp = value.timestamp ?? value.signed_at;
        if ((name != null && typeof name !== "string") || (timestamp != null && typeof timestamp !== "string")) return invalid();
        const acknowledged = acknowledgedFormSigner(value) !== null;
        if (block.required && !acknowledged) return invalid();
        return [{ kind: "signature", id: block.id, label, acknowledgmentText: block.acknowledgment_text ?? null,
          acknowledged,
          enteredName: typeof name === "string" && name ? name : null,
          timestamp: typeof timestamp === "string" && timestamp ? timestamp : null }];
      }
    }
  });
}
