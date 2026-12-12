import { readableOperationalLabel } from "./operational-display";

export interface ActivityDisplayEvent {
  action: string;
  entityType: string;
  actorType: string;
  after?: Record<string, unknown> | null;
  before?: Record<string, unknown> | null;
}

const ACTION_LABELS: Record<string, [string, string]> = {
  "record.create": ["Created a record", "创建记录"],
  "record.update": ["Updated a record", "更新记录"],
  "record.delete": ["Deleted a record", "删除记录"],
  "record.restore": ["Restored a record", "恢复记录"],
  "work_order.triage": ["Triaged a work order", "完成工单分诊"],
  "work_order.create_visit": ["Created a service visit", "创建上门服务"],
  "work_order.block": ["Blocked a work order", "暂停工单"],
  "work_order.unblock": ["Unblocked a work order", "解除工单阻塞"],
  "work_order.start": ["Started a work order", "开始工单"],
  "work_order.complete": ["Completed a work order", "完成工单"],
  "work_order.cancel": ["Cancelled a work order", "取消工单"],
  "work_order.reopen": ["Reopened a work order", "重新打开工单"],
  "visit.start_travel": ["Started travel to a visit", "开始前往服务地点"],
  "visit.arrive": ["Recorded arrival on site", "记录到场"],
  "visit.submit_work": ["Submitted visit work", "提交上门工作记录"],
  "visit.complete": ["Completed a service visit", "完成上门服务"],
  "visit.cancel": ["Cancelled a service visit", "取消上门服务"],
  "quote.create_draft": ["Created a quote draft", "创建报价草稿"],
  "quote.add_line": ["Added a quote item", "添加报价项目"],
  "quote.update_line": ["Updated a quote item", "修改报价项目"],
  "quote.remove_line": ["Removed a quote item", "移除报价项目"],
  "quote.restore_line": ["Restored a quote item", "恢复报价项目"],
  "quote.recalculate": ["Recalculated a quote", "重新计算报价"],
  "quote.create_revision": ["Created a quote revision", "创建报价修订版"],
  "quote.submit_for_approval": ["Submitted a quote for approval", "提交报价审批"],
  "quote.approve": ["Approved a quote", "批准报价"],
  "quote.reject": ["Rejected a quote", "拒绝报价"],
  "quote.return_for_changes": ["Returned a quote for changes", "退回报价修改"],
  "quote.withdraw": ["Withdrew a quote", "撤回报价"],
  "quote.mark_sent": ["Marked a quote as sent", "将报价标记为已发送"],
  "quote.accept": ["Recorded quote acceptance", "记录报价接受"],
  "quote.mark_declined": ["Recorded a declined quote", "记录报价被拒绝"],
  "quote.expire": ["Expired a quote", "使报价到期"],
  "quote.convert_to_work_order": ["Created a work order from a quote", "将报价转为工单"],
  "quote.convert_to_work_order.idempotent": ["Reused the quote’s existing work order", "复用报价已关联的工单"],
  "invoice.issue_from_work_order": ["Issued an invoice from a work order", "根据工单开具账单"],
  "invoice.void": ["Voided an invoice", "作废账单"],
  "field_report.prepare": ["Prepared a customer report", "准备客户报告"],
  "field_report.save": ["Saved a report draft", "保存报告草稿"],
  "field_report.publish": ["Published a customer report", "发布客户报告"],
  "form_submission.save_draft": ["Saved field notes", "保存现场记录草稿"],
  "form_submission.submit": ["Submitted field evidence", "提交现场记录"],
  "form_submission.return": ["Returned field evidence for changes", "退回现场记录"],
  "form_submission.accept": ["Accepted field evidence", "通过现场记录审核"],
  "work_item.claim": ["Claimed a work item", "认领工作项"],
  "work_item.complete": ["Completed a work item", "完成工作项"],
  "work_item.approval_decide": ["Recorded an approval decision", "记录审批决定"],
  "work_item.return": ["Returned work for changes", "退回修改"],
  "work_item.cancel": ["Cancelled a work item", "取消工作项"],
  "workflow.start": ["Started a workflow", "启动工作流"],
  "workflow.transition": ["Advanced a workflow", "推进工作流"],
  "workflow.approve": ["Recorded a workflow approval", "记录工作流审批"],
  "workflow.system_action": ["Ran a workflow action", "执行工作流操作"],
  "module.install": ["Installed a business module", "安装业务模块"],
  "module.upgrade": ["Upgraded a business module", "升级业务模块"],
  "pack.install": ["Installed a business Pack", "安装业务包"],
  "extension.apply": ["Applied a workspace change", "应用工作区变更"],
  "extension.rollback": ["Rolled back a workspace change", "回滚工作区变更"],
  "session.create": ["Started a session", "开始会话"],
  "session.revoke": ["Ended a session", "结束会话"],
  "demo.session.create": ["Opened the demo", "打开演示"],
  "demo.profile.initialize": ["Initialized a demo profile", "初始化演示资料"],
  "quote.document_generated": ["Generated a quote document", "生成报价文件"],
  "customer_access.issue": ["Granted customer document access", "授权客户查看文件"],
  "attachment.upload": ["Uploaded an attachment", "上传附件"],
  "attachment.download": ["Downloaded an attachment", "下载附件"],
};

