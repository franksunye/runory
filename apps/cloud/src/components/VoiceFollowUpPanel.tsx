"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import useSWR from "swr";
import { ArrowUpRight, Check, ClipboardList, LoaderCircle, Plus } from "lucide-react";
import type { CallFollowUpAction, CallFollowUpView } from "@runory/platform-core";
import { useI18n } from "@/i18n/locale-provider";
import { notifyWorkspaceDataChanged } from "@/lib/workspace-events";
import styles from "./voice-follow-up.module.css";

class FollowUpError extends Error { constructor(readonly status: number) { super("Follow-up request failed"); } }
async function request(url: string, action?: CallFollowUpAction): Promise<CallFollowUpView> {
  const response = await fetch(url, action ? {
    method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" }, body: JSON.stringify(action), cache: "no-store",
  } : { cache: "no-store" });
  if (!response.ok) throw new FollowUpError(response.status);
  const body = await response.json();
  if (!body.success || !body.data) throw new FollowUpError(response.status);
  return body.data;
}

export function VoiceFollowUpPanel({ workspaceId, callId, workOrderId }: { workspaceId: string; callId: string; workOrderId?: string | null }) {
  const { locale } = useI18n();
  const copy = (zh: string, en: string) => locale === "zh" ? zh : en;
  const url = `/api/workspaces/${encodeURIComponent(workspaceId)}/calls/${encodeURIComponent(callId)}/follow-ups`;
  const { data, error, isLoading, mutate } = useSWR<CallFollowUpView, FollowUpError>(url, request);
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState("");
  const [callbackWindow, setCallbackWindow] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "urgent">("high");
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const inFlight = useRef(false);
  const requestKey = useRef<string | null>(null);
  const statuses = { open: copy("待处理", "Open"), in_progress: copy("处理中", "In progress"), completed: copy("已完成", "Completed"), cancelled: copy("已取消", "Cancelled") };
  const priorities = { low: copy("低", "Low"), medium: copy("一般", "Normal"), high: copy("高", "High"), urgent: copy("紧急", "Urgent") };

  async function act(action: CallFollowUpAction) {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    setNotice(null);
    try {
      const next = await request(url, action);
      await mutate(next, { revalidate: false });
      notifyWorkspaceDataChanged();
      setNotice({ text: copy("跟进记录已保存。", "Follow-up saved.") });
      if (action.action === "create") {
        setReason(""); setCallbackWindow(""); setEditing(false); requestKey.current = null;
      }
    } catch (failure) {
      const code = failure instanceof FollowUpError ? failure.status : 0;
      setNotice({ error: true, text: code === 409
        ? copy("记录已发生变化。请刷新后继续；填写内容仍保留。", "This record changed. Refresh before continuing; your text is still here.")
        : code === 403 ? copy("当前账号没有处理来电的权限。", "Your account cannot manage call follow-ups.")
        : copy("保存未完成，请重试。填写内容仍保留。", "Could not save. Your text is still here; try again.") });
      if (code === 409 || code === 403) await mutate().catch(() => undefined);
    } finally { inFlight.current = false; setWorking(false); }
  }

  function create(event: FormEvent) {
    event.preventDefault();
    requestKey.current ??= crypto.randomUUID();
    void act({ action: "create", requestKey: requestKey.current, reason, priority, callbackWindow });
  }

  return <section className={styles.panel} aria-label={copy("人工跟进", "Human follow-up")}>
    <header className={styles.heading}><ClipboardList size={16} aria-hidden/><h2>{copy("人工跟进", "Human follow-up")}</h2></header>
    {isLoading && <p className={styles.muted} aria-busy="true">{copy("正在读取跟进记录…", "Loading follow-ups…")}</p>}
    {error && <div className={styles.message} role="status"><p>{error.status === 403 ? copy("当前账号无权查看来电跟进。", "Your account cannot view call follow-ups.") : copy("暂时无法读取跟进记录。", "Follow-ups are temporarily unavailable.")}</p>
      <button type="button" className={styles.textButton} onClick={() => void mutate()}>{copy("重试", "Try again")}</button></div>}
    {data && <>
      {data.items.length === 0 && <p className={styles.muted}>{copy("需要核实信息或重新安排时，在这里记录下一步。", "Record the next step when this call needs clarification or rescheduling.")}</p>}
      <ul className={styles.list}>{data.items.map(item => {
        const closed = item.status === "completed" || item.status === "cancelled";
        return <li key={item.id} className={styles.item}>
          <div className={styles.meta}><span className={styles.status} data-closed={closed}>{item.status === "completed" && <Check size={12} aria-hidden/>}{statuses[item.status]}</span>
            <span>{priorities[item.priority as keyof typeof priorities] ?? item.priority}</span></div>
          <p className={styles.reason}>{item.reason}</p>
          {item.callbackWindow && <p className={styles.muted}>{copy("回访时间：", "Callback: ")}{item.callbackWindow}</p>}
          {data.canManage && !closed && <div className={styles.actions}>
            {item.status === "open" && <button type="button" disabled={working} className={styles.textButton} onClick={() => void act({ action: "status", followUpId: item.id, expectedStatus: item.status, status: "in_progress" })}>{copy("开始处理", "Start follow-up")}</button>}
            <button type="button" disabled={working} className={styles.textButton} onClick={() => void act({ action: "status", followUpId: item.id, expectedStatus: item.status, status: "completed" })}>{copy("完成跟进", "Complete")}</button>
            <button type="button" disabled={working} className={styles.quietButton} onClick={() => void act({ action: "status", followUpId: item.id, expectedStatus: item.status, status: "cancelled" })}>{copy("取消", "Cancel")}</button>
          </div>}
        </li>;
      })}</ul>
      {data.canManage && !editing && <button type="button" className={styles.addButton} onClick={() => { setEditing(true); setNotice(null); }}><Plus size={14} aria-hidden/>{copy("添加跟进", "Add follow-up")}</button>}
      {data.canManage && editing && <form className={styles.form} onSubmit={create}>
        <label>{copy("需要处理什么", "Next step")}<textarea required maxLength={1000} rows={3} value={reason} onChange={event => { setReason(event.target.value); requestKey.current = null; }} disabled={working}/></label>
        <label>{copy("回访时间（选填）", "Callback window (optional)")}<input maxLength={200} value={callbackWindow} onChange={event => { setCallbackWindow(event.target.value); requestKey.current = null; }} disabled={working}/></label>
        <label>{copy("优先级", "Priority")}<select value={priority} onChange={event => { setPriority(event.target.value as typeof priority); requestKey.current = null; }} disabled={working}>
          {Object.entries(priorities).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select></label>
        <div className={styles.actions}><button className={styles.saveButton} type="submit" disabled={working || !reason.trim()}>{working && <LoaderCircle size={14} className="animate-spin" aria-hidden/>}{copy("保存跟进", "Save follow-up")}</button>
          <button type="button" className={styles.quietButton} disabled={working} onClick={() => setEditing(false)}>{copy("收起", "Close")}</button></div>
      </form>}
      {data.canManage && data.items.some(item => item.status === "open" || item.status === "in_progress") && <p className={styles.hint}>{copy("所有跟进结束后，此来电会标记为已处理。", "The call is marked resolved when all follow-ups are closed.")}</p>}
    </>}
    {notice && <p role="status" className={styles.message} data-error={notice.error}>{notice.text}</p>}
    {workOrderId && <Link className={styles.workLink} href={`/w/${encodeURIComponent(workspaceId)}/work-orders/${encodeURIComponent(workOrderId)}?fromCall=${encodeURIComponent(callId)}`}>
      {copy("继续处理工单", "Continue in work order")}<ArrowUpRight size={13} aria-hidden/></Link>}
  </section>;
}
