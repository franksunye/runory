// CI harness only. Runs on a fresh host against the extracted artifact, with
// synthetic identity and business records. Never capture OTPs, keys, browser
// storage, provider bodies, raw error objects or screenshots in evidence.
import { chromium, devices } from "@playwright/test";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { run } from "./independent.mjs";
import { isDeepStrictEqual } from "node:util";
const requireMcp = createRequire(new URL("../../mcp/package.json", import.meta.url));
const { Client } = requireMcp("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = requireMcp("@modelcontextprotocol/sdk/client/stdio.js");
const base = "http://localhost:3000";
const bundle = process.env.RUNORY_BUNDLE_DIR;
const started = Date.now();
const email = "bundle-owner@runory.invalid";
const companyName = "Hazel Apartments";
let stage = "preconditions", browser;
const checks = [];
const assert = (ok, reason) => { if (!ok) throw new Error(reason); };
const pass = name => { checks.push(name); console.log(JSON.stringify({check:name,status:"PASS",elapsedMs:Date.now()-started})); };
function toolPayload(result) {
  assert(!result.isError && Array.isArray(result.content) && result.content[0]?.type === "text", "invalid_mcp_result");
  return JSON.parse(result.content[0].text);
}
try {
  assert(bundle && process.env.SOURCE==="636149ae839975e97141e68f48febe20a89b53ec","missing_release_context");
  const phone = process.env.TRIAL_PROFILE === "phone";
  assert(phone || process.env.TRIAL_PROFILE === "desktop","unknown_profile");
  browser = await chromium.launch({headless:true});
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    viewport:phone?{width:430,height:932}:{width:1440,height:900},
    isMobile:phone, hasTouch:phone,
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
  const ownerId=me.principal.userId;
  assert(ownerId,"missing_owner");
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
      let result, failure;
      try {
        stage="driver-"+label;
        result=await test(call,client);
      } catch (e) { failure={error:e,at:stage}; }
      stage="owner-revoke-"+label;
      await page.getByRole("listitem").filter({hasText:keyName}).getByRole("button",{name:"Revoke",exact:true}).click();
      const deleted=page.waitForResponse(r=>r.url().endsWith("/api-keys/"+key.id)&&r.request().method()==="DELETE");
      await button("Confirm revoke").click();
      assert((await deleted).ok(),"key_revoke_failed");
      assert((await call("pack.list")).code==="AUTH_REQUIRED","revoked_key_not_denied");
      const denied=await fetch(base+ws+"/packs",{headers:{Authorization:"Bearer "+key.token},redirect:"error"});
      assert(denied.status===401,"revoked_key_http");
      pass(label+"_key_revoked_mcp_and_http");
      if (failure) { stage=failure.at; throw failure.error; }
      return result;
    } finally {
      await client.close().catch(()=>{});
      await transport.close().catch(()=>{});
    }
  }

  stage="bundle-pack-install";
  const available=await request(ws+"/packs");
  assert(available.length===2 && ["fsm-pack","sales-quote-pack"].every(id=>available.some(p=>p.packId===id&&!p.installed)), "bundled_catalog_scope");
  const plan=await withKey("discovery",null,async(call,client)=>{
    const denied=await call("record.create",{objectKey:"company",data:JSON.stringify({name:"Denied"})});
    assert(!denied.id&&denied.code==="AUTH_FORBIDDEN","read_key_mutation_not_denied");
    return run({phase:"discovery",call,client,ownerId,workspaceId});
  });
  stage="owner-approve-preview";
  const preview=await request(ws+"/field-starter/plan");
  assert(preview.canApply&&preview.workspaceId===workspaceId&&preview.template.id==="small-business-field-service"&&
    preview.template.version==="1.0.0"&&preview.pack.id==="fsm-pack"&&!preview.pack.includeDemoData&&
    preview.modules.length===11&&preview.modules.every(m=>m.action==="install"),"unexpected_plan");
  pass("clean_synthetic_owner_approved_preview");

  await withKey("setup",{label:"Configure workspace",scope:"extensions:manage"},(call,client)=>
    run({phase:"setup",call,client,ownerId,workspaceId,plan}));
  stage="owner-check-setup";
  const packs=(await request(ws+"/packs")).filter(p=>p.installed);
  assert(packs.length===1&&packs[0].packId==="fsm-pack"&&packs[0].installation?.demoDataStatus==="none","starter_scope");
  const setup=await request(ws+"/field-starter");
  assert(setup.configured&&setup.forms.length>0&&setup.mappings.length===0,"starter_state");
  pass("real_starter_without_sample_data");

  const dispatches=[];
  const receipt=await withKey("book",{label:"Write records",scope:"records:write"},(call,client)=>
    run({phase:"book",client,ownerId,workspaceId,plan,call:async(name,args={})=>{
      if (name==="work_order.create_visit") dispatches.push(structuredClone(args));
      return call(name,args);
    }}));
  stage="owner-validate-replay";
  assert(dispatches.length===2&&dispatches[0].idempotencyKey&&
    isDeepStrictEqual(dispatches[0],dispatches[1]),"unverified_replay");
  assert(receipt?.visitId&&receipt?.workOrderId&&receipt?.reservationId,"incomplete_receipt");
  pass("same_input_dispatch_replay");

  // Stop and start only this ephemeral runner's verified public bundle.
  // All keys have been revoked. A new read must resolve the persisted booking.
  stage="restart-installed-preview";
  for (const operation of ["stop", "start", "doctor"]) {
    execFileSync("bash", ["runory.sh",operation], {
      cwd:bundle, timeout:180000, stdio:"ignore"
    });
  }
  pass("verified_bundle_restarted_before_readback");
  stage="owner-readback";
  const records=object=>request(ws+"/objects/"+object+"/records?limit=2");
  const query=new URLSearchParams({subjectType:"service_visit",overlap:"true",
    from:"2030-08-20T00:00:00.000Z",to:"2030-08-21T00:00:00.000Z"});
  const customers=await records("company");
  const sites=await records("service_site");
  const orders=await records("work_order");
  const visits=await records("service_visit");
  const calendar=await request(ws+"/planning/entries?"+query);
  const readiness=await request(ws+"/field-starter");
  assert(readiness.ready&&readiness.mappings.length===1&&readiness.mappings[0].self,
    "owner_assignment");
  const technician=readiness.mappings[0];
  assert(customers.length===1&&customers[0].name===companyName&&orders.length===1&&
    orders[0].company_id===customers[0].id&&orders[0].id===receipt.workOrderId&&
    orders[0].status==="planned","customer_and_order");
  assert(sites.length===1 && sites[0].company_id===customers[0].id &&
    orders[0].service_site_id===sites[0].id, "customer_site_and_order");
  pass("persistent_site_links");
  assert(visits.length===1&&visits[0].id===receipt.visitId&&visits[0].work_order_id===receipt.workOrderId&&
    visits[0].technician_id===technician.id&&visits[0].status==="scheduled"&&
    visits[0].schedule_entry_id===receipt.reservationId,"visit_assignment");
  assert(calendar.total===1&&!calendar.truncated&&calendar.entries.length===1,"one_calendar_entry");
  const slot=calendar.entries[0];
  assert(slot.id===receipt.reservationId&&slot.subjectId===receipt.visitId&&
    slot.resourceId===technician.resource_id&&slot.scheduleStatus==="confirmed"&&slot.conflictState==="none"&&
    Date.parse(slot.startAt)===Date.parse("2030-08-20T10:00:00Z")&&
    Date.parse(slot.endAt)===Date.parse("2030-08-20T11:00:00Z"),"confirmed_slot");
  assert((await request(ws+"/api-keys")).length===0,"leftover_keys");
  pass("owner_verified_single_order_visit_and_confirmed_slot");

  stage="browser-business-readback";
  await page.goto(base+"/w/"+encodeURIComponent(workspaceSlug)+"/companies",{waitUntil:"domcontentloaded"});
  // SchemaTable renders both desktop rows and mobile cards in DOM order.
  // The first text match may be in the hidden responsive branch. Require
  // a uniquely visible exact record name in the current viewport instead.
  const companyText = page.getByText(companyName,{exact:true});
  const visibleCompany = companyText.filter({visible:true});
  await visibleCompany.waitFor({state:"visible",timeout:60_000});
  assert(await visibleCompany.count()===1,"company_not_unique");
  pass("company_visible_in_browser");
  stage="owner-logout";
  await request("/api/auth/logout","POST");
  assert((await request("/api/auth/me")).authenticated===false,"logout_failed");
  pass("owner_logout");
  console.log(JSON.stringify({status:"PASS",checks,simulatedOwner:true,scriptedDriver:true,providerAcceptance:false}));
} catch (error) {
  const code=/^mcpcheck_[a-z0-9_]{1,80}$/.test(error?.message??"")?error.message:undefined;
  console.error(JSON.stringify({stage,code,status:"FAIL",checks}));
  process.exitCode=1;
} finally {
  if (browser) await browser.close().catch(()=>{});
}
