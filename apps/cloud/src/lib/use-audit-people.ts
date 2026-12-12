"use client";

import { useEffect, useState } from "react";
import { useWorkspaceAccess } from "./api-hooks";
import { apiFetch } from "./api-fetch";
import { readableOperationalLabel } from "./operational-display";
import type { AccessDirectory } from "@/components/access/access-types";

export interface AuditPerson { name: string; avatarUrl: string | null }

/** Reuse the existing admin directory; do not broaden audit-reader access. */
export function useAuditPeople(workspaceId: string): Record<string, AuditPerson> {
  const { data: access, error } = useWorkspaceAccess(workspaceId);
  const allowed = !error && access?.workspaceRole === "admin";
  const [directory, setDirectory] = useState<{ workspaceId: string; people: Record<string, AuditPerson> } | null>(null);

  useEffect(() => {
    let active = true;
    setDirectory(null);
    if (!allowed) return;
    apiFetch<{ success: boolean; data?: AccessDirectory }>(`/api/workspaces/${workspaceId}/access/members`, { cache: "no-store" })
      .then(result => {
        if (!active || !result.success || !result.data?.canManage) return;
        const people: Record<string, AuditPerson> = {};
        for (const person of result.data.members) {
          const name = readableOperationalLabel(person.displayName);
          if (person.workspaceRole && name) people[person.userId] = { name, avatarUrl: person.avatarUrl };
        }
        setDirectory({ workspaceId, people });
      })
      .catch(() => { if (active) setDirectory(null); });
    return () => { active = false; };
  }, [workspaceId, allowed]);

  return allowed && directory?.workspaceId === workspaceId ? directory.people : {};
}
