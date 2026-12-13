"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight, ChevronLeft, Loader2, RefreshCw, Phone, Mail } from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import { DEVICE_DRAFT_CLEAR_EVENT, DEVICE_DRAFT_IDENTITY_KEY } from "@/lib/mobile-device-draft";
import { ApiFetchError } from "@/lib/api-fetch";
import { read, recordsUrl, mobilePath, pageQuery, pageSize, validId, checkRow, checkPage, label, type Row } from "./reading-data";
import styles from "./reading.module.css";

export { styles };

type Result<T> = { type: "loading" | "denied" | "failed" } | { type: "loaded"; data: T };

// Do not retain a prior record during a navigation, permission failure or retry.
export function useRead<T>(url: string, decode: (data: T) => T, nested = false) {
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const id = JSON.stringify([url, attempt]);
  const [result, setResult] = useState<{id: string; value: Result<T>}>();
  useEffect(() => {
    if (paused) return;
    const controller = new AbortController();
    const done = (value: Result<T>) => {
      if (!controller.signal.aborted) setResult({ id, value });
    };
    read<T>(url, controller.signal).then(decode).then(data => done({type:"loaded", data}))
      .catch(error => done({type: error instanceof ApiFetchError && [401,403,404].includes(error.status) ? "denied" : "failed"}));
    return () => controller.abort();
    // The decoder only uses constraints encoded by this URL.
  }, [id, url, paused]);
  useEffect(() => {
    if (nested) return;
    const recheck = () => { setPaused(false); setAttempt(n => n + 1); };
    // A rejected session may itself invalidate device leases. Never issue a
    // second authenticated read in response to that invalidation alone.
    const pause = () => { setPaused(true); setResult(undefined); };
    const visible = () => { if (!document.hidden) recheck(); };
    const storage = (event: StorageEvent) => { if (!event.key || event.key === DEVICE_DRAFT_IDENTITY_KEY) pause(); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) recheck(); };
    window.addEventListener(DEVICE_DRAFT_CLEAR_EVENT, pause);
    window.addEventListener("storage",storage);
    window.addEventListener("pageshow",restore);
    window.addEventListener("online",recheck);
    document.addEventListener("visibilitychange",visible);
    return () => {
      window.removeEventListener(DEVICE_DRAFT_CLEAR_EVENT,pause);
      window.removeEventListener("storage",storage);
      window.removeEventListener("pageshow",restore);
      window.removeEventListener("online",recheck);
      document.removeEventListener("visibilitychange",visible);
    };
  },[nested]);
  const value: Result<T> = paused ? {type:"denied"} : result?.id === id ? result.value : {type:"loading"};
  return { value, retry: () => { setPaused(false); setAttempt(n => n + 1); } };
}

export function Notice({ status, retry, children }: {status?: string; retry?: () => void; children?: ReactNode}) {
  const {locale,t} = useI18n();
  const zh = locale === "zh";
  return <div className={styles.state} role={status === "failed" ? "alert" : "status"}>
    {status === "loading" ? <><Loader2 className="animate-spin" aria-hidden size={20}/>{t("mobile.loading")}</>
      : status === "denied" ? (zh ? "记录不可用或无权查看。" : "Record unavailable or access denied.")
      : status === "failed" ? (zh ? "暂时无法读取，请重试。" : "Could not load records. Try again.") : children}
    {retry && status !== "loading" && <button onClick={retry}>{t("mobile.retry")}</button>}
  </div>;
}

export function Header({title, back, refresh, busy}: {title: string; back?: string; refresh: () => void; busy?: boolean}) {
  const router = useRouter();
  const {locale,t} = useI18n();
  return <header className={styles.bar}>
    {back && <button className={styles.back} aria-label={locale === "zh" ? "返回" : "Back"}
      onClick={() => window.history.length > 1 ? router.back() : router.replace(back)}><ArrowLeft size={20}/></button>}
    <h1>{title}</h1>
    <button onClick={refresh} disabled={busy} aria-label={t("workspace.refresh")}><RefreshCw size={18} className={busy ? "animate-spin" : ""}/></button>
  </header>;
}

