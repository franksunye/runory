import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ApiFetchError, apiFetch, apiPost, apiPatch, apiDelete } from "@/lib/api-fetch";
import { activateDeviceDraftIdentity, deviceDraftSnapshot, isDeviceDraftIdentityActive, readDeviceDraft, writeDeviceDraft, type DeviceDraftScope } from "@/lib/mobile-device-draft";

// ── Helpers ──

/**
 * Create a mock Response object whose json() resolves with `body`.
 * Use for JSON responses (both ok and error).
 */
function mockResponse(ok: boolean, status: number, body: unknown): Response {
  const statusTexts: Record<number, string> = {
    200: "OK",
    400: "Bad Request",
    404: "Not Found",
    500: "Internal Server Error",
  };
  return {
    ok,
    status,
    statusText: statusTexts[status] ?? "Unknown",
    headers: new Headers(),
    json: async () => body,
    clone: function () {
      return this;
    },
  } as unknown as Response;
}

/**
 * Create a mock Response whose json() rejects — simulating an HTML error
 * page (e.g. Next.js 404/500 page) that cannot be parsed as JSON.
 */
function mockHtmlResponse(status: number): Response {
  const statusTexts: Record<number, string> = {
    400: "Bad Request",
    404: "Not Found",
    500: "Internal Server Error",
  };
  return {
    ok: false,
    status,
    statusText: statusTexts[status] ?? "Unknown",
    headers: new Headers(),
    json: async () => {
      throw new SyntaxError(
        "Unexpected token '<', '<!DOCTYPE'... is not valid JSON",
      );
    },
    clone: function () {
      return this;
    },
  } as unknown as Response;
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

// ── apiFetch ──

describe("apiFetch", () => {
  it.each([401, 403, 404])("retains HTTP %i so denied work can be cleared without parsing messages", async (status) => {
    vi.spyOn(global, "fetch").mockResolvedValue(mockResponse(false, status, {
      error: { message: "Workspace unavailable", code: "SCOPE_UNAVAILABLE" },
    }));
    const error = await apiFetch("/api/workspaces/private").catch((cause) => cause);
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ApiFetchError);
    expect(error).toMatchObject({ status, message: "Workspace unavailable", code: "SCOPE_UNAVAILABLE" });
  });

  it("preserves a denial status when its body is an HTML error page", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(mockHtmlResponse(404));
    await expect(apiFetch("/api/workspaces/missing")).rejects.toMatchObject({ status: 404 });
  });

  it("returns parsed JSON when response is ok (200)", async () => {
    const mockData = { success: true, data: { id: "123" } };
    vi.spyOn(global, "fetch").mockResolvedValue(
      mockResponse(true, 200, mockData),
    );

    const result = await apiFetch("/api/test");
    expect(result).toEqual(mockData);
  });

  it("throws Error with server error message when response is not ok and body is JSON with error.message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const errorBody = {
      error: { message: "Validation failed: name is required" },
    };
    vi.spyOn(global, "fetch").mockResolvedValue(
      mockResponse(false, 400, errorBody),
    );

    await expect(apiFetch("/api/test")).rejects.toThrow(
      "Validation failed: name is required",
    );
  });

  it("throws Error with HTTP status when response is not ok and body is HTML (not JSON)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(global, "fetch").mockResolvedValue(mockHtmlResponse(500));

    await expect(apiFetch("/api/test")).rejects.toThrow(
      "Request failed: 500 Internal Server Error",
    );
  });

  it("throws Error with server message when response is 404", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(global, "fetch").mockResolvedValue(
      mockResponse(false, 404, { error: { message: "Not found" } }),
    );

    await expect(apiFetch("/api/test")).rejects.toThrow("Not found");
  });

  it("throws Error with server message when response is 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(global, "fetch").mockResolvedValue(
      mockResponse(false, 500, { error: { message: "Server error" } }),
    );

    await expect(apiFetch("/api/test")).rejects.toThrow("Server error");
  });

  it("passes through custom headers from init parameter", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    const customHeaders = {
      Authorization: "Bearer token-123",
      "X-Custom-Header": "custom-value",
    };

    await apiFetch("/api/test", { headers: customHeaders });

    expect(fetchSpy).toHaveBeenCalledWith("/api/test", {
      headers: customHeaders,
    });
  });

  it("works with cache: 'no-store' option", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    await apiFetch("/api/test", { cache: "no-store" });

    expect(fetchSpy).toHaveBeenCalledWith("/api/test", {
      cache: "no-store",
    });
  });
});

