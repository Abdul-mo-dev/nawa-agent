# Nawa patterns update

This update adds customizable decorative patterns to Nawa. Open **Settings → General → Appearance** to select geometric arabesque, floral arabesque, minimal lattice, or None; choose intensity and color; and enable the empty-chat, empty-directory, and optional sidebar placements.

The default is geometric arabesque at subtle intensity, using the theme color, enabled for empty chat and directory panels. The sidebar accent is off. Both chat modes share the same saved preferences.

## Choose an installation method

| Situation | Use |
| --- | --- |
| Clean Git checkout of a supported source version | The PowerShell helper below selects one patch using the exact committed source tree. |
| Different source version, uncommitted changes, or no Git repository | Extract **Nawa-Patterns-Source.zip** into a new, empty directory. It contains the complete updated source. |
| Update already applied | The helper recognizes the committed target tree or a matching baseline-specific reverse check and leaves files unchanged. |

Keep your current checkout separately when using the complete source ZIP. The ZIP contains source code; it is not a Windows installer. Do not extract it over an existing checkout or apply a patch to the already-updated ZIP.

## Apply the update on Windows

Install Git for Windows and use Windows PowerShell **5.1 or newer**. Extract the entire update kit so these files remain together:

- `Apply-Nawa-Patterns.ps1`
- `manifest.json`
- `Nawa-Patterns-From-Review-Fixes.patch`
- `Nawa-Patterns-From-Updated-Source.patch`
- `Nawa-Patterns-Cumulative.patch`

Run this from any directory, adjusting the paths if necessary:

```powershell
& "$env:USERPROFILE\Downloads\Nawa-Patterns-Update\Apply-Nawa-Patterns.ps1" -RepositoryPath 'C:\Users\abdul\source\repos\Nawa-agent'
```

The helper verifies the patch SHA-256 checksums against `manifest.json`, reads the complete `HEAD` tree, and selects the corresponding patch:

| Patch | Supported starting revision |
| --- | --- |
| `Nawa-Patterns-From-Review-Fixes.patch` | Review fixes: `ba4d60f5a45735b14454d9d3b6fb9a361e3b315e` |
| `Nawa-Patterns-From-Updated-Source.patch` | Earlier updated source: `598f8c45676473a7b74bb4811386784d027a7a37` |
| `Nawa-Patterns-Cumulative.patch` | Original supported GitHub revision: `74a7c59812894f1be25a520909a9279b9e961ec9` |

An equivalent imported commit is accepted when its complete tree identifier matches the manifest. Hunk compatibility alone does not select a patch. For a new application, tracked files and the staging area must be clean. Unrelated untracked files are preserved; Git rejects an untracked file that conflicts with a file the patch would create.

The helper runs `git apply --check`, applies **one** patch, then verifies it with a reverse check. It leaves the changes **unstaged and uncommitted**. It does not stash, reset, clean, force application, change branches, or create commits. Review the result with:

```powershell
git -C 'C:\Users\abdul\source\repos\Nawa-agent' status --short
git -C 'C:\Users\abdul\source\repos\Nawa-agent' diff
```

If PowerShell execution policy blocks the helper, use the complete source ZIP or your normal trusted-script procedure. The helper does not change execution policy.

## Install dependencies and run

The project requires **Node.js 22.19.0 or newer** and **npm 10 or newer**. Close the running Nawa application, then enter the updated repository root—the directory containing the root `package.json`:

```powershell
Set-Location 'C:\Users\abdul\source\repos\Nawa-agent'
node --version
npm --version

npm ci
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Resolve that error before continuing.' }

npm run dev
```

When using `Nawa-Patterns-Source.zip`, substitute the newly extracted source directory in `Set-Location`. Development startup builds stale preloads and starts the application. Fully restart Nawa after updating: a renderer refresh alone cannot replace the main process or preload.

Optional local verification:

```powershell
npm run typecheck -w @nawa/shell
npm test -w @nawa/shell -- tests/appearance-preferences.test.ts tests/appearance-ipc.test.ts tests/appearance-store.test.ts
npm run build -w @nawa/shell
```

## If the helper stops

| Exit code | Meaning |
| --- | --- |
| `0` | Update applied and verified, or already present. |
| `1` | Missing prerequisites/files, checksum or manifest failure, or Git application/verification error. Read the displayed message. |
| `2` | Unsupported committed source tree, or the supported patch fails its working-tree check. |
| `3` | Local tracked changes or ambiguous patch state prevent a safe application. |

A failed check does not alter the checkout. If an actual apply was attempted and verification failed, inspect `git status --short` and `git diff` before retrying. Use the full source ZIP in a separate directory if your baseline differs. For diagnosis, collect:

```powershell
git rev-parse HEAD
git rev-parse 'HEAD^{tree}'
git status --short
```

**Validation limit:** the helper uses PowerShell 5.1-compatible syntax, but PowerShell was unavailable in the implementation environment, so the script itself was not executed there. The implementation report records the separate source, patch, build, and test checks that were run.
