import type { ServerMessage } from '@hrvatko-jukebox/shared';
import type { WebSocket } from 'ws';

export interface LiveClient {
  socket: WebSocket;
  isAdmin: boolean;
  isStaff: boolean;
  userId: string | null;
  restricted: boolean;
  tableSessionId: number | null;
  tv?: boolean;
  tvId?: string;
}

const TV_TYPES = new Set([
  'ready',
  'state.snapshot',
  'queue.updated',
  'playback.tick',
  'player.mode',
  'radio.nowPlaying',
  'settings.updated',
  'library.updated',
  'sponsors.updated',
  'announcement.updated',
  'tv.hello',
  'tv.screen',
  'tv.announce',
  'tv.names',
]);

export class LiveHub {
  clients = new Set<LiveClient>();
  onApproved: ((client: LiveClient) => void) | null = null;

  add(client: LiveClient): void {
    this.clients.add(client);
  }

  remove(client: LiveClient): void {
    this.clients.delete(client);
  }

  broadcast(message: ServerMessage, audience: 'all' | 'admin' | 'staff' = 'all'): void {
    const data = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.tv && !TV_TYPES.has(message.type)) continue;
      if (client.restricted && message.type !== 'membership.updated') continue;
      if (audience === 'admin' && !client.isAdmin && !client.tv) continue;
      if (audience === 'staff' && !client.isStaff && !client.isAdmin) continue;
      if (client.socket.readyState === 1) client.socket.send(data);
    }
  }

  /** Close or un-restrict sockets after approve, kick, or ban. */
  notifyMembership(userId: string, status: string): void {
    for (const client of [...this.clients]) {
      if (client.userId !== userId || client.isStaff) continue;
      if (status === 'kicked' || status === 'banned' || status === 'denied') {
        client.socket.close(4001, status);
        continue;
      }
      client.restricted = status !== 'approved';
      if (!client.restricted) this.onApproved?.(client);
    }
  }

  staffConnected(): boolean {
    for (const client of this.clients) {
      if ((client.isStaff || client.isAdmin) && client.socket.readyState === 1) return true;
    }
    return false;
  }

  adminConnected(): boolean {
    for (const client of this.clients) {
      if (client.isAdmin && client.socket.readyState === 1) return true;
    }
    return false;
  }

  send(userId: string, message: ServerMessage): void {
    const data = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.userId === userId && client.socket.readyState === 1) client.socket.send(data);
    }
  }

  sendToTv(tvId: string, message: ServerMessage): void {
    const data = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.tvId === tvId && client.socket.readyState === 1) client.socket.send(data);
    }
  }

  onlineTvIds(): Set<string> {
    const ids = new Set<string>();
    for (const client of this.clients) {
      if (client.tvId && client.socket.readyState === 1) ids.add(client.tvId);
    }
    return ids;
  }
}
