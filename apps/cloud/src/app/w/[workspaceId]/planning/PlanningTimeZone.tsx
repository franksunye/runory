"use client";

import { createContext, useContext, type ReactNode } from "react";

// Formatting context only; appointment data and date/view choices stay in the
// owning page. Undefined keeps ordinary workspaces in their browser timezone.
const PlanningTimeZone = createContext<string | undefined>(undefined);
export function PlanningTimeZoneProvider({ timeZone, children }: { timeZone?: string; children: ReactNode }) {
  return <PlanningTimeZone.Provider value={timeZone}>{children}</PlanningTimeZone.Provider>;
}
export const usePlanningTimeZone = () => useContext(PlanningTimeZone);
