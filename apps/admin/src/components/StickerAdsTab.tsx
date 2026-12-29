'use client';

import React, { useState } from 'react';
import { CheckCircle2, Megaphone, Plus, Power, Trash2 } from 'lucide-react';
import { adminApi, ApiRequestError } from '@/lib/api';
import type { StickerAdItem } from '@/types/admin';

interface StickerAdsTabProps {
  ads: StickerAdItem[];
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

const COLOR_PRESETS = [
  { label: 'Royal Blue', bg: '#1E3A8A', fg: '#FFFFFF' },
  { label: 'Emerald', bg: '#065F46', fg: '#FFFFFF' },
  { label: 'Sunset Amber', bg: '#92400E', fg: '#FFFFFF' },
  { label: 'Berry', bg: '#831843', fg: '#FFFFFF' },
  { label: 'Slate Dark', bg: '#0F172A', fg: '#FFFFFF' },
];

export function StickerAdsTab({ ads, onRefresh, onNotify }: StickerAdsTabProps) {
  const [editing, setEditing] = useState<StickerAdItem | null>(null);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [badgeText, setBadgeText] = useState('STICKER AD');
  const [promoCode, setPromoCode] = useState('');
  const [targetAudience, setTargetAudience] = useState<'customer' | 'captain' | 'all'>('all');
  const [city, setCity] = useState('');
  const [bgColor, setBgColor] = useState('#1E3A8A');
  const [textColor, setTextColor] = useState('#FFFFFF');
  const [ctaLabel, setCtaLabel] = useState('Apply Offer');
  const [ctaUrl, setCtaUrl] = useState('');
  const [priority, setPriority] = useState('80');
  const [isActive, setIsActive] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setEditing(null);
    setTitle('');
    setSubtitle('');
    setBadgeText('STICKER AD');
    setPromoCode('');
    setTargetAudience('all');
    setCity('');
    setBgColor('#1E3A8A');
    setTextColor('#FFFFFF');
    setCtaLabel('Apply Offer');
    setCtaUrl('');
    setPriority('80');
    setIsActive(true);
  };

