# Runory Agent entry point

**Runory — Field Service Operating System for the Agent Era.**

For reactive repair and field service, start with the [current preview and matching installation guide](https://getrunory.com/en/docs/) and the [Agent safety contract](deploy/self-host/AGENT-INSTALL.md). Confirm the exact tag in the [official release index](https://github.com/franksunye/runory/releases). Verify the archive and its contents against the checksums from that release. Follow the bundled `AGENT-INSTALL.md`. If the selected prerelease is unavailable, report that fact and stop. Never invent a download or build repository source as a substitute. The preview covers FSM and Sales Quote on one Linux amd64 Docker Compose instance with local persistence. Use a private instance with synthetic data.

For an existing authorized Workspace, use [MCP / Skill Usage](docs/mcp-skill-usage.md) and [Agent Operations](docs/agent-operations.md). Inspect installed capabilities and actual tool schemas. Keep human approval, identity, scopes, command invariants and audit intact. No direct SQL or edits to official module source; do not use development bootstrap in an independent production-shaped instance.

Development is a different activity: follow [CONTRIBUTING.md](CONTRIBUTING.md), the [Documentation Index](docs/README.md) and [engineering execution plan](docs/product/agent-first-engineering-execution-plan.md). Do not treat planned capabilities, successful synthetic tests, or source access as production certification. Never touch customer production data or live providers without separate authorization.
