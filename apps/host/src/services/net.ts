import os from 'node:os';
import QRCode from 'qrcode';
import type { SettingsService } from './settings.js';

const VIRTUAL = /vEthernet|WSL|VMware|VirtualBox|Hyper-V|Docker|Tailscale|ZeroTier|Loopback|docker|br-|tun|tap/i;

export interface LanCandidate {
  name: string;
  address: string;
}

export function isPrivateIPv4(address: string): boolean {
  const parts = address.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  return false;
}

export function listLanCandidates(): LanCandidate[] {
  const found: LanCandidate[] = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL.test(name)) continue;
    for (const address of addresses ?? []) {
      const family = String(address.family);
      if (family !== 'IPv4' && family !== '4') continue;
      if (address.internal) continue;
      if (address.address.startsWith('169.254.')) continue;
      if (!isPrivateIPv4(address.address)) continue;
      found.push({ name, address: address.address });
    }
  }
  return found;
}

export class NetService {
  private webPort: number | null = null;

  constructor(
    private readonly settings: SettingsService,
    private port: number,
  ) {}

  /** Dev-only: the Vite origin serves the UI when the host has no built web bundle. */
  useWebPort(port: number | null): void {
    this.webPort = port;
  }

  setPort(port: number): void {
    this.port = port;
  }

  candidates(): LanCandidate[] {
    return listLanCandidates();
  }

  chosenIp(): string {
    const candidates = this.candidates();
    const saved = this.settings.get('chosen_lan_ip');
    if (saved && candidates.some((item) => item.address === saved)) return saved;
    return candidates[0]?.address ?? '127.0.0.1';
  }

  origin(): string {
    const scheme = this.settings.get('https_enabled') ? 'https' : 'http';
    return `${scheme}://${this.chosenIp()}:${this.webPort ?? this.port}`;
  }

  /** Address guests can read on a TV. `/j` redirects to the full join link. */
  shortJoinUrl(): string {
    return `${this.origin()}/j`;
  }

  joinUrl(joinToken: string, hostId: string): string {
    const ip = this.chosenIp();
    const params = new URLSearchParams({ t: joinToken, h: hostId });
    const scheme = this.settings.get('https_enabled') ? 'https' : 'http';
    return `${scheme}://${ip}:${this.webPort ?? this.port}/join?${params.toString()}`;
  }

  async qr(joinToken: string, hostId: string): Promise<{ url: string; svg: string; candidates: LanCandidate[]; chosen: string }> {
    const url = this.joinUrl(joinToken, hostId);
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return { url, svg, candidates: this.candidates(), chosen: this.chosenIp() };
  }
}
