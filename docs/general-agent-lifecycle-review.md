# General Agent conversation lifecycle review

Reviewed January 2, 2027, against the working tree based on `e705600`. This covers desktop General Agent chat, including the points where it calls specialists. Workspace Chat and the individual editor agents have separate execution paths.

## Decision

Keep Pi responsible for model turns, choosing tools, context compaction and provider recovery. Keep Nawa responsible for the user's intended workspace, permissions, durable history, actual side effects and final task status. The highest priority is making sure the answer, the saved status and the context restored on the next turn agree.

The ordinary Osaka workflow already takes two model requests and one search. Adding a planning model call would add latency to that path. The main opportunities are handling incomplete attempts correctly, preserving the model's prompt prefix, and avoiding extra approval and paging steps.

## What happens when a user sends a message

In the table, main-process filenames are relative to [the General Agent directory](../apps/shell/src/main/general-agent/). The UI entry point is [GeneralAgentChat.tsx](../apps/shell/src/renderer/src/general-agent/GeneralAgentChat.tsx).

| Stage                  | Owner and action                                                                                                                                                                                                                                                        | What survives or can fail                                                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Draft                  | The renderer captures text, model, skills, selected resources and options. A blank draft can become a new chat. It consumes the submitted revision after acceptance. See GeneralAgentChat.tsx 644–757.                                                                  | Sent text and a newly edited draft have different lifetimes. A draft awaiting acceptance is still local to the preparation flow.                                                                |
| Preparation            | Nawa validates the caller, chat state, selected folder, resource access, model and capabilities. It snapshots configured connections, skills and project instructions. See ipc.ts 309–451 and task-context.ts 109–200.                                                  | Stop or navigation can invalidate preparation. Time here precedes the user entry in an archive. Enumerating available tools locally does not send all their schemas to the model.               |
| Acceptance             | The service acquires one run lease per conversation, writes the user entry and marks the chat running. See service.ts 203–307, store.ts 736–771 and [run-coordinator.ts](../apps/shell/src/main/agents/run-coordinator.ts) 133–209.                                     | A second concurrent send is blocked. The lease and transcript use separate transactions. Once accepted, execution belongs to the backend and can outlive a renderer reload.                     |
| Follow-up context      | Nawa checks the latest completed Pi checkpoint against folder, profile, provider, model, window and specialist scope. Otherwise it supplies a bounded history and brief. See service.ts 336–350, 529–580 and conversation-memory.ts 303–348.                            | The fallback uses up to eight exchanges and a character budget. Switching models can still carry prior conversation text. New chat is the isolation boundary. Permissions are evaluated afresh. |
| Worker startup         | Nawa creates a worker for this task, intersects local tool hints with eligible tools and provides the selected profile. Pi creates its in-memory session. See pi.ts 158–183, tool-selection.ts and pi-worker.mjs 600–865.                                               | Pi continuity comes from restoring context. A worker, approval grants and temporary result handles expire with the run. A simple greeting can omit tools.                                       |
| Inference              | Pi streams through the provider adapter. Nawa enforces request and output allowances and records inference metrics. Pi can compact the context and retry eligible provider failures. See pi-worker.mjs 324–455, 623–632, 928–1052.                                      | Default request ceilings are 24 for local and 60 for other profiles unless configured. The shared task budget also applies to delegated work. A model request is one attempt within a task.     |
| Tool choice            | Pi can answer directly, call an active tool, or search and replace its active tool selection. See pi-worker.mjs 734–851.                                                                                                                                                | The selector cannot authorize actions. A missed hint can introduce separate discovery and activation round trips.                                                                               |
| Approval and execution | Pi runs tool calls sequentially. Nawa checks capabilities, records the decision and binds host execution to reviewed arguments. Scoped reads and narrowly defined grants can avoid repeat prompts. See service.ts 639–876, 1056–1119, pi.ts 269–358 and ipc.ts 255–275. | Rejection goes back to Pi. An approved action can still fail. Stopping cannot undo an already completed action. Delegation has a separate tool set and shares the parent's limits.              |
| Evidence               | The host records the outcome. Pi may receive a preview. Search snippets, MCP, history and current-task text have distinct retrieval mechanisms. See host-tools.ts 246–311, pi.ts 318–358 and pi-worker.mjs 867–904.                                                     | Debug history can include more text than the model received. A stored receipt cannot establish that Pi saw a particular fact.                                                                   |
| Streaming              | Nawa filters answer text, batches writes at roughly 150 ms, and flushes at attempt boundaries. The renderer reloads snapshots on change notifications. See pi.ts 192–217, service.ts 375–410, 601–638 and GeneralAgentChat.tsx 436–523.                                 | Text can precede a tool call, failed attempt or later repair. The first streamed delta may contain no visible text.                                                                             |
| Verification           | Nawa drains jobs, runs a configured check with approval and can ask the same Pi session for one repair. It can check up to eight eligible outputs within 30 seconds. See service.ts 880–976.                                                                            | A passing command or file check only verifies that check. Execution status, verification and unresolved receipts are separate facts.                                                            |
| Finalization           | Nawa flushes text, commits terminal status and receipt summary, conditionally saves a Pi checkpoint and releases the lease. See service.ts 977–1048 and store.ts 826–891.                                                                                               | Save failure retains a finalizer for Retry Save. Retrying a save should never execute the task again.                                                                                           |
| Later use              | A compatible checkpoint restores a summary and visible text. Resume builds an editable continuation with up to 16 recent tool receipts. Edit and retry restores a draft. See store.ts 680–720, 773–824 and pi-worker.mjs 1111–1169.                                     | Resume is a new authorized turn. It does not restart the prior process. Crash recovery marks interrupted work incomplete without replaying effects.                                             |
| Retention              | Archive and Trash restrict new sends. Export reads persisted entries. Permanent deletion removes entries, drafts, ledger records and session state while preserving generated work files. See store.ts 934–1007.                                                        | A debug export can contain local paths, tool arguments, connected data and file contents. It is a snapshot of retained evidence, subject to truncation and redaction. Review it before sharing. |

