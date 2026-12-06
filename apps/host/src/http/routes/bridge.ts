import { bridgeClaimSchema } from '@hrvatko-jukebox/shared';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { HostContext } from '../../context.js';

export function registerBridgeRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/admin/bridge', { config: { auth: 'admin' } }, async () => ctx.bridge.view());

  app.post('/api/admin/bridge/claim', { config: { auth: 'admin' } }, async (request) => {
    const body = bridgeClaimSchema.parse(request.body);
    return ctx.bridge.claim(body.deviceName, Boolean(body.force), body.platform ?? 'browser');
  });

  app.post('/api/admin/bridge/release', { config: { auth: 'admin' } }, async () => {
    ctx.bridge.release();
    await ctx.player.adoptOutputMode();
    return ctx.bridge.view();
  });

  app.get('/ws/bridge', { websocket: true, config: { auth: 'public' } }, (socket: WebSocket) => {
    const timer = setTimeout(() => socket.close(), 5000);
    socket.once('message', (raw) => {
      clearTimeout(timer);
      let message: { type?: string; bridgeToken?: string };
      try {
        message = JSON.parse(String(raw)) as { type?: string; bridgeToken?: string };
      } catch {
        socket.close();
        return;
      }
      if (message.type !== 'auth' || !ctx.bridge.accept(message.bridgeToken, socket)) {
        socket.close();
        return;
      }
      socket.on('message', (next) => {
        try {
          ctx.bridge.handle(JSON.parse(String(next)) as Parameters<typeof ctx.bridge.handle>[0]);
        } catch {
          /* ignore a bad frame */
        }
      });
      socket.on('close', () => ctx.bridge.detach(socket));
    });
  });
}