// ── apiPost ──

describe("apiPost", () => {
  it("sets Content-Type: application/json header", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    await apiPost("/api/test", { foo: "bar" });

    const callArgs = fetchSpy.mock.calls[0];
    const init = callArgs[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("sets X-Requested-With: XMLHttpRequest header", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    await apiPost("/api/test", { foo: "bar" });

    const callArgs = fetchSpy.mock.calls[0];
    const init = callArgs[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Requested-With"]).toBe("XMLHttpRequest");
  });

  it("JSON.stringify's the body", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    const body = { foo: "bar", num: 42 };
    await apiPost("/api/test", body);

    const callArgs = fetchSpy.mock.calls[0];
    const init = callArgs[1] as RequestInit;
    expect(init.body).toBe(JSON.stringify(body));
  });

  it("returns parsed JSON when successful", async () => {
    const mockData = { success: true, id: "new-record" };
    vi.spyOn(global, "fetch").mockResolvedValue(
      mockResponse(true, 200, mockData),
    );

    const result = await apiPost("/api/test", { foo: "bar" });
    expect(result).toEqual(mockData);
  });

  it("throws on non-ok response", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(global, "fetch").mockResolvedValue(
      mockResponse(false, 500, { error: { message: "Server error" } }),
    );

    await expect(apiPost("/api/test", { foo: "bar" })).rejects.toThrow(
      "Server error",
    );
  });
});

// ── apiPatch ──

