# Local OKF-L2 preview. Seed a private isolated profile once; never modify the installed app.
[CmdletBinding()]
param(
    [string]$SourceSettings,
    [string]$PreviewRoot,
    [switch]$PrepareOnly
)
$ErrorActionPreference = 'Stop'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $SourceSettings) {
    $SourceSettings = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'com.echozed.okfarium'
}
if (-not $PreviewRoot) { $PreviewRoot = Join-Path $Repo '.tmp\okf-l2-preview' }
$PreviewRoot = [IO.Path]::GetFullPath($PreviewRoot)
$SourceSettings = [IO.Path]::GetFullPath($SourceSettings)
if ($PreviewRoot.TrimEnd('\') -eq $SourceSettings.TrimEnd('\') -or
    $PreviewRoot.StartsWith($SourceSettings.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) -or
    $SourceSettings.StartsWith($PreviewRoot.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Preview and original settings must be distinct directories.'
}
$Settings = Join-Path $PreviewRoot 'settings'
$Cache = Join-Path $PreviewRoot 'index'
$Webview = Join-Path $PreviewRoot 'webview'
$Exe = Join-Path $Repo 'desktop\src-tauri\target\release\okfarium-desktop.exe'
if (-not $PrepareOnly -and -not (Test-Path -LiteralPath $Exe -PathType Leaf)) { throw 'Build the optimized preview first (cargo build --release in desktop/src-tauri).' }
foreach ($Path in @($PreviewRoot,$Settings,$Cache,$Webview)) {
    if (Test-Path -LiteralPath $Path) {
        $Item = Get-Item -LiteralPath $Path -Force
        if (-not $Item.PSIsContainer -or ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Invalid preview directory: $Path"
        }
    } else { [void][IO.Directory]::CreateDirectory($Path) }
}
# Do not overwrite a preview registry on later visits, even if the installed app changes.
$Marker = Join-Path $PreviewRoot 'initialized.txt'
if (-not (Test-Path -LiteralPath $Marker)) {
    foreach($Name in @('bundles.json','assistant-access.json')) {
        $From = Join-Path $SourceSettings $Name
        $To = Join-Path $Settings $Name
        if ((Test-Path -LiteralPath $From -PathType Leaf) -and -not (Test-Path -LiteralPath $To)) {
            $Item = Get-Item -LiteralPath $From -Force
            if ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Will not copy indirect source settings.' }
            [IO.File]::Copy($From,$To,$false)
        }
    }
    [IO.File]::WriteAllText($Marker,'Local preview initialized.')
}
$env:OKFARIUM_CONFIG_HOME = $Settings
$env:OKFARIUM_INDEX_HOME = $Cache
$env:OKFARIUM_NO_INDEX = '0'
$env:WEBVIEW2_USER_DATA_FOLDER = $Webview
$env:OKFARIUM_UPDATE_DISABLED = '1'
Write-Host 'OKFarium local preview. Saved bundle locations are seeded once; first-time indexing may take a while.'
Write-Host "Preview settings and cache: $PreviewRoot"
if(-not $PrepareOnly){
    # Launch a hash-addressed copy, not the Cargo output itself. A running
    # preview does not lock the compiler's executable during the next iteration.
    $BuildHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $Exe).Hash
    $BuildFolder = Join-Path (Join-Path $PreviewRoot 'builds') $BuildHash
    if (Test-Path -LiteralPath $BuildFolder) {
        $BuildItem = Get-Item -LiteralPath $BuildFolder -Force
        if (-not $BuildItem.PSIsContainer -or ($BuildItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Invalid preview build directory.'
        }
    } else { [void][IO.Directory]::CreateDirectory($BuildFolder) }
    $PreviewExe = Join-Path $BuildFolder 'okfarium-desktop.exe'
    if (-not (Test-Path -LiteralPath $PreviewExe)) { [IO.File]::Copy($Exe,$PreviewExe,$false) }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $PreviewExe).Hash -ne $BuildHash) {
        throw 'Preview executable is not the expected build.'
    }
    Write-Host "Preview build: $($BuildHash.Substring(0,12))"
    & $PreviewExe
}
