# Nawa

<!-- Modified for Nawa: replaces the inherited promotional README. -->

Nawa is an office workspace built on an [upstream open-source project](NOTICE). It combines Docs, Sheets, Slides, PDF, Markdown and HTML editors with directory chat, file chat, local knowledge and reviewed file operations.

[日本語](docs/i18n/README.ja.md) · [العربية](docs/i18n/README.ar.md) <!-- lang-switcher -->

## What Nawa provides

The desktop opens on Home. Use the existing **Workspace folders** section to browse folders in the shared directory panel; there is no separate Workspace folders navigation tab. The sidebar lists folders; the main panel lists their files. Choose **Workspace chat** or **General agent** in the composer, and choose a model above the composer on the right. **Conversation history**, directly below Workspace folders, opens beside the sidebar for the selected chat mode. Search finds files across registered folders, and each open document keeps its own editor tab and File Chat.

- Open directories, select files and ask questions across the selected sources.
- Workspace Chat and General Agent display Mermaid diagrams, styled HTML, tables, images and file artifacts directly in their replies. [Inline response guide](docs/general-agent.md#inline-responses-in-workspace-chat-and-general-agent).
- General Agent and editor drafts restore their selected settings and attachments. All eight chat surfaces share reading-position and Jump to latest behavior. Workspace streaming preserves settled message rows; shared editor activity stays compact until expanded. [Conversation behavior](docs/chat-management.md).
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
