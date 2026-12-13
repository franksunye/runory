import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { resolveRecordVisibility } from "@runory/platform-core";
import { GET } from "./route";
import { formatQuoteAmount } from "@/lib/money";

const {quote,fetchRecord,audit} = vi.hoisted(() => ({
  quote: {id:"q",aggregate_version:7,status:"sent",revision_number:2,company_id:"c",contact_id:"p",service_site_id:"s",currency:"USD",grand_total:1},
  fetchRecord: vi.fn(), audit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireWorkspaceContext: async () => ({workspaceId:"ws",ctx:{requestId:"request",workspaceRole:"viewer",principal:{userId:"reader"}}}),
}));
vi.mock("@runory/platform-core", async importOriginal => ({
  ...await importOriginal<typeof import("@runory/platform-core")>(),
  resolveRecordVisibility:vi.fn(async () => ({canRead:true, rowFilterSql:null, rowFilterArgs:[]})),
  getRecord:fetchRecord, writeAuditEvent:audit, getWorkspace:vi.fn(async () => ({name:"Workshop"})),
  queryAll:vi.fn(async () => []),
}));

const request = (rev = "2") => GET(new NextRequest("https://example.test/document?revision=" + rev), {
  params:Promise.resolve({id:"ws",quoteId:"q"}),
});

beforeEach(() => {
  vi.clearAllMocks();
  fetchRecord.mockImplementation(async (_ws: string, key: string,_id: string,options: {visibilityScope?:unknown}) =>
    key === "quote" ? quote : options?.visibilityScope ? undefined : {name:"Private customer"});
});

describe("authorized mobile quote output", () => {
  it.each([["USD",1249.5,"$1,249.50"],["CNY",29.05,"CN¥29.05"],["JPY",4200,"¥4,200"]] as const)(
    "uses the stored %s major-unit amount on both surfaces", async (currency,amount,expected) => {
      Object.assign(quote,{currency,grand_total:amount});
      expect(formatQuoteAmount(amount,currency)).toBe(expected);
      const result = await request();
      expect(result.status).toBe(200);
      const content = await result.text();
      expect(content).toContain(">" + expected + "<");
      expect(content).not.toContain("Private customer");
      expect(fetchRecord).toHaveBeenCalledTimes(5);
      expect(audit).toHaveBeenCalledWith(expect.objectContaining({
        action:"quote.document_generated",actorId:"reader",entityId:"q",after:expect.objectContaining({revision:2}),
      }));
    });
  it("keeps the customer address and phone out of the provider section", async () => {
    fetchRecord.mockImplementation(async (_ws: string, key: string) => key === "quote" ? quote :
      key === "company" ? {name:"Customer A",address:"12 Maple Street",phone:"555-0123"} : undefined);
    const content = await (await request()).text();
    const [provider, customer] = content.split("<h3>Provider</h3>")[1].split("<h3>Customer / Contact</h3>");
    expect(provider).toContain("Workshop");
    expect(provider).not.toMatch(/12 Maple Street|555-0123/);
    expect(customer).toContain("12 Maple Street");
    expect(customer).toContain("555-0123");
  });
  it("does not generate a document when line access is missing",async () => {
    vi.mocked(resolveRecordVisibility).mockResolvedValueOnce({canRead:false,rowFilterSql:null,rowFilterArgs:[]});
    expect((await request()).status).toBe(403);
    expect(audit).not.toHaveBeenCalled();
  });
  it("does not audit stale revisions as generated documents", async () => {
    expect((await request("1")).status).toBe(404);
    expect(audit).not.toHaveBeenCalled();
  });
  it("does not replace an unknown currency or a missing total", () => {
    for (const amount of [null,undefined,"",false,NaN,Infinity,"0x10","bad"]) expect(formatQuoteAmount(amount,"USD")).toBe("—");
    for (const currency of [null,undefined,"","not-a-code"]) expect(formatQuoteAmount(20,currency)).toBe("—");
    expect(formatQuoteAmount("0","USD")).toBe("$0.00");
  });
});

describe("machine-readable quote document", () => {
  it("uses the authorized revision and stored amounts without loading customer data", async () => {
    Object.assign(quote, { currency: "USD", grand_total: 125.5, notes: "private notes", status: "draft" });
    const r = await request("2&format=json");
    expect(r.headers.get("cache-control")).toContain("no-store");
    const body = await r.json();
    expect(body.data).toMatchObject({
      quoteId: "q", revision: 2, grandTotal: 125.5, amountUnit: "major", watermark: true, lines: [],
    });
    expect(JSON.stringify(body)).not.toContain("private notes");
    expect(fetchRecord).toHaveBeenCalledTimes(2);
    expect(fetchRecord.mock.calls.every(args => args[1] === "quote")).toBe(true);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "quote.document_generated", after: expect.objectContaining({ format: "json", revision: 2 }),
    }));
  });

  it("rejects a line edit during inspection even if the revision number stays the same", async () => {
    fetchRecord.mockResolvedValueOnce(quote).mockResolvedValueOnce({ ...quote, aggregate_version: 8 });
    const result = await request("2&format=json");
    expect(result.status).toBe(409);
    expect((await result.json()).error.code).toBe("VERSION_CONFLICT");
    expect(audit).not.toHaveBeenCalled();
  });

  it("requires an explicit current revision and full line visibility", async () => {
    const missing = await GET(new NextRequest("https://example.test/document?format=json"), {
      params: Promise.resolve({ id: "ws", quoteId: "q" }),
    });
    expect(missing.status).toBe(400);
    expect((await request("3&format=json")).status).toBe(404);
    vi.mocked(resolveRecordVisibility).mockResolvedValueOnce({ canRead: true, rowFilterSql: "owner_id = ?", rowFilterArgs: ["reader"] });
    expect((await request("2&format=json")).status).toBe(403);
    expect(audit).not.toHaveBeenCalled();
  });
});
