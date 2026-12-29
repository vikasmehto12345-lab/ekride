'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Globe,
  LayoutDashboard,
  LifeBuoy,
  Loader2,
  LogOut,
  MapPin,
  Megaphone,
  Navigation,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  UserCheck,
} from 'lucide-react';
import type { AuthUser } from '@ekride/shared';
import { adminApi, ApiRequestError } from '@/lib/api';
import type { AdminBookingItem, AdminDashboardPayload } from '@/types/admin';
import { AdminLoginGate } from '@/components/AdminLoginGate';
import { BookingsTab } from '@/components/BookingsTab';
import { CaptainKycTab } from '@/components/CaptainKycTab';
import { CityZonesTab } from '@/components/CityZonesTab';
import { KpiOverview } from '@/components/KpiOverview';
import { PaymentsTab } from '@/components/PaymentsTab';
import { PricingCouponsTab } from '@/components/PricingCouponsTab';
import { StickerAdsTab } from '@/components/StickerAdsTab';
import { SupportTab } from '@/components/SupportTab';
import { TrackingDrawer } from '@/components/TrackingDrawer';

type DashboardTab = 'operations' | 'zones' | 'kyc' | 'ads' | 'pricing' | 'payments' | 'support';

export default function AdminDashboardPage() {
  const [sessionUser, setSessionUser] = useState<AuthUser | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const [dashboard, setDashboard] = useState<AdminDashboardPayload | null>(null);
  const [selectedCity, setSelectedCity] = useState<string>('all');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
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
    setLoadError(null);
    try {
      const data = await adminApi.getDashboard(selectedCity);
      setDashboard(data);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        await adminApi.logout();
        setSessionUser(null);
      } else {
        const msg =
          err instanceof ApiRequestError ? err.message : 'Failed to load dashboard data';
        setLoadError(msg);
        notify(msg, 'error');
      }
    } finally {
      setLoading(false);
    }
  }, [notify, selectedCity]);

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

  const liveMapCenter = useMemo(() => {
    const first = dashboard?.recentBookings?.[0];
    if (first?.pickupLat && first?.pickupLng) {
      return { lat: first.pickupLat, lng: first.pickupLng };
    }
    return { lat: 25.6687, lng: 85.8368 };
  }, [dashboard?.recentBookings]);

  if (!hydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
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
      label: 'Live Bookings & Map',
      icon: LayoutDashboard,
      count: dashboard?.metrics.activeBookings,
    },
    {
      id: 'zones',
      label: 'City Zones & Locks',
      icon: Globe,
      count: dashboard?.cityZones?.length,
    },
    {
      id: 'kyc',
      label: 'Captain KYC',
      icon: UserCheck,
      count: dashboard?.metrics.pendingKycApprovals,
    },
    {
      id: 'ads',
      label: 'Sticker Ads',
      icon: Megaphone,
      count: dashboard?.stickerAds?.filter((a) => a.isActive).length,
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
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Emerald Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between bg-gradient-to-b from-emerald-950 via-emerald-900 to-teal-950 p-4 text-white lg:flex">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-2 pt-1">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 ring-1 ring-emerald-400/30">
              <ShieldCheck className="h-5 w-5 text-emerald-300" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-white">Ekride</h1>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-emerald-300/80">
                Ride & Parcel Ops
              </p>
            </div>
          </div>

          <nav aria-label="Admin sidebar" className="space-y-1.5">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-white text-emerald-950 shadow-sm'
                      : 'text-emerald-100/80 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    <span>{tab.label}</span>
                  </span>
                  {typeof tab.count === 'number' && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        active ? 'bg-emerald-100 text-emerald-900' : 'bg-white/15 text-white'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3">
          <div className="rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/15">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-200">
              <Sparkles className="h-4 w-4" />
              Pan-India Dispatch Active
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-emerald-100/75">
              Auto city-pricing fallback & live Google/OSM map tracking enabled across all zones.
            </p>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-black/20 px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-white">
                {sessionUser.fullName || 'Ekride Admin'}
              </p>
              <p className="truncate text-[10px] text-emerald-300/80">{sessionUser.role}</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await adminApi.logout();
                setSessionUser(null);
                setDashboard(null);
              }}
              title="Sign Out"
              className="rounded-lg p-1.5 text-emerald-200 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div>
              <h2 className="text-base font-bold tracking-tight text-slate-900">
                Dashboard
              </h2>
              <p className="text-xs text-slate-500">
                Real-time bookings, live map telemetry, captains & city pricing
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                <select
                  aria-label="Filter dashboard by city"
                  value={selectedCity}
                  onChange={(e) => setSelectedCity(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
                >
                  <option value="all">All Cities</option>
                  {(dashboard?.cities ?? ['Dalsinghsarai', 'Samastipur', 'Bengaluru']).map(
                    (c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    )
                  )}
                </select>
              </label>

              <button
                type="button"
                onClick={fetchDashboard}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>

              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="font-medium text-slate-800">
                  {sessionUser.fullName || 'Admin'}
                </span>
              </div>

              <button
                type="button"
                onClick={async () => {
                  await adminApi.logout();
                  setSessionUser(null);
                  setDashboard(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700 lg:hidden"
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

        <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-6 px-4 py-6 sm:px-6">
          {/* Mobile Tab Bar */}
          <nav
            aria-label="Mobile sections"
            className="flex gap-1.5 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 lg:hidden"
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
                      ? 'bg-emerald-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {dashboard ? (
            <>
              <KpiOverview metrics={dashboard.metrics} />

              {activeTab === 'operations' && (
                <div className="space-y-6">
                  {/* Live Operations Map Card */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-emerald-600" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Live City Operations Map
                        </h3>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          Live
                        </span>
                      </div>
                      <span className="text-xs text-slate-500">
                        {dashboard.metrics.onlineCaptains} captains online ·{' '}
                        {dashboard.metrics.activeBookings} active bookings
                      </span>
                    </div>
                    <div className="h-64 w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                      <iframe
                        title="Ekride Live City Map"
                        className="h-full w-full border-0"
                        loading="lazy"
                        src={`https://maps.google.com/maps?q=${liveMapCenter.lat},${liveMapCenter.lng}&z=12&output=embed`}
                      />
                    </div>
                  </div>

                  <BookingsTab
                    bookings={dashboard.recentBookings}
                    onTrackBooking={(booking) => setTrackingBooking(booking)}
                  />
                </div>
              )}

              {activeTab === 'zones' && (
                <CityZonesTab
                  zones={dashboard.cityZones ?? []}
                  auditLogs={dashboard.auditLogs ?? []}
                  onRefresh={fetchDashboard}
                  onNotify={notify}
                />
              )}

              {activeTab === 'kyc' && (
                <CaptainKycTab
                  captains={dashboard.captains}
                  onRefresh={fetchDashboard}
                  onNotify={notify}
                />
              )}

              {activeTab === 'ads' && (
                <StickerAdsTab
                  ads={dashboard.stickerAds ?? []}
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
          ) : loadError ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-rose-200 bg-white px-6 py-16 text-center">
              <p className="text-sm font-bold text-rose-700">Could not load Ekride control plane</p>
              <p className="mt-1 max-w-md text-xs text-slate-500">{loadError}</p>
              <button
                type="button"
                onClick={fetchDashboard}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-20 text-slate-500">
              <Loader2 className="mb-3 h-6 w-6 animate-spin text-emerald-700" />
              <p className="text-sm font-medium">Loading Ekride control plane...</p>
            </div>
          )}
        </main>
      </div>

      <TrackingDrawer
        booking={trackingBooking}
        onClose={() => setTrackingBooking(null)}
      />
    </div>
  );
}