  const loadForEdit = (ad: StickerAdItem) => {
    setEditing(ad);
    setTitle(ad.title);
    setSubtitle(ad.subtitle || '');
    setBadgeText(ad.badgeText);
    setPromoCode(ad.promoCode || '');
    setTargetAudience(ad.targetAudience);
    setCity(ad.city || '');
    setBgColor(ad.bgColor);
    setTextColor(ad.textColor);
    setCtaLabel(ad.ctaLabel || '');
    setCtaUrl(ad.ctaUrl || '');
    setPriority(String(ad.priority));
    setIsActive(ad.isActive);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) {
      onNotify('Enter sticker ad headline (min 3 chars)', 'error');
      return;
    }
    setSaving(true);
    try {
      await adminApi.upsertStickerAd({
        id: editing?.id,
        title: title.trim(),
        subtitle: subtitle.trim() || null,
        badgeText: badgeText.trim() || 'PROMO',
        promoCode: promoCode.trim().toUpperCase() || null,
        targetAudience,
        city: city.trim() || null,
        bgColor,
        textColor,
        ctaLabel: ctaLabel.trim() || null,
        ctaUrl: ctaUrl.trim() || null,
        priority: Number(priority) || 50,
        isActive,
      });
      onNotify(editing ? 'Sticker ad updated!' : 'New sticker ad published!');
      resetForm();
      await onRefresh();
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Failed to save sticker ad',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (ad: StickerAdItem) => {
    setBusyId(ad.id);
    try {
      await adminApi.toggleStickerAd({ id: ad.id, isActive: !ad.isActive });
      onNotify(`${ad.title}: ${!ad.isActive ? 'ON' : 'OFF'}`);
      await onRefresh();
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Failed to toggle sticker ad',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (ad: StickerAdItem) => {
    setBusyId(ad.id);
    try {
      await adminApi.deleteStickerAd(ad.id);
      onNotify(`Deleted sticker ad "${ad.title}"`);
      if (editing?.id === ad.id) resetForm();
      await onRefresh();
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Failed to delete sticker ad',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Active & Scheduled Sticker Ads ({ads.length})
          </h2>
          <p className="text-xs text-slate-500">
            Create interactive promo stickers shown directly on Customer Home and Captain Duty
            screens.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {ads.map((ad) => (
            <div
              key={ad.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
            >
              <div>
                <div
                  className="rounded-xl p-4 shadow-inner"
                  style={{ backgroundColor: ad.bgColor, color: ad.textColor }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider">
                      {ad.badgeText}
                    </span>
                    <span className="rounded-full bg-black/25 px-2 py-0.5 text-[10px] font-semibold uppercase">
                      {ad.targetAudience} {ad.city ? `• ${ad.city}` : '• All Cities'}
                    </span>
                  </div>
                  <h3 className="mt-2.5 text-sm font-extrabold">{ad.title}</h3>
                  {ad.subtitle && <p className="mt-1 text-xs opacity-90">{ad.subtitle}</p>}
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] font-bold">
                    {ad.promoCode && (
                      <span className="rounded-md bg-white/20 px-2 py-0.5 font-mono-data">
                        CODE: {ad.promoCode}
                      </span>
                    )}
                    {ad.ctaLabel && (
                      <span className="rounded-md bg-white px-2.5 py-0.5 text-slate-900">
                        {ad.ctaLabel} →
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                    ad.isActive
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {ad.isActive ? 'LIVE ON APP' : 'PAUSED'} • Priority {ad.priority}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => loadForEdit(ad)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busyId === ad.id}
                    onClick={() => handleToggle(ad)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                      ad.isActive
                        ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}
                  >
                    <Power className="h-3 w-3" />
                    {ad.isActive ? 'Pause' : 'Activate'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === ad.id}
                    onClick={() => handleDelete(ad)}
                    className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Delete sticker ad"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Create / Edit Sticker Ad */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Megaphone className="h-4 w-4 text-emerald-600" />
            {editing ? 'Edit Sticker Ad' : 'Create Sticker Ad'}
          </h3>
          {editing && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              + New Ad
            </button>
          )}
        </div>

        <form onSubmit={handleSave} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold text-slate-700">Ad Headline</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Flat 25% OFF on Dalsinghsarai Rides"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
            />
          </div>

          <div>
            <label className="mb-1 block font-semibold text-slate-700">Subtitle / Offer Copy</label>
            <textarea
              rows={2}
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="Short promo message for riders or captains"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold text-slate-700">Sticker Badge</label>
              <input
                type="text"
                value={badgeText}
                onChange={(e) => setBadgeText(e.target.value)}
                placeholder="HOT DEAL"
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-700">
                Promo Code (Optional)
              </label>
              <input
                type="text"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                placeholder="EKRIDE25"
                className="font-mono-data w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold text-slate-700">Target App</label>
              <select
                value={targetAudience}
                onChange={(e) =>
                  setTargetAudience(e.target.value as 'customer' | 'captain' | 'all')
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2"
              >
                <option value="all">Both Apps</option>
                <option value="customer">Customer App</option>
                <option value="captain">Captain App</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-700">City (Optional)</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Dalsinghsarai or blank"
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-slate-700">Sticker Color Theme</label>
            <div className="flex flex-wrap gap-1.5">
              {COLOR_PRESETS.map((preset) => (
                <button
                  key={preset.bg}
                  type="button"
                  onClick={() => {
                    setBgColor(preset.bg);
                    setTextColor(preset.fg);
                  }}
                  className={`rounded-full px-2.5 py-1 text-[10px] font-bold text-white cursor-pointer ${
                    bgColor === preset.bg ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                  }`}
                  style={{ backgroundColor: preset.bg }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold text-slate-700">CTA Label</label>
              <input
                type="text"
                value={ctaLabel}
                onChange={(e) => setCtaLabel(e.target.value)}
                placeholder="Apply Offer"
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-700">Priority</label>
              <input
                type="number"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-semibold text-slate-700">
              External Action URL (Optional)
            </label>
            <input
              type="url"
              value={ctaUrl}
              onChange={(e) => setCtaUrl(e.target.value)}
              placeholder="https://..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2"
            />
          </div>

          <label className="flex items-center gap-2 font-medium text-slate-700 pt-1">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Publish Sticker Ad Immediately (ON)
          </label>

          <button
            type="submit"
            disabled={saving}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
          >
            {editing ? <CheckCircle2 className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {saving ? 'Saving Sticker Ad...' : editing ? 'Update Sticker Ad' : 'Launch Sticker Ad'}
          </button>
        </form>
      </div>
    </div>
  );
}
