# Nawa UX review and implemented redesign

## Current Explorer layout

The main sidebar spans the full window height. Home remains a sidebar destination, and the Nawa name also opens it. The expanded sidebar keeps the logo visible and shows its collapse button at the trailing edge beside the branding. When collapsed, hover or keyboard focus reveals the expand control over the logo. The application menu and document/folder tabs share a header beside navigation. File commands and native editor ribbons use the same sidebar boundary. Home presents Workspace Chat and General Agent cards in the main panel, followed by recent conversations and recent files. System-folder shortcuts have been removed.

Folder tabs retain independent navigation history, filters, sort/view preferences and details-pane visibility. The Details pane shows selected-file metadata. Local folders can be opened through the address bar. Agent access and scoped workspace operations use explicitly added workspace folders. Native document engines and editor chat controls are integrated through the measured editor slot. Workspace Chat stays docked beside its workspace folder and never expands into a full-window panel.

`e2e/explorer-layout.spec.ts` exercises the Home cards and recent-chat links, logo hover behavior, header/sidebar alignment, folder tabs, file operations, Settings reuse, native editor and ribbon bounds, narrow windows, dark theme and Arabic layout. Source-selection and settings-close tests cover the related state transitions.

The Explorer navigation also retains explicit Workspace Chat and Files destinations, recursive workspace-folder source checkboxes, accurate task activity labels and keyboard navigation. Add folder remains reachable when the window automatically collapses navigation. Workspace Chat stays docked beside its workspace folder and never expands into a full-window panel, and directory/sidebar appearance preferences apply to the available empty space. Agent source selection keeps the active task draft available.

## Earlier chat layout review


The original review compared the interface with `b765c4a`. The December 13 follow-up covers the working changes on top of `10b3165`, including desktop editors, previews and the browser workspace.

This review covers the Electron shell, Files, conversation history, Workspace Chat, General Agent, settings, the shared chat components, six editor assistants, and the image/email preview assistant. The implementation reorganizes these surfaces around the user's current task. It retains the existing document engines, Pi worker, provider configuration, conversation persistence, indexing services, and approval mechanisms.

The primary problem was overlapping ownership. The rail, Home panel, document tabs, chat header, composer, and Files menus each exposed some of the same destinations. They also mixed navigation, source selection, execution settings, and app configuration. Removing isolated buttons would have left those relationships unclear, so the implementation assigns each responsibility a consistent location.

## 1. Main findings and resolutions

