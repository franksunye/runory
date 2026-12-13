import {
  BusinessError, ERROR_CODES, InvalidInputError, NotFoundError, businessTable, execute, getGovernedFields,
  getRecord, hasBusinessPermission, queryOne, TABLES, requireBusinessPermission, runWithDatabaseTransaction, type RequestContext,
} from "@runory/platform-core";

type Fields = Record<string, unknown>;
const partyFields = ["company_id", "contact_id", "service_site_id"] as const;
const totals = ["subtotal", "discount_total", "tax_total", "grand_total"];

function governed(message: string): never {
  throw new BusinessError(ERROR_CODES.GOVERNED_FIELD_REQUIRES_COMMAND, message);
}

function blank(value: unknown) {
  return value === "" || value === null || value === undefined;
}

// The schema-driven form includes empty controls, explicit defaults and numbers
// as strings. Omit those values so only the installed schema initializes them.
export function sanitizeCommercialCreate(objectKey: string, input: Fields): Fields {
  if (objectKey !== "quote" && objectKey !== "work_order") return input;
  const quote = objectKey === "quote";
  const data = { ...input };
  const protectedFields = [
    ...getGovernedFields(objectKey), "id", "workspace_id", "created_at", "updated_at", "deleted_at", "deleted_by",
    ...(quote ? ["version", "return_reason", "work_order_id"] : ["quote_id"]),
  ];
  for (const key of protectedFields) {
    if (!(key in data) || (quote && key === "currency")) continue;
    const value = data[key];
    const initial = (key === "status" && value === (quote ? "draft" : "new"))
      || (["version", "aggregate_version"].includes(key) && (value === 1 || value === "1"))
      || ((key === "revision_number" || totals.includes(key)) && (value === 0 || value === "0"));
    if (!blank(value) && !initial) governed(`Use a command to set ${objectKey}.${key}.`);
    delete data[key];
  }
  return data;
}

function visibility(ctx: RequestContext) {
  if (!ctx.principal) throw new NotFoundError();
  return { userId: ctx.principal.userId, role: ctx.workspaceRole, organizationRole: ctx.organizationRole };
}

export async function quoteLineParent(
  ctx: RequestContext, workspaceId: string, quoteId: string, permission: "quote_line.create" | "quote_line.update" | "quote_line.delete",
) {
  await requireBusinessPermission(ctx, permission);
  return getRecord(workspaceId, "quote", quoteId, { visibilityScope: visibility(ctx) });
}

// Revalidate submitted references in the same workspace. A Sales creator may
// resolve a contact or site without CRM access only for a visible company.
export async function quotePartyLabels(ctx: RequestContext, workspaceId: string, data: Fields) {
  const scope = visibility(ctx);
  const labels: Fields = {};
  const invalid = () => new InvalidInputError("Select matching, available quote customer records.");
  const companyId = data.company_id;
  if (!blank(companyId)) {
    if (typeof companyId !== "string") throw invalid();
    const company = await getRecord(workspaceId, "company", companyId, { visibilityScope: scope });
    if (!company) throw invalid();
  }
  const scoped = !blank(companyId) && await hasBusinessPermission(ctx, "quote.create")
    && (ctx.principal?.authMethod !== "api_key" || ctx.principal.apiKeyScopes?.includes("records:write"));
  for (const target of ["contact", "service_site"]) {
    const key = `${target}_id`;
    const value = data[key];
    if (blank(value)) continue;
    if (typeof value !== "string") throw invalid();
    const row = await getRecord(workspaceId, target, value, scoped ? {} : { visibilityScope: scope });
    const parentKey = target === "contact" ? "primary_company_id" : "company_id";
    if (!row || (!blank(companyId) && row[parentKey] !== companyId)) throw invalid();
    if (target === "service_site" && (row.status !== "active" ||
      (!blank(data.contact_id) && !blank(row.primary_contact_id) && row.primary_contact_id !== data.contact_id))) throw invalid();
    labels[`${key}_display`] = row.name;
  }
  return labels;
}

