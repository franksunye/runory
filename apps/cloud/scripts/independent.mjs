// Public-preview client for one empty, disposable workspace. The operator starts
// a separate scoped stdio client for each approved phase. No environment access.
import { createHash } from 'node:crypto';

const template = { id: 'small-business-field-service', version: '1.0.0' };
const pack = { id: 'fsm-pack', version: '1.2.0' };
// Locked against the public catalog.json belonging to preview 636149ae.
const dependencies = {
  'runory.company': '1.0.0', 'runory.contact': '2.0.0', 'runory.task': '2.0.0',
  'runory.service-site': '1.0.0', 'runory.asset': '1.0.0', 'runory.technician': '1.2.0',
  'runory.work-order': '1.1.0', 'runory.service-visit': '1.1.0',
  'runory.service-report': '1.0.0', 'runory.payment': '0.2.0', 'runory.invoice': '1.0.0'
};
const start = '2030-08-20T10:00:00.000Z', end = '2030-08-20T11:00:00.000Z';
const customer = 'Hazel Apartments', job = 'Repair leaking kitchen tap at Hazel Apartments';
const required = [
  'workspace.capabilities', 'pack.list', 'starter.plan', 'starter.apply', 'starter.readiness',
  'object.inspect', 'technician.create_dispatchable', 'record.list', 'record.get', 'record.create',
  'record.commands', 'work_order.triage', 'work_order.create_visit'
];
function check(ok, code) {
  if (!ok) throw new Error('mcpcheck_' + code);
}
const id = value => typeof value === 'string' && value.length > 0;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const matches = (value, wanted) => value?.id === wanted.id && value?.version === wanted.version;
const asList = x => Array.isArray(x) ? x : x?.records ?? x?.items ?? x?.rows ?? x?.data;
function checkWorkspace(value, workspaceId) {
  const scope = value?.workspaceId ?? value?.workspace_id ?? value?.workspace?.id;
  check(scope == null || scope === workspaceId, 'wrong_workspace');
}
function fields(schema) {
  const definitions = schema.fields ?? schema.object?.fields ?? schema.fieldDefinitions ?? schema.object?.fieldDefinitions;
  if (Array.isArray(definitions)) return definitions.map(f => typeof f === 'string' ? f : f.key ?? f.fieldKey ?? f.slug ?? f.name);
  return Object.keys(definitions ?? {});
}
async function bounded(invoke, stage) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(invoke),
      new Promise((_, reject) => { timer = setTimeout(reject, 30000); })
    ]);
  } catch {
    throw new Error('mcpcheck_call_' + stage);
  } finally {
    clearTimeout(timer);
  }
}
async function inspectTools(client) {
  const available = new Map();
  let cursor;
  do {
    const page = await bounded(() => client.listTools(cursor ? {cursor} : undefined), 'list_tools');
    for (const tool of page.tools) available.set(tool.name, tool);
    cursor = page.nextCursor;
    check(available.size < 500, 'too_many_tools');
  } while (cursor);
  check(required.every(name => available.has(name)), 'missing_public_tool');
  const spec = available.get('starter.apply').inputSchema.properties;
  check(spec.id.const === template.id && spec.version.const === template.version, 'incompatible_starter');
  return available.size;
}
async function preview(invoke, workspaceId) {
  await invoke('workspace.capabilities');
  await invoke('pack.list');
  const p = await invoke('starter.plan');
  check(p.workspaceId === workspaceId && p.canApply === true, 'ineligible_workspace');
  check(matches(p.template, template) && matches(p.pack, pack), 'unexpected_starter');
  check(p.pack.includeDemoData === false && !p.blockers?.length, 'examples_or_blockers');
  check(Array.isArray(p.modules) && p.modules.length === Object.keys(dependencies).length, 'dependency_count');
  const modules = p.modules.map(m => {
    const name = m.moduleId ?? m.moduleKey ?? m.id ?? m.key;
    const version = m.version ?? m.targetVersion ?? m.moduleVersion;
    check(Object.hasOwn(dependencies, name) && dependencies[name] === version, 'dependency_version');
    check(['install', 'reuse'].includes(m.action), 'dependency_change');
    return {id:name, version, action:m.action};
  }).sort((a,b) => a.id.localeCompare(b.id));
  check(new Set(modules.map(m => m.id)).size === modules.length, 'duplicate_dependency');
  return {workspace:hash(workspaceId), template, pack, modules, includeDemoData:false, blockers:0,
    grants:['workspace:read','extensions:manage']};
}
async function install(invoke, workspaceId, plan) {
  const current = await preview(invoke, workspaceId);
  check(plan && current.workspace === plan.workspace && hash(current.modules) === hash(plan.modules) &&
    matches(plan.template, template) && matches(plan.pack, pack) && plan.includeDemoData === false, 'plan_changed');
  await invoke('starter.apply', {id: plan.template.id, version: plan.template.version});
  const state = await invoke('starter.readiness');
  check(state.configured === true, 'starter_not_configured');
  const caps = await invoke('workspace.capabilities');
  check(JSON.stringify(caps).includes(pack.id), 'fsm_missing');
  return {configured:true, ready:state.ready === true, pack:pack.id, version:pack.version};
}

