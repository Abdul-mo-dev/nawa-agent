# Use MCP tools in General Agent

General Agent can call tools from remote Streamable HTTP or legacy SSE servers and local stdio processes. Configure a server once in your Nawa desktop profile, then reference it by name in a chat.

## Connect a server

1. Open **Settings → Integrations → General Agent MCP servers**.
2. Select **Add MCP server**. Enter the URL, choose Streamable HTTP or SSE, and select the authentication method (None, Bearer token, API key / custom header, or browser sign-in). Optionally enter a server name. By default, Nawa uses the URL's hostname.
3. Select **Save server**. The enabled server names appear in Settings. **Check configuration** validates the local file. Browser sign-in opens the provider’s authorization page for HTTPS servers that support dynamic client registration. Nawa uses a temporary loopback callback and saves the access token. Sign in again when the token expires.
4. In General Agent, try **“Use DeepWiki to list the documentation topics for the repository facebook/react.”** Review the server discovery request and the proposed tool call when they appear. Tool availability and results depend on the server.

For local commands or advanced configuration, select **Show configuration file** and open `mcp.json` in your text editor. The first use creates a disabled DeepWiki example if the file does not exist. This configuration enables DeepWiki.

```json
{
  "mcpServers": {
    "deepwiki": {
      "url": "https://mcp.deepwiki.com/mcp"
    }
  }
}
```

## Install and launch a local MCP server

Under **Settings → Integrations → General Agent MCP servers**, choose **Install MCP server**. Select npm (requires Node.js and npm), Python (requires uv), or an installed command. Enter a registry name, optionally pinned as `package@1.2.3` for npm or `package==1.2.3` for Python. Supply a specific executable if the package exposes several, one argument per line, and any required environment variables. Review the package and permissions first. Installation and launch execute code as your desktop user.

Select **Install and launch** or **Add and launch**. Nawa checks that the process starts and lists tools before saving. **Launch by General Agent** allows automatic startup on demand. With this off, use **Launch** in Settings before the task. **Stop** revokes the server for current tasks, including automatically started sessions. **Stop all** also cancels pending installs and sign-ins. **Disable** keeps the configuration and excludes the server from new tasks.

For older entries created with `npx` or `uvx`, choose **Install MCP server** on the saved entry to migrate the package. Nawa preserves the server arguments and checks the new executable before replacing the old entry.

Managed packages have their own directory under `general-agent/mcp-packages`. Nawa records the resolved version and launches the installed executable directly. **Repair** reinstalls that version. **Update** requests the latest version, including for a previously pinned package. Both check the new installation before replacing the old one. **Uninstall** removes the owned package directory. Removing a custom command leaves its executable in place.

## Computer use

