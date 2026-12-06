import websocket from '@fastify/websocket';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { HostContext } from '../context.js';

export async function registerWebsocket(app: FastifyInstance, ctx: HostContext): Promise<void> {
  await app.register(websocket);
  app.get('/ws', { websocket: true, config: { auth: 'public' } }, (socket: WebSocket) => {
    let client: {
      socket: WebSocket;
      isAdmin: boolean;
      isStaff: boolean;
      userId: string | null;
      restricted: boolean;
      tableSessionId: number | null;
    } | null = null;
    const timer = setTimeout(() => {
      if (!client) socket.close();
    }, 5000);
    socket.once('message', (raw) => {
      clearTimeout(timer);
      let message: { type?: string; userToken?: string; adminToken?: string; staffToken?: string };
      try {
        message = JSON.parse(String(raw)) as { type?: string; userToken?: string; adminToken?: string; staffToken?: string };
      } catch {
        socket.close();
        return;
      }
      if (message.type !== 'auth') {
        socket.close();
        return;
      }
      const staff = ctx.staff.fromToken(message.staffToken) ?? ctx.staff.fromToken(message.adminToken);
      const isAdmin = Boolean(staff && (staff.role === 'admin' || staff.role === 'owner')) || ctx.auth.adminFromToken(message.adminToken);
      const user = ctx.auth.userFromToken(message.userToken);
      if (!user && !isAdmin && !staff) {
        socket.close();
        return;
      }
      const restricted = Boolean(user && !staff && !ctx.membership.canUse(user.id, 'GET', '/api/queue').ok);
      client = {
        socket,
        isAdmin,
        isStaff: Boolean(staff) || isAdmin,
        userId: user?.id ?? null,
        restricted,
        tableSessionId: null,
      };
      ctx.hub.add(client);
      if (restricted) {
        socket.send(JSON.stringify({ type: 'membership.updated', status: ctx.membership.joinStatus(user!.id).status }));
        return;
      }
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