| Finding in the baseline                                                                                                                | Effect on the user                                                                                         | Implemented resolution                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace/Agent rail entries overlapped with the composer mode selector.                                                               | Two separate controls appeared to define the current chat mode; returning from a document could change it. | One Chat rail entry resumes the current mode and conversation. The composer selects Workspace Chat or General Agent.                                                                                                                           |
| Home duplicated new/open, Recent, Starred, and previous conversations already available elsewhere.                                     | Users had multiple navigation paths with different panel transitions.                                      | Removed the Home panel and its dead component/styles. Files owns collections; History owns saved conversations.                                                                                                                                |
| An icon-only document strip coexisted with a visible Home tab.                                                                         | Documents of the same type were difficult to distinguish.                                                  | Tabs show filenames and path tooltips. The internal Home view remains for compatibility but is absent from the visible strip and Open documents menu.                                                                                          |
| New document scrolled away with tabs and its menu also contained Open file.                                                            | The creation action could disappear and had mixed purposes.                                                | New document is fixed outside the tab scroller and offers formats. Open file is in Files More and the native File menu.                                                                                                                        |
| Files repeated sort controls and exposed unrelated global configuration.                                                               | Local actions competed with model and knowledge settings.                                                  | One Sort menu. More contains file/folder actions, source inspection, navigation, and file-view preferences.                                                                                                                                    |
| Back, Forward, Up, Refresh, breadcrumbs, filters, and collection controls stacked continuously.                                        | The panel devoted too much space to controls before showing files.                                         | Breadcrumbs appear when useful; secondary navigation remains in More and keyboard shortcuts.                                                                                                                                                   |
| Opening a file changed its chat selection; filtering or collection changes cleared it.                                                 | Reading a document or finding a filename silently changed the question's sources.                          | Open and select are separate. Checked sources persist across browsing, filtering, Recent, and Starred.                                                                                                                                         |
| Selected sources could become invisible after browsing.                                                                                | Users could not easily tell what the next question would use.                                              | The footer counts checked files across folders. More offers actions on the selection, including Clear.                                                                                                                                    |
| Recent/Starred changed the current task's working-folder input.                                                                        | Browsing history could unexpectedly alter task context.                                                    | The working folder is maintained separately from the current collection and validated against registered roots. Root removal in another window also clears affected checked sources while retaining previously external collection selections. |
| File indexing invoked the chat-selection transition.                                                                                   | A preparation action unexpectedly switched mode/view.                                                      | Indexing captures the requested files and keeps the current view and mode.                                                                                                                                                                     |
| Clock/check/status glyphs did not consistently distinguish readiness from pending work.                                                | Ordinary unprepared files appeared queued, and non-tabular documents showed irrelevant analysis state.     | Library/table glyphs identify the capability; clocks identify actual queued work; spinners and failures retain their specific meanings. Irrelevant table badges are hidden.                                                                    |
| Composer controls appended optional settings after the model picker.                                                                   | The model scrolled away in narrow panels and placement varied by editor.                                   | A shared trailing slot keeps the model visible while contextual controls use the remaining toolbar width.                                                                                                                                      |
| General Agent exposed Skills and Task settings as separate nearby menus.                                                               | Related task choices were scattered.                                                                       | One Tools popover groups skills, reasoning, project instructions, and approval preferences.                                                                                                                                                    |
| Main-chat More repeated rail History and included Hide chat for the central conversation.                                              | Users encountered duplicate navigation and an unclear disappearance action.                                | Removed those items in the main presentation; retained dismissal/history where they serve a separate document or drawer context.                                                                                                               |
| Editor chat headers began with an unlabelled New action; preview had an attachment button that only listed the already-connected file. | Users had to infer the panel's scope and could mistake a read-only list for attachment support.            | Named File chat headers, grouped actions, and removal of the preview's nonfunctional attachment entry.                                                                                                                                         |
| Saved conversation titles were not visible in the main header.                                                                         | The current conversation was hard to identify after restoring history.                                     | The active saved title is rendered in the main header; empty chats keep a mode label.                                                                                                                                                          |
| Settings categories, model setup, integrations, and general preferences had uneven hierarchy.                                          | Frequent preferences were buried among installation/setup material.                                        | A separate resizable Settings window with General first, seven sidebar tabs, grouped General sections, current connections before setup, and collapsed external-assistant instructions.                                                        |
| Switching settings categories could lose integration state; asynchronous failures did not always remain actionable.                    | Users could lose progress or miss a failure after moving away.                                             | Retained visited settings state, per-tab scroll positions, busy/unsaved/attention indicators, native close protection, and retryable failures.                                                                                                 |
| Menu focus restoration could override an action's new focus destination; some menus remained open after Tab.                           | Keyboard navigation jumped unexpectedly or left stale popups.                                              | Shared focus-safe dismissal, Tab-out behavior, controlled trigger state, and popup toggle regressions.                                                                                                                                         |
| Read-only composer Enter and empty queued drafts bypassed visual send restrictions.                                                    | Keyboard behavior did not match the disabled controls.                                                     | Send/queue eligibility now checks read-only, empty, busy, and disabled conditions consistently.                                                                                                                                                |
| Docking geometry cached the initial reading direction.                                                                                 | Switching to Arabic could choose the wrong insertion edge with few/no visible documents.                   | Docking uses the current direction and a zero-width internal Home slot; geometry regressions cover these cases.                                                                                                                                |

These changes prioritize predictable actions over decorative restyling. Existing patterns, theme choices, document-specific editor ribbons, task activity, and result rendering remain available.

## 2. Navigation and control ownership

