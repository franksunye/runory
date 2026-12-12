"use client";

import Link from "next/link";
import { useLayoutEffect, useRef } from "react";
import { ArrowRightLeft } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";

/** Only mounted by the server in a configured, isolated Demo deployment. */
export default function DemoBanner() {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const banner = useRef<HTMLElement>(null);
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
      <p><strong className="font-semibold">Runory Demo</strong><span className="mx-2 text-amber-400">·</span>{zh ? "合成示例数据" : "Synthetic sample data"}</p>
      <Link href="/demo" className="inline-flex shrink-0 items-center gap-1.5 font-medium underline-offset-4 hover:underline">
        <ArrowRightLeft size={13} aria-hidden="true" />{zh ? "切换角色" : "Switch role"}
      </Link>
    </aside>
  );
}
