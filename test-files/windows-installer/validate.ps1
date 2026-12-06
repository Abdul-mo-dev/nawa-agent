param([Parameter(Mandatory = $true)][string]$RunDirectory, [switch]$CleanupOnly, [switch]$Reliability)
$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$runRoot = [IO.Path]::GetFullPath($RunDirectory)
$contractArguments = @((Join-Path $PSScriptRoot 'validation-contract.mjs'), $runRoot)
if ($CleanupOnly) { $contractArguments += '--cleanup-only' }
$validated = & node @contractArguments
if ($LASTEXITCODE -ne 0) { throw 'Validation input checks failed; no installation or cleanup was attempted.' }
$inputs = ($validated -join "`n") | ConvertFrom-Json
$manifest = $inputs.manifest
$installRoot = [IO.Path]::GetFullPath($manifest.installDirectory)
$installer = $inputs.installer
$registry = [Microsoft.Win32.Registry]::CurrentUser
$defaults = @()
$report = [ordered]@{
  schemaVersion = 2; testedAt = [DateTime]::UtcNow.ToString('o'); installed = $false; associations = 0
  reinstalled = $false; upgraded = $false; uninstalled = $false; defaultsRestored = $false; pathRestored = $false; passed = $false
  candidateVersion = $manifest.version; candidateBuildFingerprint = $manifest.build.fingerprint; candidateInstallerSha256 = $inputs.currentSha256
  upgrade = [ordered]@{ status = 'not-run'; reason = 'No previous validation installer was supplied.' }
}
if ($manifest.previous) {
  $report.upgrade = [ordered]@{
    status = 'not-run'; kind = $inputs.upgradeKind
    previousVersion = $manifest.previous.version; candidateVersion = $manifest.version
    previousSourceRevision = $manifest.previous.sourceRevision; candidateSourceRevision = $manifest.sourceRevision
    previousBuildFingerprint = $manifest.previous.build.fingerprint; candidateBuildFingerprint = $manifest.build.fingerprint
    previousInstallerSha256 = $inputs.previousSha256; candidateInstallerSha256 = $inputs.currentSha256
  }
}

