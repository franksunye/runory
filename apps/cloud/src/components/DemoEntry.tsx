"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarDays, ClipboardCheck, FileCheck2, Loader2, PhoneIncoming, Users } from "lucide-react";
import { apiFetch, apiPost, type ApiResult } from "@/lib/api-fetch";
import { useI18n } from "@/i18n/locale-provider";
import { isDemoDestination } from "@/lib/demo-navigation";
import UserAvatar from "@/components/UserAvatar";

type DemoRole = "owner" | "dispatcher" | "technician" | "viewer";
type DemoMetadata = {
  workspaceName: string;
  workspaceSlug: string;
  roles: Array<{ role: DemoRole; label: string; displayName: string; avatarUrl: string; redirectPath: string }>;
};

const roleCopy = {
  owner: { en: "Owner", zh: "负责人", enDetail: "See what happened on site. Review the technician’s evidence and prepare the customer handoff.", zhDetail: "核对现场工作与技师提交的记录，审核客户交接报告。", enAction: "Review customer handoff", zhAction: "查看客户交接", accent: "bg-violet-50 text-violet-700" },
  dispatcher: { en: "Dispatcher", zh: "调度员", enDetail: "Pick up the next service request. Check the customer, equipment and team schedule.", zhDetail: "处理客户来电，核对客户、设备与团队排班。", enAction: "Open service calls", zhAction: "处理客户来电", accent: "bg-sky-50 text-sky-700" },
  technician: { en: "Technician", zh: "技师", enDetail: "Find your next visit, read the job details and record the work you complete on site.", zhDetail: "查看下一次上门任务，了解维修要求并提交现场工作记录。", enAction: "Open My Work", zhAction: "打开我的工作", accent: "bg-emerald-50 text-emerald-700" },
  viewer: { en: "Viewer", zh: "只读成员", enDetail: "Get to know the customers, their equipment and the service work connected to each account.", zhDetail: "浏览客户、设备和关联的服务记录，了解业务进展。", enAction: "Explore customers", zhAction: "浏览客户", accent: "bg-amber-50 text-amber-800" },
} as const;

const journey = [
  { icon: PhoneIncoming, en: "Call intake", zh: "来电受理" },
  { icon: CalendarDays, en: "Dispatch", zh: "安排上门" },
  { icon: ClipboardCheck, en: "Field work", zh: "现场执行" },
  { icon: FileCheck2, en: "Customer handoff", zh: "客户交接" },
];

