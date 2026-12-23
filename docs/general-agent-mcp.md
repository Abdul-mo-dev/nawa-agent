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

Open **Settings → Integrations → General Agent MCP servers → Computer use**. Choose **Set up**, review access and the per-task limit, then choose **Install and launch**. Nawa checks tool discovery before saving. Leave **Launch by General Agent** enabled for on-demand startup or start each session from Settings. The presets run local code with your user privileges.

On Windows x64 and ARM64, **Install recommended engines** sets up Cua Driver and Playwright together. Choose the applications Cua may access, then select **Install and launch**. Playwright receives a separate browser profile and no Cua application grants. The installer skips existing entries, including disabled servers. If setup stops midway, the first successful installation stays available. Retry to finish the remaining engine.

The Windows presets check for compatible tools and download missing prerequisites into their own package folders. They leave the system PATH unchanged. A fresh setup needs internet access and can take several minutes. Use **Repair** to reinstall the supported version or **Update** when Nawa ships a new supported version. **Uninstall** removes the managed package and its private runtimes. Shared package-manager caches and tools already installed on the machine are left alone.

| Engine | When to use it | Setup |
| --- | --- | --- |
| Cua Driver | Selected Windows apps, with background input by default | Choose one or more application executables. Open the apps first. Nawa checks the Windows x64 or ARM64 archive against a pinned SHA-256 digest. |
| Playwright | Websites in an isolated browser profile | Windows setup checks for Node.js, npm and Edge or Chrome. If needed it installs portable Node.js with npm and downloads Chromium. Other systems require Node.js, npm and Chrome. |
| Microsoft Hybrid Computer Use | Accessibility and visual actions on a dedicated desktop | Windows setup installs HCU and its provider together. To use your own build, select the [HCU executable](https://github.com/microsoft/Hybrid-Computer-Use/blob/v1.0.1/docs/PLATFORMS.md) and choose **Connect and launch**. Keep both Windows executables together. HCU controls the current desktop. Provide your own VM or separate desktop for isolation. |
| Windows-MCP | Visible Windows desktop, including mouse and keyboard | Setup provisions uv and Python 3.14 when missing. |
| Terminator | Windows UI automation with repeatable steps | Setup provisions Node.js and npm when missing. Nawa allows explicit inline steps and blocks workflow URLs, scripts and nested sequences. |

For Cua, **Background only** blocks requests to bring windows forward and disables app launch. If an app cannot accept background input, review the task before changing this setting. Nawa writes a separate permission file for each process and disables full desktop capture in that file. Permissions expire after eight hours or thirty minutes idle. Other engines have different access controls. A tool allowlist does not sandbox a local process.

The agent prefers built-in tools, then Playwright for sites or Cua for supported apps. Each preset starts with a budget of 50 actions per task, configurable from 1 to 500. Observations and individual batch steps count. Review each step before approving a batch. After a desktop action the agent must observe the result before the next action unless the result already includes a screenshot. Foreground desktop control is exclusive across tasks.

Use **Stop computer use** in chat to interrupt active computer tasks and close computer-use sessions. When shown, **Ctrl+Alt+Shift+F12** (macOS **⌘+⌥+Shift+F12**) also works outside Nawa. Stopping cannot undo completed actions.

Computer tools can send screen contents and typed text to the model. For vision models, `imageRegion` selects a rectangle in source pixels before sending screenshot images. The result includes the crop and scale for coordinate mapping. Text results may still contain information from elsewhere on screen. Nawa omits computer tool arguments and output from saved tool details. Large text results may be stored temporarily during the task. Chat messages and model replies can still include screen information.

### Optional computer skills

Each engine has a **Use skill** checkbox during setup and on its installed server card. New setups enable it by default. For previously configured engines, turn it on to opt in. When installing both recommendations, you can choose each skill independently. Changes apply to the next task and leave running sessions, permissions, budgets and approvals alone.

| Engine | Built-in skill | Guidance |
| --- | --- | --- |
| Cua Driver | Desktop Automation | Match the intended window and use fresh background targets. |
| Playwright | Browser Automation | Verify the origin, refresh page references and check submissions. |
| Microsoft Hybrid Computer Use | Visual Computer Use | Combine accessibility references and screenshot coordinates. |
| Windows-MCP | Windows Control | Check focus, display selection and dialogs before sending input. |
| Terminator | Workflow Automation | Validate a sample, group reviewable steps and recover after partial completion. |

When at least one accessible engine has a skill enabled, discovering the available servers activates the shared Computer Use skill for choosing an engine. Successful tool discovery or a call on a named engine selects its own enabled skill for the next model request. Switching to an engine with its skill off clears that guidance. The app can omit the extra instructions if a small local model is short on context. The skills ship with Nawa and require no separate import.

### Packaging HCU for Windows

The Windows packaging hook builds HCU from a pinned Microsoft revision. It requires Git, PowerShell 7 and a .NET SDK with Windows targeting support. If Go is missing, the build uses a checksum-verified compiler in a temporary directory. These tools are only needed by the packager. For a development checkout, run `node tools/build-hcu.cjs x64` (or `arm64`) to prepare the same payload before testing Settings.

By default, Nawa includes the archive in its Windows installer. For a smaller installer, publish the generated `apps/shell/build/computer-use/<arch>/hcu.zip` with its license files intact. Set `NAWA_HCU_DOWNLOAD_URL` to its public HTTPS URL, and set `NAWA_HCU_SHA256` and `NAWA_HCU_BYTES` from the generated `hcu.json` for that target before packaging. Keep a separate copy of the archive before switching to hosted mode. Nawa stores the expected digest, size, version and architecture in the packaged application and verifies the archive before installing or repairing HCU.

## Sessions and permissions

By default each task gets a separate session. A manually launched process closes when its first task finishes. For a local server, **Keep for this conversation** retains its process for later turns in that conversation. Stop it before switching conversations. **Share across conversations** allows sequential reuse of server state across chats. Choose this only when sharing state is appropriate. These settings isolate connections. A server may still store data in an account or on disk.

For manually configured desktop servers, select **Exclusive desktop control**. One task can control marked servers at a time, with a limit of 50 actions per task. The agent should check the target first, take a single action and inspect the result. After an action the client requires an observation such as a screenshot or snapshot before accepting another action. Check that the selected server supports these operations.

In Agent Creator, enable MCP and select servers for the specialist. Clear **All tools** to select individual tools from the tested catalog. Permissions are copied when you create a conversation. Existing conversations keep their reviewed settings. Older specialists retain their original access until you restrict it. Discovery and calls still follow normal approval rules.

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

When a connected server announces that its tool catalog changed, Nawa discards the cached pages and discovers the updated tools on the next request in the task. Tool titles and legacy compatibility tool results are preserved for the model. Cross-origin redirects are declined so configured headers and URL credentials stay on the configured origin.

The Nawa MCP server controls elsewhere in Integrations let **external clients call Nawa**. The General Agent configuration above is for **Nawa calling other servers**. The incoming desktop server is disabled by default and listens on loopback. You can require a bearer token (16–512 characters). Replace the placeholder in the client example with your token. The server permits up to 100 sessions across HTTP and SSE and expires sessions after 30 minutes without requests.

Tool results can contain text, structured data, links, or images. With a vision-capable model, Nawa passes up to two supported screenshot images to the model within a combined 2 MiB limit. The activity view records an image description or an omission marker. The model can use a browser screenshot along with the page text when the configured server supplies both.

## Continue reading a large result

A text result larger than the 6,000-character preview returns `truncated: true`, an opaque `resultId`, its total character count, and continuation instructions. The complete sanitized JSON text is retained privately for that task. The agent can call `mcp_read_result` with the result ID and an offset, or `mcp_search_result` with a literal phrase. Search returns matching snippets and offsets for further reading. These tools use the stored result and do not repeat the original remote operation, including if that server has disconnected.

Reads return at most 6,000 characters, and searches at most 12 bounded matches per call. Storage is limited to 4 MiB per result, 16 MiB per task, and 32 retained results. When retention fails or a quota is exceeded, the preview explicitly reports `continuationUnavailable` while preserving the original tool's success/error outcome. Binary content is excluded from the text store; supported images follow the separate image budget above.

Result IDs work only in their owning task. Nawa rejects arbitrary paths, foreign handles and modified cached files. Normal task completion, cancellation and tool cleanup expire the handles and remove their temporary files. Nawa checks all conversations for crash leftovers at startup and hourly, and removes task folders older than 24 hours.

For successful large responses admitted to the temporary store, General Agent also saves up to 256,000 characters of the expanded text in the conversation receipt. This can include sensitive connected-service data beyond the initial preview. The model receives the preview during the original call. Later, approved conversation memory tools can search and page through the saved text. Reopening a completed task does not reactivate its temporary result IDs.

The main process snapshots enabled server configuration before task acceptance. Only server names are recorded in the visible task context; headers, environment variables and command arguments are not included in that metadata or sent to the Pi model worker. Changing a server invalidates its active connections. Start a new task to use the changed configuration. Server connections are still opened lazily when the agent requests a tool.
