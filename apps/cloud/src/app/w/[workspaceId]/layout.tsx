"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import NavigationShell from "@/components/NavigationShell";
import EarlyAccessBanner from "@/components/EarlyAccessBanner";
import { WORKSPACE_NAVIGATION_CHANGED, WORKSPACE_DATA_CHANGED } from "@/lib/workspace-events";
import { useI18n } from "@/i18n/locale-provider";
import type { NavigationItem } from "@runory/platform-core";
import type { WorkspaceSurfaceKey } from "@runory/contracts";
import type { NavigationApiResponse } from "@/lib/api-hooks";

interface InstalledPackGroup {
  packId: string;
  packName: string;
  category: string;
  installedAt: string;
}

export default function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const params = useParams();
  const workspaceRef = params.workspaceId as string;
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useI18n();
  const [navigation, setNavigation] = useState<NavigationItem[]>([]);
  const [packs, setPacks] = useState<InstalledPackGroup[]>([]);
  const [modulePackMap, setModulePackMap] = useState<Record<string, string>>({});
  const [modulePresentation, setModulePresentation] = useState<Record<string, { visibility: string; surface?: string; audience?: string[] }>>({});
  const [platformSurfaces, setPlatformSurfaces] = useState<WorkspaceSurfaceKey[]>([]);
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceRole, setWorkspaceRole] = useState<string | undefined>(undefined);
  const [currentUser, setCurrentUser] = useState<{
    userId: string;
    displayName: string;
    email: string | null;
    avatarUrl: string | null;
    authMethod: string;
  } | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);

  const latestLoad = useRef(0);
  const loadWorkspaceShell = useCallback(async (background = false) => {
    const request = ++latestLoad.current;
    try {
      setError(undefined);
      const [wsRes, navRes] = await Promise.all([
        fetch(`/api/workspaces/${workspaceRef}`),
        fetch(`/api/workspaces/${workspaceRef}/navigation`),
      ]);
      const wsJson = await wsRes.json();
      const navJson = await navRes.json();
      if (request !== latestLoad.current) return;
      if (wsJson.success) {
        setWorkspaceName(wsJson.data.name);
        setWorkspaceRole(wsJson.data.workspaceRole ?? wsJson.data.organizationRole ?? undefined);
        setCurrentUser(wsJson.data.currentUser ?? undefined);
        if (workspaceRef !== wsJson.data.slug) {
          const prefix = `/w/${workspaceRef}`;
          const path = pathname.slice(prefix.length);
          // ID links are used while a legacy slug is being repaired. Keep the
          // selected starter through canonicalization without forwarding other input.
          const repair = path === "/dashboard" &&
            new URLSearchParams(window.location.search).get("starter") === "repair";
          router.replace(`/w/${wsJson.data.slug}${path}${repair ? "?starter=repair" : ""}`);
        }
      }
      if (!wsJson.success) setWorkspaceRole(undefined);
      if (navJson.success) {
        const data = navJson.data as NavigationApiResponse;
        setNavigation(data.items);
        setPacks(data.packs);
        setModulePackMap(data.modulePackMap);
        setModulePresentation(data.modulePresentation ?? {});
        setPlatformSurfaces(data.platformSurfaces ?? []);
      }
    } catch (e) {
      if (request !== latestLoad.current) return;
      setWorkspaceRole(undefined);
      if (!background) setError(e instanceof Error ? e.message : t("workspace.loadFailed"));
    } finally {
      if (request === latestLoad.current) setLoading(false);
    }
  }, [pathname, router, workspaceRef]);

  useEffect(() => {
    void loadWorkspaceShell();
    const refreshNavigation = () => { void loadWorkspaceShell(true); };
    const events = [WORKSPACE_NAVIGATION_CHANGED, WORKSPACE_DATA_CHANGED, "focus"];
    const onVisibilityChange = () => { if (document.visibilityState === "visible") refreshNavigation(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    events.forEach((event) => window.addEventListener(event, refreshNavigation));
    return () => {
      latestLoad.current++;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      events.forEach((event) => window.removeEventListener(event, refreshNavigation));
    };
  }, [loadWorkspaceShell]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-sm text-slate-400">{t("workspace.loading")}</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <p className="text-sm font-semibold text-red-600">{error}</p>
          <button
            onClick={() => { setLoading(true); void loadWorkspaceShell(); }}
            className="mt-3 rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t("workspace.retry")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <NavigationShell
      navigation={navigation}
      packs={packs}
      modulePackMap={modulePackMap}
      modulePresentation={modulePresentation}
      platformSurfaces={platformSurfaces}
      workspaceId={workspaceRef}
      workspaceName={workspaceName}
      role={workspaceRole ?? ""}
      currentUser={currentUser}
    >
      <EarlyAccessBanner />
      {children}
    </NavigationShell>
  );
}
