"use client";

import { useEffect, useState } from "react";
import { ApiFetchError, apiPost, type ApiResult } from "@/lib/api-fetch";

type Preview = {
  organizationName: string;
  role: string;
  workspaceGrants: { workspaceId: string; workspaceName: string; workspaceRole: string }[];
};

export default function ReviewInvitation({ email, token, zh, onSwitch }: {
  email: string; token: string; zh: boolean; onSwitch: () => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [unavailable, setUnavailable] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    apiPost<ApiResult<Preview>>("/api/auth/invitation/preview", { token })
      .then(result => { if (active) setPreview(result.data); })
      .catch(() => { if (active) setUnavailable(true); });
    return () => { active = false; };
  }, [token]);

  async function accept() {
    setPending(true);
    try {
      const result = await apiPost<ApiResult<Pick<Preview, "workspaceGrants">>>("/api/auth/invitation/accept", { token });
      const target = result.data.workspaceGrants[0]?.workspaceId;
      window.location.replace(target ? `/w/${encodeURIComponent(target)}/dashboard` : "/dashboard");
    } catch (cause) {
      setError(cause instanceof ApiFetchError && cause.status === 409
        ? (zh ? "请联系邀请人核对团队名额和成员权限后再试。" : "Ask the inviter to check team capacity and your membership before trying again.")
        : (zh ? "无法确认是否加入。请检查工作区或重新打开最新邀请。" : "Could not confirm membership. Check your workspaces or reopen the latest invitation."));
      setPending(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-5 pt-20">
      <section className="mx-auto max-w-md space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-semibold">{zh ? "团队邀请" : "Team invitation"}</h1>
        <p className="break-words text-sm text-slate-600">{email}</p>
        {unavailable ? (
          <p role="alert">{zh ? "当前账号无法使用此邀请。请检查受邀邮箱并打开最新的邀请链接。" : "This invitation is unavailable for this account. Check the invited address and use the newest link."}</p>
        ) : preview ? (
          <>
            <div className="space-y-1 break-words">
              <p className="font-semibold">{preview.organizationName} · {preview.role}</p>
              {preview.role === "admin" && <p className="text-sm text-amber-800">{zh ? "您将获得组织管理权限，且默认可管理未单独指定角色的其他工作区。" : "You will manage this organization and have admin access to other workspaces without an explicit role."}</p>}
              {preview.workspaceGrants.map(grant => (
                <p className="text-sm" key={grant.workspaceId}>{grant.workspaceName} · {grant.workspaceRole}</p>
              ))}
            </div>
            <button className="app-button-primary w-full" disabled={pending} onClick={accept}>{zh ? "接受邀请" : "Accept invitation"}</button>
          </>
        ) : <p role="status">{zh ? "正在核对邀请…" : "Checking invitation…"}</p>}
        {error && <p role="alert" className="app-error">{error}</p>}
        <button className="app-button-secondary w-full" type="button" disabled={pending} onClick={onSwitch}>{zh ? "用其他邮箱登录" : "Sign in with another email"}</button>
        <a className="block text-center text-sm" href="/dashboard">{zh ? "返回我的工作区" : "Back to my workspaces"}</a>
      </section>
    </main>
  );
}
