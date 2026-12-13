"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  Check,
  Copy,
  Key,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { formatOperationalDate as formatDate } from "@/lib/operational-display";
import { apiFetch, apiPost, apiDelete } from "@/lib/api-fetch";
import AdministrationPageHeader from "@/components/administration/AdministrationPageHeader";

interface ApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  workspaceId: string;
  scopes: string[];
  status: "active" | "revoked" | "expired";
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

interface ApiKeyWithToken extends ApiKey {
  token: string;
}


export default function ApiKeysPage() {
  const params = useParams();
  const workspaceId = params.workspaceId as string;
  return <WorkspaceKeys key={workspaceId} workspaceId={workspaceId} />;
}

function WorkspaceKeys({ workspaceId }: { workspaceId: string }) {
  const { t, locale } = useI18n();
  const zh = locale === "zh";
  const optionalScopes = [
    {
      scope: "extensions:manage",
      label: zh ? "配置工作区" : "Configure workspace",
      detail: zh ? "可安装业务包、修改表单、工作流和自动化。配置完成后请撤销此密钥。"
        : "Install packs and change forms, workflows and automations. Revoke this key after setup.",
    },
    {
      scope: "records:write",
      label: zh ? "写入业务记录" : "Write records",
      detail: zh ? "可创建、修改或删除记录，执行获准的派单、客户访问和付款操作。"
        : "Create, edit or delete records and perform permitted dispatch, customer access and payment actions.",
    },
  ];

  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Create form
  const [newKeyName, setNewKeyName] = useState("");
  const [grants, setGrants] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  // Newly created/rotated key (shown once)
  const [revealedKey, setRevealedKey] = useState<ApiKeyWithToken | null>(null);
  const [copied, setCopied] = useState(false);

  // Action tracking
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);

  // Confirmation modals
  const [confirmRevoke, setConfirmRevoke] = useState<ApiKey | null>(null);
  const [confirmRotate, setConfirmRotate] = useState<ApiKey | null>(null);

  const loadKeys = useCallback(async () => {
    setError(null);
    try {
      const json = await apiFetch<{
        success: boolean;
        data: ApiKey[];
        error?: { message: string };
      }>(`/api/workspaces/${workspaceId}/api-keys`);
      if (json.success) setKeys(json.data);
      else setError(json.error?.message ?? t("workspace.loadFailed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("workspace.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim() || creating) return;
    setCreating(true);
    setError(null);
    setMessage(null);
    try {
      const json = await apiPost<{ success: boolean; data: ApiKeyWithToken; error?: { message: string } }>(
        `/api/workspaces/${workspaceId}/api-keys`,
        { name: newKeyName.trim(), scopes: ["workspace:read", ...grants] }
      );
      if (json.success) {
        setCopied(false);
        setRevealedKey(json.data);
        setNewKeyName("");
        setGrants([]);
        setMessage(t("apiKeys.created"));
        await loadKeys();
      } else {
        setError(json.error?.message ?? t("apiKeys.createFailed"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("apiKeys.createFailed"));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (keyId: string) => {
    setRevokingId(keyId);
    setError(null);
    try {
      const json = await apiDelete<{ success: boolean; error?: { message: string } }>(
        `/api/workspaces/${workspaceId}/api-keys/${keyId}`
      );
      if (json.success) {
        setRevealedKey(current => current?.id === keyId ? null : current);
        setMessage(t("apiKeys.revoked"));
        setConfirmRevoke(null);
        await loadKeys();
      } else {
        setError(json.error?.message ?? t("apiKeys.revokeFailed"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("apiKeys.revokeFailed"));
    } finally {
      setRevokingId(null);
    }
  };

  const handleRotate = async (keyId: string) => {
    setRotatingId(keyId);
    setError(null);
    try {
      const json = await apiPost<{ success: boolean; data: ApiKeyWithToken; error?: { message: string } }>(
        `/api/workspaces/${workspaceId}/api-keys/${keyId}/rotate`
      );
      if (json.success) {
        setCopied(false);
        setRevealedKey(json.data);
        setMessage(t("apiKeys.rotated"));
        setConfirmRotate(null);
        await loadKeys();
      } else {
        setError(json.error?.message ?? t("apiKeys.rotateFailed"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("apiKeys.rotateFailed"));
    } finally {
      setRotatingId(null);
    }
  };

  const handleCopy = async (token: string) => {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  if (loading) {
    return <p className="text-sm text-slate-400">{t("workspace.loading")}</p>;
  }

  return (
    <div className="space-y-6">
      <AdministrationPageHeader
        workspaceId={workspaceId}
        eyebrow={locale === "zh" ? "开发者访问" : "Developer access"}
        title={t("apiKeys.title")}
        description={t("apiKeys.subtitle")}
        actions={
          <button type="button" onClick={() => { setLoading(true); void loadKeys(); }} className="app-button-secondary">
            <RefreshCw size={16} />{t("workspace.refresh")}
          </button>
        }
      />

      {error && <div role="alert" className="app-error">{error}</div>}
      {message && !revealedKey && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {message}
        </div>
      )}

      {/* Revealed key (shown once after create/rotate) */}
      {revealedKey && (
        <section className="app-card border-amber-200 bg-amber-50/50 p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-600">
              <AlertTriangle size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-amber-900">{t("apiKeys.saveWarning")}</h2>
              <p className="mt-1 text-xs text-amber-700">
                {t("apiKeys.revealedMeta", { name: revealedKey.name, prefix: revealedKey.keyPrefix })}
              </p>
              <p className="mt-1 break-all text-xs text-amber-800">
                <code>RUNORY_WORKSPACE_ID={revealedKey.workspaceId}</code>
              </p>
              <p className="mt-2 text-xs text-amber-900">
                {zh ? "把此密钥保存在 MCP 客户端的安全存储中，请勿粘贴到聊天里。" :
                  "Save this key in your MCP client’s secret storage. Keep it out of chat."}
              </p>
              <div className="mt-3 flex items-center gap-2">
                <code className="block min-w-0 flex-1 overflow-x-auto rounded-lg border border-amber-200 bg-white px-3 py-2.5 font-mono text-xs text-slate-800">
                  {revealedKey.token}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy(revealedKey.token)}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-3 py-2.5 text-xs font-semibold text-amber-700 hover:bg-amber-50"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? t("apiKeys.copied") : t("apiKeys.copy")}
                </button>
              </div>
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => { setRevealedKey(null); setMessage(null); }}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  <Check size={14} />{t("apiKeys.saved")}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Create form */}
      <section className="app-card p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2">
          <Plus size={18} className="text-indigo-600" />
          <h2 className="text-sm font-bold text-slate-900">{t("apiKeys.createNew")}</h2>
        </div>
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="flex-1">
            <label htmlFor="key-name" className="mb-1 block text-xs font-semibold text-slate-600">{t("apiKeys.nameLabel")}</label>
            <input
              id="key-name"
              type="text"
              disabled={creating}
              required
              maxLength={100}
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder={t("apiKeys.namePlaceholder")}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <fieldset disabled={creating}>
            <legend className="text-sm font-semibold text-slate-900">{zh ? "访问权限" : "Access"}</legend>
            <p className="mt-1 text-sm text-slate-600">
              {zh ? "默认只读，可查看你有权访问的工作区记录。" : "Read-only by default. The key can read workspace data available to you."}
              {" "}<code className="text-xs">workspace:read</code>
            </p>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              {optionalScopes.map(({ scope, label, detail }) => (
                <label key={scope} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 has-[:checked]:border-indigo-400 has-[:checked]:bg-indigo-50">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-indigo-600"
                    aria-label={label}
                    aria-describedby={scope}
                    checked={grants.includes(scope)}
                    onChange={event => {
                      const checked = event.currentTarget.checked;
                      setGrants(list => checked ? [...list, scope] : list.filter(value => value !== scope));
                    }}
                  />
                  <span className="min-w-0">
                    <strong className="block text-sm font-semibold text-slate-900">{label}</strong>
                    <span id={scope} className="mt-1 block text-xs leading-5 text-slate-600">
                      {detail}<code className="mt-1 block text-slate-500">{scope}</code>
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" disabled={creating} className="app-button-primary">
            <KeyRound size={16} />
            {creating ? t("apiKeys.creating") : t("apiKeys.createKey")}
          </button>
        </form>
      </section>

      {/* Keys list */}
      <section className="app-card p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2">
          <Key size={18} className="text-indigo-600" />
          <h2 className="text-sm font-bold text-slate-900">{t("apiKeys.activeKeys")}</h2>
          <span className="app-badge bg-slate-100 text-slate-600">{keys.length}</span>
        </div>
        {keys.length === 0 ? (
          <div className="py-8 text-center">
            <KeyRound size={32} className="mx-auto text-slate-300" />
            <p className="mt-3 text-sm text-slate-400">{t("apiKeys.empty")}</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {keys.map((k) => (
              <li key={k.id} className="flex flex-col gap-3 py-3.5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600">
                    <KeyRound size={16} />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-slate-800">
                      {k.name}
                      <span className="ml-2 font-mono text-xs font-normal text-slate-400">{k.keyPrefix}…</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {t("apiKeys.keyMeta", { created: formatDate(k.createdAt, locale, true), lastUsed: formatDate(k.lastUsedAt, locale, true) })}
                      {k.expiresAt && t("apiKeys.expiresMeta", { expires: formatDate(k.expiresAt, locale, true) })}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {k.scopes.map((s) => (
                        <span key={s} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmRotate(k)}
                    disabled={rotatingId === k.id}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RotateCcw size={14} />
                    {rotatingId === k.id ? t("apiKeys.rotating") : t("apiKeys.rotate")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRevoke(k)}
                    disabled={revokingId === k.id}
                    className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                  >
                    <Trash2 size={14} />
                    {revokingId === k.id ? t("apiKeys.revoking") : t("apiKeys.revoke")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Revoke confirmation */}
      {confirmRevoke && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-full bg-red-50 text-red-600">
                <Trash2 size={20} />
              </span>
              <h3 className="text-base font-bold text-slate-900">{t("apiKeys.revokeTitle")}</h3>
            </div>
            <p className="mt-3 text-sm text-slate-600">
              {t("apiKeys.revokeConfirmPrefix")}<span className="font-semibold text-slate-800">{confirmRevoke.name}</span>{t("apiKeys.revokeConfirmSuffix")}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmRevoke(null)} className="app-button-secondary">
                {t("workspace.cancel")}
              </button>
              <button
                type="button"
                onClick={() => handleRevoke(confirmRevoke.id)}
                disabled={revokingId === confirmRevoke.id}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
              >
                <Check size={16} />
                {revokingId === confirmRevoke.id ? t("apiKeys.revoking") : t("apiKeys.confirmRevoke")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rotate confirmation */}
      {confirmRotate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-full bg-amber-50 text-amber-600">
                <RotateCcw size={20} />
              </span>
              <h3 className="text-base font-bold text-slate-900">{t("apiKeys.rotateTitle")}</h3>
            </div>
            <p className="mt-3 text-sm text-slate-600">
              {t("apiKeys.rotateConfirmPrefix")}<span className="font-semibold text-slate-800">{confirmRotate.name}</span>{t("apiKeys.rotateConfirmSuffix")}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmRotate(null)} className="app-button-secondary">
                {t("workspace.cancel")}
              </button>
              <button
                type="button"
                onClick={() => handleRotate(confirmRotate.id)}
                disabled={rotatingId === confirmRotate.id}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:opacity-60"
              >
                <ShieldCheck size={16} />
                {rotatingId === confirmRotate.id ? t("apiKeys.rotating") : t("apiKeys.confirmRotate")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
