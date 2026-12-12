import { TABLES } from "./contracts";
import { queryOne } from "./db";

// A template preference alone does not enable layout changes. Keep the
// applied order stable across catalog changes and preserve extra modules.
export async function starterLayout(workspaceId: string) {
  const row = await queryOne<{ navigation_json: string; widgets_json: string; template_id: string; template_version: string }>(
    `SELECT * FROM ${TABLES.starterApplications} WHERE workspace_id=?`, [workspaceId]);
  if (!row) return null;
  return {
    id: row.template_id, version: row.template_version,
    navigation: JSON.parse(row.navigation_json) as string[],
    widgets: JSON.parse(row.widgets_json) as string[],
  };
}
export function templateOrder<T>(items: T[], order: string[], key: (item: T) => string) {
  const index = (item: T) => {
    const position = order.indexOf(key(item));
    return position < 0 ? order.length : position;
  };
  return items.sort((a, b) => index(a) - index(b));
}
