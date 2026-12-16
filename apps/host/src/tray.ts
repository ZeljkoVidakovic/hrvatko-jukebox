import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from './logger.js';

interface TrayItem {
  title: string;
  tooltip: string;
  checked: boolean;
  enabled: boolean;
  click?: () => void;
}

interface TrayHandle {
  onClick(handler: (action: { item?: TrayItem }) => void): void;
  sendAction(action: { type: 'update-item'; item: TrayItem }): void;
  kill(force?: boolean): void;
  ready(): Promise<void>;
}

interface TrayConstructor {
  new (options: {
    menu: { icon: string; title: string; tooltip: string; items: TrayItem[] };
    debug?: boolean;
    copyDir?: string | boolean;
  }): TrayHandle;
}

export interface TrayController {
  stop(): void;
  setReady(): void;
  syncMode(mode: 'personal' | 'party' | 'bar'): void;
}

/**
 * Windows tray only. The systray2 import is skipped on every other platform
 * so a Linux install does not have to load that package.
 */
export async function startTray(options: {
  disabled: boolean;
  origin: string;
  loopbackOrigin: string;
  dataDir: string;
  log: Logger;
  starting?: boolean;
  tooltip?: string;
  onPlayPause?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onQuit: () => void;
  openAdmin?: () => void;
  getPartyMode?: () => 'personal' | 'party' | 'bar';
  setPartyMode?: (mode: 'personal' | 'party' | 'bar') => void;
}): Promise<TrayController | null> {
  if (options.disabled || process.platform !== 'win32') return null;
  const Tray = await loadTray();
  if (!Tray) {
    options.log.warn(`Tray is unavailable. systray2 is an optional dependency and did not load. Use ${options.origin}/host`);
    return null;
  }

  const icon = path.join(options.dataDir, 'tray.ico');
  if (!copyBundledIcon(icon)) writeIcon(icon);
  const startup = startupShortcut();
  const openAdmin: TrayItem = {
    title: 'Open Admin',
    tooltip: 'Sign in on this PC',
    checked: false,
    enabled: true,
    click: () => {
      if (options.openAdmin) options.openAdmin();
      else openUrl(`${options.loopbackOrigin}/host`);
    },
  };
  const inviteGuests: TrayItem = {
    title: 'Invite guests (show QR)',
    tooltip: 'Show the join QR',
    checked: false,
    enabled: true,
    click: () => openUrl(`${options.loopbackOrigin}/host?invite=1`),
  };
  const adminAccounts: TrayItem = {
    title: 'Admin accounts…',
    tooltip: 'Reset or add admin accounts on this PC',
    checked: false,
    enabled: true,
    click: () => openUrl(`${options.loopbackOrigin}/local-admins`),
  };
  const openData: TrayItem = {
    title: 'Open data folder',
    tooltip: options.dataDir,
    checked: false,
    enabled: true,
    click: () => openFolder(options.dataDir),
  };
  const startWithWindows: TrayItem = {
    title: 'Start with Windows',
    tooltip: 'Shortcut in the Startup folder',
    checked: startup.exists(),
    enabled: true,
    click: () => {
      const next = !startWithWindows.checked;
      const changed = startup.set(next);
      if (!changed) {
        options.log.warn('Start with Windows needs the installed start-hidden.vbs');
        return;
      }
      startWithWindows.checked = next;
      tray.sendAction({ type: 'update-item', item: startWithWindows });
    },
  };
  const playPause: TrayItem = {
    title: 'Play / Pause',
    tooltip: 'Play or pause',
    checked: false,
    enabled: true,
    click: () => options.onPlayPause?.(),
  };
  const nextTrack: TrayItem = {
    title: 'Next',
    tooltip: 'Skip to the next song',
    checked: false,
    enabled: true,
    click: () => options.onNext?.(),
  };
  const previousTrack: TrayItem = {
    title: 'Previous',
    tooltip: 'Restart or go to the previous song',
    checked: false,
    enabled: true,
    click: () => options.onPrevious?.(),
  };
  const quit: TrayItem = {
    title: 'Quit',
    tooltip: 'Stop Hrvatko Jukebox',
    checked: false,
    enabled: true,
    click: () => options.onQuit(),
  };
  const readyTip = options.tooltip || 'Hrvatko Jukebox';
  const status: TrayItem = {
    title: options.starting === false ? 'Ready' : 'Starting…',
    tooltip: options.starting === false ? readyTip : 'Starting…',
    checked: false,
    enabled: false,
  };
  const currentMode = options.getPartyMode?.() ?? 'party';
  const modeItems: TrayItem[] = (
    [
      ['personal', 'Mode: Personal'],
      ['party', 'Mode: Party'],
      ['bar', 'Mode: Bar'],
    ] as const
  ).map(([mode, title]) => ({
    title,
    tooltip: title,
    checked: currentMode === mode,
    enabled: true,
    click: () => {
      options.setPartyMode?.(mode);
      for (const item of modeItems) {
        item.checked = item.title === title;
        tray.sendAction({ type: 'update-item', item });
      }
    },
  }));

  const tray = new Tray({
    menu: {
      icon,
      title: 'Hrvatko Jukebox',
      tooltip: options.starting === false ? 'Hrvatko Jukebox' : 'Starting…',
      items: [
        status,
        openAdmin,
        inviteGuests,
        playPause,
        nextTrack,
        previousTrack,
        adminAccounts,
        ...modeItems,
        startWithWindows,
        openData,
        quit,
      ],
    },
    debug: false,
    copyDir: path.join(options.dataDir, 'traybin'),
  });
  tray.onClick((action) => {
    action.item?.click?.();
  });
  try {
    await tray.ready();
  } catch (error) {
    options.log.warn('Tray did not start', error);
    try {
      tray.kill(false);
    } catch {
      /* helper already gone */
    }
    return null;
  }
  options.log.info('Tray is running');
  return {
    stop() {
      try {
        tray.kill(false);
      } catch {
        /* already stopped */
      }
    },
    setReady() {
      status.title = 'Ready';
      status.tooltip = readyTip;
      try {
        tray.sendAction({ type: 'update-item', item: status });
      } catch {
        /* helper already gone */
      }
    },
    syncMode(mode) {
      for (const item of modeItems) {
        const expected = item.title === 'Mode: Personal' ? 'personal' : item.title === 'Mode: Bar' ? 'bar' : 'party';
        item.checked = expected === mode;
        try {
          tray.sendAction({ type: 'update-item', item });
        } catch {
          /* helper already gone */
        }
      }
    },
  };
}

