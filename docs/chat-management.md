# Conversation management

The workspace and six editor panels share message actions, turn boundaries, export helpers, and queue controls. Editor panels use `useEditorConversations` with adapters for their existing send functions and agent loops. The workspace retains its evidence-aware SQLite history adapter.

Selecting a folder in the sidebar opens Workspace Chat beside its contents. The highlighted row marks the current location. Back, Forward and Up restore the destination folder’s last active conversation and draft. If that conversation is unavailable, Nawa opens the most recent active chat in the folder or starts a new one. Each tab remembers checked files separately for each location. Checking or clearing files changes the chat’s sources without moving the highlight.

Recent and Starred hide the previous folder’s chat. You can open a separate chat for selected files there. Closing a workspace tab removes its panel and leaves saved conversations in history.

The history button in Workspace Chat opens conversations for the current folder. Use the folder filter to broaden that view. **Conversations** below **Starred** opens history across folders and agents. Use the search icon to show the search box. Resetting filters keeps the search text. Escape closes the filters first, then history. Editor history stays with its document.

## Behavior

- Send appends a question and its response. A turn includes the question, response segments, and tool receipts.
- Questions keep their actions below the bubble. Only the final visible assistant segment in each exchange shows answer actions, after the reply finishes; intermediate text and tool segments do not add action rows.
- The toolbar above the message field groups **+**, **Skills** when supported, and the model picker. Select a model to see its supported reasoning levels. Choose **Model default** to follow the saved profile. Models without configured reasoning levels apply immediately. Send or Stop stays in the message field. Use **+** to attach files where supported or to manage the current sources. Removing a chip detaches that source from the chat and leaves the file intact. Workspace Chat keeps its primary folder.
- Use the header **More** menu to rename, star, archive or trash a saved conversation. Stars use the pinned history list. Conversation versions and file changes appear here when available. Agent chats also offer **Agent settings** and **Recent tasks**.
- The workspace ribbon provides indexing, table preparation and **Prepare & export** for selected tables. The document Review ribbon includes a separate toggle for tracking AI edits.
- File Chat captures the selected model profile's loop limits per request. Local profiles use the same 24-turn and compact-history policy as Workspace, while cloud profiles use the 60-turn policy. New requests capture the current model selection; an active request retains its captured loop limits.
- Chat backgrounds follow the main Nawa application background in light, dark, and system themes. Every editor and image/email preview has a draggable inner edge; widths are remembered and constrained to leave room for the file.
- Answered questions show Copy and Edit. Branch and Delete stay with the final answer; unanswered questions retain these recovery actions.
- Edit and resend saves the original continuation and starts a new version before the edited question. Abandoned replies never enter the new model context.
- Retry preserves the failed attempt as a version and displays one copy of the retried question. Attachments and recorded scope travel with the question.
- Regenerate creates an alternative explanation. The agent core advertises no tools and rejects unsolicited tool calls during regeneration. Retrying an editor turn with tool activity also uses explanation mode to avoid repeating completed edits.
- Branch copies history through the selected exchange into an independent chat, with a link to its source. Keeping answer segments and tool receipts together prevents incomplete turns. Branches use the current files; they do not rewind document contents.
- Delete from here removes the selected exchange and its continuation from the active path. Undo chat change and the version selector recover it. File undo controls remain separate.
- Committed file changes have a separate receipt ledger. Editing or deleting chat turns preserves these factual outcomes without restoring abandoned replies into model context. The File changes disclosure lets users inspect them.
- New chat opens an empty composer and preserves the previous chat and its draft. Editor drafts include the selected model, skills and file-attachment descriptors; returning to the chat restores them together. New editor chats inherit the model but start without text, skills or staged files. History supports search, rename, archive, Trash, restore, and export. Permanent deletion is available from Trash and requires confirmation.
- Archived conversations remain readable and exportable. Restore a conversation before editing its draft, sending a request, or changing its message history. Browsing archived history preserves its saved draft.
- Markdown exports the active path. JSON also includes saved conversation versions.
- Enter sends; Shift+Enter inserts a line. During a response, Enter queues a question. Queued questions can be edited, reordered, removed, paused, and resumed. Stop, errors, and incomplete responses pause the queue. A conversation switch clears its unsent queue; queues remain in memory.

The six editors share `ChatToolActivity` for compact tool progress and `AiComposer` for input behavior. Activity starts collapsed; streaming and completion preserve the user's expansion choice. Each editor retains its own native result previews, document actions and undo behavior. Slides uses the same composer resize behavior while preserving its deck-undo and attachment controls. Enter and Escape respect IME composition.

General Agent uses its own task lifecycle and history adapter. While a task runs, typing creates a saved draft; Enter does not queue it, and the composer explains when it can be sent. Preparation can be cancelled before submission, and failed or interrupted tasks offer **Edit and retry** for explicit review. General Agent's complete draft, captured working context and accepted task settings are described in the [General Agent guide](general-agent.md).

