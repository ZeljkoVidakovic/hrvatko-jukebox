import websocket from '@fastify/websocket';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { HostContext } from '../context.js';
import type { LiveClient } from '../services/hub.js';

export async function registerWebsocket(app: FastifyInstance, ctx: HostContext): Promise<void> {
  await app.register(websocket);
  ctx.hub.onApproved = (client) => sendSnapshot(ctx, client.socket, client.userId);

  const beat = setInterval(() => {
    for (const client of ctx.hub.clients) {
      const sock = client.socket as WebSocket & { isAlive?: boolean };
      if (sock.readyState !== 1) continue;
      if (sock.isAlive === false) {
        sock.terminate();
        continue;
      }
      sock.isAlive = false;
      sock.ping();
    }
  }, 20_000);
  app.addHook('onClose', async () => {
    clearInterval(beat);
  });

  app.get('/ws', { websocket: true, config: { auth: 'public' } }, (socket: WebSocket) => {
    const alive = socket as WebSocket & { isAlive?: boolean };
    alive.isAlive = true;
    socket.on('pong', () => {
      alive.isAlive = true;
    });
    let client: LiveClient | null = null;
    const timer = setTimeout(() => {
      if (!client) socket.close();
    }, 5000);
    socket.once('message', (raw) => {
      clearTimeout(timer);
      let message: { type?: string; role?: string; userToken?: string; adminToken?: string; staffToken?: string };
      try {
        message = JSON.parse(String(raw)) as typeof message;
      } catch {
        socket.close();
        return;
      }
      if (message.type !== 'auth') {
        socket.close();
        return;
      }
      if (message.role === 'tv') {
        client = {
          socket,
          isAdmin: false,
          isStaff: false,
          userId: null,
          restricted: false,
          tableSessionId: null,
          tv: true,
        };
        ctx.hub.add(client);
        sendSnapshot(ctx, socket, null);
        return;
      }
      const staff = ctx.staff.fromToken(message.staffToken) ?? ctx.staff.fromToken(message.adminToken);
      const isAdmin = Boolean(staff && (staff.role === 'admin' || staff.role === 'owner')) || ctx.auth.adminFromToken(message.adminToken);
      const user = ctx.auth.userFromToken(message.userToken);
      if (!user && !isAdmin && !staff) {
        socket.close();
        return;
      }
      const restricted = Boolean(user && !staff && !isAdmin && !ctx.membership.canUse(user.id, 'GET', '/api/queue').ok);
      client = {
        socket,
        isAdmin,
        isStaff: Boolean(staff) || isAdmin,
        userId: user?.id ?? null,
        restricted,
        tableSessionId: null,
      };
      ctx.hub.add(client);
      if (restricted && user) {
        socket.send(JSON.stringify({ type: 'membership.updated', status: ctx.membership.joinStatus(user.id).status }));
        return;
      }
      sendSnapshot(ctx, socket, user?.id ?? null);
    });
    socket.on('close', () => {
      if (client) ctx.hub.remove(client);
    });
    socket.on('error', () => {
      if (client) ctx.hub.remove(client);
    });
  });
}

function sendSnapshot(ctx: HostContext, socket: WebSocket, userId: string | null): void {
  const queue = ctx.queue.list();
  socket.send(JSON.stringify({ type: 'ready', rev: queue.rev }));
  socket.send(
    JSON.stringify({
      type: 'state.snapshot',
      rev: queue.rev,
      queue,
      playback: ctx.player.view(),
      settingsPublic: {
        partyMode: ctx.settings.get('party_mode'),
        joinLocked: ctx.settings.get('join_locked'),
        skipEnabled: ctx.settings.get('queue_skip_enabled') && ctx.settings.get('queue_skip_price_minor') > 0,
        skipPriceMinor: ctx.settings.get('queue_skip_price_minor'),
      },
      quota: userId ? ctx.queue.quota(userId) : null,
    }),
  );
}