| Location           | Responsibility                             | Main controls                                                                        |
| ------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------ |
| Window header      | Open documents and application commands    | Visible document names, fixed New document, Open documents, application menu         |
| Main rail          | Global destinations                        | Chat, Files, Conversation history; Settings and Help below                           |
| Adjacent panel     | Browse files and choose sources            | Files; resizable on wider windows, overlay in compact windows                        |
| Settings window    | App and service configuration              | One separate resizable window, seven sidebar tabs, guarded close                     |
| History popover    | Find and restore conversations             | Search and the existing categorized Mode/Status/Folder filter                        |
| Main chat header   | Current conversation                       | Saved title or empty-mode label, New chat, applicable conversation actions           |
| Composer           | The next request                           | Mode, sources/resources, Tools when applicable, fixed model, message and attachments |
| Files header | Find files and manage folders | Filter, Sort, More, Add folder, Index selected files, Recent and Starred |
| Files footer | Selection count | Number of checked files, including hidden files |
| Document assistant | The open document and its editing context  | File chat title, new/history/options/collapse, same model placement                  |

The native application menu and keyboard shortcuts remain useful alternate access paths. Contextual links open the relevant Settings tab and requested subsection. Opening Settings again focuses the existing window and keeps its selected tab; it does not replace Files or chat in the main window. The removed duplication is the competing on-screen navigation and configuration surfaces that obscured which control owned the task.

The activity indicator is conditional: it points to a run or approval requiring attention. It is not another permanent chat-mode destination.

## 3. User journeys after the change

### Ask about workspace files

Open Files and add a folder if needed. Use its checkbox to select or clear files recursively. Changing a file updates the checkboxes of its ancestors. A partial check indicates a subset or a folder still being read. More → Clear selection cancels pending reads for that selection. Opening a file, filtering the tree, or browsing Recent and Starred keeps the checked files. Review Sources in Workspace Chat before sending.

Filter opens a floating field beside Files. Enter keeps the filter and returns focus to the button. Escape clears it while the field is open. When a filter hides every visible file, Clear search restores the list.

### Run a general task

Return with Chat, choose General Agent in the composer, and confirm the working folder and model. Tools contains skills and execution preferences. A task can still run without an opened workspace folder. Opening another collection does not silently clear the remembered working folder, and changing the folder during a running task does not rewrite that task's recorded execution context. A restored Agent draft may retain its saved resources and folder; use “Use current context” when the interface identifies saved context and you want the current selection instead. Existing tool approvals and activity details remain in the conversation.

### Edit a document

Open the document from Files or Open file. Its tab shows its name, and the editor continues to show the filename near Save. Open File chat to work on that document and its editor selection. Chat in the rail returns to the main conversation without replacing its mode or creating a new conversation. The New document action stays reachable even with many tabs.

### Resume a previous conversation

Open Conversation history from the rail. Search and filter in the existing popover, then restore the desired conversation. The central header identifies it by title. New chat remains an explicit conversation action. Restoring Workspace history may change the working folder and clear the current checks when that folder changes. It does not reconstruct a previous checked-file selection: review the Sources control before sending the next request. Existing messages keep their recorded request scope. Ordinary browsing does not perform that history-restoration reset.

### Change configuration

Open Settings in its own resizable window. Choose one of the seven sidebar tabs. Choosing Settings again focuses the same window, while contextual links select the appropriate tab and subsection. Files, chat and open documents remain in the main window. General groups Display, Chat, Files, and Privacy. AI & Models prioritizes configured connections, with setup next to its related model controls. Returning to a tab restores its scroll position. Unsaved edits, in-progress operations, and errors remain visible through tab/footer indicators.

## 4. Settings hierarchy

| Tab               | Contents                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------- |
| General           | Language, display and theme, background pattern, chat preferences, file defaults, privacy |
| Connections       | Google and Microsoft accounts, service permissions, reconnect and provider setup          |
| AI & Models       | Chat and embedding models, remote API connections, local models and runtimes              |
| AI Media & Search | Web search, image, video, and file-search providers                                       |
| Knowledge         | Indexing and table-analysis preferences                                                   |
| Integrations      | Agent MCP tools, external-assistant skill/MCP setup              |
| About             | Version and updates                                                                       |

