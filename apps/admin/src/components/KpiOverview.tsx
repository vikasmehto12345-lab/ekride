'use client';

import React from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  IndianRupee,
  LifeBuoy,
  Navigation,
  Radio,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { SLA_TARGETS, type AdminDashboardMetrics } from '@ekride/shared';
import { formatInr } from './formatters';

interface KpiOverviewProps {
  metrics: AdminDashboardMetrics;
}

export function KpiOverview({ metrics }: KpiOverviewProps) {
  const slaCompliant = metrics.paymentSuccessRatePct >= 99;

  const cards = [
    {
      label: 'Active Rides / Deliveries',
      value: String(metrics.activeBookings),
      sub: 'Searching, arriving & in transit',
      icon: Navigation,
      tone: 'text-sky-700 bg-sky-50 border-sky-200',
    },
    {
      label: 'Completed Today',
      value: String(metrics.completedBookingsToday),
      sub: 'Settled across all tiers',
      icon: CheckCircle2,
      tone: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
    {
      label: 'Online Captains',
      value: String(metrics.onlineCaptains),
      sub: 'KYC approved & active',
      icon: Users,
      tone: 'text-slate-700 bg-slate-100 border-slate-200',
    },
    {
      label: 'Pending KYC',
      value: String(metrics.pendingKycApprovals),
      sub: 'Awaiting compliance review',
      icon: ShieldAlert,
      tone:
        metrics.pendingKycApprovals > 0
          ? 'text-amber-700 bg-amber-50 border-amber-200'
          : 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
    {
      label: 'Open Tickets',
      value: String(metrics.openSupportTickets),
      sub: 'Customer & captain support',
      icon: LifeBuoy,
      tone:
        metrics.openSupportTickets > 0
          ? 'text-rose-700 bg-rose-50 border-rose-200'
          : 'text-slate-700 bg-slate-100 border-slate-200',
    },
    {
      label: 'Gross Revenue Today',
      value: formatInr(metrics.grossRevenueToday),
      sub: 'Completed trip GMV',
      icon: IndianRupee,
      tone: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
    {
      label: 'Payment Success Rate',
      value: `${metrics.paymentSuccessRatePct.toFixed(1)}%`,
      sub: slaCompliant ? '>99% SLA Met' : 'Below 99% SLA target',
      icon: Activity,
      tone: slaCompliant
        ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
        : 'text-rose-700 bg-rose-50 border-rose-200',
      badge: slaCompliant ? '>99% SLA' : 'SLA Alert',
    },
  ];

  return (
    <section className="space-y-4">
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">{card.label}</span>
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${card.tone}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="tabular-nums text-2xl font-bold tracking-tight text-slate-900">
                  {card.value}
                </span>
                {card.badge && (
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${card.tone}`}
                  >
                    {card.badge}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">{card.sub}</p>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
        <div className="flex items-center gap-2 font-semibold text-slate-800">
          <Radio className="h-3.5 w-3.5 text-emerald-600" />
          <span>Service Level Objectives</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            OTP Delivery:{' '}
            <strong className="font-mono-data text-slate-900">
              &lt;{SLA_TARGETS.OTP_DELIVERY_MAX_MS / 1000}s
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            Captain Assign:{' '}
            <strong className="font-mono-data text-slate-900">
              &lt;{SLA_TARGETS.CAPTAIN_ASSIGN_MAX_MS / 1000}s
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Navigation className="h-3.5 w-3.5 text-slate-400" />
            WS Tracking Cadence:{' '}
            <strong className="font-mono-data text-slate-900">
              {SLA_TARGETS.TRACKING_INTERVAL_MS / 1000}s
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            Uptime SLA:{' '}
            <strong className="font-mono-data text-emerald-700">
              {SLA_TARGETS.UPTIME_TARGET_PCT}%
            </strong>
          </span>
        </div>
      </div>
    </section>
  );
}
