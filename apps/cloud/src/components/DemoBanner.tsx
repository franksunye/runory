"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useSWRConfig } from "swr";
import { ArrowRightLeft } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { apiFetch, apiPost, type ApiResult } from "@/lib/api-fetch";
import { notifyWorkspaceDataChanged } from "@/lib/workspace-events";

type Freshness = { status: "current" | "refreshing" | "stale"; businessDate: string; timeZone: string; lastUpdatedAt: string | null };
type DemoMetadata = { workspaceId: string; workspaceSlug: string; freshness?: Freshness };

/** The offline guest entry supplies safe navigation in place of the role selector. */
export default function DemoBanner({ visitorActions }: { visitorActions?: React.ReactNode } = {}) {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const banner = useRef<HTMLElement>(null);
  const pathname = usePathname();
  const workspaceReference = pathname?.match(/^\/(?:m\/)?w\/([^/]+)/)?.[1];
  const workspacePath = workspaceReference && !visitorActions ? `/w/${workspaceReference}` : undefined;
  const { mutate } = useSWRConfig();
  const [freshness, setFreshness] = useState<Freshness | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (!workspacePath) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checking = false;
    let lastCheck = 0;
    let polls = 0;
    let requested = false;
    let sawPending = false;
    async function check() {
      if (checking || controller.signal.aborted) return;
      checking = true;
      lastCheck = Date.now();
      try {
        const result = await apiFetch<ApiResult<DemoMetadata>>("/api/demo/session", { cache: "no-store", signal: controller.signal });
        if (!result.success || controller.signal.aborted) return;
        const data = result.data;
        if (workspacePath !== `/w/${data.workspaceId}` && workspacePath !== `/w/${data.workspaceSlug}`) return;
        setFreshness(data.freshness ?? null);
        if (!data.freshness) return;
        if (data.freshness.status === "current") {
          setRefreshing(false);
          if (sawPending) {
            // Revalidate visible data without reloading the page or discarding
            // a report/form the visitor is currently editing.
            // Supplying an explicit undefined value would clear SWR's cache,
            // briefly unmount record editors and discard unsaved form input.
            void mutate(key => typeof key === "string" && (key.startsWith(`/api/workspaces/${data.workspaceId}/`) || key.startsWith(`/api/workspaces/${data.workspaceSlug}/`)));
            notifyWorkspaceDataChanged();
            window.dispatchEvent(new Event("runory:demo-data-refreshed"));
            sawPending = false;
          }
          return;
        }
        sawPending = true;
        setRefreshing(true);
        if (!requested && data.freshness.status === "stale") {
          requested = true;
          await apiPost("/api/demo/refresh", {});
        }
        // Poll only an active first-entry refresh, never continuously. A
        // stopped worker retries on a later visit through the lease fence.
        if (++polls <= 24) timer = setTimeout(() => { void check(); }, 5000);
        else setRefreshing(false);
      } catch { if (!controller.signal.aborted) setRefreshing(false); }
      finally { checking = false; }
    }
    const onFocus = () => {
      if (Date.now() - lastCheck > 60_000) { polls = 0; requested = false; void check(); }
    };
    void check();
    window.addEventListener("focus", onFocus);
    return () => { controller.abort(); if (timer) clearTimeout(timer); window.removeEventListener("focus", onFocus); };
  }, [workspacePath, mutate]);
  useLayoutEffect(() => {
    const element = banner.current;
    if (!element) return;
    const body = element.ownerDocument.body;
    const update = () => body.style.setProperty("--runory-demo-banner-height", `${element.getBoundingClientRect().height}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => { observer.disconnect(); body.style.removeProperty("--runory-demo-banner-height"); };
  }, []);
  return (
    <aside ref={banner} aria-label={zh ? "演示环境" : "Demo environment"} className="sticky top-0 z-[70] flex min-h-9 items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950 sm:px-6">
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><strong className="font-semibold">Runory Demo</strong><span className="text-amber-400">·</span><span>{zh ? "合成示例数据" : "Synthetic sample data"}</span>{workspacePath && freshness && <span aria-live="polite" className="text-amber-800/75">{refreshing ? (zh ? "正在更新示例业务…" : "Updating sample activity…") : freshness.status === "current" ? (zh ? "今日已更新" : "Updated today") : (zh ? "已保留现有业务" : "Existing work preserved")}</span>}</p>
      {visitorActions ?? <Link href="/demo" className="inline-flex shrink-0 items-center gap-1.5 font-medium underline-offset-4 hover:underline">
        <ArrowRightLeft size={13} aria-hidden="true" />{zh ? "切换角色" : "Switch role"}
      </Link>}
    </aside>
  );
}
