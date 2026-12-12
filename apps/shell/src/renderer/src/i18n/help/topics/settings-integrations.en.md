<!-- Modified for Nawa: product branding and upgrade compatibility. -->

# Settings, language, theme and MCP integrations

## Opening settings

Open **Settings** from the navigation rail. It opens in its own resizable window, with seven horizontal tabs: **General**, **Connections**, **AI & Models**, **AI Media & Search**, **Knowledge**, **Integrations** and **About**. Choosing Settings again brings the same window to the front and preserves the selected tab. Links to particular settings open the relevant tab and, where applicable, its requested section. Files, chat and documents stay in the main window.

Scroll the tab strip in a narrow window. When a tab has focus, use Left/Right Arrow to select its neighbor, or Home/End for the first/last tab; arrow navigation follows the interface direction. Switching tabs retains unsaved fields, pending setup and scroll position. Use Save or Apply where provided. Closing with unsaved changes offers Keep editing or Discard and close; a running settings operation can temporarily prevent closing.

AI model configuration has its own article; **AI Media & Search** is where you turn image generation, image analysis, video analysis, web search and local file search on per provider.

## Connected accounts

In **Settings → Connections**, connect Google accounts for Gmail and Google Drive, and Microsoft accounts for Outlook, OneDrive and Teams. These services become tools for **General Agent**. Choose **Read only** or **Read and write** for each service; creating drafts, sending messages and uploading files require your approval. Teams requires a work or school account.

If **Provider setup** is needed, a developer or administrator completes it once per provider. You can then sign in to each account in your system browser. Return to Connections to manage access, reconnect or disconnect an account.

## Language

- The settings offer **3 UI languages**: English, Japanese, and Arabic.
- Switching applies immediately and persists; the native menu bar rebuilds with the language.

## Theme

Light / Dark / System. System follows the OS appearance, and the editors re-skin in sync without flashing.

## Appearance patterns

Open **Settings → General → Appearance** to customize decoration in unused spaces. Choose a thumbnail for **Geometric arabesque**, **Floral arabesque**, or **Minimal lattice**; **None** turns all patterns off.

- **Intensity**: Subtle, Balanced, or Strong.
- **Pattern color**: Follow theme or Neutral. The live preview follows the current light or dark theme.
- **Show patterns in**: choose unused chat space, unused workspace space, and unused sidebar space independently. Workspace space includes Home, empty folders, and the spare area below a short file list.
- **Restore recommended appearance** restores geometric arabesque with subtle intensity and theme color, enabled in unused chat and workspace space. The sidebar accent is off by default.

Changes apply immediately to General Agent, Workspace Chat, and file preview chat, and remain saved after restarting Nawa. Patterns can appear below a short conversation or file list; they stay clear of messages and rows and hide as the spare space fills. Search results remain plain. The sidebar accent only appears when enough space remains below the folder tree. If a change cannot be saved, the message offers **Retry**.

## General

- **Send anonymous usage statistics** — on by default. It uses Google Analytics 4 and sends your public IP address and transport metadata; document contents and file names are never collected, and every event carries only a type like "opened a .docx". Turn it off here at any time.
- **AI sidebar position** (left or right), **AI panel text size**, and **Spell check in AI chat**.
- **Open the AI panel in new documents** — off, a new document starts with the panel collapsed and one click away.
- **Auto-save all documents** turns AutoSave on by default in every editor; you can still switch it off for one window.
- **Save Location** with a **Change** button, and **Default app for Office documents** to claim .docx / .xlsx / .pptx for Nawa.

## AI Media & Search

Not switches — each capability picks the vendor that serves it, and a vendor's key and base URL are entered once and shared:

- **Web search**, **Image generation**, **Image analysis** and **Video analysis**, each with a provider, a model, a key and a base URL.
- **Local file search** runs on this machine. Under it, **Jev search reranking** is **off by default**. Switch it on and the excerpts of the top 20 local hits — up to 1,200 characters of each document, plus the file and folder names — are sent to TypeSafe's Jev model to be reordered by relevance. With it off, nothing leaves the device.

## About

- **Version**, the project's GitHub link and a **Star on GitHub** button.
- **Update Channel**: Stable or Beta. Changing it takes effect at once and checks for an update; it will not downgrade a Beta install back to Stable.

## Default app bindings

Settings can register Nawa as the handler for .docx / .xlsx / .pptx / .pdf and friends (platform-level default-app registration; confirm when prompted).

## Third-party notices and updates

- Help ▸ Third-party notices: the full OSS license inventory shipped with the app.
- Help ▸ Check for updates: triggers a manual check; a newer version prompts to install.

## MCP integration (for advanced users / AI clients)

**Integrations** is the pane that connects Nawa to a coding agent, and it has its own article: Connecting a coding agent. The short version — pick a route (the command line, or MCP), follow that section, then start a new chat and ask.

Under **Local HTTP server** the app can run the server itself — an enable switch, a port — and **Advanced** adds the health-check URL and the log file. It listens on localhost only.

## Command-line cheat sheet

| Command       | What it does               |
| ------------- | -------------------------- |
| `nawa <file>` | open a file                |
| `nawa mcp`    | start the local MCP server |
| `nawa --help` | every command and flag     |

## MCP servers for General Agent

In **Settings → Integrations → General Agent MCP servers**, choose **Show configuration file**. Open the selected `mcp.json` in a text editor. The file belongs to your Nawa desktop profile and applies across General Agent conversations. The sample server starts disabled.

Add each server under `mcpServers`. A Streamable HTTP server uses a `url` and optional `headers`. A local stdio server uses an executable `command`, optional `args` and optional `env`. The following example enables DeepWiki.

```json
{
  "mcpServers": {
    "deepwiki": { "url": "https://mcp.deepwiki.com/mcp" }
  }
}
```

For a local server, an entry can be `{"command":"node","args":["C:/tools/my-server.mjs"]}`. Store each argument separately and use an installed executable. Set `"disabled": true` in an entry to turn it off. Keep the file private if you add credentials to its headers or environment.

Save the file, then choose **Check configuration** to see the enabled server names. This reads the file locally. Ask General Agent to find tools on a named server in your next message and review its requested actions.