General settings that previously saved automatically retain that behavior. Explicit-save forms retain their save/discard lifecycle. Tab changes do not claim a draft was saved. Busy settings operations block unsafe dismissal and failures offer a retry. The window close action and OS close control use the same busy/unsaved guard. Keeping edits cancels the pending close request. Existing section IDs are preserved so model-settings shortcuts keep opening the correct tab.

## 5. Responsive, language, and keyboard behavior

The application menu stays beside the logo. When the active tab closes, an adjacent document takes focus if available. The six editors and the image and email previews fold chat below 640 pixels of available width. Widening restores the preferred state. An explicit choice to close chat stays in effect. The draft remains mounted during resizing.

Workspace history uses a folder icon. Full folder and time details are available on hover and keyboard focus. A single menu in the Files header groups selection and folder operations. Escape returns from Selection actions to More, then to the toolbar.

The implementation uses the same actual React components for desktop and narrow-layout checks. Files occupies the main window’s side region. Settings has its own resizable window, with the seven categories in a sidebar and no category dropdown. The fixed model slot is shared by both primary chat modes, the six editor assistants, and preview. Long contextual labels can use the remaining toolbar space without pushing the model away.

Settings exposes seven distinct tab/tabpanel pairs. Left/Right Arrow activates neighboring tabs according to the interface direction; Home/End selects the first/last tab. The selected tab remains visible as the strip scrolls. Visited content stays mounted, so keyboard navigation preserves drafts and pending operations.

Document tabs expose filenames, complete accessible names, distinct close labels, and keyboard activation. Hidden internal Home state does not become a keyboard stop in the visible tab strip. RTL tab docking uses the current language after a live switch. Files buttons use action-specific glyphs and accessible labels. Menus report expanded state, dismiss predictably, and avoid stealing focus from a destination opened by a menu command.

Core Japanese composer/status labels and Japanese/Arabic model-picker defaults were corrected where the review found English fallback. The navigation help pages in English, Japanese, and Arabic describe the implemented workflow. This is targeted language verification, not a claim that every existing string or assistive-technology combination has been audited.

## 6. Implementation map

| Area                               | Main source files                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rail and persisted section state   | `apps/shell/src/renderer/src/navigation/ShellNavigation.tsx`, `shell-panel-state.ts`, `unified-shell.css`                                              |
| Document tabs and native menus     | `apps/shell/src/renderer/src/TabBar.tsx`, `tabbar.css`, `apps/shell/src/main/index.ts`, `main-i18n.ts`                                                 |
| Files, selection, working folder   | `apps/shell/src/renderer/src/explorer/ExplorerHome.tsx`, `Tree.tsx`, `FileList.tsx`, `Controls.tsx`, `explorer.css`                                    |
| File actions and status meaning    | `explorer/Icons.tsx`, `IndexSelectedButton.tsx`, `FileStatusIcon.tsx`, `rag/RagStatus.tsx`, `analytics/AnalyticsStatus.tsx`                            |
| Settings lifecycle and hierarchy   | `SettingsModal.tsx`, `settings-copy.ts`, `settings.css`, `IntegrationsPane.tsx`, `McpServerSection.tsx`, model settings components                     |
| Settings window and native close   | `apps/shell/src/main/settings-window.ts`, `src/preload/settings-window.ts`, `src/shared/settings-window-api.ts`, `settings-opener.ts`                  |
| Main conversation and Tools        | `chat/UniversalChatPanel.tsx`, `WorkspaceChat.tsx`, `general-agent/GeneralAgentChat.tsx`, `AgentTaskOptions.tsx`, `explorer/WorkspaceControlPanel.tsx` |
| Shared composer and popup behavior | `packages/ui/src/AiComposer.tsx`, `chat-panel.css`, `AnchoredMenu.tsx`, `ChatComposerMenu.tsx`, `ChatOptionsMenu.tsx`, `chat-skills.tsx`               |
| Document/preview assistants        | `apps/{docs,sheets,slides,pdf,markdown,html}/src/renderer/ai/`, `apps/shell/src/renderer/src/PreviewAssistant.tsx`                                     |
| Renderer checks                    | `tools/sidebar-review/unified-shell-test.mjs`, `file-status-test.mjs`, `file-chat-sizing-test.mjs`                                                     |

