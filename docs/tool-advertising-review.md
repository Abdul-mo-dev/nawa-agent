# Nawa tool discovery and advertising review

23 December 2026 · Windows · Working tree based on `dffd968`, including local changes

**Historical baseline.** The [current computer presets](general-agent-mcp.md#computer-use) are Cua Driver, DeskDive and Playwright. The installed server measurements below predate this change. The measurements below and the accompanying JSON inventory describe the original behavior. See [current discovery behavior](general-agent-mcp.md#discover-tools-in-a-task) and [task ownership](general-agent.md#task-and-conversation-boundaries) for the changes. A follow-up check against the installed servers returned all 11 Windows, 16 Playwright and 2 hybrid tool names on their respective first responses. All 29 input schemas parsed successfully.

**Fix the first discovery response first.** In the Notepad session, General Agent successfully launched the app. It later requested the first Windows-MCP page twice, saw three tools, and concluded that keyboard input was unavailable. It never requested the page containing `Shortcut` or sent the shortcut. I reproduced the same three-name view using the installed server. The complete permitted list has 11 names and fits in **118 JSON characters**.

The same design hides Playwright navigation, snapshots and clicks from its first page. Increasing one page limit would leave several independent sources of incomplete information. The host should give the model an explicit account of which names it has checked, handle paging within approved discovery, and fetch detailed schemas on demand.

[Machine-readable inventory](tool-advertising-inventory.json) · [Priorities](#priorities) · [General Agent](#general-agent) · [MCP discovery](#mcp-discovery) · [Other surfaces](#other-surfaces) · [Acceptance tests](#acceptance-tests)

## Priorities

The priorities rank the effect on finding and choosing tools. A finding about advertised access does not establish an authorization failure.

| Priority | Finding                                                                       | Evidence                                              | First change                                                                       |
| -------- | ----------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------- |
| High     | A partial MCP list leads to false claims of missing functionality             | Recorded Notepad turn and three live catalog probes   | Return all permitted names for small catalogs with explicit completion state       |
| High     | Settings and Agent Creator can inherit a partial inventory                    | Launch probe, cache writes and UI consumers           | Share one catalog collector and label incomplete results                           |
| High     | Prompts and tool descriptions prescribe unavailable dependencies              | Captured restricted model requests and native schemas | Generate instructions from the effective tool set and check dependencies           |
| High     | A one-token context change adds 56 active schemas                             | Captured local provider requests                      | Choose schemas by measured request budget and task relevance                       |
| Medium   | Cached search, exact lookup and skill requirements answer different questions | Synthetic catalog and implementation trace            | Use explicit operations and distinguish configured, discovered, allowed and active |
| Medium   | Listing a desktop server can reserve the desktop for a task                   | Runtime acquisition path                              | Separate catalog access from interactive ownership where the engine permits        |
| Medium   | Resource and prompt discovery can lose entries                                | 70-resource fixture                                   | Retain local overflow and return a continuation                                    |
| Medium   | Document mode, file capability and tool descriptions drift apart              | Filter probes and editor source                       | Filter per mode and update dependent descriptions                                  |
| Medium   | Outbound CLI schemas can dominate a client’s request                          | SDK catalog measurements                              | Explain compact mode, align annotations and distinguish server profiles            |

## General Agent

### What the model receives

I captured initial requests from the actual [Pi worker](../apps/shell/src/main/general-agent/pi-worker.mjs#L368) against a loopback OpenAI-compatible fixture. I used a Windows tool set, a fresh session, a short prompt, a vision-capable host tool definition, three server names, no connected account, and stand-in document drivers with a CLI runner. The large configuration adds a selected CSV and scoped reads. The fixture returned plain text. No live model service or cloud account was needed.

| Profile                                                  | Active definitions | Tool JSON characters | Whole request characters |
| -------------------------------------------------------- | -----------------: | -------------------: | -----------------------: |
| General, 4,096 or 8,192 context                          |                  8 |                5,792 |                   11,567 |
| General, 8,193 or 32,768 context                         |                 64 |               49,795 |                   55,570 |
| General, 32,768 with selected resources and scoped reads |                 83 |               61,774 |                   67,549 |
| Custom agent, Read and Word                              |                 26 |               14,753 |                   20,650 |
| Custom agent, no optional capabilities                   |                  9 |                3,432 |                    9,323 |
| Custom agent, all capabilities plus both optional groups |                 68 |               51,964 |                   57,921 |

These are serialized character counts. Token costs depend on the provider and tokenizer. The 8,193 case is a boundary test. The fixture accepted the payload, so the result demonstrates a size jump, not a measured provider rejection. The counts represent this fixture, not fixed product totals.

| General Agent group         | Count | How it is advertised                                                                                          |
| --------------------------- | ----: | ------------------------------------------------------------------------------------------------------------- |
| Pi local tools              |     5 | Read, list, write, edit and PowerShell on Windows. Bash replaces PowerShell elsewhere                         |
| Host tools                  |     8 | Two artifact checks, two web tools and four MCP operations                                                    |
| Task management             |     6 | Checkpoint, project notes and search, background command start, status and stop                               |
| Conversation memory         |    10 | Conversation search, turns, attachments, artifacts, stored results, summary and cross-chat or semantic search |
| Connected accounts          |    14 | Account discovery plus mail, files and Teams operations                                                       |
| Closed-file engines         |     6 | Read, guide, apply, convert, text output and PDF composition                                                  |
| Native Office and PDF       |    14 | Three creators, two disk readers, eight live editor actions and open-document discovery                       |
| Delegation                  |     1 | Four specialist roles through one entry point                                                                 |
| Optional scoped reads       |    +2 | List and read within the approved scope                                                                       |
| Optional selected resources |   +15 | Directory, attachment, inspection and analytics                               |

The base groups total **64**. The full set has **83 unique names**. The 29 installed MCP tool names are reached through the host operations. Adding 29 to 83 would double-count access paths. `verify_project` is a [host-generated verification action](../apps/shell/src/main/general-agent/service.ts#L755), outside this model catalog.

Registration flows through [task preparation](../apps/shell/src/main/general-agent/ipc.ts#L338), [host assembly and filtering](../apps/shell/src/main/general-agent/ipc.ts#L198), [selected-resource adapters](../apps/shell/src/main/agents/selected-resource-tools.ts#L55) and the [registry](../apps/shell/src/main/tools/registry.ts). Duplicate host names fail registration. The native adapter restricts open-document operations to list and read and requires explicit targets for live edits. Preserve those safeguards.

### The context threshold needs a budget

With more than 12 host tools, a non-delegated session at or below 8,192 tokens activates the permitted native tools, `select_task_tools`, and permitted command start/status tools. The selector presents 59 host names in the base fixture, without their descriptions. Selecting up to three replaces the previous selection. An agent pursuing browser work must therefore activate MCP discovery before it can obey the fixed browser instructions. At 8,193 the selector disappears and all 64 definitions enter the initial request. The [local context guard](../apps/shell/src/main/general-agent/pi-worker.mjs#L234) also has an 8,192 boundary.

The wire measurements and capability-filter comparisons above and below describe the original capture. The current selected-resource group contains 15 tools after two discovery and execution wrappers were removed.

The 14 connected-service definitions alone occupied 16,817 characters in the pre-transport definition array, even with an empty account broker. The broker correctly rejects unconnected calls. This is a cost and relevance issue. Prefer initially exposing account discovery plus task-relevant operations, then activate service-specific schemas after checking account grants. Keep disconnected-service guidance available.

Use the actual remaining context after history, instructions, schema overhead and reserved response space. Keep a small searchable index with descriptions and state, enable a coherent set of tools and dependencies for the next step, and show which ones remain active. Avoid evicting result readers or required discovery tools while their handles are in use. The same mechanism should work for a small model with many tools and a large model with a long history.

### Restricted agents and misleading instructions

- **Prompt mismatch, reproduced.** The Read and Word profile and the profile with no optional capabilities both received instructions naming `mcp_list_tools` and `start_command` even though neither was callable. The [base prompt and appended guidance](../apps/shell/src/main/general-agent/pi-worker.mjs#L82) also mention web and connected services. Emit a section only when the tool is active or can be selected, and explain how to activate it.
- **Missing prerequisite, reproduced.** Read and Word exposed `read_document` without `open_documents`. The [native description](../apps/shell/src/main/tools/native-agent-tools.ts#L43) tells the model to obtain the exact tab ID through that absent tool. The [policy](../apps/shell/src/shared/agent-capabilities.ts#L78) requires Read and all four document families for that cross-family list. An already known path can still work. Offer a family-filtered lookup or require an explicitly supplied target. Do not silently grant access to unrelated documents.
- **Capability mapping drift.** With all custom-agent capabilities on, 14 of the 17 selected-resource names were filtered, along with delegation. Only `list_directory`, `read_file` and `read_attachment` survived from that group. The Read mapping contains `search_files`, while the actual tools include `search_contents` and `list_files`. See [mapping](../apps/shell/src/shared/agent-capabilities.ts#L28) and [registered names](../apps/shell/src/renderer/src/directory-actions/inspection-skill.ts#L16). Some exclusions may be intentional. Classify each as explicitly permitted, separately gated, or intentionally unavailable. Do not add all names to Read by default.
- **Separate roles matter.** [Delegated workers](../apps/shell/src/main/general-agent/delegation.ts#L46) get only available scoped reads, plus web search and fetch for research. They can have zero tools. Custom agents instead use saved capabilities and per-server access. The [Agent Creator conversation](../apps/shell/src/renderer/src/general-agent/creator-chat.ts#L35) itself sends no tools. Its [file test](../apps/shell/src/main/general-agent/file-test.ts#L55) uses file engines in preview mode. Neither is a test of a full General Agent chat.
- **Skill status is narrower than users may infer.** [Requirement checks](../packages/agent-core/src/skill-requirements.ts#L37) test direct tool names and configured MCP server names separately. A skill requiring `Shortcut` as a direct tool can appear unavailable even with Windows-MCP connected. A configured server can lack that operation. Document the two namespaces and add permission-aware server plus tool requirements with an explicit “unchecked” state. Preserve the current rule that skills cannot grant access.

## MCP discovery

### Measurements on this installation

I started temporary sessions with Nawa’s [manual launch path](../apps/shell/src/main/general-agent/mcp-runtime.ts#L208), then used the task client to read every tool page and the long HCU schemas. I closed the sessions without invoking browser or desktop actions. Effective counts include Nawa’s permission filters.

| Server                        | Installed version | Preset allows | Launch cache | Names in summary after discovery | Full list, by page     | All names as JSON |
| ----------------------------- | ----------------- | ------------: | -----------: | -------------------------------: | ---------------------- | ----------------: |
| Windows-MCP                   | 0.9.1             |            11 |            3 |                                6 | 3 + 2 + 3 + 3 = 11     |    118 characters |
| Playwright                    | 0.0.88            |            22 |            5 |                                6 | 5 + 3 + 2 + 4 + 2 = 16 |    306 characters |
| Microsoft Hybrid Computer Use | 1.0.1             |             2 |            2 |                                2 | 2                      |     12 characters |

**DeskDive follow-up.** The managed Windows x64 setup of DeskDive 0.5.1 exposes all six permitted names in a single task discovery response. Filtering unsupported operations and a duplicate action variant reduced the desktop_act input schema from 21,604 to 11,506 characters. That schema is available separately by exact name in five fragments. The built-in guidance demonstrates common single-step calls. Task approval covers subsequent schema reads for that server, with separate review for workflows and blocks.

Nawa permits 22 Playwright names under this preset. The installed configuration returned 16. A policy list cannot establish that an engine implements a tool. The other two [presets](../apps/shell/src/shared/computer-use.ts) permit 19 Cua Driver names in background mode, one additional foreground launch tool, and 18 Terminator names. Those two were reviewed from source only.

| Page | Windows-MCP                          | Playwright, omitting the `browser_` prefix         |
| ---- | ------------------------------------ | -------------------------------------------------- |
| 1    | ControlStatus, App, DisplayInventory | close, resize, handle_dialog, fill_form, press_key |
| 2    | Snapshot, Screenshot                 | type, navigate, navigate_back                      |
| 3    | Click, Type, Scroll                  | take_screenshot, snapshot                          |
| 4    | Move, Shortcut, WaitFor              | click, drag, hover, select_option                  |
| 5    | —                                    | tabs, wait_for                                     |

HCU’s two names cover many actions. `AX` returned a 5,027-character schema and `GUI` returned 5,020. Each needed two additional schema requests after the initial summary. Calling either from a single fragment risks supplying incomplete arguments.

### How tools disappear from view

1. **Launch and test produce different inventories.** [Launch](../apps/shell/src/main/general-agent/mcp-runtime.ts#L244) keeps one page, advancing past empty computer-use pages only. [Setup](../apps/shell/src/main/general-agent/mcp-management.ts#L406) can use this path. [Test](../apps/shell/src/main/general-agent/mcp-management.ts#L232) walks up to 32 pages or 512 entries. In contrast, [task discovery](../apps/shell/src/main/general-agent/mcp-client.ts#L562) publishes a filtered upstream page before local pagination. [The shared cache](../apps/shell/src/main/general-agent/mcp-runtime.ts#L100) can then expand during normal use or reset after a new first-page fetch. There is no completion field. [Settings](../apps/shell/src/renderer/src/general-agent/McpInventory.tsx#L302) displays the cached length. [Agent Creator](../apps/shell/src/renderer/src/general-agent/AgentCreator.tsx#L375) offers saved selections plus cached names. A newly restricted agent may have no checkbox for a later tool. Use one collector for these paths, preserve explicit selections, and display “3 loaded, more available” when needed.
2. **The server summary is a sample.** [`listServers`](../apps/shell/src/main/general-agent/mcp-client.ts#L330) returns at most six cached names under `tools`, without a total or partial flag. On Windows even the fully refreshed summary omits `Type` and `Shortcut`. A cold server can have no names at all. Label samples as samples and distinguish unknown, empty, partial and complete. The local cache may be stale. A [list-change notification](../apps/shell/src/main/general-agent/mcp-client.ts#L420) invalidates the connection page by version, while previously copied search and Settings summaries can survive until refreshed.
3. **Three different continuations require model reasoning.** [`listTools`](../apps/shell/src/main/general-agent/mcp-client.ts#L511) combines provider pages, local pages of approximately 3,200 JSON characters and per-tool schema chunks. Local and provider pages use different opaque `nextCursor` values. Long exact schemas use `nextSchemaOffset`. A fresh unqualified listing can replace the current page and expire the previous cursor. In the Notepad trace the returned local cursors differed because the model restarted discovery. The [host description](../apps/shell/src/main/general-agent/host-tools.ts#L61) mentions cursors, but the [worker guidance](../apps/shell/src/main/general-agent/pi-worker.mjs#L134) does not require checking completeness before declaring a tool absent. Teach the host to finish approved enumeration within bounds. Return a reason and a resumable handle whenever it stops early.
4. **Cached search has ambiguous inputs and outputs.** [The host](../apps/shell/src/main/general-agent/host-tools.ts#L249) runs cached search only when `server` is omitted. With `server="*"` a query is ignored. With an exact server name, the request lists live tools without filtering by query. Cache hits return an array. A miss returns a server object. [Matching](../apps/shell/src/main/general-agent/mcp-client.ts#L314) uses any whitespace-separated substring and stops at 12 in configuration order. A broad early server can hide better later matches. Give search its own explicit mode, consistent result fields, exact-name priority and a continuation. Treat misses as “no cached match.”
5. **Exact lookup can miss a known name.** The client keeps one current upstream page. When the requested name is absent there, a cursorless lookup can restart upstream enumeration. With a synthetic 14+1 catalog, exact lookup of the fifteenth tool returned zero matches and a cursor. Following it found the tool. Maintain a per-session index or walk the approved upstream pages for an exact lookup. Bound retries, time and size, and invalidate on version change.
6. **Discovery can take an exclusive desktop lease.** The [acquisition callback](../apps/shell/src/main/general-agent/mcp-runtime.ts#L114) checks foreground desktop ownership as part of connecting. Named tool discovery calls that same connection path. A task inspecting schemas can therefore block another task from using the desktop until release. Use already authorized metadata for routine browsing where possible. Keep exclusive ownership for control, and preserve observation requirements and stop behavior.
7. **Resource and prompt overflow is inaccessible.** [`discover`](../apps/shell/src/main/general-agent/mcp-client.ts#L687) slices each upstream page to 64 entries and only forwards a cursor for a subsequent upstream page. A simulated 70-resource response produced 64 items, `truncated: true` and no continuation. Six entries were unreachable. The prompt path shares this logic. Keep a local remainder cursor before moving on. The four host tools support listing resource and prompt metadata. They do not include dedicated MCP resource-read or prompt-get operations.
8. **Result paging is a different mechanism.** [Stored results](../apps/shell/src/main/general-agent/mcp-results.ts) use result IDs and offsets with a 6,000-character page, 4 MiB per result, 16 MiB per task and a 32-result limit. `mcp_read_result` and `mcp_search_result` cannot recover missing tool schemas. Retain those tools so output can be recovered without repeating an action.

### What the first response should convey

An illustrative response for an approved Windows-MCP name lookup follows. It omits argument schemas until the agent requests a specific operation.

```json
{
  "server": "windows-mcp",
  "source": "live",
  "complete": true,
  "total": 11,
  "names": [
    "ControlStatus",
    "App",
    "DisplayInventory",
    "Snapshot",
    "Screenshot",
    "Click",
    "Type",
    "Scroll",
    "Move",
    "Shortcut",
    "WaitFor"
  ],
  "nextCursor": null
}
```

For a partial response, set `complete` to false, leave the total unknown unless verified, report the loaded count and explain how to continue. Do not connect to every configured server when listing server names. Keep task-scoped access, filtering, redaction, approval, action limits, revocation, cancellation and credential isolation. A cache entry must never grant permission. Host code should recheck the exact server and operation when executing.

The [computer skill selector](../apps/shell/src/main/general-agent/computer-skills.ts#L22) uses approved requests and trusted presets. That is useful guidance. It does not establish that a named operation is present. For example, the Windows skill recommends `Snapshot` and `Shortcut` even when a specialist has only a subset of engine tools. Qualify the guidance by effective permissions, and keep server descriptions in untrusted data fields.

## Other surfaces

### Nawa as an MCP server

I requested `tools/list` from a fresh loopback desktop server with stand-in document controls and from the existing CLI build via stdio. These measurements are tool arrays, not complete model prompts. The same name on two surfaces may have different inputs and save behavior.

| Surface                               |       Names | JSON characters | Findings                                                       |
| ------------------------------------- | ----------: | --------------: | -------------------------------------------------------------- |
| Desktop HTTP, background creation off |          15 |          13,175 | Sessions, live editors, reading, open tabs and app information |
| Desktop HTTP, background creation on  |          18 |          16,460 | Adds `create_docx`, `create_xlsx`, `create_pptx`               |
| CLI stdio, typed schemas              |          32 |          91,844 | Three apply tools alone account for 60,222 characters          |
| CLI stdio, compact schemas            |          32 |          36,247 | Same names, about 61% fewer characters                         |
| CLI HTTP                              | 30 inferred |               — | Source omits the local-only `open` and `selection` tools       |

The [desktop factory](../apps/shell/src/main/mcp/app-mcp.ts#L125) builds tools per client. The [desktop registration](../apps/shell/src/main/mcp/mcp-server.ts#L112) provided no tool annotations in either capture. All 32 [CLI tools](../packages/cli/src/mcp/server.ts#L103) had annotations. Add accurate read-only and external-access hints where the operation has uniform semantics. A mixed list/read/close operation needs conservative handling. Annotations are informational. Keep authorization independent.

The [CLI](../packages/cli/src/mcp/tools.ts#L505) and desktop app both identify as Nawa. External integrations should indicate which server profile and transport are active, explain the visible-session versus file-oriented workflows, and show whether compact schemas are enabled. Keep the typed schemas available for clients that use them. Use the existing `--compact-schemas` option and guide resources when the prompt is constrained. These settings have no effect on General Agent’s 3,200-character discovery pages.

### File chat, directory chat and editor agents

The [shared loop](../packages/agent-core/src/loop.ts#L537) combines the current skill tools with available memory tools. It can suppress tool calls during finalization and [rechecks the active set](../packages/agent-core/src/loop.ts#L1548) at execution. [Skill composition](../packages/agent-core/src/skill.ts#L58) rejects duplicate names. These surfaces use their own policy and adapters. Registering Windows-MCP in General Agent does not by itself put those controls in file chat.

The table counts literal core definitions and common add-ons in editor source. Directory columns apply the [private-session policy](../packages/agent-core/src/directory-capabilities.ts#L130) to those names. Generation assumes a source, network and media permission. Additional editor, provider, document and workflow checks can reduce the result. These counts exclude dynamically attached memory and remote schemas.

| Editor                                                        | Core | Add-ons | Directory read | Directory edit | Edit with generation |
| ------------------------------------------------------------- | ---: | ------: | -------------: | -------------: | -------------------: |
| [Docs](../apps/docs/src/renderer/ai/tools.ts#L89)             |   29 |       3 |              5 |             22 |                   29 |
| [Sheets](../apps/sheets/src/renderer/ai/tools.ts#L272)        |   13 |       5 |             10 |             12 |                   17 |
| [Slides](../apps/slides/src/renderer/ai/slides-skill.ts#L257) |   17 |       1 |              2 |              5 |                   16 |
| [PDF](../apps/pdf/src/renderer/ai/tools.ts#L238)              |   45 |       0 |              7 |             29 |                   32 |
| [Markdown](../apps/markdown/src/renderer/ai/tools.ts#L134)    |    8 |       1 |              3 |              4 |                    9 |
| [HTML](../apps/html/src/renderer/ai/tools.ts#L259)            |    8 |       2 |              2 |              3 |                    9 |

- **Read-only PDF.** The [PDF skill](../apps/pdf/src/renderer/ai/pdf-skill.ts#L54) marks read-only documents in context but filters the tool array for image-generation availability only. Many [mutation handlers](../apps/pdf/src/renderer/ai/tools.ts#L1281) later reject a read-only document. Hide edits that cannot succeed in this mode, retaining safe inspection and any supported export paths. This is an advertising mismatch. The runtime checks remain necessary.
- **Staged image workflows.** The directory network list includes `image_search` and `insert_image`. HTML uses [`search_images`](../apps/html/src/renderer/ai/tools.ts#L410). Slides [search guidance](../apps/slides/src/renderer/ai/slides-skill.ts#L327) directs the model to `insert_web_image`, which the filter excludes. The conditional-generation probe admitted Slides search but excluded that insertion tool and `replace_image`. Determine which operations are supported in a private stage. Where an operation is intentionally excluded, remove the instruction that depends on it. Test this at the final filtered schema and description level.
- **Closed files.** [File engines](../apps/shell/src/main/general-agent/file-engines.ts#L107) can advertise `file_read` without a CLI. Text still works, while the Office and PDF routes use the unavailable runner. The `file_guide` enum always offers Word, Excel and Slides even when a custom agent has only one of them. The handler checks the selected capability later. Generate the advertised formats and enum from the same conditions as execution.
- **Routing patterns worth retaining.** [Directory chat](../apps/shell/src/renderer/src/directory-actions/routing.ts#L309) enables reading, analysis, editing or knowledge groups with `discover_file_tools` and returns the active names. [Markdown](../apps/markdown/src/renderer/ai/AiPanel.tsx#L407) switches between rich editing and three source-text operations. [Docs](../apps/docs/src/renderer/ai/docs-skill.ts#L59) and [Slides](../apps/slides/src/renderer/ai/slides-skill.ts#L1031) hide unavailable image and media capabilities. [Private sessions](../packages/agent-core/src/directory-workflow.ts#L188) also filter instructions. These are useful patterns for General Agent.
- **Web search.** [Parallel Search](../packages/ai-search/src/index.ts#L216) can use an MCP client behind web search when no Parallel key is supplied. It is a provider implementation, separate from the user’s General Agent server list.
- **Transport differences.** File and directory agents use the [provider adapter](../packages/ai-provider/src/stream.ts#L31), including loopback schema simplification, Gemini conversion and [Codex structured output](../packages/ai-provider/src/codex-app-server.ts#L649). General Agent uses Pi’s own serializers. Recheck actual outgoing definitions for each route. The local Pi request measurements do not establish identical behavior on other providers.

## Acceptance tests

| Order | Scenario                                                                                                         | Passing behavior                                                                                                                                                                                              |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Replay Notepad with a simulated Windows-MCP server, answering only the first discovery call                      | All 11 permitted names are discoverable immediately. The agent can request `Snapshot`, `Shortcut` and `Type` schemas, verify focus and a blank tab, then verify the typed text. No action runs during listing |
| 2     | Repeat with Playwright, HCU, cold start, launch, Settings Test and a saved specialist                            | The same permission scope sees consistent inventories. All 16 Playwright names and both HCU names are identifiable. Both HCU schemas reassemble and parse                                                     |
| 3     | Restrict a specialist to one later-page tool, then revoke it                                                     | Denied names and descriptions stay hidden across summaries, search, cached pages, skill guidance and execution. Empty permitted sets require an explicit status                                               |
| 4     | Multi-page server with an empty filtered first page, 14+1 tools, 70 resources, 70 prompts and a changing catalog | Follow valid continuations. No duplicates or lost entries. Stale cursors produce a recoverable error. Stop on cycles, time, size or cancellation with a clear partial state                                   |
| 5     | Compare omitted server, wildcard, named server, empty fields, cache miss and more than 12 matches                | Search semantics are explicit and responses consistently distinguish matches, completeness and next steps                                                                                                     |
| 6     | Capture 4K, 8,192, 8,193, 16K and 32K requests with long history, scopes and disconnected accounts               | Schema cost fits the measured budget. Every prescribed operation is active or has a permission-safe activation path                                                                                           |
| 7     | Compare Word-only, no capabilities, all capabilities, delegated research, read-only PDF and staged Slides        | Each required prerequisite is reachable or the model receives precise limitations. Protected operations remain blocked                                                                                        |
| 8     | Compare desktop background modes, CLI compact/typed, HTTP/stdio and supported provider formats                   | Names, required arguments, enums, side-effect hints, transport exclusions and instructions agree                                                                                                              |

**Suggested implementation sequence.** Start with a shared permission-filtered catalog and a compact name list. Add explicit completion and cache metadata to Settings, Agent Creator and search. Next, align prompts with permitted tool dependencies and replace the hard threshold with a request budget. Finally, add permanent request snapshots and end-to-end discovery tests to prevent regressions. An instruction to “follow the cursor” is useful as a fallback, but it leaves completion dependent on the model.

## Evidence and limitations

- Reviewed the local task history relevant to the Notepad failure, assembly and dispatch code, permissions, desktop and browser presets, settings, editor skill definitions and outbound registrations. The report omits chat identifiers, credentials, task content and private paths.
- To repeat the catalog probes, call `ManualMcpSessions.launch` in a scratch directory for each authorized preset. Record the cache, take a runtime snapshot, borrow the connection with `GeneralAgentMcpClient`, and follow `listTools` until no cursor remains. Compare `listServers`, then request long tools by name until no schema offset remains. Close the temporary clients. The synthetic cases used a local borrowed client with no network or desktop actions.
- To repeat the model measurements, follow the [Pi streaming fixture](../apps/shell/tests/general-agent-pi.test.ts#L36). Use the inventory groups, the platform-native list, a fresh session per profile, a 384-token output limit and the prompt “List tools.” Record the first request’s tool array, system instructions and serialized length. Driver stand-ins make this an advertising test only. The temporary probes were not added as permanent tests.
- Ran **1,945 passing tests and 6 skipped across 135 test files**. Shell 471/2, CLI 80/2, agent core 103/0, AI provider 131/0, Docs 52/0, Sheets 109/0, Slides 32/0, PDF 887/2, Markdown 46/0 and HTML 34/0, expressed as passed/skipped. These were selected Vitest runs plus the full PDF suite. jsdom reported missing canvas support during PDF tests. Passing tests do not establish that a model will follow a cursor.
- The review did not exercise every editing operation, hosted provider, third-party server, live account or permission combination. Installed engine measurements are version-specific. CLI stdio used the existing build. Desktop listing used a temporary loopback service. Restarting the same test port immediately caused one connection reset, so both modes were rechecked with separate HTTP connections. No production code, settings or installed servers were changed for this review.