async function loadTray(): Promise<TrayConstructor | null> {
  try {
    const load = new Function('specifier', 'return import(specifier)') as (
      specifier: string,
    ) => Promise<{ default?: TrayConstructor | { default?: TrayConstructor } }>;
    const loaded = await load('systray2');
    // systray2 is CommonJS with `exports.default = SysTray`, so from ESM the
    // class is at `.default.default`. Accept either shape.
    const first = loaded.default;
    const ctor = typeof first === 'function' ? first : first?.default;
    return typeof ctor === 'function' ? ctor : null;
  } catch {
    return null;
  }
}

export function openTrayUrl(url: string): void {
  openUrl(url);
}

function openUrl(url: string): void {
  spawn('cmd.exe', ['/d', '/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

function openFolder(folder: string): void {
  spawn('explorer.exe', [folder], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

function installRoot(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(here, '../../../..'), path.resolve(here, '../../..')];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'start-hidden.vbs'))) return candidate;
  }
  return null;
}

function startupShortcut(): { exists: () => boolean; set: (enabled: boolean) => boolean } {
  const link = path.join(
    process.env.APPDATA || '',
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'Hrvatko Jukebox.lnk',
  );
  return {
    exists: () => fs.existsSync(link),
    set: (enabled) => {
      if (!enabled) {
        fs.rmSync(link, { force: true });
        return true;
      }
      const root = installRoot();
      if (!root) return false;
      const script = [
        '$shell = New-Object -ComObject WScript.Shell',
        '$shortcut = $shell.CreateShortcut($env:HJ_STARTUP_LINK)',
        '$shortcut.TargetPath = $env:HJ_VBS',
        '$shortcut.WorkingDirectory = $env:HJ_INSTALL_ROOT',
        '$shortcut.WindowStyle = 7',
        '$shortcut.Save()',
      ].join('; ');
      const result = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
        {
          windowsHide: true,
          env: {
            ...process.env,
            HJ_STARTUP_LINK: link,
            HJ_VBS: path.join(root, 'start-hidden.vbs'),
            HJ_INSTALL_ROOT: root,
          },
        },
      );
      return result.status === 0 && fs.existsSync(link);
    },
  };
}

function copyBundledIcon(dest: string): boolean {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const file = [
    path.resolve(here, '../../../../packaging/windows/hrvatko-jukebox.ico'),
    path.resolve(here, '../../../../../packaging/windows/hrvatko-jukebox.ico'),
    path.resolve(here, '../../../hrvatko-jukebox.ico'),
    path.resolve(here, '../assets/tray.ico'),
    path.resolve(here, '../../assets/tray.ico'),
  ].find((item) => fs.existsSync(item));
  if (!file) return false;
  fs.copyFileSync(file, dest);
  return true;
}

/** 16×16 32-bit icon, amber, written only when the tray starts. */
function writeIcon(file: string): void {
  const size = 16;
  const header = 40;
  const xor = size * size * 4;
  const and = size * 4;
  const bytesInRes = header + xor + and;
  const offset = 22;
  const buf = Buffer.alloc(offset + bytesInRes);
  buf.writeUInt16LE(0, 0);
  buf.writeUInt16LE(1, 2);
  buf.writeUInt16LE(1, 4);
  buf.writeUInt8(size, 6);
  buf.writeUInt8(size, 7);
  buf.writeUInt16LE(1, 10);
  buf.writeUInt16LE(32, 12);
  buf.writeUInt32LE(bytesInRes, 14);
  buf.writeUInt32LE(offset, 18);
  buf.writeUInt32LE(40, offset);
  buf.writeInt32LE(size, offset + 4);
  buf.writeInt32LE(size * 2, offset + 8);
  buf.writeUInt16LE(1, offset + 12);
  buf.writeUInt16LE(32, offset + 14);
  let pixel = offset + 40;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      buf[pixel] = 0x2a;
      buf[pixel + 1] = 0xb0;
      buf[pixel + 2] = 0xf5;
      buf[pixel + 3] = 0xff;
      pixel += 4;
    }
  }
  fs.writeFileSync(file, buf);
}
