// Explicit completion policy for the gated synthetic Demo. Ordinary Workspaces
// keep their maintained Pack default or their own Forms configuration.
import { TABLES } from "./contracts";
import { queryAll, queryOne } from "./db";
import { createFormBinding, publishFormDefinition } from "./forms";

const FORM_KEY = "demo-service-deliverable";

/** Called only after the Demo's empty-database/lease and identity gates. */
export async function ensureDemoCompletionForm(workspaceId: string, publishedBy: string): Promise<void> {
  let form = await queryOne<{ id: string; active_version_id: string | null }>(
    `SELECT id,active_version_id FROM ${TABLES.formDefinitions} WHERE workspace_id=? AND form_key=?`, [workspaceId, FORM_KEY]);
  if (!form?.active_version_id) {
    const published = await publishFormDefinition(workspaceId, {
      formKey: FORM_KEY, name: "Service completion record", schema: { blocks: [
        { block_type: "field", id: "work", field_key: "work_performed", field_type: "text", label: "Work performed", required: true },
        { block_type: "field", id: "result", field_key: "test_result", field_type: "text", label: "Test result", required: true },
        { block_type: "field", id: "parts", field_key: "parts_used", field_type: "text", label: "Parts used" },
        // A real upload may be added; never invent attachment IDs, image bytes,
        // signatures, or customer acknowledgment to complete sample history.
        { block_type: "evidence", id: "photos", label: "Service photos", required: false, accepted_types: ["image/jpeg", "image/png"] },
      ] },
    }, publishedBy);
    form = { id: published.definitionId, active_version_id: published.versionId };
  }
  await createFormBinding(workspaceId, form.id, {
    usageType: "service_deliverable", usageKey: "service_visit_completion", requirementPolicy: "required",
    timing: { postSubmissionPolicy: "reason_required" },
  });
}

/** Reject competing requirements; never deactivate them or hide them by filtering. */
export async function assertDemoCompletionConfiguration(workspaceId: string) {
  const bindings = await queryAll<{ binding_id: string; form_definition_id: string; form_key: string }>(
    `SELECT b.id AS binding_id,b.form_definition_id,d.form_key FROM ${TABLES.formBindings} b
     JOIN ${TABLES.formDefinitions} d ON d.workspace_id=b.workspace_id AND d.id=b.form_definition_id
     WHERE b.workspace_id=? AND b.usage_type='service_deliverable' AND b.usage_key='service_visit_completion'
       AND b.requirement_policy='required' AND b.active=1 AND d.status='active' AND d.active_version_id IS NOT NULL`, [workspaceId]);
  if (bindings.length !== 1 || bindings[0].form_key !== FORM_KEY) {
    throw new Error("Demo completion configuration does not match the declared fixture");
  }
  return bindings[0];
}

export async function getDemoVisitDeliverable(workspaceId: string, visitId: string) {
  const expected = await assertDemoCompletionConfiguration(workspaceId);
  const items = await queryAll<{
    id: string; status: string; version: number; binding_id: string; form_definition_id: string; form_version_id: string;
  }>(
    `SELECT item.id,item.status,item.version,requirement.binding_id,requirement.form_definition_id,requirement.form_version_id
     FROM ${TABLES.visitExecutionRequirements} requirement
     LEFT JOIN ${TABLES.workItems} item ON item.workspace_id=requirement.workspace_id AND item.step_id=requirement.id
       AND item.subject_id=requirement.visit_id AND item.subject_type='service_visit'
     WHERE requirement.workspace_id=? AND requirement.visit_id=?`, [workspaceId, visitId]);
  if (items.length !== 1 || !items[0].id || items[0].form_definition_id !== expected.form_definition_id
    || items[0].binding_id !== expected.binding_id) {
    throw new Error("Demo Visit requirements do not match the declared fixture");
  }
  // Keep the Visit's immutable form_version_id, not the current active version.
  return items[0];
}
