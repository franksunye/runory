"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarDays, Eye, Loader2, ShieldCheck, Wrench } from "lucide-react";
import { apiFetch, apiPost, type ApiResult } from "@/lib/api-fetch";
import { useI18n } from "@/i18n/locale-provider";

type DemoRole = "owner" | "dispatcher" | "technician" | "viewer";
type DemoMetadata = {
  workspaceName: string;
  roles: Array<{ role: DemoRole; label: string; displayName: string }>;
};

const roleCopy = {
  owner: { icon: ShieldCheck, en: "Owner", zh: "负责人", enDetail: "Review service work, inspect field evidence and publish the customer handoff.", zhDetail: "浏览服务全流程、核对现场记录，审核并发布客户交接报告。" },
  dispatcher: { icon: CalendarDays, en: "Dispatcher", zh: "调度员", enDetail: "Review incoming calls, arrange visits and manage requests that need a person.", zhDetail: "处理来电需求、安排上门时间与人员，跟进需要人工处理的事项。" },
  technician: { icon: Wrench, en: "Technician", zh: "技师", enDetail: "Open your assigned visits, record the work and submit field evidence.", zhDetail: "打开指派给自己的现场任务，填写工作结果并提交现场资料。" },
  viewer: { icon: Eye, en: "Viewer", zh: "只读成员", enDetail: "Browse service records and progress with read-only access.", zhDetail: "浏览服务记录与进度，体验只读成员的访问范围。" },
} as const;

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
    setEntering(role);
    setError(false);
    try {
      const result = await apiPost<ApiResult<{ redirectPath: string }>>("/api/demo/session", { role });
      // The server selects the Workspace. Keep navigation on the product's
      // workspace route even if an unexpected response is ever returned.
      if (!result.success || !/^\/w\/[^/?#]+$/.test(result.data.redirectPath)) throw new Error("Demo unavailable");
      router.push(result.data.redirectPath);
      router.refresh();
    } catch {
      setError(true);
      setEntering(null);
    }
  }

  return (
    <main className="min-h-screen bg-[#fafaf8] text-slate-950">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-6 py-6 sm:px-10">
        <span className="text-xl font-semibold tracking-tight">Runory<span className="ml-2 text-sm font-normal text-slate-500">Demo</span></span>
        <div role="group" aria-label={zh ? "语言" : "Language"} className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1 text-xs">
          {(["en", "zh"] as const).map(value => <button key={value} type="button" aria-pressed={locale === value} onClick={() => setLocale(value)} className={`rounded-md px-3 py-1.5 ${locale === value ? "bg-slate-900 text-white" : "text-slate-500 hover:bg-slate-50"}`}>{value === "zh" ? "中文" : "EN"}</button>)}
        </div>
      </header>
      <section className="mx-auto max-w-5xl px-6 pb-16 pt-8 sm:px-10 sm:pt-12">
        <p className="text-xs font-semibold uppercase tracking-[.13em] text-slate-500">{zh ? "产品体验" : "Product experience"}</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">{zh ? "从不同角色，看同一笔服务。" : "One service. Four perspectives."}</h1>
        <p className="mt-4 max-w-2xl text-sm leading-6 text-slate-600">{zh ? "选择一个固定演示角色，进入实际工作台。示例涵盖来电受理、调度、现场执行与客户交接。" : "Choose a Demo role to enter the product workspace. Explore call intake, dispatch, field work and customer handoff."}</p>

        {error && <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"><span>{zh ? "暂时无法进入演示环境，请稍后重试。" : "The Demo is temporarily unavailable. Please try again."}</span><button type="button" onClick={() => { setMetadata(null); setAttempt(value => value + 1); }} className="font-semibold underline underline-offset-4">{zh ? "重试" : "Retry"}</button></div>}

        {!metadata && !error && <p role="status" className="mt-10 flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" />{zh ? "正在准备工作区…" : "Loading workspace…"}</p>}
        {metadata && <div className="mt-8 grid gap-3 sm:grid-cols-2">
          {metadata.roles.map(({ role, displayName }) => {
            const copy = roleCopy[role];
            const Icon = copy.icon;
            return <button key={role} type="button" onClick={() => enter(role)} disabled={entering !== null} aria-label={zh ? `以${copy.zh}进入` : `Enter as ${copy.en}`} className="group flex min-h-44 flex-col rounded-2xl border border-slate-200 bg-white p-5 text-left transition hover:border-slate-400 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-slate-900 disabled:cursor-wait disabled:opacity-60 sm:p-6">
              <div className="flex w-full items-start justify-between gap-3"><Icon size={20} strokeWidth={1.6} className="text-slate-600" aria-hidden="true" />{entering === role ? <Loader2 size={17} className="animate-spin" /> : <ArrowRight size={17} className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-700" aria-hidden="true" />}</div>
              <h2 className="mt-4 text-base font-semibold">{zh ? copy.zh : copy.en}<span className="ml-2 text-xs font-normal text-slate-400">{displayName}</span></h2>
              <p className="mt-2 max-w-sm text-sm leading-6 text-slate-500">{zh ? copy.zhDetail : copy.enDetail}</p>
            </button>;
          })}
        </div>}
        <p className="mt-6 text-xs leading-5 text-slate-500">{zh ? "这里使用合成示例数据。请勿录入真实客户资料；演示内容可能被重置。" : "This workspace uses synthetic sample data. Do not enter real customer information; Demo content may be reset."}</p>
      </section>
    </main>
  );
}
