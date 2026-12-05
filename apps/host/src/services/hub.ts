import type { ServerMessage } from '@hrvatko-jukebox/shared';
import type { WebSocket } from 'ws';

export interface LiveClient {
  socket: WebSocket;
  isAdmin: boolean;
  userId: string | null;
}

export class LiveHub {
  clients = new Set<LiveClient>();

  add(client: LiveClient): void {
    this.clients.add(client);
  }

  remove(client: LiveClient): void {
    this.clients.delete(client);
  }

  broadcast(message: ServerMessage, audience: 'all' | 'admin' = 'all'): void {
    const data = JSON.stringify(message);
    for (const client of this.clients) {
      if (audience === 'admin' && !client.isAdmin) continue;
      if (client.socket.readyState === 1) client.socket.send(data);
    }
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
}
