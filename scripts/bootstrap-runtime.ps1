param(
  [Parameter(Mandatory = $true)][string]$TargetDir,
  [Parameter(Mandatory = $true)][string]$UnwrapScript
)
$ErrorActionPreference = 'Stop'
$repo = 'boykopovar/AnyPS5'
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers @{ 'User-Agent' = 'NovaPS5'; Accept = 'application/vnd.github+json' }
$assets = @($release.assets)
$bundle = $assets | Where-Object { $_.name -ieq 'novaps5-runtime-win-x64.zip' } | Select-Object -First 1
$prx = $assets | Where-Object { $_.name -match '^prx-windows-.+\.zip$' } | Select-Object -First 1
$relinker = $assets | Where-Object { $_.name -match '^relinker-.+\.exe$' } | Select-Object -First 1
if (-not $bundle -and (-not $prx -or -not $relinker)) { throw "Release $($release.tag_name) is missing the Windows runtime assets." }

$parent = Split-Path -Parent $TargetDir
New-Item -ItemType Directory -Path $parent -Force | Out-Null
$temp = Join-Path $parent ('.runtime-staging-' + [guid]::NewGuid().ToString('N'))
$download = Join-Path $temp 'download'
$stage = Join-Path $temp 'tools'
New-Item -ItemType Directory -Path $download,$stage -Force | Out-Null
function Get-Asset($asset) {
  $file = Join-Path $download $asset.name
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $file -Headers @{ 'User-Agent' = 'NovaPS5' }
  if ($asset.digest -match '^sha256:(.+)$') {
    $actual = (Get-FileHash -Algorithm SHA256 -Path $file).Hash.ToLowerInvariant()
    if ($actual -ne $Matches[1].ToLowerInvariant()) { throw "SHA-256 check failed for $($asset.name)." }
  }
  return $file
}
try {
  if ($bundle) {
    Expand-Archive -LiteralPath (Get-Asset $bundle) -DestinationPath $stage -Force
  } else {
    Expand-Archive -LiteralPath (Get-Asset $prx) -DestinationPath $stage -Force
    Copy-Item -LiteralPath (Get-Asset $relinker) -Destination (Join-Path $stage 'relinker.exe')
  }
  if (-not (Test-Path (Join-Path $stage 'relinker.exe'))) { throw 'The runtime archive did not contain relinker.exe.' }
  if (-not (Get-ChildItem (Join-Path $stage 'libs') -Filter '*.prx' -File -ErrorAction SilentlyContinue | Select-Object -First 1)) { throw 'The runtime archive did not contain AnyPS5 PRX libraries.' }
  Copy-Item -LiteralPath $UnwrapScript -Destination (Join-Path $stage 'unwrap_self.py') -Force
  $manifest = @{ version = ([string]$release.tag_name).TrimStart('v'); installedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); source = 'github:' + $repo } | ConvertTo-Json
  [System.IO.File]::WriteAllText((Join-Path $stage 'runtime.json'), $manifest, [System.Text.UTF8Encoding]::new($false))
  $old = "$TargetDir.old"
  if (Test-Path $old) { Remove-Item $old -Recurse -Force }
  if (Test-Path $TargetDir) { Move-Item -LiteralPath $TargetDir -Destination $old }
  try { Move-Item -LiteralPath $stage -Destination $TargetDir }
  catch {
    if (Test-Path $old) { Move-Item -LiteralPath $old -Destination $TargetDir }
    throw
  }
  if (Test-Path $old) { Remove-Item $old -Recurse -Force }
} finally {
  if (Test-Path $temp) { Remove-Item $temp -Recurse -Force }
}
