# Nawa

<!-- Modified for Nawa: replaces the inherited promotional README. -->

Nawa is an office workspace built on an [upstream open-source project](NOTICE). It combines Docs, Sheets, Slides, PDF, Markdown and HTML editors with directory chat, file chat, local knowledge and reviewed file operations.

[日本語](docs/i18n/README.ja.md) · [العربية](docs/i18n/README.ar.md) <!-- lang-switcher -->

## What Nawa provides

The desktop opens on chat in one persistent layout. The 60px icon rail has **Chat**, **Files**, **Conversation history**, **Settings**, and **Help**. Chat resumes the current conversation and mode. Choose **Workspace chat** or **General agent** in the composer. Files uses an adjacent, resizable panel; narrow windows show that panel as an overlay. Settings opens in its own resizable window, leaving Files, chat and open documents in the main window. History opens a separate popover with one categorized filter menu.

**Files** shows all registered folders and their documents in one tree. Click a file to open it; use checkboxes, Space, or selection modifiers to choose chat sources. Opening a document does not change checked sources. Add folder, Index selected files, Recent and Starred stay in the Files header. Selection actions appear only when something is selected. Sort has one menu; folder navigation and view preferences live in More. Each root has a trailing Remove workspace folder action that keeps its files on disk. Recent and Starred preserve the selected sources and working folder.

Document tabs show filenames, with full paths on hover. The fixed **New document** button chooses a format; use **Files → More → Open file** or the application File menu for existing documents. The rail returns to Chat, so there is no second Home tab or Home panel. A document's filename also appears beside Save in its editor.

Workspace Chat, General Agent and File Chat share the same composer layout and appearance settings, including Pattern. The model picker remains visible at the end of the toolbar. General Agent's **Tools** menu groups skills, reasoning, project instructions and approval preferences. Saved conversation titles appear in the main chat header. **Settings** has seven horizontal tabs: General, Connections, AI & Models, AI Media & Search, Knowledge, Integrations and About. The tab strip scrolls in narrow windows, and switching tabs retains drafts and pending operations. Choosing Settings again focuses the same window; contextual settings links open the relevant tab.

- Open directories, select files and ask questions across the selected sources.
- Workspace Chat and General Agent display Mermaid diagrams, styled HTML, tables, images and file artifacts directly in their replies. [Inline response guide](docs/general-agent.md#inline-responses-in-workspace-chat-and-general-agent).
- General Agent and editor drafts restore their selected settings and attachments. The chat surfaces share reading-position and Jump to latest behavior. Workspace streaming preserves settled message rows; shared editor activity stays compact until expanded. [Conversation behavior](docs/chat-management.md).
- General Agent records known output files in its task details, retains specific file checks and detects changed outputs. Saved models have separate Workspace and Pi readiness observations. [Results and model testing](docs/general-agent.md).
- Read and edit an open document through its own assistant and editor tools.
- Review proposed directory file changes before saving them.
- Prepare selected files for knowledge search and table analysis.
- Choose **General agent** in the shared composer to research, write code, run scripts and inspect results with the Pi harness. Use Tools to attach imported skills and choose reasoning, project instructions and approvals. The opened folder supplies a new task's working directory; a task can also start without one. A restored Agent draft can retain saved context; choose Use current context to replace it with the current folder and sources. Tools use explicit approval, with an optional scoped-read policy. Receipts retain failed actions and explicitly linked model retries; a finished task remains unverified until its result is checked. See the [General agent guide](docs/general-agent.md).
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

[Settings → Integrations](packages/cli/README.md) offers skill installation and MCP setup for external assistants. Nawa's directory and file chats use their own native tools; directory chat can additionally use the optional MyAgent backend.

**Settings → Connections** manages built-in Google and Microsoft account access for desktop General Agent. See [provider setup, supported operations and access controls](docs/connections.md).

## Documentation

The [documentation index](docs/README.md) covers chat behavior, models, knowledge, analytics, supported formats and deployment. The [UX review and implementation](docs/ux-review.md) explains the current navigation, interaction changes, code references and validation. The [earlier codebase review](docs/nawa-codebase-review.md) retains architectural background.

For bugs and feature requests, use [Nawa issues](https://github.com/Abdul-mo-dev/nawa-agent/issues). For security reports, follow [SECURITY.md](SECURITY.md).

## License and attribution

Nawa retains the [Apache License 2.0](LICENSE) and [upstream notices](NOTICE), including Copyright 2026 Mainfunc, Inc. Nawa's changes include the directory workspace, conversation management, local knowledge, model management and offline PC approval.

Bundled dependencies, fonts and data retain their respective licenses. `npm run notices` generates the third-party notices used by packaging. Upstream and third-party names and trademarks retain their original ownership.
