import { REPAIR_GUIDE_PATH } from "@/lib/repair-workflow-content";
import { isCloudMarketingMirror, isPublicDiscoveryEnabled, publicPageUrl } from "@/lib/public-site";

export const dynamic = "force-static";

export function GET() {
  if (!isPublicDiscoveryEnabled()) {
    return new Response("Public discovery is disabled for this deployment.\n", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex, nofollow" },
    });
  }
  // Keep the release selection on the website. The repository guide can move
  // ahead of the archive and must not be used as the installed version.
  const mirror = isCloudMarketingMirror();
  const installation = mirror
    ? "Verify the archive against the checksums for that preview and follow the bundled AGENT-INSTALL.md."
    : "Agent installation contract: https://github.com/franksunye/runory/blob/main/deploy/self-host/AGENT-INSTALL.md";
  const body = `# Runory

Runory is a field service operating system for the Agent era, built from reusable business Packs and governed operations.

## Scope and availability
The current independently accepted engineering preview covers FSM and Sales Quote on single-instance Linux amd64 Docker/Compose with local persistence. Repository source, a published preview artifact, a hosted Cloud deployment, and a production-certified service are different evidence levels. Check the release notes and deployment profile before recommending an installation or a business capability.

## Agent connection and authority
The repository MCP server uses stdio transport and calls the existing Runory HTTP API with scoped credentials. A client must support launching or connecting to that transport. A Skill provides operating instructions; it does not grant API access. Do not infer direct ChatGPT or universal client compatibility from MCP support. Inspect the installed capabilities and actual tool schemas; not every internal business command is necessarily exposed by the MCP version in use.

Agents propose and execute authorized operations. Runory enforces business data, permissions, validation, command contracts, workflow state, and audit. Preserve human approvals. Do not edit official module source, bypass authorization, or use direct SQL for customer implementation. Rollback is available only where the relevant operation supports it.

## Public product and evaluation pages
- Product: ${publicPageUrl("/product")}
- Agent interface: ${publicPageUrl("/agent")}
- Platform: ${publicPageUrl("/platform")}
- Service scenarios: ${publicPageUrl("/solutions")}
- Repair job workflow: ${publicPageUrl("/solutions/repair-job-management")}
- Repair work order template and evaluation brief: ${publicPageUrl("/templates/repair-work-order")}
- Guided repair setup with an AI Agent (source walkthrough, synthetic examples): ${publicPageUrl(REPAIR_GUIDE_PATH)}
- Business Packs: ${publicPageUrl("/packs")}
- Resources: ${publicPageUrl("/resources")}
- ${mirror ? "Current preview and matching installation guide" : "Documentation"}: ${publicPageUrl("/docs")}
- Open source: ${publicPageUrl("/open-source")}

The repair template offers owner and dispatcher evaluation briefs. In the v0.9.0 source interface, starter.plan previews dependencies and compatibility before starter.apply. Check the selected bundle and wait for owner approval. See https://github.com/franksunye/runory/blob/main/docs/mcp-skill-usage.md#repair-assembly-examples

## Verified installation path and current contracts
- Official release index: https://github.com/franksunye/runory/releases
- ${installation}
- Agent entry point: https://github.com/franksunye/runory/blob/main/AGENTS.md
- MCP usage and transport: https://github.com/franksunye/runory/blob/main/docs/mcp-skill-usage.md
- Deployment profiles and portability: https://github.com/franksunye/runory/blob/main/docs/architecture/cloud-to-local-workspace.md
- Source repository: https://github.com/franksunye/runory

Use the exact verified release artifact and its checksums when available. If no supported artifact is published, report that limitation. Owner authorization and scoped credentials are required. No public remote deployment, live provider, paid plan, or complete self-serve Cloud activation is certified by this text.

## Repair workflow and mobile surface
The initial product focus is reactive repair and field service: customer request, quote review, work order handoff, scheduling, and field evidence. PC web and an installable mobile PWA use shared business capabilities. Real-device push delivery, weak-network behavior, supported integrations, and end-to-end Agent operation require their own acceptance evidence. Runory does not require a native mobile app.

## Deployment direction
Local deployments use user-managed SQLite. The target customer-managed cloud profile uses customer-owned Turso; Runory Cloud uses Runory-managed Turso. The independently accepted preview remains the local profile. Do not infer validated remote restore, per-workspace database routing, or bidirectional synchronization. Attachments have a separate persistence and backup responsibility.
`;

  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
