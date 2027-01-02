# General agent chat

General Agent is a desktop assistant for research, scripts, connected services, coding and other multi-step work. Nawa owns the conversation and its history. Each accepted message starts a task in the Pi harness. The harness drives the model and tool loop within the task limits. Nawa checks permissions, presents approvals and records the results. It shares the folder browser and chat panel with Workspace Chat. The desktop shell uses the official Pi coding-agent SDK.

## Start a conversation

1. On **Home**, choose **New chat** and select **General agent**. Use **New agent chat** in the conversation header to start another chat.
2. Choose a tool-capable model using **Chat model** in the composer. Configure a local or remote API profile in **Settings → AI & Models** if needed. The Codex CLI sign-in is specific to that harness.
3. New agent chats use a private working folder by default. Open **+ → Select workspace** and choose a registered folder or browse for a new one. Its contents open beside the agent. Remove the folder chip to return to the private folder. Selecting a folder in the main sidebar opens Workspace Chat.
4. Open **Skills** to attach imported instructions. Choose a supported reasoning level in the model picker. Use **More → Agent settings** for project instructions, approvals, the computer model, execution limits and verification. **More → Recent tasks** opens task history.
5. Enter the task. By default, inspect each proposed tool and its complete arguments, then choose **Allow once** or **Deny**. The approval shows the requested command, file, query or connected tool first; **Exact tool details** retains every argument and starts expanded for file changes, connected-tool calls and unfamiliar requests. The optional scoped-read policy allows dedicated text and directory reads inside the captured working folder. Expand the activity above the answer to inspect tool steps and results; **Task configuration** contains the accepted settings, instructions, skills and connections. The approval stays available while the activity is collapsed.
6. Switch chat mode, browse Files or open a document while a task runs. The icon rail continues to indicate a running task or a pending decision. Use **Conversations** below **Starred** to return to any chat, or use history in the chat header to see just that agent's chats. **Stop task** cancels an active run, including a pending approval. A declined tool is recorded in its turn.