const ENTITY_LABELS: Record<string, [string, string]> = {
  company: ["Customer", "客户"], contact: ["Contact", "联系人"],
  work_order: ["Work order", "工单"], service_visit: ["Service visit", "上门服务"], visit: ["Service visit", "上门服务"],
  service_site: ["Service site", "服务地点"], asset: ["Equipment", "设备"],
  technician: ["Technician", "技术员"], quote: ["Quote", "报价"], quote_line: ["Quote item", "报价项目"],
  invoice: ["Invoice", "账单"], deal: ["Opportunity", "商机"], task: ["Service task", "服务任务"],
  product_service: ["Product or service", "产品或服务"], price_book: ["Price book", "价目表"],
  voice_call: ["Service call", "服务来电"], voice_follow_up: ["Call follow-up", "来电跟进"],
  form_submission: ["Field submission", "现场提交"], field_report: ["Customer report", "客户报告"],
  workflow_instance: ["Workflow", "工作流"], workflow_definition: ["Workflow", "工作流"],
  work_item: ["Work item", "工作项"], record: ["Record", "记录"],
  workspace: ["Workspace", "工作区"], user: ["Member", "成员"], session: ["Session", "会话"],
};

function humanize(value: string): string {
  const words = value.replace(/[._-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Activity";
}

function snapshotLabel(snapshot?: Record<string, unknown> | null): string | null {
  if (!snapshot) return null;
  const data = snapshot.data && typeof snapshot.data === "object" && !Array.isArray(snapshot.data)
    ? snapshot.data as Record<string, unknown> : snapshot;
  for (const key of ["title", "name", "work_order_number", "quote_number", "invoice_number", "number"]) {
    const label = readableOperationalLabel(data[key]);
    if (label) return label;
  }
  return null;
}

/** Only formats recorded facts; it never infers an Agent, a payment, or success. */
export function activityPresentation(event: ActivityDisplayEvent, locale: string) {
  const language = locale === "zh" ? 1 : 0;
  const action = ACTION_LABELS[event.action]?.[language] ?? humanize(event.action);
  const entity = ENTITY_LABELS[event.entityType]?.[language] ?? humanize(event.entityType);
  const record = snapshotLabel(event.after) ?? snapshotLabel(event.before);
  const actors: Record<string, [string, string]> = {
    user: ["Member", "成员"], agent: ["Agent", "Agent"], system: ["System", "系统"],
    api_key: ["API client", "API 客户端"], customer: ["Customer", "客户"],
  };
  const actor = actors[event.actorType]?.[language] ?? (language ? "未记录执行者" : "Actor not recorded");
  return { action, entity, record, actor, context: record ? `${entity} · ${record}` : entity };
}
