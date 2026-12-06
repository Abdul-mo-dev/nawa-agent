# General agent chat

General Agent is a desktop assistant for research, scripts, connected services, coding and other multi-step work. Pi chooses tools as the task progresses and sees their actual results. It shares the folder browser and chat panel with Workspace Chat. The desktop shell uses the official Pi coding-agent SDK.

## Start a conversation

1. Open **Workspace folders** and choose **General agent** in the composer. You can also start a new agent chat from **Home**. Both chat modes use the same docked, expanded or narrow-window chat panel.
2. Choose a tool-capable model using **Chat model**, above the composer on the right. Configure a local or remote API profile in **Settings → AI & Models** if needed. The Codex CLI sign-in is specific to that harness.
3. Click a folder in the sidebar to open it in the main panel. General Agent uses that opened folder as the working directory for the next task. File rows stay in the main panel. A new chat can also start without an open folder and receives its own working folder automatically.
4. Enter the task. When Pi asks to use a tool, inspect the tool, its complete arguments and the displayed working folder. Choose **Allow once** or **Deny**. Expand the activity above the answer, then open the step for its arguments and output. The approval stays available while the activity is collapsed. Pi receives that result and can propose another step.
5. Switch chat mode, use Search or open a document while a task runs. The workspace navigation continues to indicate a running task or a pending decision. Use **Conversation history**, directly below Workspace folders, to return to an agent conversation; its menu opens beside the sidebar. **Stop task** cancels an active run, including a pending approval. A declined tool is recorded in its turn.

The composer mode selector changes which chat is displayed. Each mode keeps its own conversation, draft and history. Workspace history retains its folder filter and conversation-management actions; General Agent history lists and searches Pi conversations. Selecting a folder does not send a message or approve a tool. A running task keeps the working folder recorded when it started, so browsing another folder affects a later task.

For a Windows source checkout, use Node.js 22.19 or newer, npm 10 or newer, Rust MSVC and the C++ build prerequisites in the [desktop instructions](../README.md). Run from the repository root:

```powershell
npm ci
.\Start-NawaShell.ps1
```

## What Pi can do

| Task                        | How it works                                                                                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Explain or plan             | Pi can respond directly without using tools.                                                                                                                                                                                 |
| Inspect a project           | List a directory or read a file, with the requested path shown before access.                                                                                                                                                |
| Implement a change          | Pi can write a file or apply an edit. The approval shows the proposed arguments.                                                                                                                                             |
| Execute a command or script | Pi uses its PowerShell tool on Windows and Bash tool on Linux/macOS. It can call installed programs such as Git, npm, Node.js or Python. A local script uses the interpreter and dependencies available to the Nawa account. |
| Verify a result             | Pi receives command output and failures, then can request further checks. The transcript shows tool activity and assistant text.                                                                                             |
| Continue later              | Nawa reopens the visible conversation and Pi restores its native session, including tool calls and results.                                                                                                                  |

### Web research and connected services

| Tool             | When Pi uses it                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web_search`     | Find public sources with Nawa's configured search provider and existing fallbacks. Results include titles, URLs and snippets.                                                                   |
| `web_fetch`      | Read a public HTTP or HTTPS page. Returns its final URL, title, extracted text and links. HTML is read statically.                                                                              |
| `mcp_list_tools` | With no arguments, list the MCP servers enabled in this desktop profile. Supply a server name to connect and discover tools and their input schemas. Large catalogs and schemas support paging. |
| `mcp_call_tool`  | Invoke one server tool with the selected server, tool name and arguments shown in the approval. Its result or error goes back to Pi.                                                            |

Set up services under **Settings → Integrations → General Agent MCP servers**. Nawa supports local stdio and remote Streamable HTTP servers. For browser interaction such as clicking controls or using an authenticated site, configure a browser MCP with that capability. The page reader has no signed-in browser session. See [General Agent MCP setup](general-agent-mcp.md).

For example, ask “Find the public release notes for the package in this folder, compare the changes with the version in its manifest, and save a Markdown summary with source links.” Pi can combine a file read, a search, page reads and a file write in one conversation. Opening Settings or asking a question that needs no external tools does not connect to an MCP server. Each turn closes the MCP connections and local servers it opened when it ends.

Try this in a fresh chat:

> Create a JavaScript file that prints the sum of 17 and 25. Run it with Node and tell me the actual output.

Pi should request permission to create the file and to execute a command. The exact sequence depends on the model. For a real repository, choose its folder and try:

> Read package.json, find the command for the unit tests, run the relevant tests, and report the result. Ask before making any edits.

## Inline responses in Workspace Chat and General Agent

Both desktop chats can mix text, tables, diagrams, images and file previews in one assistant reply. HTML previews and file cards start expanded. File cards show the file extension in their icon. The task steps stay in the collapsible activity section above the reply. You can try this request in either chat.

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

A local llama.cpp server needs a model and chat template that support tool calling. Save its OpenAI-compatible base URL, such as `http://127.0.0.1:8080/v1`, and the alias the server actually exposes. Set its context and output limits to fit the running server. For local OpenAI-compatible profiles with at most 8,192 context tokens, Nawa scales Pi’s output reserve to the available context. This allows a 4,096-token profile to produce an ordinary reply. Pi can also use supported remote API profiles. Model credentials are resolved in Electron main and passed privately to the worker. Results and file contents from approved tools can become context for the active model. Choosing a different provider for a later turn can send previous conversation context to that provider.

The working folder is the starting directory for relative paths. Commands execute under the desktop user's OS permissions and can reach other files or network services available to that account. A tool approval covers its full arguments. One approved script can perform multiple operations. Shell writes take effect immediately; applying an edit to an open Office file on disk can conflict with unsaved editor changes. Use the editor's own chat for changes to its live document model.

The embedded session loads an explicit tool list. Nawa does not auto-run a project's Pi extensions or global Pi configuration. The browser server continues to enforce its existing mount policy. The General agent control is available in the Electron desktop shell.

## History and recovery

Under the shell's user-data directory, `general-agent/chats.sqlite3` stores conversation metadata, user messages, assistant text, tool receipts and decisions. `general-agent/sessions/<chat-id>/history.jsonl` stores the model session. `general-agent/work/<chat-id>/` is the automatic working folder. Reopening a chat restores its transcript and saved model selection; the opened workspace supplies the folder for a new task. Each previous turn keeps its recorded working folder, including for inline artifact resolution. Tool arguments and output are loaded when their step is expanded. Older sessions remain readable when timing or folder metadata is unavailable.

Closing or reloading the owning shell requests cancellation. After an unexpected shutdown the transcript marks an interrupted run; inspect its files and receipts before retrying. A completed command's effects survive cancellation or a restart.

## Regression checks

From the repository root:

```powershell
npm test -w @nawa/shell -- general-agent
npm run build:all
npm run test:e2e -- general-agent-pi.spec.ts chat-inline-response.spec.ts
```

The focused tests cover model selection, IPC trust, recovery, approval and denial, mid-command cancellation, session continuation and renderer behavior. The Electron acceptance test starts a loopback model fixture, asks the real Pi SDK to execute a platform command, checks that its file does not exist before approval, then checks the file and the output returned to Pi.
