'use client';

import React, { useEffect, useState } from 'react';
import {
  Compass,
  Gauge,
  MapPin,
  Navigation,
  Phone,
  Radio,
  RefreshCw,
  X,
} from 'lucide-react';
import type { TrackingEvent } from '@ekride/shared';
import { adminApi } from '@/lib/api';
import type { AdminBookingItem, BookingDetailPayload } from '@/types/admin';
import { bookingStatusBadge, formatDateTime, formatInr, formatServiceLabel } from './formatters';

interface TrackingDrawerProps {
  booking: AdminBookingItem | null;
  onClose: () => void;
}

export function TrackingDrawer({ booking, onClose }: TrackingDrawerProps) {
  const [wsState, setWsState] = useState<'connecting' | 'connected' | 'closed' | 'error'>(
    'connecting'
  );
  const [detail, setDetail] = useState<BookingDetailPayload | null>(null);
  const [latestEvent, setLatestEvent] = useState<TrackingEvent | null>(null);
  const [eventsLog, setEventsLog] = useState<TrackingEvent[]>([]);

  useEffect(() => {
    if (!booking) return;

    let cancelled = false;
    let ws: WebSocket | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    setDetail(null);
    setLatestEvent(null);
    setEventsLog([]);
    setWsState('connecting');

    adminApi
      .getBookingById(booking.id)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch(() => {
        // fallback to summary booking item
      });

    adminApi
      .createTrackingWsUrl(booking.id)
      .then((wsUrl) => {
        if (cancelled) return;
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          if (!cancelled) setWsState('connected');
        };

        ws.onmessage = (evt) => {
          if (cancelled) return;
          try {
            const parsed = JSON.parse(String(evt.data)) as TrackingEvent;
            if (parsed && typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
              setLatestEvent(parsed);
              setEventsLog((prev) => [parsed, ...prev].slice(0, 15));
            }
          } catch {
            // ignore pong or malformed frames
          }
        };

        ws.onerror = () => {
          if (!cancelled) setWsState('error');
        };

        ws.onclose = () => {
          if (!cancelled) setWsState('closed');
        };

        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, 15_000);
      })
      .catch(() => {
        if (!cancelled) setWsState('error');
      });

    return () => {
      cancelled = true;
      if (pingTimer) clearInterval(pingTimer);
      if (ws) ws.close();
    };
  }, [booking]);

  if (!booking) return null;

  const liveLat = latestEvent?.lat ?? detail?.captain?.currentLat ?? booking.pickupLat;
  const liveLng = latestEvent?.lng ?? detail?.captain?.currentLng ?? booking.pickupLng;
  const liveStatus = latestEvent?.status ?? detail?.status ?? booking.status;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-lg flex-col border-l border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono-data text-base font-bold text-slate-900">
                {booking.bookingCode}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize ${bookingStatusBadge(
                  liveStatus
                )}`}
              >
                {liveStatus.replace('_', ' ')}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {formatServiceLabel(booking.serviceType)} · {booking.vehicleType} · {booking.city}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tracking drawer"
            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Radio
                className={`h-4 w-4 ${
                  wsState === 'connected'
                    ? 'text-emerald-600'
                    : wsState === 'connecting'
                    ? 'text-amber-600'
                    : 'text-rose-600'
                }`}
              />
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  WebSocket Telemetry:{' '}
                  <span className="uppercase">{wsState}</span>
                </p>
                <p className="font-mono-data text-[11px] text-slate-500">
                  WS /tracking/{booking.id.slice(0, 8)}... (ticket auth)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                adminApi.getBookingById(booking.id).then(setDetail).catch(() => {});
              }}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <RefreshCw className="h-3 w-3" />
              Sync
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <MapPin className="h-3.5 w-3.5 text-cyan-600" />
                Live Coordinates
              </div>
              <p className="font-mono-data mt-1.5 text-sm font-semibold text-slate-900">
                {liveLat.toFixed(5)}, {liveLng.toFixed(5)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Navigation className="h-3.5 w-3.5 text-emerald-600" />
                ETA & Remaining
              </div>
              <p className="font-mono-data mt-1.5 text-sm font-semibold text-slate-900">
                {latestEvent?.etaMinutes ?? booking.estimatedDurationMin} min ·{' '}
                {latestEvent?.distanceRemainingKm ?? booking.estimatedDistanceKm} km
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Gauge className="h-3.5 w-3.5 text-slate-500" />
                Speed
              </div>
              <p className="font-mono-data mt-1.5 text-sm font-semibold text-slate-900">
                {latestEvent?.speedKmh != null ? `${latestEvent.speedKmh} km/h` : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Compass className="h-3.5 w-3.5 text-slate-500" />
                Heading
              </div>
              <p className="font-mono-data mt-1.5 text-sm font-semibold text-slate-900">
                {latestEvent?.heading != null ? `${latestEvent.heading}°` : '—'}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Route & Fare Snapshot
            </h3>
            <div className="space-y-2 text-sm">
              <div className="flex items-start gap-2.5">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                <div>
                  <p className="text-xs font-medium text-slate-500">Pickup</p>
                  <p className="text-slate-900">{booking.pickupAddress}</p>
                  <p className="font-mono-data text-[11px] text-slate-400">
                    {booking.pickupLat.toFixed(4)}, {booking.pickupLng.toFixed(4)}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-rose-500" />
                <div>
                  <p className="text-xs font-medium text-slate-500">Drop</p>
                  <p className="text-slate-900">{booking.dropAddress}</p>
                  <p className="font-mono-data text-[11px] text-slate-400">
                    {booking.dropLat.toFixed(4)}, {booking.dropLng.toFixed(4)}
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
              <span>
                Est. Fare:{' '}
                <strong className="font-mono-data text-slate-900">
                  {formatInr(booking.finalFare ?? booking.estimatedFare)}
                </strong>
              </span>
              <span>
                Payment:{' '}
                <strong className="uppercase text-slate-900">
                  {booking.paymentMethod} ({booking.paymentStatus})
                </strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-3.5 text-xs">
              <p className="font-semibold uppercase tracking-wider text-slate-500">Customer</p>
              <p className="mt-1.5 font-medium text-slate-900">
                {detail?.customer?.fullName || booking.customerName || 'Customer'}
              </p>
              <p className="font-mono-data mt-0.5 flex items-center gap-1 text-slate-600">
                <Phone className="h-3 w-3" />
                {detail?.customer?.phone || booking.customerPhone || '—'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3.5 text-xs">
              <p className="font-semibold uppercase tracking-wider text-slate-500">
                Assigned Captain
              </p>
              <p className="mt-1.5 font-medium text-slate-900">
                {detail?.captain?.fullName || booking.captainName || 'Awaiting Assignment'}
              </p>
              <p className="font-mono-data mt-0.5 text-slate-600">
                {detail?.captain?.vehicleNumber || booking.captainVehicleNumber || 'No vehicle yet'}
              </p>
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Live Telemetry Stream ({eventsLog.length})
            </h3>
            {eventsLog.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                Waiting for telemetry packets from <span className="font-mono-data">POST /captain/location/update</span>...
              </div>
            ) : (
              <div className="space-y-1.5">
                {eventsLog.map((ev, idx) => (
                  <div
                    key={`${ev.timestamp}-${idx}`}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  >
                    <span className="font-mono-data text-slate-800">
                      {ev.lat.toFixed(5)}, {ev.lng.toFixed(5)}
                    </span>
                    <span className="font-mono-data text-slate-500">
                      {ev.etaMinutes ?? '—'}m · {formatDateTime(ev.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
