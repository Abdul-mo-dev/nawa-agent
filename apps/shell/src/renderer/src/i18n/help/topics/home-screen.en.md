<!-- Modified for Nawa: desktop navigation, file controls and explicit chat sources. -->

# Chat, files and workspace

The desktop opens on chat. The navigation rail keeps **Chat**, **Files** and **Conversation history** together, with **Settings** and the **User Guide** below. Files opens in an adjacent panel while your conversation or document stays in place; choosing Files again closes that panel. Drag its edge to resize it in a wide window. In a narrow window, it overlays the main area. Settings opens in a separate, resizable window, leaving Files and chat in the main window. Chat returns to your current conversation and keeps its selected mode, draft and running task. Open documents retain their tabs and unsaved changes.

## Start or resume work

- **Chat** returns to the conversation area. Choose **Workspace chat** or **General agent** in the composer. Each mode keeps its own conversation and draft. Use **New chat** to start a separate conversation. When a task is running or needs review, its activity indicator in the rail opens the relevant conversation.
- **Files** displays registered folders, nested folders and documents in one tree. Expand folders to browse, click a document to open it, and check files to choose chat sources. The header contains **Add folder**, **Index selected files**, **Recent** and **Starred**. Removing a registered folder using its row's remove button leaves its files on disk. Recent and Starred replace the tree with their collection lists; select the active shortcut again to return to the tree.
- **Conversation history** opens beside the rail and keeps the current section and document in place. Search saved chats and open **Filters** for the labelled **Mode**, **Status** and **Folder** groups. Each group keeps its own selection. **Reset filters** returns to all modes, active conversations and all folders while retaining your search. Escape closes an open filter menu first, then history; clicking outside history also dismisses it. Reopening a conversation restores its history and model. A folder icon identifies workspace chats.
- **Settings** has seven horizontal tabs: **General**, **Connections**, **AI & Models**, **AI Media & Search**, **Knowledge**, **Integrations** and **About**. Scroll the tab strip when the window is narrow. Choosing Settings again brings the same window to the front and keeps its selected tab; links to particular settings open the relevant tab directly. General groups display, chat, files and privacy preferences. Switching tabs retains unsaved fields, pending setup and scroll position; use each section's save or apply controls when available. Working and unsaved indicators help you find a tab that still needs attention.

Use **Settings → Connections** to connect Google and Microsoft accounts for General Agent's mail, cloud-file and Teams tools. Choose **Read only** or **Read and write** for each service. Creating drafts, sending messages and uploading files require your approval. If **Provider setup** is needed, a developer or administrator completes it once per provider; you can then sign in to each account in your system browser.

## Use the shared chat panel

Choose **Workspace chat** or **General agent** from the mode control above the message field. Switching modes or opening Files and Settings preserves each mode's draft. Workspace chat, General Agent and File Chat share the rounded message field, send and stop controls, and live appearance settings. Choose the model beside the composer. The **+** button opens context actions for choosing workspace files or adding a folder. Source and version controls sit above the draft; General Agent's **Tools** menu groups skills and task options. Controls adapt to narrow panels, and longer rows can scroll.

General Agent uses the opened folder for its next task, or its own chat folder when no directory is open. Browsing another folder does not change the working directory of a task already running. Find background patterns under **Settings → General → Background pattern**.

## Work with files

Choose **Filter files** in the Files header to open a floating field beside the panel. Type part of a filename to narrow the expanded tree or current collection. Press Enter to keep the filter, or Escape while the field is open to clear it. **Sort** and **More actions** are beside the filter button. Use **More actions** to open a file, create a folder, check indexing and table details, or navigate between folders.

Check a folder to select every file in it and its subfolders, including files hidden by a filter. Uncheck it to clear those files. A dash means only some files are checked. Check the remaining files and the folder becomes checked, too. The footer shows the total selected file count. Use **More actions → Clear selection** to clear all checks or cancel a selection in progress.

Choose sources with the row checkboxes, Ctrl/Command-click or Shift-click. Space toggles the focused tree row, and Enter opens it. Browsing folders, switching collections or opening a document keeps the checked sources. A file's context menu offers appropriate actions such as open, copy, cut, paste, rename, duplicate or move to the Recycle Bin. To move files, cut them, open the destination and paste. Restore deleted items using the operating system's trash or Recycle Bin.

Choose **Index selected files** in the Files header to prepare the selected documents for search and supported tables for analysis. The library icon identifies search preparation; the table icon identifies data-analysis preparation. Their state indicates readiness or work still needed. Hover or focus a status icon for details, including progress or errors. **Recent → Remove from list** clears a history entry while keeping the file on disk. Use a file's context menu to star it. In **Starred**, use **Move to group…** or **Remove from group** to organize favorites, and the group filter to find them.

## Create and open documents

The fixed **New document (+)** button beside the document tabs opens a format menu for documents, spreadsheets, presentations, Markdown, HTML and PDF. It remains visible while the tabs scroll. You can also create documents through **File → New**. To create a folder in Files, open its destination folder and choose **More actions → Create folder** or press **Ctrl/Command+Shift+N**. The current folder or default save folder supplies the starting location. Most new documents are written on first save. A new PDF creates a blank file immediately.

Choose **Files → More actions → Open file** or the application menu's **Open** command to use the system file picker. You can open multiple supported files or drop them into the window. Each open document has a tab with a visible filename, making files of the same type distinguishable. Hover over a tab to see its full path. The **Open documents** list provides another way to switch when several tabs are open, and the active document's filename also appears beside **Save** in its editor. Return to the conversation with **Chat** in the rail. Closing the active tab keeps a neighboring document open when one is available.

## Choose the appropriate chat

For a question across files, explicitly check the sources in Files and choose **Workspace chat** in the composer. Opening a document does not add it to that checked selection. Review the sources beside the composer before sending; each request keeps the selection it used. Use the file-selection controls for indexing or table preparation, and review proposed file operations in the conversation.

For an unsaved document or a selection in its editor, use **File Chat** beside the open document. The assistant beside an image or email describes its file preview.

For code, scripts or commands, choose **General agent** in the composer and check its working folder and model. Expand a turn's activity to inspect tool steps and results. A pending request stays above the composer even when the activity is collapsed. Review the command and its arguments, then choose **Allow once** or **Deny**. **Stop task** stops the run. Executed tools use your desktop account's permissions.

## View content inside a reply

Workspace Chat and General Agent can show Mermaid diagrams, styled HTML, tables, images and file cards together in a reply. Use the **Source** icon below a diagram or HTML preview to see how it was made. File cards start expanded. Click the file icon or name to open a supported document in Nawa. Use the arrow to collapse or expand the preview. An image hosted on a website shows its host name and loads when you choose it.
