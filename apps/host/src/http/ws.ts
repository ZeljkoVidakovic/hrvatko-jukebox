import websocket from '@fastify/websocket';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { publicSettings, type HostContext } from '../context.js';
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

  app.get('/ws', { websocket: true, config: { auth: 'public' } }, (socket: WebSocket, request: FastifyRequest) => {
    const alive = socket as WebSocket & { isAlive?: boolean };
    alive.isAlive = true;
    let client: LiveClient | null = null;
    socket.on('pong', () => {
      alive.isAlive = true;
      if (client?.tvId) ctx.tvs.touch(client.tvId, request.ip);
    });
    const timer = setTimeout(() => {
      if (!client) socket.close();
    }, 5000);
    socket.once('message', (raw) => {
      clearTimeout(timer);
      let message: {
        type?: string;
        role?: string;
        userToken?: string;
        adminToken?: string;
        staffToken?: string;
        tvId?: string;
        name?: string;
      };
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
        const tvId = message.tvId?.trim() || crypto.randomUUID();
        const row = ctx.tvs.upsert({
          id: tvId,
          name: message.name,
          userAgent: request.headers['user-agent'],
          ip: request.ip,
        });
        client = {
          socket,
          isAdmin: false,
          isStaff: false,
          userId: null,
          restricted: false,
          tableSessionId: null,
          tv: true,
          tvId: row.id,
        };
        ctx.hub.add(client);
        socket.send(
          JSON.stringify({
            type: 'tv.hello',
            id: row.id,
            name: row.name,
            code: row.pairing_code,
            screen: row.screen,
          }),
        );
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
      settingsPublic: publicSettings(ctx),
      quota: userId ? ctx.queue.quota(userId) : null,
    }),
  );
}
