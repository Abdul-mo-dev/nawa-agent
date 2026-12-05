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
