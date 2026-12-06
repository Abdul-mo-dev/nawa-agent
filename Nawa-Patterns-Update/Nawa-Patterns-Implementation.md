# Nawa — customizable appearance patterns

Date: 2026-12-05  
Implementation commit: `77a703bb9a7e82010ed35f1b0c30cb7fd9ea44e9`  
Branch: `feature/appearance-patterns`  
Git tree: `1e912224356457b70e69f76cac8503b64791d35d`

## Delivered behavior

The appearance feature is implemented in the updated source. Open **Settings → General → Appearance**. The section follows the existing Theme control and provides selectable pattern thumbnails, live preview, intensity and color controls, independent placement controls, and restoration of the recommended defaults.

| Preference | Choices | Default |
| --- | --- | --- |
| Pattern style | Geometric arabesque, Floral arabesque, Minimal lattice, None | Geometric arabesque |
| Intensity | Subtle, Balanced, Strong | Subtle |
| Pattern color | Follow theme, Neutral | Follow theme |
| Empty chat panels | On or off | On |
| Empty directory panels | On or off | On |
| Unused sidebar space | On or off | Off |

Choosing **None** removes the decorative artwork from all three live surfaces. Placement choices remain saved so re-enabling a style restores the chosen locations. Reset restores all recommended values. Every pattern is native SVG; no image-generation service, network request, bitmap download, or new dependency is required at runtime.

## Placement and interaction

General Agent and Workspace Chat both use the same shared chat component, preference store, SVG artwork, styling, and empty-state behavior. Changing a preference immediately updates both mounted chat modes and the directory/sidebar surfaces. The selected mode remains inside the composer; the model picker remains above the composer on the right. This feature does not add navigation tabs or relocate the opened directory panel.

The chat decoration occupies only the upper outer corner of the empty transcript. It becomes invisible when content appears, and is excluded from the composer, messages, tool output and model controls. The empty directory uses a lower outer corner; populated folders, loading screens, errors, starred/recent empty results and search results do not receive this decoration. Small panels suppress decoration when their height is at most 240 pixels or width at most 260 pixels, preserving room for the empty-state copy and actions.

The optional sidebar decoration sits in a flex area after the folder tree. It appears only when that area has at least 160 pixels of free height. The decoration reserves no extra height, does not push rows into scrolling and disappears as folder expansion consumes that space. Folder rows, chevrons, history controls and footer actions remain clear.

The chat transcript's existing background is painted on its scroll container, allowing the decoration to sit behind the content. Artwork is clipped to the corners; the visual check at Strong intensity measured about 28 pixels between the end of the chat ornament and the welcome heading in the tested layout.

## Theme, accessibility and localization

The feature follows Light, Dark and System themes. Theme color uses the current Nawa accent; Neutral uses the theme's muted text color. Opacity values are semantic tokens with light, dark and system-dark definitions. The intensity presets are 0.07/0.11/0.16 in light mode and 0.09/0.14/0.19 in dark mode; directory and sidebar variants reduce these further.

Native radio inputs make pattern cards keyboard selectable. Controls remain focusable while saves are queued, so repeated arrow-key selection continues to work. Labels, legends, the preview, save status, failures and retry are translated into English, Arabic and Japanese. Existing help articles now document the feature in all three languages.

Ornaments have no pointer interaction, keyboard focus or accessibility-tree content. Logical positioning and matching masks mirror their corners in RTL. Reduced-motion mode removes the short opacity transition. Forced-colors mode and print output suppress decorative artwork. No authored document colors or export data are modified.

## Persistence and failure handling

A main-process service owns the `appearancePreferences` entry in the existing `app-settings.json`. It validates every field, merges partial changes without losing unrelated values, and uses the existing atomic write helper. The service updates its cache and broadcasts the new value only after the write succeeds.

The preload exposes typed get, patch and change-subscription methods. The IPC handler checks the trusted shell sender, current application URL and main frame. Unrelated renderer views and child frames cannot change these preferences.

The renderer uses a single external store. It applies optimistic changes immediately, serializes writes, subscribes before reading initial settings and preserves newer broadcasts when an older read or write response arrives. A failed change rolls back without discarding later queued choices. Settings show a localized failure and retry action. Retry includes only failed fields that the user has not since superseded with another choice; an unrelated successful save does not hide a remaining failure.

Saved preferences reload on app startup before initial rendering. This was verified with the persistence service and a renderer reload test using the actual store and a mocked bridge.

