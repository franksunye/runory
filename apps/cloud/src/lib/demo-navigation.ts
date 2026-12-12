/** Keep server-selected Demo entry points inside the verified workspace. */
export function isDemoDestination(path: string, workspaceSlug: string): boolean {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(workspaceSlug)) return false;
  const base = `/w/${workspaceSlug}`;
  if ([base, `${base}/calls`, `${base}/my-work`, `${base}/companies`, `${base}/work-orders`].includes(path)) return true;
  if (!path.startsWith(`${base}/work-orders/`)) return false;
  return /^[a-zA-Z0-9_-]{3,100}\?tab=handoff$/.test(path.slice(`${base}/work-orders/`.length));
}
