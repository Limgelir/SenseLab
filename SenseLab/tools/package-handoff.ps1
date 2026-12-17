# Run from PowerShell. UTF-8 archive paths use '/' even on Windows.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Output,[string]$ExtractTo)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$check=Join-Path $PSScriptRoot 'check-handoff.mjs'
$target=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if ([System.IO.Path]::GetExtension($target) -ne '.zip' -or (Test-Path -LiteralPath $target) -or (Test-Path -LiteralPath "$target.sha256")) {
    throw 'Use a new ZIP name.'
}
if ($ExtractTo) {
    $fresh=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ExtractTo)
    if (Test-Path -LiteralPath $fresh) { throw 'Use a new folder for verification.' }
}
& node $check
if ($LASTEXITCODE -ne 0) { throw 'Handoff checks failed.' }
$raw=& node $check --files
if ($LASTEXITCODE -ne 0) { throw 'Missing manifest.' }
$files=ConvertFrom-Json -InputObject $raw
$zip=[IO.Compression.ZipFile]::Open($target,[IO.Compression.ZipArchiveMode]::Create,[Text.Encoding]::UTF8)
try {
    foreach ($path in $files) {
        $source=Join-Path $root $path
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$source,$path,[IO.Compression.CompressionLevel]::Optimal)
    }
} finally { $zip.Dispose() }
$opened=[IO.Compression.ZipFile]::OpenRead($target)
try {
    if ($opened.Entries.Count -ne $files.Count) { throw 'Wrong entry count.' }
    for ($i=0; $i -lt $files.Count; $i++){
        $entry=$opened.Entries[$i]
        if ($entry.FullName -cne $files[$i]) { throw 'Wrong entry name.' }
        $stream=$entry.Open()
        try { $inside=(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
        finally { $stream.Dispose() }
        if ($inside -ne (Get-FileHash -LiteralPath (Join-Path $root $files[$i]) -Algorithm SHA256).Hash) {
            throw "Digest mismatch $($entry.FullName)"
        }
    }
} finally { $opened.Dispose() }
$hash=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$target.sha256",($hash+'  '+[IO.Path]::GetFileName($target)+"`n"),[Text.UTF8Encoding]::new($false))
Write-Output "PASS ZIP bytes and paths ($($files.Count)) SHA256 $hash"
if ($ExtractTo) {
    [IO.Compression.ZipFile]::ExtractToDirectory($target,$fresh)
    & node (Join-Path $fresh 'SenseLab/tools/check-handoff.mjs') --full
    if ($LASTEXITCODE -ne 0) { throw 'Fresh extraction failed.' }
}
