/**
 * Builds the Windows x64 package for Hrvatko Jukebox.
 *
 *   pnpm package:win                 stage the layout and fetch Node, mpv, ffmpeg
 *   pnpm package:win -- --iscc       ...and compile the installer with Inno Setup 6
 *   pnpm package:win -- --no-binaries   layout only (no downloads)
 *
 * Works on Windows and on Linux/macOS (cross-packaging):
 * - Production dependencies are deployed from the lockfile with a hoisted
 *   (flat, npm-style) node_modules, so nested dependencies such as readdirp are
 *   real folders Node can resolve. The earlier isolated pnpm layout lost them.
 * - Optional native packages are selected for win32/x64 (for example
 *   @img/sharp-win32-x64), whatever OS runs this script. better-sqlite3 ships an
 *   N-API prebuild for win32-x64 inside its npm package, so no compiler or
 *   ABI-specific download is needed.
 * - Binaries are checked against the publisher checksum files (fail closed).
 * - On Linux, --iscc runs ISCC.exe under Wine. Set ISCC to its path if it is
 *   not in a default location.
 * Output: packaging/windows/output/HrvatkoJukebox-Setup-<version>.exe
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchWindowsDeps } from './fetch-win-deps.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const winDir = path.join(root, 'packaging', 'windows');
const stage = path.join(winDir, 'staging', 'HrvatkoJukebox');
const hostStage = path.join(stage, 'app', 'host');
const args = new Set(process.argv.slice(2));
const wantIscc = args.has('--iscc');
const fetchBinaries = !args.has('--no-binaries');
const isWindows = process.platform === 'win32';
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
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

function run(command, commandArgs, cwd = root, extra = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd,
    stdio: 'inherit',
    shell: isWindows && command.endsWith('.cmd'),
    ...extra,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Every dependency of every deployed package must resolve the way Node resolves it. */
