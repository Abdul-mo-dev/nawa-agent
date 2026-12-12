# Tabs and window management

Every open file shares one window; the tab strip at the top switches between them, browser-style.

## Basics

- **Switch**: click a named tab. Arrow keys move between focused tabs; the mouse wheel scrolls the strip.
- **Close**: the × on the tab, or ⌘W/ctrl+W. Unsaved changes ask first.
- **New**: the fixed **New document (+)** button beside the tabs opens the format menu and remains visible while the strip scrolls.
- **Activation is immediate**: pressing a tab switches as soon as it is pressed, without waiting for the click to finish.

## Rename: double-click a tab

**Double-click any file tab** and the title turns into an inline input: Enter commits, Escape cancels, blur commits; the Enter that confirms an IME candidate is not mistaken for a commit. The rename goes through the same safety checks as the Files panel's rename (illegal characters, name conflicts), renames the file on disk and refreshes the recents list.

## Drag to reorder

Hold and drag a tab sideways to reorder; neighbours slide aside live and the order settles on release. A 4-pixel dead zone keeps plain clicks from wiggling tabs.

## Context menu

Right-click a tab for **Open in New Window** — offered on every document tab that can be torn off — and **Close**, greyed out on a tab that cannot be closed. Both follow the app language.

## Tear off into a window

**Drag a tab out of the strip** (or use Open in new window) and it becomes its own window carrying the live document; drag it back to dock it into the strip again. A detached window is a full peer — keep editing and saving there.

## The all-tabs list

With several tabs open, **Open documents** beside the tab strip opens their full list. This native menu remains available even when tabs overflow; use the arrow keys to choose a document.

## The toolbar row inside every editor

Each editor tab has a toolbar row at the top (exact layout varies a little per editor):

- **Save** (⌘S/ctrl+S) and **Save As**.
- **Undo / Redo**: multi-level; each editor keeps its own history.
- **Find** (ctrl+F): opens that editor's find panel.
- **AutoSave** toggle: when on, changes are written to disk on a timer; when off, only manual saves write (the unsaved marker on the tab/title reminds you).

## Return to chat

Use **Chat** in the navigation rail or File ▸ **Back to chat**. The document strip contains open documents and Help; it does not duplicate Chat. The New document button remains visible when the strip scrolls.
