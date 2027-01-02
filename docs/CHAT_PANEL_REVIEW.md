# Chat panel review

## Implementation update

The findings below describe the pre-change code. The implementation now separates failure status from answer text, prevents failed exports from being continued as prompts, and puts the answer before the activity disclosure. Agent tasks show the configured check outcome when available. Computer actions keep their individual confirmations and exact values.

- **Export JSON** downloads the active transcript. **Full archive (JSON)** asks for confirmation before including the saved record, which can contain older versions, drafts and sensitive tool data. Both exports can contain sensitive user-authored text.
- **More chat options → Troubleshooting** shows the recent diagnostic report for the current app storage area. Workspace and agent panels record observed run completions. Editors and file preview record request failures. An individual activity also has its own Troubleshooting disclosure. The copied text matches the displayed report.
- Chat diagnostics keep up to 100 local events, dropping entries older than seven days on read or write. **Clear local chat diagnostics** leaves conversation history intact. The optional MCP server log remains separate, resets at launch and has a 10 MB size limit. No automatic report upload was added.
- Existing conversations are preserved. Older failing replies are filtered at display and export time. Local exact action details, terminal output and full archives can still include private information.

## Original review

**Recommendation** — Put the answer, its reliability, any changes already made and the next decision in the conversation. Keep supporting evidence one click away. Generate a separate, content-free diagnostic record for troubleshooting. Some information, including credentials and document contents, should never enter that record.

This review covers Workspace, file preview, general and custom agents, Computer Use, agent setup and testing, conversation history, and the assistants in Docs, Sheets, Slides, PDF, HTML and Markdown. Findings describe the current code. Layout, wording, retention and tests below are recommendations. P1 items affect what users send, share or authorize. P2 items affect interpretation and troubleshooting.

## Findings in priority order

### P1 · A failed export can put error text in the next prompt

