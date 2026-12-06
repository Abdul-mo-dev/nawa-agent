# Nawa

<!-- Modified for Nawa: replaces the inherited promotional README. -->

Nawa is an office workspace built on an [upstream open-source project](NOTICE). It combines Docs, Sheets, Slides, PDF, Markdown and HTML editors with directory chat, file chat, local knowledge and reviewed file operations.

[日本語](docs/i18n/README.ja.md) · [العربية](docs/i18n/README.ar.md) <!-- lang-switcher -->

## What Nawa provides

The desktop opens on chat in one persistent layout. The Nawa logo sits at the far left of the window header. In the 60px icon rail, the documents icon returns to the current **Workspace chat**, and **Agent** returns to the current General Agent conversation and draft. **Home**, **Files** and **Settings** share one adjacent panel; selecting its active icon closes it. Drag the panel edge to resize it on desktop. In a narrow window, the panel overlays the main area.

**Files** shows all registered folders and their documents in one tree. Expand folders, open documents directly, and select sources with the row checkboxes or Ctrl/Command-click and Shift-click. **Add folder** and **Index selected files** sit before Recent and Starred in the Files header. Each registered root has its own trailing **Remove workspace folder** button, which removes the shortcut and keeps the files on disk. **Filter files** narrows the tree by name; Recent and Starred switch the same panel to their collection lists. Search-ready files use a library icon, with status details on hover or keyboard focus.

**Conversation history** opens a popover beside the rail while preserving the open section and document. Search saved chats and combine **Mode**, **Status** and **Folder** in one **Filters** dropdown. The categories retain independent selections; **Reset filters** keeps the search text.

Workspace Chat, General Agent and File Chat share the same composer layout and appearance settings, including Pattern. Chat mode, model and task controls stay close to the draft. Opening a document keeps the rail available and shows its filename beside **Save**; compact document tabs and their tooltips identify the open files.

- Open directories, select files and ask questions across the selected sources.
- Workspace Chat and General Agent display Mermaid diagrams, styled HTML, tables, images and file artifacts directly in their replies. [Inline response guide](docs/general-agent.md#inline-responses-in-workspace-chat-and-general-agent).
- General Agent and editor drafts restore their selected settings and attachments. All eight chat surfaces share reading-position and Jump to latest behavior. Workspace streaming preserves settled message rows; shared editor activity stays compact until expanded. [Conversation behavior](docs/chat-management.md).
- General Agent records known output files in its task details, retains specific file checks and detects changed outputs. Saved models have separate Workspace and Pi readiness observations. [Results and model testing](docs/general-agent.md).
- Read and edit an open document through its own assistant and editor tools.
- Review proposed directory file changes before saving them.
- Prepare selected files for knowledge search and table analysis.
- Choose **General agent** in the shared composer to research, write code, run scripts and inspect results with the Pi harness. Attach imported skills and choose reasoning, project instructions and approvals in Task settings. The opened folder supplies the next task's working directory; a task can also start without one. Tools use explicit approval, with an optional scoped-read policy. Receipts retain failed actions and explicitly linked model retries; a finished task remains unverified until its result is checked. See the [General agent guide](docs/general-agent.md).
- Configure local llama.cpp models or remote API providers, with model selection per chat.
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

## Documentation

The [documentation index](docs/README.md) covers chat behavior, models, knowledge, analytics, supported formats and deployment. The [codebase review](docs/nawa-codebase-review.md) explains the architecture, shared chat layout, persistence boundaries and validation scope in one place.

For bugs and feature requests, use [Nawa issues](https://github.com/Abdul-mo-dev/nawa-agent/issues). For security reports, follow [SECURITY.md](SECURITY.md).

## License and attribution

Nawa retains the [Apache License 2.0](LICENSE) and [upstream notices](NOTICE), including Copyright 2026 Mainfunc, Inc. Nawa's changes include the directory workspace, conversation management, local knowledge, model management and offline PC approval.

Bundled dependencies, fonts and data retain their respective licenses. `npm run notices` generates the third-party notices used by packaging. Upstream and third-party names and trademarks retain their original ownership.
