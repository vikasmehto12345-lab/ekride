'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CreditCard,
  LifeBuoy,
  Loader2,
  LogOut,
  Navigation,
  RefreshCw,
  ShieldCheck,
  Tag,
  UserCheck,
} from 'lucide-react';
import type { AuthUser } from '@ekride/shared';
import { adminApi, ApiRequestError } from '@/lib/api';
import type { AdminBookingItem, AdminDashboardPayload } from '@/types/admin';
import { AdminLoginGate } from '@/components/AdminLoginGate';
import { BookingsTab } from '@/components/BookingsTab';
import { CaptainKycTab } from '@/components/CaptainKycTab';
import { KpiOverview } from '@/components/KpiOverview';
import { PaymentsTab } from '@/components/PaymentsTab';
import { PricingCouponsTab } from '@/components/PricingCouponsTab';
import { SupportTab } from '@/components/SupportTab';
import { TrackingDrawer } from '@/components/TrackingDrawer';

type DashboardTab = 'operations' | 'kyc' | 'pricing' | 'payments' | 'support';

export default function AdminDashboardPage() {
  const [sessionUser, setSessionUser] = useState<AuthUser | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const [dashboard, setDashboard] = useState<AdminDashboardPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<DashboardTab>('operations');
  const [trackingBooking, setTrackingBooking] = useState<AdminBookingItem | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' } | null>(
    null
  );

  const notify = useCallback((message: string, tone: 'success' | 'error' = 'success') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.getDashboard();
      setDashboard(data);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        await adminApi.logout();
        setSessionUser(null);
      } else {
        notify(
          err instanceof ApiRequestError ? err.message : 'Failed to load dashboard data',
          'error'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    let active = true;
    adminApi
      .restoreSession()
      .then((user) => {
        if (active) setSessionUser(user);
      })
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (sessionUser) {
      fetchDashboard();
    }
  }, [sessionUser, fetchDashboard]);

  if (!hydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <Loader2 className="h-6 w-6 animate-spin text-slate-600" />
      </div>
    );
  }

  if (!sessionUser) {
    return (
      <AdminLoginGate
        onAuthenticated={(user) => {
          setSessionUser(user);
        }}
      />
    );
  }

  const tabs: Array<{
    id: DashboardTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    {
      id: 'operations',
      label: 'Live Operations & Bookings',
      icon: Navigation,
      count: dashboard?.metrics.activeBookings,
    },
    {
      id: 'kyc',
      label: 'Captain KYC Approvals',
      icon: UserCheck,
      count: dashboard?.metrics.pendingKycApprovals,
    },
    {
      id: 'pricing',
      label: 'Pricing & Coupons',
      icon: Tag,
      count: dashboard?.coupons.length,
    },
    {
      id: 'payments',
      label: 'Payments & Refunds',
      icon: CreditCard,
      count: dashboard?.payments.length,
    },
    {
      id: 'support',
      label: 'Support Tickets',
      icon: LifeBuoy,
      count: dashboard?.metrics.openSupportTickets,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
              <ShieldCheck className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-900">
                Ekride Operations Control
              </h1>
              <p className="text-xs text-slate-500">
                Multi-Service Mobility · Parcel · Mini-Truck Logistics
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={fetchDashboard}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <div className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs sm:flex">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span className="font-medium text-slate-800">
                {sessionUser.fullName || 'Admin'}
              </span>
              <span className="font-mono-data text-slate-500">
                ({sessionUser.role})
              </span>
            </div>

            <button
              type="button"
              onClick={async () => {
                await adminApi.logout();
                setSessionUser(null);
                setDashboard(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50">
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-xs font-semibold shadow-lg ${
              toast.tone === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}

      <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6">
        {dashboard ? (
          <>
            <KpiOverview metrics={dashboard.metrics} />

            <nav
              aria-label="Admin sections"
              className="flex gap-1.5 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5"
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                      active
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                    {typeof tab.count === 'number' && (
                      <span
                        className={`font-mono-data rounded-full px-1.5 py-0.5 text-[10px] ${
                          active
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {activeTab === 'operations' && (
              <BookingsTab
                bookings={dashboard.recentBookings}
                onTrackBooking={(booking) => setTrackingBooking(booking)}
              />
            )}

            {activeTab === 'kyc' && (
              <CaptainKycTab
                captains={dashboard.captains}
                onRefresh={fetchDashboard}
                onNotify={notify}
              />
            )}

            {activeTab === 'pricing' && (
              <PricingCouponsTab
                coupons={dashboard.coupons}
                onRefreshDashboard={fetchDashboard}
                onNotify={notify}
              />
            )}

            {activeTab === 'payments' && (
              <PaymentsTab
                payments={dashboard.payments}
                onRefresh={fetchDashboard}
                onNotify={notify}
              />
            )}

            {activeTab === 'support' && (
              <SupportTab tickets={dashboard.tickets} onNotify={notify} />
            )}
          </>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-20 text-slate-500">
            <Loader2 className="mb-3 h-6 w-6 animate-spin text-slate-700" />
            <p className="text-sm font-medium">Loading Ekride control plane...</p>
          </div>
        )}
      </main>

      <TrackingDrawer
        booking={trackingBooking}
        onClose={() => setTrackingBooking(null)}
      />
    </div>
  );
}
