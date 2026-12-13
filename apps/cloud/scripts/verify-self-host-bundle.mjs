// CI harness only. Runs on a fresh host against the extracted artifact, with
// synthetic identity and business records. Never capture OTPs, keys, browser
// storage, provider bodies, raw error objects or screenshots in evidence.
import { calculateBundleQuote, verifyQuoteSurface, verifyReadOnlyQuote, verifyRevokedQuote } from "./bundle-quote-checks.mjs";
import { chromium, devices } from "@playwright/test";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
const requireMcp = createRequire(new URL("../../mcp/package.json", import.meta.url));
const { Client } = requireMcp("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = requireMcp("@modelcontextprotocol/sdk/client/stdio.js");
const base = "http://localhost:3000";
const bundle = process.env.RUNORY_BUNDLE_DIR;
const commit = process.env.RUNORY_EXPECTED_COMMIT;
const imageId = process.env.RUNORY_EXPECTED_IMAGE_ID;
const artifactId = process.env.RUNORY_CANDIDATE_ARTIFACT_ID;
const reportPath = process.env.RUNORY_CONSUMER_REPORT;
const browserProfile = process.env.RUNORY_CONSUMER_BROWSER;
const email = "bundle-owner@runory.invalid";
const companyName = "B1 distributed bundle synthetic customer";
let stage = "preconditions", browser;
const checks = [];
const assert = (ok, reason) => { if (!ok) throw new Error(reason); };
const pass = name => { checks.push(name); console.log(JSON.stringify({check:name,status:"PASS"})); };
function toolPayload(result) {
  assert(!result.isError && Array.isArray(result.content) && result.content[0]?.type === "text", "invalid_mcp_result");
  return JSON.parse(result.content[0].text);
}
try {
  assert(bundle && reportPath && /^[a-f0-9]{40}$/.test(commit ?? "") &&
    /^sha256:[a-f0-9]{64}$/.test(imageId ?? "") && /^\d+$/.test(artifactId ?? ""), "missing_release_context");
  assert(["desktop-chromium","mobile-chromium"].includes(browserProfile ?? ""), "invalid_consumer_browser_profile");
  browser = await chromium.launch({headless:true});
  const context = await browser.newContext({
    ...devices[browserProfile === "mobile-chromium" ? "Pixel 7" : "Desktop Chrome"],
    locale:"en-US",
  });
  // No external images, analytics or other provider requests in the browser.
  await context.route("**/*", route => {
    try { if (new URL(route.request().url()).origin === base) return route.continue(); }
    catch {}
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);

  stage = "owner-browser-login";
  await page.goto(base + "/en/login", {waitUntil:"domcontentloaded"});
  await page.locator("#email").fill(email);
  const challengePromise = page.waitForResponse(r => r.url() === base + "/api/auth/request-otp" && r.request().method() === "POST");
  await page.locator('form button[type="submit"]').click();
  const challengeResponse = await challengePromise;
  const challenge = await challengeResponse.json();
  assert(challengeResponse.ok() && challenge.success && challenge.data.delivery === "operator" &&
    !("devCode" in challenge.data), "operator_challenge_contract");
  await page.getByText("bash runory.sh code",{exact:true}).waitFor();
  // The pseudo-terminal represents the synthetic human owner in this test.
  // Real Agents must not retrieve or handle an owner's OTP.
  const privateCode = execFileSync("script",["-qec","bash runory.sh code","/dev/null"],{
    cwd:bundle, encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:30_000,
  });
  const match = privateCode.match(/(?:^|\n)(\d{6})\r?(?:\n|$)/);
  assert(match, "terminal_otp_unavailable");
  await page.locator("#code").fill(match[1]);
  const loginPromise = page.waitForResponse(r => r.url() === base + "/api/auth/verify-otp" && r.request().method() === "POST");
  await page.locator('form button[type="submit"]').click();
  const loginResponse = await loginPromise;
  assert(loginResponse.ok() && (await loginResponse.json()).success, "owner_login_failed");
  await page.waitForURL(url => !url.pathname.endsWith("/login"));
  await page.waitForLoadState("domcontentloaded");
  const browserIdentity = await page.evaluate(async () => (await fetch("/api/auth/me", { cache:"no-store" })).json());
  assert(browserIdentity.success && browserIdentity.data.authenticated && browserIdentity.data.principal.email === email, "browser_cookie_not_accepted_by_runtime");
  const cookies = await context.cookies(base);
  assert(cookies.some(c => c.name === "platform_session" && c.secure && c.httpOnly), "browser_cookie_not_secure");
  async function request(path,method="GET",body,expected=200) {
    const r = await context.request.fetch(base+path,{method,
      headers:{"X-Requested-With":"XMLHttpRequest","Content-Type":"application/json"},
      ...(body===undefined?{}:{data:body}),timeout:300_000,maxRedirects:0});
    const j = await r.json();
    assert(r.status()===expected && j.success===true, "unexpected_authorized_http_result");
    return j.data;
  }
  const me = await request("/api/auth/me");
  assert(me.authenticated && me.principal.email===email && me.workspaces.length===1 &&
    me.workspaces[0].organizationRole==="owner","owner_session_not_authorized");
  const workspaceId=me.workspaces[0].workspaceId;
  const workspaceSlug=me.workspaces[0].workspaceSlug ?? me.workspaces[0].slug;
  assert(workspaceId && workspaceSlug, "missing_workspace_identity");
  const ws="/api/workspaces/"+encodeURIComponent(workspaceId);
  pass("real_chromium_owner_login_secure_cookie");

  const keyPage=base+"/w/"+encodeURIComponent(workspaceSlug)+"/api-keys";
  const button=name=>page.getByRole("button",{name,exact:true});
  // Use the same owner-facing controls as a clean installation. No secret
  // leaves this disposable harness, including on a failed assertion.
  async function withKey(label, grant, test) {
    stage="owner-key-"+label;
    const keyName="Bundle "+label;
    await page.goto(keyPage,{waitUntil:"domcontentloaded"});
    await page.getByLabel("Key name",{exact:true}).fill(keyName);
    if (grant) await page.getByRole("checkbox",{name:grant.label,exact:true}).check();
    const issued=page.waitForResponse(r=>r.url().endsWith("/api-keys")&&r.request().method()==="POST");
    await button("Create key").click();
    const response=await issued;
    const key=(await response.json()).data;
    const expected=grant?["workspace:read",grant.scope]:["workspace:read"];
    assert(response.status()===201&&key.token&&key.id&&key.workspaceId===workspaceId&&
      key.scopes.length===expected.length&&expected.every(s=>key.scopes.includes(s)),"wrong_key_scopes");
    await page.getByText("RUNORY_WORKSPACE_ID="+workspaceId,{exact:true}).waitFor();
    await button("I have saved it").click();
    stage="mcp-connect-"+label;
    const transport=new StdioClientTransport({command:"bash",args:["runory.sh","mcp"],cwd:bundle,
      env:{RUNORY_API_KEY:key.token,RUNORY_WORKSPACE_ID:workspaceId},stderr:"pipe"});
    transport.stderr?.on("data",()=>{});
    const client=new Client({name:"runory-bundle-acceptance",version:"1.0.0"},{capabilities:{}});
    const call=async(name,args={})=>toolPayload(await client.callTool({name,arguments:args},undefined,{timeout:60_000}));
    try {
      await client.connect(transport,{timeout:30_000});
      const result=await test(call,client);
      stage="owner-revoke-"+label;
      await page.getByRole("listitem").filter({hasText:keyName}).getByRole("button",{name:"Revoke",exact:true}).click();
      const deleted=page.waitForResponse(r=>r.url().endsWith("/api-keys/"+key.id)&&r.request().method()==="DELETE");
      await button("Confirm revoke").click();
      assert((await deleted).ok(),"key_revoke_failed");
      assert((await call("pack.list")).code==="AUTH_REQUIRED","revoked_key_not_denied");
      if (result?.quote) await verifyRevokedQuote(client, result.quote);
      return result;
    } finally {
      await client.close().catch(()=>{});
      await transport.close().catch(()=>{});
    }
  }

  stage="bundle-pack-install";
  const available=await request(ws+"/packs");
  assert(available.length===2 && ["fsm-pack","sales-quote-pack"].every(id=>available.some(p=>p.packId===id&&!p.installed)), "bundled_catalog_scope");
  const {starter,mcpVersion}=await withKey("discovery",null,async(call,client)=>{
    stage="bundled-starter-preview";
    const {tools}=await client.listTools({}, {timeout:20_000});
    assert(["pack.list","record.list","extension.preview","starter.plan","starter.apply","starter.readiness",
      "technician.create_dispatchable","work_order.triage","work_order.create_visit"].every(name=>tools.some(t=>t.name===name)), "missing_bundled_tools");
    const mcpVersion=verifyQuoteSurface(client.getServerVersion(), tools);
    pass("bundled_stdio_mcp_quote_tools");
    const plan=await call("starter.plan");
    assert(plan.workspaceId===workspaceId&&plan.canApply&&plan.pack.id==="fsm-pack"&&
      !plan.pack.includeDemoData&&plan.modules.length>0&&plan.modules.every(m=>m.action==="install"),"unsafe_starter_preview");
    return {starter:{id:plan.template.id,version:plan.template.version},mcpVersion};
  });
  await withKey("setup",{label:"Configure workspace",scope:"extensions:manage"},async call=>{
    stage="bundled-starter-install";
    const status=await call("starter.apply",starter);
    assert(status.configured&&status.mappings.length===0&&status.forms.length>0,"incomplete_starter");
    await call("pack.install",{packId:"sales-quote-pack",includeDemoData:false});
    const packs=await call("pack.list");
    assert(packs.length===2&&packs.every(p=>p.installed&&p.installation?.demoDataStatus==="none"),"mcp_pack_install_failed");
  });
  pass("owner_scoped_starter_preview_and_application");

  const {record,quote}=await withKey("booking",{label:"Write records",scope:"records:write"},async(call,client)=>{
    stage="bundled-technician";
    const setup=await call("technician.create_dispatchable",{idempotencyKey:"bundle-tech"});
    const ready=await call("starter.readiness");
    const technicianId=setup.aggregate.id;
    assert(ready.ready&&ready.mappings.some(m=>m.self&&m.id===technicianId),"technician_not_ready");
    stage="bundled-first-records";
    async function create(objectKey,data) {
      const item=await call("record.create",{objectKey,data:JSON.stringify(data)});
      assert(item.id,"missing_record");
      // The create response omits database defaults such as aggregate_version.
      const saved=await call("record.get",{objectKey,recordId:item.id});
      assert(saved.id===item.id,"record_readback_failed");
      return saved;
    }
    const customer=await create("company",{name:companyName,lifecycle_stage:"customer"});
    const site=await create("service_site",{company_id:customer.id,name:"Synthetic kitchen",address:"1 Example Lane"});
    stage="bundled-quote-recalculation";
    const quote=await calculateBundleQuote(client,customer.id,site.id);
    pass("bundled_stdio_mcp_quote_recalculation_and_replay");
    stage="bundled-order";
    const order=await create("work_order",{company_id:customer.id,service_site_id:site.id,title:"Synthetic repair",source:"manual",priority:"high"});
    stage="bundled-first-triage";
    const triage=await call("work_order.triage",{workOrderId:order.id,expectedVersion:order.aggregate_version,idempotencyKey:"bundle-triage"});
    assert(triage.readBack?.workOrder?.status==="triaged","triage_failed");
    stage="bundled-first-dispatch";
    const start=Date.now()+7*86400000;
    const input={workOrderId:order.id,expectedVersion:triage.command.newVersion,technicianId,idempotencyKey:"bundle-visit",
      scheduledStart:new Date(start).toISOString(),scheduledEnd:new Date(start+3600000).toISOString()};
    const {readBack:r}=await call("work_order.create_visit",input);
    assert(r?.status==="verified"&&r.workOrder.company_id===customer.id&&r.workOrder.service_site_id===site.id&&
      r.visit.technician_id===technicianId&&r.schedule.status==="confirmed"&&r.schedule.conflictState==="none","booking_unverified");
    const retry=await call("work_order.create_visit",input);
    const visits=await call("record.list",{objectKey:"service_visit"});
    assert(retry.readBack?.schedule?.id===r.schedule.id&&visits.length===1&&visits[0].id===r.visit.id,"booking_replay_mismatch");
    return {record:customer,quote};
  });
  pass("bundled_packs_and_first_business_record");
  pass("bundled_stdio_mcp_confirmed_booking_and_replay");

  await withKey("verification",null,async(call,client)=>{
    stage="bundled-mcp";
    const packs=await call("pack.list");
    assert(Array.isArray(packs)&&packs.length===2&&packs.every(p=>p.installed),"mcp_pack_readback_failed");
    const records=await call("record.list",{objectKey:"company",search:companyName,limit:5});
    assert(Array.isArray(records)&&records.some(r=>r.id===record.id&&r.name===companyName),"mcp_record_readback_failed");
    const denied=await call("record.create",{objectKey:"company",data:JSON.stringify({name:"Denied"})});
    assert(!denied.id&&denied.code==="AUTH_FORBIDDEN","read_key_mutation_not_denied");
    stage="bundled-read-only-quote";
    await verifyReadOnlyQuote(client,quote);
    return {quote};
  });
  pass("bundled_stdio_mcp_quote_readback_and_revocation");
  pass("bundled_stdio_mcp_scoped_readback_and_revocation");

  stage="browser-business-readback";
  await page.goto(base+"/w/"+encodeURIComponent(workspaceSlug)+"/companies",{waitUntil:"domcontentloaded"});
  // SchemaTable renders both desktop rows and mobile cards in DOM order.
  // The first text match may be in the hidden responsive branch. Require
  // a uniquely visible exact record name in the current viewport instead.
  const companyText = page.getByText(companyName,{exact:true});
  const visibleCompany = companyText.filter({visible:true});
  try {
    await visibleCompany.waitFor({state:"visible",timeout:60_000});
    assert(await visibleCompany.count() === 1, "company_visible_match_not_unique");
  } catch {
    // Safe diagnostics: counts and route category only, never page text,
    // raw URLs, identifiers, cookies, credentials or screenshots.
    console.error(JSON.stringify({stage,check:"responsive_company_readback",
      onCompanyList: new URL(page.url()).pathname.endsWith("/companies"),
      exactMatches: await companyText.count().catch(()=>null),
      visibleMatches: await visibleCompany.count().catch(()=>null)}));
    throw new Error("company_not_uniquely_visible");
  }
  pass("company_visible_in_browser");

  await writeFile(reportPath,JSON.stringify({format:"runory.self-host.bundle-consumer/v1",status:"PASS",
    sourceCommit:commit,imageId,candidateArtifactId:artifactId,mcpVersion,checks,independentAgentTrial:false,
    browser:browserProfile,providerAcceptance:false},null,2)+"\n",{flag:"wx",mode:0o600});
} catch {
  console.error(JSON.stringify({stage,status:"FAIL",checks}));
  process.exitCode=1;
} finally {
  if (browser) await browser.close().catch(()=>{});
}