No dependencies or lockfiles were changed. The removed Home component is not kept as a hidden competing product surface. The internal native Home tab remains an implementation detail because existing window, editor, and chat APIs use it. Legacy saved Home/Search/History destinations resolve to the central chat instead of producing a blank section.

The browser workspace in `apps/browser` keeps New beside the folder filter. Tabs appear with the first document and the file actions follow the active tab. On phones, Files restores the folder strip. Encoding and line endings share the status bar with the save state.

## 7. Verification and practical limits

### Windows follow-up on December 13

The native build completed with `npm run build:all`. All 36 desktop scenarios passed, covering the Files tree, tab closing, menu position, keyboard navigation, onboarding, the separate Settings window and draft preservation in all six editors. The review also checked 31 desktop views in each of English, Japanese and Arabic, including all seven Settings tabs at narrow widths.

The chat layout checks passed across 28 combinations of editor or preview, text direction and dock side. The 308 checks included compact preview folding, reopening chat at a constrained width and restoring the preferred size. Browser tests covered editing, save conflicts, keyboard navigation and a 390-pixel dark layout. The Files filter lets the input method handle Enter and Escape while composing text.

The tests used temporary profiles, local files and test providers. Installer packaging and live provider sign-in were outside this review.

### Previous renderer review

The table below records the original UX review’s integrated validation snapshot. Follow-up Settings window checks are identified separately below; the original suite counts are not a new native-window certification. Browser fixtures use the production React components and editor styles with synthetic desktop API responses. They verify renderer interactions and measured layout; they do not substitute for Windows Electron, live provider, filesystem permission, or installer tests.

| Check                                                              | Result                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Full workspace TypeScript: `npm run typecheck`                     | Passed across all 30 configured workspaces. The shell typecheck also passed again after the final source-selection changes.                                                                                                                      |
| ESLint: `npm run lint`                                             | Passed: 0 errors, 20 existing warnings.                                                                                                                                                                                                          |
| Formatting: `npm run format:check` and `git diff --check`          | Passed for changed/new source, tests, and documentation.                                                                                                                                                                                         |
| Shared UI unit suite: `npm test -w @nawa/ui`                       | 32 suites, 238 tests passed.                                                                                                                                                                                                                     |
| Complete shell unit suite: `npm test -w @nawa/shell`               | 1,967 passed, 19 skipped, 1 failed. The single failure is the existing control-server test's Unix-socket `listen EPERM` under `/tmp`; the command therefore exits nonzero. 205 suites passed, 4 skipped, 1 failed.                               |
| Main renderer: `tools/sidebar-review/unified-shell-test.mjs`       | 26 checks passed, including desktop navigation, saved titles, drafts, settings, history, source preparation, and compact layouts in English/Japanese/Arabic at 800 and 390 px. No uncaught renderer errors.                                      |
| File status renderer: `tools/sidebar-review/file-status-test.mjs`  | 13 checks passed, including semantic statuses, progress, keyboard/hover details, and narrow layout.                                                                                                                                              |
| File chat layout: `tools/sidebar-review/file-chat-sizing-test.mjs` | All 7 surfaces × LTR/RTL × left/right placement passed: 28 variants, 308 geometry checks, 5,050 observed animation frames, 0 runtime errors and 0 overlap/containment violations. Visible header/model controls fit down to a 200 px chat panel. |
| Desktop shell production build: `npm run build -w @nawa/shell`     | Passed, including a final rebuild after the source-selection fixes. Existing chunk-size warnings remain.                                                                                                                                         |
| Browser editor production build: `npm run browser:build:editors`   | All six editor bundles passed. The earlier concurrent build was killed; the final complete sequential retry passed. Existing chunk-size warnings remain.                                                                                         |
| Help language structure: `npm run check:help-langs`                | Passed: 18 topics in all 3 supported help languages.                                                                                                                                                                                             |
| Dependency licenses: `npm run licenses`                            | Passed: all production npm dependency licenses are within the configured allowlist. No dependency versions changed.                                                                                                                              |
| Exact-base patch application                                       | Passed against a fresh checkout of the exact baseline commit. The final patch was applied there and every changed file was compared byte-for-byte with the implementation checkout.                                                              |

