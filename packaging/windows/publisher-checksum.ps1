# Downloads a publisher checksum file and returns the SHA-256 for one file name.
# Fails closed: if the checksum file cannot be fetched, or does not list the file,
# this script throws and the caller must not use the download.

function Get-PublisherSha256 {
  param(
    [Parameter(Mandatory = $true)][string]$ChecksumUrl,
    [Parameter(Mandatory = $true)][string]$FileName
  )

  try {
    $response = Invoke-WebRequest -Uri $ChecksumUrl -UseBasicParsing -TimeoutSec 90
  } catch {
    throw "Refusing to download ${FileName}: the publisher checksum file could not be obtained from ${ChecksumUrl}. $($_.Exception.Message)"
  }

  $body = $response.Content
  if (-not $body) {
    throw "Refusing to download ${FileName}: the publisher checksum file at ${ChecksumUrl} was empty."
  }

  $expected = $null
  foreach ($line in ($body -split "`r?`n")) {
    $trim = $line.Trim()
    if ($trim -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
      $listed = $Matches[2].Trim().TrimStart('*')
      $leaf = Split-Path -Leaf $listed
      if ($listed -eq $FileName -or $leaf -eq $FileName) {
        $expected = $Matches[1].ToLowerInvariant()
      }
    }
  }

  if (-not $expected) {
    throw "Refusing to download ${FileName}: ${ChecksumUrl} does not list that file. No checksum was invented locally."
  }

  return $expected
}

function Receive-VerifiedFile {
  param(
    [Parameter(Mandatory = $true)][string]$FileUrl,
    [Parameter(Mandatory = $true)][string]$ChecksumUrl,
    [Parameter(Mandatory = $true)][string]$FileName,
    [Parameter(Mandatory = $true)][string]$OutFile
  )

  $expected = Get-PublisherSha256 -ChecksumUrl $ChecksumUrl -FileName $FileName
  Write-Host "Checksum for $FileName will be taken from $ChecksumUrl"
  try {
    Invoke-WebRequest -Uri $FileUrl -OutFile $OutFile -UseBasicParsing -TimeoutSec 600
  } catch {
    throw "Download failed for ${FileUrl}. $($_.Exception.Message)"
  }

  $actual = (Get-FileHash -Algorithm SHA256 -Path $OutFile).Hash.ToLowerInvariant()
  if ($actual -ne $expected) {
    Remove-Item -Force $OutFile -ErrorAction SilentlyContinue
    throw "SHA-256 mismatch for ${FileName}. The file was deleted. Expected the publisher checksum from ${ChecksumUrl}."
  }
}

function Expand-DownloadedArchive {
  param(
    [Parameter(Mandatory = $true)][string]$Archive,
    [Parameter(Mandatory = $true)][string]$Destination
  )

  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  & tar -xf $Archive -C $Destination
  if ($LASTEXITCODE -eq 0) {
    return
  }

  $seven = Get-Command 7z -ErrorAction SilentlyContinue
  if (-not $seven) {
    throw "Could not extract $Archive. tar failed and 7z is not on PATH."
  }
  & 7z x $Archive "-o$Destination" -y
  if ($LASTEXITCODE -ne 0) {
    throw "7z failed to extract $Archive"
  }
}
