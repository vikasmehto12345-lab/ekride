'use client';

import React, { useState } from 'react';
import { LifeBuoy, Loader2, Search, X } from 'lucide-react';
import { adminApi, ApiRequestError } from '@/lib/api';
import type { AdminTicketItem } from '@/types/admin';
import { formatDateTime, ticketPriorityBadge, ticketStatusBadge } from './formatters';

interface SupportTabProps {
  tickets: AdminTicketItem[];
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function SupportTab({ tickets, onNotify }: SupportTabProps) {
  const [lookupId, setLookupId] = useState('');
  const [searching, setSearching] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState<AdminTicketItem | null>(null);

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    const id = lookupId.trim();
    if (!id) return;
    setSearching(true);
    try {
      const ticket = await adminApi.getTicketById(id);
      setSelectedTicket(ticket);
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Ticket lookup failed',
        'error'
      );
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <LifeBuoy className="h-4 w-4 text-slate-700" />
          <h2 className="text-sm font-semibold text-slate-900">Support Tickets & Disputes</h2>
        </div>

        <form onSubmit={handleLookup} className="flex w-full gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              placeholder="Lookup by Ticket ID or TKT-1001..."
              className="font-mono-data w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Lookup'}
          </button>
        </form>
      </div>

      {selectedTicket && (
        <div className="rounded-xl border border-slate-300 bg-white p-5 shadow-2xs">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-data text-sm font-bold text-slate-900">
                  {selectedTicket.ticketCode}
                </span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${ticketPriorityBadge(
                    selectedTicket.priority
                  )}`}
                >
                  {selectedTicket.priority}
                </span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${ticketStatusBadge(
                    selectedTicket.status
                  )}`}
                >
                  {selectedTicket.status.replace('_', ' ')}
                </span>
              </div>
              <h3 className="mt-1.5 text-base font-semibold text-slate-900">
                {selectedTicket.subject}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setSelectedTicket(null)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100"
              aria-label="Close ticket preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-2 text-sm text-slate-700">{selectedTicket.description}</p>
          <div className="mt-4 flex flex-wrap gap-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
            <span>
              Ticket UUID: <strong className="font-mono-data">{selectedTicket.id}</strong>
            </span>
            <span>
              Category: <strong className="capitalize">{selectedTicket.category.replace('_', ' ')}</strong>
            </span>
            <span>
              Customer:{' '}
              <strong>
                {selectedTicket.userName || 'User'} ({selectedTicket.userPhone || '—'})
              </strong>
            </span>
            <span>
              Booking:{' '}
              <strong className="font-mono-data">
                {selectedTicket.bookingCode || selectedTicket.bookingId || '—'}
              </strong>
            </span>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Ticket</th>
                <th className="px-4 py-3">Subject & Category</th>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Booking</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tickets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-sm text-slate-500">
                    No support tickets found.
                  </td>
                </tr>
              ) : (
                tickets.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="font-mono-data px-4 py-3 text-xs font-semibold text-slate-900">
                      {t.ticketCode}
                    </td>
                    <td className="max-w-xs px-4 py-3">
                      <p className="truncate text-xs font-semibold text-slate-900">{t.subject}</p>
                      <p className="text-[11px] capitalize text-slate-500">
                        {t.category.replace('_', ' ')}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-medium text-slate-800">
                        {t.userName || 'User'}
                      </div>
                      <div className="font-mono-data text-[11px] text-slate-500">
                        {t.userPhone || '—'}
                      </div>
                    </td>
                    <td className="font-mono-data px-4 py-3 text-xs text-slate-700">
                      {t.bookingCode || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize ${ticketPriorityBadge(
                          t.priority
                        )}`}
                      >
                        {t.priority}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize ${ticketStatusBadge(
                          t.status
                        )}`}
                      >
                        {t.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDateTime(t.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          setLookupId(t.id);
                          try {
                            const full = await adminApi.getTicketById(t.id);
                            setSelectedTicket(full);
                          } catch {
                            setSelectedTicket(t);
                          }
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-900 hover:text-white"
                      >
                        View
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
