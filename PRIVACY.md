# Nawa Privacy

<!-- Modified for Nawa: product identification and local editing description. -->

Last updated: December 12, 2026

Nawa opens, edits, and saves documents locally. AI features send the selected
context to the configured provider when you use them. A local model can serve
these requests on the same computer.

In desktop General agent chat, the selected model receives the conversation, tool definitions and results from approved tools. Results can contain file contents, paths and command output. Commands run with the permissions of the account running Nawa and can contact other services. Nawa stores the visible transcript, approval decisions and the Pi session locally in its per-user data directory.

Workspace Chat and General Agent render inline Mermaid diagrams and static HTML on your device. When you choose to load an HTTPS image, its host receives the image request and your IP address. Opening a web link launches your default browser.

Local HTML previews block remote resources, connections and external popups by
default. You can enable remote content for an individual open file; its scripts
and resources can then contact remote services and transmit content available to
that page. Closing the file clears this permission. This setting does not grant
access to Nawa's privileged APIs. Optional search, media, account and update
features also contact their configured services when used or enabled.

**Settings → AI & Models** can download llama.cpp engines from GitHub and GGUF
weights from public Hugging Face repositories when requested. Catalog searches
send the entered search term or repository ID to those services. These requests
do not include document content. Managed local servers listen on `127.0.0.1`;
using them for chat or embeddings sends the selected context to that local
process. Models and profiles are stored locally, separately from the installer.

Saved remote API profiles can send chat context or extracted file text and search
queries to a user-configured OpenAI-compatible server. Remote embedding profiles
require explicit permission for this transmission. Connection tests use synthetic
probes. Profile API keys use OS-protected storage; the settings interface receives
saved-key indicators instead of stored key values.

The first-run runtime setup also downloads the official chat template and
embedding projector from Hugging Face, LibreOffice from The Document Foundation,
and Microsoft's Visual C++ runtime from Microsoft when needed. These setup
downloads do not include document content. Completed assets and resumable partial
downloads remain in Nawa's per-user storage. Windows manages OCR recognition
languages; the setup screen can open Windows language settings.

## Connected Google and Microsoft accounts

**Settings → Connections** lets you authorize selected Gmail, Google Drive,
Outlook, OneDrive and work/school Teams services through the provider's sign-in
page in your system browser. Nawa receives authorization tokens through a
temporary local callback. It stores account identity, selected/granted service
access, tokens and provider configuration in an encrypted local account file
using the operating system's secure storage facility. Sign-in is unavailable
when a supported secure-storage backend cannot be used. Saved account tokens
and client credentials are not returned by the settings bridge or connection
tools.

When General Agent uses an approved connection tool, it contacts Google or
Microsoft on behalf of the selected account. Read results can include mail
bodies, recipients, attachment content, cloud file content and Teams messages.
Those results are included in the agent context sent to your selected AI model,
and can remain in the local transcript and Pi session. Downloaded attachments
and files are saved in a private local conversation directory for follow-up
reading. These downloaded copies are not individually encrypted by Nawa's
account vault; their protection follows the computer's file permissions and
disk configuration. The account vault encrypts credentials, not conversation
history or downloaded documents.

Creating a draft, sending mail or a Teams message, and uploading or replacing a
cloud file send the reviewed content to the selected service. Read-and-write
consent does not bypass Nawa's tool approval flow. Disconnect removes that
account's saved local credentials and prevents further operations through the
connection; it does not revoke provider consent, delete conversations, remove
downloaded copies or undo completed remote operations. Manage consent in your
Google or Microsoft account when you also want to revoke provider access.

The built-in connections do not run background synchronization. See the
[Connected accounts guide](docs/connections.md) for provider configuration,
requested scopes, supported actions and limits.

## Usage analytics

Usage analytics is enabled by default in packaged official builds, including
the initial app launch before the onboarding notice is shown. Onboarding
explains what is collected and where to turn it off.

You can disable reporting at any time under **Settings → General → Send
anonymous usage statistics**. An explicit opt-out is remembered and stops all
subsequent analytics events.

### Events and parameters

When enabled, the app sends these events:

- `install_first_launch` — marks the first analytics-enabled use of a newly
  assigned anonymous `client_id`; used for retention cohorts
- `app_launch` — no event-specific parameter
- `file_open` — `ext`, the file extension such as `docx` or `xlsx`
- `file_new` — `kind`, one of `docx`, `xlsx`, `pptx`, `md`, or `pdf`

Every event includes:

- `app_version`
- `platform`
- `os_version`
- `ui_lang`
- a per-process `session_id` derived from the process start time
- `engagement_time_msec` with the fixed value `100`

When available, the payload also includes `country_id`, the two-letter country
code from the operating system's regional locale. This can differ from the
user's physical location.

The Google Analytics 4 payload also uses a random install UUID as `client_id`.
The country code is sent through GA4's country-only `user_location` field; the
app does not send a city or region. Neither identifier is an account ID or email address.

## Network information

Events are sent to Google Analytics 4 using the Measurement Protocol over
HTTPS. As the HTTPS recipient, Google necessarily sees the connection's public
IP address and transport metadata, and may use them for coarse geolocation and
security or spam-abuse processing. Nawa does not add an IP address to the
event payload.

## Data not collected by analytics

Nawa analytics never sends:

- document content
- file names
- file paths
- email addresses

The analytics metadata is injected only into packaged official builds and is
not part of this repository. Source builds and forks without that packaged
metadata install a no-op tracker and send no usage analytics; all features work
the same.
