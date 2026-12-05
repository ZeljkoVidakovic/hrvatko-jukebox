import websocket from '@fastify/websocket';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { HostContext } from '../context.js';

export async function registerWebsocket(app: FastifyInstance, ctx: HostContext): Promise<void> {
  await app.register(websocket);
  app.get('/ws', { websocket: true, config: { auth: 'public' } }, (socket: WebSocket) => {
    let client: { socket: WebSocket; isAdmin: boolean; userId: string | null } | null = null;
    const timer = setTimeout(() => {
      if (!client) socket.close();
    }, 5000);
    socket.once('message', (raw) => {
      clearTimeout(timer);
      let message: { type?: string; userToken?: string; adminToken?: string };
      try {
        message = JSON.parse(String(raw)) as { type?: string; userToken?: string; adminToken?: string };
      } catch {
        socket.close();
        return;
      }
      if (message.type !== 'auth') {
        socket.close();
        return;
      }
      const isAdmin = ctx.auth.adminFromToken(message.adminToken);
      const user = ctx.auth.userFromToken(message.userToken);
      if (!user && !isAdmin) {
        socket.close();
        return;
      }
      client = { socket, isAdmin, userId: user?.id ?? ctx.queue.hostUserId };
      ctx.hub.add(client);
      const queue = ctx.queue.list();
      socket.send(JSON.stringify({ type: 'ready', rev: queue.rev }));
      socket.send(
        JSON.stringify({
          type: 'state.snapshot',
          rev: queue.rev,
          queue,
          playback: ctx.player.view(),
          settingsPublic: { partyMode: ctx.settings.get('party_mode'), joinLocked: ctx.settings.get('join_locked') },
          quota: user ? ctx.queue.quota(user.id) : null,
        }),
      );
    });
    socket.on('close', () => {
      if (client) ctx.hub.remove(client);
    });
    socket.on('error', () => {
      if (client) ctx.hub.remove(client);
    });
  });
}
