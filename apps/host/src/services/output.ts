import fs from 'node:fs';
import path from 'node:path';
import type { DeviceKind, OutputMode } from '@hrvatko-jukebox/shared';
import { HttpError } from '../http/errors.js';
import type { LiveHub } from './hub.js';
import type { PlayerService } from './player.js';
import type { SettingsService } from './settings.js';

export interface DeviceInfo {
  name: string;
  description: string;
  kind: DeviceKind;
  handsFree: boolean;
  isDefault: boolean;
}

export function classifyDevice(description: string): { kind: DeviceKind; handsFree: boolean } {
  const text = description.toLowerCase();
  const handsFree = text.includes('hands-free') || text.includes('hands free');
  let kind: DeviceKind = 'unknown';
  if (text.includes('hdmi') || text.includes('displayport')) kind = 'hdmi';
  else if (text.includes('bluetooth') || text.includes('jbl') || handsFree) kind = 'bluetooth';
  else if (text.includes('usb')) kind = 'usb';
  else if (text.includes('realtek') || text.includes('speaker') || text.includes('headphone') || text.includes('aux')) {
    kind = 'aux';
  }
  return { kind, handsFree };
}

export class OutputService {
  private lastList = '';
  private waitingFor = '';
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly player: PlayerService,
    private readonly settings: SettingsService,
    private readonly hub: LiveHub,
    private readonly tonePath: string,
  ) {}

  start(): void {
    this.timer = setInterval(() => {
      if (this.hub.adminConnected()) void this.poll();
    }, 5000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async restore(): Promise<void> {
    const name = this.settings.get('output_device_name');
    if (!name || name === 'auto') return;
    const devices = await this.devices();
    const match =
      devices.find((device) => device.name === name) ||
      devices.find((device) => device.description === this.settings.get('output_device_desc'));
    if (!match) {
      this.hub.broadcast(
        {
          type: 'notice',
          level: 'warn',
          code: 'OUTPUT_LOST',
          message: 'Saved speaker was not found. Using the default device.',
        },
        'admin',
      );
      await this.player.setProperty('audio-device', 'auto');
      return;
    }
    await this.player.setProperty('audio-device', match.name);
  }

  async devices(): Promise<DeviceInfo[]> {
    const raw = await this.player.property('audio-device-list');
    if (!Array.isArray(raw)) return [];
    return raw.map((item) => {
      const row = item as { name?: string; description?: string };
      const description = String(row.description ?? row.name ?? '');
      const classified = classifyDevice(description);
      const name = String(row.name ?? 'auto');
      return { name, description, ...classified, isDefault: name === 'auto' };
    });
  }

  async view(): Promise<{
    mode: OutputMode;
    current: { name: string; description: string } | null;
    devices: DeviceInfo[];
  }> {
    const devices = await this.devices();
    const selected = String((await this.player.property('audio-device')) ?? this.settings.get('output_device_name'));
    const current = devices.find((device) => device.name === selected) ?? {
      name: selected,
      description: this.settings.get('output_device_desc'),
    };
    return { mode: this.settings.get('output_mode'), current, devices };
  }

  async select(name: string): Promise<void> {
    const devices = await this.devices();
    const device = devices.find((item) => item.name === name);
    if (!device && name !== 'auto') throw new HttpError(404, 'NOT_FOUND', 'That output is not connected');
    await this.player.setProperty('audio-device', name);
    const readBack = String((await this.player.property('audio-device')) ?? '');
    if (readBack && readBack !== name) throw new HttpError(409, 'OUTPUT_UNAVAILABLE', 'The player did not switch');
    this.settings.set('output_device_name', name);
    this.settings.set('output_device_desc', device?.description ?? name);
    this.waitingFor = '';
    await this.broadcast();
  }

  async setMode(mode: OutputMode): Promise<void> {
    if (mode !== 'host') {
      throw new HttpError(
        409,
        'MODE_NOT_IMPLEMENTED',
        mode === 'clients'
          ? 'Listen-on-device mode is not switched on yet'
          : 'The phone speaker bridge is not switched on yet',
      );
    }
    this.settings.set('output_mode', 'host');
    await this.broadcast();
  }

  async refresh(): Promise<void> {
    await this.player.recycle();
    await this.restore();
    await this.broadcast();
  }

  async testTone(): Promise<void> {
    fs.mkdirSync(path.dirname(this.tonePath), { recursive: true });
    if (!fs.existsSync(this.tonePath)) fs.writeFileSync(this.tonePath, wavTone());
    await this.player.setProperty('audio-device', this.settings.get('output_device_name'));
    await this.player.preview(this.tonePath);
  }

  async poll(): Promise<void> {
    const devices = await this.devices();
    const encoded = JSON.stringify(devices.map((device) => device.name));
    const changed = encoded !== this.lastList;
    this.lastList = encoded;
    const selected = this.settings.get('output_device_name');
    const present = selected === 'auto' || devices.some((device) => device.name === selected);
    if (!present && selected) {
      this.waitingFor = selected;
      await this.player.pause();
      this.hub.broadcast(
        { type: 'notice', level: 'warn', code: 'OUTPUT_LOST', message: 'Output lost. Playback is paused.' },
        'admin',
      );
      if (this.settings.get('output_on_loss') === 'default') {
        await this.select('auto');
        this.waitingFor = '';
      }
    } else if (this.waitingFor && devices.some((device) => device.name === this.waitingFor)) {
      await this.player.setProperty('audio-device', this.waitingFor);
      this.settings.set('output_device_name', this.waitingFor);
      this.waitingFor = '';
      await this.player.resume();
    }
    if (changed) await this.broadcast();
  }

  private async broadcast(): Promise<void> {
    const view = await this.view();
    this.hub.broadcast({
      type: 'outputs.updated',
      mode: view.mode,
      current: view.current,
      devices: view.devices,
    });
  }
}

function wavTone(): Buffer {
  const sampleRate = 8000;
  const samples = sampleRate / 4;
  const data = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) {
    const value = Math.round(Math.sin((index / sampleRate) * 440 * Math.PI * 2) * 8000);
    data.writeInt16LE(value, index * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
