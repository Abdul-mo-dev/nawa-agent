#Requires -Version 5.1
<#
.SYNOPSIS
Applies the Nawa patterns update to an exact supported source tree.
.DESCRIPTION
Keep this script, manifest.json and all three patches in the same directory.
The manifest supplies baseline tree identifiers and patch SHA-256 checksums.
The script leaves changes unstaged and uncommitted. It never stashes, resets,
cleans, force-applies, or switches branches.
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateNotNullOrEmpty()]
    [string]$RepositoryPath = '.'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:NawaApplyStarted = $false
$script:NawaSourceZip = 'Nawa-Patterns-Source.zip'

function Invoke-NawaGit {
    param([Parameter(Mandatory = $true)][string[]]$Arguments)

    # Native stderr is an ErrorRecord in Windows PowerShell 5.1. A failed
    # read-only Git check must be returned with its exit code, not thrown here.
    $savedPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $lines = @(& $script:NawaGitExecutable -C $script:NawaRepositoryRoot @Arguments 2>&1)
        $nativeExitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $savedPreference
    }
    [pscustomobject]@{
        ExitCode = [int]$nativeExitCode
        Output = (($lines | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine)
    }
}

function Show-NawaGitOutput {
    param($Result)
    if (-not [string]::IsNullOrWhiteSpace($Result.Output)) { Write-Host $Result.Output }
}

function Get-NawaGitValue {
    param([Parameter(Mandatory = $true)][string[]]$Arguments)
    $result = Invoke-NawaGit -Arguments $Arguments
    if ($result.ExitCode -ne 0) {
        Show-NawaGitOutput -Result $result
        throw ('Git could not complete: ' + ($Arguments -join ' '))
    }
    return $result.Output.Trim()
}

function Get-NawaTrackedStatus {
    return Get-NawaGitValue -Arguments @('status', '--porcelain=v1', '--untracked-files=no', '--ignore-submodules=none')
}

function Test-NawaPatchHash {
    param([Parameter(Mandatory = $true)]$Patch)
    $actual = (Get-FileHash -LiteralPath $Patch.Path -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $Patch.Sha256) {
        throw ('Checksum mismatch for ' + $Patch.Patch + '. Extract a fresh copy of the complete update kit.')
    }
}

function Show-NawaSourceAlternative {
    Write-Host ('Use ' + $script:NawaSourceZip + ' in a new, empty directory for the complete updated source.')
    Write-Host 'Keep the existing checkout separately; do not extract the ZIP over it.'
}