## Findings in priority order

### 1. High — An incomplete answer can become the saved success

**Reproduced through the installed Pi SDK, service, SQLite reopen and follow-up.** A scripted provider returned visible partial text with `finish_reason=length`. The request was incomplete, the user task was completed, the transcript contained the fragment, and Resume refused it. The next model request contained the old user question followed by the new one, with no intervening assistant reply. An empty `stop` also produced a completed task without an answer.

Pi's worker records length separately but only propagates a provider error from submission. The service treats normal resolution as completion and replaces the successful checkpoint. See [worker](../apps/shell/src/main/general-agent/pi-worker.mjs#L1009) 1009–1029 and 1081–1108, [bridge](../apps/shell/src/main/general-agent/pi.ts#L384) 384–399, [service](../apps/shell/src/main/general-agent/service.ts#L979) 979–1014 and [store](../apps/shell/src/main/general-agent/store.ts#L868) 868–887.

**Fix and acceptance test.** Propagate the terminal outcome after Pi finishes recovery. Preserve partial text with an interruption label, keep the last good checkpoint, and offer Resume. Require visible final content for ordinary questions. Define explicitly when an action-only completion is valid. Test length, empty stop, hidden-only output, successful retry and restart.

### 2. High — Retrying a private-folder turn can bind a later workspace

**Code inspection, pending an interactive reproduction.** In workspace-picker mode, run a turn with the private folder, run a later turn in workspace W, then edit and retry the first. The restored draft can contain `opened: null`. The renderer's nullish fallback treats that explicit choice as missing and can substitute W from the conversation map. The chip and outbound selection can then disagree. This affects where commands and relative file operations run.