function Read-Value($keyPath, $valueName) {
  $key = $registry.OpenSubKey($keyPath)
  try {
    if ($null -eq $key) { return @{ keyExists = $false; exists = $false; value = $null; kind = $null } }
    $exists = $key.GetValueNames() -contains $valueName
    if (-not $exists) { return @{ keyExists = $true; exists = $false; value = $null; kind = $null } }
    return @{ keyExists = $true; exists = $true; value = $key.GetValue($valueName, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); kind = $key.GetValueKind($valueName).ToString() }
  } finally { if ($null -ne $key) { $key.Dispose() } }
}
function Restore-Value($keyPath, $valueName, $snapshot) {
  $key = $registry.CreateSubKey($keyPath)
  try {
    if ($snapshot.exists) {
      $value = $snapshot.value
      if ($snapshot.kind -in @('None', 'Binary')) { $value = [byte[]]$value }
      if ($snapshot.kind -eq 'MultiString') { $value = [string[]]$value }
      $key.SetValue($valueName, $value, [Enum]::Parse([Microsoft.Win32.RegistryValueKind], $snapshot.kind))
    }
    else { $key.DeleteValue($valueName, $false) }
  } finally { $key.Dispose() }
}
function Test-SameValue($current, $saved) {
  return $current.exists -eq $saved.exists -and $current.kind -eq $saved.kind -and (ConvertTo-Json -InputObject $current.value -Compress) -ceq (ConvertTo-Json -InputObject $saved.value -Compress)
}
function Read-Tree($keyPath) {
  $key = $registry.OpenSubKey($keyPath)
  if ($null -eq $key) { return }
  try {
    $values = @($key.GetValueNames() | Sort-Object | ForEach-Object { @{ name = $_; snapshot = (Read-Value $keyPath $_) } })
    $children = @($key.GetSubKeyNames() | Sort-Object)
  } finally { $key.Dispose() }
  @{ path = $keyPath; values = $values }
  foreach ($child in $children) { Read-Tree "$keyPath\$child" }
}
function Remove-EmptyKey($keyPath) {
  $key = $registry.OpenSubKey($keyPath)
  if ($null -eq $key) { return }
  try { $empty = $key.ValueCount -eq 0 -and $key.SubKeyCount -eq 0 } finally { $key.Dispose() }
  if ($empty) { $registry.DeleteSubKey($keyPath, $false) }
}
function Run-Installer($file, $arguments) {
  $process = Start-Process -FilePath $file -ArgumentList $arguments -WindowStyle Hidden -PassThru
  if (-not $process.WaitForExit(180000)) { $process.Kill(); throw "Installer timed out: $file" }
  if ($process.ExitCode -ne 0) { throw "Installer returned $($process.ExitCode): $file" }
}
function Assert-InstallerIdentity($file, $expected, $expectedHash) {
  $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($file)
  if ($info.ProductName -cne $expected.name -or $info.ProductVersion -cne $expected.version) { throw "Installer product identity does not match its validation manifest: $file" }
  if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expectedHash) { throw "Installer changed after preflight: $file" }
}
function Install-Verified($file, $expected, $expectedHash) {
  Assert-InstallerIdentity $file $expected $expectedHash
  # NSIS requires /D= to be the final argument, without quotes around its value.
  Run-Installer $file @('/S', '/currentuser', "/D=$installRoot")
  Assert-Installed $expected.version
}
function Run-Runtime($mode) {
  & node (Join-Path $PSScriptRoot 'runtime-smoke.mjs') $runRoot $mode *> (Join-Path $runRoot "$mode.log")
  if ($LASTEXITCODE -ne 0) { throw "Packaged $mode checks failed; see $mode.log." }
}
function Assert-Installed($expectedVersion) {
  if (-not (Test-Path -LiteralPath (Join-Path $installRoot $manifest.executable))) { throw 'Installed executable is missing.' }
  $uninstall = Read-Value "Software\Microsoft\Windows\CurrentVersion\Uninstall\$($manifest.guid)" 'DisplayName'
  if (-not $uninstall.exists -or -not $uninstall.value.StartsWith($manifest.name)) { throw 'Installed app is missing from the per-user uninstall registry.' }
  $version = Read-Value "Software\Microsoft\Windows\CurrentVersion\Uninstall\$($manifest.guid)" 'DisplayVersion'
  if ($version.value -cne $expectedVersion) { throw 'Installed app has the wrong registered version.' }
  foreach ($entry in $manifest.associations) {
    $command = Read-Value "Software\Classes\$($entry.name)\shell\open\command" ''
    $expected = '"' + (Join-Path $installRoot $manifest.executable) + '" "%1"'
    if ($command.value -cne $expected) { throw "Incorrect open command for .$($entry.ext): $($command.value)" }
    $openWith = Read-Value "Software\Classes\.$($entry.ext)\OpenWithProgids" $entry.name
    if (-not $openWith.exists) { throw "Missing OpenWith registration: .$($entry.ext)" }
    $icon = Read-Value "Software\Classes\$($entry.name)\DefaultIcon" ''
    if (-not (Test-Path -LiteralPath $icon.value)) { throw "Missing installed icon for .$($entry.ext): $($icon.value)" }
  }
  foreach ($ext in @('docx', 'xlsx', 'pptx')) {
    $entry = $manifest.associations | Where-Object { $_.ext -eq $ext }
    $template = Read-Value "Software\Classes\.$ext\$($entry.name)\ShellNew" 'FileName'
    if ($template.value -ne (Join-Path $installRoot "resources\shell-new\blank.$ext")) { throw "Invalid .$ext New template registration." }
    if (-not (Test-Path -LiteralPath $template.value)) { throw "Missing .$ext New template." }
  }
  $path = Read-Value 'Environment' 'Path'
  $cliDirectory = Join-Path $installRoot 'resources\cli'
  if (@($path.value.Split(';') | Where-Object { $_ -eq $cliDirectory }).Count -ne 1) { throw 'CLI PATH registration is absent or duplicated.' }
}

