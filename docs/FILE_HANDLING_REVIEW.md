# File handling review

31 December 2026 · Nawa desktop working tree based on `e705600`

## Implementation follow-up

All 15 findings below have corresponding changes in the working tree. The original review, line references and baseline test counts describe the pre-fix code.

**Post-fix verification** covered 1,225 passing tests across Shell (597), Docs (5), Sheets (11), PDF (59), Electron utilities (324), the project source catalog (5), file parsing (178) and retrieval (46). One default-save-directory test is excluded on Windows. Type checks passed for Shell, PDF, file parsing and Electron utilities. Transfer tests exercised staged publication in temporary directories with simulated failures. The packaged desktop UI, a physical cross-volume move, real power loss and live remote embedding providers were outside these checks.

| Findings | User-visible change | Regression checks |
| --- | --- | --- |
| 1–2 | Each PDF split gets a fresh destination. Failed editor replacement leaves the original and identifies a recovery copy. | [PDF outputs](../apps/pdf/tests/split-output.test.ts), [atomic saves](../packages/electron-utils/tests/atomic-write.test.ts) |
| 3–4, 12–13 | Explorer stages and verifies cross-volume transfers, reports partial moves and retries only failed deletions. Failed recycling retains displaced items. Cleanup cannot roll back an already published table generation. | [Transfers and recycling](../apps/shell/tests/folder-transfer.test.ts), [import cleanup](../apps/shell/tests/analytics-import-cleanup.test.ts) |
| 5–7, 10, 15 | Chat tolerates missing heading levels, maps Unicode matches to the source and skips unavailable files individually. Analytical history uses the analytical verifier. Indexing retries incomplete recognition. Repeated reads reuse decoded content and block positions while checking the source revision. | [Retrieval cases](../tools/rag/cases.mjs), [history checks](../apps/shell/tests/directory-review-fixes.test.ts) |
| 8–9 | Refresh state uses matching 16 MiB read and write limits. Confirmed deletion ends enrollment. Select a replacement file and run Index to prepare it again. | [Restart and deletion](../apps/shell/tests/prepared-file-refresh.test.ts) |
| 11, 14 | Cancelling one request leaves other jobs queued. A truncated keyword scan retains unseen rows independently of the warning limit. | [Worker cancellation](../apps/shell/tests/rag-service.test.ts), [scan coverage](../apps/shell/tests/directory-index-coverage.test.ts) |

**Operational notes.** If a destination cannot publish a staged file safely, the operation can fail and leave the source intact. A cancelled move after publication can leave both copies. Inspect the paths in the warning before retrying. For a recovery copy reported after a save failure, retain it until the new document has been saved successfully.

## Original review and priorities

Prioritize preservation of user files. Splitting a PDF twice in the same folder can silently overwrite the first set. A failed editor save can leave the original incomplete. Explorer can also report a failed transfer after changing one or both paths. These are the first issues I would fix before a release.

The next priority is trustworthy answers. Directory Chat can miss valid Markdown, cite an empty excerpt or reject a mixed selection before searching the usable files. The shared extraction architecture is worth keeping. Fix its input contract and make coverage visible to users and agents.

This review covers the working tree, including uncommitted changes. It combines source inspection, targeted tests and three small probes. **High** indicates risk to user data or a core workflow. **Medium** indicates incorrect results, incomplete recovery or degraded availability under narrower conditions. A finding marked **policy** describes intentional behavior requiring a product decision. No destructive failure was induced on user files.

## How the paths fit together

