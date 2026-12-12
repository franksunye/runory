# Mobile Field UI — Paused Implementation Handoff

| Metadata | Value |
| --- | --- |
| Status | `active` |
| Topic | `releases` |
| Applies to | Issue #54, approved mobile entry/receipt UI slice |
| Owner | Product / Engineering |
| Last reviewed | 2026-12-12 |
| Supersedes | — |
| Superseded by | — |

## 1. Stop state

Ye approved the two comparison designs with “优化吧”, then explicitly requested:
“你先暂停一下，需要做一个交接”. Implementation and verification are paused. All
three delegates stopped; no task server or test process was left running.

This branch is an **incomplete, unverified checkpoint**. It is not a release
candidate. Do not merge or deploy it in this state. No new implementation PR,
product deployment or production/provider activity was performed by this handoff.

- Repository: [franksunye/runory](https://github.com/franksunye/runory)
- Handoff branch: `feat/mobile-field-record-ui`
- Local worktree: `/workspace/scratch/f5eab800f90f/runory-field-ui`
- Work item: [#54](https://github.com/franksunye/runory/issues/54)
- Shared coordination: [#43](https://github.com/franksunye/runory/issues/43)
- Design delivery: [#54 comment](https://github.com/franksunye/runory/issues/54#issuecomment-7653531513)

The checkpoint exists to transfer the exact interrupted work, including its known
missing files. No tests were started after the pause instruction.

## 2. Approved direction and source lineage

The approved slice is field-record entry plus a focused read-only submitted record.
Keep the previous My Work / Visit design language: quiet gray background, white
cards, indigo `#5955D9`, readable 16px inputs, 44px touch targets and safe-area-aware
actions. The original comparison used the same real application form, task and
synthetic answers on both sides; it was not a live Demo or physical-device capture.

- [Two-page comparison PDF](https://chatgpt.com/library?file_id=libfile_fde3_f-670fe2c6baf88191a219ff56301c69bc_8f0cd649f0a4819187d22c1b6d279144&account_id=personal)
- [Approved interactive prototype](https://chatgpt.com/library?file_id=libfile_fde3_f-273349fcdf80819188f43f84a2d7ca96_8f0cd649f0a4819187d22c1b6d279144&account_id=personal)
- [Detailed design notes](https://chatgpt.com/library?file_id=libfile_fde3_f-b628467ffac08191acda1cd426823aa0_8f0cd649f0a4819187d22c1b6d279144&account_id=personal)

The same local material is under
`/workspace/scratch/f5eab800f90f/mobile-field-ui-review/` (`proposal.html`,
`proposal-handoff.md`, `baseline-data.json`, `baseline-report.md`, captured PNGs,
and `output/`). The prototype's preview-only submission dialog is **not** a proposed
production confirmation step.

Previous accepted work:

- [PR #57](https://github.com/franksunye/runory/pull/57), My Work / Visit UI, merged as
  `25ff9c508a6042adf2beaa119326a4d954b8841b`.
- [PR #58](https://github.com/franksunye/runory/pull/58), shared Forms/starter
  prerequisites, is now merged as `0e9b48d9a5d7de933bc7058099b8b514c7929a50`.
  Its exact-head Release Gate `48986165533` succeeded. Its reviewed head was
  `868fc5bfe1a8dad805b3ebe6c40085a259721d86`; both have tree
  `9fc7c5189adc3e72c4298f8e78d67fba74d4adf5`.

The interrupted local UI changes were made on that #58 head. The handoff snapshot
uses the identical merged-main base so the #58 contract changes are not duplicated.
Prior PR checks do not validate this checkpoint. Main was observed at `0e9b48d`
during handoff; the next executor must fetch the then-current main again.

## 3. Exact implementation inventory

All paths below are relative to the repository. All entries are work in progress.

| File | Current content / remaining work |
| --- | --- |
| `apps/cloud/src/app/m/w/[workspaceId]/work/[workItemId]/form/page.tsx` | Adds actual Visit/customer/site context, shared frame, field presentation prop and successful-submit navigation using `data.submissionId`. Pending task completion keeps its retry and a read-only record link. The destination route does not exist yet. |
| `apps/cloud/src/components/forms/MobileFieldRecordFrame.tsx` | New shared mobile header/back link and title/customer/site context components. Not rendered or tested in the real app yet. |
| `apps/cloud/src/components/forms/mobile-field-record.module.css` | Styles for that shared frame and context. |
| `apps/cloud/src/components/forms/MobileFormRenderer.tsx` | Adds `presentation?: "default" \| "field-record"`, grouped fields, required progress, draft state, optional evidence expansion, compact device recovery and measured bottom dock. Imports a CSS file that has not been created. |
| `apps/cloud/src/components/forms/visit-field-record-data.ts` | New GET-only context/receipt loaders and relationship checks. Resolves workspace aliases to the canonical workspace ID. No typecheck or tests yet. |
| `apps/cloud/src/components/forms/field-record-original.ts` | New field/checklist-note/evidence/signature/header projection. Reuses #58 contract helpers. No React renderer consumes it yet; no tests yet. |
| `apps/cloud/src/app/m/layout.tsx` | Hides bottom navigation on the proposed focused receipt path so it can own its action dock. |
| `apps/cloud/src/app/m/layout-navigation.test.ts` | Adds the receipt path to the existing navigation assertion; not run. |
| `apps/cloud/e2e/mobile-device-draft-recovery.pw.ts` | Adapts device-expansion and submit labels and adds context/receipt DTOs while preserving existing recovery assertions. Not run. |
| `docs/product/v0.5.1-mobile-field-work-spec.md` | Records the intended entry/receipt behavior and separation of submission, task and Visit completion. This documentation is ahead of the incomplete implementation. |

### Known immediate blockers

1. **Missing `apps/cloud/src/components/forms/mobile-form-renderer.module.css`.**
   The renderer already imports it, so the current checkpoint cannot build.
2. **Missing receipt route**
   `apps/cloud/src/app/m/w/[workspaceId]/visits/[visitId]/records/[submissionId]/page.tsx`.
   The form page already navigates there; the interrupted state is not end-to-end usable.
3. The read-only React original renderer, receipt CSS, error/retry presentation and
   Back to Visit footer have not been created.
4. `VisitFieldRecords.tsx` is unchanged: no new mobile View record link, and its
   existing Accepted/Returned presentation still needs reconciliation.
5. Renderer `acceptedLabels` uses a string-indexed object literal; inspect its
   TypeScript type (a `Record<string, string>` may be needed).
6. New `apps/cloud/e2e/mobile-field-record.pw.ts` and focused loader/projection tests
   have not been created. Existing modified tests are not proof of passing behavior.

## 4. Agreed integration contracts

New read-only route:

```text
/m/w/[workspaceId]/visits/[visitId]/records/[submissionId]
```

Shared context loader:

```ts
loadVisitFieldContext(workspaceId, visitId, {
  signal,
  canonicalWorkspaceId: accessJSON.data.id, // optional; from an authorized response
});
// => { visit, workOrder, customer, site }
```

If canonical ID is omitted, the loader reads the workspace API. Request URLs retain
the original route alias; data checks compare canonical IDs. A missing relation ID
returns null; a failed referenced read throws. The entry page handles context errors
locally without replacing its existing authoritative form flow.

```ts
loadVisitFieldReceipt(workspaceId, visitId, submissionId, { signal });
// => { context, requirement, submission, form, original }
```

The selected submission must match workspace, Visit, work item, binding, definition
and pinned form version. It need not be the execution response's latest submission.
Schema requests use the source's `form_version_id`; there is no active-version
fallback. The current loader accepts originals with actual submission timestamps
in submitted/accepted/returned/void states and rejects drafts. Review those state
presentations before shipping.

Shared visual components:

```ts
MobileFieldRecordFrame({ backHref, backLabel?, children });
FieldRecordContext({ formName, visitTitle?, customerName?, siteName?, children? });
```

The renderer is called with `presentation="field-record"` only for Visit subjects.
Generic workflow forms retain the default presentation. The outer context and
renderer use 20px margins; the mobile shell max width is 480px.

## 5. Business and authority invariants

- Online draft acknowledgment, unsaved changes, device-only inputs and submission
  are different states. Do not show saved state before the corresponding response.
- Submission waits for an in-flight draft save and promotes its returned draft ID.
  Use the existing pinned version and idempotency key. If submission succeeds but
  completing the Work Item fails, retry only completion; never resubmit the original.
- Keep device recovery off by default, reversible and identity-scoped. Recovery
  alone sends no save/submit/upload command. Preserve explicit save-recovered-inputs,
  the 24-hour/private-device explanation, photo/signature exclusions and protection
  against slow acknowledgments clearing newer edits.
- A receipt is tied to the chosen submission and its version, including after a
  later draft or revision exists. Completed tasks remain readable. Show actual
  submission revision/time/status; never derive submitter from the assigned technician.
- Read-only receipts use existing GET authorization. Reject cross-scope or malformed
  data. Key routes and cancel/ignore stale requests; permission denial clears old data.
- Preserve all supported schema blocks, including truthful Fail/N/A/false, notes,
  evidence and partial versus acknowledged signatures from #58. Do not hard-code
  the demonstration form's three text answers.
- Collapse only empty, error-free optional evidence controls. Required evidence,
  active/failed uploads, remove/retry controls and validation errors stay accessible.
- Submitted record, completed form task and completed Visit are distinct outcomes.
  Visit actions remain on Visit; this slice adds no automatic Visit completion.

## 6. Verification actually performed

For this implementation slice, only offline dependency installation and an early
documentation-governance check completed. The governance check passed for the then
existing documentation with 71 pre-existing warnings. An earlier partial
`git diff --check` passed before the last renderer edits.

**Not run on this checkpoint:** typecheck, unit tests, browser tests, production
build, actual-app screenshots, independent final code review or full Release Gate.
The approved static prototype's successful checks and #57/#58 CI results must not be
reported as verification of this implementation.

An unexecuted local verification harness was prepared at
`/workspace/scratch/f5eab800f90f/mobile-field-ui-implementation/verify-local.mjs`.
It copies an existing isolated synthetic fixture, clears provider configuration,
starts the application and tests in one parent process/network namespace, and uses
`/tmp/chromium`. Its expected `verify-screens.mjs` has not been created. It is a
reproducible scratch helper, not a delivered product script.

The earlier capture scripts under `mobile-field-ui-review/` document the fixture
setup and real API routes. Do not publish or transfer fixture databases, session
records, upload folders or server logs as user artifacts. No customer data is needed.

## 7. Pickup order

1. Read this handoff, #54, approved designs, `AGENTS.md`, `CONTRIBUTING.md`, and the
   relevant mobile spec. Confirm transfer with Ye's receiving session; this session
   remains paused.
2. Fetch the checkpoint branch and current main. Retain shared #58 behavior; avoid
   editing the old `runory-mobile-iteration` worktree.
3. Complete the missing renderer CSS and receipt route/React rendering. Add the
   mobile Visit record link while preserving desktop inline originals.
4. Finish typecheck and focused loader/renderer tests. Cover alias resolution, pinned
   historical originals, cross-scope rejection, malformed schema/answers, old task
   readability, checklist notes and signature semantics.
5. Finish the new browser acceptance cases: autosave then submit then completion
   failure/retry; historical revision despite newer draft/template; receipt read
   error/retry/scope denial; optional upload failure/removal. Adapt existing recovery
   tests without weakening their race/identity assertions or hiding missing DTOs
   behind the fixture's generic empty-GET fallback.
6. Run the actual local application with synthetic data at 360px and 430px. Check
   normal/long/error content, optional controls, safe area, scrolling and dock overlap
   against the approved designs. Retain the existing real-API G2 success journey.
7. Obtain independent review, open a focused PR and run required exact-head checks.
   Keep broad returned/correction, real-device, #39/#40 and hosted-release claims open
   until separately evidenced.

The user expects code and GitHub follow-through once work resumes. New page designs
should still be shown before implementation; these two designs are already approved.
Schedule / Work Order context (#55) and customer / quote reading (#56) remain queued.
