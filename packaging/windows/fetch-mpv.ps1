# Downloads a pinned zhongfly mpv Windows build.
# The SHA-256 comes from that release's sha256.txt. Refuses to keep the archive
# when that checksum file cannot be fetched.
#
# mpv itself is GPLv2+ (some optional components LGPL). zhongfly's published
# Windows builds are the GPL builds (they ship FFmpeg). Source:
# https://github.com/mpv-player/mpv
# Build recipes: https://github.com/zhongfly/mpv-winbuild
# License files found inside the archive are copied next to the binaries.
# This script does not embed a checksum.

param(
  [Parameter(Mandatory = $true)][string]$Dest
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\publisher-checksum.ps1"

$Release = '2026-12-05-fada47d158'
$FileName = 'mpv-x86_64-20261205-git-fada47d158.7z'
$Base = "https://github.com/zhongfly/mpv-winbuild/releases/download/$Release"
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("hj-mpv-" + [guid]::NewGuid().ToString('n'))
New-Item -ItemType Directory -Force -Path $work | Out-Null

try {
  $archive = Join-Path $work $FileName
  Receive-VerifiedFile -FileUrl "$Base/$FileName" -ChecksumUrl "$Base/sha256.txt" -FileName $FileName -OutFile $archive
  $extracted = Join-Path $work 'out'
  Expand-DownloadedArchive -Archive $archive -Destination $extracted

  $exe = Get-ChildItem -Path $extracted -Recurse -Filter mpv.exe | Select-Object -First 1
  if (-not $exe) {
    throw "The verified archive did not contain mpv.exe."
  }

  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  Copy-Item -Path (Join-Path $exe.DirectoryName '*') -Destination $Dest -Recurse -Force

  $licenseDir = Join-Path $Dest 'licenses'
  New-Item -ItemType Directory -Force -Path $licenseDir | Out-Null
  $licenses = Get-ChildItem -Path $extracted -Recurse -File | Where-Object {
    $_.Name -match '^(COPYING|LICENSE|LICENCE|copyright)'
  }
  if ($licenses) {
    Copy-Item -Path $licenses.FullName -Destination $licenseDir -Force
  } else {
    @(
      'No license file was found inside the mpv archive.'
      'zhongfly Windows builds are GPL builds of mpv (FFmpeg is included).'
      'Source: https://github.com/mpv-player/mpv'
      "Build: $Base"
    ) | Set-Content -Encoding utf8 (Join-Path $licenseDir 'SOURCE.txt')
  }

  Write-Host "mpv.exe is in $Dest"
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
