# Shared chat architecture and execution contracts

This document describes the current source after the architecture-review fixes. It supersedes the earlier incremental implementation reports. The shell has one set of chat presentation primitives and resource controls, with Workspace and General Agent execution adapters. The native document engines and Pi runtime remain the owners of their existing document and agent capabilities.

## Ownership and dependency direction

| Layer            | Responsibility                                                                                                         | Representative source                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Shared contracts | Serializable IPC messages, resource identity, activity and history types                                               | `apps/shell/src/shared/agent-run-contracts.ts`, `resource-selection.ts`, `resource-paths.ts`, `workspace-run-api.ts` |
| Application      | Workspace execution, approvals, workflows, evidence, selected-resource skills, serialized transcript and draft buffers | `apps/shell/src/application/`                                                                                        |
| Main process     | Trusted service composition, native owners, provider settings, IPC authorization, run leases and persistence adapters  | `apps/shell/src/main/agents/`, `general-agent/`, `history/`, `tools/`                                                |
| Preload          | Narrow typed transport; no execution or policy ownership                                                               | `apps/shell/src/preload/`                                                                                            |
| Renderer         | Shared panel/composer, navigation, message rendering, menus and subscription projections                               | `apps/shell/src/renderer/src/chat/`, `history/`, `general-agent/`, `explorer/`                                       |

Application modules receive host operations as dependencies. They do not import React components, Electron, renderer source, or browser bridges. Browser-only legacy-history initialization stays in `renderer/src/history/initialize-history.ts`. Path identity and translated runtime strings are shared without depending on Explorer components. The Slides layout-skeleton data/functions are also shared rather than importing renderer code from an IPC contract.

`npm run check:boundaries` checks main-process and application sources as well as packages and clients. Main cannot import renderer, preload, or client modules. Shared/application modules cannot import those UI layers, main, or Electron IPC infrastructure. Existing narrowly declared CLI reuse of native editor operations remains explicit.

```mermaid
flowchart TB
  UI["Shared chat and navigation"] --> Bridge["Typed preload APIs"]
  Bridge --> Workspace["Workspace service"]
  Bridge --> General["General Agent service"]
  Workspace --> App["Pure application runtime"]
  General --> Pi["Pi runtime adapter"]
  Workspace --> Ledger["Durable run coordinator"]
  General --> Ledger
  App --> Native["Native and selected-resource adapters"]
  Pi --> Native
  Workspace --> History["History and draft repositories"]
  General --> History
  Ledger --> DB["Conversation database"]
  History --> DB
```

## Shared presentation and resource selection

Workspace and General Agent use `UniversalChatPanel`, shared composer resources, and the same opened-directory panel. Mode selection belongs to the composer; model selection stays above it at the right. Selecting a directory changes the context for the next submission. Every accepted request captures an immutable resource selection so later Explorer changes cannot silently change a running task's context.

The sidebar displays workspace folders. A leaf has no expand control or empty-subfolder placeholder. History sits below the workspace folder section and opens adjacent to the sidebar. Resource menus use the shared keyboard-aware anchored-menu component, including focus restoration and Escape handling.

Selecting a working folder and selecting individual file contents have distinct meanings. Shared read/analysis skills use exact selected resources and preserve the existing authorization checks. General Agent also retains Pi's terminal, scripts, web and configured external MCP capabilities under their existing approval and host-account rules. Directory selection is context, not an operating-system sandbox.

## Workspace submission and reconnection

Every new Workspace submission has a client-generated `requestId`. The service validates and normalizes the request, fingerprints its accepted payload, and records its identity in `agent_runs` with a uniqueness constraint per conversation. Reusing an identity for different input is rejected. Retrying the same request returns the already accepted run or its persisted result without starting another model/tool turn.

A correlated `get(id, requestId)` joins pending authorization/start handling. A null response therefore means that request was never accepted, rather than merely not yet visible. Finished requests can be recovered from the ledger after the in-memory cache is evicted. Startup marks interrupted leases incomplete and never replays their side effects.

`RemoteWorkspaceRun` is a subscription projection. It applies monotonic revision/sequence checks, tracks a submission epoch, accepts matching completed results as well as active ones, and preserves an ambiguous request for explicit reconnection. An older snapshot cannot replace a newer local edit or a subsequent run. Stop also applies while the composer is flushing before dispatch.

A `submitted` snapshot flag means the request's user message is durably saved. Initial run acceptance alone does not clear the composer. Request identity is persisted on the user/activity receipt, allowing the service to prove that flag after reconnection.

## Draft and transcript persistence

Draft text has its own `conversation_drafts` row and revision. A transcript lease does not block editing or saving the next message. Workspace and General Agent use the same draft API and compare-and-swap behavior; the unsent new General Agent chat has a reserved draft identity.

`DraftBuffer.capture()` freezes the text being submitted before asynchronous flushes. Later typing has its own revision. `consumeDraft` clears only the exact submitted revision. Its consumed-revision marker distinguishes an accepted send from an unrelated edit and supports reconciliation after a lost acknowledgement. A lost save acknowledgement is recognized by reading back the same text at the next revision; another writer's conflicting text is not silently replaced.

For Workspace, the trusted history save includes `consumeDraftRevision` only with that request's user message. Message persistence and conditional consumption run in the same SQLite transaction. If the transcript write rolls back, draft consumption rolls back too. Renderer transcript saves cannot request this privileged combined operation. Backend checkpoints preserve the independent draft.

