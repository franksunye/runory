import { voiceIntakeWriteRestriction } from "./voice-intake-write-policy";

const FINANCIAL_OBJECTS = new Set([
  "invoice",
  "invoice_line",
  "invoice_payment_allocation",
  "payment_request",
  "payment",
  "refund",
  "payment_provider_account",
  "payment_provider_reference",
]);

/** A workspace write grant cannot unlock command-only records. */
export function canMutateDetail(objectKey: string, granted?: boolean) {
  return granted === true && !FINANCIAL_OBJECTS.has(objectKey) && !voiceIntakeWriteRestriction(objectKey);
}
