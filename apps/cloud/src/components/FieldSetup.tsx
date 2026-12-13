"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, apiPost, type ApiResult } from "@/lib/api-fetch";
import type { fieldReadiness } from "@runory/platform-core";

type Status = Awaited<ReturnType<typeof fieldReadiness>>;

export default function FieldSetup({ workspaceId }: { workspaceId: string }) {
  const [state, setState] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selection, setSelection] = useState("");
  const base = `/api/workspaces/${workspaceId}`;
  const starter = `/w/${workspaceId}/dashboard?starter=repair`;
  const returnQuery = new URLSearchParams({ returnTo: starter });
  const load = useCallback(async () => {
    const result = await apiFetch<ApiResult<Status>>(`${base}/field-starter`, { cache: "no-store" });
    if (!result.success) throw new Error(result.error?.message ?? "Could not check setup.");
    setState(result.data);
    setError("");
  }, [base]);
  useEffect(() => { void load().catch(e => setError(e.message)); }, [load]);
  const self = state?.mappings.find(t => t.self);
  const unlinked = state?.mappings.filter(t => !t.user_id && !t.resource_id) ?? [];
  const target = self ?? unlinked.find(t => t.id === selection);

  async function setup() {
    setBusy(true);
    setError("");
    try {
      if (!state) return await load();
      if (!state.configured) {
        const result = await apiPost<ApiResult<Status>>(`${base}/field-starter`, { id: "small-business-field-service", version: "1.0.0" });
        if (!result.success) throw new Error(result.error?.message ?? "Could not apply starter.");
        // Refresh both the workspace shell and its navigation cache.
        window.location.assign(starter);
        return;
      }
      const command = target ? "technician.configure_dispatch" : "technician.create_dispatchable";
      const key = `runory:${workspaceId}:${command}:${target?.id ?? "new"}:${target?.aggregate_version ?? 0}`;
      const token = sessionStorage.getItem(key) ?? crypto.randomUUID();
      sessionStorage.setItem(key, token);
      const result = await apiPost<ApiResult<unknown>>(`${base}/commands/${command}`,
        target ? { aggregateId: target.id, expectedVersion: target.aggregate_version } : {},
        { headers: { "Idempotency-Key": token } });
      if (!result.success) throw new Error(result.error?.message ?? "Could not link technician.");
      await load();
      sessionStorage.removeItem(key);
    } catch (e) { setError(e instanceof Error ? e.message : "Refresh and try again."); }
    finally { setBusy(false); }
  }

  return <section aria-label="Field service setup" className="app-card space-y-4 p-5 sm:p-7">
    <div>
      <p className="app-eyebrow">Field service · Setup</p>
      <h2 className="mt-2 text-xl font-semibold">{state?.ready ? "Ready to plan a visit" : "Set up your first repair"}</h2>
      <p className="mt-2 text-sm text-slate-600">{!state ? "Checking workspace…" : !state.configured
        ? "Add customers, sites, work orders and a completion form to this workspace. No sample jobs will be added."
        : "You can do the field work yourself. No invitation is needed."}</p>
    </div>
    {state?.applied && <p className="text-sm">Starter v{state.applied.version} · FSM v{state.packVersion} · {state.forms.map(f => f.form + " v" + f.version).join(", ")}</p>}
    {state?.applied && !state.configured && <p role="status">{state.blockers.join(" ")}</p>}
    {self && <p className="text-sm [overflow-wrap:anywhere]">{self.name} · {self.issue ?? "Linked to your account"}</p>}
    {state?.configured && !self && unlinked.length > 0 && <label className="block text-sm">Technician profile
      <select className="app-input mt-1" value={selection} onChange={e => setSelection(e.target.value)}>
        <option value="">New profile</option>
        {unlinked.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    </label>}
    {error && <p role="alert" className="app-error">{error}</p>}
    {(!state?.configured || !self || self.issue) && <button type="button" className="app-button-primary" onClick={setup} disabled={busy || (!state && !error)}>
      {busy ? "Saving…" : !state ? "Refresh" : !state.configured ? "Apply Field Service starter" : "Use me as technician"}
    </button>}
    {state?.ready && <div className="flex flex-wrap gap-3">
      <Link className="app-button-secondary" href={`/w/${workspaceId}/companies/new?${returnQuery}`}>1 · Add customer</Link>
      <Link className="app-button-secondary" href={`/w/${workspaceId}/service-sites/new?${returnQuery}`}>2 · Add site</Link>
      <Link className="app-button-secondary" href={`/w/${workspaceId}/work-orders/new?${returnQuery}`}>3 · Create work order</Link>
      <Link className="app-button-secondary" href={`/w/${workspaceId}/planning`}>View planning</Link>
    </div>}
  </section>;
}
