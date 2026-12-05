# Downloads the pinned Node.js 24 Windows x64 zip.
# The SHA-256 comes from https://nodejs.org/dist/<version>/SHASUMS256.txt.
# Refuses to keep the zip when that checksum file cannot be fetched.
# Node.js is MIT licensed: https://github.com/nodejs/node
# This script does not embed a checksum.

param(
  [Parameter(Mandatory = $true)][string]$Dest
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\publisher-checksum.ps1"

$Version = 'v24.23.0'
$FileName = "node-$Version-win-x64.zip"
$Base = "https://nodejs.org/dist/$Version"
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("hj-node-" + [guid]::NewGuid().ToString('n'))
New-Item -ItemType Directory -Force -Path $work | Out-Null

try {
  $archive = Join-Path $work $FileName
  Receive-VerifiedFile -FileUrl "$Base/$FileName" -ChecksumUrl "$Base/SHASUMS256.txt" -FileName $FileName -OutFile $archive
  $extracted = Join-Path $work 'out'
  Expand-DownloadedArchive -Archive $archive -Destination $extracted

  $exe = Get-ChildItem -Path $extracted -Recurse -Filter node.exe | Select-Object -First 1
  if (-not $exe) {
    throw "The verified archive did not contain node.exe."
  }

  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  Copy-Item -Path (Join-Path $exe.DirectoryName '*') -Destination $Dest -Recurse -Force
  if (-not (Test-Path (Join-Path $Dest 'node.exe'))) {
    throw "node.exe was not placed in $Dest"
  }
  Write-Host "node.exe is in $Dest"
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
