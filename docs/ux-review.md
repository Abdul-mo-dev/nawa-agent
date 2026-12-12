# Nawa UX review and implemented redesign

Reviewed: 12 December 2026. Baseline: `b765c4ac5f9d592fafecfd7765676aaa0a95f14f` (`main`, commit subject “UI”).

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
| Selected sources could become invisible after browsing.                                                                                | Users could not easily tell what the next question would use.                                              | A conditional selection strip shows the count, hidden-selection notice, Chat, selection actions, and Clear.                                                                                                                                    |
| Recent/Starred changed the current task's working-folder input.                                                                        | Browsing history could unexpectedly alter task context.                                                    | The working folder is maintained separately from the current collection and validated against registered roots. Root removal in another window also clears affected checked sources while retaining previously external collection selections. |
| File indexing invoked the chat-selection transition.                                                                                   | A preparation action unexpectedly switched mode/view.                                                      | Indexing captures the requested files and keeps the current view and mode.                                                                                                                                                                     |
| Clock/check/status glyphs did not consistently distinguish readiness from pending work.                                                | Ordinary unprepared files appeared queued, and non-tabular documents showed irrelevant analysis state.     | Library/table glyphs identify the capability; clocks identify actual queued work; spinners and failures retain their specific meanings. Irrelevant table badges are hidden.                                                                    |
| Composer controls appended optional settings after the model picker.                                                                   | The model scrolled away in narrow panels and placement varied by editor.                                   | A shared trailing slot keeps the model visible while contextual controls use the remaining toolbar width.                                                                                                                                      |
| General Agent exposed Skills and Task settings as separate nearby menus.                                                               | Related task choices were scattered.                                                                       | One Tools popover groups skills, reasoning, project instructions, and approval preferences.                                                                                                                                                    |
| Main-chat More repeated rail History and included Hide chat for the central conversation.                                              | Users encountered duplicate navigation and an unclear disappearance action.                                | Removed those items in the main presentation; retained dismissal/history where they serve a separate document or drawer context.                                                                                                               |
| Editor chat headers began with an unlabelled New action; preview had an attachment button that only listed the already-connected file. | Users had to infer the panel's scope and could mistake a read-only list for attachment support.            | Named File chat headers, grouped actions, and removal of the preview's nonfunctional attachment entry.                                                                                                                                         |
| Saved conversation titles were not visible in the main header.                                                                         | The current conversation was hard to identify after restoring history.                                     | The active saved title is rendered in the main header; empty chats keep a mode label.                                                                                                                                                          |
| Settings categories, model setup, integrations, and general preferences had uneven hierarchy.                                          | Frequent preferences were buried among installation/setup material.                                        | General first, six stable categories, grouped General sections, current connections before setup, and collapsed external-assistant instructions.                                                                                               |
| Switching settings categories could lose integration state; asynchronous failures did not always remain actionable.                    | Users could lose progress or miss a failure after moving away.                                             | Retained visited integration state, per-category scroll positions, busy/unsaved/attention indicators, close protection, and retryable failures.                                                                                                |
| Menu focus restoration could override an action's new focus destination; some menus remained open after Tab.                           | Keyboard navigation jumped unexpectedly or left stale popups.                                              | Shared focus-safe dismissal, Tab-out behavior, controlled trigger state, and popup toggle regressions.                                                                                                                                         |
| Read-only composer Enter and empty queued drafts bypassed visual send restrictions.                                                    | Keyboard behavior did not match the disabled controls.                                                     | Send/queue eligibility now checks read-only, empty, busy, and disabled conditions consistently.                                                                                                                                                |
| Docking geometry cached the initial reading direction.                                                                                 | Switching to Arabic could choose the wrong insertion edge with few/no visible documents.                   | Docking uses the current direction and a zero-width internal Home slot; geometry regressions cover these cases.                                                                                                                                |

These changes prioritize predictable actions over decorative restyling. Existing patterns, theme choices, document-specific editor ribbons, task activity, and result rendering remain available.

## 2. Navigation and control ownership

