// Assignment and scheduling belong to each Service Visit. Work Order
// scalars are retained for older data and cannot represent multiple visits.
const visitFields = ["assigned_to", "scheduled_start", "scheduled_end"];

export function isLegacyDispatchField(objectKey: string, fieldKey: string) {
  return objectKey === "work_order" && visitFields.includes(fieldKey);
}

// Browser-safe presentation metadata. The platform-core guard remains the
// authority that enforces these constraints on the server. Keep this aligned
// with packages/platform-core/src/governed-fields.ts so forms don't offer an
// edit that the command model must reject.
export const GOVERNED_FIELD_KEYS: Record<string, string[]> = {
  quote_line: ["line_total"],
  quote: ["version", "work_order_id", "return_reason", "status", "aggregate_version", "subtotal", "discount_total", "tax_total", "grand_total", "approved_at", "accepted_at", "rejected_reason", "withdrawn_at", "snapshot_hash", "locked_at", "root_quote_id", "previous_version_id", "revision_number", "price_book_id", "currency"],
  work_order: [...visitFields, "quote_id", "status", "aggregate_version", "source_type", "source_id", "source_snapshot_hash", "owner_resource_id", "completed_at", "cancelled_at", "reopened_at", "completion_reason", "cancellation_reason", "reopen_reason"],
  service_visit: ["status", "aggregate_version", "assignment_id", "schedule_entry_id", "outcome", "actual_start", "actual_end"],
  invoice: ["invoice_number", "status", "work_order_id", "quote_id", "company_id", "contact_id", "currency", "total_minor", "amount_paid_minor", "balance_due_minor", "issued_at", "due_at", "paid_at", "voided_at", "source_snapshot_hash", "created_by", "aggregate_version"],
};

// The server supplies the opening state and version. Currency is selected
// when a quote is created and becomes immutable on subsequent edits.
export function createProtectedFields(objectKey: string) {
  if (objectKey === "quote_line") return GOVERNED_FIELD_KEYS.quote_line;
  if (objectKey === "quote") return GOVERNED_FIELD_KEYS.quote.filter(key => key !== "currency");
  if (objectKey === "work_order") return GOVERNED_FIELD_KEYS.work_order;
  return [];
}
