import { spawn, type ChildProcess } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { ffmpegBinary } from '../config.js';
import { createIcyParser } from '../radio-sources/parse.js';

/** One upstream station, transcoded once, fanned out to every listener. */
export class LiveRelay {
  icyTitle = '';
  private sourceUrl = '';
  private listeners = new Set<PassThrough>();
  private running = false;
  private child: ChildProcess | null = null;
  private abort: AbortController | null = null;
  onTitle: ((title: string) => void) | null = null;

  setSource(url: string): void {
    this.sourceUrl = url;
    this.icyTitle = '';
    if (this.listeners.size > 0) void this.restart();
  }

  listen(): PassThrough {
    const stream = new PassThrough();
    this.listeners.add(stream);
    stream.on('close', () => {
      this.listeners.delete(stream);
      if (this.listeners.size === 0 && !this.stopping) this.stop();
    });
    if (!this.running && this.sourceUrl) void this.start();
    return stream;
  }

  private stopping = false;

  stop(): void {
    if (this.stopping) return;
    this.stopping = true;
    this.running = false;
    this.abort?.abort();
    this.abort = null;
    this.child?.kill();
    this.child = null;
    for (const listener of this.listeners) listener.end();
    this.listeners.clear();
    this.stopping = false;
  }

  private async restart(): Promise<void> {
    this.stop();
    await this.start();
  }

  private async start(): Promise<void> {
    if (!this.sourceUrl || this.running) return;
    const ffmpeg = ffmpegBinary();
    this.running = true;
    this.abort = new AbortController();
    const child = spawn(ffmpeg, ['-v', 'error', '-i', 'pipe:0', '-f', 'mp3', '-b:a', '192k', 'pipe:1'], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    this.child = child;
    child.stdout?.on('data', (chunk: Buffer) => {
      for (const listener of this.listeners) listener.write(chunk);
    });
    child.stdout?.on('end', () => {
      for (const listener of this.listeners) listener.end();
    });
    child.on('error', () => this.stop());
    try {
      const response = await fetch(this.sourceUrl, {
        headers: { 'Icy-MetaData': '1', 'user-agent': 'HrvatkoJukebox/0.1.0' },
        signal: this.abort.signal,
      });
      const metaInt = Number(response.headers.get('icy-metaint') || 0);
      const parser = createIcyParser(metaInt, (title) => {
        this.icyTitle = title;
        this.onTitle?.(title);
      });
      const reader = response.body?.getReader();
      if (!reader) return;
      while (this.running) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const audio = parser.push(Buffer.from(value));
        if (audio.length) child.stdin?.write(audio);
      }
      child.stdin?.end();
    } catch {
      this.stop();
    }
  }
}