For a connected desktop preset, **Allow computer control for this task** lets the harness complete successive actions without bringing Nawa back to the foreground. Review the [limits and emergency shortcut](general-agent-mcp.md#computer-use) before enabling it.

The composer mode selector changes which chat is displayed. Each mode keeps its own conversation, draft and history. Workspace history retains its folder filter and conversation-management actions; General Agent history lists and searches Pi conversations. Selecting a folder does not send a message or approve a tool. A running task keeps the working folder recorded when it started, so browsing another folder affects a later task.

**New chat** opens an empty composer and preserves the previous unfinished draft in history. General Agent saves its text, selected model, skills, task settings and explicit file/folder selection together. Editing the workspace selection while composing updates that draft; reopening a saved draft does not silently replace its recorded selection. Changes to a previous task's accepted configuration never overwrite the next unsent draft.

Task preparation has a visible **Cancel task preparation** action, including the first message in a new conversation. Cancellation retains an unaccepted draft. **Stopping task…** remains visible while an accepted task stops. You can type the next message while a task runs; General Agent keeps it as a draft and explains that Enter does not queue or submit it. Review it and choose Send after the task ends.

For a Windows source checkout, use Node.js 22.19 or newer, npm 10 or newer, Rust MSVC and the C++ build prerequisites in the [desktop instructions](../README.md). Run from the repository root:

```powershell
npm ci
.\Start-NawaShell.ps1
```

## Export a conversation for debugging

Open **More chat options → Export full chat (debug JSON)** and confirm the download. The `.archive.json` file contains the saved transcript in `messages` and the complete ordered history in `details.entries`, including model attempts, tool inputs and results, approval decisions, task settings and status updates when recorded. Older turns are included even when the panel only shows recent messages.

For new runs, open a model entry’s `activity.inference` to investigate latency. All timing fields are in milliseconds.

- `workerInitMs` covers worker startup and session preparation. It repeats for each attempt in that worker. Count it once.
- `responseHeadersMs`, `firstTokenMs` and `firstTextMs` are offsets from request start. The first streamed delta can be a tool call or a reasoning token. A tool-only request may have no text. `durationMs` covers the whole request. These measurements overlap.
- `inputTokens` includes cache reads and writes. The provider may omit usage, reasoning or cache details. Estimated system and tool counts use Pi’s estimator. `contextPercent` uses reported input when available and an estimate otherwise. `outputTokensPerSecond` estimates generation speed after the first delta.
- `session` distinguishes a new session, recent history and a restored Pi checkpoint. `compactions` records compaction events preceding the attempt.
- `request` summarizes the outbound payload size, message roles, tool count, up to 100 advertised tool names in `toolNames`, and generation settings. It excludes raw prompts, private reasoning, credentials and attachments. The conversation and saved tool receipts elsewhere in the archive can still contain sensitive information.

The export reflects what Nawa has saved at download time. Wait for a running task to finish to capture its final status. Review file paths, commands and other sensitive content before sharing the file.

## Computer Use Specialist

Open **Home → Computer Use** for a dedicated chat. Choose the chat model as usual. Only enabled computer engines appear in this chat. Configure the engines under **Settings → Integrations** before asking for an action. This specialist has no shell, project file tools, account connectors or recursive delegation.

General Agent can also choose **Computer Use** automatically for a browser or desktop request. The model chooses when to delegate. For a guaranteed computer-only session, open the dedicated chat. Delegation shares the original task's budget, cancellation and approvals. You can inspect the proposed assignment before sending it to the specialist.

In General Agent's task options, **Computer specialist model** lets you choose a saved vision profile. By default the specialist uses the chat model. With a separate profile, only the specialist has access to the computer engines. The selected profile receives the approved assignment, supplied reference context and computer results, including screenshots. The parent receives a summary. The choice is saved for this conversation and can be reset to **Use chat model**.

See [computer setup and supervision](general-agent-mcp.md#computer-use) for engine selection, permissions and stopping control.

## Create a specialist

1. Open **Home → Agent Creator**. In **Build**, describe the job, who the agent helps and how it should respond. For example, ask for a writing coach that preserves your tone and explains every suggested change.
2. Review the proposed name and instructions. Ask for changes in the builder chat or edit the fields directly.
3. Open **Capabilities** and choose which tool groups this specialist may request. The default selection allows file reading and the Word, Excel, PowerPoint and PDF engines. Text writes, commands, web search, connected services and MCP servers start off. Specialists created before these switches were added use the default selection.
4. Try a request in **Test chat**. The default preview is text-only. Turn on **Test file tools** to run the enabled file engines on temporary samples. For example, ask the agent to convert `sales.csv` into `sales.xlsx`, or extract page two of `sample.pdf` into `excerpt.pdf`. Review the exact arguments and choose **Allow once** or **Deny**. Expand a result to preview the generated content.
5. Choose **Save agent**, then **Start chat**. The saved agent also appears under **My agents** on Home. Use **Edit** there to refine, retest or delete it.

The file test uses bare filenames in a temporary folder. It has no live editor, shell, web, connected service or MCP tools. It blocks overwrites and conversions requiring a desktop renderer. Clearing the test, changing the definition or closing the panel discards the sample files and test conversation. Prompts and approved tool results go to your selected model. Keep credentials out of instructions and test data.

Each new specialist conversation keeps a copy of its instructions and capabilities. Editing or deleting the saved agent leaves existing chats and their schedules unchanged. To use changed capabilities, start a new chat and point any existing schedule at it. The switches control tool availability. A separately approved command, generic file tool or external service may access files independently of the Office engines.

## File engines

General Agent and scheduled tasks use the same file operations. In specialist conversations the host also checks the saved tool selection. Files for these operations must be in the task folder. For files already open with unsaved changes, use the live document tools.

| Tool | Use |
| --- | --- |
| `file_read` | Read a closed Word document, workbook, presentation, PDF text layer, Markdown, HTML, text, CSV or TSV. Request a range or continue with the returned offset. |
| `file_guide` | Look up supported Word, Excel or PowerPoint operations and their argument schemas. |
| `file_apply` | Apply structured edits to a closed Office file or build a new one. Use it for document content, formulas, charts, formatting, slide layouts and local PNG or JPEG images. |
| `file_convert` | Convert between supported formats using the bundled CLI. Examples include CSV to XLSX, Markdown to DOCX, PDF to Office and Office to PDF. Some routes require the Nawa desktop renderer. |
| `compose_pdf` | Create simple Latin text pages, extract selected pages, reorder pages or merge PDF files. Page numbers start at one. |
| `file_text` | Create a UTF-8 text, Markdown, CSV or TSV file. |

New outputs use a separate path by default. An overwrite requires an explicit request with `overwrite` set to true and a fresh approval. The engine checks the destination for changes and rejects overwrites of open documents. Office output must pass the format checker before publication. PDFs are reopened to check readability. Each successful engine write produces a file receipt in the conversation. File tests keep a temporary list of receipts instead.

Inputs and outputs are limited to 16 MiB per file, with 48 MiB of combined inputs per call. For rich or multilingual PDFs, convert a formatted source document. For image operations, pass the local image paths in `images` and reference their filenames in the operations.

## What Pi can do

| Task                        | How it works                                                                                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Explain or plan             | Pi can respond directly without using tools.                                                                                                                                                                                 |
| Inspect a project           | List a directory or read a file, with the requested path shown before access.                                                                                                                                                |
| Implement a change          | Pi can write a file or apply an edit. The approval shows the proposed arguments.                                                                                                                                             |
| Execute a command or script | Pi uses its PowerShell tool on Windows and Bash tool on Linux/macOS. It can call installed programs such as Git, npm, Node.js or Python. A local script uses the interpreter and dependencies available to the Nawa account. |
| Verify a result             | Pi receives command output and failures, then can request further checks. The transcript shows tool activity and assistant text.                                                                                             |
| Continue later              | Pi resumes the conversation's saved working context when compatible. Approved memory tools retrieve earlier details.                                                                                                                  |

### Web research and connected services

Connect Google and Microsoft accounts under **Settings → Connections** for Gmail, Google Drive, Outlook, OneDrive and work/school Teams. Dedicated tools can discover the exact connected account, read mail/attachments/files, create drafts, send messages and upload small files with normal per-tool approval. Read-only service access is enforced in the main process. See [Connected accounts](connections.md) for one-time OAuth setup, permissions, supported operations and limits. The **MCP servers** row in Task configuration refers to MCP configuration; built-in accounts are discovered through `connections_list_accounts` and keep their own service grants.

| Tool                | When Pi uses it                                                                                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web_search`        | Find public sources with Nawa's configured search provider and existing fallbacks. Results include titles, URLs and snippets.                                                                   |
| `web_fetch`         | Read a public HTTP or HTTPS page. Returns its final URL, title, extracted text and links. HTML is read statically.                                                                              |
| `mcp_list_tools`    | List enabled servers, search cached names or inspect a live server. Small catalogs show all permitted names. Request a tool by exact name for its full schema. |
| `mcp_call_tool`     | Invoke one server tool with the selected server, tool name and arguments shown in the approval. Its result or error goes back to Pi.                                                            |
| `mcp_read_result`   | Read another bounded page of a stored large MCP result, using the opaque result ID returned by the original call. It does not rerun that call.                                                  |
| `mcp_search_result` | Find a literal phrase in the stored result and return bounded snippets and offsets for further reading.                                                                                         |

Set up additional MCP services under **Settings → Integrations → General Agent MCP servers**. Nawa supports local stdio and remote Streamable HTTP servers. For browser interaction such as clicking controls or using an authenticated site, configure a browser MCP with that capability. The page reader has no signed-in browser session. See [General Agent MCP setup](general-agent-mcp.md).

For example, ask “Find the public release notes for the package in this folder, compare the changes with the version in its manifest, and save a Markdown summary with source links.” Pi can combine a file read, a search, page reads and a file write in one conversation. Opening Settings or asking a question that needs no external tools does not connect to an MCP server. Each turn closes the MCP connections and local servers it opened when it ends.

Try this in a fresh chat:

> Create a JavaScript file that prints the sum of 17 and 25. Run it with Node and tell me the actual output.

Pi should request permission to create the file and to execute a command. The exact sequence depends on the model. For a real repository, choose its folder and try:

> Read package.json, find the command for the unit tests, run the relevant tests, and report the result. Ask before making any edits.

## Skills, project instructions and reasoning

General Agent uses the same imported skill catalog as the editor chats. Attach up to four skills before sending. The main process resolves their bodies at acceptance and records their names and SHA-256 versions in the task activity. A failed submission retains the attachments. An accepted submission consumes only its captured attachments, leaving a later draft intact. Selected skills are instruction text; importing or attaching one does not execute its scripts or grant tool permissions.

The **Skills** menu attaches and detaches skills. Open **Settings → Chat & agents → Manage skills** to import, delete or restore skills. Deleting names the installed skill and asks for confirmation; **Undo** restores the complete imported copy, including supporting files, without attaching it to a message. Recovery survives restarting Nawa and lasts seven days, within a limit of 32 deleted skills and 128 MiB. A full recovery area rejects another deletion instead of removing an unexpired copy. Undo does not overwrite an installed skill with the same ID. The original import source and the instructions already captured by an accepted task remain unchanged.

A skill can declare optional capability requirements with flat, comma-separated frontmatter fields:

```markdown
---
name: Research report
description: Research sources and prepare a report
nawa-required-tools: web_search, web_fetch, mcp_call_tool
nawa-required-mcp: documents
---

Compare original sources and cite the evidence used in the report.
```

For an individual remote operation, put a qualified name such as `cua-driver:hotkey` in `nawa-required-tools`. A permitted cached match is available. A disabled operation or an absent name in a complete inventory is unavailable. Missing or partial inventories can leave a requirement unchecked. Use live discovery to confirm it before acting.

Use exact tool names and exact MCP server names from the configured tools; names are case-sensitive. Each field accepts up to 16 names. The activity card shows whether each required tool was registered for the accepted task and each required MCP server was configured. It does not test connectivity or credentials, infer requirements from prose, or add permissions. Missing requirements do not block submission: the agent receives the availability snapshot and can explain a limitation or use an available alternative. Skills without these fields remain valid. Requirement declarations and their availability are stored alongside the original skill-body hash, so later configuration changes do not rewrite task history.

When automatic project instruction loading is enabled, Nawa captures `AGENTS.md` in the working folder and the ancestor directories of explicitly selected files or folders. It uses `CLAUDE.md` as a fallback where `AGENTS.md` is absent. It never climbs above the chosen working folder or recursively scans unrelated directories. Each file's path, scope and content hash are recorded. More specific instructions apply within their own directory scope. Before editing other nested paths, the agent is instructed to inspect their applicable nested instructions through its read tools. Disable automatic loading in Tools for a task that should not automatically include these files. This choice does not prohibit a later, separately approved file read.

Instruction files must be ordinary UTF-8 files without symbolic or hard links. Each is limited to 24,000 characters; at most 24 files and 96,000 combined skill/instruction characters are accepted. Oversized or unsafe instructions produce a preparation error instead of silently dropping text. Captured bodies remain fixed for the accepted task even if the original file or imported skill changes later.

In a saved model's advanced settings, configure the reasoning protocol, supported levels and default. General Agent offers only that profile's supported choices. **Model default** uses the configured default; an endpoint-default selection omits an override, while **Off** explicitly disables optional reasoning where supported. Existing profiles without a declared protocol preserve endpoint defaults. OpenAI effort, explicitly configured llama.cpp, Anthropic budget/adaptive, and Google budget/level adapters have separate mappings. Choose the protocol and levels actually supported by your endpoint; an OpenAI-compatible URL does not establish reasoning support. Reasoning consumes part of the model's output/context budget and does not guarantee better results.

The model picker distinguishes **Default · Model name** from an explicit choice of that model. Model and task controls refresh when settings change. If a saved reasoning choice becomes unavailable, Tools explains the change to Model default. The Tools summary shows meaningful overrides, including reasoning, scoped reads and disabled automatic instruction loading.

Protocol compatibility was checked against upstream documentation and source:

- **llama.cpp:** the explicit adapter sends top-level `reasoning_effort` and `thinking_budget_tokens`. The current server accepts the latter as an alias for `reasoning_budget_tokens`; it is not a nested `chat_template_kwargs` field. The budget applies when the template supplies recognizable thinking delimiters. Supported effort levels depend on the template; current servers expose them in `/props` under `chat_template_caps`. Older builds can differ in request-budget versus command-line precedence. See the [verified server implementation](https://github.com/ggml-org/llama.cpp/blob/7258196bf3df9cd7d78e8a00111f5412cf8c55da/tools/server/server-common.cpp#L1747-L1793).
- **OpenAI:** **Off** maps to `none` in `reasoning_effort` (Chat Completions) or `reasoning.effort` (Responses). Enable this choice only for a model that supports `none`; it is not a universal reasoning-model capability. See [OpenAI reasoning controls](https://developers.openai.com/api/docs/guides/reasoning).
- **Anthropic:** adaptive mode uses `thinking.type: adaptive` and `output_config.effort`. Budget mode uses `thinking.type: enabled` and `budget_tokens`. Some models reject `thinking.type: disabled`, so their profiles must omit **Off**. See [Anthropic thinking configuration](https://platform.claude.com/docs/en/build-with-claude/thinking).

The automated loopback tests verify Nawa's request fields, output limits and tool/session behavior. They do not establish that a particular installed server, chat template or hosted model supports a configuration declared by the user.

The activity card records the effective model and reasoning setting, selected skills, loaded instruction versions, MCP server names, working folder and approval policy. It shows this accepted snapshot when the conversation is reopened. MCP configuration edits and changes to the next task's settings do not change a running task.

## Scoped read approvals

The default **Ask for every tool** policy retains individual approval. The optional **Allow reads in working folder** policy adds `read_in_scope` and `list_in_scope`. Only these dedicated main-process tools can use the grant, and every policy decision is saved before execution.

The grant belongs to one task and the captured directory identity. Both approval and execution validate the path, reject traversal and links, and recheck the opened file before returning content. Text reads support bounded character pagination for UTF-8 files up to 2 MiB; directory listings are paged. Policy-approved activity remains visible with its reason and scope. Pi's ordinary `read` and `ls` tools remain available with normal approval for other cases. Commands, file changes, web calls and MCP calls still require their existing approvals. This policy is not an operating-system sandbox for approved commands.

## Inline responses in Workspace Chat and General Agent

Both desktop chats can mix text, tables, diagrams, images and file previews in one assistant reply. HTML previews and file cards start expanded. File cards show the file extension in their icon. The task steps stay in the collapsible activity section above the reply. You can try this request in either chat.

Scrolling follows a growing answer while you remain at its end, including delayed diagram, image and HTML layout. Reading earlier messages or expanding activity details preserves your position; **Jump to latest** resumes following. Loading older messages preserves the visible reading position. A preview's explicit HTML language and direction are retained; fragments without them inherit the chat language, including right-to-left Arabic.

> Show the release process as a Mermaid flowchart. Under it, add a table of owners and a styled HTML status card. Link the existing release-notes file so I can preview it here.

| Content       | How the assistant includes it                                                                                                                                                                                                                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Diagram       | A fenced `mermaid` block displays a diagram. Flowcharts, sequence diagrams and pie charts are examples. Use the **Source** icon to inspect the definition.                                                                                                                                                                                                                            |
| HTML and CSS  | A fenced `html` block displays a static preview that fits its content. Put CSS in a `<style>` element or in an adjacent `css` fence. Use the arrow to collapse or expand the preview, or drag the bottom edge to resize it. The preview supports embedded raster images and inline SVG. Scripts, external resources, navigation and form submission are disabled inside this preview. |
| Table or code | Markdown pipe tables display as tables. Ordinary code fences display the source, including commands and scripts.                                                                                                                                                                                                                                                                      |
| Image         | `![Chart](figures/chart.png)` displays an available local image. A fenced `svg` block displays a vector image. For an HTTPS image, choose **Load image from** next to its host name.                                                                                                                                                                                                  |
| Web link      | `[Documentation](https://example.org/guide)` opens the page in the default browser when clicked.                                                                                                                                                                                                                                                                                      |
| File artifact | Put `[Release notes](artifact:release-notes.md)` on its own line to show a file card. Inline previews support formatted Markdown, CSV/TSV tables, text, images, diagrams and HTML. Click the file icon or name to open a supported file, including PDFs and Office files, in Nawa.                                                                                                    |

Workspace Chat resolves local references against the files selected for that request and the outputs recorded by completed file actions. The relevant workspace folders must still be registered. General Agent resolves local references inside the working folder recorded for that turn. Use `%20` for a space in a path. If a file changes on disk, opening its preview again shows the updated contents. If a diagram fails to render, its source remains available.

## Models and execution scope

A local llama.cpp server needs a model and chat template that support tool calling. Save its OpenAI-compatible base URL, such as `http://127.0.0.1:8080/v1`, and the alias the server actually exposes. Set its context and output limits to fit the running server. For local OpenAI-compatible profiles, Nawa scales Pi’s output reserve to the available context. This allows a 4,096-token profile to produce an ordinary reply. Pi can also use supported remote API profiles. Model credentials are resolved in Electron main and passed privately to the worker. Results and file contents from approved tools can become context for the active model. Choosing a different provider for a later turn can send previous conversation context to that provider.

In **Settings → AI & Models**, use **Test model** on a saved profile to test the Workspace provider route and the actual General Agent Pi route. The results are shown separately. The Pi test uses a temporary folder, one synthetic tool call and a generated receipt that the model must consume. It does not read user documents or permit unrelated tools. **Stop test** cancels the Pi phase. Opening settings or a conversation never starts a model request automatically.

A saved Pi observation becomes stale after relevant model settings, effective limits, adapter or known managed-runtime metadata change, or after seven days. Managed local-server restarts also invalidate that observation. An external endpoint's underlying model revision is unknown; retest after changing its weights or template. Connection errors and timeouts are operational failures, and untested models remain selectable. The optional [General Agent evaluation](general-agent-evaluation.md) runs nine representative Pi tasks against an explicitly configured model and records objective acceptance checks.

The working folder is the starting directory for relative paths. Commands execute under the desktop user's OS permissions and can reach other files or network services available to that account. A tool approval covers its full arguments. One approved script can perform multiple operations. Shell writes take effect immediately; applying an edit to an open Office file on disk can conflict with unsaved editor changes. Use the editor's own chat for changes to its live document model.

The embedded session loads an explicit tool list. Nawa does not auto-run a project's Pi extensions or global Pi configuration. The browser server continues to enforce its existing mount policy. The General agent control is available in the Electron desktop shell.

## Task Scheduler

Open **Task Scheduler** beside **General Agent** in the desktop sidebar. Choose **New task**, enter a name and instructions, and choose a start date and time in local time. Run it once, daily, or weekly on the selected weekday. Choose a recent conversation or create one. Check its working folder and model before saving.

Nawa checks for due tasks every 15 seconds while the desktop workspace is open. Closing the tab leaves scheduling active. If Nawa was closed or asleep, missed occurrences of each schedule are combined into one run. A busy conversation waits until it is free. **Run now** uses up a pending one-time run. Running a recurring task early leaves the next planned time in place.

Scheduled turns use the conversation's history, saved model selection, working folder and project instructions. They start with fresh approval checks and no selected attachments. Use **Open conversation** to review requests, stop work or inspect results. A change to the folder or model selection blocks dispatch until you review and save the schedule. If automatic preparation fails, check the error and resume the schedule after correcting the problem.

Nawa keeps up to 100 schedules locally and displays the last ten attempts for each. Pausing or deleting a schedule leaves accepted turns in the conversation. Archiving or trashing the conversation pauses its schedules. Permanently deleting the conversation removes them.

## Longer coding tasks

Open **Tools → Execution limits and verification** before sending. For example, choose 120 requests and 60 minutes, enter `npm test` as the verification command, and select **Try one repair if the check fails**. Choose commands that finish and return a nonzero exit code on failure. Review commands carefully, including any package scripts they launch.

| Setting        | Behavior                                                                                                                                                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model requests | The parent defaults to 24 for local profiles or 60 for other profiles. Choose up to 300.                                                                                                                                                                                                  |
| Minutes        | Optional elapsed time limit up to 24 hours from task acceptance. This includes waiting for decisions, commands and repairs. Shutdown and cleanup can take additional time.                                                                                                                |
| Output tokens  | Optional parent generation budget up to 1,000,000 tokens. Each request still respects the model's output limit. If the provider omits output usage, the full allowance for that request counts toward the budget. Input tokens and separate specialist sessions are outside this counter. |
| Verification   | Once the model finishes and background commands settle, Nawa requests permission to run your check. A zero shell exit code passes that check only. The task progress panel records the outcome.                                                                                           |
| Repair         | After a failed check, one additional model pass can inspect the last 6,000 characters of output and propose fixes using the remaining budget. Normal approvals still apply. Nawa runs the check again after the pass. A declined or cancelled check does not trigger repair.              |

**Recent tasks** in Tools shows the latest 50 tasks across active General Agent chats. Select a task to open its conversation at that turn. Ask the agent to save a plan and update its checkpoint after each milestone. The approved `save_task_checkpoint` tool stores up to 20 steps, a completed count and a progress note. The latest checkpoint appears under **Task progress**. Tool receipts are recorded independently of any plan.

After a restart Nawa marks unfinished tasks as interrupted. Choose **Review continuation** on an interrupted, stopped or failed task. Nawa prepares a draft with the original request, working folder reference, latest checkpoint and up to 16 recent tool receipts. Check the current folder and files, then send the draft to continue. Previous approvals expire. Nawa does not automatically replay commands or reattach to old processes. Abrupt termination can leave external processes or partial file changes behind.

### Background commands and approvals

Ask the agent to run a build in the background. The `start_command` tool launches a noninteractive PowerShell or Bash process in the task folder. The model can inspect it with `command_status` or cancel it with `stop_command`. Expand the running command above the composer to see its latest output or choose **Stop command**. The task stays active until its commands exit. **Stop task** cancels all its managed commands.

Up to three commands can run concurrently and up to 64 can start per task, including verification. Each defaults to a 30-minute timeout. Background commands may specify 1 to 86,400 seconds. Nawa stores the latest 64,000 characters of combined output and the shell exit status in a command log receipt. Avoid putting credentials in commands or logs.

**Allow once** remains the default affirmative choice. **Allow exact repeats for this task** lets the same tool reuse an identical command and arguments in the same working folder until this task ends. Nawa checks the folder identity before reuse. A command can execute changed code or affect other folders with your account permissions. Only allow repeats for a trusted project. Stop the task to end the grant.

### Project notes

Ask the agent to save an architecture decision, a file reference, or a resolved error as a project note. Review the exact text before approving `save_project_note`. Each approved `search_project_memory` call returns matching notes from active chats using the same working folder identity. Notes stay with their source chat. Archiving or trashing that chat hides them and purging deletes them. Excerpts already shared with another chat can remain there.

## Task and conversation boundaries

Pi manages the working context and compacts it as the conversation grows. Each completed task saves the current Pi summary and recent user and assistant text. Summaries can include facts from tools. Raw tool calls, results, hidden reasoning blocks, system instructions and approvals are excluded from the saved session. Each task loads current instructions and permissions. Approved memory tools can retrieve older receipts and results.

Older conversations, a change of working folder or model profile, or an unavailable checkpoint use up to eight recent completed exchanges and reference labels to start a new Pi session. A failed, stopped or interrupted task leaves the last completed checkpoint intact.

Pi retries eligible transient model errors up to twice within the shared task limits. A retry continues the current session. It does not rerun the entire task. When repair is enabled, Pi receives the failed verification result in the same session and can use earlier tool results to correct the problem. Nawa runs and records each approved check.

Simple greetings without selected files, instructions, skills or verification use a brief prompt and no tools. For other General Agent turns, Nawa uses the current message, selected resources and declared skill requirements to suggest a small starting set of tools. This step runs locally without calling the model. Pi sees only tools permitted for the task. For example, a weather request starts with web search, snippet retrieval, page reading and tool discovery when those capabilities are available. A general explanation can start with discovery alone.

The initial selection is a best guess. Pi can search the permitted catalog by keyword or page through it using `select_task_tools`. Pi can activate up to four names at once, including native file and shell tools. Nawa adds available prerequisites automatically. When Pi changes the selection, Nawa supplies instructions for the newly active capabilities on the next request. Core safety rules, selected skills, project instructions and host approval checks still apply. A missed hint can cost an extra discovery step. Delegated specialists retain their restricted tool sets.

Large single-text results in General Agent chat get a beginning and end preview. Pi can request missing portions with `read_task_result` using the result ID and character offset. This tool appears after the first preview and follows normal approval checks. IDs expire when the worker exits. The worker stores up to four million characters per task for paging and passes through additional results unchanged. Receipts retain their existing storage limits and privacy rules. Images, errors, MCP, delegation and search results keep their own handling.

Pi is instructed to reuse available evidence, repeat calls only for a gap, change or failure, and finish after meeting the request and its checks. Pi decides when it needs more evidence. Web guidance favors snippet details before fetching pages and distinguishes observations from forecasts. The HTML reader filters navigation landmarks before applying its text limit and keeps a fallback for navigation-only pages.

For long search responses, Pi receives short previews with original URLs. When a preview omits details, the approved `web_search_detail` tool retrieves the original snippet in pages of up to 1,600 characters without repeating the network request. References expire at the end of the task. Use `web_fetch` when the page itself is needed. The agent is asked to cite its sources inline. If a prose answer omits links, **Web results** lists up to five returned links for review. Those links are search results, not independent verification of the answer.

For local Qwen profiles, Nawa checks llama.cpp template support before requesting separate reasoning and answer channels. With default reasoning, a standalone greeting or the opening request of a short, isolated English lookup can use thinking off. Follow-up requests for the lookup use reasoning with separate answer and reasoning channels. This shortcut excludes attached resources, project instructions, skills, verification runs, specialists and conversation history. Other substantive tasks retain the server default unless a compatible local server needs reasoning separation enabled. Explicit reasoning levels take precedence. Nawa filters structured reasoning and marked private blocks. It preserves ordinary prose even when it resembles a planning note. Unmarked self-commentary may remain visible if a provider ignores separation.

The harness estimates space for tool schemas from the model window, instructions, recent exchanges, prompt and output allowance. When necessary, `select_task_tools` lets the model look up descriptions and activate a smaller group of permitted tools. Activating a group replaces the previous selection. Each call still goes through approval and execution checks. Account operations are limited to locally connected services and their granted access when the task starts. Account discovery stays available to agents with the Connections capability. Changed grants are checked again at execution.

## Task outcomes and receipts

General Agent can delegate up to three focused subtasks during one turn using `delegate_task`. Research, coding review, data analysis and document drafting specialists use separate Pi sessions and return findings to the parent. They receive the task and reference context in the approved arguments, have at most six model requests and a 90-second deadline, and can use only explicitly available scoped reads (plus public web tools for research) under the normal approval rules. These four roles cannot execute shell commands, write files or delegate again. The Computer Use role can act through approved computer MCPs and uses the parent task deadline and budgets. It can change files through application controls. The parent reviews its reported outcome before continuing. The parent, its specialists and any verification repair share the task request and output budgets. A specialist receives only its approved assignment and reference context. Completed receipts remain available if the parent reaches its request limit.

The activity heading separates the run's lifecycle from the requested result. **Finished · result not verified** means the model loop ended; Nawa has not recorded an independent check that the user's goal was achieved. Successful command exits and statements in an answer do not change that verification state. Failed, stopped and interrupted runs retain their own lifecycle labels.

The summary counts failed actions, declined actions, interrupted or unknown action results, and unresolved model requests. Individual receipts remain available for inspection. A later successful call to the same tool does not erase an earlier failure, because it might have been a different operation. Tool summaries use bounded targets from known fields, such as a file path, executable name or connected server/tool; exact arguments and output load when the receipt is expanded.

Model request attempts have separate receipts. If Pi explicitly links a retry to an unsuccessful request, such as its context-recovery path, a successful linked attempt can mark that model request as recovered. This records a known model retry, not recovery of a failed tool or verification of the task. Unrelated later responses cannot create the link. Older history remains readable and unverified when this metadata is absent. If its lifecycle was never recorded, the heading says **Execution status unavailable** rather than assuming the task was interrupted.

Stopping or retrying does not undo completed or partial actions. Review the receipts and current files before repeating work. **Edit and retry** also appears for a finished run with unresolved action or model-request evidence; it restores a draft for review and never replays tools automatically.

## Recorded results and file checks

The existing task heading shows a **Results** count when the host recorded local outputs. Expand the task to see the files, open or preview them, use **Show in folder**, refresh availability, or run **Check file**. Show in folder also works for scripts and other files without a Nawa editor. Repeated references to one path share one result entry; matching links in the answer stay compact. Outputs remain available when the model omits links, when a later step fails, and after stopping or reopening the conversation. Both history surfaces distinguish running, waiting, saving and save failure.

Successful approved `write`, `edit`, `create_docx`, `create_xlsx` and `create_pptx` operations record known outputs inside the task's saved working folder. Scripts can call `record_output` with an existing file in that folder. This records and fingerprints the file without claiming the script created it. Read targets, arbitrary command output and arbitrary MCP response paths are not inferred as deliverables. Approved operations outside the working folder keep their normal execution permissions; this Results feature does not broaden file-preview authorization. Editing an open editor document in memory is not reported as a saved disk output.

Automatic recording checks readability and fingerprints up to 64 MiB. Before a successful turn finishes, Nawa checks up to eight final recorded output versions within a 30-second budget. The agent can also request the reviewed `check_output` tool while working, inspect findings, make approved corrections and check again. **Check file** checks the current byte snapshot and stores the check name, time and SHA-256. JSON checks validate UTF-8 JSON syntax. DOCX, XLSX and PPTX checks reuse the bundled `docs check`, `sheet check` and `slides audit` commands on a private copy in a child process, after bounded ZIP and strict XML inspection. Workbook and presentation checks resolve each declared worksheet or slide relationship to its part. Missing, external or malformed targets cannot produce a passing result. Presentation audits cover every declared slide and use approximate geometry and text metrics; factual content and visual quality require additional review. Valid Office syntax the existing checker cannot fully interpret is reported as not checked. Findings include validator errors, warnings and notes. Format checks accept files up to 16 MiB, with at most 2,000 ZIP parts, 8 MiB per inflated part and 32 MiB total. XML parts are limited to 100,000 elements and 128 nesting levels; workbook and presentation checks cover at most 256 worksheets or slides. At most two explicit checks run concurrently. Large, unsupported or budget-limited outputs remain recorded even when their format cannot be checked.

**File checks passed** concerns the named checks only. It does not mean the user's complete task was verified; the task outcome remains unverified. A later edit or replacement marks prior checks as **Changed since checking**, and a removed file is marked missing. Failed checks retain the output and diagnostics and never repeat its producing tool. Refreshing availability rechecks the authorized file and its recorded filesystem version; checking again computes a fresh hash and examines the new bytes. Legacy history is not backfilled by scanning folders or parsing model claims.

## History and recovery

Under the shell's user-data directory, `history/conversations.sqlite3` stores conversation metadata, user messages, assistant text, task context, tool receipts, decisions and drafts. Draft text and bounded composer settings share one revision-checked write, so a stale save cannot mix a new message with older choices. Legacy drafts without settings remain readable. Legacy `general-agent/chats.sqlite3` data is migrated into the shared database. Nawa saves one Pi checkpoint per conversation in the same SQLite transaction as task completion. Checkpoints larger than 8 MiB fall back to transcript history. Existing `general-agent/sessions/<chat-id>/history.jsonl` files are left untouched and are no longer replayed or updated. `general-agent/work/<chat-id>/` is the automatic working folder. Reopening a chat restores its transcript and unfinished draft. Each previous turn keeps its recorded working folder, including for inline artifact resolution. Tool arguments and output are loaded when their step is expanded. Older sessions remain readable when timing or task-context metadata is unavailable.

Reloading the trusted shell preserves backend-owned runs and pending approvals. Quitting the application cancels and drains active work. After an unexpected shutdown the transcript marks an interrupted run; inspect its files and receipts before retrying. A completed command's effects survive cancellation or a restart. Retry saving only retries persistence, never the model or an already executed tool.

**Edit and retry** on a failed, cancelled, incomplete or attention-requiring task restores its question and recorded choices for review. If the composer already contains an unfinished message, that draft is first saved as a separate conversation. The action does not send the task or replay tools. Sending the reviewed draft starts a new task against current files and available skills; completed actions remain visible in the earlier history. A completed answer provides one Copy action after its final assistant segment.

## Finding earlier work

General Agent uses the [conversation memory tools](chat-management.md#finding-earlier-work) with the normal approval dialog. Its automatic list of recent references comes from the same chat. Each lookup covers entries before the current request. The SQLite search index follows message changes and purges. Short queries and installations without FTS5 use a literal scan.

- Ask “Find the report you generated earlier and check whether it still exists.” A recorded output links to its original turn and tool. Opening its record checks availability through the Results service. A saved path or fingerprint does not guarantee the file still has the same contents.
- Ask “Which spreadsheet did I attach?” The agent can list earlier selections. The `read_attachment` tool reads text slices only from files selected for the current request.
- Ask “Search my other chats for the budget discussion.” Each `search_other_conversations` call requires approval and shares matching message excerpts with the current model. The excerpts can remain in this chat's history. This search excludes drafts, archived chats, Trash and tool bodies. It cannot open another chat's underlying files or tool receipts.
- Ask “Find earlier discussions of spending, even if we used different words.” Approved `semantic_search_conversation` calls rank message excerpts locally, in batches of 40, within this chat. First use may download the embedding model. The selected chat model receives matching excerpts.

General Agent retains up to 256,000 characters of tool output per entry plus a truncation marker when needed. Saved text can include sensitive material returned by connected services. Review approvals and purge conversations you no longer need.

## Source management

The composer source menu shows attached-source status, rechecks it and offers **Locate** when a source needs repair. **Manage in RAG & Analytics** closes that popup and opens the dedicated **RAG & Analytics · Sources** dialog. Refresh search indexes and prepared tables, review table data, and manage saved analysis there. The same dialog is available from the file browser's More menu for selected files or the current folder.

## Regression checks

From the repository root:

```powershell
npm test -w @nawa/shell -- general-agent
npm run build:all
npm run test:e2e -- general-agent-conversation.spec.ts general-agent-pi.spec.ts chat-inline-response.spec.ts
```

The focused tests cover model selection, IPC trust, recovery, approval and denial, mid-command cancellation, conversation continuity and renderer behavior. Outcome tests distinguish explicit model retry recovery from unrelated tool success and retain unresolved evidence. The Electron conversation test checks approval before a local MCP server starts, redaction, continuity between tasks and isolation across chats. The command test checks that its file does not exist before approval, then verifies the file and the output returned to Pi.