General Agent synchronously persists the user entry, captured resources and working folder before `send` returns; its renderer consumes the captured draft only after that accepted call. New-chat draft transfer saves the destination before consuming the source.

General Agent IPC first captures model/reasoning settings, imported skill bodies, applicable project instructions and enabled MCP configuration. It resolves IDs in main and rechecks the trusted frame before acceptance. The accepted user receipt includes bounded task metadata and content hashes; instruction bodies stay in the runtime/native session, and MCP credentials remain in main. Renderer controls capture the chosen options before asynchronous draft work. Later setting, skill or configuration edits apply to later tasks.

Selected prompt skills are provided as captured Pi resources and an explicit task addendum; applicable project instruction files use the Pi context-file loader. Executable extensions and global CLI configuration are not implicitly loaded. The effective reasoning settings are mapped by the declared provider protocol, with endpoint defaults preserved when no override is selected.

An optional task-scoped read grant adds dedicated host tools, leaving native Pi reads and all mutation/command tools on their normal approval path. The captured root identity is checked during policy evaluation and actual execution. The service persists automatic approval reasons before releasing the host call. Large MCP outputs use task-owned result storage with bounded read/search continuations; configuration, result handles and cleanup all follow the turn lifetime.

`ConversationBuffer` serializes transcript checkpoints, preserves dirty data after failure and separates remote transcript ownership from local draft editing. Leaving a view does not discard a pending draft write. Finalization retries persistence only; they do not rerun a model request or completed tool action.

## Native operations, cancellation and finalization

A conversation lease covers the full lifetime of model work, approvals, host tool calls, native drains and final persistence. Pi tracks each host invocation and stops accepting dispatch when its turn terminates. Stop and worker failure abort cancellable operations, then await every outstanding host call. A native operation that already completed still receives its real completion receipt even when the model or worker fails.

Native CLI invocations capture the current tool's abort signal through an asynchronous call context. Cancellation waits for child/process-tree completion before resolving the operation. Cancelling one invocation does not cancel unrelated work.

Both runtime services retain a discoverable saving/save-failed state until their final transcript and run-ledger writes succeed. General Agent exposes `retrySave`; Workspace retries its buffer and restores the actual terminal outcome. A failed disk write does not make a conversation appear idle while an unreleased ledger lease blocks the next turn. Retry never grants a new tool approval.

Workspace Stop and shutdown join the same finalization promise. They wait for native owners to drain. A storage failure settles that drain with an explicit save error so shutdown does not wait on a success-only completion signal. The unfinished durable lease is recovered as incomplete on the next application launch.

Pending General Agent approvals survive a trusted shell renderer reload because their owner is the application service. Approval decisions remain bound to the pending identity and exact reviewed arguments and can be used only once. Untrusted frames cannot decide them.

## History, deletion and navigation

Both chat modes expose bounded history queries, title search, normalized folder filtering, rename, archive, Trash, restore, permanent deletion and full export. General Agent's recent-list API is bounded while separately retaining active/finalizing conversations for navigation. The shared history view merges prefixes from both sorted sources before applying its visible limit, so older Workspace rows cannot hide a newer General Agent row merely because of mode grouping.

Folder choices use SQL distinct/grouped metadata rather than downloading all conversations. Windows drive/UNC identities are case-insensitive; POSIX identities retain case. Workspace and General Agent loading failures are surfaced independently, so one failed history source does not block the other mode.

Permanent deletion removes transcript/entry data, independent drafts, run events and run rows in a transaction. Minimal tombstones prevent delayed writes or legacy import from resurrecting a deleted identity. General Agent then removes its native session directory; failed session cleanup can be retried against the tombstone. Generated user work files are not part of conversation-history deletion.

The active Workspace conversation is restored from a global identity, independently of the opened directory. Initial navigation restoration completes before loading or creating that conversation. Global Workspace run summaries expose running, waiting, saving and save-failed tasks even when their chat is detached. Sidebar/history activity controls reopen the exact conversation and its pending review. General Agent active state remains available through its service summaries.

## Validation gates

The default root `npm test` starts with `test:architecture`, which runs the actual-source architecture and Workspace backend suites. CI already invokes `npm test`, so these regressions are part of the normal gate. The suites cover request correlation, durable recovery, draft capture/consumption, save failures, native drains, resource authorization, migration and purge.

Shell tests include the real configured native-tool factory, host lifetime and CLI cancellation, draft persistence, independent history errors, normalized queries, global navigation, keyboard menus, and the production Workspace bridge. Electron-utils tests cover saved-versus-trusted provider settings, error mapping and renderer-scoped cancellation. Tests use deterministic providers and temporary storage where a live service is unnecessary.

Run the checks with the repository's required Node/npm versions:

```powershell
npm ci
npm run check:boundaries
npm run typecheck
npm run test:architecture
npm test -w @nawa/shell
npm test -w @nawa/electron-utils
npm test -w @nawa/ui
npm run build:all
```

Main and preload changes require rebuilding the shell. The production build and tests validate code paths; a packaged Windows launch, external model credentials and real remote MCP accounts are separate environment-dependent acceptance checks. Consult the implementation delivery report for the exact checks performed on the delivered revision.