Start **Computer Use** from Home or ask General Agent to operate an app. General Agent can route the interaction to a [computer specialist](general-agent.md#computer-use-specialist). The specialist sees only computer engines, their permitted operations and its own result handles. It cannot delegate again. The harness discards prior desktop observations at each handoff. The chat shows the current engine and requested tool, plus the Cua window ID when supplied.

Delegation and discovery follow the normal approval process. A desktop task grant covers eligible single inputs on the same engine. Nawa asks separately for flagged sensitive inputs, recognized Delete and modified Enter shortcuts, and reviewed batches. A generic click does not reveal its consequences. Stay present, especially around sending, payment, deletion and permission prompts. Playwright keeps its individual approval policy.

Open **Settings → Integrations → General Agent MCP servers → Computer use**. Choose **Set up**, review access and the per-task limit, then choose **Install and launch**. Nawa checks tool discovery before saving. Leave **Launch by General Agent** enabled for on-demand startup or start each session from Settings. The presets run local code with your user privileges.

Choose each mode separately. On Windows, start with **Background only** for supported apps. Use **Foreground** when you want to supervise visible input, or **Isolated browser** for websites. Nawa manages the conversation. The task harness discovers the enabled tools and enforces approvals and budgets.

The Windows presets check for compatible tools and download missing prerequisites into their own package folders. They leave the system PATH unchanged. A fresh setup needs internet access and can take several minutes. Use **Repair** to reinstall the supported version or **Update** when Nawa ships a new supported version. **Uninstall** removes the managed package and its private runtimes. Shared package-manager caches and tools already installed on the machine are left alone.

| Engine | When to use it | Setup |
| --- | --- | --- |
| Cua Driver | Selected Windows apps, background only | Choose one or more application executables. Open the apps first. Nawa checks the Windows x64 or ARM64 archive against a pinned SHA-256 digest. |
| DeskDive | Visible desktop work with physical takeover and local confirmation | Downloads the [pinned 0.5.1 release](https://github.com/lymvista/DeskDive/releases/tag/v0.5.1) and checks its size, SHA-256 digest and version. Requires screen and input access, a visible confirmation overlay and Standard review. |
| Playwright | Websites in an isolated browser profile | Windows setup checks for Node.js, npm and Edge or Chrome. If needed it installs portable Node.js with npm and downloads Chromium. Other systems require Node.js, npm and Chrome. |

Cua cannot launch apps, bring windows forward or retry in foreground mode, even with a previous configuration that allowed it. Nawa generates a separate permission file for each process and disables full desktop capture. Permissions expire after eight hours or thirty minutes idle. If background input fails, the harness should stop and explain. You can approve a separate DeskDive request to continue on the visible desktop. Switching computer engines expires the previous desktop grant. A tool allowlist does not sandbox a local process.

The agent prefers built-in tools, then Playwright for sites, Cua for approved Windows apps and DeskDive only for explicitly approved foreground control. Each preset starts with a budget of 50 actions per task, configurable from 1 to 500. Observations and individual batch steps count. Review each step before approving a batch. Foreground desktop control is exclusive across tasks. Stopping the DeskDive session alone keeps the desktop reserved until the controlling task ends.

Before each Cua input or reviewed batch, read `get_window_state` for the target process and window. The reply must contain a usable window tree or an attached screenshot. Use the same process and window IDs or an element token from that snapshot. Recheck the window after an edit, a dialog or a reconnect. Session metadata cannot verify an edit.

When a desktop preset is connected to your task and the emergency shortcut is registered, you can choose **Allow computer control for this task** on a single desktop request. This lets the harness observe the screen, click, type and use shortcuts through that preset until the task ends. It can change files or send messages in open apps. Use **Allow once** for individual review. A denial, lost shortcut or task cancellation ends the grant. Other servers, shell commands and multi-action batches still require their own permissions. New messages start new tasks, even in the same chat.

Use **Stop computer use** in chat to interrupt active computer tasks and close computer-use sessions. When **Esc** appears in chat, press it once to stop computer use from any application. Nawa releases the shortcut when the last active computer-use task disconnects. Stopping cannot undo completed actions.

Computer tools can send screen contents and typed text to the model. For vision models, `imageRegion` selects a rectangle in source pixels before sending screenshot images. The result includes the crop and scale for coordinate mapping. Text results may still contain information from elsewhere on screen. Nawa omits computer tool arguments and output from saved tool details. Large text results may be stored temporarily during the task. Chat messages and model replies can still include screen information.

### DeskDive

To install just DeskDive, choose **Set up** on its row. Nawa starts the native executable with `mcp --review-policy standard`. The Pi harness plans tool calls and Nawa keeps the conversation. No additional model key or standalone DeskDive agent is required. If an existing DeskDive owner uses another review policy, restart it locally with Standard review. Physical keyboard or mouse input can pause a task. Review sensitive actions and resume locally in DeskDive. Neither Nawa nor the model can click through the local confirmation on your behalf.

Nawa checks all six [MCP tools](https://github.com/lymvista/DeskDive/blob/v0.5.1/docs/cli-and-tui.md#5-mcp-desktop-tools-deskdive-mcp) during setup. After discovery, choose **Allow computer control for this task** on a single request if you want continuous supervision. Use **Allow once** for individual approval. The chat displays takeover or review status and the emergency shortcut when available. **Stop computer use** requests `session_stop` on active control sessions and closes their transport even when the action budget is spent.

Choose a vision model for DeskDive input. A text-only model can still check status and stop the session. Each action needs a fresh screenshot that Nawa could decode and attach. A partial view or an image returned by an action can support one individual input. Workflows require a dedicated full view with coverage metadata. Omitted, invalid, over-budget and differential images cannot authorize input. After a local review or pause, check status and observe again.

The harness checks `session_status`, uses `desktop_observe` for current screen evidence, and submits individual inputs with `desktop_act`. It can use `overlay_annotate` for visual guidance. The read-only `session_resume` check cannot remove a physical pause. A guarded workflow requires a fresh full observation, workflow support and a decimal request ID. Review every step of a workflow (up to 12) or an update block (up to 3). Nawa excludes implicit semantic operations, command pickup and persistent input holds. Screens and typed text may reach the selected Nawa model.

Linux setup needs a compatible desktop, glibc 2.39 and system tar. Some Wayland sessions lack input support. On macOS enable Screen Recording and Accessibility for the executable. If platform permissions, the monitor or local confirmation are unavailable, fix the desktop setup and retry. Consult the [platform notes](https://github.com/lymvista/DeskDive/tree/v0.5.1#install-directly-and-verify-no-api-keys-required) for supported releases.

### Optional computer skills

Each engine has a **Use skill** checkbox during setup and on its installed server card. New setups enable it by default. For previously configured engines, turn it on to opt in. Changes apply to the next task and leave running sessions, permissions, budgets and approvals alone.

| Engine | Built-in skill | Guidance |
| --- | --- | --- |
| DeskDive | Desktop control | Check session status and the active target, observe after input and hand local reviews to the user. |
| Cua Driver | Desktop Automation | Match the intended window and use fresh background targets. |
| Playwright | Browser Automation | Verify the origin, refresh page references and check submissions. |

When at least one accessible engine has a skill enabled, discovering the available servers activates the shared Computer Use skill for choosing an engine. Successful tool discovery or a call on a named engine selects its own enabled skill for the next model request. Switching to an engine with its skill off clears that guidance. The app can omit the extra instructions if a small local model is short on context. The skills ship with Nawa and require no separate import.

### Upgrading existing computer setups

Nawa ignores saved Windows-MCP, Terminator and Microsoft Hybrid Computer Use (HCU) presets during discovery, setup and startup. Their configuration and package files remain on disk. Independently registered servers are unaffected. Windows packaging no longer builds or distributes HCU.

In a Windows smoke test, each engine observed the same temporary Windows Forms counter, clicked its increment button and observed again. The test app recorded the change from 42 to 43 for all three. Cua Driver 0.79.3 and HCU 1.0.1 used accessibility references and read back the new label without activating the window. DeskDive 0.5.1 used a cropped image and a known screen point, moved the pointer and activated the window. Cua supplied a window screenshot alongside its accessibility tree. The pointer position differed in one Cua run and stayed unchanged in two repeats. In a second test, Cua and HCU each opened a new tab in a temporary Windows Forms editor, set its text to `test` and verified the result. The editor already had focus for that write test. Neither test establishes compatibility with custom controls, elevated apps or every keyboard shortcut.

## Sessions and permissions

By default each task gets a separate session. A manually launched process closes when its first task finishes. For a local server, **Keep for this conversation** retains its process for later turns in that conversation. Stop it before switching conversations. **Share across conversations** allows sequential reuse of server state across chats. Choose this only when sharing state is appropriate. These settings isolate connections. A server may still store data in an account or on disk.

For manually configured desktop servers, select **Exclusive desktop control**. One task can control marked servers at a time, with a limit of 50 actions per task. The agent should check the target first, take a single action and inspect the result. After an action the client requires an observation such as a screenshot or snapshot before accepting another action. Check that the selected server supports these operations.

In Agent Creator, enable MCP and select servers for the specialist. Clear **All tools** to select individual tools from the tested catalog. For DeskDive input, include `desktop_observe` and `session_status`. For Cua input, include `get_window_state`. For `run_steps`, also select at least one supported input. Agent Creator identifies missing permissions so you can add them or remove the action. The harness filters unusable actions from existing selections without expanding permissions.

Permissions are copied when you create a conversation. Existing conversations keep their reviewed settings. Older specialists retain their original access until you restrict it. Discovery and calls still follow normal approval rules.

**Test connection** contacts the server and lists tools. Search the returned names and descriptions in Settings. The agent can search recent tool listings, request schemas and list resources or prompts. Listings are cached in memory. A session-expired error ends that connection. The agent must rediscover tools and check the outcome of previous actions before retrying.

For a local stdio server, the entry names an installed executable and its arguments. This example assumes your Node.js MCP server is already installed at `C:/Tools/my-mcp/server.mjs`.

```json
{
  "mcpServers": {
    "my-local-tools": {
      "command": "node",
      "args": ["C:/Tools/my-mcp/server.mjs"]
    }
  }
}
```

For an older Server-Sent Events endpoint, add `"type": "sse"`.

```json
{
  "mcpServers": {
    "legacy-tools": {
      "type": "sse",
      "url": "https://example.org/sse",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

## Configuration details

| Field                        | Applies to      | Meaning                                                                                                                                         |
| ---------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`                        | HTTP / SSE      | An HTTP(S) MCP endpoint. Streamable HTTP is used unless `type` is `sse`.                                                                        |
| `headers`                    | HTTP / SSE      | Optional string map for request headers, including `Authorization` when required. Credentials are never sent to a different redirect origin.    |
| `type`                       | Either          | Optional `stdio`, `http` / `streamable-http`, or `sse`. It is inferred from `url` or `command` when omitted.                                     |
| `command`                    | stdio           | Executable name or full executable path. Pass each argument as a separate entry in `args`.                                                      |
| `args`, `env`, `cwd`         | stdio           | Optional string arguments, environment variables, and working directory. A relative `cwd` resolves from the folder containing `mcp.json`; the task folder is used by default. |
| `scope` | stdio | `task` (default), `conversation` or `shared`. |
| `desktop` | Either | Set to `true` for exclusive desktop control. |
| `autoLaunch`                | stdio           | Defaults to `true`. Set `false` to require launching the server in Settings before the agent can use it. |
| `connectTimeoutMs`           | Either          | Optional connection timeout from 1,000 to 300,000 ms. Defaults to 60,000 ms.                                                                    |
| `callTimeoutMs`              | Either          | Optional tool discovery/call timeout from 1,000 to 3,600,000 ms. Defaults to 120,000 ms.                                                         |
| `disabled`                   | Either          | Set `true` to exclude the server. Omit or set `false` to enable it.                                                                             |

The `mcpServers` map is preferred. For compatibility with configurations copied from other MCP clients, Nawa also accepts a top-level `servers` map (or `mcp.servers`), `transport` as an alias for `type`, JSON comments, and trailing commas. Server aliases such as `streamableHttp` and `streamable_http` are accepted for Streamable HTTP. Settings edits preserve unrelated values and comments. Nawa accepts up to 128 enabled servers. Settings reports malformed entries while valid servers remain available. If the file cannot be parsed, tasks can proceed without MCP.

Nawa reads `general-agent/mcp.json` under its desktop user-data directory. Settings encrypts headers and environment variables using the system keychain. Use **Encrypt credentials** on existing plaintext entries. If secure storage is unavailable, unlock the keychain before saving secrets. Use **Edit** to replace or clear credentials. When changing a target, re-enter the credentials for that target. URLs and arguments are stored as written, so keep secrets out of them. Keep configuration files and tool receipts private. Redaction covers known credentials and common secret fields, but arbitrary server output can still contain sensitive data.

## Discover tools in a task

Settings, Agent Creator and the harness use the same catalog collector. Settings marks a partial inventory as incomplete. The agent sees only its permitted operations. Listing schemas may start a configured server and uses the server’s normal session restrictions. The foreground desktop lock starts with an actual desktop tool call, including observation. Browsing a catalog does not take that lock.

- Call `mcp_list_tools` with `server: "*"` to see the configured servers and their cached status. Check `availability` separately. A server can be `connected`, start `on-demand`, need manual launch (`launch-required`), be `busy` until a task ends, or belong to `another-conversation`. Stop a retained session in Settings before switching conversations. A summary lists up to 32 names. Check `complete` before treating a summary as exhaustive.
- Supply the exact server name to retrieve live tools. The harness collects up to 32 upstream pages per batch, stopping after a page reaches 512 permitted entries. It limits catalog data to about 4 MiB per batch. It rejects repeated upstream cursors and oversized catalogs. Small inventories fit in a single response even when the schemas are large. When the response includes `nextCursor`, pass it with the same server until complete.
- For an input schema, supply the exact `server` and `tool`. If the response contains `schemaJson`, concatenate consecutive fragments using each `nextSchemaOffset` as the next `schemaOffset`. Parse the assembled JSON before calling the operation.
- Use `kind: "search"` with a query and an optional server to search cached descriptions. Results include up to 12 ranked matches, a total and a continuation when necessary. A cache miss calls for live discovery. Resource and prompt metadata are separate listings with up to 64 entries per response.
- External clients can distinguish the desktop live-tab server from the file-oriented CLI using the MCP initialization instructions. The CLI reports its transport and schema mode. Use `--compact-schemas` for clients with limited request space and consult the operation guides for detailed arguments.

When a connected server announces that its tool catalog changed, Nawa invalidates cached pages, summaries and search results for tasks sharing the connection. List the tools again to refresh them. Tool titles and legacy compatibility tool results are preserved for the model. Cross-origin redirects are declined so configured headers and URL credentials stay on the configured origin.

The Nawa MCP server controls elsewhere in Integrations let **external clients call Nawa**. The General Agent configuration above is for **Nawa calling other servers**. The incoming desktop server is disabled by default and listens on loopback. You can require a bearer token (16–512 characters). Replace the placeholder in the client example with your token. The server permits up to 100 sessions across HTTP and SSE and expires sessions after 30 minutes without requests.

Tool results can contain text, structured data, links, or images. With a vision-capable model, Nawa passes up to two supported screenshot images to the model within a combined 2 MiB limit. The activity view records an image description or an omission marker. The model can use a browser screenshot along with the page text when the configured server supplies both.

## Continue reading a large result

A text result larger than the 6,000-character preview returns `truncated: true`, an opaque `resultId`, its total character count, and continuation instructions. The complete sanitized JSON text is retained privately for that task. The agent can call `mcp_read_result` with the result ID and an offset, or `mcp_search_result` with a literal phrase. Search returns matching snippets and offsets for further reading. These tools use the stored result and do not repeat the original remote operation, including if that server has disconnected.

Reads return at most 6,000 characters, and searches at most 12 bounded matches per call. Storage is limited to 4 MiB per result, 16 MiB per task, and 32 retained results. When retention fails or a quota is exceeded, the preview explicitly reports `continuationUnavailable` while preserving the original tool's success/error outcome. Binary content is excluded from the text store; supported images follow the separate image budget above.

Result IDs work only in their owning task. Nawa rejects arbitrary paths, foreign handles and modified cached files. Normal task completion, cancellation and tool cleanup expire the handles and remove their temporary files. Nawa checks all conversations for crash leftovers at startup and hourly, and removes task folders older than 24 hours.

For successful large responses admitted to the temporary store, General Agent also saves up to 256,000 characters of the expanded text in the conversation receipt. This can include sensitive connected-service data beyond the initial preview. The model receives the preview during the original call. Later, approved conversation memory tools can search and page through the saved text. Reopening a completed task does not reactivate its temporary result IDs.

The main process snapshots enabled server configuration before task acceptance. Only server names are recorded in the visible task context; headers, environment variables and command arguments are not included in that metadata or sent to the Pi model worker. Changing a server invalidates its active connections. Start a new task to use the changed configuration. Server connections are still opened lazily when the agent requests a tool.
