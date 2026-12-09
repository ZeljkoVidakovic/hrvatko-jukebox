export interface SavedHost {
  hostId: string;
  apiBase: string;
  name: string;
  joinToken: string;
}

/** Asks the Android speaker plugin to keep audio going with the screen off. No-op in the browser. */
export async function startScreenOffSpeaker(hostUrl: string, bridgeToken: string, deviceName: string): Promise<void> {
  if (!isNativeApp()) return;
  const cap = (globalThis as { Capacitor?: { Plugins?: Record<string, { start?: (body: unknown) => Promise<unknown> }> } })
    .Capacitor;
  const plugin = cap?.Plugins?.BridgePlayer;
  if (!plugin?.start) return;
  await plugin.start({ hostUrl, bridgeToken, deviceName });
}

export function isNativeApp(): boolean {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export function savedHosts(): SavedHost[] {
  try {
    const raw = localStorage.getItem('hj.hosts');
    return raw ? (JSON.parse(raw) as SavedHost[]) : [];
  } catch {
    return [];
  }
}

export function rememberHost(host: SavedHost): void {
  const next = [host, ...savedHosts().filter((item) => item.hostId !== host.hostId)].slice(0, 8);
  localStorage.setItem('hj.hosts', JSON.stringify(next));
  localStorage.setItem('hj.apiBase', host.apiBase);
  localStorage.setItem('hj.activeHost', host.hostId);
  void mirror(host.hostId, host);
}

export function forgetHost(): void {
  localStorage.removeItem('hj.apiBase');
  localStorage.removeItem('hj.userToken');
  localStorage.removeItem('hj.adminToken');
  localStorage.removeItem('hj.activeHost');
}

async function mirror(hostId: string, host: SavedHost): Promise<void> {
  if (!isNativeApp()) return;
  const { Preferences } = await import('@capacitor/preferences');
  await Preferences.set({ key: `hj.host.${hostId}`, value: JSON.stringify(host) });
}
