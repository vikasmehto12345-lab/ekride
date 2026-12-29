'use client';

import React, { useEffect, useState } from 'react';
import { Loader2, Plus, Tag } from 'lucide-react';
import type { CityPricing, CouponRecord, DiscountType } from '@ekride/shared';
import { adminApi, ApiRequestError } from '@/lib/api';
import { formatDateTime, formatInr, formatServiceLabel } from './formatters';

interface PricingCouponsTabProps {
  coupons: CouponRecord[];
  onRefreshDashboard: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const CITIES = ['Bengaluru', 'Delhi', 'Mumbai'];

export function PricingCouponsTab({
  coupons,
  onRefreshDashboard,
  onNotify,
}: PricingCouponsTabProps) {
  const [selectedCity, setSelectedCity] = useState('Bengaluru');
  const [pricing, setPricing] = useState<CityPricing[]>([]);
  const [loadingPricing, setLoadingPricing] = useState(false);

  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [discountType, setDiscountType] = useState<DiscountType>('flat');
  const [discountValue, setDiscountValue] = useState('50');
  const [maxDiscount, setMaxDiscount] = useState('100');
  const [minOrderAmount, setMinOrderAmount] = useState('150');
  const [cityScope, setCityScope] = useState('');
  const [validDays, setValidDays] = useState('30');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadingPricing(true);
    adminApi
      .getCityPricing(selectedCity)
      .then((res) => {
        if (!cancelled) setPricing(res.pricing);
      })
      .catch((err) => {
        if (!cancelled) {
          onNotify(
            err instanceof ApiRequestError ? err.message : 'Failed to load city pricing',
            'error'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPricing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCity, onNotify]);

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const days = Math.max(1, Number(validDays) || 30);
      const validUntil = new Date(Date.now() + days * 86400_000).toISOString();

      await adminApi.createCoupon({
        code: code.trim().toUpperCase(),
        title: title.trim(),
        discountType,
        discountValue: Number(discountValue),
        maxDiscount: maxDiscount.trim() ? Number(maxDiscount) : undefined,
        minOrderAmount: Number(minOrderAmount) || 0,
        city: cityScope.trim() || undefined,
        validUntil,
        isActive: true,
      });

      onNotify(`Coupon ${code.trim().toUpperCase()} created`, 'success');
      setCode('');
      setTitle('');
      await onRefreshDashboard();
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Failed to create coupon',
        'error'
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">City Tariff Matrix</h2>
            <p className="text-xs text-slate-500">
              Authoritative base fares, per-km rates, surge, and commission rates
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-medium">
            {CITIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setSelectedCity(c)}
                className={`rounded-md px-3 py-1.5 transition ${
                  selectedCity === c
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Service / Tier</th>
                  <th className="px-4 py-3">Base Fare</th>
                  <th className="px-4 py-3">Per Km</th>
                  <th className="px-4 py-3">Per Min</th>
                  <th className="px-4 py-3">Min Fare</th>
                  <th className="px-4 py-3">Surge / Night</th>
                  <th className="px-4 py-3">Tax / Comm.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loadingPricing ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                    </td>
                  </tr>
                ) : pricing.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No active pricing tiers found for {selectedCity}.
                    </td>
                  </tr>
                ) : (
                  pricing.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">
                          {formatServiceLabel(p.serviceType)}
                        </div>
                        <div className="font-mono-data text-[11px] text-slate-500">
                          {p.vehicleType}
                        </div>
                      </td>
                      <td className="font-mono-data px-4 py-2.5 text-slate-800">
                        {formatInr(p.baseFare)} ({p.baseDistanceKm} km)
                      </td>
                      <td className="font-mono-data px-4 py-2.5 text-slate-800">
                        {formatInr(p.perKmRate)}
                      </td>
                      <td className="font-mono-data px-4 py-2.5 text-slate-800">
                        {formatInr(p.perMinuteRate)}
                      </td>
                      <td className="font-mono-data px-4 py-2.5 font-semibold text-slate-900">
                        {formatInr(p.minimumFare)}
                      </td>
                      <td className="font-mono-data px-4 py-2.5 text-slate-700">
                        {p.surgeMultiplier}x / {p.nightSurchargeMultiplier}x
                      </td>
                      <td className="font-mono-data px-4 py-2.5 text-slate-700">
                        {p.taxRatePct}% / {p.platformCommissionPct}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex items-center gap-2">
            <Tag className="h-4 w-4 text-slate-700" />
            <h3 className="text-sm font-semibold text-slate-900">Create Promo Coupon</h3>
          </div>
          <form onSubmit={handleCreateCoupon} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block font-medium text-slate-600">Code</label>
                <input
                  type="text"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="BLR100"
                  className="font-mono-data w-full rounded-lg border border-slate-300 px-2.5 py-2 uppercase text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600">Type</label>
                <select
                  value={discountType}
                  onChange={(e) => setDiscountType(e.target.value as DiscountType)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  <option value="flat">Flat (₹)</option>
                  <option value="percentage">Percentage (%)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-600">Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Weekend Ride Discount"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block font-medium text-slate-600">Value</label>
                <input
                  type="number"
                  min={1}
                  step="any"
                  required
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className="font-mono-data w-full rounded-lg border border-slate-300 px-2.5 py-2 text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600">Max Cap</label>
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={maxDiscount}
                  onChange={(e) => setMaxDiscount(e.target.value)}
                  className="font-mono-data w-full rounded-lg border border-slate-300 px-2.5 py-2 text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600">Min Order</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={minOrderAmount}
                  onChange={(e) => setMinOrderAmount(e.target.value)}
                  className="font-mono-data w-full rounded-lg border border-slate-300 px-2.5 py-2 text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block font-medium text-slate-600">
                  City (Optional)
                </label>
                <input
                  type="text"
                  value={cityScope}
                  onChange={(e) => setCityScope(e.target.value)}
                  placeholder="All Cities"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600">Valid (Days)</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={validDays}
                  onChange={(e) => setValidDays(e.target.value)}
                  className="font-mono-data w-full rounded-lg border border-slate-300 px-2.5 py-2 text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creating}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {creating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Create Coupon
            </button>
          </form>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
            Active Coupons ({coupons.length})
          </h3>
          <div className="space-y-2">
            {coupons.map((cp) => (
              <div
                key={cp.id}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono-data rounded bg-slate-900 px-2 py-0.5 font-bold text-white">
                    {cp.code}
                  </span>
                  <span className="font-mono-data text-slate-600">
                    Used {cp.usedCount}
                    {cp.usageLimit ? `/${cp.usageLimit}` : ''}
                  </span>
                </div>
                <p className="mt-1.5 font-medium text-slate-800">{cp.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {cp.discountType === 'flat'
                    ? `${formatInr(cp.discountValue)} off`
                    : `${cp.discountValue}% off`}
                  {' · '}Min {formatInr(cp.minOrderAmount)}
                  {cp.city ? ` · ${cp.city}` : ''}
                  {' · '}Exp {formatDateTime(cp.validUntil)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
