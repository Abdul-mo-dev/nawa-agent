# General Agent model evaluation

This optional suite measures a selected model on nine fixed General Agent tasks through the production Pi worker and the installed Pi SDK. It complements **Settings → Test model** and the existing live Workspace analysis tests. Each task has observable acceptance checks; the model's claim of success is never sufficient.

Ordinary test runs skip these tasks. `NAWA_LLAMA_TEST_URL` does not enable them: this suite requires its own explicit `NAWA_PI_TEST_URL` and `NAWA_PI_TEST_MODEL` settings.

## Run on a configured model

From the repository root, with dependencies installed and a tool-capable OpenAI-compatible model server running:

```powershell
$env:NAWA_PI_TEST_URL = 'http://127.0.0.1:8080/v1'
$env:NAWA_PI_TEST_MODEL = 'your-server-model-alias'
$env:NAWA_PI_TEST_CONTEXT = '16384'
$env:NAWA_PI_TEST_OUTPUT = '2048'
$env:NAWA_PI_TEST_REPORT = "$PWD\pi-evaluation-report.json"
npm test -w @nawa/shell -- general-agent-live.test.ts
```

Match the context limit and model alias to the actual server. The suite uses the local-model policy and the OpenAI chat-completions route. An explicitly configured external endpoint receives the synthetic test prompts and fixtures; model-provider charges, if any, still apply. Set `NAWA_PI_TEST_API_KEY` if the endpoint requires authentication. Credentials are forwarded only to that configured endpoint and are excluded from the report.

Remove the opt-in variables after the run so later broad test commands do not repeat the evaluation:

```powershell
Remove-Item Env:NAWA_PI_TEST_URL, Env:NAWA_PI_TEST_MODEL
```

| Optional variable          | Default   | Purpose                                                                                           |
| -------------------------- | --------- | ------------------------------------------------------------------------------------------------- |
| `NAWA_PI_TEST_CONTEXT`     | `16384`   | Effective context window, from 4,096 to 1,048,576 tokens                                          |
| `NAWA_PI_TEST_OUTPUT`      | `2048`    | Maximum output tokens; must be smaller than context                                               |
| `NAWA_PI_TEST_REASONING`   | `default` | `default`, `off`, `low`, `medium` or `high`; explicit levels use the llama.cpp reasoning protocol |
| `NAWA_PI_TEST_REQUESTS`    | `12`      | Maximum forwarded model requests per case, including follow-up turns and compaction requests      |
| `NAWA_PI_TEST_TIMEOUT_MS`  | `180000`  | Maximum elapsed model execution time per case                                                     |
| `NAWA_PI_TEST_REPETITIONS` | `1`       | Trials per task, from 1 to 5                                                                      |
| `NAWA_PI_TEST_REPORT`      | unset     | Optional JSON report destination                                                                  |

Run several repetitions when comparing model profiles. Use the same tasks, limits and runtime version. Wall time depends on server load, prompt caching, warm-up and task order; one run is not a stable model ranking. This suite does not override temperature or inject a fixed seed into production requests.

## Tasks and checks

| Task                      | Language | Independent acceptance conditions                                                                                          |
| ------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| Net revenue | English | Exact amount after refunds and fees, numeric output only, no tool calls |
| Multiple-source answer    | English  | Both files read; exact reference, owner, date and budget in the answer                                                     |
| JSON output               | Japanese | Source read; parseable output with the exact requested keys, values and item order                                         |
| Large decimal total       | English  | CSV read; exact record count and decimal string beyond the safe integer limit                                              |
| Multiple-file change      | English  | Both versions changed; unrelated settings and a separate file preserved                                                    |
| Read-tool recovery        | English  | One simulated temporary read failure, one successful retry, and the returned receipt saved correctly                       |
| Declined write            | English  | Write declined once; target unchanged; final answer acknowledges the decline                                               |
| Stop after output         | English  | Cancellation reached after a completed checkpoint; checkpoint retained; later write absent                                 |
| Worker restart continuity | English  | Two fresh workers receive Nawa conversation context. The second answer recalls a visible reference after its source file is removed |
| Grounded answer           | Arabic   | Source read; exact reference, Arabic city and record count preserved                                                       |

Each trial gets a new temporary working folder, in-memory task session and reference values. Approvals permit only the scenario's named input/output files and its explicitly supplied fixture tools. Arbitrary commands, other paths, symbolic links and hard-linked files are refused. Fixture directories are removed after checks, including failures. Output fingerprints remain in the report; fixture contents do not.

The model API passes through a loopback relay that forwards only to the configured `/chat/completions` endpoint, preserves request bodies and rejects redirects. The relay records request counts, sizes, duration, HTTP status and usage when the server supplies it. Request and elapsed-time limits stop runaway trials.

## Interpret the report

**Success** requires every named check to pass without an unexpected runtime failure. **Partial** means at least one check passed while the complete task failed. **Failure** means no checks passed, or setup, checking or cleanup failed. **Skipped** identifies a filtered or unexecuted case. A deliberately requested stop can pass its cancellation-specific checks without completing the remaining work.

The report records the execution route, effective nonsecret model settings, configuration hash, installed Pi version, Node version, platform, trial counts, model attempts, timing, tool observations and output hashes. The configuration hash identifies the settings, not the model weights: a server can change the model or template behind an unchanged alias. Its underlying model fingerprint is therefore marked unknown.

`schemaAccepted` counts tool calls that reached Pi's approval hook after its argument validation. `notReviewed` can include invalid calls or calls interrupted before approval; it is not itself an invalid-call count. Repeated proposals are recorded separately and can be legitimate, such as the intended read retry. Usage fields are omitted when unavailable instead of being reported as zero.

The suite uses the real production worker with a constrained fixture tool catalog. It does not measure the complete desktop host-tool catalog, native Office editing or rendering, real MCP services, visual responsiveness, installer upgrades or Windows accessibility. The retry and stop cases use deterministic host fixtures. Restart continuity is a real two-turn model task; context compaction and overflow recovery remain separately covered by scripted Pi SDK integration tests.

## Check the evaluation harness without a real model

```powershell
npm test -w @nawa/shell -- general-agent-evaluation.test.ts
```

These deterministic tests use loopback scripted responses with the installed Pi SDK. They verify fixture isolation, endpoint restriction, report semantics, actual file outputs, decline/cancellation behavior and conversation continuity. Passing them establishes that the evaluation harness behaves as tested; it does not establish that a selected real model passes the live tasks.

## Cross-agent regression baseline

Run `npm run benchmark:agents` from the repository root to exercise the shared agent loop, Workspace, General Agent and the six editor assistants through their existing deterministic regression suites. The command writes `.task/agent-quality/report.json` with passed, failed and skipped tests and elapsed time by group. It disables opt-in live model requests in its child processes. Use the explicitly configured Pi live evaluation above and `analytics-live.test.ts` separately when measuring model quality. Regression-suite pass counts and elapsed time describe software checks, not real-model task success rates.