See [GeneralAgentChat.tsx](../apps/shell/src/renderer/src/general-agent/GeneralAgentChat.tsx#L350) 350–383, 688–721, 829–861 and 921–937, plus ipc.ts 352–368. Preserve the distinction between an omitted field and explicit null. Derive the chip, approval context and submitted folder from one resolved value. Test retry and Resume in both directions, including a renderer remount.

### 3. High — Reused provider IDs can erase evidence of attempted actions

**Reproduced end to end against a scripted provider.** Four sequential calls used the same ID and name. The sequence was approved, malformed, denied, approved. The final export contained only the first and fourth tool receipts. The malformed attempt was missing and the denial disappeared. The test showed no execution of the denied call.

The bridge suppresses duplicate host events by provider ID. It clears the previous invocation only on a later successful approval. The service reuses an unfinished receipt. See pi.ts 269–278, 313–315, 359–370 and service.ts 364–374, 455–518.

**Fix and acceptance test.** Give each attempted call a Nawa occurrence ID before validation. Retain the provider ID for correlation. Deduplicate only events belonging to the same occurrence. The four-call test must retain four outcomes and exactly two executions after reopen and export.

### 4. High — Persistent save failure can trap shutdown

**Reproduced with the Electron IPC test harness.** With the store's final save forced to fail, three simulated quit events produced three prevented exits and three new calls to quit. The save had been attempted four times including the initial failure. Shutdown also blocked manual Retry Save.

The failed run remains active. Shutdown waits on already-settled work, then calls quit again without checking whether the save succeeded. See service.ts 1019–1042, 1148–1155 and ipc.ts 131–165, 584–594.

**Fix and acceptance test.** Bound automatic retries. On persistent failure restore an interactive state with Retry Save and an explicit exit decision that describes unsaved data. Test failed transcript writes and failed lease finalization separately. Confirm that neither path repeats a tool.

### 5. Medium — Failed attempts can appear as ordinary answers

**Stream reproduced, presentation reviewed in code.** A partial answer followed by a retryable overload and a successful reply emitted both text segments. The model receipts carry retry links, but the assistant segments lack the attempt link needed to distinguish superseded text in the transcript. See service.ts 375–440, 601–613, [activity.ts](../apps/shell/src/renderer/src/general-agent/activity.ts#L54) and [general-agent-outcome.ts](../apps/shell/src/shared/general-agent-outcome.ts#L49).

Associate each segment with its model attempt. Keep failed text in the debug record, label it in the UI and avoid presenting it as a second final answer. Test conflicting statements across retries and verify the transcript, Markdown export and next-turn context agree.

### 6. Medium — Verification double-counts a single failure

**Reproduced using the existing real-command repair scenario.** The verifier failed once, Pi's repair ran, and verification passed. The result showed two failed and two completed tools. Each invocation produced both `verify_project` and `command_log`. The summary counted both as independent actions.

See service.ts 532–559, 886–912, store.ts 855–885 and general-agent-outcome.ts 88–97. Link both receipts by job ID. Keep the history, show one failed check followed by one passing recheck, and distinguish recovered checks from outstanding failures. Do not infer that unrelated failed tools were repaired.

### 7. Medium — Nested result paging adds calls and sometimes approvals

**Reproduced with a simulated history page through the real worker.** A 4,000-character memory page with source offset 4,000 became a 4,069-character serialized record with an outer continuation at 1,760. That offset applies to JSON, not the source. Scoped file reads can similarly return up to 12,000 characters and then require separately approved `read_task_result` calls.

See [conversation-memory.ts](../packages/agent-core/src/conversation-memory.ts#L190) 190–212, approval-policy.ts 184–191 and 244–248, service.ts 798–825, and pi-worker.mjs 704–730 and 867–904. Give each result one paging owner. Size the source page to the context window and preserve its cursor. Keep existing approval boundaries. Test a needed passage in the middle of a long scoped file and an older receipt.

### 8. Medium — Tool selection can miss follow-ups or exceed the context budget

**Reproduced with local selection and synthetic schema tests.** “What about Kyoto tomorrow?” after Osaka produced no web hint. “Explain the history of Japan” suggested chat memory. With a 4,096-token model and a synthetic 600-option tool, the first oversized candidate exhausted context. Selecting the same tool later through discovery also failed. These are distinct failure modes.

See [tool-selection.ts](../apps/shell/src/main/general-agent/tool-selection.ts), pi.ts 169–172 and pi-worker.mjs 675–698, 734–780, 844–849. Consider a weak, recent tool-family hint for explicit follow-ups. Recheck current eligibility and never carry grants forward. Budget the full activated set including dependencies, guidance and a response allowance. If it cannot fit, keep discovery available and explain which smaller set to try.

### 9. Medium — Recovery has gaps across process boundaries

**Code inspection.** A crash between transcript commit and lease completion can leave a completed transcript and an incomplete run ledger at restart. General Agent also does not supply the optional request ID supported by the coordinator. Reconcile the run and turn by durable IDs and test a lost send acknowledgement. See service.ts 250–267, 1004–1014 and run-coordinator.ts 77–90, 133–158.

During repair verification, a worker failure aborts the bridge's host signal, but managed commands use the outer turn signal. The bridge can wait for a job before the service reaches cancellation. See pi.ts 249–260 and 407–422, service.ts 532–534, 882–897 and 939–946. Test a worker exit during verification. Cancel owned jobs on worker failure while still collecting actual outcomes from native operations already dispatched.

## Performance and response quality

The four local Osaka debug archives are observations of different runs. The wording, returned sources, worker build and server conditions varied. The runs cannot establish a general speedup.

| Metric                                               | Original |      V2 |     V3 |      V4 |
| ---------------------------------------------------- | -------: | ------: | -----: | ------: |
| Initial tools                                        |       20 |       4 |      4 |       4 |
| First input tokens                                   |    4,450 |     828 |    834 |     868 |
| First request to first streamed delta                |   67.9 s |  28.4 s | 25.9 s |  45.7 s |
| Model calls / tool calls                             |    2 / 1 |   3 / 3 |  2 / 1 |   2 / 1 |
| Last request input tokens                            |    5,668 |   6,459 |  2,007 |   2,184 |
| Accepted turn to first final text delta, approximate |   90.7 s | 103.5 s | 49.5 s | 126.3 s |
| Accepted turn to saved completion                    |  104.7 s | 132.5 s | 67.2 s | 160.3 s |

**V4 timeline.** The first provider call began about 1.89 seconds after acceptance and ended at 48.64 seconds. Search ran from 48.66 to 52.99 seconds. The second call ran from 53.00 to 160.17 seconds. Finalization ended at 160.27 seconds. The two calls took 153.91 seconds combined, about 96% of the recorded interval. The first-delta waits grew by 80.73 seconds across both calls, accounting for about 87% of the 93.10-second regression from V3. The opening call alone regressed by 19.81 seconds before a thinking-mode switch occurred.

**Measurement limits.** The user receipt starts after preflight. For this streaming adapter, the model entry starts near response headers. Estimate request dispatch by subtracting inference duration from the model finish time. Adding header time to that duration counts it twice. First text is a provider event. A visible chat update still requires filtering, persistence, IPC and rendering. The archive cannot separate server queue time from prompt processing. See pi-worker.mjs 418–455 and 928–1029, service.ts 601–613 and store.ts 744–763.

**Reasoning and cache.** The tested local Qwen template writes the reasoning setting into the first system line. The same synthetic tool exchange retained 449 of 449 initial tokens with thinking on both times, 450 of 450 with it off both times, and only 9 of 450 when switching from off to on. V3 reported 880 cached tokens on its second call. V4 switched and reported zero. The template experiment demonstrates lost prefix compatibility. It cannot quantify the delay caused by that loss. Missing provider cache metrics can also appear as zero through the SDK.

**Recommendation.** Keep user-selected reasoning consistent within a task. For the default, benchmark the configured model default throughout the turn before trying a lower-effort option. Keep the standalone greeting shortcut. Compare matched cold and warm runs with the same model build, tool definitions, recorded tool responses and no competing benchmark. Track factual accuracy, citations, total completion time, first visible text and server-reported prompt processing. Do not disable reasoning across all substantive tasks based on four examples.

**Evidence quality.** V2 fetched two extra pages and described an evening rain prediction as past rainfall. V3's 2% figure was available in a result title. V4 gave a more detailed answer but speculated about why forecasts differed. Check titles as well as previews, timestamps and observation versus forecast periods. Avoid treating conflicting probabilities over different time intervals as a single range.

## Observability and validation plan

1. Record click, acceptance, worker readiness, request dispatch, headers, first delta, first visible text, verification and durable save separately. Correlate them with opaque turn, attempt and tool occurrence IDs. Keep credentials, raw prompts and private reasoning out of metrics.
2. Distinguish measured usage from budget reservations. When output usage is missing or zero, pi-worker.mjs 334–341 charges the request allowance. A conservative budget charge should be marked as such in the UI. Preserve unknown cache usage separately from measured zero when the provider allows it.
3. Record result size before and after preview, which pages were read and which tool set was active. Keep full-payload logging optional. For large chats, measure notification volume and snapshot bytes before changing the renderer. Consider one in-flight refresh with one trailing refresh per chat.
4. Prioritize the incomplete-answer, workspace-binding, receipt-identity and shutdown cases before tuning speed. Then fix retry presentation, verification counts and paging. Benchmark reasoning separately so a performance change cannot hide a reliability regression.

### Review evidence

The final focused Vitest run recorded **551 passed and 15 skipped** across 42 files. It covered General Agent, approvals, conversation persistence, sessions, scheduling, connections, native tools, the shared chat panel and public-page parsing. Five additional temporary diagnostic cases exercised length, empty stop, repeated IDs, verification counts and persistent save failure. These cases checked the observed behavior, including defects. They were removed after the review. Convert them to permanent tests of the corrected behavior when implementing fixes.

This was a review. No runtime behavior changed. The checks used local fixtures and saved archives. A full interactive Electron walkthrough, live provider comparison, deliberate process crash and production disk failure were outside the executed checks.