| Location           | Responsibility                             | Main controls                                                                        |
| ------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------ |
| Window header      | Open documents and application commands    | Visible document names, fixed New document, Open documents, application menu         |
| Main rail          | Global destinations                        | Chat, Files, Conversation history; Settings and Help below                           |
| Adjacent panel     | One auxiliary section at a time            | Files or Settings; resizable on wider windows, overlay in compact windows            |
| History popover    | Find and restore conversations             | Search and the existing categorized Mode/Status/Folder filter                        |
| Main chat header   | Current conversation                       | Saved title or empty-mode label, New chat, applicable conversation actions           |
| Composer           | The next request                           | Mode, sources/resources, Tools when applicable, fixed model, message and attachments |
| Files header       | Folder registration and source preparation | Add folder, Index selected files, Recent, Starred                                    |
| Files filter row   | Find and arrange the current files         | Name filter, Sort, More                                                              |
| Selection strip    | Actions on explicit checked items          | Count, hidden-selection notice, Chat, selection menu, Clear                          |
| Document assistant | The open document and its editing context  | File chat title, new/history/options/collapse, same model placement                  |

The native application menu and keyboard shortcuts remain useful alternate access paths. Contextual links that open the relevant Settings category also remain. The removed duplication is the competing on-screen navigation and configuration surfaces that obscured which control owned the task.

The activity indicator is conditional: it points to a run or approval requiring attention. It is not another permanent chat-mode destination.

## 3. User journeys after the change

### Ask about workspace files

Open Files, add a folder if needed, and check the desired files. Click a filename to inspect it without changing those checks. Use Index selected files if preparation is needed. Choose Workspace Chat in the composer and review the source control before sending. Filtering filenames or browsing Recent and Starred retains the checked sources; the selection strip indicates selections outside the visible list.

### Run a general task

Return with Chat, choose General Agent in the composer, and confirm the working folder and model. Tools contains skills and execution preferences. A task can still run without an opened workspace folder. Opening another collection does not silently clear the remembered working folder, and changing the folder during a running task does not rewrite that task's recorded execution context. A restored Agent draft may retain its saved resources and folder; use “Use current context” when the interface identifies saved context and you want the current selection instead. Existing tool approvals and activity details remain in the conversation.

### Edit a document

Open the document from Files or Open file. Its tab shows its name, and the editor continues to show the filename near Save. Open File chat to work on that document and its editor selection. Chat in the rail returns to the main conversation without replacing its mode or creating a new conversation. The New document action stays reachable even with many tabs.

### Resume a previous conversation

Open Conversation history from the rail. Search and filter in the existing popover, then restore the desired conversation. The central header identifies it by title. New chat remains an explicit conversation action. Restoring Workspace history may change the working folder and clear the current checks when that folder changes. It does not reconstruct a previous checked-file selection: review the Sources control before sending the next request. Existing messages keep their recorded request scope. Ordinary browsing does not perform that history-restoration reset.

### Change configuration

Open Settings. In the narrow adjacent panel, choose a category from the labeled selector; the full-width settings presentation retains category navigation. General groups Display, Chat, Files, and Privacy. AI & Models prioritizes configured connections, with setup next to its related model controls. Returning to a category restores its scroll position. Unsaved edits, in-progress operations, and errors remain visible through category/footer indicators.

## 4. Settings hierarchy

| Category          | Contents                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------- |
| General           | Language, display and theme, background pattern, chat preferences, file defaults, privacy |
| AI & Models       | Chat and embedding models, remote API connections, local models and runtimes              |
| AI Media & Search | Web search, image, video, and file-search providers                                       |
| Knowledge         | Indexing and table-analysis preferences                                                   |
| Integrations      | Agent MCP tools, optional MyAgent server, external-assistant skill/MCP setup              |
| About             | Version and updates                                                                       |

General settings that previously saved automatically retain that behavior. Explicit-save forms retain their save/discard lifecycle. Category changes do not claim a draft was saved. Busy integration operations block unsafe dismissal and failures offer a retry. Existing category IDs are preserved so model-settings shortcuts and saved preferences keep working.

## 5. Responsive, language, and keyboard behavior

