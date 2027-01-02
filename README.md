# Nawa

<!-- Modified for Nawa: replaces the inherited promotional README. -->

Nawa is an office workspace built on an [upstream open-source project](NOTICE). It combines Docs, Sheets, Slides, PDF, Markdown and HTML editors with directory chat, file chat, local knowledge and reviewed file operations.

[日本語](docs/i18n/README.ja.md) · [العربية](docs/i18n/README.ar.md) <!-- lang-switcher -->

## What Nawa provides

The first tab follows the current destination. Open documents keep their own tabs. Select the first tab to return to your workspace without closing a document. Open **Conversations** below **Starred** to search or filter history across workspaces and agents. Press **Ctrl+,** to open Settings.

- **Home** shows recent files and chats. Choose **New chat** to pick an agent. For **Workspace Agent**, select a workspace folder or choose **Add folder**.
- **Recent** and **Starred** appear below Home. **Workspace folders** appears below **Automations**. Choose **Workspace** from the window’s New tab menu to pick a folder and start a fresh workspace chat. Select a sidebar folder to open its contents beside Workspace Chat. Click a row to select it, use Ctrl or Shift for multiple selections, and double-click or press Enter to open it. Check a file or folder or press Space to attach it to chat. Clearing the row selection leaves chat sources in place. Use **Clear sources** to remove them. In a workspace folder, **Indexing** creates search embeddings and **Data analysis** prepares tables. These commands use highlighted rows first, then checked sources. With neither selected, review the supported files in the filtered folder view before starting. Each batch accepts up to 256 files. Removing a workspace folder keeps its files on disk.
- **Chat** opens the general agent. Conversation history appears beside the chat on wide windows and opens on demand in compact windows. Use a conversation’s menu to pin it. Workspace Chat stays beside Files, and File Chat stays with its editor. Each chat retains its draft when you switch destinations.
- **Agents** lets you start a general or Computer Use chat, create a specialist or edit a saved agent. In Agent Creator, enable **Read files** and choose **Search attached files** or **Data analysis** as needed. These permissions are off by default. Start a new chat after saving changes. Existing conversations retain their original permissions.
- **Automations** shows scheduled tasks, running tasks and run history.

In **Files → Sources → Preparation status**, check search coverage, table approvals and failures. The status bar opens the most recent batch. Use **Review table data** to validate pending tables. A file marked **Agent ready** has completed its supported preparation steps. This status grants no access by itself.

### Inspect and refresh file search

