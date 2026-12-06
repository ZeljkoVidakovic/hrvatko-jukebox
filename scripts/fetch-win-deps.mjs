/**
 * Cross-platform fetch of the pinned Windows binaries (Node, mpv, ffmpeg) into
 * the staging layout. Used by package-win.mjs when it is not running on Windows
 * (on Windows the fetch-*.ps1 scripts do the same job).
 *
 * Fails closed like the PowerShell scripts: each archive is checked against the
 * SHA-256 listed in the publisher's checksum file, and nothing is kept if that
 * file cannot be read, does not list the archive, or does not match.
 * Downloads are cached in packaging/windows/.cache (git-ignored) and re-verified
 * on every run. Extraction needs `unzip` and `7z` (p7zip) on PATH.
 */
/* global fetch */
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function sh(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: ['ignore', 'ignore', 'inherit'], ...options });
  if (result.error) throw new Error(`${command} failed to start: ${result.error.message}`);
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status}`);
}

async function download(url, dest) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Download failed for ${url}: HTTP ${response.status}`);
  const tmp = `${dest}.part`;
  await fs.promises.writeFile(tmp, Buffer.from(await response.arrayBuffer()));
  await fs.promises.rename(tmp, dest);
}

async function publisherSha256(checksumUrl, fileName) {
  let body;
  try {
    const response = await fetch(checksumUrl, { redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    body = await response.text();
  } catch (error) {
    throw new Error(
      `Refusing to download ${fileName}: the publisher checksum file could not be obtained from ${checksumUrl}. ${error.message}`,
      { cause: error },
    );
  }
  for (const line of body.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim());
    if (!match) continue;
    const listed = match[2].trim().replace(/^\*/, '');
    if (listed === fileName || path.basename(listed) === fileName) return match[1].toLowerCase();
  }
  throw new Error(`Refusing to download ${fileName}: ${checksumUrl} does not list that file.`);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function verifiedArchive(pin, cacheDir) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const expected = await publisherSha256(pin.checksums, pin.file);
  const archive = path.join(cacheDir, pin.file);
  if (fs.existsSync(archive) && sha256(archive) !== expected) fs.rmSync(archive);
  if (!fs.existsSync(archive)) {
    console.log(`Downloading ${pin.url}`);
    await download(pin.url, archive);
  }
  const actual = sha256(archive);
  if (actual !== expected) {
    fs.rmSync(archive, { force: true });
    throw new Error(
      `SHA-256 mismatch for ${pin.file} (expected ${expected} from ${pin.checksums}, got ${actual}). The file was deleted.`,
    );
  }
  console.log(`Verified ${pin.file} sha256=${actual} against ${pin.checksums}`);
  return { archive, sha256: actual };
}

function extract(archive) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-extract-'));
  if (archive.endsWith('.zip')) sh('unzip', ['-q', archive, '-d', out]);
  else sh('7z', ['x', '-y', `-o${out}`, archive]);
  return out;
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) return full;
    if (entry.isDirectory()) {
      const found = findFile(full, name);
      if (found) return found;
    }
  }
  return null;
}

function copyLicenses(fromDir, licenseDir, prefix) {
  fs.mkdirSync(licenseDir, { recursive: true });
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    if (entry.isFile() && /^(COPYING|LICENSE|LICENCE|copyright)/i.test(entry.name)) {
      fs.copyFileSync(
        path.join(fromDir, entry.name),
        path.join(licenseDir, `${prefix}-${entry.name}`),
      );
    }
  }
}

export async function fetchWindowsDeps({ pins, stage, cacheDir }) {
  const manifest = {};
  const licenseDir = path.join(stage, 'licenses');

  {
    const { archive, sha256: hash } = await verifiedArchive(pins.node, cacheDir);
    const out = extract(archive);
    const exe = findFile(out, 'node.exe');
    if (!exe) throw new Error('The verified Node archive did not contain node.exe.');
    fs.mkdirSync(path.join(stage, 'node'), { recursive: true });
    fs.copyFileSync(exe, path.join(stage, 'node', 'node.exe'));
    copyLicenses(path.dirname(exe), licenseDir, 'node');
    fs.rmSync(out, { recursive: true, force: true });
    manifest.node = { file: pins.node.file, sha256: hash };
  }
  {
    const { archive, sha256: hash } = await verifiedArchive(pins.mpv, cacheDir);
    const out = extract(archive);
    const exe = findFile(out, 'mpv.exe');
    if (!exe) throw new Error('The verified mpv archive did not contain mpv.exe.');
    const from = path.dirname(exe);
    const bin = path.join(stage, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    // Runtime files only: mpv.exe, mpv.com, any DLLs, and the mpv/ config dir.
    // The upstream updater, docs, and shell-registration batch files are skipped.
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name);
      if (entry.isFile() && /\.(exe|com|dll)$/i.test(entry.name))
        fs.copyFileSync(src, path.join(bin, entry.name));
      if (entry.isDirectory() && entry.name === 'mpv')
        fs.cpSync(src, path.join(bin, 'mpv'), { recursive: true });
    }
    copyLicenses(from, licenseDir, 'mpv');
    fs.rmSync(out, { recursive: true, force: true });
    manifest.mpv = { file: pins.mpv.file, sha256: hash };
  }
  {
    const { archive, sha256: hash } = await verifiedArchive(pins.ffmpeg, cacheDir);
    const out = extract(archive);
    const exe = findFile(out, 'ffmpeg.exe');
    if (!exe) throw new Error('The verified FFmpeg archive did not contain ffmpeg.exe.');
    fs.mkdirSync(path.join(stage, 'bin'), { recursive: true });
    fs.copyFileSync(exe, path.join(stage, 'bin', 'ffmpeg.exe'));
    copyLicenses(path.dirname(path.dirname(exe)), licenseDir, 'ffmpeg');
    fs.rmSync(out, { recursive: true, force: true });
    manifest.ffmpeg = { file: pins.ffmpeg.file, sha256: hash };
  }
  return manifest;
}