try {
    $gitCommand = Get-Command -Name git -CommandType Application -ErrorAction Stop
    $script:NawaGitExecutable = $gitCommand.Path

    $resolvedPath = Resolve-Path -LiteralPath $RepositoryPath -ErrorAction Stop
    if ($resolvedPath.Provider.Name -ne 'FileSystem' -or
        -not (Test-Path -LiteralPath $resolvedPath.ProviderPath -PathType Container)) {
        throw 'RepositoryPath must identify an existing filesystem directory.'
    }
    $script:NawaRepositoryRoot = $resolvedPath.ProviderPath
    if ((Get-NawaGitValue -Arguments @('rev-parse', '--is-inside-work-tree')) -ne 'true') {
        throw 'This directory is not a Git working tree. Pass the existing Nawa repository with -RepositoryPath.'
    }
    # Relative parent components avoid decoding a Unicode Windows path from
    # native stdout. Git commands below always run from the repository root.
    $parents = Get-NawaGitValue -Arguments @('rev-parse', '--show-cdup')
    if (-not [string]::IsNullOrWhiteSpace($parents)) {
        $script:NawaRepositoryRoot = [System.IO.Path]::GetFullPath(
            (Join-Path -Path $script:NawaRepositoryRoot -ChildPath $parents)
        )
    }

    $manifestPath = Join-Path -Path $PSScriptRoot -ChildPath 'manifest.json'
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
        throw 'Missing manifest.json. Extract the entire update kit into one directory.'
    }
    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ([string]$manifest.commit -notmatch '^[a-fA-F0-9]{40}$' -or
        [string]$manifest.tree -notmatch '^[a-fA-F0-9]{40}$' -or
        [string]$manifest.source_zip -ne $script:NawaSourceZip) {
        throw 'The manifest does not contain the expected target identifiers and source ZIP name.'
    }
    $targetTree = ([string]$manifest.tree).ToLowerInvariant()
    $expectedBaselines = @{
        'Nawa-Patterns-From-Review-Fixes.patch' = 'ba4d60f5a45735b14454d9d3b6fb9a361e3b315e'
        'Nawa-Patterns-From-Updated-Source.patch' = '598f8c45676473a7b74bb4811386784d027a7a37'
        'Nawa-Patterns-Cumulative.patch' = '74a7c59812894f1be25a520909a9279b9e961ec9'
    }
    $patches = @()
    $seenPatches = @{}
    foreach ($baseline in @($manifest.baselines)) {
        $patchName = [string]$baseline.patch
        if (-not $expectedBaselines.ContainsKey($patchName) -or
            [string]$baseline.commit -ne $expectedBaselines[$patchName] -or
            [string]$baseline.tree -notmatch '^[a-fA-F0-9]{40}$' -or
            [string]$baseline.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or
            [string]::IsNullOrWhiteSpace([string]$baseline.name) -or
            $seenPatches.ContainsKey($patchName)) {
            throw 'The manifest has an unknown, incomplete, or duplicate baseline entry.'
        }
        $seenPatches[$patchName] = $true
        $patchPath = Join-Path -Path $PSScriptRoot -ChildPath $patchName
        if (-not (Test-Path -LiteralPath $patchPath -PathType Leaf)) {
            throw ('Missing ' + $patchName + '. Extract all three patch files beside the helper.')
        }
        $patch = [pscustomobject]@{
            Name = [string]$baseline.name
            Commit = ([string]$baseline.commit).ToLowerInvariant()
            Tree = ([string]$baseline.tree).ToLowerInvariant()
            Patch = $patchName
            Path = $patchPath
            Sha256 = ([string]$baseline.sha256).ToLowerInvariant()
        }
        Test-NawaPatchHash -Patch $patch
        $patches += $patch
    }
    if ($patches.Count -ne $expectedBaselines.Count) {
        throw 'The update manifest must contain all three supported baselines.'
    }

    $headCommit = Get-NawaGitValue -Arguments @('rev-parse', '--verify', 'HEAD')
    $headTree = Get-NawaGitValue -Arguments @('rev-parse', '--verify', 'HEAD^{tree}')
    $trackedStatus = Get-NawaTrackedStatus
    Write-Host ('Repository: ' + $script:NawaRepositoryRoot)
    Write-Host ('HEAD commit: ' + $headCommit)
    Write-Host ('HEAD tree:   ' + $headTree)

    if ($headTree -eq $targetTree) {
        if ([string]::IsNullOrWhiteSpace($trackedStatus)) {
            Write-Host 'Already updated: the committed source tree exactly matches this delivery.' -ForegroundColor Green
            Write-Host 'No changes were made.'
            exit 0
        }
        $featurePatch = @($patches | Where-Object { $_.Patch -eq 'Nawa-Patterns-From-Review-Fixes.patch' })[0]
        $reverse = Invoke-NawaGit -Arguments @('apply', '--reverse', '--check', '--whitespace=nowarn', '--', $featurePatch.Path)
        if ($reverse.ExitCode -eq 0) {
            Write-Host 'The pattern update is already present. The repository also has uncommitted tracked changes.' -ForegroundColor Green
            Write-Host 'No changes were made. Review git status --short and git diff before further updates.'
            exit 0
        }
        Write-Host 'HEAD is the updated revision, but local edits overlap the pattern update. No changes were made.' -ForegroundColor Yellow
        Write-Host $trackedStatus
        Show-NawaSourceAlternative
        exit 3
    }

    # Complete committed source content selects the patch, not a subset of
    # matching hunk context. Equivalent imported commits may share this tree.
    $baselineMatches = @($patches | Where-Object { $_.Tree -eq $headTree })
    if ($baselineMatches.Count -eq 0) {
        Write-Host 'The committed source tree is not a supported baseline. No patch was applied.' -ForegroundColor Yellow
        foreach ($patch in $patches) {
            Write-Host ($patch.Name + ': ' + $patch.Commit + ' (tree ' + $patch.Tree + ')')
        }
        Show-NawaSourceAlternative
        exit 2
    }
    if ($baselineMatches.Count -ne 1) {
        Write-Host 'The manifest maps this source tree to multiple patches. No changes were made.' -ForegroundColor Yellow
        Show-NawaSourceAlternative
        exit 3
    }
    $selected = $baselineMatches[0]
    Write-Host ('Matched baseline: ' + $selected.Name)
    Write-Host ('Selected patch: ' + $selected.Patch)
    $forward = Invoke-NawaGit -Arguments @('apply', '--check', '--whitespace=nowarn', '--', $selected.Path)
    $reverse = Invoke-NawaGit -Arguments @('apply', '--reverse', '--check', '--whitespace=nowarn', '--', $selected.Path)
    if ($forward.ExitCode -eq 0 -and $reverse.ExitCode -eq 0) {
        Write-Host 'Both forward and reverse checks passed. Patch state is ambiguous; no changes were made.' -ForegroundColor Yellow
        Show-NawaSourceAlternative
        exit 3
    }
    if ($reverse.ExitCode -eq 0) {
        Write-Host 'Already applied: this baseline-specific patch passes the reverse check.' -ForegroundColor Green
        Write-Host 'No changes were made. The update may be uncommitted; review git status --short and git diff.'
        exit 0
    }
    if (-not [string]::IsNullOrWhiteSpace($trackedStatus)) {
        Write-Host 'Tracked files or the staging area contain local changes. No patch was applied.' -ForegroundColor Yellow
        Write-Host $trackedStatus
        Write-Host 'Preserve your work before using a clean matching checkout. The helper does not stash or commit it.'
        Show-NawaSourceAlternative
        exit 3
    }
    if ($forward.ExitCode -ne 0) {
        Write-Host 'The committed baseline matches, but Git cannot apply the patch to this working tree.' -ForegroundColor Yellow
        Show-NawaGitOutput -Result $forward
        Write-Host 'No patch was applied. Check the diagnostics for an existing untracked file or working-tree difference.'
        Show-NawaSourceAlternative
        exit 2
    }

    # Recheck the exact input and working-tree state immediately before applying.
    Test-NawaPatchHash -Patch $selected
    if ((Get-NawaGitValue -Arguments @('rev-parse', '--verify', 'HEAD^{tree}')) -ne $headTree -or
        -not [string]::IsNullOrWhiteSpace((Get-NawaTrackedStatus))) {
        throw 'The checkout changed during validation. The patch was not applied.'
    }
    $finalCheck = Invoke-NawaGit -Arguments @('apply', '--check', '--whitespace=nowarn', '--', $selected.Path)
    if ($finalCheck.ExitCode -ne 0) {
        Show-NawaGitOutput -Result $finalCheck
        throw 'The final patch check failed. The patch was not applied.'
    }

    $script:NawaApplyStarted = $true
    $applied = Invoke-NawaGit -Arguments @('apply', '--whitespace=nowarn', '--', $selected.Path)
    if ($applied.ExitCode -ne 0) {
        Show-NawaGitOutput -Result $applied
        throw 'Git reported an application failure. Inspect git status and git diff before retrying.'
    }
    $verified = Invoke-NawaGit -Arguments @('apply', '--reverse', '--check', '--whitespace=nowarn', '--', $selected.Path)
    if ($verified.ExitCode -ne 0) {
        Show-NawaGitOutput -Result $verified
        throw 'The patch applied, but its reverse verification failed. Inspect the working tree before continuing.'
    }
    Write-Host ('Applied and verified: ' + $selected.Patch) -ForegroundColor Green
    Write-Host 'Changes are unstaged and uncommitted. Review git status --short and git diff.'
    Write-Host 'Follow README.md to install dependencies and launch the updated application.'
    exit 0
}
catch {
    Write-Host ('Error: ' + $_.Exception.Message) -ForegroundColor Red
    if ($script:NawaApplyStarted) {
        Write-Host 'An apply was attempted. Inspect git status and git diff before retrying; nothing was reset or cleaned.'
    }
    Show-NawaSourceAlternative
    exit 1
}