When an analysis export is pending, the [Workspace error handler](../apps/shell/src/renderer/src/workspace-chat-run.ts#L861) joins the unfinished-export notice to the error and marks the turn incomplete. [Finalization](../apps/shell/src/renderer/src/workspace-chat-run.ts#L427) writes that string into the assistant message. [Continue answer](../apps/shell/src/renderer/src/WorkspaceChat.tsx#L1134) copies up to 4,000 characters of that message into a new draft and calls Send. Both [local](../apps/shell/src/renderer/src/workspace-chat-run.ts#L285) and [remote](../apps/shell/src/renderer/src/chat/remote-workspace-run.ts#L244) submission can consume that draft. This requires a user click. The user expects to continue the answer, and may instead send technical details or overwrite an unsent draft.

**Change first.** Keep partial answer text, execution failure and export state in separate fields. Offer **Review tables** or **Check export** when the file outcome is uncertain. Only offer **Continue answer** for actual partial prose. Preserve existing drafts. For older mixed records, exclude errored text from continuation and offer an editable retry of the original question.

### P1 · The diagnostics preview understates what gets copied

[Debug details](../apps/shell/src/renderer/src/chat/activity/ActivityTimeline.tsx#L387) warns about file content and previews selected fields. [Copy diagnostics](../apps/shell/src/renderer/src/chat/activity/ActivityTimeline.tsx#L263) serializes the entire activity object. Workspace steps can include file targets, arguments, facts, and output excerpts. The [redaction helper](../apps/shell/src/application/directory-actions/activity.ts#L15) explicitly allows residual file content, and [step construction](../apps/shell/src/application/directory-actions/activity.ts#L212) retains bounded output. In agent chat, the [step mapping](../apps/shell/src/renderer/src/general-agent/activity.ts#L65) carries metadata and [full details load separately](../apps/shell/src/renderer/src/general-agent/GeneralAgentChat.tsx#L831). The clipboard issue does not imply every agent payload is copied.

Build one allowlisted report, render its exact serialized text in a preview and copy that same string. Omit free text, paths, configuration, arbitrary facts and payloads. Keep **Copy answer** independent. Put **Troubleshooting** in the turn menu so users can find a reference without opening individual steps.

### P1 · Export JSON includes more than the displayed transcript

[History actions](../apps/shell/src/renderer/src/history/HistoryPanel.tsx#L682) pass complete records to the [shared exporter](../packages/ui/src/conversation.ts#L38). Workspace [saves activity fields](../apps/shell/src/main/history/history-worker.cjs#L253) and [exports versions and drafts](../apps/shell/src/main/history/history-worker.cjs#L936). Agent [export includes stored tool input](../apps/shell/src/main/general-agent/store.ts#L885). [Editor history](../packages/ui/src/use-editor-conversations.tsx#L1110) supplies the full chat alongside the active version. Markdown formats message text only, which can itself contain a failure string. These are user-initiated local downloads. The issue is their unexpected scope.

Offer **Export conversation** for visible messages, citations and user-facing results in the active version. Make **Full archive** a separate choice with an inventory of drafts, older versions and action details before download. Filter nested messages as well as the top-level details field. Label support reports separately and keep archives out of the support workflow.

### P1 · Errors can look like answers and can contain service responses

The [provider formatter](../packages/ai-provider/src/http-error.ts#L2) can retain 500 characters of a non-HTML response. An [HTTP failure path](../packages/ai-provider/src/protocols/gemini.ts#L373) and the [agent loop](../packages/agent-core/src/loop.ts#L1317) illustrate how errors travel as strings. [Workspace](../apps/shell/src/renderer/src/chat/WorkspaceMessage.tsx#L65) renders errored assistant text through the rich answer renderer. [Preview](../apps/shell/src/renderer/src/PreviewAssistant.tsx#L331) can display a tool's error output directly and store the failure as a reply. [Docs](../apps/docs/src/renderer/ai/AiPanel.tsx#L1531) displays the supplied error in the transcript. [Agent setup](../apps/shell/src/renderer/src/general-agent/AgentCreator.tsx#L233) and [history](../apps/shell/src/renderer/src/history/HistoryPanel.tsx#L210) also stringify failures. Exact content depends on the upstream error.

Translate errors at the execution boundary into a category, safe localized message, effect on work, available actions and reference. Render failures as plain status cards. Keep valid partial content separate and selectable. Use the category to offer model settings, replacing the [keyword check](../apps/shell/src/renderer/src/general-agent/GeneralAgentChat.tsx#L1300). A save error can arrive as both a [status entry](../apps/shell/src/main/general-agent/service.ts#L180) and a [save banner](../apps/shell/src/renderer/src/general-agent/GeneralAgentChat.tsx#L1175). Show one persistent **Retry save** action that never repeats the task.

### P1 · Approval decisions require users to interpret implementation data

[Agent approvals](../apps/shell/src/renderer/src/general-agent/AgentToolApproval.tsx#L226) show a friendly action plus the internal tool name. For computer batches the [service serializes steps](../apps/shell/src/main/general-agent/service.ts#L827) and the [required checklist](../apps/shell/src/renderer/src/general-agent/AgentToolApproval.tsx#L277) displays each as JSON. [Workspace review](../apps/shell/src/renderer/src/directory-actions/ApprovalCard.tsx#L218) already provides before/after evidence alongside native operation inputs.

Describe every step as an action on an identifiable target. Keep the actual command, working directory, affected files, account, recipient, data being sent, overwrite or deletion risk, permission duration and stop shortcut visible when relevant. Preserve every required confirmation. Provide **Exact details** for underlying values. If a step cannot be described safely, require inspection of the exact proposal or decline it. Keep commands and reviewed content within the permission flow, outside routine logs.

### P2 · Agent progress, verification and results give competing signals

[Task progress](../apps/shell/src/renderer/src/general-agent/GeneralAgentChat.tsx#L1029) can report that the configured check passed. The [timeline heading](../apps/shell/src/renderer/src/chat/activity/ActivityTimeline.tsx#L240) appends “result not verified” to settled task outcomes, with a [broader explanation](../apps/shell/src/renderer/src/i18n/agent-outcome/en.ts#L7) inside the disclosure. [File checks](../apps/shell/src/renderer/src/chat/results/ArtifactResults.tsx#L272) separately track whether the current version matches the one checked. These statements concern different things. [Outcome summaries](../apps/shell/src/renderer/src/chat/activity/AgentOutcomeSummary.tsx#L19) also count model failures and recovered requests, while [failed internal steps](../apps/shell/src/application/activity/model.ts#L9) can enter the visible list.

Lead with the consequence. For example, “Created report.xlsx. File opens. Totals still need review.” Name the check that passed and its limits. Show unresolved failures, skipped work that changed coverage, and possible side effects after Stop. Move recovered retries, token counts, timings and internal stages into diagnostics. Show usage in task details when requested, and warn before a user-set limit blocks work.

### P2 · Activity is too technical in the shell and too quiet in the editors

[Expanded shell steps](../apps/shell/src/renderer/src/chat/activity/ActivityTimeline.tsx#L142) expose tool keys, retry identifiers, JSON facts and argument/result sections outside Debug details. [Running jobs](../apps/shell/src/renderer/src/general-agent/GeneralAgentChat.tsx#L1256) show commands in summary lines and terminal output underneath. [Shared editor activity](../packages/ui/src/ChatToolActivity.tsx#L60) chooses between working and completed based on running state alone. Error state is inside the collapsed group, represented by an icon hidden from assistive technology. The default [output view](../packages/ui/src/ChatToolActivity.tsx#L32) presents tool output directly. This finding concerns the group itself. A separate answer can still explain a failure.

Use **What happened** for a short list of meaningful actions. Show “Updated 3 sheets. 1 sheet was skipped” when supported by receipts. Use explicit text for unresolved errors, and preserve native result previews. Put job output in a deliberate local **View terminal** action. Keep Stop available even when details are collapsed. Avoid announcing streaming tokens, elapsed seconds and every retry to screen readers.

### P2 · The existing logs serve different purposes

The [run coordinator](../apps/shell/src/main/agents/run-coordinator.ts#L40) stores lifecycle records for recovery. Conversation stores retain user content and evidence. The [optional MCP log](../apps/shell/src/main/mcp/app-mcp.ts#L89) has a [launch-scoped file and recent buffer](../apps/shell/src/main/mcp/mcp-logger.ts#L37). It records [exception messages](../apps/shell/src/main/mcp/mcp-server.ts#L145) and [session identifiers](../apps/shell/src/main/mcp/mcp-server.ts#L285) when enabled. The inspected paths do not provide one consistent safe report for all chats.

Keep lifecycle records for recovery and reviewed actions for accountability. Apply field filtering at the point of logging, including MCP. Replace message interpolation and session IDs with stable error codes and a generated support reference. Avoid copying conversation records into a new log.

## What the user should see

| Surface | Visible when relevant | On request |
| --- | --- | --- |
| Header and history | Active agent, workspace or file, conversation title and clearly scoped history. Show unsaved, archived or waiting states. | Search, versions, rename, archive, delete, export and storage explanation. Keep history rows title-first. |
| Composer | Current target, selected files or folder count, model choice, attachments, Send or Stop, paused queue and missing setup. Flag a changed target before the next send. | Full selection, skills, connection grants, model options, queue order and execution limits. |
| Workspace and analysis | Answer, sources, coverage gaps, changed files, tables ready or needing review, actual output location and Open action. | Citations, page or sheet references, table exclusions, file changes, checks and source freshness. |
| Single-file preview | File name, answer and any mismatch with the current version. Offer refresh when stale. | Page or range evidence and previous snapshot status. |
| General and custom agents | Task outcome, useful live action, approval, outstanding risk, deliverables and retry or resume where safe. | Plan, checkpoints, grant history, check results, usage and reviewed command output. |
| Computer Use | Controlled app or window, action, control duration, active permission and emergency Stop. | Step-by-step receipts, permission scope and exact reviewed values. |
| Docs, Sheets, Slides, PDF, HTML and Markdown | Active document or selection, answer, applied or pending changes, partial failures and available recovery controls. | Native preview, differences, affected locations and undo or restore when supported. |
| Agent setup and testing | Build or test mode, capabilities requested, validation issues and Save state. | Tool configuration, permission explanations and safe test results. |

Keep the existing [Workspace scope warning](../apps/shell/src/renderer/src/WorkspaceChat.tsx#L1075), [agent context switch](../apps/shell/src/renderer/src/general-agent/GeneralAgentChat.tsx#L1410), [source status in preview](../apps/shell/src/renderer/src/PreviewAssistant.tsx#L554), [file change review](../apps/shell/src/renderer/src/WorkspaceChat.tsx#L995) and [scoped history title](../apps/shell/src/renderer/src/history/HistoryPanel.tsx#L446). They explain which resources the assistant used. Put important exceptions next to the affected answer even when the activity group is closed.

### Suggested turn layout

```text
Conversation title                       Agent or workspace · History
  User question
  Live action or approval                                      Stop
  Answer or partial answer
  Important exception or change                          Review / Fix
  Sources · Output files                                        Open
  What happened ▸                         Copy · Retry · More actions
Selected context · Model
Message composer                                                Send
```

Show only applicable rows. A successful text-only reply needs no activity counter. While waiting for permission, put the decision before the composer. A completed turn should lead with its answer. Restore focus after decisions and preserve expansion choices during streaming. Use one localized status announcement per meaningful state change.

| Situation | Example message | Action |
| --- | --- | --- |
| Partial source coverage | “I used 4 of 5 files. The locked workbook was excluded.” | Review sources |
| Export interrupted | “The export stopped. I couldn’t confirm whether the database was created.” | Check output |
| Stopped after a change | “Stopped after updating 2 files. Those changes remain.” | Review changes |
| Save failure | “This reply hasn’t been saved. Keep this tab open.” | Retry save |
| Model unavailable | “The selected model is unavailable. Your draft is still here.” | Choose model |

Use these messages only when the application can substantiate the counts, retained draft and effects. State uncertainty explicitly when evidence is missing.

## Logging and retention

| Destination | Include | Exclude |
| --- | --- | --- |
| Conversation history | User messages, answers, requested drafts and versions, source references, decisions, user-facing failures and effect receipts needed to resume or review. | Debug dumps, stack traces, provider bodies and duplicate progress messages. |
| Local diagnostics | Time, app version, panel, generated correlation reference, stage, action category, status, duration, retry count, error code, HTTP status, exit code, and counts when relevant. | Free-form errors and payloads, user identifiers, raw database or session IDs, document names, absolute paths, URLs with parameters and account details. |
| Support report | Exact preview of the selected run’s filtered events, copied or downloaded on explicit request. | Conversation records, other runs, drafts, previous versions and any fields outside the report schema. |

**Never put in routine logs or support reports** — prompts, answers, file excerpts, table rows, embeddings, screenshots, clipboard contents, raw commands, stdout or stderr, tool inputs or outputs, headers, cookies, credentials, tokens or private reasoning. A user may need to inspect a command or document diff locally. That does not authorize duplicating it in diagnostics.

An illustrative event for a failed export could look like this.

```json
{
  "reference": "R-7K3M9P",
  "panel": "workspace",
  "stage": "export",
  "status": "incomplete",
  "code": "EXPORT_INTERRUPTED",
  "effect": "unknown",
  "durationMs": 1830,
  "retryCount": 0
}
```

Use a typed allowlist with bounded values and reject unknown fields. Apply the same projection to file logs, console output, clipboard and reports. Preserve separate access controls and deletion rules for local history. Start with a small rotating local log, for example seven days or 10 MB, whichever comes first. Offer **Clear diagnostics**, show what it removes and keep automatic upload off. These limits are proposed defaults.

## Implementation and verification

1. Separate answer text, user notices, approvals, effect receipts and diagnostic events at the run boundary. Fix continuation and export paths first. Avoid rewriting saved conversations. Apply safe projections when reading older records.
2. Share the outcome wording and status rules across the shell and editors. Keep their native approval and result controls. Group repeated internal actions and surface only failures that affect the user.
3. Add regression tests using distinctive fake values in a path, document, command, provider response, tool result, draft and old version. Compare clipboard bytes with the preview. Verify normal exports, support reports, logs and continuation prompts contain only their intended fields.
4. Exercise stop after a write, failed save followed by retry, declined approval, recovered model retry, stale evidence, failed editor steps, queued messages and partial export. Confirm no repeated side effects and no lost draft. Verify keyboard access, screen-reader announcements, narrow panels, zoom and English, Japanese and Arabic layouts.

**Review evidence** — Source inspection and 236 passing tests across 30 files. The shell run covered 175 tests for agent UI, outcomes, approvals, history, activity, artifacts, preview history, workspace runs and MCP logging. Shared UI contributed 61 tests for chat controls, activity, queues and editor conversations. These are existing tests. The failure paths above were traced in code. Live provider failures, real desktop automation, visual layouts and assistive technology were not exercised.
