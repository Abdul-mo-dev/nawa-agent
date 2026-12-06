# Sidebar regression checks

Run from the repository root:

```sh
node tools/sidebar-review/test.mjs
node tools/sidebar-review/file-status-test.mjs
node tools/sidebar-review/unified-shell-test.mjs
node tools/sidebar-review/employee-count-test.mjs
node tools/sidebar-review/file-chat-sizing-test.mjs
```

Requires the installed workspace dependencies and Playwright Chromium. The sidebar, file-status and layout checks bundle the real components with esbuild and serve the fixture on an isolated local HTTP server. This handles CommonJS dependencies the same way as the desktop bundle and avoids dependence on Vite's development cache. Checks use synthetic desktop API responses; they do not read user files, write application settings, or call model providers.

The unified shell check renders the real window tab bar, Explorer and conversation. It covers the Nawa logo at the physical left of the header in LTR and RTL, the rail's documents glyph for Workspace chat, persistent 60px navigation, adjacent Home/Files/Settings sections, and Agent/Workspace shortcuts with retained drafts. Files uses one multi-root document tree with checkboxes, context actions, filtering and keyboard shortcuts. The check verifies Add/Index/Recent/Starred header order, no Files New button, collection views replacing the tree, per-root removal without filesystem deletion, and indexing scoped to selected documents even when the breadcrumb points elsewhere. Cross-root selections cannot broaden an indexing request.

History remains a separate popover that preserves the main panel's bounds. It has one menu with Mode, Status, and Folder filters, combined reset, and nested Escape/focus behavior. Settings drafts, discard protection, restored Settings, model-test lifecycle, and width clamping remain covered. English/light and Arabic/dark checks cover compact overlays, rail adjacency, readable Settings navigation, and native editor layout measurements. The fixture captures the real renderer layout bridge; it does not create Electron `WebContentsView` instances. `e2e/settings-panel.spec.ts` checks native editor visibility, bounds, filename placement beside Save, and the editor's model-settings shortcut in Electron.

Screenshots and measured bounds are written to `.task/unified-shell-review/`. The old `layout-test.mjs` and `settings-panel-test.mjs` commands remain compatible aliases of this one maintained suite; run the unified command once instead of all three. To use an existing Chromium installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable path.

The sidebar checks use the current Knowledge → AI & Models → Configure chat flow. Conversation-history actions use the current Trash label. Activity and employee-count checks use the same isolated bundle server as the layout checks.

Screenshots are written to `.task/sidebar-review/`. The checks cover chat header action placement, the direct Index action calling embeddings and table preparation for the same selected scope, chat options opening main Settings on Knowledge, model selection, collapsed advanced controls, narrow windows and drawers, English/light and Arabic/dark, focus restoration, history recovery, settings errors, preservation of drafts, model save conflicts, and table review from the file panel.

This is renderer regression coverage. Electron IPC and worker behavior are covered by the shell tests; live model/embedding services and assistive technology still require separate integration/manual checks.

The employee-count check reproduces “how may employee in employee-data.xlsx” with 23 selected files and a Ready dataset. It checks schema delivery before the first model call, analytical tool availability, native querying without reimporting, correction of a premature column question, and removal of that rejected draft from the visible chat.

The file status checks render the Explorer collection table alongside chat and verify the library glyph for indexed search, the separate check glyph for analysis readiness, queued files, measured embedding progress, hover and focus details, the simplified chat, optional settings, and narrow layouts. Screenshots are written to `.task/file-status-review/`.

The file-chat sizing check uses the shared production chat and resizer with each native editor's actual stylesheet, the real Markdown Outline/Backlinks/Tags panes, and the real FilePreview/PreviewAssistant components. It covers four combinations of LTR/RTL and saved panel side, independent host resizing, zero available width, window restoration, dragging to the limit, keyboard resizing and persisted preferences. Results are written to `.task/file-chat-sizing/results.json`. These are browser layout checks with native styles and shared controls; they do not run the complete Electron document engines. To use an existing browser:

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium node tools/sidebar-review/file-chat-sizing-test.mjs
```
