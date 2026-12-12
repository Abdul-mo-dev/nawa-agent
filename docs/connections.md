# Connected accounts

Nawa desktop can connect Google and Microsoft accounts under **Settings → Connections**. General Agent uses dedicated tools to read mail, attachments, cloud files and Teams conversations, and to create drafts, send messages or upload small files after approval. Multiple accounts are supported, with separate service choices for each account.

This guide is the entry point for account setup, capabilities, permissions and implementation details. MCP servers and external-assistant setup remain under **Settings → Integrations**; they are independent of these built-in account connections.

## Connect and use an account

1. Open **Settings → Connections**. If the provider says **Provider setup needed**, a developer or administrator first completes the one-time setup below.
2. Choose Google or Microsoft, then set each service to **Not connected**, **Read only** or **Read and write**. New connections start with read-only choices. Choose only the services you want the agent to use.
3. Choose **Connect Google** or **Connect Microsoft**. Complete sign-in and consent in the system browser. Passwords are entered on the provider's page, not in Nawa. You can cancel from Nawa while sign-in is pending.
4. Check the connected account card. It shows the services actually granted. If consent was partial, a selected write service can appear as read-only or be absent.
5. Choose **General agent** in the chat composer. Name the account when more than one is connected. The agent can list available account identities and their access, then request the relevant tool.
6. Review the approval before allowing the operation. For a send, review the account, recipients or Teams destination, and complete message. Creating a mail draft and uploading or replacing a cloud file are also writes.

**Manage access** changes an account's selected services through another browser consent flow. **Reconnect** retains the currently saved choices and requires the same account identity. Adding an account that is already connected does not silently replace its access. **Disconnect** removes its local credentials and stops subsequent account operations; it does not revoke consent at Google or Microsoft and does not erase conversation history or files already downloaded.

Read results become part of the agent's tool context and can be sent to the selected AI provider. Use a local model when you want model processing to remain local. Account operations still contact Google or Microsoft. See [Privacy](../PRIVACY.md).

Examples:

- “Using my work Outlook account, find the last five messages from this supplier and summarize their PDF attachments.”
- “Find the quarterly budget in my Google Drive and compare the figures with this local spreadsheet.”
- “Create a Gmail draft to alex@example.com with this summary. Keep it as a draft.”
- “Read the recent messages in the Operations Teams channel and list the open questions.”
- “Send this exact message to the Teams chat we just selected.”

The built-in connection tools are available in **desktop General Agent**. Workspace Chat and editor assistants retain their existing local-source tools. Cloud accounts do not automatically become workspace folders or knowledge indexes. Downloaded files can be inspected with the agent's existing document tools, and can be copied into a workspace through an approved file operation when needed. The standalone browser workspace does not expose this desktop OAuth bridge.

## Supported services

| Service      | Read access                                                                                            | Read and write access                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Gmail        | Search messages, read headers/body and attachment metadata, download attachments                       | Create mail drafts and send new plain-text emails, with small attachments |
| Google Drive | Search/list files and folders, read metadata, download files, export supported Google-native documents | Create a file or replace an existing file's contents                      |
| Outlook      | Search/list mail, read bodies and attachment metadata, download file attachments                       | Create mail drafts and send new plain-text emails, with small attachments |
| OneDrive     | Search/list the signed-in user's drive, read metadata, download files                                  | Create a file or replace an existing file's contents                      |
| Teams        | List chats, joined teams and channels; read chat/channel messages and channel replies                  | Send chat/channel messages and channel replies                            |

Teams uses delegated Microsoft Graph permissions for **work or school accounts**. Personal Microsoft accounts can use Outlook and OneDrive where supported by the account and app registration; Teams personal accounts are not supported by these Graph message APIs. Tenant policy can require an administrator's approval, particularly for channel-message reads. See [Teams send-message permissions](https://learn.microsoft.com/en-us/graph/api/channel-post-messages?view=graph-rest-1.0) and [Microsoft Graph permissions](https://learn.microsoft.com/en-us/graph/permissions-reference).

This implementation does not include calendar operations, mailbox deletion, message moving/marking, replying within email threads, sending existing saved drafts, Teams meetings/calls or creating Teams chats. Teams attachment links are returned as message metadata; there is no general arbitrary-URL attachment fetcher. It does not add background mailbox synchronization, webhooks, autonomous scheduled sends, organization-wide SharePoint discovery, shared-mailbox delegation or cloud folder mounting. Other services can still be integrated through MCP.

