<!-- Modified for Nawa: product branding and upgrade compatibility. -->

# Directory chat activity and debugging

Directory chat follows the opened-file chat layout: a neutral user bubble, plain assistant text, and the shared auto-growing input with compact send/stop controls. Model and timestamp information remains available on message hover instead of repeated author headers.

Every new directory request keeps a quiet, expandable activity row, separate from the assistant answer. During preparation it shows the shared thinking indicator. Once a tool runs, or the request finishes, it shows a compact status, step count and elapsed time. The timeline and all diagnostic details stay collapsed until explicitly opened, including for stopped or failed requests. Failed steps remain counted even when the assistant recovers and completes its answer. Saved activity-only records use this layout too.

Each request captures its file/folder selection when sent. Explorer selection changes, including refreshes after approved rename/move/delete actions, apply to the next message and do not interrupt the current response or pending approval. A notice explains when the live selection differs from the response's snapshot. New selections never expand the active request's permissions. Stop, changing conversations or directories, leaving the chat, and model changes still cancel the request; file versions are still verified before actions and final answers.

The timeline shows model requests, file tools, native editor calls, save decisions, final source validation and history checkpoints. **Review action** opens the review dialog when input is needed. Workbook questions use local inspection for structure and native table queries for calculations.

Expand a step to inspect its status, elapsed time, target paths, bounded arguments and result. Model steps record time to the first stream event, tool-call count, advertised-tool count and stop/error information. They do not store prompts, settings or model reasoning. These measurements describe elapsed time, not token use or provider billing.

**Debug details → Copy diagnostics** copies the request ID, model label, timing and retained steps as JSON. Credential-shaped fields, bearer tokens, URL credentials and inline binary data are redacted on capture. Tool output may contain other private document content; inspect the copied data before sharing it. Redaction is best effort, not a guarantee that arbitrary source text contains no sensitive information.

Activity is local and unencrypted, like the existing transcript. It is excluded from restored model context. Opening a saved conversation converts unfinished steps to stopped, rather than displaying stale spinners. History schema version 3 retains activity and adds request outcomes, source receipts, and citations without removing prior messages, drafts or fingerprints; older application versions reject this newer schema. Only completed user/final-answer pairs with currently valid source receipts return as factual model context. Failed/intermediate, incomplete and legacy unversioned answers remain visible without being trusted as current evidence.

Output-limit and tool-limit answers are marked **Incomplete** and offer **Continue answer**. Continuation starts a new explicit request and rechecks sources. Registered citation links open a compact source viewer with the returned location/excerpt and an **Open file** action. The viewer checks the saved file hash and marks changed or unavailable sources. It does not promise automatic navigation to a worksheet cell or page. Unregistered model-generated links are not actionable.

## Efficiency and bounds

Filesystem actions have a dedicated one-step review rather than a native editing session. Rename, move, copy, folder creation/deletion and typed-confirmation permanent deletion are described in [Directory assistant file operations](DIRECTORY_FILE_OPERATIONS.md). Document editing and conversion retain their two approvals.

- Streamed prose is published at most once per animation frame and flushed at tool/turn boundaries. Unchanged message rows and completed activity rows are memoized.
- History checkpoints send changed messages and explicit deletions; SQLite upserts only changed rows. The final checkpoint records duration and changed-message/payload counts. The currently changing message's bounded activity is included in its update.
- Simple directory listings advertise four metadata tools. Content lookups, ordinary table queries, reviewed analytics and editing start with different capability sets. `discover_file_tools` activates another set when needed, without changing file permissions. Intent detection is a routing hint, not an authorization decision.
- A selection can contain up to 256 files. Content search can target a subset.
- The main process records versioned file evidence and validates local sources before accepting the final answer.
- Only independent metadata reads opt into parallel execution, capped at four. Native sessions, approvals, discovery, evidence-changing reads and mutations remain serial. Repeated identical reads and consecutive tool failures stop earlier; task-specific root budgets replace the uniform 100-turn limit.
- Each request retains the latest 100 activity steps, with an omitted count. Captured arguments and outputs are limited to approximately 1,200 and 2,400 characters per step. Compact typed facts retain HTTP counts, cache use, coverage, source revisions, SQL truncation and result IDs before raw-output truncation. History applies a further detail budget and counts diagnostics toward the existing transcript storage limit. Nested durations overlap; do not sum parent and child times.
- File action outcomes are structured (`committed`, `declined`, `discarded`, `failed`). Declined actions cannot retry the same target/operation in that request. Commit receipts back completion reporting. The English explicit-action claim detector catches unsupported target/operation claims; it is deliberately conservative and is not general semantic or multilingual proof.

## Validation

Saved-file validation retains the SHA-256 of the exact selected source and participates in final source verification. Office checks use the same native finding-report contract as General Agent, and errors or warnings appear in the staged review. An inconsistent or incomplete native checker report is flagged instead of being treated as a completed check.

```powershell
npm run test -w @nawa/shell -- tests/directory-activity.test.ts tests/directory-activity-history.test.ts tests/history-cancellation.test.ts
npm run test -w @nawa/shell -- tests/directory-review-fixes.test.ts tests/directory-inspection-evidence.test.ts
npm run test -w @nawa/shell -- tests/directory-routing.test.ts
npm run test -w @nawa/agent-core
node tools/sidebar-review/activity-test.mjs
node tools/sidebar-review/test.mjs
npm run typecheck -w @nawa/shell
npm run build -w @nawa/shell
```

The browser fixture uses real directory-chat components with synthetic file, model and tool responses. It exercises request completion, capability routing, local file inspection, persisted activity/citations, copied diagnostics, stale citation sources, incomplete-answer continuation, failed-history exclusion, failed/stopped operations, native editing, approval decisions and narrow/RTL layouts. It does not send prompts to a provider or edit real documents. Screenshots are written under `.task/directory-chat-review/`. See [implementation and validation](reviews/directory-chat-fixes.md) for the local server check and remaining limits.