## Finding earlier work

Ask “Which file did we create last week?” or “Find the total in the earlier tool result without running it again.” Nawa supplies a short list of recent references with the request. When the model needs more detail it can look up saved records by ID. Retrieved text is historical data. It cannot grant permission to read a file or repeat an action.

| Task                                 | Tools                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------- |
| Find a message or review an exchange | `search_conversation`, `get_conversation_turn`, `get_conversation_summary` |
| Locate a recorded output or edit     | `list_artifacts`, `get_artifact`                                           |
| Find an earlier file selection       | `list_attachments` and the host's authorized file reader                   |
| Inspect a saved tool response        | `search_tool_results`, `get_tool_result`                                   |

Lists and summaries return up to eight records or turns. Longer text is available in pages of up to 4,000 characters. Follow `nextOffset` and, for exchanges, `nextIndex`. Summaries use saved excerpts and references. They do not require a separate model call. Previously omitted content cannot be recovered from a clipped receipt.

- Workspace Chat uses the active version and matching selection. It rechecks source evidence before returning prior answers and tool results. Committed changes remain discoverable through the file action ledger. Preview chat requires a matching source snapshot. New completed turns save up to 32 tool results, 16,000 characters per result and 64,000 characters in total, subject to the existing conversation size limit.
- Editors use the active conversation and version, including saved tool previews and document edit summaries. To read an earlier attachment, select it again if needed. Editors with attachment support use the current attachment index. Workspace uses `read_file`. An earlier selection does not reopen access.
- [General Agent](general-agent.md#finding-earlier-work) also supports approved searches across other General Agent chats and local search by meaning.

## Scrolling and streaming

Workspace Chat, General Agent, Docs, Sheets, Slides, PDF, Markdown and HTML use the same `useChatScroll` controller from `@nawa/ui`. A growing answer follows the bottom while the reader remains there. Scrolling into older content pauses following and shows **Jump to latest**. Images, previews and expanded activity can grow after the text arrives; observing both the viewport and transcript handles those delayed changes.

Expanding a disclosure with the pointer or keyboard preserves the reading position. Loading older messages preserves the visible anchor. Hiding a panel, including an editor that removes its transcript DOM while collapsed, retains the reading position when it returns. Selecting another conversation or version resets the view to that conversation's latest content. Editor save revisions do not reset it.

Workspace message actions use stable callbacks and a single pass over turn boundaries. The remote snapshot adapter compares complete message data and reuses only unchanged entries, so a cloned IPC response does not force every settled answer to render again. Changes to citations, activity, request outcomes or other metadata still invalidate the affected row. The active answer keeps rendering as its text changes, and normal DOM selection, inline editing and message controls remain available.

## Persistence and recovery

Workspace history migrates existing databases to schema 4. Saved versions retain their parent version and source question. Conversation deletion moves records into Trash; permanent deletion removes messages, saved versions, and source fingerprints while retaining a tombstone against stale saves.

Desktop editors store the conversation library beside the existing project chat as `<chat-id>.jsonl.session.json`. Writes are atomic and revision-checked. The JSONL file mirrors the active path for existing project timelines; the managed library owns alternative paths and chats. Unsaved chat libraries follow their first save to a file. Existing JSONL transcripts are imported when no managed history exists.

The local browser journal records draft and draft-context changes after each committed editor render once the conversation library has been initialized. Initial library creation and settled transcript checkpoints use a 500 ms debounce, and in-progress replies are checkpointed every 750 ms. Changes since the most recent checkpoint may be lost if the process closes unexpectedly. Native checkpoints run serially, and newer durable history can restore a missing journal. Save failures remain visible with a retry control. Browser-hosted editors use the journal without desktop storage.

Editor draft metadata stores references only: model and skill IDs and bounded attachment descriptors. It does not store model credentials, attachment bytes or rendered previews. Legacy libraries without this metadata remain compatible. Attachment and skill availability are still checked by the existing send paths.

Storage is bounded: up to 100 chats or versions per managed library, 4 Mi characters in an editor journal, 8 MiB in an editor's durable library, and 32 Mi characters of workspace version snapshots. Capacity errors preserve the visible conversation and offer export rather than silently discarding older versions.

## Verification

Regression coverage exercises earlier-message edits, model-context boundaries, answer-only regeneration including unsolicited tool calls, branch independence, recoverable deletion, Trash and archive, stale writers, native recovery, save-as migration, inline editing, and Stop during asynchronous request preparation. Shared scroll tests cover delayed resize, deliberate scrolling, keyboard expansion, history prepending, panel recreation and conversation changes. Render-count tests check cloned streaming snapshots, composer updates, live citations, disabled controls and current action handlers.

React render profiling can quantify repeated component work, but a DOM simulation does not measure native Windows layout, painting, input latency or frame rate. Desktop acceptance and installer migration require the Windows validation instructions in [test-files/windows-installer](../test-files/windows-installer/README.md).
