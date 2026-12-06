<!-- Modified for Nawa: desktop destinations, file controls and chat scope. -->

# Home, workspace folders and chat

The desktop starts on chat, with the Nawa logo at the far left of the window header. A persistent 60px icon rail opens Home, Files or Settings in one adjacent panel, even when a document is open. Selecting another section switches that panel; selecting its active icon closes it. Drag its edge to resize it in a wide window. In a narrow window, it overlays the main area. The documents icon returns to the current Workspace conversation, and Agent returns to the current General Agent conversation or running task. Documents retain their tabs and unsaved changes, and the User Guide is available at the bottom of the rail.

## Start or resume work

- **Home** offers **Open folder**, **New document**, **Open file** and **New agent chat**. Returning users can reopen recent files, starred files and agent conversations. Reopening a conversation restores its history and model; the opened folder supplies the working directory for its next task.
- **Files** displays all registered folders, nested folders and documents in one tree. Expand folders to browse their contents, click a document to open it, and use checkboxes to select sources. The header places Add folder and Index selected files before Recent and Starred. Each registered root has a Remove workspace folder button at the end of its row; removing it leaves the files on disk. Filter files stays visible below the header. Use the tree, breadcrumb buttons, Back, Forward and Up to browse. Recent and Starred switch the same panel to their collection lists; select the active shortcut again to return to the tree.
- **Conversation history** opens a popover beside the rail and keeps the current section and document in place. Search saved chats and open **Filters** for the labelled **Mode**, **Status** and **Folder** groups. Each group keeps its own selection. **Reset filters** returns to all modes, active conversations and all folders while retaining your search. Escape closes an open filter menu first, then history; clicking outside history also dismisses it.
- **Agent** returns directly to the current agent conversation, draft or task. The running or waiting indicator leads to the conversation that needs attention. Use New chat when you want a separate conversation.

## Use the shared chat panel

Choose **Workspace chat** or **General agent** in the composer, or use their rail shortcuts. Both modes keep their own conversation and draft when you switch modes or open a section. Workspace, General Agent and File Chat share the rounded draft area, attachment and send/stop controls, and live appearance settings including Pattern. Model, source/version and optional task controls sit in one compact row above the draft; narrow panels scroll that row. General Agent uses the opened folder for the next task, or its own chat folder when no directory is open. Browsing another folder does not change the working directory of a task already running.

## Work with files

**Filter files** narrows documents in the expanded tree or the current collection by name. Select several rows with checkboxes, Ctrl/Command-click or Shift-click; Space toggles the focused tree row, and Enter opens it. A file's context menu offers appropriate actions such as open, copy, cut, paste, rename, duplicate or move to the Recycle Bin. To move files, cut them, open the destination and paste. Restore deleted items using the operating system's trash or Recycle Bin. Choose **Index selected files** in the Files header to prepare selected documents for search and supported tables for analysis. A library icon marks search-ready documents; hover or focus a status icon for details.

On Home, **Recent** lists files you have opened. **Remove from list** clears a history entry and keeps the file on disk. Use the file context menu to mark favorites. In **Starred**, use **Move to group…** or **Remove from group** to organize favorites, and the group filter to find them.

## Create and open documents

On Home, **New document** opens a blank word-processing document. Use **File → New** or the plus button in the window's tab strip to choose another document format. To create a folder in Files, open its destination folder and press **Ctrl/Command+Shift+N**. The current folder or default save folder supplies the starting location. Most new documents are written on first save. A new PDF creates a blank file immediately.

**Open file** brings up the system file picker. You can open multiple supported files or drop them into the window. Each document has its own compact editor tab. Hover over its tab icon or open the file list to identify it; the active document's filename appears beside **Save** in its editor.

## Choose the appropriate chat

For a question across files, select the sources in the Files panel and choose **Workspace chat** in the composer. Each request keeps the selection it used. Use the selection controls for indexing or table preparation. Review proposed file operations in the conversation.

For an unsaved document or a selection in its editor, use **File Chat** beside the open document. The assistant beside an image or email describes its file preview.

For code, scripts or commands, choose **General agent** in the composer and check its working folder and model. Expand a turn's activity to inspect tool steps and results. A pending request stays above the composer even when the activity is collapsed. Review the command and its arguments, then choose **Allow once** or **Deny**. **Stop task** stops the run. Executed tools use your desktop account's permissions.

## View content inside a reply

Workspace Chat and General Agent can show Mermaid diagrams, styled HTML, tables, images and file cards together in a reply. Use the **Source** icon below a diagram or HTML preview to see how it was made. File cards start expanded. Click the file icon or name to open a supported document in Nawa. Use the arrow to collapse or expand the preview. An image hosted on a website shows its host name and loads when you choose it.
