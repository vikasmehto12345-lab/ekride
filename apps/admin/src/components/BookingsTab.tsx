'use client';

import React, { useMemo, useState } from 'react';
import { Radio, Search } from 'lucide-react';
import { BOOKING_STATUSES, SERVICE_TYPES, type BookingStatus, type ServiceType } from '@ekride/shared';
import type { AdminBookingItem } from '@/types/admin';
import {
  bookingStatusBadge,
  formatDateTime,
  formatInr,
  formatServiceLabel,
} from './formatters';

interface BookingsTabProps {
  bookings: AdminBookingItem[];
  onTrackBooking: (booking: AdminBookingItem) => void;
}

export function BookingsTab({ bookings, onTrackBooking }: BookingsTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<BookingStatus | 'all'>('all');
  const [serviceFilter, setServiceFilter] = useState<ServiceType | 'all'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bookings.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (serviceFilter !== 'all' && b.serviceType !== serviceFilter) return false;
      if (!q) return true;
      return (
        b.bookingCode.toLowerCase().includes(q) ||
        (b.customerName || '').toLowerCase().includes(q) ||
        (b.customerPhone || '').toLowerCase().includes(q) ||
        b.pickupAddress.toLowerCase().includes(q) ||
        b.dropAddress.toLowerCase().includes(q)
      );
    });
  }, [bookings, search, statusFilter, serviceFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search booking code, address, customer..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as BookingStatus | 'all')}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-slate-900 focus:outline-none"
          >
            <option value="all">All Statuses</option>
            {BOOKING_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st.replace('_', ' ')}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by service"
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value as ServiceType | 'all')}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-slate-900 focus:outline-none"
          >
            <option value="all">All Services</option>
            {SERVICE_TYPES.map((sv) => (
              <option key={sv} value={sv}>
                {formatServiceLabel(sv)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Booking</th>
                <th className="px-4 py-3">Service</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Route</th>
                <th className="px-4 py-3">Fare / Dist</th>
                <th className="px-4 py-3">Captain</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Live Telemetry</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-sm text-slate-500">
                    No bookings match the current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 align-top">
                      <div className="font-mono-data font-semibold text-slate-900">
                        {b.bookingCode}
                      </div>
                      <div className="text-[11px] text-slate-500">{formatDateTime(b.createdAt)}</div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="font-medium text-slate-800">
                        {formatServiceLabel(b.serviceType)}
                      </div>
                      <div className="font-mono-data text-[11px] text-slate-500">
                        {b.vehicleType}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="font-medium text-slate-800">
                        {b.customerName || 'Customer'}
                      </div>
                      <div className="font-mono-data text-[11px] text-slate-500">
                        {b.customerPhone || '—'}
                      </div>
                    </td>
                    <td className="max-w-xs px-4 py-3 align-top">
                      <p className="truncate text-xs text-slate-800" title={b.pickupAddress}>
                        <span className="font-semibold text-emerald-700">P:</span> {b.pickupAddress}
                      </p>
                      <p className="truncate text-xs text-slate-600" title={b.dropAddress}>
                        <span className="font-semibold text-rose-700">D:</span> {b.dropAddress}
                      </p>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="font-mono-data font-semibold text-slate-900">
                        {formatInr(b.finalFare ?? b.estimatedFare)}
                      </div>
                      <div className="font-mono-data text-[11px] text-slate-500">
                        {b.estimatedDistanceKm} km · {b.paymentMethod}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="text-xs font-medium text-slate-800">
                        {b.captainName || 'Unassigned'}
                      </div>
                      <div className="font-mono-data text-[11px] text-slate-500">
                        {b.captainVehicleNumber || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${bookingStatusBadge(
                          b.status
                        )}`}
                      >
                        {b.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right align-top">
                      <button
                        type="button"
                        onClick={() => onTrackBooking(b)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 shadow-2xs transition hover:border-slate-900 hover:bg-slate-900 hover:text-white"
                      >
                        <Radio className="h-3.5 w-3.5 text-cyan-600" />
                        Track Live
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
