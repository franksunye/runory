// Only localize labels shipped in the FSM pack. Workspace-authored labels stay intact.
const labels: Record<string, string> = {
  "Service Deliverable Checklist": "上门服务交付单",
  "Pre-Service Checklist": "作业前检查",
  "Pre-Service Safety Checks": "安全检查",
  "Safety gear inspected and worn": "已检查并穿戴防护装备",
  "Work area secured and marked": "已隔离并标示作业区域",
  "Equipment power isolated": "已切断设备电源",
  "Customer notified of work commencement": "已通知客户开始作业",
  "Service Execution": "现场处理",
  "Work Performed": "实际处理",
  "Parts / Materials Used": "所用部件及材料",
  "System Status After Service": "处理后设备状态",
  "Evidence & Sign-off": "现场凭证与签收",
  "Before/After Photos": "处理前后照片",
  "Customer Signature": "客户签收",
  "I confirm that the service described above was performed to my satisfaction.": "我确认上述服务已完成，且对服务感到满意。",
};

const systemStatuses = new Map([
  ["operational", { en: "Operating normally", zh: "运行正常" }],
  ["monitoring", { en: "Continued monitoring", zh: "持续观察" }],
  ["needs_followup", { en: "Follow-up needed", zh: "需要跟进" }],
  ["failed", { en: "Fault persists", zh: "仍有故障" }],
]);

export function fieldRecordStatus(value: string, locale: string): string {
  const status = systemStatuses.get(value);
  return status ? (locale === "zh" ? status.zh : status.en) : value;
}

export function fieldRecordLabel(label: string, locale: string): string {
  if (locale !== "zh") return label;
  return Object.hasOwn(labels, label) ? labels[label] : fieldRecordStatus(label, locale);
}
