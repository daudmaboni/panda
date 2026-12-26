import type { Server as HttpServer } from 'node:http';
import type { AppName, RealtimeEvent } from '@ride/contracts';
import { Server } from 'socket.io';
import type { Realtime } from './app-context';
import type { Pool } from './db';
import { cookieName, findSession, readCookie } from './http';
import { ADMIN_ROOM } from './records';

export class SocketRealtime implements Realtime {
  private io: Server;
  constructor(http: HttpServer, private pool: Pool, allowedOrigins: string[]) {
    this.io = new Server(http, {
      path: '/socket.io', serveClient: false,
      // Browsers send Origin on WebSocket upgrades without a CORS check, so it is checked here.
      allowRequest: (req, cb) => {
        const origin = req.headers.origin;
        const same = !origin || new URL(origin).host === req.headers.host || allowedOrigins.includes(origin);
        cb(null, same);
      },
    });
    this.io.use(async (socket, next) => {
      try {
        const app = String(socket.handshake.auth.app ?? '');
        const s = await findSession(this.pool, app, readCookie(socket.handshake.headers.cookie, cookieName(app as AppName)));
        if (!s) return next(new Error('UNAUTHENTICATED'));
        // The server picks the rooms from the session. A client cannot ask to join one.
        await socket.join(app === 'admin' ? [ADMIN_ROOM, `session:${s.id}`] : [`${app}:${s.userId}`, `session:${s.id}`]);
        next();
      } catch { next(new Error('INTERNAL')); }
    });
  }
  publish(rooms: string[], event: RealtimeEvent) { if (rooms.length) this.io.to(rooms).emit('event', event); }
  endSession(id: string) { this.io.in(`session:${id}`).disconnectSockets(true); }
  close() { return this.io.close(); }
}
