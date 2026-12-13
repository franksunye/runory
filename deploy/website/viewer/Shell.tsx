import NavigationShell from "@/components/NavigationShell";

const workspaceId = "acme";
const packs = [{
  packId: "fsm-pack",
  packName: "Field Service Management Pack",
  category: "field_service",
  installedAt: "2026-01-01T00:00:00Z",
}];

// The public sample exposes only these three FSM modules alongside Dashboard and Planning.
const navigation = [
  { moduleId: "runory.company", label: "Company", route: "/companies", icon: "building", sortOrder: 10 },
  { moduleId: "runory.work-order", label: "Work Order", route: "/work-orders", icon: "clipboard-list", sortOrder: 35 },
  { moduleId: "runory.service-visit", label: "Service Visit", route: "/service-visits", icon: "calendar", sortOrder: 45 },
].map((item) => ({ ...item, id: item.moduleId, workspaceId, enabled: true }));
const modulePackMap = Object.fromEntries(navigation.map(({ moduleId }) => [moduleId, packs[0].packId]));

export default function Shell({ children }: { children: React.ReactNode }) {
  return (
    <NavigationShell
      visitor
      role="viewer"
      workspaceId={workspaceId}
      workspaceName="Acme Service Co."
      navigation={navigation}
      packs={packs}
      modulePackMap={modulePackMap}
      platformSurfaces={["planning"]}
    >
      {children}
    </NavigationShell>
  );
}
