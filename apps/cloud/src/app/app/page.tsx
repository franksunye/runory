"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/locale-provider";
import { apiFetch } from "@/lib/api-fetch";

type LaunchState = "loading" | "choose" | "signed-out" | "error";

export default function AppResolverPage() {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const [state, setState] = useState<LaunchState>("loading");
  const [run, setRun] = useState(0);
  const customerPath = `/${locale}/access`;

  useEffect(() => {
    const controller = new AbortController();
    const init = { cache: "no-store", credentials: "same-origin", signal: controller.signal } as const;
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    let cancelled = false;
    async function resolve() {
      try {
        const [user, access] = await Promise.all([
          apiFetch<{ success: boolean; data: { authenticated: boolean } }>("/api/auth/me", init),
          fetch("/api/customer-access/context", init),
        ]);
        if (!user.success || typeof user.data?.authenticated !== "boolean") throw new Error();
        const response = await access.json();
        const customer = access.ok && response?.success === true && !!response.data;
        if (!customer && !(access.status === 403 && response?.error?.code === "UNAVAILABLE")) throw new Error();
        if (cancelled) return;
        if (customer && user.data.authenticated) setState("choose");
        else if (customer) window.location.replace(customerPath);
        else if (user.data.authenticated) window.location.replace("/m");
        else setState("signed-out");
      } catch {
        if (!cancelled) setState("error");
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void resolve();
    return () => { cancelled = true; window.clearTimeout(timeout); controller.abort(); };
  }, [run, customerPath]);

  const ready = state === "choose";
  const primary = "flex min-h-12 items-center justify-center rounded-xl bg-indigo-700 px-4 text-sm font-semibold text-white";
  return (
    <main className="grid min-h-dvh place-items-center bg-slate-50 px-5 py-12">
      <div className="w-full max-w-sm space-y-4">
        <p className="text-sm font-bold text-indigo-700">Runory</p>
        {state === "loading" ? <p role="status">{zh ? "正在检查登录状态…" : "Checking your session…"}</p>
          : state === "error" ? <>
            <p role="alert">{zh ? "无法确认登录状态，请检查网络后重试。" : "Couldn’t verify your session. Check your connection and try again."}</p>
            <button className={primary + " w-full"} onClick={() => { setState("loading"); setRun(n => n + 1); }}>{zh ? "重试" : "Retry"}</button>
          </> : <>
            <h1 className="text-2xl font-bold tracking-tight text-slate-950">
              {ready ? (zh ? "选择要打开的页面" : "Where would you like to go?") : (zh ? "欢迎使用 Runory" : "Welcome to Runory")}
            </h1>
            <a href={ready ? "/m" : `/${locale}/login?surface=field`} className={primary}>
              {ready ? (zh ? "现场工作" : "Field work") : (zh ? "登录工作区" : "Sign in to your workspace")}
            </a>
            {ready ? <a href={customerPath} className="flex min-h-12 items-center justify-center rounded-xl border border-slate-300 bg-white text-sm font-semibold">
              {zh ? "客户服务" : "Customer portal"}
            </a> : <p className="text-sm leading-6 text-slate-600">
              {zh ? "客户请打开服务商发来的专属链接。" : "For customer access, open the private link sent by your service provider."}
            </p>}
          </>}
      </div>
    </main>
  );
}
