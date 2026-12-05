import websocket from '@fastify/websocket';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { HostContext } from '../context.js';

export async function registerWebsocket(app: FastifyInstance, ctx: HostContext): Promise<void> {
  await app.register(websocket);
  app.get('/ws', { websocket: true, config: { auth: 'public' } }, (socket: WebSocket) => {
    const client = { socket, isAdmin: true, userId: ctx.queue.hostUserId };
    ctx.hub.add(client);
    const queue = ctx.queue.list();
    socket.send(
      JSON.stringify({
        type: 'ready',
        rev: queue.rev,
      }),
    );
    socket.send(
      JSON.stringify({
        type: 'state.snapshot',
        rev: queue.rev,
        queue,
        playback: ctx.player.view(),
        settingsPublic: { partyMode: ctx.settings.get('party_mode') },
        quota: null,
      }),
    );
    socket.on('close', () => ctx.hub.remove(client));
    socket.on('error', () => ctx.hub.remove(client));
  });
}