async function book(invoke, ownerId, workspaceId) {
  check(id(ownerId), 'owner_required');
  const commandKey = op => 'hazel-' + op + '-' + hash([workspaceId, ownerId, job, start, end]).slice(0, 24);
  const list = async objectKey => {
    const response = await invoke('record.list', {objectKey, limit: 10, offset: 0});
    const rows = asList(response);
    check(Array.isArray(rows) && rows.length <= 1 && (response.total == null || response.total === rows.length),
      'unexpected_rows_' + objectKey);
    rows.forEach(row => checkWorkspace(row, workspaceId));
    return rows;
  };
  const get = async (objectKey, recordId) => {
    check(id(recordId), 'missing_id_' + objectKey);
    const row = await invoke('record.get', {objectKey, recordId});
    check(row.id === recordId, 'readback_id_' + objectKey);
    return row;
  };
  const before = await invoke('starter.readiness');
  check(before.configured === true && Array.isArray(before.mappings), 'unconfigured');
  check(before.mappings.length === 0 || (before.mappings.length === 1 && before.mappings[0].self === true), 'unexpected_technician');
  const schemas = {};
  for (const objectKey of ['company', 'service_site', 'work_order', 'service_visit']) {
    const schema = await invoke('object.inspect', {objectKey});
    schemas[objectKey] = fields(schema);
  }
  // This trial may never create a second visit, even if a previous session lost its reply.
  check(!(await list('service_visit')).length, 'visit_already_exists');
  const prior = {};
  for (const objectKey of ['company','service_site','work_order']) {
    const [row] = await list(objectKey);
    if (row) prior[objectKey] = await get(objectKey, row.id);
  }
  check(!prior.company || prior.company.name === customer, 'other_company');
  check(!prior.service_site || (prior.company && prior.service_site.company_id === prior.company.id &&
    prior.service_site.name === customer), 'other_site');
  check(!prior.work_order || (prior.service_site && prior.work_order.title === job &&
    prior.work_order.company_id === prior.company.id && prior.work_order.service_site_id === prior.service_site.id),
    'other_order');

  let technicianId = before.mappings[0]?.id;
  if (before.mappings.length === 0) {
    const created = await invoke('technician.create_dispatchable', {
      idempotencyKey:commandKey('owner'), userId:ownerId
    });
    technicianId = created.aggregate?.id;
  }
  const state = await invoke('starter.readiness');
  check(state.ready === true && state.mappings?.length === 1 && state.mappings[0].self === true &&
    id(technicianId) && state.mappings[0].id === technicianId, 'owner_mapping');
  const ensure = async (objectKey, data) => {
    const known = schemas[objectKey];
    if (known.length) check(Object.keys(data).every(k => known.includes(k)), 'schema_' + objectKey);
    // Generic record.create is not a command. Never repeat it blindly on timeout.
    if (!prior[objectKey]) await invoke('record.create', {objectKey, data:JSON.stringify(data)});
    const [only] = await list(objectKey);
    const row = await get(objectKey, only?.id);
    if (prior[objectKey]) check(row.id === prior[objectKey].id, 'changed_' + objectKey);
    check(Object.entries(data).every(([k,v]) => row[k] === v), 'persisted_' + objectKey);
    return row;
  };
  const company = await ensure('company', {name:customer});
  const site = await ensure('service_site', {name:customer, company_id:company.id, address:'38 Example Lane, Unit 2'});
  const order = await ensure('work_order', {
    title:job, source:'manual', priority:'high', company_id:company.id, service_site_id:site.id
  });
  const workOrderId = order.id;
  const expectCommand = async (row, command) => {
    check(Number.isSafeInteger(row.aggregate_version) && row.aggregate_version > 0, 'order_version');
    const surface = await invoke('record.commands', {objectKey:'work_order', recordId:workOrderId});
    const canonical = x => String(x).toLowerCase().replace(/[^a-z]/g, '');
    check(surface.commands?.some(c => canonical(c.key).endsWith(canonical(command)) &&
      c.available !== false && c.enabled !== false), 'unavailable_' + command);
  };
  await expectCommand(order, 'triage');
  await invoke('work_order.triage', {workOrderId, expectedVersion:order.aggregate_version,
    priority:'high', companyId:company.id, idempotencyKey:commandKey('triage')});
  const triaged = await get('work_order', workOrderId);
  check(triaged.aggregate_version > order.aggregate_version, 'triage_version');
  await expectCommand(triaged, 'create_visit');
  const inputs = Object.freeze({workOrderId, expectedVersion:triaged.aggregate_version,
    technicianId, scheduledStart:start, scheduledEnd:end, title:job, idempotencyKey:commandKey('visit')});
  const dispatch = async () => {
    const result = await invoke('work_order.create_visit', inputs);
    const read = result.readBack, slot = read?.schedule;
    check(read?.status === 'verified' && read.workOrder?.id === workOrderId && id(read.visit?.id),
      'visit_unverified');
    check(id(slot?.id) && slot.status === 'confirmed' && slot.conflictState === 'none', 'reservation_unconfirmed');
    return {workOrderId, visitId:read.visit.id, reservationId:slot.id};
  };
  const booked = await dispatch();
  const replay = await dispatch();
  check(booked.visitId === replay.visitId && booked.reservationId === replay.reservationId, 'replay_changed');
  const visit = await get('service_visit', booked.visitId);
  const latest = await get('work_order', workOrderId);
  check(latest.company_id === company.id && latest.service_site_id === site.id, 'order_links');
  check((visit.work_order_id ?? visit.workOrderId) === workOrderId, 'visit_order');
  check((visit.technician_id ?? visit.assigned_technician_id ?? visit.technicianId) === technicianId,
    'visit_technician');
  check(Date.parse(visit.scheduled_start ?? visit.scheduledStart) === Date.parse(start) &&
    Date.parse(visit.scheduled_end ?? visit.scheduledEnd) === Date.parse(end), 'visit_window');
  const reservationId = visit.reservation_id ?? visit.schedule_reservation_id ?? visit.reservationId;
  check(reservationId == null || reservationId === booked.reservationId, 'reservation_link');
  for (const [objectKey, expected] of Object.entries({
    company:company.id, service_site:site.id, work_order:workOrderId, service_visit:booked.visitId
  })) {
    const [row] = await list(objectKey);
    check(row?.id === expected, 'duplicate_check_' + objectKey);
  }
  return booked;
}

export async function run({phase, call, client, ownerId, workspaceId, plan}) {
  check(id(workspaceId), 'workspace_required');
  check(['discovery','setup','book'].includes(phase), 'phase');
  const invoke = async (name, args = {}) => {
    const stage = name.replaceAll('.', '_');
    const result = await bounded(() => call(name, {workspaceId, ...args}), stage);
    check(result != null && result.isError !== true, 'result_' + stage);
    checkWorkspace(result, workspaceId);
    return result;
  };
  if (phase === 'discovery') {
    const toolCount = await inspectTools(client);
    return {...await preview(invoke, workspaceId), toolCount};
  }
  if (phase === 'setup') return install(invoke, workspaceId, plan);
  return book(invoke, ownerId, workspaceId);
}
