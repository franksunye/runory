"""Generate the public Agent reading list from the same pages and release as the website."""

import re
from xml.etree import ElementTree

from homepage import INSTALL, PREVIEW, REPO


def write_agent_index(site, origin, entries, examples):
    links = "\n".join(entries)
    text = f"""# Runory

> Runory is field service management software for small repair teams. It links a customer request to the service site, a work order and scheduled technician visits.

## Repair work orders and scheduling

Dispatchers plan visits on desktop. Technicians open their assigned work in the mobile web app and submit field evidence for human review. For a sample repair, check that the work order has a linked visit and one confirmed, conflict-free reservation for the agreed technician and time.

{links}

## Configure a workspace with your own AI assistant

Use a client that can run the Runory MCP server over stdio. Check the installed tools and permissions with a scoped workspace key. Preview the Small Business Field Service template and its Field Service Management Pack before asking the owner to approve changes. A Skill supplies instructions only.

- [Agent interface and permissions]({origin}/en/agent/)
- [Repair setup examples in the source documentation]({examples})
- [Configuration before custom code]({origin}/en/resources/configuration-before-code/)
- [Workspace security]({origin}/en/security/)

## Evaluate the self-hosted engineering preview

The preview bundles Field Service Management and Sales Quote for one Linux amd64 host with Docker Compose, local SQLite and local attachment storage. Keep the instance private and use synthetic records. Verify the archive against the checksums from the same release. Check the tools in that bundle before using source examples. Managed Cloud availability, live integrations and production readiness require separate verification.

- [Selected preview and checksums]({PREVIEW})
- [Installation guide for that preview]({INSTALL})
- [Installation and operations documentation]({origin}/en/docs/)
- [Official releases]({REPO}/releases)
- [Runory source repository]({REPO})

## Optional

- [Runory in English]({origin}/en/)
- [中文官网]({origin}/zh/)
- [Product overview]({origin}/en/product/)
- [Field service solutions]({origin}/en/solutions/)
- [Technical resources]({origin}/en/resources/)
"""
    # Every link should lead to an indexable page or the official repository.
    public = {node.text for node in ElementTree.parse(site / "sitemap.xml").iterfind(".//{*}loc")}
    targets = re.findall(r"\]\(([^)]+)\)", text)
    for target in targets:
        if target not in public and target != REPO and not target.startswith(REPO + "/"):
            raise ValueError(f"Unexpected llms.txt target {target}")
    if len(set(targets)) != len(targets):
        raise ValueError("Duplicate llms.txt target")

    # Replace the historical export so that it cannot contribute stale release links.
    (site / "llms.txt").write_text(text, encoding="utf-8")
