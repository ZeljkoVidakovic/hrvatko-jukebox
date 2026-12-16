/**
 * Speaks a small slice of mpv's JSON IPC so the queue can be tested without audio hardware.
 * FAKE_MPV_DURATION_MS controls how long a loaded file plays before end-file eof.
 * FAKE_MPV_CONTROL, if set, is a JSON file polled for { devices, dropDevice }.
 */
import fs from 'node:fs';
import net from 'node:net';

const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('mpv 0.42.0-fake Copyright © fake-mpv\n');
  process.exit(0);
}

function option(name: string): string | undefined {
  const prefix = `${name}=`;
  const found = args.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

const ipc = option('--input-ipc-server');
if (!ipc) {
  console.error('fake-mpv: missing --input-ipc-server');
  process.exit(1);
}

if (process.platform !== 'win32' && fs.existsSync(ipc)) fs.unlinkSync(ipc);

const durationMs = Number(process.env.FAKE_MPV_DURATION_MS || '400');
let socket: net.Socket | null = null;
let paused = false;
let timePos = 0;
let volume = Number(option('--volume') ?? 80);
let audioDevice = option('--audio-device') || 'auto';
let current: string | null = null;
let playlist: string[] = [];
let playlistPos = -1;
let playTimer: NodeJS.Timeout | null = null;
let tickTimer: NodeJS.Timeout | null = null;
let startedAt = 0;
const observed = new Map<number, string>();

let devices = [
  { name: 'auto', description: 'Autoselect device' },
  { name: 'wasapi/{speakers}', description: 'Speakers (Realtek High Definition Audio)' },
  { name: 'wasapi/{jbl}', description: 'Speakers (JBL 720 Stereo)' },
  { name: 'wasapi/{handsfree}', description: 'Headset (JBL 720 Hands-Free)' },
];

function send(message: unknown): void {
  socket?.write(`${JSON.stringify(message)}\n`);
}

function reply(id: unknown, data: unknown): void {
  if (id === undefined) return;
  send({ request_id: id, error: 'success', data });
}

function valueOf(prop: string): unknown {
  if (prop === 'time-pos') return timePos;
  if (prop === 'duration') return current ? durationMs / 1000 : null;
  if (prop === 'pause') return paused;
  if (prop === 'idle-active') return current == null;
  if (prop === 'volume') return volume;
  if (prop === 'audio-device') return audioDevice;
  if (prop === 'audio-device-list') return devices;
  if (prop === 'metadata') return {};
  if (prop === 'media-title') return current;
  return null;
}

function emit(prop: string): void {
  for (const [id, name] of observed) {
    if (name === prop) send({ event: 'property-change', id, name, data: valueOf(prop) });
  }
}

function stopTimers(): void {
  if (playTimer) clearTimeout(playTimer);
  if (tickTimer) clearInterval(tickTimer);
  playTimer = null;
  tickTimer = null;
}

function arm(file: string): void {
  stopTimers();
  current = file;
  if (file.includes('__error__')) {
    send({ event: 'end-file', reason: 'error' });
    current = null;
    emit('idle-active');
    return;
  }
  startedAt = Date.now() - timePos * 1000;
  paused = false;
  send({ event: 'file-loaded' });
  emit('pause');
  emit('duration');
  emit('idle-active');
  tickTimer = setInterval(() => {
    if (paused || !current) return;
    timePos = (Date.now() - startedAt) / 1000;
    emit('time-pos');
  }, 100);
  const remain = Math.max(30, durationMs - timePos * 1000);
  playTimer = setTimeout(() => {
    if (!current) return;
    finishNatural();
  }, remain);
  const crashAfter = Number(process.env.FAKE_MPV_CRASH_AFTER_MS || '0');
  const crashFlag = process.env.FAKE_MPV_CRASH_FLAG;
  if (crashAfter > 0) {
    setTimeout(() => {
      if (!current) return;
      if (crashFlag && fs.existsSync(crashFlag)) return;
      if (crashFlag) {
        try {
          fs.writeFileSync(crashFlag, '1');
        } catch {
          /* the next process still plays */
        }
      }
      process.exit(1);
    }, crashAfter);
  }
}

function playAt(index: number): void {
  playlistPos = index;
  const file = playlist[index];
  if (!file) {
    current = null;
    stopTimers();
    emit('idle-active');
    return;
  }
  arm(file);
}

function finishNatural(): void {
  send({ event: 'end-file', reason: 'eof' });
  if (playlistPos >= 0 && playlistPos + 1 < playlist.length) {
    timePos = 0;
    playAt(playlistPos + 1);
    return;
  }
  current = null;
  stopTimers();
  emit('idle-active');
}

function handle(message: { command?: unknown[]; request_id?: number }): void {
  const command = message.command ?? [];
  const op = String(command[0] ?? '');
  const id = message.request_id;
  if (op === 'loadfile') {
    const file = String(command[1] ?? '');
    const mode = String(command[2] ?? 'replace');
    if (mode === 'append') {
      if (playlist.length >= 2) {
        reply(id, null);
        return;
      }
      playlist.push(file);
      reply(id, null);
      if (!current) playAt(playlist.length - 1);
      return;
    }
    if (current) send({ event: 'end-file', reason: 'stop' });
    stopTimers();
    playlist = [file];
    timePos = 0;
    const startArg = command.find((part) => typeof part === 'string' && /^start=/.test(part));
    const start = /^start=(\d+(?:\.\d+)?)$/.exec(String(startArg ?? ''));
    if (start) timePos = Number(start[1]);
    reply(id, null);
    playAt(0);
    return;
  }
  if (op === 'playlist-remove') {
    const index = Number(command[1]);
    if (!Number.isInteger(index) || index < 0 || index >= playlist.length) {
      reply(id, null);
      return;
    }
    playlist.splice(index, 1);
    if (playlist.length === 0) {
      playlistPos = -1;
      current = null;
      stopTimers();
    } else if (index < playlistPos) {
      playlistPos -= 1;
    } else if (index === playlistPos) {
      timePos = 0;
      reply(id, null);
      playAt(Math.min(index, playlist.length - 1));
      return;
    }
    reply(id, null);
    return;
  }
  if (op === 'set_property') {
    const prop = String(command[1] ?? '');
    const value = command[2];
    if (prop === 'pause') {
      paused = Boolean(value);
      if (paused) {
        timePos = current ? (Date.now() - startedAt) / 1000 : timePos;
        stopTimers();
      } else if (current) {
        startedAt = Date.now() - timePos * 1000;
        tickTimer = setInterval(() => {
          if (paused || !current) return;
          timePos = (Date.now() - startedAt) / 1000;
          emit('time-pos');
        }, 100);
      }
    } else if (prop === 'volume') volume = Number(value);
    else if (prop === 'audio-device') audioDevice = String(value);
    reply(id, null);
    emit(prop);
    return;
  }
  if (op === 'get_property') {
    reply(id, valueOf(String(command[1] ?? '')));
    return;
  }
  if (op === 'observe_property') {
    observed.set(Number(command[1]), String(command[2]));
    reply(id, null);
    emit(String(command[2]));
    return;
  }
  if (op === 'stop') {
    if (current) send({ event: 'end-file', reason: 'stop' });
    playlist = [];
    playlistPos = -1;
    current = null;
    stopTimers();
    reply(id, null);
    emit('idle-active');
    return;
  }
  if (op === 'seek') {
    timePos = Number(command[1] ?? 0);
    startedAt = Date.now() - timePos * 1000;
    reply(id, null);
    emit('time-pos');
    return;
  }
  reply(id, null);
}

const control = process.env.FAKE_MPV_CONTROL;
if (control) {
  setInterval(() => {
    try {
      const parsed = JSON.parse(fs.readFileSync(control, 'utf8')) as { devices?: typeof devices };
      if (parsed.devices) {
        const next = JSON.stringify(parsed.devices);
        if (next !== JSON.stringify(devices)) {
          devices = parsed.devices;
          emit('audio-device-list');
        }
      }
    } catch {
      /* control file optional */
    }
  }, 200);
}

const server = net.createServer((connection) => {
  socket = connection;
  let buffer = '';
  connection.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        try {
          handle(JSON.parse(line) as { command?: unknown[]; request_id?: number });
        } catch (error) {
          console.error('fake-mpv bad json', error);
        }
      }
      newline = buffer.indexOf('\n');
    }
  });
});

server.listen(ipc);
process.on('SIGTERM', () => {
  stopTimers();
  server.close();
  process.exit(0);
});
