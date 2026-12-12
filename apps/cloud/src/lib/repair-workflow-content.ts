/** Public explanation of maintained catalog assets, checked against their manifests. */
export const REPAIR_SOLUTION_PATH = "/solutions/repair-job-management";
export const REPAIR_TEMPLATE_PATH = "/templates/repair-work-order";

export const REPAIR_EVALUATION_LINKS = {
  releases: "https://github.com/franksunye/runory/releases",
  installation: "https://github.com/franksunye/runory/blob/main/deploy/self-host/AGENT-INSTALL.md",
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
  packVersion: "1.1.0",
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
      key: "technician", moduleId: "runory.technician", version: "1.1.0", label: "Technician",
      purpose: "Record the people, skills and service regions used when planning field work.",
      fields: [{ key: "name", label: "Name" }, { key: "skills", label: "Skills" }, { key: "region", label: "Region" }],
    },
  ],
} as const;

export const REPAIR_EVALUATION_BRIEF = `I run a small reactive-repair business. Evaluate Runory's official FSM Pack and Small Business Field Service template for this workflow:

1. Record the customer, service address, repair problem and priority.
2. Link a work order to an agreed visit and an authorized technician.
3. Let technicians capture configured field forms and evidence.
4. Keep supervisor review and completion decisions with the authorized person.

Use synthetic data for evaluation. Inspect the selected release, installed capabilities and actual tool schemas. Show me supported configuration changes before applying them. Keep role permissions and required approvals intact, and report anything the selected release cannot do.`;