Directory Chat and custom agents can read selected files before indexing. Ask for a page, slide, worksheet, section or named table. Nawa checks the saved file hash before reusing extracted content. A search can combine current indexed passages with local text matches from changed or unindexed files. See [how selected files are read and searched](docs/SELECTED_FILES_CHAT_FLOW.md#read-specific-passages).

Select a file and choose **Preview extracted text** beside **Indexing**, or open **Indexing** with no selection and preview a file in the review dialog. The preview shows up to 40 sample chunks with source locations and extraction warnings. It uses a local byte estimate and skips embedding and vision requests. Final boundaries can differ. Run **Indexing** again for existing files after this upgrade. Earlier indexes appear stale until refreshed.

Search combines keyword and vector matches, reranks passages for phrase and term coverage, and adds cited section introductions or sheet overviews when space allows. Native mode compares sentence embeddings near long passage boundaries. Server mode uses local vocabulary changes to avoid extra model calls for topic detection. Overlap uses the configured tokenizer, or bytes in conservative mode, and is capped at half the fragment. Complete rows stay together when they fit. Verify inferred PDF columns and tables, OCR, and cached chart values against the source. Use **Data analysis** for calculations.

For optional image descriptions, enter a **Local vision model ID** and port in **Advanced embedding settings**. This requires a running OpenAI-compatible vision server on `127.0.0.1` with `/v1/chat/completions`. Leave the ID blank to keep captions off. Indexing sends up to 12 resized images per file to that server, including referenced Office images. The configured embedding provider receives the generated descriptions as text. Check these descriptions against the originals. PDF pages use text extraction and OCR.

Choose **Sources → Use indexed directory** in the workspace ribbon. Review the files, then choose **Attach to chat** for Workspace Chat or **Agent chat** for the current agent. This replaces the attached file list with a snapshot of indexed files in the current filtered folder view. Subfolders and future additions are excluded. Narrow large lists to 256 files or fewer. A specialist with Data analysis can query approved tables and inspect results. Preparation, policy changes and export remain separate actions.

**Settings** opens in the workspace. Search for a category or setting, or choose a section in the sidebar. Settings keeps drafts and ongoing operations while you switch destinations. Closing Settings or quitting the app checks for unsaved changes.

- Workspace Chat and General Agent display Mermaid diagrams, styled HTML, tables, images and file artifacts directly in their replies. [Inline response guide](docs/general-agent.md#inline-responses-in-workspace-chat-and-general-agent).
- General Agent and editor drafts restore their selected settings and attachments. The chat surfaces share reading-position and Jump to latest behavior. Workspace streaming preserves settled message rows; shared editor activity stays compact until expanded. [Conversation behavior](docs/chat-management.md).
- General Agent records known output files in its task details, retains specific file checks and detects changed outputs. Saved models have separate Workspace and Pi readiness observations. [Results and model testing](docs/general-agent.md).
- Read and edit an open document through its own assistant and editor tools.
- Review proposed directory file changes before saving them.
- Prepare selected files for knowledge search and table analysis.
- Choose **Chat** in the sidebar to research, write code, run scripts and inspect results with the Pi harness. Attach instructions from **Skills** and select reasoning in the model picker. Open **More → Agent settings** for project instructions and approvals. New agent chats start without a workspace folder. Use **+ → Select workspace** in the composer to browse a folder beside the agent chat. Tools use explicit approval, with an optional scoped-read policy. Receipts retain failed actions and explicitly linked model retries; a finished task remains unverified until its result is checked. See the [General agent guide](docs/general-agent.md).
- Configure local llama.cpp models or remote API providers, with model selection per chat.
- Connect Gmail, Google Drive, Outlook, OneDrive and work/school Teams accounts under **Settings → Connections**. General Agent can read mail, attachments and cloud files, create drafts, and send messages or upload small files through reviewed tools. Each account has explicit service access; developer OAuth setup is required. See [Connected accounts](docs/connections.md).
- Use the bundled `nawa` CLI or optional MCP integrations for document automation.

See [supported editor formats](docs/editor-formats.md) for the exact open, save and import behavior. AI requests use the configured provider; local models and optional remote services are described in the [privacy policy](PRIVACY.md).

## Install or run Nawa

Use packages published on the [Nawa releases page](https://github.com/Abdul-mo-dev/nawa-agent/releases), or build this checkout. Nawa releases are a separate product.

Windows packaged builds require [offline PC approval](docs/approved-pcs.md). See [Approve-NawaPC.md](Approve-NawaPC.md) for the administrator workflow and [runtime setup](docs/runtime-setup.md) for optional model and dependency installation.

To build and run the desktop workspace on Windows, install Node.js 22.19+, npm 10+, Rust with the MSVC toolchain, Microsoft C++ Build Tools and the Windows SDK, then run:

```powershell
npm ci
.\Start-NawaShell.ps1
```

The launcher builds all six editors, the native spreadsheet sidecar, the CLI and the shell. Use `.\Start-NawaShell.ps1 -SkipBuild` only when those outputs already exist.

For browser access, follow [BROWSER-README.md](BROWSER-README.md).

## Development

```sh
npm ci
npm run dev
npm test
npm run typecheck
```

The spreadsheet sidecar needs Rust and the platform's native build tools. See [CONTRIBUTING.md](CONTRIBUTING.md) for architecture, prerequisites and validation.

| Build                              | Command                     |
| ---------------------------------- | --------------------------- |
| All desktop editors, CLI and shell | `npm run build:all`         |
| Windows x64 installer              | `.\Build-NawaInstaller.ps1` |
| macOS package                      | `npm run dist:mac`          |
| Linux AppImage, deb and rpm        | `npm run dist:linux`        |
| Browser editor bundles             | `npm run browser:build`     |

Platform packaging runs on a suitable build host. See [packaging/README.md](packaging/README.md) for distribution configuration.

## Command line and integrations

The bundled `nawa` command uses the same document engines as Nawa. Directory workflows also use it internally for conversion, validation and previews.

```sh
nawa info report.docx
nawa convert report.docx --to pdf
nawa docs check report.docx --json
```

[Settings → Integrations](packages/cli/README.md) offers skill installation and MCP setup for external assistants. Nawa's directory and file chats use their own native tools.

**Settings → Connections** manages built-in Google and Microsoft account access for desktop General Agent. See [provider setup, supported operations and access controls](docs/connections.md).

## Documentation

The [documentation index](docs/README.md) covers chat behavior, models, knowledge, analytics, supported formats and deployment. The [UX review and implementation](docs/ux-review.md) explains the current navigation, interaction changes, code references and validation. The [earlier codebase review](docs/nawa-codebase-review.md) retains architectural background.

For bugs and feature requests, use [Nawa issues](https://github.com/Abdul-mo-dev/nawa-agent/issues). For security reports, follow [SECURITY.md](SECURITY.md).

## License and attribution

Nawa retains the [Apache License 2.0](LICENSE) and [upstream notices](NOTICE), including Copyright 2026 Mainfunc, Inc. Nawa's changes include the directory workspace, conversation management, local knowledge, model management and offline PC approval.

Bundled dependencies, fonts and data retain their respective licenses. `npm run notices` generates the third-party notices used by packaging. Upstream and third-party names and trademarks retain their original ownership.