Focused tests additionally cover retained settings operations/errors, source selection across collections, cross-window folder removal, context-menu Open without changing Sources, explicit Chat scope changes, keyboard submission eligibility, and live RTL tab docking. These are included in the complete suites above rather than counted a second time.

### Settings window follow-up — 12 December 2026

The final Settings window implementation passed the shell production build and all 30 workspace TypeScript checks, with the shell checked again after the final deep-link and popup changes. The complete final shell run recorded **2,228 passed, 19 skipped, and one failed** across 223 test files (218 passed, 4 skipped, 1 failed). The remaining failure is the same control-server Unix-socket `listen EPERM` described above; the full command exits nonzero. The 26 native-window controller tests and all renderer/IPC Settings regressions are included in the passing count. An additional 21 focused Electron utilities, Sheets, and Slides tests passed for the affected shutdown and IPC behavior.

The permanent unified Chromium review passed all 26 checks against the final implementation, including real Settings popups, seven tabs, retained drafts, guarded close, main-window reload without replacing the Settings popup, and Files/chat/editor continuity. Three additional popup checks verified model deep links, delayed Local file search focus, and opener-message validation. English/Japanese/Arabic compact layouts passed at 800 and 390 px; the dedicated tab-layout pass also covered 1100, 740, and 420 px. No uncaught page errors were observed. The screenshots use synthetic account/provider data.

Repository ESLint completed with zero errors and 20 existing warnings; changed-file formatting, CSS color tokens, workspace boundaries, help-language structure, and dependency-license checks passed. The affected Electron E2E cases were migrated and discovered successfully. Native-controller tests use Electron mocks and browser checks use Chromium fixtures, so actual Windows window management, native authentication, and installer behavior remain part of the acceptance pass below.

The initial combined file-chat browser run suffered a renderer crash while other heavy builds were running. The complete follow-up, run one editor at a time, passed every variant. The final bundle build also passed after the concurrent build was stopped by the environment. No reproduced product failure was hidden by those retries.

The earlier renderer review ran without Cargo and could not exercise native Electron windows. The Windows follow-up above supersedes those build and native test limitations for the listed scenarios. Older tests for retired navigation flows, including the former Search destination, remain outside this set.

## 8. Windows acceptance pass

After applying the patch and building with the project's documented toolchain, exercise these native boundaries once before producing an installer:

1. Open several Docs/Sheets/PDF/Markdown files. Confirm filenames, closing, keyboard tab activation, drag reordering, tearing a tab into another window, and docking back. Repeat a live English-to-Arabic language switch with one and then no document tabs.
2. Resize the main window and the File chat panel on both sides while editing. Confirm the native editor never covers Files or History and that returning from a zero-width panel restores useful bounds. Resize the separate Settings window independently.
3. Check files across folders, open some of them, filter the tree, visit Recent/Starred, and return. Confirm source selection stays explicit, indexing stays in place, and restoring Workspace history uses its recorded folder. Check sources before sending again; history restoration does not reconstruct the previous checked-file set.
4. Send one Workspace request and one General Agent task with configured real providers. Check working-folder display, Tools choices, approval/stop behavior, output artifacts, and full-history export.
5. Open Settings repeatedly and confirm the same window receives focus without changing its selected tab. Follow a model/media settings link and confirm its target tab and subsection open while Files/chat remain in the main window. Edit settings, switch tabs, return, save or discard, and simulate a failed operation. Check the OS close control and application quit while edits or operations are pending, including Keep editing and retry.
6. Run the normal Windows installer build and installed-app smoke check. Verify packaging and real provider sign-in separately.

These checks target the remaining native integration boundary. The implementation and automated renderer verification are complete as recorded above.