// A submitted or accepted quote already carries canonical customer IDs. Check
// those stored references without granting the reviewer CRM directory access.
// A historical site may have no designated primary contact.
export async function validateStoredQuoteParties(workspaceId: string, quote: Fields) {
  for (const target of ["company", "contact", "service_site"]) {
    const id = quote[`${target}_id`];
    if (blank(id)) continue;
    const row = typeof id === "string" && await getRecord(workspaceId, target, id);
    if (!row || (target !== "company" && !blank(quote.company_id)
      && row[target === "contact" ? "primary_company_id" : "company_id"] !== quote.company_id)) {
      throw new InvalidInputError("A quote customer reference is no longer available for this company.");
    }
  }
}

export async function validateDraftCustomer(ctx: RequestContext, workspaceId: string, body: Fields, key?: string) {
  await requireBusinessPermission(ctx, "quote.create");
  // A previously completed command is replayed by the runtime, which rechecks
  // the principal and the exact input. Its customer may since have been removed.
  if (key && await queryOne(
    `SELECT 1 FROM ${TABLES.commandExecutions} WHERE workspace_id=? AND command_id=?
     AND command_type='quote.create_draft' AND actor_id=? AND status='succeeded' AND result_json IS NOT NULL`,
    [workspaceId, key, ctx.principal!.userId],
  )) return;
  await quotePartyLabels(ctx, workspaceId, { company_id: body.companyId, contact_id: body.contactId });
}

function sameValue(left: unknown, right: unknown) {
  return left === right || (blank(left) && blank(right));
}

export async function withCommercialWrite<T>(
  ctx: RequestContext, workspaceId: string, objectKey: string, id: string, before: Fields, data: Fields | undefined,
  write: () => Promise<T>,
): Promise<T> {
  if (objectKey === "work_order") {
    if (data && "quote_id" in data) governed("Use quote conversion to link a Work Order.");
    // The work order form echoes empty nullable controls even on a notes-only edit.
    if (data) {
      for (const key of ["assigned_to", "scheduled_start", "scheduled_end", ...partyFields]) {
        if (key in data && sameValue(data[key], before[key])) delete data[key];
      }
    }
    if (before.source_type === "quote" && (!data || partyFields.some(key => key in data))) {
      governed("A converted Work Order must retain its source customer and conversion link.");
    }
  }
  if (objectKey !== "quote") return write();
  await requireBusinessPermission(ctx, "quote.edit_draft");
  // A transition cannot slip between the draft check and a generic mutation.
  // Bumping the version also invalidates an in-flight submission of the old draft.
  return runWithDatabaseTransaction(async () => {
    const quote = await getRecord(workspaceId, "quote", id, { includeDeleted: true, visibilityScope: visibility(ctx) });
    if (!quote) throw new NotFoundError();
    if (quote.status !== "draft" || quote.aggregate_version !== before.aggregate_version || quote.deleted_at !== before.deleted_at) {
      governed("Only a current draft quote can be changed. Reload the quote or create a revision.");
    }
    if (data) {
      for (const key of ["version", "work_order_id", "return_reason", ...getGovernedFields("quote")]) {
        if (!(key in data)) continue;
        // Generic edit forms echo version and the optional Work Order lookup.
        if ((key === "version" && String(data[key]) === String(quote[key])) ||
            (key === "work_order_id" && blank(data[key]) && blank(quote[key]))) {
          delete data[key];
        } else governed(`Use a command to set quote.${key}.`);
      }
      for (const key of partyFields) {
        if (key in data && sameValue(data[key], quote[key])) delete data[key];
      }
      if (partyFields.some(key => key in data)) {
        await quotePartyLabels(ctx, workspaceId, { ...quote, ...data });
      }
    }
    await execute(`UPDATE ${businessTable("quote")} SET aggregate_version = aggregate_version + 1
      WHERE workspace_id = ? AND id = ? AND status = 'draft'`, [workspaceId, id]);
    const result = await write();
    if (!result) throw new NotFoundError("Quote not found or not deleted.");
    return result;
  });
}
