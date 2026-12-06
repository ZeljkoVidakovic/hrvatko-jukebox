/**
 * Stages a Windows layout: built host, built web UI, and production dependencies.
 * On Windows it also downloads portable Node, mpv, and ffmpeg (checksum files
 * required) and can be followed by Inno Setup. On Linux it stops after the
 * layout. It does not produce HrvatkoJukebox-Setup-*.exe here.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = path.join(root, 'packaging', 'windows', 'staging', 'HrvatkoJukebox');
const major = Number(process.versions.node.split('.')[0]);

if (major < 24) {
  console.error(`Node ${process.versions.node} is too old for this package. Use Node 24.`);
  process.exit(1);
}

function copyFollow(src, dest, stack = new Set()) {
  const real = fs.realpathSync(src);
  if (stack.has(real)) return;
  const next = new Set(stack);
  next.add(real);
  const stat = fs.statSync(real);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(real)) {
      copyFollow(path.join(real, name), path.join(dest, name), next);
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(real, dest);
}

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

run(pnpm, ['--filter', '@hrvatko-jukebox/shared', 'build']);
run(pnpm, ['--filter', '@hrvatko-jukebox/host', 'build']);
run(pnpm, ['--filter', '@hrvatko-jukebox/web', 'build']);

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, 'app'), { recursive: true });

const deployDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-deploy-'));
// pnpm 10 refuses workspace deploy unless dependencies are injected.
// --legacy deploys the workspace package the way pnpm 9 did.
run(pnpm, ['--filter', '@hrvatko-jukebox/host', '--legacy', 'deploy', '--prod', deployDir]);
// pnpm's node_modules are symlinks back into the temp deploy dir.
// Node's fs.cpSync({ dereference: true }) still copies those links as links,
// so follow them while copying. A stack of real paths stops dependency cycles.
copyFollow(deployDir, path.join(stage, 'app', 'host'));
fs.rmSync(deployDir, { recursive: true, force: true });

const webSrc = path.join(root, 'apps', 'web', 'dist');
if (!fs.existsSync(path.join(webSrc, 'index.html'))) {
  console.error('apps/web/dist/index.html is missing after the web build.');
  process.exit(1);
}
fs.cpSync(webSrc, path.join(stage, 'app', 'web', 'dist'), { recursive: true });

for (const name of ['start-hidden.vbs', 'open-jukebox.vbs', 'hrvatko-jukebox.cmd', 'NOTICES.txt', 'keep-awake.ps1']) {
  fs.copyFileSync(path.join(root, 'packaging', 'windows', name), path.join(stage, name));
}
fs.mkdirSync(path.join(stage, 'bin'), { recursive: true });
fs.mkdirSync(path.join(stage, 'node'), { recursive: true });

const note = [
  'This directory is a staging layout for the Windows package.',
  'It is not the installer.',
  '',
  process.platform === 'win32'
    ? 'This script will now try to fetch Node, mpv, and ffmpeg. Inno Setup is a separate step: ISCC packaging/windows/hrvatko-jukebox.iss'
    : 'This machine is not Windows. Portable Node, mpv.exe, ffmpeg.exe, and HrvatkoJukebox-Setup-*.exe were not produced.',
  'User data is not stored here. The app keeps it in %APPDATA%\\HrvatkoJukebox.',
  'Fetch scripts verify a publisher checksum file and stop if that file cannot be read. They do not contain a SHA-256 of their own.',
].join('\n');

fs.writeFileSync(path.join(stage, 'STAGING.txt'), `${note}\n`);
console.log(note);

if (process.platform !== 'win32') {
  process.exit(0);
}

const powershell = 'powershell.exe';
run(powershell, [
  '-NoProfile',
  '-ExecutionPolicy',
  'Bypass',
  '-File',
  path.join(root, 'packaging', 'windows', 'fetch-node.ps1'),
  '-Dest',
  path.join(stage, 'node'),
]);
run(powershell, [
  '-NoProfile',
  '-ExecutionPolicy',
  'Bypass',
  '-File',
  path.join(root, 'packaging', 'windows', 'fetch-mpv.ps1'),
  '-Dest',
  path.join(stage, 'bin'),
]);
run(powershell, [
  '-NoProfile',
  '-ExecutionPolicy',
  'Bypass',
  '-File',
  path.join(root, 'packaging', 'windows', 'fetch-ffmpeg.ps1'),
  '-Dest',
  path.join(stage, 'bin'),
]);

console.log('Layout is ready. Compile packaging/windows/hrvatko-jukebox.iss with Inno Setup to get the installer. This script does not run ISCC itself.');