$pathBefore = Read-Value 'Environment' 'Path'
if ($CleanupOnly) {
  $backup = Get-Content -LiteralPath (Join-Path $runRoot 'registry-before.json') -Raw | ConvertFrom-Json
  $defaults = @($backup.defaults)
  $pathBefore = $backup.path
  $classTrees = @($backup.classTrees)
} else {
# Check both supplied executable identities before either can alter the machine.
Assert-InstallerIdentity $installer $manifest $inputs.currentSha256
if ($manifest.previous) { Assert-InstallerIdentity $inputs.previousInstaller $manifest.previous $inputs.previousSha256 }
$existingInstall = Read-Value "Software\Microsoft\Windows\CurrentVersion\Uninstall\$($manifest.guid)" 'DisplayName'
if ($existingInstall.keyExists) { throw 'Validation identity is already installed. Clean up its earlier run first.' }
$classTrees = @()
foreach ($entry in $manifest.associations) {
  if (-not $entry.name.StartsWith($manifest.appId + '.') -or -not $manifest.appId.StartsWith('com.nawa.validation.')) { throw 'Refusing a non-validation ProgID.' }
  $key = $registry.OpenSubKey("Software\Classes\$($entry.name)")
  if ($null -ne $key) { $key.Dispose(); throw 'Validation ProgID already exists; use a fresh run directory.' }
  $keyPath = "Software\Classes\.$($entry.ext)"
  $openWith = $registry.OpenSubKey("$keyPath\OpenWithProgids")
  $openWithExisted = $null -ne $openWith
  if ($null -ne $openWith) { $openWith.Dispose() }
  $choice = Read-Value "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$($entry.ext)\UserChoice" 'ProgId'
  $defaults += @{ ext = $entry.ext; progId = $entry.name; before = (Read-Value $keyPath ''); openWithExisted = $openWithExisted; choice = $choice }
  $classTrees += @(Read-Tree $keyPath)
}
@{ defaults = $defaults; path = $pathBefore; classTrees = $classTrees } | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath (Join-Path $runRoot 'registry-before.json') -Encoding UTF8
}
$previousExecutable = $env:NAWA_TEST_EXECUTABLE
try {
  if (-not $CleanupOnly) {
  if ($manifest.previous) {
    $report.upgrade.status = 'running'
    Install-Verified $inputs.previousInstaller $manifest.previous $inputs.previousSha256
    $report.baselineInstalled = $true
    Run-Runtime 'seed-baseline'
    Run-Runtime 'verify-baseline'
  }
  Install-Verified $installer $manifest $inputs.currentSha256
  $report.installed = $true
  $report.associations = $manifest.associations.Count
  $report.extensionDefaultsChangedDuringInstall = @($defaults | Where-Object { (Read-Value "Software\Classes\.$($_.ext)" '').value -ne $_.before.value }).Count
  if ($report.extensionDefaultsChangedDuringInstall -ne 0) { throw 'Installation changed existing extension defaults.' }
  if ($manifest.previous) {
    Run-Runtime 'verify-upgrade'
    $report.upgrade.status = 'passed'
    $report.upgrade.conversationsPreserved = 1
    $report.upgrade.draftsPreserved = 4
    $report.upgraded = $true
  } else {
    Run-Runtime 'seed-current'
  }
  Run-Runtime 'runtime'
  Write-Output 'Installed runtime passed.'
  Install-Verified $installer $manifest $inputs.currentSha256
  Run-Runtime 'verify-reinstall'
  $report.reinstalled = $true
  $report.reinstallPreservationPassed = $true
  $env:NAWA_TEST_EXECUTABLE = Join-Path $installRoot $manifest.executable
  if ($Reliability) {
    Push-Location $workspace
    try {
      & node (Join-Path $workspace 'node_modules/@playwright/test/cli.js') test --config e2e/playwright.config.ts reliability.spec.ts *> (Join-Path $runRoot 'reliability.log')
      if ($LASTEXITCODE -ne 0) { throw 'Installed reliability checks failed; see reliability.log.' }
      $report.reliabilityPassed = $true
    } finally { Pop-Location }
  }
  foreach ($driver in @('chat', 'ui')) {
    & node (Join-Path $workspace "test-files/opendocument/$driver-smoke.mjs") *> (Join-Path $runRoot "$driver.log")
    if ($LASTEXITCODE -ne 0) { throw "Packaged OpenDocument $driver checks failed." }
    Copy-Item -LiteralPath (Join-Path $workspace "test-files/opendocument/$driver-report.json") -Destination (Join-Path $runRoot "$driver-report.json")
  }
  }
} catch {
  $report.error = $_.Exception.Message
  if ($report.upgrade.status -eq 'running') { $report.upgrade.status = 'failed' }
} finally {
  $env:NAWA_TEST_EXECUTABLE = $previousExecutable
  $uninstaller = Join-Path $installRoot "Uninstall $([IO.Path]::GetFileNameWithoutExtension($manifest.executable)).exe"
  try {
    if (Test-Path -LiteralPath $uninstaller) {
      try { Run-Installer $uninstaller @('/S', '/currentuser', "_?=$installRoot") }
      catch { $report.cleanupError = $_.Exception.Message }
    }
    $report.uninstalled = -not (Test-Path -LiteralPath (Join-Path $installRoot $manifest.executable))
    $remainingInstall = Read-Value "Software\Microsoft\Windows\CurrentVersion\Uninstall\$($manifest.guid)" 'DisplayName'
    $report.uninstallRegistryRemoved = -not $remainingInstall.keyExists
    if (-not $report.uninstallRegistryRemoved) { $report.cleanupError = 'Uninstaller left its application registry entry.' }
    $report.extensionDefaultsDanglingAfterUninstall = @($defaults | Where-Object { (Read-Value "Software\Classes\.$($_.ext)" '').value -eq $_.progId }).Count
    if ($report.extensionDefaultsDanglingAfterUninstall -ne 0 -and -not $CleanupOnly) { $report.cleanupError = 'Uninstall left dangling extension defaults.' }
    $defaultsMatch = $true
    foreach ($entry in $defaults) {
      $keyPath = "Software\Classes\.$($entry.ext)"
      $current = Read-Value $keyPath ''
      if ($current.value -eq $entry.progId) { Restore-Value $keyPath '' $entry.before }
      $key = $registry.OpenSubKey("Software\Classes\$($entry.progId)")
      if ($null -ne $key) {
        $key.Dispose()
        $report.cleanupError = "Uninstaller left ProgID $($entry.progId)."
        # Remove only the unique class allocated by this test, then keep restoring.
        $registry.DeleteSubKeyTree("Software\Classes\$($entry.progId)", $false)
      }
      if (-not $entry.openWithExisted) { Remove-EmptyKey "$keyPath\OpenWithProgids" }
      if (-not $entry.before.keyExists) { Remove-EmptyKey $keyPath }
      $after = Read-Value $keyPath ''
      if (-not (Test-SameValue $after $entry.before)) { $defaultsMatch = $false; $report.cleanupError = "Extension default was not restored: .$($entry.ext)" }
      $choice = Read-Value "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$($entry.ext)\UserChoice" 'ProgId'
      if (-not (Test-SameValue $choice $entry.choice)) { $defaultsMatch = $false; $report.cleanupError = "Windows UserChoice changed: .$($entry.ext)" }
    }
    $report.defaultsRestored = $defaultsMatch
    $pathAfter = Read-Value 'Environment' 'Path'
    $report.installerPathCleanupPassed = Test-SameValue $pathAfter $pathBefore
    if (-not $report.installerPathCleanupPassed) { Restore-Value 'Environment' 'Path' $pathBefore }
    $report.pathRestored = Test-SameValue (Read-Value 'Environment' 'Path') $pathBefore
  } catch { $report.cleanupError = $_.Exception.Message }
  $report.protectedRegistryValuesPreserved = $true
  foreach ($tree in $classTrees) {
    if ($null -eq $tree) { continue }
    foreach ($saved in $tree.values) {
      $current = Read-Value $tree.path $saved.name
      $same = $current.exists -eq $saved.snapshot.exists -and $current.kind -eq $saved.snapshot.kind -and (ConvertTo-Json -InputObject $current.value -Compress) -ceq (ConvertTo-Json -InputObject $saved.snapshot.value -Compress)
      if (-not $same) {
        $report.protectedRegistryValuesPreserved = $false
        $report.cleanupError = "Existing registry value changed: $($tree.path) / $($saved.name)"
        # Merge back missing values; preserve a concurrent change by another app.
        if (-not $current.exists) { Restore-Value $tree.path $saved.name $saved.snapshot }
      }
    }
  }
  # PATH restoration must run even when another cleanup check reports a failure.
  try {
    $pathAfter = Read-Value 'Environment' 'Path'
    if (-not (Test-SameValue $pathAfter $pathBefore)) { Restore-Value 'Environment' 'Path' $pathBefore }
    $report.pathRestored = Test-SameValue (Read-Value 'Environment' 'Path') $pathBefore
  } catch { $report.pathCleanupError = $_.Exception.Message }
  # _?= keeps the uninstaller in place until it exits; remove that owned file now.
  if ($report.uninstalled -and (Test-Path -LiteralPath $uninstaller)) { Remove-Item -LiteralPath $uninstaller -Force }
  if ((Test-Path -LiteralPath $installRoot) -and @(Get-ChildItem -LiteralPath $installRoot -Force).Count -eq 0) { Remove-Item -LiteralPath $installRoot }
  $report.installDirectoryRemoved = -not (Test-Path -LiteralPath $installRoot)
  $executionPassed = $CleanupOnly -or ($report.installed -and $report.reinstalled -and (-not $manifest.previous -or $report.upgraded))
  # A harness repair must not turn a failed native uninstall into passing acceptance.
  $cleanupComplete = $report.uninstalled -and $report.uninstallRegistryRemoved -and $report.installDirectoryRemoved -and $report.defaultsRestored -and $report.pathRestored -and $report.protectedRegistryValuesPreserved -and ($CleanupOnly -or $report.installerPathCleanupPassed)
  $report.passed = $executionPassed -and $cleanupComplete -and -not $report.Contains('error') -and -not $report.Contains('cleanupError') -and -not $report.Contains('pathCleanupError')
  $reportFile = if ($CleanupOnly) { 'cleanup-report.json' } else { 'installer-report.json' }
  $report | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath (Join-Path $runRoot $reportFile) -Encoding UTF8
  $report | ConvertTo-Json -Depth 12 | Write-Output
}
if (-not $report.passed) { exit 1 }
