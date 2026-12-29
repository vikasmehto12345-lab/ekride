import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  haversineKm,
  type BookingStatus,
  type TrackingEvent,
  type UserRole,
} from '@ekride/shared';
import type { AppContext, TrackingHub } from '../context';
import { verifyAccessToken } from '../middleware/auth';

function rejectUpgrade(socket: Duplex, statusLine: string): void {
  try {
    socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\n\r\n`);
  } catch {
    // ignore write failures
  }
  socket.destroy();
}

export function createTrackingHub(): {
  hub: TrackingHub;
  attachToServer: (
    server: import('node:http').Server,
    ctx: AppContext
  ) => WebSocketServer;
} {
  const rooms = new Map<string, Set<WebSocket>>();

  const hub: TrackingHub = {
    broadcast(bookingId: string, event: TrackingEvent | Record<string, unknown>) {
      const clients = rooms.get(bookingId);
      if (!clients || clients.size === 0) return;
      const serialized = JSON.stringify(event);
      for (const ws of clients) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(serialized);
        }
      }
    },
    getClientCount(bookingId: string): number {
      return rooms.get(bookingId)?.size ?? 0;
    },
  };

  function buildSnapshot(ctx: AppContext, bookingId: string): TrackingEvent | null {
    const booking = ctx.db
      .prepare(
        `SELECT id, captain_id, status, pickup_lat, pickup_lng, drop_lat, drop_lng, updated_at
         FROM bookings WHERE id = ?`
      )
      .get(bookingId) as
      | {
          id: string;
          captain_id: string | null;
          status: BookingStatus;
          pickup_lat: number;
          pickup_lng: number;
          drop_lat: number;
          drop_lng: number;
          updated_at: string;
        }
      | undefined;

    if (!booking) return null;

    const latestLoc = ctx.db
      .prepare(
        `SELECT captain_id, lat, lng, heading, speed_kmh, recorded_at
         FROM location_history
         WHERE booking_id = ?
         ORDER BY id DESC
         LIMIT 1`
      )
      .get(bookingId) as
      | {
          captain_id: string;
          lat: number;
          lng: number;
          heading: number | null;
          speed_kmh: number | null;
          recorded_at: string;
        }
      | undefined;

    let lat = latestLoc?.lat ?? booking.pickup_lat;
    let lng = latestLoc?.lng ?? booking.pickup_lng;
    let heading: number | null = latestLoc?.heading ?? null;
    let speedKmh: number | null = latestLoc?.speed_kmh ?? null;
    let captainId = latestLoc?.captain_id ?? booking.captain_id ?? '';
    let timestamp = latestLoc?.recorded_at ?? booking.updated_at;

    if (!latestLoc && booking.captain_id) {
      const cap = ctx.db
        .prepare(
          `SELECT id, current_lat, current_lng, current_heading, last_location_at
           FROM captains WHERE id = ?`
        )
        .get(booking.captain_id) as
        | {
            id: string;
            current_lat: number | null;
            current_lng: number | null;
            current_heading: number | null;
            last_location_at: string | null;
          }
        | undefined;
      if (cap && cap.current_lat != null && cap.current_lng != null) {
        captainId = cap.id;
        lat = cap.current_lat;
        lng = cap.current_lng;
        heading = cap.current_heading;
        timestamp = cap.last_location_at ?? booking.updated_at;
      }
    }

    const target =
      booking.status === 'assigned' || booking.status === 'arriving'
        ? { lat: booking.pickup_lat, lng: booking.pickup_lng }
        : { lat: booking.drop_lat, lng: booking.drop_lng };

    const rawKm = haversineKm({ lat, lng }, target) * 1.25;
    const distanceRemainingKm = Math.round((rawKm + Number.EPSILON) * 100) / 100;
    const effectiveSpeed = speedKmh && speedKmh > 5 ? speedKmh : 24;
    const etaMinutes =
      booking.status === 'completed' || booking.status === 'cancelled'
        ? 0
        : Math.max(1, Math.ceil((distanceRemainingKm / effectiveSpeed) * 60));

    return {
      bookingId: booking.id,
      captainId,
      lat,
      lng,
      heading,
      speedKmh,
      etaMinutes,
      distanceRemainingKm,
      status: booking.status,
      timestamp,
    };
  }

  function attachToServer(server: import('node:http').Server, ctx: AppContext): WebSocketServer {
    const wss = new WebSocketServer({
      noServer: true,
      handleProtocols(protocols) {
        for (const p of protocols) {
          if (p.startsWith('bearer.')) {
            return p;
          }
        }
        return false;
      },
    });

    wss.on('connection', (ws: WebSocket, _req: IncomingMessage, bookingId: string) => {
      let room = rooms.get(bookingId);
      if (!room) {
        room = new Set<WebSocket>();
        rooms.set(bookingId, room);
      }
      room.add(ws);

      const snapshot = buildSnapshot(ctx, bookingId);
      if (snapshot && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(snapshot));
      }

      ws.on('message', (data) => {
        try {
          const text = data.toString();
          if (text === 'ping') {
            ws.send('pong');
          }
        } catch {
          // ignore invalid client messages
        }
      });

      ws.on('close', () => {
        const currentRoom = rooms.get(bookingId);
        if (currentRoom) {
          currentRoom.delete(ws);
          if (currentRoom.size === 0) {
            rooms.delete(bookingId);
          }
        }
      });

      ws.on('error', () => {
        const currentRoom = rooms.get(bookingId);
        if (currentRoom) {
          currentRoom.delete(ws);
          if (currentRoom.size === 0) {
            rooms.delete(bookingId);
          }
        }
      });
    });

    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const originHeader = req.headers.origin;
      if (originHeader && !ctx.config.corsOrigins.includes(originHeader)) {
        rejectUpgrade(socket, '403 Forbidden');
        return;
      }

      let url: URL;
      try {
        const rawHost = req.headers.host || 'localhost';
        if (/[\s/\\]/.test(rawHost)) {
          rejectUpgrade(socket, '400 Bad Request');
          return;
        }
        url = new URL(req.url || '/', `http://${rawHost}`);
      } catch {
        rejectUpgrade(socket, '400 Bad Request');
        return;
      }

      const match = /^\/tracking\/([0-9a-fA-F-]+)$/.exec(url.pathname);
      if (!match) {
        rejectUpgrade(socket, '404 Not Found');
        return;
      }

      const bookingId = match[1];
      const ticketParam = url.searchParams.get('ticket');
      const authHeader = req.headers.authorization;
      const bearerFromHeader =
        authHeader && authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice(7).trim()
          : null;

      let bearerFromProtocol: string | null = null;
      const wsProtocolHeader = req.headers['sec-websocket-protocol'];
      if (typeof wsProtocolHeader === 'string') {
        const parts = wsProtocolHeader.split(',').map((s) => s.trim());
        const found = parts.find((p) => p.startsWith('bearer.'));
        if (found) {
          bearerFromProtocol = found.slice('bearer.'.length).trim() || null;
        }
      }

      let userId: string | null = null;

      if (ticketParam) {
        const nowMs = Date.now();
        for (const [k, rec] of ctx.wsTickets.entries()) {
          if (rec.expiresAt <= nowMs) ctx.wsTickets.delete(k);
        }
        const ticket = ctx.wsTickets.get(ticketParam);
        if (!ticket) {
          rejectUpgrade(socket, '401 Unauthorized');
          return;
        }
        ctx.wsTickets.delete(ticketParam);
        if (ticket.expiresAt <= nowMs) {
          rejectUpgrade(socket, '401 Unauthorized');
          return;
        }
        if (ticket.bookingId && ticket.bookingId !== bookingId) {
          rejectUpgrade(socket, '403 Forbidden');
          return;
        }
        userId = ticket.userId;
      } else {
        const jwtToken = bearerFromHeader || bearerFromProtocol;
        if (!jwtToken) {
          rejectUpgrade(socket, '401 Unauthorized');
          return;
        }
        try {
          const decoded = verifyAccessToken(jwtToken, ctx.config);
          userId = decoded.id;
        } catch {
          rejectUpgrade(socket, '401 Unauthorized');
          return;
        }
      }

      const dbUser = ctx.db
        .prepare('SELECT id, role, is_active FROM users WHERE id = ?')
        .get(userId) as { id: string; role: UserRole; is_active: number } | undefined;

      if (!dbUser || dbUser.is_active !== 1) {
        rejectUpgrade(socket, '401 Unauthorized');
        return;
      }

      const booking = ctx.db
        .prepare(
          `SELECT b.id, b.customer_id, c.user_id as captain_user_id
           FROM bookings b
           LEFT JOIN captains c ON c.id = b.captain_id
           WHERE b.id = ?`
        )
        .get(bookingId) as
        | { id: string; customer_id: string; captain_user_id: string | null }
        | undefined;

      if (!booking) {
        rejectUpgrade(socket, '404 Not Found');
        return;
      }

      const isAdmin = dbUser.role === 'admin' || dbUser.role === 'super_admin';
      const isCustomer = booking.customer_id === dbUser.id;
      const isAssignedCaptain = booking.captain_user_id === dbUser.id;

      if (!isAdmin && !isCustomer && !isAssignedCaptain) {
        rejectUpgrade(socket, '403 Forbidden');
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, bookingId);
      });
    });

    return wss;
  }

  return { hub, attachToServer };
}
