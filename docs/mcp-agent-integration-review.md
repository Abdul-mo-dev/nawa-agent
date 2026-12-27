# MCP and agent integration review

26 December 2026 · Windows x64 · Node 26.15.1 · working tree based on `dffd968`

## Follow-up · 27 December 2026

The six findings below describe the original review. The [current guide](general-agent-mcp.md) covers the changes. The host now checks delivered DeskDive images and Cua window snapshots before input, discards stale views after handoffs, validates specialist permissions, invalidates borrowed catalogs and reports live availability separately from catalog status. Nawa still owns conversation history and Pi drives each task.

The focused shell run passed 598 tests with 10 skipped. A subsequent run of the three computer and MCP suites passed 62 tests, including a new case for expired catalog cursors. All 14 Electron scenarios passed. The native Cua check used a temporary editor and verified a new tab containing `test`. DeskDive setup and discovery used the native server in a scratch profile. Foreground input and handoffs used a simulated server. Installed user permissions were unchanged.

## Computer specialist follow-up

The [Computer Use Specialist](general-agent.md#computer-use-specialist) now has a dedicated chat and a computer-only delegation path. The read-only delegation findings below refer to the four original roles.

## Original decision

Nawa owns the conversation and Pi runs a fresh task for each accepted turn. The main process checks permissions, executes approved host operations and records outcomes. This division worked in the tested flows. The editor and CLI integrations passed the selected checks.

**Keep foreground work supervised.** The most important gap is that the harness can authorize another action without evidence of what the agent actually saw. The host should verify the evidence it delivered, even when the model has been told to check the screen. Fix findings 1 and 2 before relying on continuous desktop control.

This review changed no runtime behavior, installed configuration or permissions. Line numbers refer to the reviewed working tree. Probe results below describe the existing behavior.

## What is connected

| Surface | What the agent can use | What I verified |
| --- | --- | --- |
| General Agent | [Pi task tools](../apps/shell/src/main/general-agent/pi-worker.mjs#L451), local native tools, permitted connections and [MCP discovery, invocation and result readers](../apps/shell/src/main/general-agent/host-tools.ts#L61) | The worker uses [in-memory history supplied by Nawa](../apps/shell/src/main/general-agent/pi-worker.mjs#L404). The [main process](../apps/shell/src/main/general-agent/pi.ts#L205) invokes the approved host arguments. Small contexts can select a subset of tools. |
| Saved specialist | Capabilities and an optional per-server or per-tool selection copied into the conversation | [Creation](../apps/shell/src/main/general-agent/store.ts#L375), [task snapshot](../apps/shell/src/main/general-agent/mcp-management.ts#L65), [execution filters](../apps/shell/src/main/general-agent/ipc.ts#L247). A new conversation is needed after editing a specialist. See finding 4. |
| Delegated specialist | A short task with scoped reads and, for research, available web tools | [Delegation](../apps/shell/src/main/general-agent/delegation.ts#L48) supplies a limited tool set and shares task limits. It does not inherit the parent's MCP clients or conversation. |
| Scheduled task | The same task entry with fresh approvals and no selected attachments | [Scheduler dispatch](../apps/shell/src/main/general-agent/ipc.ts#L425) and scheduler tests. An unattended schedule can wait for approval. |
| Workspace and editor agents | Editor skills, memory and permitted directory tools | [Shared loop](../packages/agent-core/src/loop.ts#L537) and [execution check](../packages/agent-core/src/loop.ts#L1548). A General Agent MCP registration does not automatically appear in editor chat. Tested Docs, Sheets, Slides, PDF, Markdown and HTML. |
| Account connections and web search | Account-specific operations and a separate search provider path | [Account grant filtering](../apps/shell/src/main/connections/agent-tools.ts#L315) and [Parallel search MCP](../packages/ai-search/src/parallel-mcp.ts#L6) tests. No live account operations. |
| External client calling the desktop app | [Loopback HTTP and SSE](../apps/shell/src/main/mcp/mcp-server.ts#L110), per-client document sessions and optional background generation | Electron tested live tabs, saving, reading PDFs and headless generation. Enabling this server does not register an MCP for General Agent. |
| External client calling the CLI | File operations over stdio or HTTP with [transport-specific filtering](../packages/cli/src/mcp/server.ts#L113) | The built CLI reported 32 distinct names over stdio. CLI transport, registration and HTTP tests passed. |

## Computer use on this machine

The [preset lists](../apps/shell/src/shared/computer-use.ts#L7) define maximum permissions. The server version, launch arguments and specialist selection determine the actual catalog.

| Engine | Permitted names | Live names | Development profile |
| --- | ---: | ---: | --- |
| Cua Driver 0.79.3 | 19 | 19 | Missing. Verified with a separate test installation. Select the allowed Windows apps during setup. |
| DeskDive 0.5.1 | 6 | 6 | Configured. Verified setup and discovery in a scratch profile. |
| Playwright 0.0.88 | 22 | 16 | Configured with isolated Edge. Tested a local page in a separate headless session. |

The development profile contained older Windows-MCP and HCU entries. The [loader](../apps/shell/src/main/general-agent/mcp-config.ts#L151) skipped them and returned Playwright and DeskDive. This was a read of the saved profile. It does not identify the servers connected to an already running turn.

Playwright returned all 16 names in its first live response. The absent names were `browser_check`, `browser_uncheck`, `browser_mouse_click_xy`, `browser_mouse_move_xy`, `browser_mouse_drag_xy` and `browser_mouse_wheel`. Nawa correctly filtered the live list. The click schema required `target`. A trial with `ref` was rejected, then the same reference passed as `target` changed a local button from **Add 42** to **Added 43**. I verified the new label, tab creation and browser closure. Always consult the live schema.

## Findings in priority order

### 1. High — DeskDive can accept a workflow after an omitted screen

**Evidence.** [Image delivery](../apps/shell/src/main/general-agent/mcp-client.ts#L144) omits the image for a text-only model. [Observation tracking](../apps/shell/src/main/general-agent/mcp-client.ts#L915) credits a successful observation and infers full coverage from request flags. A [text-only test fixture](../apps/shell/tests/fixtures/deskdive-mcp.cjs) can therefore satisfy the full-screen check.

**Reproduction.** With a simulated ready host, return a PNG for `desktop_observe({})` and request text-only output. The receipt says `binaryOmitted: true` and has zero attached images. Submit one reviewed workflow step. The fixture receives `session_status` and `desktop_act`. No real input was sent.

**Fix and regression check.** Require a usable delivered observation for visual input and a verified full view for workflows. Distinguish missing, cropped, differential and full images. Test omitted, invalid and over-budget images as well as a successful full image. Explain the vision requirement before offering visual control. Keep status and emergency stop available.

### 2. High — Cua can act before observing and treats session metadata as verification

**Evidence.** The [client](../apps/shell/src/main/general-agent/mcp-client.ts#L858) requires a prior observation specifically for DeskDive. The [observation list](../apps/shell/src/main/general-agent/computer-use.ts#L171) includes `get_session`. The [post-call check](../apps/shell/src/main/general-agent/mcp-client.ts#L926) clears the pending observation on that classification.

**Reproduction.** A simulated Cua server received a first `click` without a window read. Nawa blocked a second immediate click. Calling `get_session` then allowed another click without inspecting the application. This demonstrates dispatch by Nawa. The native driver may independently reject a particular target.

**Fix and regression check.** Track the last usable target state by connection, process and window. Require matching state before input and after a mutation. Session health and cursor metadata cannot establish the result of an edit. Test a different window, a changed connection, failed verification and a valid fresh target. Preserve background-only enforcement.

### 3. Medium — Local review can leave an old DeskDive observation usable

**Evidence.** [Supervision polling](../apps/shell/src/main/general-agent/mcp-client.ts#L677) returns immediately for `reviewing` but clears the observation for `paused`. The [skill](../apps/shell/src/main/general-agent/skills/deskdive/SKILL.md) asks for a fresh observation after handoff.

**Reproduction.** Deliver a visible fixture image, poll while the host reports `reviewing`, switch it to `ready`, then request input without another observation. The mock received the action. Repeating with `paused` blocked input. The host still blocks input during active review.

**Fix and regression check.** Invalidate the prior observation on both handoff states. Verify that returning to ready requires a new view, even when the original task grant is still valid.

### 4. Medium — Specialists can select actions that cannot execute

**Evidence.** [Agent Creator](../apps/shell/src/renderer/src/general-agent/AgentCreator.tsx#L391) offers independent checkboxes. [Catalog filtering](../apps/shell/src/main/general-agent/computer-use.ts#L150) checks names. [DeskDive](../apps/shell/src/main/general-agent/mcp-client.ts#L878) also requires observation and status access. [Cua](../apps/shell/src/main/general-agent/computer-use.ts#L370) requires each nested action to be permitted.

**Reproduction.** A specialist with only `desktop_observe` and `desktop_act` saw both names, then received “DeskDive needs session_status permission before acting.” A Cua specialist with only `run_steps` saw that tool but could supply no permitted action. Both restrictions held at execution.

**Fix and regression check.** Validate prerequisites when saving and when producing the effective catalog, search results and skill availability. Offer a clear choice to add required permissions or drop the unusable action. Never grant the dependencies silently. Cover existing conversations with incomplete access selections.

### 5. Medium — A borrowed server can report an outdated catalog as complete

**Evidence.** A [borrower starts without a page](../apps/shell/src/main/general-agent/mcp-client.ts#L476). Its [cache check](../apps/shell/src/main/general-agent/mcp-client.ts#L352) compares versions only if a page exists. The [owning connection](../apps/shell/src/main/general-agent/mcp-client.ts#L486) receives the change event and invalidates the runtime cache. The borrower's copied summary survives.

**Reproduction.** Manually launch the [dynamic stdio fixture](../apps/shell/tests/fixtures/general-agent-echo-mcp.cjs) with `NAWA_FIXTURE_DYNAMIC_TOOLS=1`. Borrow it in a new task, invoke cached `echo` before collecting a task-local page, then wait for the list change notification. The runtime cache cleared. The task still reported `complete: true` with only `echo`. Live discovery returned `echo` and `added`.

**Fix and regression check.** Version the snapshot independently of the task's current page. After a notification, mark stale summaries and search results unchecked until refreshed. Test changes before the first borrower listing, after a listing and between pages.

### 6. Low — Discovery cannot distinguish a busy server from one ready for this chat

**Evidence.** [Server summaries](../apps/shell/src/main/general-agent/mcp-client.ts#L397) use the [borrow lookup](../apps/shell/src/main/general-agent/mcp-runtime.ts#L218) for launch hints. [Acquisition](../apps/shell/src/main/general-agent/mcp-runtime.ts#L134) separately enforces conversation ownership and leases.

**Reproduction.** Keep a manual server for conversation A. After A finishes, B sees a complete checked catalog without a busy or ownership hint. Live listing correctly refuses B because A owns the session. Separately, a successful DeskDive `session_stop` kept the foreground reservation until the first task closed. A second task remained blocked during that interval.

**Fix and regression check.** Show separate catalog and availability states. Explain when the user must stop a retained session in Settings or wait for a task to end. Keep ownership checks at acquisition. Test both the busy state and subsequent release. Preserve exclusive control while the former owner can still issue input.

## Verification record

| Selected checks | Passed | Skipped |
| --- | ---: | ---: |
| Shell General Agent, MCP, connections, workspace, directory, approvals and related tools | 1,045 | 12 |
| Shell scheduler, skills, model readiness, capabilities and context | 59 | 0 |
| Shared agent core | 251 | 0 |
| CLI MCP | 74 | 2 |
| Search MCP | 16 | 0 |
| Docs, Sheets, Slides, PDF, HTML and Markdown agent/tool selections | 747 | 0 |
| **Vitest total** | **2,192** | **14** |
| Offline architecture and workspace tests | 22 | 0 |
| Electron end-to-end scenarios | 14 | 0 |

Shell TypeScript checking passed. The first Docs, Sheets and Slides run had 12 failures from unavailable Node global storage. The same selections passed with `NODE_OPTIONS=--no-experimental-webstorage`, allowing the DOM test environment to supply storage. Results count each selected test once. Two CLI symlink tests explicitly skip Windows.

The Electron run included [conversation ownership and grants](../e2e/general-agent-conversation.spec.ts), [live DeskDive setup](../e2e/deskdive-setup.spec.ts) and the ten `e2e/mcp-*.spec.ts` scenarios. The shell tests enabled `NAWA_TEST_CUA=1` and `NAWA_TEST_DESKDIVE=1` for native setup. The unusual observation and handoff cases used simulated clients. The browser check used a local HTTP page, isolated Edge and a temporary output folder.

This was a targeted integration review on Windows. It did not run all repository tests, real account writes, every hosted model, other operating systems or physical emergency-stop input during a live desktop operation. The passing tests establish coverage of the scenarios above. The reproduced findings need dedicated regression tests.