### Files, attachments and bounds

- Regular cloud files and downloaded mail attachments are capped at **25 MiB**. Attachment metadata is checked first where available; streamed responses are bounded as well.
- Google Docs, Sheets and Slides default to DOCX, XLSX and PPTX export. Supported alternatives are exposed explicitly by the tool. Google imposes a **10 MB limit on `files.export`**. CSV export contains the first sheet only; use XLSX when all sheets are needed. See [Google export limits](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export) and [export formats](https://developers.google.com/workspace/drive/api/guides/ref-export-formats).
- Downloaded files are saved in a private conversation-owned directory with a randomized filename. A supported document parser returns a preview of up to **24,000 characters**. Extraction can omit layout, images and other content; this step performs no OCR and does not establish that every part of the file was read.
- Searches and lists return at most **50 items per page**. Continuation tokens are opaque, expire after one hour, and are bound to the operation/query and account. They are local to the running app process.
- A tool result is limited to **64,000 characters**, with an explicit truncation marker and instructions to narrow the query or page when necessary.
- The adapter accepts up to five outgoing email attachments, with **2 MiB combined** decoded bytes, and up to **5 MiB** decoded file-upload content. The agent's existing **256,000-character limit for the complete reviewed JSON input is stricter in practice**. Attachments/uploads are inline UTF-8 or standard base64, so these tools are for small content; they do not stream arbitrary local files or provide resumable uploads.
- File updates require the existing filename and an exact file ID. Renaming and moving are unsupported. New OneDrive files use conflict behavior `fail` to avoid overwriting an existing filename by accident.
- Outlook `sendMail` success means the API **accepted** the request, not that a recipient received it. The receipt states that distinction. A failed or interrupted remote write can have an uncertain outcome; inspect the destination before asking to retry. See [Outlook sendMail response semantics](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0).

## One-time Google setup

Use your own Google Cloud project and OAuth application registration. This repository contains no preconfigured production client ID or account credentials.

1. In Google Cloud, select/create the project and enable **Gmail API** and **Google Drive API** for the services you intend to offer.
2. Configure the OAuth consent screen, audience, app/support information and required data-access scopes. For an external app in testing, add the intended Google accounts as test users.
3. Create an OAuth client with application type **Desktop app**. Do not use a Web application client for this implementation.
4. In Nawa, open **Settings → Connections → Provider setup**, enter the public Google client ID and save. If the downloaded Desktop client configuration includes a client secret required by that registration, enter it in the optional password field. A saved secret is not shown again; leaving the field unchanged preserves it for the same client ID. Changing the client ID clears the old secret unless you explicitly supply a replacement. **Remove the saved client secret** removes it explicitly.
5. Connect a Google account and grant the selected services.

Nawa opens Google's authorization page in the system browser and uses a temporary `http://127.0.0.1:<available-port>/` callback, a random state value, and S256 PKCE. A Desktop client supports this loopback flow without manually registering each ephemeral port. Desktop applications are public clients; a bundled Desktop client secret is not a server-side confidential credential. See [Google desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app).

The implementation requests `openid`, `email` and `profile` to identify the authorized account, plus the selected service scopes below. Google installed apps do not support incremental authorization, so Manage access requests the complete new selection. The account card and broker still enforce the services selected in Nawa even when Google retains previous consent.

Gmail reading/drafting scopes and broad Drive access include **restricted scopes**. Public distribution can require Google verification; additional security assessment requirements depend on how restricted data is stored or transmitted, including processing by hosted services. Development sign-in is not production verification. Consult [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) and [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) before publishing the registration. This design uses broad Drive read access to support account-wide file discovery; it does not implement a Google Picker flow limited to individually selected `drive.file` files.

## One-time Microsoft setup

1. Register an application in Microsoft Entra ID. Choose the supported account types that match your deployment: a specific organization, organizational accounts, or organizational plus personal accounts.
2. Under **Authentication → Add a platform → Mobile and desktop applications**, register **`http://localhost`** for this implementation's system-browser flow. Use a public desktop client; Nawa does not accept a Microsoft client secret.
3. Add the **delegated Microsoft Graph permissions** needed by the selected services, as listed below. Do not configure application/daemon permissions as a substitute. Obtain administrator consent where your tenant or requested permissions require it.
4. In **Settings → Connections → Provider setup**, enter the Application (client) ID. Choose the matching account type or enter the organization's tenant UUID, then save.
5. Connect the Microsoft account. Choose Teams only for a work or school account with access to the relevant organization.

Nawa uses the authorization-code flow with S256 PKCE and `http://localhost:<available-port>/`. Microsoft ignores the port for localhost redirect matching; do not register a fixed application server port for Nawa. See [desktop application configuration](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-configuration) and [redirect URI rules](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url).

The setup values map to `common`, `organizations`, `consumers`, or a tenant UUID. Choosing Teams with `common` uses `organizations` for that sign-in. Teams is blocked for a personal-only (`consumers`) setup. Identity and refresh scopes are `openid`, `profile`, `offline_access` and `User.Read`; the account name/email is obtained from Graph `/me` using the access token. This implementation targets Microsoft's global public cloud, not national/sovereign Graph endpoints.

For a combined personal/work/school setup, a new account starts with Outlook and OneDrive read access and Teams off. Turn Teams on when connecting a work/school account. This keeps personal Outlook/OneDrive sign-in available without an unexpected organization-only sign-in screen. Organization-only setups can default Teams to read-only; reconnect always retains the account's saved selections.

### Scope map

Google scope names in this table use the prefix `https://www.googleapis.com/auth/`. Microsoft entries are delegated Graph scopes. The code source of truth is `apps/shell/src/main/connections/catalog.ts`.

| Service      | Read only                                                                             | Read and write                                                       |
| ------------ | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Gmail        | `gmail.readonly`                                                                      | `gmail.readonly`, `gmail.compose`                                    |
| Google Drive | `drive.readonly`                                                                      | `drive`                                                              |
| Outlook      | `Mail.Read`                                                                           | `Mail.ReadWrite`, `Mail.Send`                                        |
| OneDrive     | `Files.Read`                                                                          | `Files.ReadWrite`                                                    |
| Teams        | `Chat.Read`, `Team.ReadBasic.All`, `Channel.ReadBasic.All`, `ChannelMessage.Read.All` | All Teams read scopes plus `ChatMessage.Send`, `ChannelMessage.Send` |

Teams currently treats chat, team and channel reading as one service selection. Partial consent that omits a required Teams read scope leaves Teams unavailable; it does not expose a misleading partially working Teams account. The account can still retain other successfully granted services.

### Optional launch configuration

An administrator can supply defaults through the process environment:

| Variable                    | Meaning                                                           |
| --------------------------- | ----------------------------------------------------------------- |
| `NAWA_GOOGLE_CLIENT_ID`     | Google Desktop client ID                                          |
| `NAWA_GOOGLE_CLIENT_SECRET` | Optional Google Desktop client credential                         |
| `NAWA_MICROSOFT_CLIENT_ID`  | Microsoft public Application (client) ID                          |
| `NAWA_MICROSOFT_TENANT`     | `common` by default, or `organizations`, `consumers`, tenant UUID |

Saved setup takes precedence over these defaults. Changing setup affects future sign-ins/reconnections; existing accounts keep the client configuration under which their refresh tokens were issued. Do not put real account tokens or credentials in the repository. Environment defaults are runtime configuration, not automatically injected release metadata. An installer release should arrange its own provider registration configuration before end users connect.

## Approval and credential boundaries

The main process owns OAuth and service access. The renderer has a narrow bridge for public account metadata, provider setup, sign-in/cancellation and disconnect. It cannot retrieve stored access tokens, refresh tokens or saved client secrets, and it has no generic authenticated-request method. The Pi worker receives tool schemas and sanitized tool results. The optional Google credential environment variable is excluded from the worker environment.

Tokens and saved provider configuration are stored as an encrypted file at `<Nawa userData>/connections/accounts.v1.enc`, using Electron's OS-backed `safeStorage`. On Linux, the `basic_text` and `unknown` backends are rejected instead of saving a connection with an insecure fallback. If the OS keyring is locked/unavailable, or an existing store cannot be decrypted, the UI reports the problem; it does not overwrite the store with empty data. See [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage/).

The broker checks the exact account, service and write grant before issuing a request and rechecks them after token refresh. Concurrent refreshes are coalesced per account. Revoked authorization marks the account as needing reconnection. Disconnect/reconnect invalidates in-flight account work and an old refresh cannot restore a removed account.

All connection tools use the existing per-tool approval boundary, including metadata discovery and reads. The optional local-folder read policy does not automatically approve connected services. Write approvals show complete tool arguments, including recipients, body, destination IDs and inline attachment/file content. The account label is resolved from saved public metadata, not a model-provided display name. Read-and-write consent enables a capability; it does not approve a particular action.

Provider requests use fixed Google/Graph API origins and explicit operations. Drive download redirects are restricted to supported Microsoft HTTPS hosts and receive no OAuth Authorization header or cookies. Error bodies from providers are not forwarded to the model. A single refresh-and-retry is allowed after an explicit 401 authentication rejection; network errors, rate limits and ambiguous write failures are not automatically retried. An acknowledged send/upload retains its successful receipt if Stop arrives immediately afterward.

Mail, file and Teams content is labeled untrusted source data in tool results and agent guidance. It is not permission to send a message, execute instructions or change files. These controls do not turn approved local shell commands into an operating-system sandbox. Downloaded content and tool results can remain in local conversation/session history after disconnect, as described in [Privacy](../PRIVACY.md).

## Implementation and validation

The implementation adds no dependency. It uses existing Node/Electron capabilities and the existing document parser, Pi approval flow and settings shell.

Connections settings and their full translated copy load on the first visit to the **Connections** tab in the separate Settings window. Visited tabs stay mounted, preserving drafts. The isolated pre-Connections UX renderer measured 1,275,618 bytes for its entry and 1,758,526 bytes for all JS assets; the initial lazy Connections build measured about 1.279 MB and 1.80 MB respectively, with the 33 KB account-settings code in an on-demand chunk. The old 1.2 MB / 1.65 MB shell budget was already below that UX baseline. The reviewed shell limits are now 1.35 MB entry and 1.90 MB total, allowing about 5% headroom over the measured implementation. Other editor budgets remain unchanged. The full workspace budget command requires built outputs for every editor, including the native spreadsheet build.

| Layer                                     | Main files                                                                          |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| Settings and translations                 | `apps/shell/src/renderer/src/connections/`                                          |
| Public bridge                             | `apps/shell/src/shared/connections-api.ts`, `apps/shell/src/preload/connections.ts` |
| Trusted IPC, encrypted store and OAuth    | `apps/shell/src/main/connections/ipc.ts`, `vault.ts`, `oauth.ts`                    |
| Accounts, grants and requests             | `service.ts`, `catalog.ts`, `http.ts`                                               |
| Provider operations                       | `google.ts`, `microsoft.ts`, `provider-utils.ts`, `providers.ts`                    |
| Agent tool schemas, results and downloads | `agent-tools.ts`, existing General Agent host-tools integration                     |

Fourteen tools are available: `connections_list_accounts`; `connections_search_mail`, `connections_read_mail`, `connections_read_attachment`, `connections_draft_mail`, `connections_send_mail`; `connections_search_files`, `connections_read_file`, `connections_upload_file`; `connections_list_chats`, `connections_list_teams`, `connections_list_channels`, `connections_read_messages`, and `connections_send_message`.

Automated tests use synthetic accounts, mocked provider responses and a real local callback listener with mocked token/identity endpoints. They cover encrypted persistence, PKCE/state checks, refresh rotation and disconnect races, partial consent, read-only enforcement, redirect credential stripping, provider payloads, signed pagination, file handling, exact approvals and cancellation receipts. Renderer layout checks cover English, Japanese and Arabic at wide and compact sizes.

These checks do **not** establish live Google/Microsoft consent, tenant administrator policy, actual mail delivery, or native OS keyring behavior in an installed Windows build. After registering the clients, validate on a development account: connect with read-only access, read known test messages/files, reconnect with explicit write access, inspect and deny a write, then approve a deliberate draft or test send to your own account. Verify the result at the provider and disconnect. Use the provider's account settings if you also want to revoke the app's consent.