export function ContactLinks({record}: {record: Row}) {
  const phone = label(record.phone, record.mobile, record.phone_number);
  const email = label(record.email);
  return <>
    {phone && <a className={styles.row} href={"tel:" + phone.replace(/[^+0-9*#,;]/g, "")}><Phone size={17}/><span>{phone}</span></a>}
    {email && <a className={styles.row} href={"mailto:" + encodeURIComponent(email).replace("%40","@")}><Mail size={17}/><span>{email}</span></a>}
  </>;
}

export function Paging({page, more, change}: {page: number; more: boolean; change: (n: number) => void}) {
  const zh = useI18n().locale === "zh";
  if (!more && page === 1) return null;
  return <div className={styles.pager}>
    <button aria-label={zh ? "上一页" : "Previous page"} disabled={page === 1} onClick={() => change(page - 1)}><ChevronLeft size={17}/>{zh ? "上一页" : "Previous"}</button>
    <span>{page}</span>
    <button aria-label={zh ? "下一页" : "Next page"} disabled={!more} onClick={() => change(page + 1)}>{zh ? "下一页" : "Next"}<ChevronRight size={17}/></button>
  </div>;
}

type ReferenceProps = { workspace: string; object: string; id: unknown; children: (row: Row) => ReactNode };
export function Reference(props: ReferenceProps) {
  if (!props.id) return null;
  if (!validId(props.id)) return <Notice status="denied"/>;
  return <RecordRead {...props} id={props.id}/>;
}

function RecordRead({workspace, object, id, children}: ReferenceProps & {id: string}) {
  const {value,retry} = useRead<Row>(recordsUrl(workspace,object) + "/" + encodeURIComponent(id), row => checkRow(row, id), true);
  return value.type === "loaded" ? children(value.data) : <Notice status={value.type} retry={retry}/>;
}

export function Associated({ workspace, title, object, relation, empty, children }: {
  workspace: string; title: string; object: string; relation: [string,string]; empty: string; children: (row: Row) => ReactNode;
}) {
  const [page,setPage] = useState(1);
  const url = recordsUrl(workspace, object) + pageQuery(page, undefined, relation);
  const {value,retry} = useRead<Row[]>(url, rows => checkPage(rows, relation), true);
  return <section aria-label={title} className={styles.card}>
    <h2 className={styles.caption}>{title}</h2>
    {value.type !== "loaded" ? <Notice status={value.type} retry={retry}/> : <>
      {!value.data.length && <p>{empty}</p>}
      {value.data.slice(0,pageSize).map(row => <article key={row.id}>{children(row)}</article>)}
      <Paging page={page} more={value.data.length>pageSize} change={setPage}/>
    </>}
  </section>;
}

export function Detail({ workspace, object, id, title, back, children }: {
  workspace: string; object: string; id: string; title: string; back: string; children: (row: Row) => ReactNode;
}) {
  const url = recordsUrl(workspace,object) + "/" + encodeURIComponent(id);
  const {value, retry} = useRead<Row>(url, row => checkRow(row,id));
  return <div className={styles.page}>
    <Header title={title} back={mobilePath(workspace) + back} refresh={retry} busy={value.type === "loading"}/>
    {value.type === "loaded" ? <div key={url}>{children(value.data)}</div> : <Notice status={value.type} retry={retry}/>}
  </div>;
}

// Next restores scroll before asynchronous rows exist. Keep only an opaque
// position in this history entry, never customer data or arbitrary return URLs.
export function markPosition() {
  window.history.replaceState({...window.history.state, readingY: window.scrollY}, "", window.location.href);
}

export function useRestorePosition(loaded: boolean) {
  useEffect(() => {
    const y = window.history.state?.readingY;
    if (loaded && typeof y === "number" && y > 0) {
      const frame = requestAnimationFrame(() => window.scrollTo({top:y, behavior:"instant"}));
      return () => cancelAnimationFrame(frame);
    }
  }, [loaded]);
}
