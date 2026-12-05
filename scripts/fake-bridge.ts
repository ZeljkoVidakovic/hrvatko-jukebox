/**
 * Tiny bridge used by hand tests. Speaks the /ws/bridge protocol and
 * reports started immediately, then ended after FAKE_BRIDGE_MS (default 500).
 *
 *   BRIDGE_URL=ws://127.0.0.1:8787/ws/bridge BRIDGE_TOKEN=... npx tsx scripts/fake-bridge.ts
 */
import WebSocket from 'ws';

const url = process.env.BRIDGE_URL;
const token = process.env.BRIDGE_TOKEN;
const hold = Number(process.env.FAKE_BRIDGE_MS ?? 500);
if (!url || !token) {
  console.error('Set BRIDGE_URL and BRIDGE_TOKEN');
  process.exit(1);
}

const socket = new WebSocket(url);
socket.on('open', () => {
  socket.send(JSON.stringify({ type: 'auth', bridgeToken: token }));
  socket.send(
    JSON.stringify({
      type: 'hello',
      deviceName: 'fake-bridge',
      platform: 'browser',
      capabilities: { codecs: ['mp3', 'aac', 'flac', 'ogg', 'wav'] },
    }),
  );
});
socket.on('message', (raw) => {
  const message = JSON.parse(String(raw)) as { type?: string; itemId?: number };
  if (message.type === 'load' && message.itemId) {
    socket.send(JSON.stringify({ type: 'started', itemId: message.itemId, atMs: Date.now() }));
    setTimeout(() => {
      socket.send(JSON.stringify({ type: 'ended', itemId: message.itemId, atMs: Date.now() }));
    }, hold);
  }
  if (message.type === 'revoked' || message.type === 'stop') socket.close();
});