function checkResolvable(appDir) {
  const missing = [];
  const seen = new Set();
  const visit = (pkgDir) => {
    const real = fs.realpathSync(pkgDir);
    if (seen.has(real)) return;
    seen.add(real);
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    for (const dep of Object.keys(pkg.dependencies || {})) {
      let dir = pkgDir;
      let found = null;
      for (;;) {
        const candidate = path.join(dir, 'node_modules', dep);
        if (fs.existsSync(path.join(candidate, 'package.json'))) {
          found = candidate;
          break;
        }
        if (dir === appDir) break;
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
      if (found) visit(found);
      else missing.push(`${pkg.name}@${pkg.version} -> ${dep}`);
    }
  };
  visit(appDir);
  return { missing, count: seen.size };
}

function checkPs1Pins(pins) {
  for (const [name, pin] of Object.entries(pins)) {
    if (name.startsWith('_')) continue;
    const text = fs.readFileSync(path.join(winDir, pin.ps1), 'utf8');
    for (const needle of pin.ps1Pins) {
      if (!text.includes(needle))
        fail(`${pin.ps1} does not contain the pin ${needle} from pins.json. Keep them in sync.`);
    }
  }
}

function findIscc() {
  if (process.env.ISCC) return process.env.ISCC;
  const candidates = isWindows
    ? [
        path.join(
          process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
          'Inno Setup 6',
          'ISCC.exe',
        ),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Inno Setup 6', 'ISCC.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
      ]
    : [
        path.join(
          process.env.WINEPREFIX || path.join(os.homedir(), '.wine'),
          'drive_c',
          'Program Files (x86)',
          'Inno Setup 6',
          'ISCC.exe',
        ),
        path.join(
          process.env.WINEPREFIX || path.join(os.homedir(), '.wine'),
          'drive_c',
          'users',
          os.userInfo().username,
          'AppData',
          'Local',
          'Programs',
          'Inno Setup 6',
          'ISCC.exe',
        ),
      ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

const pins = JSON.parse(fs.readFileSync(path.join(winDir, 'pins.json'), 'utf8'));
checkPs1Pins(pins);

const pnpm = isWindows ? 'pnpm.cmd' : 'pnpm';

run(pnpm, ['--filter', '@hrvatko-jukebox/shared', 'build']);
run(pnpm, ['--filter', '@hrvatko-jukebox/host', 'build']);
run(pnpm, ['--filter', '@hrvatko-jukebox/web', 'build']);

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, 'app'), { recursive: true });

const deployDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-deploy-'));
// Deploy from the lockfile (inject-workspace-packages makes pnpm 10 accept it
// without --legacy) into a flat, hoisted node_modules, choosing win32/x64
// optional packages. Install scripts are skipped: nothing in the production
// tree needs one, and they would build for the wrong OS when cross-packaging.
run(pnpm, [
  '--filter',
  '@hrvatko-jukebox/host',
  'deploy',
  '--prod',
  '--config.inject-workspace-packages=true',
  '--config.node-linker=hoisted',
  '--ignore-scripts',
  '--os=win32',
  '--cpu=x64',
  deployDir,
]);
copyFollow(deployDir, hostStage);
fs.rmSync(deployDir, { recursive: true, force: true });

// Trim what the packaged app never loads.
const nm = path.join(hostStage, 'node_modules');
for (const rel of ['.bin', '.pnpm', '.modules.yaml', '.pnpm-workspace-state-v1.json']) {
  fs.rmSync(path.join(nm, rel), { recursive: true, force: true });
}
const sqlite = path.join(nm, 'better-sqlite3');
for (const rel of ['deps', 'src', 'binding.gyp'])
  fs.rmSync(path.join(sqlite, rel), { recursive: true, force: true });
for (const file of fs.readdirSync(path.join(sqlite, 'prebuilds'))) {
  if (file !== 'win32-x64.node') fs.rmSync(path.join(sqlite, 'prebuilds', file));
}

const required = [
  'better-sqlite3/prebuilds/win32-x64.node',
  '@img/sharp-win32-x64/package.json',
  'systray2/traybin/tray_windows_release.exe',
  'node-notifier/vendor/snoreToast/snoretoast-x64.exe',
  'readdirp/package.json',
  '@hrvatko-jukebox/shared/package.json',
];
for (const rel of required) {
  if (!fs.existsSync(path.join(nm, rel))) fail(`Packaged node_modules is missing ${rel}.`);
}
const { missing, count } = checkResolvable(hostStage);
if (missing.length)
  fail(`Unresolvable dependencies in the packaged app:\n  ${missing.join('\n  ')}`);
console.log(`Dependency check: ${count} packages, all dependencies resolve.`);

const webSrc = path.join(root, 'apps', 'web', 'dist');
if (!fs.existsSync(path.join(webSrc, 'index.html')))
  fail('apps/web/dist/index.html is missing after the web build.');
fs.cpSync(webSrc, path.join(stage, 'app', 'web', 'dist'), { recursive: true });

// Windows script hosts (wscript, cmd) are happiest with CRLF line endings.
for (const name of [
  'start-hidden.vbs',
  'open-jukebox.vbs',
  'starting.html',
  'hrvatko-jukebox.cmd',
  'NOTICES.txt',
  'keep-awake.ps1',
]) {
  const text = fs.readFileSync(path.join(winDir, name), 'utf8').replace(/\r?\n/g, '\r\n');
  fs.writeFileSync(path.join(stage, name), text);
}
fs.mkdirSync(path.join(stage, 'bin'), { recursive: true });
fs.mkdirSync(path.join(stage, 'node'), { recursive: true });

let manifest = {};
if (fetchBinaries) {
  if (isWindows) {
    const ps = (script, dest) =>
      run('powershell.exe', [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.join(winDir, script),
        '-Dest',
        dest,
      ]);
    ps('fetch-node.ps1', path.join(stage, 'node'));
    ps('fetch-mpv.ps1', path.join(stage, 'bin'));
    ps('fetch-ffmpeg.ps1', path.join(stage, 'bin'));
  } else {
    try {
      manifest = await fetchWindowsDeps({ pins, stage, cacheDir: path.join(winDir, '.cache') });
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }
  for (const rel of ['node/node.exe', 'bin/mpv.exe', 'bin/ffmpeg.exe']) {
    if (!fs.existsSync(path.join(stage, rel))) fail(`${rel} is missing after the fetch step.`);
  }
}

const info = {
  app: 'Hrvatko Jukebox',
  version,
  target: 'win32-x64',
  builtAt: new Date().toISOString(),
  builtOn: `${process.platform}-${process.arch} node ${process.versions.node}`,
  binaries: manifest,
  native: {
    'better-sqlite3':
      JSON.parse(fs.readFileSync(path.join(sqlite, 'package.json'), 'utf8')).version +
      ' (N-API prebuild win32-x64)',
    '@img/sharp-win32-x64': JSON.parse(
      fs.readFileSync(path.join(nm, '@img/sharp-win32-x64/package.json'), 'utf8'),
    ).version,
  },
};
fs.writeFileSync(path.join(stage, 'BUILD-INFO.json'), `${JSON.stringify(info, null, 2)}\n`);
console.log(`Staged ${stage}`);

if (!wantIscc) {
  console.log(
    'Layout is ready. Run again with --iscc (or compile packaging/windows/hrvatko-jukebox.iss with Inno Setup 6) to build the installer.',
  );
  process.exit(0);
}
if (!fetchBinaries) fail('--iscc needs the binaries; drop --no-binaries.');

const iscc = findIscc();
if (!iscc) fail('ISCC.exe (Inno Setup 6) was not found. Install it, or set ISCC to its path.');
const isccArgs = [`/DAppVersion=${version}`, '/Qp', 'hrvatko-jukebox.iss'];
if (isWindows) run(iscc, isccArgs, winDir);
else
  run('wine', [iscc, ...isccArgs], winDir, {
    env: { ...process.env, WINEDEBUG: process.env.WINEDEBUG || '-all' },
  });

const exe = path.join(winDir, 'output', `HrvatkoJukebox-Setup-${version}.exe`);
if (!fs.existsSync(exe)) fail(`ISCC finished but ${exe} is missing.`);
console.log(`Installer: ${exe} (${(fs.statSync(exe).size / 1048576).toFixed(1)} MB)`);
