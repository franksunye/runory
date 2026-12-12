/** Public explanation of maintained catalog assets, checked against their manifests. */
export const REPAIR_SOLUTION_PATH = "/solutions/repair-job-management";
export const REPAIR_TEMPLATE_PATH = "/templates/repair-work-order";
export const REPAIR_GUIDE_PATH = "/guides/assemble-repair-software-with-ai";

export const REPAIR_EVALUATION_LINKS = {
  releases: "https://github.com/franksunye/runory/releases",
  installation: "https://github.com/franksunye/runory/blob/main/deploy/self-host/AGENT-INSTALL.md",
  assemblyEvidence: "https://github.com/franksunye/runory/blob/c8cbd6c5adf1b926048316f42929bf0601e863a8/apps/cloud/src/lib/agent-first-job.integration.test.ts",
  agentUsage: "https://github.com/franksunye/runory/blob/main/docs/mcp-skill-usage.md",
  template: "https://github.com/franksunye/runory/blob/main/catalog/templates/small-business-field-service/manifest.yaml",
  pack: "https://github.com/franksunye/runory/blob/main/catalog/packs/fsm-pack/manifest.yaml",
  customization: "https://github.com/franksunye/runory/blob/main/docs/architecture/workspace-customization-boundaries.md",
} as const;

export const REPAIR_STARTING_POINT = {
  templateId: "small-business-field-service",
  templateName: "Small Business Field Service",
  templateVersion: "1.0.0",
  packId: "fsm-pack",
  packName: "Field Service Management Pack",
  packVersion: "1.2.0",
  roles: [
    { key: "dispatcher", label: "Dispatcher", purpose: "Create work orders and coordinate assignments and schedules.", permissions: ["work_order.create", "assignment.manage", "schedule.manage"] },
    { key: "field_technician", label: "Field technician", purpose: "Execute assigned visits and submit configured forms.", permissions: ["visit.execute", "forms.submission.submit"] },
    { key: "service_supervisor", label: "Service supervisor", purpose: "Review submitted forms and complete or reopen work orders.", permissions: ["forms.submission.review", "work_order.complete", "work_order.reopen"] },
  ],
  objects: [
    {
      key: "company", moduleId: "runory.company", version: "1.0.0", label: "Customer",
      purpose: "Keep the customer identity and contact details available to the team.",
      fields: [{ key: "name", label: "Customer name" }, { key: "phone", label: "Phone" }],
    },
    {
      key: "service_site", moduleId: "runory.service-site", version: "1.0.0", label: "Service site",
      purpose: "Keep the address and access instructions with the place where work happens.",
      fields: [{ key: "name", label: "Site name" }, { key: "company_id", label: "Customer" }, { key: "address", label: "Address" }, { key: "access_notes", label: "Access notes" }],
    },
    {
      key: "work_order", moduleId: "runory.work-order", version: "1.1.0", label: "Work order",
      purpose: "Describe the repair, its priority and its connection to the customer and site.",
      fields: [{ key: "title", label: "Job title" }, { key: "description", label: "Problem description" }, { key: "priority", label: "Priority" }, { key: "company_id", label: "Customer" }, { key: "service_site_id", label: "Service site" }],
    },
    {
      key: "service_visit", moduleId: "runory.service-visit", version: "1.1.0", label: "Service visit",
      purpose: "Link each appointment and assigned technician back to the work order.",
      fields: [{ key: "work_order_id", label: "Work order" }, { key: "technician_id", label: "Technician" }, { key: "scheduled_start", label: "Start time" }, { key: "scheduled_end", label: "End time" }, { key: "notes", label: "Visit notes" }],
    },
    {
      key: "technician", moduleId: "runory.technician", version: "1.2.0", label: "Technician",
      purpose: "Record the people, skills and service regions used when planning field work.",
      fields: [{ key: "name", label: "Name" }, { key: "skills", label: "Skills" }, { key: "region", label: "Region" }],
    },
  ],
} as const;

export const REPAIR_EVALUATION_BRIEF = `Evaluate Runory for a kitchen sink leak using synthetic records in an authorized test workspace. Check the release, stdio MCP tools and installed capabilities. Preview the official Small Business Field Service template and FSM Pack. Show me what will change, what will be reused, required permissions and blockers. Wait for my approval before making changes.

Link the customer, contact and service address to one repair work order. Use the supported triage and visit actions for an agreed time. Verify the job, assigned technician, visit and reservation. Report a tentative slot as tentative. Keep field evidence, review and completion with the authorized people. Stop and explain missing support or permissions.`;

export const REPAIR_VARIANTS = [
  {
    label: "owner",
    title: "I handle my own repairs",
    brief: "I take the call and do the work. Check for an existing technician profile first. With my approval, link my own account to dispatch without inviting another employee.",
  },
  {
    label: "dispatcher",
    title: "A dispatcher schedules the team",
    brief: "An existing dispatcher schedules a separate field technician. Preview an optional Access notes field as a Workspace Extension. Confirm the preview includes the Work Order form so the field is visible on desktop and mobile. Ask before applying it. Hand scheduling to the dispatcher and verify the assigned technician can read the visit and notes.",
  },
] as const;
