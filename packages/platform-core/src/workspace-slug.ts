const SAFE_WORKSPACE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isSafeWorkspaceSlug(slug: string) {
  return slug.length <= 32 && SAFE_WORKSPACE_SLUG.test(slug);
}

export function createWorkspaceSlug(name: string, id: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20)
    .replace(/-+$/g, "");
  const suffix = id.replace(/[^a-z0-9]/gi, "").slice(-10).toLowerCase();
  return `${base || "w"}-${suffix}`;
}