## Code organization

| Responsibility | Source location |
| --- | --- |
| Preference contract, defaults, validation and merging | `apps/shell/src/shared/appearance-preferences.ts` |
| Durable storage and trusted IPC registration | `apps/shell/src/main/appearance-preferences.ts`, `appearance-ipc.ts` |
| Typed bridge | `apps/shell/src/shared/home-api.ts`, `apps/shell/src/preload/index.ts` |
| Shared renderer state and serialized saves | `apps/shell/src/renderer/src/appearance/appearance-store.ts` |
| Reusable artwork and decorative surfaces | `PatternArtwork.tsx`, `EmptySpacePattern.tsx`, `appearance.css` in the appearance directory |
| Settings and live preview | `AppearanceSettings.tsx`, `appearance-settings.css` in the same directory |
| Theme definitions | `packages/ui/src/tokens.css` |
| Localized copy and existing help | `apps/shell/src/renderer/src/i18n/appearance/`, `i18n/help/topics/settings-integrations.*.md` |

The change touches 32 source/test/help files. Runtime policies, model execution, conversation storage and resource selection remain owned by their existing services. There is no second pattern implementation for either chat mode.

## Verification

| Check | Result |
| --- | --- |
| Focused feature and existing settings/chat/directory regression suites | **109 passed across 17 files** |
| Architecture tests | **22 passed** |
| Shell TypeScript check | Passed |
| Shell main, preload and renderer production build | Passed |
| ESLint on changed/new TypeScript files | 0 errors; 2 existing ExplorerHome effect-cleanup warnings |
| Theme color, module boundary, English-comment and help-language checks | Passed |
| Formatting and whitespace checks | Passed |
| Headless Electron rendering checks | Passed |
| Three baseline patches | Each checked, applied and reverse-checked successfully |
| Final tree after each patch | Exact match to the implementation tree |
| Full source ZIP | All 4889 files byte-identical to the patched source |

The 17-file focused run includes the new appearance persistence, IPC/preload, store concurrency, settings, settings integration and shared-surface suites, plus existing settings, app-settings, shared-chat, chat-mode and directory tests. These are focused results, not a claim that every suite in the monorepo was rerun for this feature.

The headless Electron harness rendered production React components and CSS with mocked application preferences. It checked theme switching, all styles, intensity/color, sidebar free-space behavior, None/reset, preference restoration after renderer reload, populated panels, forced colors, reduced motion, RTL, a 580-pixel settings layout and keyboard focus during delayed saves. It reported no renderer errors. The original background-layer defect was found and fixed through this rendering check.

**Validation limits:** a packaged Windows installer and the PowerShell helper were not executed in this Linux environment. A fresh dependency installation and live model/provider requests were not required for this appearance change and were not rerun. The production shell build passes with existing dependency annotation/chunk-size warnings. The two reported lint warnings concern unchanged ExplorerHome cleanup logic.

## Files and update routes

- **Nawa-Patterns-Source.zip** contains the complete updated tracked source, including the earlier architecture fixes. Extract it into a new directory for a complete source copy.
- **Nawa-Patterns-Update-Kit.zip** contains three baseline-specific patches, the Windows helper, this report, a manifest with SHA-256 values and validation logs.

The supported patch baselines are:

| Baseline | Commit | Patch |
| --- | --- | --- |
| Previous review-fixes delivery | `ba4d60f5a45735b14454d9d3b6fb9a361e3b315e` | `Nawa-Patterns-From-Review-Fixes.patch` |
| Updated source reviewed earlier | `598f8c45676473a7b74bb4811386784d027a7a37` | `Nawa-Patterns-From-Updated-Source.patch` |
| Original GitHub source | `74a7c59812894f1be25a520909a9279b9e961ec9` | `Nawa-Patterns-Cumulative.patch` |

Apply only the matching patch. The helper uses the exact baseline tree and patch hash, checks for local changes, and runs Git's patch check before applying. It stops on unsupported source instead of forcing hunks. The source ZIP provides an alternative when a local checkout has a different history or overlapping changes.

Use the included README for Windows commands. The repository declares Node.js >=22.19.0 and npm >=10. After updating source, rebuild/relaunch the shell so the new main-process and preload APIs are loaded.

This delivery is a local implementation commit and source package; it has not been pushed to the remote GitHub repository or installed on the user's computer.
