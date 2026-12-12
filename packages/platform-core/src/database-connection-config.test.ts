import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "@libsql/client";
import { getDatabaseConnectionConfig } from "./database-connection-config";

afterEach(() => vi.unstubAllEnvs());

describe("database connection configuration", () => {
  it("leaves implicit local-file selection to the runtime only when no pair is configured", () => {
    expect(getDatabaseConnectionConfig({})).toBeUndefined();
    expect(getDatabaseConnectionConfig({ LIBSQL_AUTH_TOKEN: "", TURSO_AUTH_TOKEN: " " })).toBeUndefined();
  });

  it("prefers the complete LIBSQL pair over the native Turso pair", () => {
    expect(getDatabaseConnectionConfig({
      LIBSQL_URL: " libsql://primary.invalid ", LIBSQL_AUTH_TOKEN: " primary-token ",
      TURSO_DATABASE_URL: "libsql://secondary.invalid", TURSO_AUTH_TOKEN: "secondary-token",
    })).toEqual({ source: "libsql", url: "libsql://primary.invalid", authToken: "primary-token", isRemote: true });
  });

  it("selects the native Turso pair without borrowing a token for a partially configured primary URL", () => {
    const native = { TURSO_DATABASE_URL: "libsql://native.invalid", TURSO_AUTH_TOKEN: "native-token" };
    expect(getDatabaseConnectionConfig(native)).toEqual({
      source: "turso", url: native.TURSO_DATABASE_URL, authToken: native.TURSO_AUTH_TOKEN, isRemote: true,
    });
    expect(getDatabaseConnectionConfig({ ...native, LIBSQL_URL: "libsql://primary.invalid" })).toEqual({
      source: "libsql", url: "libsql://primary.invalid", isRemote: true,
    });
    // Unauthenticated remote libSQL remains supported by the runtime. The
    // required production backup separately demands a source credential.
    expect(getDatabaseConnectionConfig({ TURSO_DATABASE_URL: native.TURSO_DATABASE_URL })).toEqual({
      source: "turso", url: native.TURSO_DATABASE_URL, isRemote: true,
    });
  });

  it("keeps an explicitly local connection local despite an unused native cloud pair", () => {
    expect(getDatabaseConnectionConfig({
      LIBSQL_URL: "file:/data/platform.db", LIBSQL_AUTH_TOKEN: "",
      TURSO_DATABASE_URL: "libsql://cloud.invalid", TURSO_AUTH_TOKEN: "unused-cloud-token",
    })).toEqual({ source: "libsql", url: "file:/data/platform.db", isRemote: false });
  });

  it.each([
    [{ LIBSQL_AUTH_TOKEN: "never-print-token", TURSO_DATABASE_URL: "libsql://native.invalid", TURSO_AUTH_TOKEN: "native-token" }, "LIBSQL_URL"],
    [{ LIBSQL_URL: " ", TURSO_DATABASE_URL: "libsql://native.invalid", TURSO_AUTH_TOKEN: "native-token" }, "LIBSQL_URL"],
    [{ TURSO_AUTH_TOKEN: "never-print-token" }, "TURSO_DATABASE_URL"],
    [{ TURSO_DATABASE_URL: "" }, "TURSO_DATABASE_URL"],
  ])("rejects an incomplete selected configuration instead of using another database", (env, key) => {
    expect(() => getDatabaseConnectionConfig(env)).toThrow(`${key} is required for the selected database configuration`);
  });

  it.each([
    ["file:/tmp/local.db", false], ["file:./relative.db", false],
    ["libsql://native.invalid", true], ["https://native.invalid", true], ["http://127.0.0.1:8080", true],
  ])("classifies the selected native connection for transaction handling: %s", (url, isRemote) => {
    expect(getDatabaseConnectionConfig({ TURSO_DATABASE_URL: url })?.isRemote).toBe(isRemote);
  });

  it("opens the native pair through the real lazy database client without an implicit fallback", async () => {
    const directory = await mkdtemp(join(tmpdir(), "runory-native-db-test-"));
    const previousClient = globalThis.__platformDb;
    globalThis.__platformDb = undefined;
    vi.stubEnv("LIBSQL_URL", undefined);
    vi.stubEnv("LIBSQL_AUTH_TOKEN", undefined);
    vi.stubEnv("TURSO_DATABASE_URL", `file:${join(directory, "native.db")}`);
    vi.stubEnv("TURSO_AUTH_TOKEN", undefined);
    try {
      const { db } = await import("./db");
      await db.execute("CREATE TABLE native_pair_proof (id TEXT PRIMARY KEY)");
      await db.execute("INSERT INTO native_pair_proof VALUES ('synthetic')");
      expect((await db.execute("SELECT id FROM native_pair_proof")).rows[0].id).toBe("synthetic");
      expect((await db.execute("PRAGMA database_list")).rows[0].file).toBe(join(directory, "native.db"));
    } finally {
      (globalThis.__platformDb as Client | undefined)?.close();
      globalThis.__platformDb = previousClient;
      await rm(directory, { recursive: true, force: true });
    }
  });
});
