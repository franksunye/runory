"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  RefreshCw, Clock3, AlertTriangle, CheckCircle2, Loader2,
  Gavel, ListChecks, FileText, ChevronRight, User, Wrench,
} from "lucide-react";
import { useI18n } from "@/i18n/locale-provider";
import {
  formatOperationalDate as formatDueDate,
  isOpenWork,
  readableOperationalLabel,
} from "@/lib/operational-display";
import type { MessageKey } from "@/i18n/messages";
import type { MyWorkItem } from "@/lib/api-hooks";
import { apiFetch } from "@/lib/api-fetch";
import { workItemPrimaryTitle, workItemSecondaryTitle } from "@/lib/work-item-display";
import UserAvatar from "@/components/UserAvatar";
import styles from "./my-work.module.css";

export const dynamic = "force-dynamic";

const KIND_ICON: Record<string, typeof Gavel> = {
  approval: Gavel,
  human_task: ListChecks,
  form: FileText,
};

const KIND_LABEL_KEY: Record<string, MessageKey> = {
  approval: "myWork.kindApproval",
  human_task: "myWork.kindHumanTask",
  form: "myWork.kindForm",
};

const STATUS_LABEL_KEY: Record<string, MessageKey> = {
  ready: "myWork.statusReady",
  active: "myWork.statusClaimed",
  completed: "myWork.statusCompleted",
};

const SUBJECT_LABEL: Record<string, { en: string; zh: string }> = {
  quote: { en: "Quote", zh: "报价" },
  work_order: { en: "Work Order", zh: "工单" },
  service_visit: { en: "Visit", zh: "上门服务" },
  service_report: { en: "Report", zh: "服务报告" },
};

interface WorkspaceIdentity {
  name: string;
  currentUser?: {
    userId: string;
    displayName: string | null;
    email: string | null;
    avatarUrl: string | null;
  } | null;
}

interface WorkPage {
  items: MyWorkItem[];
  nextCursor: string | null;
}

interface NavigationPosition {
  scrollY: number;
  pageCount: number;
}

type LoadMode = "initial" | "refresh" | "more";
const MAX_RESTORED_PAGES = 5;

function mobileSubjectRoute(workspaceId: string, item: MyWorkItem): string {
  if (item.subject_type === "service_visit" && item.subject_id) {
    return `/m/w/${workspaceId}/visits/${item.subject_id}`;
  }
  if (item.subject_type === "work_order" && item.subject_id) {
    return `/m/w/${workspaceId}/work-orders/${item.subject_id}`;
  }
  return `/m/w/${workspaceId}/work/${item.id}`;
}

function isOverdue(dueAt: string | null): boolean {
  return Boolean(dueAt && new Date(dueAt).getTime() < Date.now());
}

function navigationKey(workspaceId: string, userId: string): string {
  return `runory:mobile:my-work:${encodeURIComponent(workspaceId)}:${encodeURIComponent(userId)}`;
}

function readNavigationPosition(key: string): NavigationPosition | null {
  try {
    const stored = window.sessionStorage.getItem(key);
    if (!stored) return null;
    const value = JSON.parse(stored) as Partial<NavigationPosition>;
    if (typeof value.scrollY !== "number" || !Number.isFinite(value.scrollY) || value.scrollY < 0
      || typeof value.pageCount !== "number" || !Number.isInteger(value.pageCount) || value.pageCount < 1) return null;
    return { scrollY: value.scrollY, pageCount: Math.min(value.pageCount, MAX_RESTORED_PAGES) };
  } catch {
    return null;
  }
}

function mergeWorkItems(previous: MyWorkItem[], incoming: MyWorkItem[]): MyWorkItem[] {
  // Operational work can be returned alongside every workflow cursor page.
  return [...new Map([...previous, ...incoming].map((item) => [item.id, item])).values()];
}

export default function MobileTodayPageWrapper() {
  const workspaceId = useParams().workspaceId as string;
  return (
    <Suspense fallback={<div className={styles.state}><Loader2 size={24} className={styles.spinner} /></div>}>
      <MobileTodayPage key={workspaceId} workspaceId={workspaceId} />
    </Suspense>
  );
}