describe("apiPatch", () => {
  it("sets Content-Type: application/json header", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    await apiPatch("/api/test", { foo: "bar" });

    const callArgs = fetchSpy.mock.calls[0];
    const init = callArgs[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("sets X-Requested-With: XMLHttpRequest header", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    await apiPatch("/api/test", { foo: "bar" });

    const callArgs = fetchSpy.mock.calls[0];
    const init = callArgs[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Requested-With"]).toBe("XMLHttpRequest");
  });

  it("JSON.stringify's the body", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    const body = { foo: "bar", num: 42 };
    await apiPatch("/api/test", body);

    const callArgs = fetchSpy.mock.calls[0];
    const init = callArgs[1] as RequestInit;
    expect(init.body).toBe(JSON.stringify(body));
  });

  it("returns parsed JSON when successful", async () => {
    const mockData = { success: true, updated: true };
    vi.spyOn(global, "fetch").mockResolvedValue(
      mockResponse(true, 200, mockData),
    );

    const result = await apiPatch("/api/test", { foo: "bar" });
    expect(result).toEqual(mockData);
  });
});

// ── apiDelete ──

describe("apiDelete", () => {
  it("sets X-Requested-With: XMLHttpRequest header", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    await apiDelete("/api/test");

    const callArgs = fetchSpy.mock.calls[0];
    const init = callArgs[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Requested-With"]).toBe("XMLHttpRequest");
  });

  it("does NOT set Content-Type (no body)", async () => {
    const mockData = { success: true };
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(mockResponse(true, 200, mockData));

    await apiDelete("/api/test");

    const callArgs = fetchSpy.mock.calls[0];
    const init = callArgs[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBeUndefined();
  });

  it("returns parsed JSON when successful", async () => {
    const mockData = { success: true, deleted: true };
    vi.spyOn(global, "fetch").mockResolvedValue(
      mockResponse(true, 200, mockData),
    );

    const result = await apiDelete("/api/test");
    expect(result).toEqual(mockData);
  });
});

describe("device recovery follows authoritative authentication and workspace access", () => {
  function device() {
    const data = new Map<string, string>();
    const storage = {
      get length() { return data.size; },
      key: (index: number) => [...data.keys()][index] ?? null,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
    };
    vi.stubGlobal("window", {localStorage: storage, dispatchEvent: vi.fn()});
    const scope: DeviceDraftScope = {
      userId: "tech-a", workspaceId: "workspace-a", workspaceRouteId: "friendly-a", workItemId: "task-a", workItemVersion: 1,
      formDefinitionId: "form", formVersionId: null, subjectType: null, subjectId: null,
      schema: JSON.stringify({blocks: [{id: "note", block_type: "field", field_type: "text"}]}),
    };
    const lease = activateDeviceDraftIdentity(scope.userId)!;
    writeDeviceDraft(scope, lease, deviceDraftSnapshot([{id: "note", block_type: "field", field_type: "text"}], {note: "Unsent"}));
    return {storage, scope, lease};
  }

  it("pauses expired sessions without exposing copies and permits same-user recovery after fresh authentication", async () => {
    const {scope, lease} = device();
    vi.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({error: {message: "Sign in"}}), {status: 401}));
    await expect(apiFetch("/api/workspaces/workspace-a/my-work/task-a")).rejects.toThrow("Sign in");
    expect(isDeviceDraftIdentityActive(lease)).toBe(false);
    expect(readDeviceDraft(scope, lease).status).toBe("unavailable");
    const reauthenticated = activateDeviceDraftIdentity(scope.userId)!;
    expect(readDeviceDraft(scope, reauthenticated).status).toBe("found");
  });

  it("also pauses when the session endpoint returns authenticated:false with HTTP 200", async () => {
    const {scope, lease} = device();
    vi.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({success: true, data: {authenticated: false}})));
    await apiFetch("/api/auth/me");
    expect(isDeviceDraftIdentityActive(lease)).toBe(false);
    expect(readDeviceDraft(scope, activateDeviceDraftIdentity(scope.userId)!).status).toBe("found");
  });

  it.each(["/api/auth/logout", "/api/auth/sessions"])("clears all device copies on acknowledged sign-out through %s", async (url) => {
    const {storage, lease} = device();
    vi.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({success: true})));
    await apiPost(url);
    expect(storage.length).toBe(0);
    expect(isDeviceDraftIdentityActive(lease)).toBe(false);
  });

  it("honors the server's explicit UI-clear header", async () => {
    const {storage} = device();
    vi.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({success: true}), {headers: {"X-Runory-Clear-UI-State": "true"}}));
    await apiFetch("/api/auth/logout");
    expect(storage.length).toBe(0);
  });

  it.each([403, 404])("clears revoked/removed workspace copies on an authoritative access response %s, keeping another workspace", async (status) => {
    const {scope, lease} = device();
    const other = {...scope, workspaceId: "workspace-b", workspaceRouteId: "friendly-b"};
    writeDeviceDraft(other, lease, deviceDraftSnapshot([{id: "note", block_type: "field"}], {note: "Keep"}));
    vi.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({error: {message: "Unavailable"}}), {status}));
    await expect(apiFetch("/api/workspaces/friendly-a", {cache: "no-store"})).rejects.toThrow("Unavailable");
    expect(isDeviceDraftIdentityActive(lease)).toBe(false);
    const fresh = activateDeviceDraftIdentity(scope.userId)!;
    expect(readDeviceDraft(scope, fresh).status).toBe("none");
    expect(readDeviceDraft(other, fresh).status).toBe("found");
  });

  it("does not erase unsent inputs for ordinary command permission errors or network failures", async () => {
    const {scope, lease} = device();
    const fetch = vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({error: {message: "Forbidden"}}), {status: 403}));
    await expect(apiPost("/api/workspaces/workspace-a/commands/form_submission.save_draft", {})).rejects.toThrow("Forbidden");
    expect(readDeviceDraft(scope, lease).status).toBe("found");
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(apiFetch("/api/workspaces/workspace-a")).rejects.toThrow("Failed to fetch");
    expect(readDeviceDraft(scope, lease).status).toBe("found");
    expect(isDeviceDraftIdentityActive(lease)).toBe(true);
  });
});
