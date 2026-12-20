# Use MCP tools in General Agent

General Agent can call tools from remote Streamable HTTP servers and local stdio processes. Configure a server once in your Nawa desktop profile, then reference it by name in a chat.

## Connect a server

1. Open **Settings → Integrations → General Agent MCP servers**.
2. Select **Show configuration file** and open the selected `mcp.json` in your text editor. The first use creates a file with a disabled DeepWiki example.
3. Save your server settings. Select **Check configuration** to see the enabled names. This check reads the file locally and does not start any process or make a network request.
4. In General Agent, try **“Use DeepWiki to list the documentation topics for the repository facebook/react.”** Review the server discovery request and the proposed tool call when they appear. Tool availability and results depend on the server.

This configuration enables DeepWiki.

```json
{
  "mcpServers": {
    "deepwiki": {
      "url": "https://mcp.deepwiki.com/mcp"
    }
  }
}
```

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

## Configuration details

| Field         | Applies to      | Meaning                                                                                    |
| ------------- | --------------- | ------------------------------------------------------------------------------------------ |
| `url`         | Streamable HTTP | An HTTP(S) MCP endpoint such as `https://example.org/mcp`.                                 |
| `headers`     | Streamable HTTP | Optional string map for request headers, including Authorization when required.            |
| `command`     | stdio           | Executable name or full executable path. Pass each argument as a separate entry in `args`. |
| `args`, `env` | stdio           | Optional array of string arguments and optional string map of environment variables.       |
| `disabled`    | Either          | Set `true` to exclude the server. Omit or set `false` to enable it.                        |

Nawa reads `general-agent/mcp.json` under its desktop user-data directory. The configuration can contain secrets in plain text. Keep credentials in this user-owned file or the server's credential store and share only redacted examples. The Settings check displays enabled names. Select **Show configuration file** to edit or disable a server. Saved changes apply to subsequent tasks.

The Nawa MCP server controls elsewhere in Integrations let **external clients call Nawa**. The General Agent configuration above is for **Nawa calling other servers**.

Tool results can contain text, structured data, links, or images. With a vision-capable model, Nawa passes up to two supported screenshot images to the model within a combined 2 MiB limit. The activity view records an image description or an omission marker. The model can use a browser screenshot along with the page text when the configured server supplies both.

## Continue reading a large result

A text result larger than the 6,000-character preview returns `truncated: true`, an opaque `resultId`, its total character count, and continuation instructions. The complete sanitized JSON text is retained privately for that task. The agent can call `mcp_read_result` with the result ID and an offset, or `mcp_search_result` with a literal phrase. Search returns matching snippets and offsets for further reading. These tools use the stored result and do not repeat the original remote operation, including if that server has disconnected.

Reads return at most 6,000 characters, and searches at most 12 bounded matches per call. Storage is limited to 4 MiB per result, 16 MiB per task, and 32 retained results. When retention fails or a quota is exceeded, the preview explicitly reports `continuationUnavailable` while preserving the original tool's success/error outcome. Binary content is excluded from the text store; supported images follow the separate image budget above.

Result IDs work only in their owning task. Nawa rejects arbitrary paths, foreign handles and modified cached files. Normal task completion, cancellation and tool cleanup expire the handles and remove their temporary files. Crash leftovers expire after 24 hours when the result storage is next used.

For successful large responses admitted to the temporary store, General Agent also saves up to 256,000 characters of the expanded text in the conversation receipt. This can include sensitive connected-service data beyond the initial preview. The model receives the preview during the original call. Later, approved conversation memory tools can search and page through the saved text. Reopening a completed task does not reactivate its temporary result IDs.

The main process snapshots enabled server configuration before task acceptance. Only server names are recorded in the visible task context; headers, environment variables and command arguments are not included in that metadata or sent to the Pi model worker. A saved configuration change applies to the next task. Server connections are still opened lazily when the agent requests a tool.
