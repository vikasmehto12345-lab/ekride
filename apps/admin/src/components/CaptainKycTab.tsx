'use client';

import React, { useMemo, useState } from 'react';
import { CheckCircle2, Eye, FileText, Loader2, ShieldCheck, Star, XCircle } from 'lucide-react';
import { adminApi, ApiRequestError } from '@/lib/api';
import type { AdminCaptainItem } from '@/types/admin';
import { kycStatusBadge } from './formatters';

interface CaptainKycTabProps {
  captains: AdminCaptainItem[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function CaptainKycTab({ captains, onRefresh, onNotify }: CaptainKycTabProps) {
  const [filterMode, setFilterMode] = useState<'pending' | 'all'>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminCaptainItem | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{
    title: string;
    url: string;
    contentType: string;
  } | null>(null);
  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);

  const visibleCaptains = useMemo(() => {
    if (filterMode === 'all') return captains;
    return captains.filter(
      (c) => c.kycStatus === 'pending' || c.kycStatus === 'under_review'
    );
  }, [captains, filterMode]);

  async function handleViewDoc(docId: string, label: string) {
    setLoadingDocId(docId);
    try {
      const res = await adminApi.fetchKycDocBlobUrl(docId);
      setPreviewDoc({ title: label, url: res.url, contentType: res.contentType });
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Unable to preview document',
        'error'
      );
    } finally {
      setLoadingDocId(null);
    }
  }

