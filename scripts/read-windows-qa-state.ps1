param(
  [Parameter(Mandatory)][string]$Setup,
  [string]$Bundle,
  [string]$SavedList = (Join-Path $env:LOCALAPPDATA 'com.echozed.okfarium/bundles.json')
)
$ErrorActionPreference = 'Stop'
$setupFile = Get-Item -LiteralPath $Setup
if ($setupFile.PSIsContainer) { throw 'Specify the actual setup executable.' }
if (-not [Environment]::Is64BitProcess) { throw 'Run from a 64-bit PowerShell.' }

# These are the published Evergreen x64 detection keys. An absent pv stays null.
$id = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
function Get-Pv([string]$Key) {
  if (-not (Test-Path -LiteralPath $Key)) { return $null }
  Get-ItemPropertyValue -LiteralPath $Key -Name pv -ErrorAction SilentlyContinue
}
$webview = [ordered]@{
  machine = Get-Pv "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$id"
  user = Get-Pv "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$id"
}
$fixtureHash = $null
if ($Bundle) {
  $root = (Get-Item -LiteralPath $Bundle).FullName
  $files = @(Get-ChildItem -LiteralPath $root -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($root.Length).TrimStart('\').Replace('\','/')
    "$rel $((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())"
  } | Sort-Object -CaseSensitive)
  if ($files.Count -eq 0) { throw 'The fictional test bundle contains no files.' }
  $fixtureHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData(
    [Text.Encoding]::UTF8.GetBytes(($files -join [char]10)))).ToLowerInvariant()
}
[ordered]@{
  timestampUtc = [DateTime]::UtcNow.ToString('o')
  osBuild = [Environment]::OSVersion.Version.ToString()
  setupSha256 = (Get-FileHash -LiteralPath $setupFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  webview = $webview
  savedListSha256 = if (Test-Path -LiteralPath $SavedList -PathType Leaf) {
    (Get-FileHash -LiteralPath $SavedList -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  externalBundleSha256 = $fixtureHash
} | ConvertTo-Json -Depth 4

