import { absoluteUrl, api } from '../api';
import { isNativeApp, startScreenOffSpeaker } from '../native';

/** Browser bridge. Best effort: keep the screen on. Android uses the native plugin. */
export class BrowserBridge {
  private socket: WebSocket | null = null;
  private audio = new Audio();
  private itemId = 0;

  async start(deviceName: string, force = false): Promise<void> {
    const claimed = await api<{ bridgeToken: string }>('/api/admin/bridge/claim', {
      method: 'POST',
      body: JSON.stringify({ deviceName, platform: isNativeApp() ? 'android-native' : 'browser', force }),
    });
    if (isNativeApp()) {
      await startScreenOffSpeaker(absoluteUrl('/'), claimed.bridgeToken, deviceName).catch(() => undefined);
    }
    const base = absoluteUrl('/ws/bridge');
    const target = base.startsWith('http') ? new URL(base) : new URL('/ws/bridge', location.href);
    const proto = target.protocol === 'https:' ? 'wss' : 'ws';
    this.socket = new WebSocket(`${proto}://${target.host}/ws/bridge`);
    this.socket.onopen = () => {
      this.socket?.send(JSON.stringify({ type: 'auth', bridgeToken: claimed.bridgeToken }));
      this.socket?.send(
        JSON.stringify({
          type: 'hello',
          deviceName,
          platform: 'browser',
          capabilities: { codecs: ['mp3', 'aac', 'm4a', 'ogg', 'wav', 'flac'] },
        }),
      );
    };
    this.socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { type?: string; url?: string; itemId?: number; startMs?: number };
      if (message.type === 'radio' && message.url) {
        this.audio.src = message.url;
        void this.audio.play().catch(() => undefined);
      }
      if (message.type === 'prefetch' && message.url) {
        const warm = new Audio();
        warm.preload = 'auto';
        warm.src = message.url;
      }
      if (message.type === 'load' && message.url) {
        this.itemId = message.itemId ?? 0;
        this.audio.src = message.url;
        this.audio.currentTime = (message.startMs ?? 0) / 1000;
        void this.audio.play().then(() => {
          this.socket?.send(JSON.stringify({ type: 'started', itemId: this.itemId, atMs: Date.now() }));
        });
      }
      if (message.type === 'stop' || message.type === 'revoked') {
        this.audio.pause();
        this.socket?.close();
      }
    };
    this.audio.onended = () => {
      this.socket?.send(JSON.stringify({ type: 'ended', itemId: this.itemId, atMs: Date.now() }));
    };
  }

  stop(): void {
    this.audio.pause();
    this.socket?.close();
  }
}