The implementation uses the same actual React components for desktop and narrow-layout checks. Files/Settings occupy one side region rather than creating another main navigation hierarchy. The fixed model slot is shared by both primary chat modes, the six editor assistants, and preview. Long contextual labels can use the remaining toolbar space without pushing the model away.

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
| Main conversation and Tools        | `chat/UniversalChatPanel.tsx`, `WorkspaceChat.tsx`, `general-agent/GeneralAgentChat.tsx`, `AgentTaskOptions.tsx`, `explorer/WorkspaceControlPanel.tsx` |
| Shared composer and popup behavior | `packages/ui/src/AiComposer.tsx`, `chat-panel.css`, `AnchoredMenu.tsx`, `ChatComposerMenu.tsx`, `ChatOptionsMenu.tsx`, `chat-skills.tsx`               |
| Document/preview assistants        | `apps/{docs,sheets,slides,pdf,markdown,html}/src/renderer/ai/`, `apps/shell/src/renderer/src/PreviewAssistant.tsx`                                     |
| Renderer checks                    | `tools/sidebar-review/unified-shell-test.mjs`, `file-status-test.mjs`, `file-chat-sizing-test.mjs`                                                     |

No dependencies or lockfiles were changed. The removed Home component is not kept as a hidden competing product surface. The internal native Home tab remains an implementation detail because existing window, editor, and chat APIs use it. Legacy saved Home/Search/History destinations resolve to the central chat instead of producing a blank section.

The browser service in `apps/browser` has its own workspace shell. This desktop rail redesign does not replace that shell. Changes in shared editor assistants are included when those editor bundles are built for the browser service.

## 7. Verification and practical limits

Validation results are recorded below after the final integrated checks. Browser fixtures use the production React components and editor styles with synthetic desktop API responses. They verify renderer interactions and measured layout; they do not substitute for Windows Electron, live provider, filesystem permission, or installer tests.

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

The initial combined file-chat browser run suffered a renderer crash while other heavy builds were running. The complete follow-up, run one editor at a time, passed every variant. The final bundle build also passed after the concurrent build was stopped by the environment. No reproduced product failure was hidden by those retries.

The native Electron specs affected by the navigation change were updated and their Playwright discovery was checked, but the tests were not executed in Electron. The older E2E corpus also contains pre-existing drift: retired Search/Chat-context flows and old `.ex-navigation`/Agent-dialog selectors in `home-search`, `workspace-main-layout`, `preview-tabs`, `language-switch-layout`, `reliability`, and `chat-inline-response`. Those older specs are not evidence of a successful native release gate.

The repository-wide `npm test` gate includes native spreadsheet tests and has not been certified here. The attempted `npm run build:all` built Docs and then stopped at the Sheets sidecar because `cargo` was unavailable. No installer was built.

The full native build requires Rust/Cargo and the platform toolchain. The current environment lacks Cargo. A control-server test also attempts to create a Unix socket under `/tmp`, where this environment returns `EPERM`. These are reported separately from renderer/test assertions; neither is presented as a successful native release test.

## 8. Windows acceptance pass

After applying the patch and building with the project's documented toolchain, exercise these native boundaries once before producing an installer:

1. Open several Docs/Sheets/PDF/Markdown files. Confirm filenames, closing, keyboard tab activation, drag reordering, tearing a tab into another window, and docking back. Repeat a live English-to-Arabic language switch with one and then no document tabs.
2. Resize the window and the File chat panel on both sides while editing. Confirm the native editor never covers Files, Settings, or History and that returning from a zero-width panel restores useful bounds.
3. Check files across folders, open some of them, filter the tree, visit Recent/Starred, and return. Confirm source selection stays explicit, indexing stays in place, and restoring Workspace history uses its recorded folder. Check sources before sending again; history restoration does not reconstruct the previous checked-file set.
4. Send one Workspace request and one General Agent task with configured real providers. Check working-folder display, Tools choices, approval/stop behavior, output artifacts, and full-history export.
5. Edit model settings, switch categories, return, save or discard, and simulate a failed provider/integration operation. Confirm the pending/error state remains visible and retry works.
6. Run the normal Windows installer build and installed-app smoke check. This review does not assert that packaging, native focus transfer, or real provider credentials were exercised in the Linux renderer environment.

These checks target the remaining native integration boundary. The implementation and automated renderer verification are complete as recorded above.
