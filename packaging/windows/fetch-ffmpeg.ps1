# Downloads a pinned BtbN FFmpeg Windows GPL build.
# The SHA-256 comes from that release's checksums.sha256. Refuses to keep the
# archive when that checksum file cannot be fetched.
#
# This is a GPL build, not the LGPL one. Source: https://ffmpeg.org/legal.html
# and https://github.com/FFmpeg/FFmpeg
# The build scripts: https://github.com/BtbN/FFmpeg-Builds
# License files found inside the archive are copied next to ffmpeg.exe.
# This script does not embed a checksum.

param(
  [Parameter(Mandatory = $true)][string]$Dest
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\publisher-checksum.ps1"

$Release = 'autobuild-2026-12-05-12-43'
$FileName = 'ffmpeg-n8.1.4-3-gdda796fddf-win64-gpl-8.1.zip'
$Base = "https://github.com/BtbN/FFmpeg-Builds/releases/download/$Release"
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("hj-ffmpeg-" + [guid]::NewGuid().ToString('n'))
New-Item -ItemType Directory -Force -Path $work | Out-Null

try {
  $archive = Join-Path $work $FileName
  Receive-VerifiedFile -FileUrl "$Base/$FileName" -ChecksumUrl "$Base/checksums.sha256" -FileName $FileName -OutFile $archive
  $extracted = Join-Path $work 'out'
  Expand-DownloadedArchive -Archive $archive -Destination $extracted

  $exe = Get-ChildItem -Path $extracted -Recurse -Filter ffmpeg.exe | Select-Object -First 1
  if (-not $exe) {
    throw "The verified archive did not contain ffmpeg.exe."
  }

  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  Copy-Item -Path $exe.FullName -Destination (Join-Path $Dest 'ffmpeg.exe') -Force

  $licenseDir = Join-Path $Dest 'licenses'
  New-Item -ItemType Directory -Force -Path $licenseDir | Out-Null
  $licenses = Get-ChildItem -Path $extracted -Recurse -File | Where-Object {
    $_.Name -match '^(COPYING|LICENSE|LICENCE)'
  }
  if ($licenses) {
    Copy-Item -Path $licenses.FullName -Destination $licenseDir -Force
  } else {
    @(
      'No license file was found inside the FFmpeg archive.'
      'This pin is the BtbN win64 GPL build (not the LGPL zip).'
      'Source: https://ffmpeg.org and https://github.com/FFmpeg/FFmpeg'
      "Build: $Base"
    ) | Set-Content -Encoding utf8 (Join-Path $licenseDir 'SOURCE.txt')
  }

  Write-Host "ffmpeg.exe is in $Dest"
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
