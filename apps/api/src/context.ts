import type { DatabaseSync } from 'node:sqlite';
import type { TrackingEvent, UserRole } from '@ekride/shared';
import type { AppCache } from './cache';
import type { AppConfig } from './config';

export interface DispatchOfferRecord {
  bookingId: string;
  candidateCaptainIds: string[];
  rejectedCaptainIds: Set<string>;
  expiresAt: string;
  createdAt: string;
}

export interface WsTicketRecord {
  userId: string;
  role: UserRole;
  bookingId?: string;
  expiresAt: number;
}

export interface TrackingHub {
  broadcast(bookingId: string, event: TrackingEvent | Record<string, unknown>): void;
  getClientCount(bookingId: string): number;
}

export interface AppContext {
  db: DatabaseSync;
  config: AppConfig;
  cache: AppCache;
  trackingHub: TrackingHub;
  dispatchOffers: Map<string, DispatchOfferRecord>;
  wsTickets: Map<string, WsTicketRecord>;
}
