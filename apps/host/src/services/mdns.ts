import type { Logger } from '../logger.js';

type BonjourHandle = {
  publish: (opts: { name: string; type: string; port: number; host?: string }) => { stop: () => void };
  find: (opts: { type: string }, cb: (service: { name?: string; referer?: { address?: string }; port?: number; host?: string; fqdn?: string }) => void) => { stop: () => void };
  destroy: () => void;
};

export class MdnsService {
  private bonjour: BonjourHandle | null = null;
  private ads: { stop: () => void }[] = [];
  private browsers: { stop: () => void }[] = [];
  private found: { name: string; type: string; ip: string; port?: number }[] = [];

  constructor(
    private readonly log: Logger,
    private readonly disabled: boolean,
  ) {}

  async start(port: number): Promise<void> {
    if (this.disabled) return;
    try {
      const load = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<{ default?: new () => BonjourHandle; Bonjour?: new () => BonjourHandle }>;
      const mod = await load('bonjour-service');
      const Ctor = mod.Bonjour ?? mod.default;
      if (!Ctor) return;
      this.bonjour = new Ctor();
      const httpPort = port === 80 ? 80 : port;
      this.ads.push(
        this.bonjour.publish({ name: 'hrvatkojukebox', type: 'http', port: httpPort, host: 'hrvatkojukebox.local' }),
      );
      this.ads.push(this.bonjour.publish({ name: 'Hrvatko Jukebox', type: 'hrvatko-jukebox', port: httpPort }));
      for (const type of ['googlecast', 'androidtvremote2', 'airplay']) {
        const browser = this.bonjour.find({ type }, (service) => {
          const ip = service.referer?.address || service.host || '';
          if (!ip) return;
          if (this.found.some((row) => row.ip === ip && row.type === type)) return;
          this.found.push({ name: service.name || type, type, ip, port: service.port });
        });
        this.browsers.push(browser);
      }
      this.log.info(`mDNS advertised hrvatkojukebox.local on port ${httpPort}`);
    } catch (error) {
      this.log.warn('mDNS did not start', error);
    }
  }

  snapshot(): { name: string; type: string; ip: string; port?: number }[] {
    return [...this.found];
  }

  stop(): void {
    for (const item of this.browsers) {
      try {
        item.stop();
      } catch {
        /* already stopped */
      }
    }
    for (const item of this.ads) {
      try {
        item.stop();
      } catch {
        /* already stopped */
      }
    }
    this.browsers = [];
    this.ads = [];
    try {
      this.bonjour?.destroy();
    } catch {
      /* already stopped */
    }
    this.bonjour = null;
  }
}
