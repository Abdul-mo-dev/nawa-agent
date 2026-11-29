# Sidebar regression checks

Run from the repository root:

```sh
node tools/sidebar-review/test.mjs
node tools/sidebar-review/file-status-test.mjs
node tools/sidebar-review/layout-test.mjs
node tools/sidebar-review/settings-panel-test.mjs
node tools/sidebar-review/employee-count-test.mjs
```

Requires the installed workspace dependencies and Playwright Chromium. The sidebar, file-status and layout checks bundle the real components with esbuild and serve the fixture on an isolated local HTTP server. This handles CommonJS dependencies the same way as the desktop bundle and avoids dependence on Vite's development cache. Checks use synthetic desktop API responses; they do not read user files, write application settings, or call model providers.

The settings-panel check covers Settings inside the file editing panel, workspace navigation, retained drafts, unsaved-change protection, chat focus restoration, and compact English/light and Arabic/dark layouts. Screenshots are written to `.task/settings-panel-review/`. `e2e/settings-panel.spec.ts` additionally checks native editor visibility and the editor's model-settings shortcut in Electron.

The layout check renders the full Explorer workspace and chat. It covers the top icon navigation, collapsed navigation, search expansion, selection, sorting, folder shortcuts, chat shortcut isolation, history in the header, context selection, multiline composer growth, model selection, history/settings focus restoration, both dock sides, 300px and expanded chat, narrow windows, and Arabic/dark mode. Screenshots and measured bounds are written to `.task/workspace-layout-review/`.

The sidebar checks use the current Knowledge → AI & Models → Configure chat flow. Conversation-history actions use the current Trash label. Activity and employee-count checks use the same isolated bundle server as the layout checks.

Screenshots are written to `.task/sidebar-review/`. The checks cover chat header action placement, the direct Index action calling embeddings and table preparation for the same selected scope, chat options opening main Settings on Knowledge, model selection, collapsed advanced controls, narrow windows and drawers, English/light and Arabic/dark, focus restoration, history recovery, settings errors, preservation of drafts, model save conflicts, and table review from the file panel.

This is renderer regression coverage. Electron IPC and worker behavior are covered by the shell tests; live model/embedding services and assistive technology still require separate integration/manual checks.

The employee-count check reproduces “how may employee in employee-data.xlsx” with 23 selected files and a Ready dataset. It checks schema delivery before the first model call, analytical tool availability, native querying without reimporting, correction of a premature column question, and removal of that rejected draft from the visible chat.

The file status checks render the main Explorer table alongside chat and verify search/analysis icons, queued files, measured embedding progress, hover and focus details, the simplified chat, optional settings, and narrow layouts. Screenshots are written to `.task/file-status-review/`.
