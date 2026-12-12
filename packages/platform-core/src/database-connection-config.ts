type Environment = Record<string, string | undefined>;

export interface DatabaseConnectionConfig {
  source: "libsql" | "turso";
  url: string;
  authToken?: string;
  isRemote: boolean;
}

/**
 * Select a connection without opening it or importing the application runtime.
 * Existing LIBSQL settings take precedence over the native Vercel Turso pair.
 * Never borrow a token from the other pair or silently open a local database
 * when a selected pair has only a token or an explicitly empty URL.
 */
export function getDatabaseConnectionConfig(env: Environment = process.env): DatabaseConnectionConfig | undefined {
  const source = env.LIBSQL_URL !== undefined || Boolean(env.LIBSQL_AUTH_TOKEN?.trim())
    ? "libsql"
    : env.TURSO_DATABASE_URL !== undefined || Boolean(env.TURSO_AUTH_TOKEN?.trim())
      ? "turso"
      : undefined;
  if (!source) return undefined;

  const urlKey = source === "libsql" ? "LIBSQL_URL" : "TURSO_DATABASE_URL";
  const tokenKey = source === "libsql" ? "LIBSQL_AUTH_TOKEN" : "TURSO_AUTH_TOKEN";
  const url = env[urlKey]?.trim();
  if (!url) throw new Error(`${urlKey} is required for the selected database configuration`);
  const authToken = env[tokenKey]?.trim();
  return { source, url, ...(authToken ? { authToken } : {}), isRemote: !url.startsWith("file:") };
}