function MobileTodayPage({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const [workspace, setWorkspace] = useState<WorkspaceIdentity | null>(null);
  const [items, setItems] = useState<MyWorkItem[]>([]);
  const [phase, setPhase] = useState<LoadMode | null>("initial");
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; retry: "refresh" | "more" } | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const cursorRef = useRef<string | null>(null);
  const pageCountRef = useRef(1);
  const navigationKeyRef = useRef<string | null>(null);
  const pendingScrollRef = useRef<number | null>(null);
  const lastScrollRef = useRef(0);
  const leavingRef = useRef(false);

  const savePosition = useCallback(() => {
    if (!navigationKeyRef.current) return;
    try {
      // Navigation metadata only: customer/work data is always re-read online.
      window.sessionStorage.setItem(navigationKeyRef.current, JSON.stringify({
        scrollY: Math.max(0, lastScrollRef.current),
        pageCount: Math.min(pageCountRef.current, MAX_RESTORED_PAGES),
      } satisfies NavigationPosition));
    } catch {
      // Storage can be unavailable in private browsing; navigation still works.
    }
  }, []);

  const load = useCallback(async (mode: LoadMode) => {
    if (mode === "more" && (!cursorRef.current || requestRef.current)) return;
    if (mode === "initial") leavingRef.current = false;
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setPhase(mode);
    setError(null);

    const fetchPage = async (nextCursor: string | null): Promise<WorkPage> => {
      const params = new URLSearchParams();
      if (nextCursor) params.set("cursor", nextCursor);
      const json = await apiFetch<{ success: boolean; data?: WorkPage; error?: { message: string } }>(
        `/api/workspaces/${workspaceId}/my-work?${params.toString()}`,
        { cache: "no-store", signal: request.signal },
      );
      if (!json.success || !json.data || !Array.isArray(json.data.items)) {
        throw new Error(json.error?.message ?? t("mobile.errorOccurred"));
      }
      return json.data;
    };

    try {
      if (mode === "more") {
        const page = await fetchPage(cursorRef.current);
        if (request.signal.aborted) return;
        setItems((previous) => mergeWorkItems(previous, page.items));
        cursorRef.current = page.nextCursor;
        setCursor(page.nextCursor);
        pageCountRef.current += 1;
        return;
      }

      const [identityResult, firstPage] = await Promise.all([
        apiFetch<{ success: boolean; data?: WorkspaceIdentity; error?: { message: string } }>(
          `/api/workspaces/${workspaceId}`, { cache: "no-store", signal: request.signal },
        ),
        fetchPage(null),
      ]);
      if (request.signal.aborted) return;
      if (!identityResult.success || !identityResult.data) {
        throw new Error(identityResult.error?.message ?? t("mobile.errorOccurred"));
      }

      const identity = identityResult.data;
      const scopeKey = identity.currentUser?.userId
        ? navigationKey(workspaceId, identity.currentUser.userId)
        : null;
      const position = (mode === "initial" || !navigationKeyRef.current) && scopeKey
        ? readNavigationPosition(scopeKey)
        : null;
      navigationKeyRef.current = scopeKey;
      pendingScrollRef.current = position?.scrollY ?? null;
      setWorkspace(identity);
      let nextItems = mergeWorkItems([], firstPage.items);
      let nextCursor = firstPage.nextCursor;
      pageCountRef.current = 1;
      setItems(nextItems);
      cursorRef.current = nextCursor;
      setCursor(nextCursor);

      // Restore at most five previously visited pages, using fresh authorized
      // responses. Do not keep business rows in session/local storage.
      while (nextCursor && pageCountRef.current < (position?.pageCount ?? 1)) {
        const page = await fetchPage(nextCursor);
        if (request.signal.aborted) return;
        nextItems = mergeWorkItems(nextItems, page.items);
        nextCursor = page.nextCursor;
        pageCountRef.current += 1;
        setItems(nextItems);
        cursorRef.current = nextCursor;
        setCursor(nextCursor);
      }
    } catch (cause) {
      if (!request.signal.aborted) {
        const denied = cause instanceof Error && "status" in cause
          && typeof cause.status === "number" && [401, 403, 404].includes(cause.status);
        if (denied) {
          if (navigationKeyRef.current) {
            try { window.sessionStorage.removeItem(navigationKeyRef.current); } catch { /* unavailable storage */ }
          }
          navigationKeyRef.current = null;
          cursorRef.current = null;
          pendingScrollRef.current = null;
          pageCountRef.current = 1;
          setWorkspace(null);
          setItems([]);
          setCursor(null);
        }
        setError({
          message: cause instanceof Error ? cause.message : t("mobile.errorOccurred"),
          retry: mode === "more" && !denied ? "more" : "refresh",
        });
      }
    } finally {
      if (!request.signal.aborted) {
        requestRef.current = null;
        setPhase(null);
      }
    }
  }, [workspaceId, t]);

  useEffect(() => {
    void load("initial");
    return () => requestRef.current?.abort();
  }, [load]);

  useEffect(() => {
    lastScrollRef.current = window.scrollY;
    const trackScroll = () => { lastScrollRef.current = window.scrollY; };
    window.addEventListener("scroll", trackScroll, { passive: true });
    window.addEventListener("pagehide", savePosition);
    return () => {
      window.removeEventListener("scroll", trackScroll);
      window.removeEventListener("pagehide", savePosition);
      if (!leavingRef.current) savePosition();
    };
  }, [savePosition]);

  useLayoutEffect(() => {
    if (phase || pendingScrollRef.current === null) return;
    const frame = window.requestAnimationFrame(() => {
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo({ top: Math.min(pendingScrollRef.current ?? 0, maxScroll), behavior: "instant" });
      lastScrollRef.current = window.scrollY;
      pendingScrollRef.current = null;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [phase, items.length]);

  const leaveList = useCallback(() => {
    lastScrollRef.current = window.scrollY;
    savePosition();
    leavingRef.current = true;
  }, [savePosition]);

  const loading = phase === "initial";
  const overdueCount = items.filter((item) => isOverdue(item.due_at) && isOpenWork(item.status)).length;
  const currentUser = workspace?.currentUser;
  const currentUserName = currentUser?.displayName || currentUser?.email || null;

  return (
    <div className={styles.page}>
      <header className={styles.brandHeader}>
        <div className={styles.brandLockup}>
          <span className={styles.brandMark} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 18V6h6a4 4 0 1 1 0 8H6m6 0 6 4" />
            </svg>
          </span>
          <div className={styles.brandCopy}>
            <p className={styles.brandName}>runory</p>
            <p className={styles.workspaceName}>{workspace?.name ?? "\u00a0"}</p>
          </div>
        </div>
        <Link
          href={`/m/w/${workspaceId}/account`}
          onClick={leaveList}
          className={styles.identityLink}
          aria-label={currentUserName ? `${t("mobile.accountTitle")} · ${currentUserName}` : t("mobile.accountTitle")}
        >
          {currentUserName ? (
            <UserAvatar name={currentUserName} avatarUrl={currentUser?.avatarUrl} size="md" className={styles.identityAvatar} />
          ) : <User size={22} aria-hidden="true" />}
        </Link>
      </header>

      <section className={styles.content} aria-labelledby="mobile-work-heading" aria-busy={Boolean(phase)}>
        <div className={styles.pageHeading}>
          <div>
            <h1 id="mobile-work-heading">{t("mobile.todayTitle")}</h1>
            <div className={styles.headingSubtitle}>
              <p>{loading ? t("mobile.loading") : error && items.length === 0
                ? t("mobile.errorOccurred")
                : t("mobile.todaySubtitle", { count: items.length })}</p>
              {!loading && overdueCount > 0 && (
                <span className={styles.overdueSummary}>
                  <AlertTriangle size={12} aria-hidden="true" />
                  {overdueCount} {t("myWork.statusOverdue").toLowerCase()}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load("refresh")}
            disabled={Boolean(phase)}
            className={styles.iconButton}
            aria-label={t("workspace.refresh")}
          >
            {phase === "refresh" ? <Loader2 size={18} className={styles.spinner} aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />}
          </button>
        </div>

        {loading ? (
          <div className={styles.state} role="status"><Loader2 size={28} className={styles.spinner} /><p>{t("mobile.loading")}</p></div>
        ) : (
          <>
            {error && (
              <div className={styles.error} role="alert">
                <AlertTriangle size={20} aria-hidden="true" />
                <p>{error.message}</p>
                <button type="button" onClick={() => void load(error.retry)} disabled={Boolean(phase)} className={styles.retryButton}>{t("mobile.retry")}</button>
              </div>
            )}

            {!error && items.length === 0 ? (
              <div className={styles.state}>
                <CheckCircle2 size={32} aria-hidden="true" />
                <h2>{t("mobile.todayEmpty")}</h2>
                <p>{t("mobile.todayEmptyHint")}</p>
              </div>
            ) : items.length > 0 && (
              <ul className={styles.workList}>
                {items.map((item) => {
                  const isOperational = item.instance_id === "operational" || Boolean(item.operational_source);
                  const KindIcon = isOperational ? Wrench : KIND_ICON[item.kind] ?? ListChecks;
                  const overdue = isOverdue(item.due_at) && isOpenWork(item.status);
                  const kindLabel = isOperational ? (locale === "zh" ? "现场上门" : "Field visit")
                    : item.kind === "human_task" ? (locale === "zh" ? "工作流任务" : "Workflow task")
                      : t(KIND_LABEL_KEY[item.kind] ?? "myWork.kindHumanTask");
                  const statusLabel = overdue ? t("myWork.statusOverdue")
                    : item.status === "cancelled" ? (locale === "zh" ? "已取消" : "Cancelled")
                      : STATUS_LABEL_KEY[item.status] ? t(STATUS_LABEL_KEY[item.status])
                        : readableOperationalLabel(item.status)?.replace(/_/g, " ") ?? "";
                  const subjectLabel = item.subject_type ? SUBJECT_LABEL[item.subject_type]?.[locale === "zh" ? "zh" : "en"] : null;
                  const primary = workItemPrimaryTitle(item);
                  const secondary = workItemSecondaryTitle(item);
                  const company = readableOperationalLabel(item.company_name);
                  const site = readableOperationalLabel(item.site_name);
                  const separateSite = item.subject_type !== "quote" && item.kind !== "approval"
                    && company && site && primary === `${company} · ${site}`;
                  const assignee = readableOperationalLabel(item.assignee_display);

                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        data-work-item-id={item.id}
                        onClick={() => {
                          leaveList();
                          router.push(isOperational ? mobileSubjectRoute(workspaceId, item) : `/m/w/${workspaceId}/work/${item.id}`);
                        }}
                        className={styles.workCard}
                      >
                        <div className={styles.cardTop}>
                          <span className={styles.kind}>
                            <KindIcon size={14} aria-hidden="true" />
                            <span>{kindLabel}{!isOperational && subjectLabel && <span className={styles.subjectLabel}> · {subjectLabel}</span>}</span>
                          </span>
                          <span className={styles.status} data-status={overdue ? "overdue" : item.status}>{statusLabel}</span>
                        </div>
                        <h2 className={styles.customerTitle}>{separateSite ? company : primary}</h2>
                        {separateSite && <p className={styles.siteTitle}>{site}</p>}
                        {secondary && <p className={styles.workDescription}>{secondary}</p>}
                        <div className={styles.cardFooter}>
                          {item.due_at && (
                            <span className={styles.due} data-overdue={overdue || undefined}>
                              <Clock3 size={13} aria-hidden="true" />
                              <span>{t("myWork.dueDate")}</span>
                              <time dateTime={item.due_at}>{formatDueDate(item.due_at, locale)}</time>
                            </span>
                          )}
                          {assignee && (
                            <span className={styles.assignee}>
                              <span aria-hidden="true"><UserAvatar name={assignee} avatarUrl={item.assignee_avatar_url} size="xs" /></span>
                              <span>{assignee}</span>
                            </span>
                          )}
                          <ChevronRight size={14} className={styles.cardArrow} aria-hidden="true" />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {cursor && (
              <button type="button" onClick={() => void load("more")} disabled={Boolean(phase)} className={styles.loadMore}>
                {phase === "more" && <Loader2 size={16} className={styles.spinner} aria-hidden="true" />}
                {phase === "more" ? t("mobile.loading") : t("mobile.loadMore")}
              </button>
            )}
          </>
        )}
      </section>
    </div>
  );
}
