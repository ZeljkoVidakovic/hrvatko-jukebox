import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from '../logger.js';

export interface MpvEvent {
  event?: string;
  reason?: string;
  request_id?: number;
  error?: string;
  data?: unknown;
  name?: string;
  id?: number;
}

type Waiter = { resolve: (data: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

export class MpvIpc {
  proc: ChildProcess | null = null;
  private socket: net.Socket | null = null;
  private buffer = '';
  private nextId = 1;
  private waiters = new Map<number, Waiter>();
  private dead = false;
  readonly events = new EventTarget();

  constructor(
    private readonly ipcPath: string,
    private readonly log: Logger,
    private readonly playerBin: string | null,
    private readonly mpvPath: string,
    private readonly logFile: string,
    private readonly volume: number,
  ) {}

  get pid(): number | null {
    return this.proc?.pid ?? null;
  }

  async start(): Promise<boolean> {
    this.dead = false;
    if (process.platform !== 'win32' && fs.existsSync(this.ipcPath)) {
      try {
        fs.unlinkSync(this.ipcPath);
      } catch {
        /* stale socket */
      }
    }
    const bin = this.playerBin || this.mpvPath;
    const mpvArgs = [
      '--idle=yes',
      '--no-video',
      '--no-terminal',
      '--force-window=no',
      '--audio-display=no',
      `--input-ipc-server=${this.ipcPath}`,
      '--audio-device=auto',
      `--volume=${this.volume}`,
      '--replaygain=track',
      '--gapless-audio=yes',
      '--keep-open=no',
      '--ytdl=no',
      '--msg-level=all=warn',
      `--log-file=${this.logFile}`,
    ];
    const child = bin.endsWith('.ts')
      ? spawn(process.execPath, ['--import', 'tsx', bin, ...mpvArgs], { stdio: 'ignore' })
      : spawn(bin, mpvArgs, { stdio: 'ignore' });
    this.proc = child;
    const spawned = new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', () => resolve());
    });
    try {
      await spawned;
    } catch (error) {
      this.log.warn('player binary failed to start', error);
      this.proc = null;
      return false;
    }
    child.on('exit', () => {
      this.socket?.destroy();
      this.socket = null;
      if (!this.dead) {
        this.events.dispatchEvent(new Event('exit'));
      }
    });
    const connected = await this.connect();
    if (!connected) return false;
    await this.command(['observe_property', 1, 'time-pos']);
    await this.command(['observe_property', 2, 'duration']);
    await this.command(['observe_property', 3, 'pause']);
    await this.command(['observe_property', 4, 'idle-active']);
    await this.command(['observe_property', 5, 'audio-device']);
    return true;
  }

  async connect(): Promise<boolean> {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      try {
        await this.openSocket();
        return true;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    this.log.warn('could not connect to the player IPC socket');
    return false;
  }

  private openSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = this.ipcPath.startsWith('\\\\.\\pipe\\')
        ? net.connect(this.ipcPath)
        : net.connect(this.ipcPath);
      const fail = (error: Error) => {
        socket.destroy();
        reject(error);
      };
      socket.once('error', fail);
      socket.once('connect', () => {
        socket.off('error', fail);
        this.socket = socket;
        this.buffer = '';
        socket.on('data', (chunk: Buffer | string) => this.onData(chunk));
        socket.on('close', () => {
          if (this.socket === socket) this.socket = null;
        });
        socket.on('error', (error) => this.log.warn('player socket error', error));
        resolve();
      });
    });
  }

  private onData(chunk: Buffer | string): void {
    this.buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) {
        try {
          const message = JSON.parse(line) as MpvEvent;
          if (message.request_id != null && this.waiters.has(message.request_id)) {
            const waiter = this.waiters.get(message.request_id)!;
            clearTimeout(waiter.timer);
            this.waiters.delete(message.request_id);
            if (message.error && message.error !== 'success') waiter.reject(new Error(message.error));
            else waiter.resolve(message.data);
          }
          if (message.event || message.name) {
            this.events.dispatchEvent(new CustomEvent('message', { detail: message }));
          }
        } catch (error) {
          this.log.warn('bad player message', error);
        }
      }
      newline = this.buffer.indexOf('\n');
    }
  }

  command(command: unknown[], timeoutMs = 3000): Promise<unknown> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      if (!this.socket) {
        reject(new Error('player is not connected'));
        return;
      }
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        reject(new Error(`player command timed out: ${String(command[0])}`));
      }, timeoutMs);
      this.waiters.set(id, { resolve, reject, timer });
      this.socket.write(`${JSON.stringify({ command, request_id: id })}\n`);
    });
  }

  async stop(): Promise<void> {
    this.dead = true;
    for (const waiter of this.waiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('player stopped'));
    }
    this.waiters.clear();
    this.socket?.destroy();
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
      await Promise.race([once(this.proc, 'exit'), new Promise((resolve) => setTimeout(resolve, 500))]);
    }
    this.proc = null;
  }
}

export function fakeMpvPath(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../scripts/fake-mpv.ts');
}
