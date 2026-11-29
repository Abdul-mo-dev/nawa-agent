# Local validation and resource checks

Run from the repository root after installing the locked dependencies.

## Browser file acceptance

Build the local engine and all browser editor bundles with `npm run browser:build`, then run `npm run validate:browser-files`. The Chromium runtime must be installed (`npx playwright install chromium`). Tests use isolated mounted folders and profiles.

The suite imports and edits ODT, OTT, ODP, OTP, OTS, ODS, XLSB, XLTX and XLTM. It saves a modern copy, inspects the package, verifies the source remains unchanged, checks VBA preservation for XLTM, and reopens the output. Password-protected modern Excel packages must receive an explicit desktop-only refusal. The command also runs the linked-note browser regression.

## OS-protected credentials

Build the desktop app (`npm run build:all`) and run `npm run validate:credentials`. This launches two independent Electron processes using one fresh profile. Generated fixture credentials must remain encrypted on disk, decrypt using the real OS backend after restart, stay masked in public settings, and authenticate the selected model against a loopback-only fixture server. No real provider credentials or external model calls are used. An unavailable OS backend fails the test.

## File-handling resource measurements

Run `npm run benchmark:files` after building the native workbook engine. It generates synthetic workbooks and profiles each operation in a separate Node process with a 1,536 MiB V8 old-space limit and a two-minute timeout. Cases exercise 500,000 worksheet cells, 100,000 shared strings (including a high referenced index), and 100,000 styles. Both bounded indexing and complete attachment extraction are measured. Native workbook open, first viewport and complete indexing are measured separately.

Each result records input and extracted-text hashes, elapsed time, baseline/peak Node RSS, event-loop delay and native-process peak memory where applicable. Windows uses the OS lifetime peak working-set counter; Linux uses `/proc` high-water RSS. Other platforms can report a resident sample, which does not qualify as a peak measurement for the checked native case.

The checked cases allow 384 MiB peak memory per Node/native process and 250 ms maximum event-loop delay. These are regression budgets for these fixtures, not universal guarantees for arbitrary files or machines. Run on a reasonably idle host before investigating a budget failure. Fixture files are reused in the output directory; use a fresh directory after changing fixture generation.

Custom output and shared fixture directories:

```sh
node tools/validation/profile-file-handling.mjs .task/profile-run .task/profile-inputs --check
```

For before/after measurements, `NAWA_PROFILE_XLSX_READER` may identify a local development module exporting a compatible `xlsxToText` function. Both runs should reuse the same fixture directory; compare the input/output hashes before comparing measurements. This override is for the benchmark process only and is not an application setting.

The Windows browser workflow runs browser acceptance and the resource gate. The Windows desktop workflow runs credential restart acceptance. Native Microsoft Office/WPS interoperability and acceptance using a user's real workbook/model remain separate checks requiring those inputs; local synthetic tests do not replace them.