  async function handleApprove(captain: AdminCaptainItem) {
    setBusyId(captain.id);
    try {
      await adminApi.approveCaptain({
        captainId: captain.id,
        decision: 'approved',
      });
      onNotify(`Approved KYC for ${captain.fullName || captain.phone}`, 'success');
      await onRefresh();
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Failed to approve captain',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmReject(e: React.FormEvent) {
    e.preventDefault();
    if (!rejectTarget) return;
    if (rejectionReason.trim().length < 3) {
      onNotify('Please provide a rejection reason (min 3 characters)', 'error');
      return;
    }

    setBusyId(rejectTarget.id);
    try {
      await adminApi.approveCaptain({
        captainId: rejectTarget.id,
        decision: 'rejected',
        rejectionReason: rejectionReason.trim(),
      });
      onNotify(`Rejected KYC for ${rejectTarget.fullName || rejectTarget.phone}`, 'success');
      setRejectTarget(null);
      setRejectionReason('');
      await onRefresh();
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Failed to reject captain',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-slate-700" />
          <h2 className="text-sm font-semibold text-slate-900">
            Captain Verification & Onboarding Queue
          </h2>
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setFilterMode('pending')}
            className={`rounded-md px-3 py-1.5 transition ${
              filterMode === 'pending'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Pending Review (
            {
              captains.filter(
                (c) => c.kycStatus === 'pending' || c.kycStatus === 'under_review'
              ).length
            }
            )
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`rounded-md px-3 py-1.5 transition ${
              filterMode === 'all'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Captains ({captains.length})
          </button>
        </div>
      </div>

      {visibleCaptains.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No captains in the {filterMode === 'pending' ? 'pending review' : ''} queue.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visibleCaptains.map((cap) => (
            <div
              key={cap.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900">
                        {cap.fullName || 'Unnamed Captain'}
                      </h3>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${kycStatusBadge(
                          cap.kycStatus
                        )}`}
                      >
                        {cap.kycStatus.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="font-mono-data mt-0.5 text-xs text-slate-500">
                      {cap.countryCode} {cap.phone} · {cap.city}
                    </p>
                  </div>
                  <div className="text-right text-xs">
                    <div className="inline-flex items-center gap-1 font-semibold text-slate-800">
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                      {cap.ratingAvg.toFixed(2)}
                    </div>
                    <p className="text-[11px] text-slate-500">{cap.totalTrips} trips</p>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
                  <div>
                    <span className="text-slate-500">Vehicle:</span>{' '}
                    <span className="font-mono-data font-medium text-slate-900">
                      {cap.vehicleType}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Plate:</span>{' '}
                    <span className="font-mono-data font-medium text-slate-900">
                      {cap.vehicleNumber || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Model:</span>{' '}
                    <span className="font-medium text-slate-900">
                      {[cap.vehicleMake, cap.vehicleModel].filter(Boolean).join(' ') || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Online:</span>{' '}
                    <span
                      className={`font-semibold ${
                        cap.isOnline ? 'text-emerald-700' : 'text-slate-600'
                      }`}
                    >
                      {cap.isOnline ? 'Online' : 'Offline'}
                    </span>
                  </div>
                  <div className="col-span-2 flex items-center justify-between rounded-md border border-slate-200/80 bg-white px-2.5 py-1.5">
                    <span className="text-slate-500">Cash in Hand (Limit ₹1,000):</span>
                    <span
                      className={`font-mono-data font-bold ${
                        (cap.cashInHand ?? 0) >= 1000
                          ? 'text-rose-700'
                          : (cap.cashInHand ?? 0) > 0
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      ₹{(cap.cashInHand ?? 0).toFixed(0)}
                      {(cap.cashInHand ?? 0) >= 1000 ? ' (LOCKED)' : ''}
                    </span>
                  </div>
                </div>

                {cap.kycRejectionReason && (
                  <p className="mt-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-800">
                    Rejection note: {cap.kycRejectionReason}
                  </p>
                )}

                <div className="mt-4">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Uploaded KYC Documents ({cap.kycDocs.length})
                    </p>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        cap.docsCompleted
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {cap.docsCompleted ? 'ALL REQUIRED UPLOADED' : 'INCOMPLETE DOCS'}
                    </span>
                  </div>
                  {cap.kycDocs.length === 0 ? (
                    <p className="text-xs text-slate-500">No documents uploaded yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {cap.kycDocs.map((doc) => (
                        <div
                          key={doc.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <div className="truncate">
                              <span className="font-medium capitalize text-slate-800">
                                {doc.docType.replace(/_/g, ' ')}
                              </span>
                              {doc.docNumber && (
                                <span className="font-mono-data ml-2 text-slate-500">
                                  ({doc.docNumber})
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={loadingDocId === doc.id}
                              onClick={() =>
                                handleViewDoc(
                                  doc.id,
                                  `${cap.fullName || cap.phone} — ${doc.docType.replace(/_/g, ' ')}`
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              {loadingDocId === doc.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Eye className="h-3 w-3" />
                              )}
                              View
                            </button>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${kycStatusBadge(
                                doc.status
                              )}`}
                            >
                              {doc.status.replace('_', ' ')}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
                {(cap.cashInHand ?? 0) > 0 && (
                  <button
                    type="button"
                    disabled={busyId === cap.id}
                    onClick={async () => {
                      setBusyId(cap.id);
                      try {
                        await adminApi.settleCaptainCash({ captainId: cap.id });
                        onNotify(
                          `Cash settled (₹0) & ID unlocked for ${cap.fullName || cap.phone}`
                        );
                        await onRefresh();
                      } catch (err) {
                        onNotify(
                          err instanceof ApiRequestError
                            ? err.message
                            : 'Failed to settle captain cash',
                          'error'
                        );
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                  >
                    Settle Cash (Reset ₹0)
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyId === cap.id}
                  onClick={() => {
                    setRejectTarget(cap);
                    setRejectionReason('');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Reject
                </button>
                <button
                  type="button"
                  disabled={busyId === cap.id || cap.kycStatus === 'approved'}
                  onClick={() => handleApprove(cap)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busyId === cap.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {cap.kycStatus === 'approved' ? 'Approved' : 'Approve Captain'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Reject Captain KYC: {rejectTarget.fullName || rejectTarget.phone}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Specify the reason so the captain can re-upload valid documents.
            </p>
            <form onSubmit={handleConfirmReject} className="mt-4 space-y-4">
              <textarea
                rows={3}
                required
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="e.g., Driving license image is blurred or expired."
                className="w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === rejectTarget.id}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                >
                  Confirm Rejection
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {previewDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4"
          onClick={() => {
            URL.revokeObjectURL(previewDoc.url);
            setPreviewDoc(null);
          }}
        >
          <div
            className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h3 className="text-sm font-bold text-slate-900 capitalize">{previewDoc.title}</h3>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewDoc.url);
                  setPreviewDoc(null);
                }}
                className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="flex max-h-[75vh] items-center justify-center overflow-auto bg-slate-100 p-4">
              {previewDoc.contentType.includes('pdf') ? (
                <iframe
                  title={previewDoc.title}
                  src={previewDoc.url}
                  className="h-[65vh] w-full rounded-lg border border-slate-200 bg-white"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewDoc.url}
                  alt={previewDoc.title}
                  className="max-h-[68vh] rounded-lg object-contain shadow"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