| Entry point | Processing and output | Existing protection to preserve |
| --- | --- | --- |
| Explorer | Select files or folders, copy, cut, move, rename or trash them, then reconcile tracked paths | [Move tracking](../apps/shell/src/main/source-management.ts#L51) and the [source catalog](../packages/project-store/src/source-catalog.ts#L217) keep confirmed changes associated with the source |
| Agent file operations | Review a proposal, validate the source again, publish the result, then remove the original when appropriate | [Reviewed snapshots, destination verification and partial results](../apps/shell/src/main/directory-actions/filesystem-actions.ts#L82) |
| Directory Chat | Bind the selected sources to a run, search or read saved content, inspect native structures when needed, verify evidence | [Run scope](../apps/shell/src/main/directory-actions/manager.ts#L168), [inspection snapshots](../apps/shell/src/main/directory-actions/inspection-manager.ts#L49) and [source checks](../apps/shell/src/main/directory-actions/manager.ts#L924) |
| Indexing | Extract structured blocks, group compatible records, count tokens including metadata, split long blocks with overlap, embed and store results | [Shared extractor](../apps/shell/src/main/rag/extraction.ts#L35), [chunking](../apps/shell/src/main/rag/chunks.ts#L62) and [transactional storage](../apps/shell/src/main/rag/store.ts#L174) |
| Data analysis | Import table rows, check the source again, publish a dataset generation and apply review rules before use | [Import checks](../apps/shell/src/main/analytics/importer.ts#L389) and [analytical evidence verification](../apps/shell/src/main/analytics/engine.ts#L130) |
| Background refresh | Remember prepared paths and profiles, wait for settled changes, refresh search and analysis independently | [Separate refresh work](../apps/shell/src/main/prepared-files/refresh.ts#L347) and [embedding profile checks](../apps/shell/src/main/rag/service.ts#L672) |
| Editors and exports | Save a document or create derived outputs | The [shell writer](../apps/shell/src/main/atomic-write.ts#L14) and [PDF save path](../apps/pdf/src/main/save-pdf.ts#L1186) provide useful staging patterns. File replacement behavior varies by caller. |

**What agents can use.** An indexed generation can provide ranked passages and a cached structured document. Selected-file reads can also parse the current file locally without creating embeddings. The reader has a small in-memory cache. It does not guarantee reuse across workers or after restart. Table analysis has its own import, review and evidence checks. An embedded spreadsheet alone does not establish that its tables are ready for numerical queries. A separate directory keyword index also exists.

## High priority

### 1. PDF splitting can overwrite unrelated output files

**Code trace.** The [renderer](../apps/pdf/src/renderer/App.tsx#L5856) takes the source stem. The [split handler](../apps/pdf/src/main/pdf-main.ts#L1193) asks for a directory and writes each numbered part with ordinary `writeFile`. Splitting `Report.pdf` into a folder containing `Report-1.pdf` replaces that file without an individual overwrite decision. If part three fails, the first two remain on disk and the error gives no list of completed files.

**Fix and verify.** Default to a fresh output folder or keep-both names. Plan all destinations, use exclusive creation at publication and return a per-part result. Test existing outputs, a name taken after preflight and failure halfway through a split. Verify existing bytes stay intact.

### 2. The shared editor writer can truncate the original after rename fails

**Code trace.** [Write](../packages/electron-utils/src/atomic-write.ts#L73) and [copy](../packages/electron-utils/src/atomic-write.ts#L107) both prepare a sibling file. After rename retries fail, they catch any final error and write directly over the destination. A second error or interruption can leave a truncated original. Retaining the staged new bytes helps recovery but does not preserve the previous version. [Docs](../apps/docs/src/main/docs-main.ts#L1955) and [Sheets](../apps/sheets/src/main/sheets-main.ts#L2241) use this helper.

**Fix and verify.** Preserve the original by default when safe replacement fails. Surface the staged file and offer Retry or Save As. Handle filesystems without replacement support explicitly. Extend the [writer tests](../packages/electron-utils/tests/atomic-write.test.ts#L94) with denied replacement, simulated short writes and failed recovery. Assert the previous bytes remain available at the original path.

### 3. Explorer moves and copies expose incomplete destinations

**Code trace.** [Cut and paste](../apps/shell/src/renderer/src/explorer/ExplorerHome.tsx#L1045) reaches the [move handler](../apps/shell/src/main/index.ts#L2412). On a cross-volume move, [moveOnDisk](../apps/shell/src/main/folder-tree.ts#L189) synchronously copies straight to the final path, then recursively removes the source without validating the copy. An interrupted copy can leave partial output. A removal error can leave both paths populated, with only some source entries remaining. [Rollback](../apps/shell/src/main/folder-tree.ts#L274) can itself fail if the destination is occupied. Large copies block the Electron main process.

[Clipboard copy](../apps/shell/src/main/directory-actions/file-safety.ts#L171) has a related issue. It publishes a visible directory before completion and recursively removes it on failure. A file added there by another process during the copy could be removed too.

**Fix and verify.** Move large transfers off the main thread. Copy into a private staging location on the destination volume, verify the inventory and contents, publish without overwriting, then recheck the source before removal. Use the [agent move receipt](../apps/shell/src/main/directory-actions/filesystem-actions.ts#L98) as a model for partial success. Test disk full, a changing source, a locked child, a concurrent destination change and cancellation after publication.

### 4. Replace can permanently remove a displaced item when trash fails

**Code trace, limited exposure.** The [replace branch](../apps/shell/src/main/index.ts#L2408) parks the existing item, attempts to trash it and falls back to recursive permanent removal on any trash error. The [current Explorer command](../apps/shell/src/renderer/src/explorer/ExplorerHome.tsx#L1045) sends `ask` or `keepBoth`. I did not find that command invoking `replace`. The unsafe behavior is in the handler if the policy is used.

**Fix and verify.** Remove the fallback or retire the unused policy. Keep the parked item recoverable and show its location if recycling fails. Require a separate permanent-delete decision consistent with [agent deletion](../apps/shell/src/main/directory-actions/filesystem-actions.ts#L82). Mock a rejected trash operation for both files and directories and verify recovery.

### 5. Markdown heading gaps break direct reads and fallback search

**Reproduced in memory.** A document starting with `## Sales`, a blank line and `Revenue grew.` produces a missing ancestor in [markdownBlocks](../packages/file-parse/src/rag-text.ts#L9). The heading array contains `undefined`, which becomes `null` after a JSON round trip. [Section selection](../apps/shell/src/main/rag/document-read.ts#L8) throws on `normalize` and [direct search metadata](../apps/shell/src/main/rag/document-read.ts#L169) throws on `slice`. Both failed on fresh and round-tripped data. [Chunking](../apps/shell/src/main/rag/chunks.ts#L42) already filters missing headings, so indexing can succeed while direct access fails. [Search](../apps/shell/src/main/rag/engine.ts#L504) turns the error into a file warning and loses the candidate.

**Fix and verify.** Preserve heading depth internally and emit only valid strings. Validate or migrate cached documents as well. Test an initial H2, an H1 followed by H3, sibling sections and both fresh and cached reads. Assert the same section and supporting passage are available through each path.

### 6. A single unavailable file can block a whole search

**Code trace.** [Selected search](../apps/shell/src/main/rag/service.ts#L714) validates every path with the [default 64 MiB document limit](../apps/shell/src/main/directory-actions/file-safety.ts#L70) before dispatching the worker. A missing file or a 65 MiB sibling can prevent retrieval for a valid small document. The worker's [per-file handling](../apps/shell/src/main/rag/engine.ts#L504) cannot help when dispatch never happens.

The same limit appears in [historical evidence validation](../apps/shell/src/main/directory-actions/manager.ts#L1046) before analytical verification. [Analysis defaults to 2,048 MiB](../apps/shell/src/shared/analytics-api.ts#L83). A large eligible table can support a fresh calculation and later lose its evidence during history validation.

**Fix and verify.** Keep workspace permissions strict. For authorized paths, apply the relevant operation's limits and return searched, skipped and unavailable files with reasons. Route analytical history through its own generation and size checks. Test mixed selections, revoked roots and a valid large table across a conversation restart. A partial search must never be presented as exhaustive.

## Medium priority

### 7. Search can return an empty citation for a real Unicode match

**Reproduced in memory.** [directHit](../apps/shell/src/main/rag/document-read.ts#L125) searches normalized, lowercased text and uses the match position to slice the original string. The ligature `ﬃ` expands to three characters under NFKC. With 600 such ligatures followed by ` target`, searching for `target` with a 1,200-character budget returned a hit with an empty excerpt. Smaller offsets can silently shift a citation away from the evidence.

**Fix and verify.** Map matched spans back to the original text or search bounded windows that retain original offsets. Check that body matches include supporting text. Test ligatures, composed and decomposed characters, case expansion and matches near the end of a long block.

### 8. Completed refresh registrations can disappear after restart

**Measured size mismatch.** The [writer](../apps/shell/src/main/prepared-files/refresh.ts#L184) serializes up to [4,096 paths](../apps/shell/src/main/prepared-files/refresh.ts#L56) without a byte limit. The [loader](../apps/shell/src/main/prepared-files/refresh.ts#L144) silently returns above 2,097,152 bytes. A synthetic version-1 manifest with 4,096 numbered CSVs, a 133-character folder path, two 64-character hashes, a 64-character search profile and an empty analysis profile measured **2,296,781 bytes**. This measures serialization only. The restart consequence follows from the loader. A later save could replace the ignored registrations. [Index completion](../apps/shell/src/main/rag/service.ts#L566) also suppresses enrollment errors.

**Fix and verify.** Use a durable table or enforce the same bytes and count on both sides. Preserve unreadable state for recovery and report indexing success separately from refresh enrollment. Round-trip near-limit, long Unicode path and oversized manifests through an actual restart.

### 9. Recreated paths inherit automatic preparation

**Policy, explicitly tested.** After confirmed absence, [refresh cleanup](../apps/shell/src/main/prepared-files/refresh.ts#L400) removes derived data and blanks the hash while retaining the path. [Refresh](../apps/shell/src/main/prepared-files/refresh.ts#L349) prepares a later file with that name. The [existing test](../apps/shell/tests/prepared-file-refresh.test.ts#L203) expects this. Workspace and matching-profile checks still apply. With a remote embedding profile, an unrelated replacement could be submitted under the earlier selection. No network transmission was tested.

**Decision and verification.** Make path-following explicit in the UI. I recommend suspending preparation after confirmed deletion until the user reselects the file, especially for remote embeddings. Preserve normal atomic editor saves, confirmed renames and temporarily disconnected roots. Test those cases separately from deletion followed by unrelated recreation.

### 10. Temporary extraction failures can persist across indexing attempts

**Code trace.** [PDF and image extraction](../packages/file-parse/src/rag.ts#L169) can yield usable content alongside warnings about missing pages or captions. [Unchanged-file detection](../apps/shell/src/main/rag/engine.ts#L311) accepts an embedded record with the same profile, hash and document record. The [extraction cache](../apps/shell/src/main/rag/extraction.ts#L62) keys on parser version and applicable vision settings. Restoring a previously unavailable OCR helper alone need not invalidate the result.

**Fix and verify.** Distinguish retryable omissions from expected format limits. Record extraction capabilities and offer a re-extract action that bypasses both caches. Simulate one unreadable page, restore the helper, and verify that the missing page appears without changing source bytes. Keep the previous generation available until the new one is complete.

### 11. Cancelling one reader can interrupt unrelated requests

**Code trace.** [Reader requests](../apps/shell/src/main/rag/service.ts#L235) share a [queued worker](../apps/shell/src/main/rag/worker.ts#L22). [Abort](../apps/shell/src/main/rag/service.ts#L296) posts the request ID and immediately terminates the reader worker. [Timeout](../apps/shell/src/main/rag/service.ts#L341) also drops it. Other reads, searches or status requests using that worker can fail together.

**Fix and verify.** Cancel queued jobs by ID, allow cooperative cancellation of active work and reserve termination for an unresponsive worker. Separate queue wait from runtime. Start two reads plus a status request and cancel each in turn. Verify the other requests complete and no write operation is replayed blindly.

### 12. A partial batch deletion loses the successful subset in the UI

**Code trace.** The [delete handler](../apps/shell/src/main/index.ts#L2052) records successful file removals and then throws if any failed. The [dialog](../apps/shell/src/renderer/src/explorer/ExplorerHome.tsx#L1529) skips subsequent folder operations and success cleanup, refreshes the view and retains the original request. A retry can include paths already trashed.

**Fix and verify.** Return completed, failed and unattempted items. Reconcile selection, history and clipboard for each success. Retry only remaining reviewed items and revalidate identity. Test one unlocked file, one locked file and one folder in the same selection.

### 13. Cleanup errors can misreport or damage committed work

**Code trace.** [File publication](../apps/shell/src/main/directory-actions/file-safety.ts#L124) can successfully link a destination and then reject because removing the temporary link fails. [Table import](../apps/shell/src/main/analytics/importer.ts#L393) calls [replaceFile](../apps/shell/src/main/analytics/store.ts#L167), which commits the new generation. If dropping an unused draft then fails, the catch block still attempts to drop every created table, including tables referenced by the committed generation. An error deleting the staging directory in `finally` can also mask the real outcome.

**Fix and verify.** Separate preparation, publication and cleanup. Track which resources have transferred to the committed result. Restrict rollback to unpublished resources and report cleanup warnings separately. Inject a failure after publishing the link, after committing a mixed empty/populated workbook and during staging cleanup. Assert the published file and all referenced tables remain usable.

### 14. A truncated keyword scan can prune valid entries

**Code trace.** The [directory keyword worker](../apps/shell/src/main/directory-file-index/worker.ts#L47) stores only 50 warnings. Its [pruning decision](../apps/shell/src/main/directory-file-index/worker.ts#L73) searches those messages for cap or depth text. If 50 linked-entry warnings arrive first, the truncation warning is discarded. Valid unseen entries can then be removed from this search index. The original files remain intact.

**Fix and verify.** Track scan completeness independently of user messages. Once incomplete, a scan must never prune unseen entries. Seed an existing index, emit 50 skipped-entry warnings, hit each limit and verify the unseen rows survive. Confirm a fully completed scan still prunes deleted files.

### 15. Repeated chat reads still process the whole file

**Code trace, performance impact unmeasured.** [The run manager](../apps/shell/src/main/directory-actions/manager.ts#L1116) hashes the source before and after each read. [The extractor](../apps/shell/src/main/rag/extraction.ts#L59) hashes again, then inflates and parses the whole cached document on a hit. [Range selection](../apps/shell/src/main/rag/document-read.ts#L71) walks document blocks. Repeated short reads can therefore cost several full-file passes each, even with no additional format parsing.

**Fix and verify.** Measure bytes read, decompressions, latency and peak memory across consecutive requests. Consider a bounded decoded snapshot per run and indexed block offsets. Preserve access checks, detect changing files and revalidate the source before using evidence in an answer.

## Recommended delivery order

1. Protect original bytes and recoverability in PDF split, editor saves, transfers and replacement. Add fault-injection tests before changing the shared writer.
2. Correct Markdown and Unicode evidence, mixed-selection handling and analytical history. Give users and agents the same per-file coverage summary.
3. Harden refresh persistence, deletion semantics, partial extraction retries, cancellation and cleanup. Include restart and concurrent-request tests.
4. Fix scan completeness and measure repeated reads before optimizing caches.

## Validation record

| Targeted suite | Passed |
| --- | ---: |
| Shell directory actions, chat, retrieval, preparation, sources, Explorer, file indexes, exports and analytics | 546 |
| Shared file parser | 178 |
| Electron atomic writes and staged saves | 17 |
| Project source catalog | 5 |
| RAG tools | 41 |
| **Total** | **787** |

All commands below exited successfully. The Markdown and Unicode reproductions called the parser and document reader directly. The manifest probe measured synthetic JSON in memory. These checks were separate from the passing regression suites.

```powershell
npm.cmd exec -w @nawa/shell -- vitest run --maxWorkers=4 tests/directory- tests/rag- tests/prepared- tests/source- tests/file-capabilities tests/file-targets tests/file-engines tests/folder- tests/export-atomicity tests/explorer-file-chat-menu tests/analytics-preparation tests/analytics-service tests/analytics-store tests/analytics-review tests/analytics.test.ts tests/analytics-efficiency tests/file-index-store tests/file-index-truncated-scan
npm.cmd exec -w @nawa/file-parse -- vitest run
npm.cmd exec -w @nawa/electron-utils -- vitest run tests/atomic-write tests/staged-save
npm.cmd exec -w @nawa/project-store -- vitest run tests/source-catalog
node tools/rag/test.mjs
```

**Original review limits.** The initial review did not exercise a packaged Electron UI, actual cross-volume failures, remote embedding providers, real power loss or a full restart with an oversized manifest. It did not certify every format, platform, browser path or third-party parser. Source links refer to the working tree at review time. The implementation follow-up above records subsequent changes and tests.
