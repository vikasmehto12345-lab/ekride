import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { createTicketSchema, ticketStatusSchema } from '@ekride/shared';
import type { AppContext } from '../context';
import { nowIso } from '../db';
import { asyncHandler, forbidden, notFound, parseSchema, sendSuccess } from '../errors';
import { createRequireAuth } from '../middleware/auth';
import { mapSupportTicket } from '../services/mappers';

const ticketsListQuerySchema = z.object({
  status: ticketStatusSchema.optional(),
});

export function createSupportRouter(ctx: AppContext): Router {
  const router = Router();
  const requireAuth = createRequireAuth(ctx);

  router.post(
    '/support/ticket',
    requireAuth(),
    asyncHandler((req, res) => {
      const body = parseSchema(createTicketSchema, req.body);
      const user = req.authUser!;
      const now = nowIso();

      if (body.bookingId) {
        const booking = ctx.db
          .prepare(
            `SELECT b.id, b.customer_id, c.user_id as captain_user_id
             FROM bookings b
             LEFT JOIN captains c ON c.id = b.captain_id
             WHERE b.id = ?`
          )
          .get(body.bookingId) as
          | { id: string; customer_id: string; captain_user_id: string | null }
          | undefined;

        if (!booking) {
          throw notFound('Referenced booking not found');
        }

        const isAdmin = user.role === 'admin' || user.role === 'super_admin';
        const isCustomer = booking.customer_id === user.id;
        const isAssignedCaptain = booking.captain_user_id === user.id;

        if (!isAdmin && !isCustomer && !isAssignedCaptain) {
          throw forbidden('You are not authorized to link this booking to a support ticket');
        }
      }

      const id = crypto.randomUUID();
      const ticketCode = `TKT-${crypto.randomInt(10000, 99999)}`;

      ctx.db
        .prepare(
          `INSERT INTO support_tickets (
            id, ticket_code, user_id, booking_id, category, priority, status,
            subject, description, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`
        )
        .run(
          id,
          ticketCode,
          user.id,
          body.bookingId ?? null,
          body.category,
          body.priority,
          body.subject,
          body.description,
          now,
          now
        );

      const created = ctx.db
        .prepare('SELECT * FROM support_tickets WHERE id = ?')
        .get(id) as Record<string, unknown>;
      sendSuccess(res, mapSupportTicket(created), 201, 'Support ticket created');
    })
  );

  router.get(
    '/support/tickets',
    requireAuth(),
    asyncHandler((req, res) => {
      const user = req.authUser!;
      const isAdmin = user.role === 'admin' || user.role === 'super_admin';
      const query = parseSchema(ticketsListQuerySchema, req.query);
      const statusFilter = query.status;

      let rows: Record<string, unknown>[];
      if (isAdmin) {
        rows = statusFilter
          ? (ctx.db
              .prepare(
                `SELECT t.*, u.full_name as user_name, u.phone as user_phone, b.booking_code
                 FROM support_tickets t
                 LEFT JOIN users u ON u.id = t.user_id
                 LEFT JOIN bookings b ON b.id = t.booking_id
                 WHERE t.status = ?
                 ORDER BY t.created_at DESC`
              )
              .all(statusFilter) as Record<string, unknown>[])
          : (ctx.db
              .prepare(
                `SELECT t.*, u.full_name as user_name, u.phone as user_phone, b.booking_code
                 FROM support_tickets t
                 LEFT JOIN users u ON u.id = t.user_id
                 LEFT JOIN bookings b ON b.id = t.booking_id
                 ORDER BY t.created_at DESC`
              )
              .all() as Record<string, unknown>[]);
      } else {
        rows = statusFilter
          ? (ctx.db
              .prepare(
                `SELECT t.*, u.full_name as user_name, u.phone as user_phone, b.booking_code
                 FROM support_tickets t
                 LEFT JOIN users u ON u.id = t.user_id
                 LEFT JOIN bookings b ON b.id = t.booking_id
                 WHERE t.user_id = ? AND t.status = ?
                 ORDER BY t.created_at DESC`
              )
              .all(user.id, statusFilter) as Record<string, unknown>[])
          : (ctx.db
              .prepare(
                `SELECT t.*, u.full_name as user_name, u.phone as user_phone, b.booking_code
                 FROM support_tickets t
                 LEFT JOIN users u ON u.id = t.user_id
                 LEFT JOIN bookings b ON b.id = t.booking_id
                 WHERE t.user_id = ?
                 ORDER BY t.created_at DESC`
              )
              .all(user.id) as Record<string, unknown>[]);
      }

      sendSuccess(
        res,
        rows.map((row) => ({
          ...mapSupportTicket(row),
          userName: row.user_name ? String(row.user_name) : null,
          userPhone: row.user_phone ? String(row.user_phone) : null,
          bookingCode: row.booking_code ? String(row.booking_code) : null,
        }))
      );
    })
  );

  router.get(
    '/support/ticket/:id',
    requireAuth(),
    asyncHandler((req, res) => {
      const param = req.params.id.trim();
      const row = ctx.db
        .prepare(
          `SELECT t.*, u.full_name as user_name, u.phone as user_phone, b.booking_code
           FROM support_tickets t
           LEFT JOIN users u ON u.id = t.user_id
           LEFT JOIN bookings b ON b.id = t.booking_id
           WHERE t.id = ? OR UPPER(t.ticket_code) = UPPER(?)
           LIMIT 1`
        )
        .get(param, param) as Record<string, unknown> | undefined;

      if (!row) {
        throw notFound('Support ticket not found');
      }

      const user = req.authUser!;
      const isAdmin = user.role === 'admin' || user.role === 'super_admin';
      if (!isAdmin && String(row.user_id) !== user.id) {
        throw forbidden('You do not have permission to view this support ticket');
      }

      sendSuccess(res, {
        ...mapSupportTicket(row),
        userName: row.user_name ? String(row.user_name) : null,
        userPhone: row.user_phone ? String(row.user_phone) : null,
        bookingCode: row.booking_code ? String(row.booking_code) : null,
      });
    })
  );

  return router;
}
