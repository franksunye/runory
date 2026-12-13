import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { browserJobs, planJourneys } from "./release-journeys.mjs";

function prPaths(base) {
  if (!/^[0-9a-f]{40}$/.test(base ?? "")) return [];
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  try {
    // Compare the tested merge tree to its exact base. Include both sides
    // of moves and do not truncate the list at the GitHub API file limit.
    if (git("rev-parse", "HEAD^1").trim() !== base) return [];
    return git("diff", "--no-renames", "--name-only", "-z", base, "HEAD")
      .split("\0").filter(Boolean);
  } catch {
    console.warn("PR diff unavailable. Requiring all browser checks.");
    return [];
  }
}

const { GITHUB_EVENT_NAME: event, PR_BASE, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
const paths = event === "pull_request" ? prPaths(PR_BASE) : [];
const { scope, group } = planJourneys(event, paths);
const matrix = JSON.stringify({ include: browserJobs(group) });
appendFileSync(GITHUB_OUTPUT, `scope=${scope}\nmatrix=${matrix}\n`);
appendFileSync(GITHUB_STEP_SUMMARY, [
  "### Browser coverage",
  `**${scope}** — ${group.length ? group.join(", ") + " on both Chromium profiles" : "documentation or website only"}.`,
  "Only a full main-branch run can be used as release evidence.",
].join("\n\n") + "\n");
