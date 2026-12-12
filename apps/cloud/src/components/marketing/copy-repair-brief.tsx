"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

export function CopyRepairBrief({ label, brief }: { label: string; brief: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  return <>
    <button type="button" onClick={async () => {
      try {
        await navigator.clipboard.writeText(brief);
        setState("copied");
      } catch {
        setState("manual");
      }
    }} className="inline-flex min-h-11 items-center gap-2 self-start rounded-full bg-neutral-950 px-5 text-sm font-semibold text-white">
      {state === "copied" ? <Check size={16} /> : <Copy size={16} />}
      Copy {label} brief
    </button>
    <div role="status" className="text-sm text-neutral-600">
      {state === "copied" && "Copied with the shared instructions."}
      {state === "manual" && <label className="mt-3 block">Select and copy the full brief
        <textarea readOnly value={brief} onFocus={event => event.currentTarget.select()} rows={6}
          className="mt-2 w-full rounded-lg border border-black/20 p-3 text-base" />
      </label>}
    </div>
  </>;
}