export default function DemoEntry() {
  const router = useRouter();
  const { locale, setLocale } = useI18n();
  const zh = locale === "zh";
  const [metadata, setMetadata] = useState<DemoMetadata | null>(null);
  const [error, setError] = useState(false);
  const [entering, setEntering] = useState<DemoRole | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    apiFetch<ApiResult<DemoMetadata>>("/api/demo/session", { cache: "no-store", signal: controller.signal })
      .then(result => {
        if (!result.success) throw new Error("Demo unavailable");
        setMetadata(result.data);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [attempt]);

  async function enter(role: DemoRole) {
    if (!metadata) return;
    setEntering(role);
    setError(false);
    try {
      const result = await apiPost<ApiResult<{ redirectPath: string }>>("/api/demo/session", { role });
      if (!result.success || !isDemoDestination(result.data.redirectPath, metadata.workspaceSlug)) throw new Error("Demo unavailable");
      router.push(result.data.redirectPath);
      router.refresh();
    } catch {
      setError(true);
      setEntering(null);
    }
  }

  return (
    <main className="min-h-[calc(100svh-var(--runory-demo-banner-height,0px))] bg-[#fafaf8] text-slate-950">
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-6 sm:px-10">
        <div className="flex items-center gap-3"><span aria-hidden="true" className="grid size-9 place-items-center rounded-xl bg-slate-950 text-lg font-semibold text-white">R.</span><span className="text-lg font-semibold tracking-tight">Runory</span><span className="hidden border-l border-slate-200 pl-3 text-xs text-slate-500 sm:inline">Product experience</span></div>
        <div role="group" aria-label={zh ? "语言" : "Language"} className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1 text-xs">
          {(["en", "zh"] as const).map(value => <button key={value} type="button" aria-pressed={locale === value} onClick={() => setLocale(value)} className={`rounded-md px-3 py-1.5 ${locale === value ? "bg-slate-900 text-white" : "text-slate-500 hover:bg-slate-50"}`}>{value === "zh" ? "中文" : "EN"}</button>)}
        </div>
      </header>
      <section className="mx-auto max-w-5xl px-5 pb-10 pt-7 sm:px-10 sm:pt-10">
        <p className="text-[11px] font-semibold uppercase tracking-[.15em] text-violet-700">{zh ? "进入团队工作区" : "Step inside the business"}</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-[38px] sm:leading-tight">{metadata?.workspaceName ?? "Acme Service Co."}</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">{zh ? "一家维修服务公司的日常：接下客户需求，安排团队上门，完成维修，再把结果交到客户手中。" : "A service team with customers to look after, visits to coordinate and work to deliver. Choose a person and follow the work from their perspective."}</p>
        <ol aria-label={zh ? "服务流程" : "Service journey"} className="mt-7 grid grid-cols-2 gap-x-5 gap-y-3 border-y border-slate-200/80 py-4 sm:grid-cols-4 sm:gap-3">
          {journey.map(({ icon: Icon, en, zh: label }, index) => <li key={en} className="flex items-center gap-2.5 text-xs text-slate-600"><span className="text-[10px] tabular-nums text-slate-400">0{index + 1}</span><Icon size={15} strokeWidth={1.6} className="shrink-0 text-slate-500" aria-hidden="true" /><span>{zh ? label : en}</span></li>)}
        </ol>
        <div className="mb-4 mt-7 flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">{zh ? "从一个角色开始" : "Meet the team"}</h2><span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400"><Users size={13} aria-hidden="true" />{zh ? "同一个工作区" : "One shared workspace"}</span></div>

        {error && <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"><span>{zh ? "暂时无法进入演示环境，请稍后重试。" : "The Demo is temporarily unavailable. Please try again."}</span><button type="button" onClick={() => { setMetadata(null); setAttempt(value => value + 1); }} className="font-semibold underline underline-offset-4">{zh ? "重试" : "Retry"}</button></div>}

        {!metadata && !error && <p role="status" className="mt-10 flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" />{zh ? "正在准备工作区…" : "Loading workspace…"}</p>}
        {metadata && <div className="grid gap-3 sm:grid-cols-2">
          {metadata.roles.map(({ role, displayName, avatarUrl }) => {
            const copy = roleCopy[role];
            return <button key={role} type="button" onClick={() => enter(role)} disabled={entering !== null} aria-label={zh ? `以${copy.zh}进入` : `Enter as ${copy.en}`} className="group flex min-h-52 flex-col rounded-2xl border border-slate-200/90 bg-white p-5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.02)] transition hover:-translate-y-0.5 hover:border-violet-200 hover:shadow-[0_8px_24px_rgba(15,23,42,0.05)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-600 disabled:translate-y-0 disabled:cursor-wait disabled:opacity-60 motion-reduce:transform-none sm:p-6">
              <div className="flex w-full items-center gap-3"><UserAvatar name={displayName} avatarUrl={avatarUrl} size="lg" /><div className="min-w-0 flex-1"><h3 className="text-sm font-semibold leading-5 text-slate-900">{displayName}</h3><span className={`mt-1 inline-flex rounded-md px-1.5 py-0.5 text-[10px] font-medium ${copy.accent}`}>{zh ? copy.zh : copy.en}</span></div></div>
              <p className="mb-5 mt-4 max-w-sm text-[13px] leading-5 text-slate-500">{zh ? copy.zhDetail : copy.enDetail}</p>
              <span className="mt-auto flex w-full items-center justify-between gap-2 text-xs font-medium text-slate-700 group-hover:text-violet-700"><span>{entering === role ? (zh ? "正在进入…" : "Opening workspace…") : (zh ? copy.zhAction : copy.enAction)}</span>{entering === role ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <ArrowRight size={15} className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-violet-600 motion-reduce:transform-none" aria-hidden="true" />}</span>
            </button>;
          })}
        </div>}
        <p className="mt-5 max-w-2xl text-[11px] leading-5 text-slate-400">{zh ? "虚构公司与合成示例数据。各角色共享同一工作区；请使用示例资料进行体验。" : "A fictional company with sample records. All roles share this workspace, so your changes remain visible when you switch perspectives. Use sample information only."}</p>
      </section>
    </main>
  );
}
