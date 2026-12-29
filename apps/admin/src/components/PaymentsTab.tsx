'use client';

import React, { useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { adminApi, ApiRequestError } from '@/lib/api';
import type { AdminPaymentItem } from '@/types/admin';
import { formatDateTime, formatInr, paymentStatusBadge } from './formatters';

interface PaymentsTabProps {
  payments: AdminPaymentItem[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function PaymentsTab({ payments, onRefresh, onNotify }: PaymentsTabProps) {
  const [refundTarget, setRefundTarget] = useState<AdminPaymentItem | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundToWallet, setRefundToWallet] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  function openRefundModal(payment: AdminPaymentItem) {
    const refundable = Math.max(0, payment.amount - payment.refundAmount);
    setRefundTarget(payment);
    setRefundAmount(String(refundable));
    setRefundReason('');
    setRefundToWallet(true);
  }

  async function handleRefundSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTarget) return;
    setSubmitting(true);
    try {
      await adminApi.issueRefund({
        paymentId: refundTarget.id,
        bookingId: refundTarget.bookingId ?? undefined,
        amount: Number(refundAmount),
        reason: refundReason.trim(),
        refundToWallet,
      });
      onNotify(`Refund of ${formatInr(Number(refundAmount))} issued`, 'success');
      setRefundTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Refund failed',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Payment ID</th>
                <th className="px-4 py-3">Booking</th>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Refunded</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-sm text-slate-500">
                    No payment records yet.
                  </td>
                </tr>
              ) : (
                payments.map((p) => {
                  const canRefund =
                    (p.status === 'paid' || p.status === 'partially_refunded') &&
                    p.amount - p.refundAmount > 0;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="font-mono-data px-4 py-3 text-xs text-slate-700">
                        {p.id.slice(0, 8)}...
                      </td>
                      <td className="font-mono-data px-4 py-3 text-xs font-semibold text-slate-900">
                        {p.bookingCode || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-xs font-medium text-slate-900">
                          {p.userName || 'User'}
                        </div>
                        <div className="font-mono-data text-[11px] text-slate-500">
                          {p.userPhone || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs uppercase text-slate-700">{p.method}</td>
                      <td className="font-mono-data px-4 py-3 font-semibold text-slate-900">
                        {formatInr(p.amount)}
                      </td>
                      <td className="font-mono-data px-4 py-3 text-xs text-slate-600">
                        {p.refundAmount > 0 ? formatInr(p.refundAmount) : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${paymentStatusBadge(
                            p.status
                          )}`}
                        >
                          {p.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {formatDateTime(p.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canRefund ? (
                          <button
                            type="button"
                            onClick={() => openRefundModal(p)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-900 hover:text-white"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Issue Refund
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {refundTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Issue Refund ({refundTarget.bookingCode || refundTarget.id.slice(0, 8)})
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Max refundable:{' '}
              <strong className="font-mono-data text-slate-900">
                {formatInr(refundTarget.amount - refundTarget.refundAmount)}
              </strong>
            </p>

            <form onSubmit={handleRefundSubmit} className="mt-4 space-y-4 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Refund Amount (INR)
                </label>
                <input
                  type="number"
                  min={1}
                  max={refundTarget.amount - refundTarget.refundAmount}
                  step="any"
                  required
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  className="font-mono-data w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">Reason</label>
                <textarea
                  rows={2}
                  required
                  minLength={3}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="e.g., Captain cancelled after pickup delay"
                  className="w-full rounded-lg border border-slate-300 p-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={refundToWallet}
                  onChange={(e) => setRefundToWallet(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Credit refund directly to customer Ekride Wallet
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRefundTarget(null)}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm Refund
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
