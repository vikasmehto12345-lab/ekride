'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Lock,
  MapPin,
  Plus,
  Power,
  ShieldAlert,
  Unlock,
  UserCog,
} from 'lucide-react';
import { adminApi, ApiRequestError } from '@/lib/api';
import type { AdminAuditLogItem, CityZoneItem } from '@/types/admin';

interface CityZonesTabProps {
  zones: CityZoneItem[];
  auditLogs: AdminAuditLogItem[];
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

const PRESET_CITIES = [
  { city: 'Dalsinghsarai', centerLat: 25.6687, centerLng: 85.8368, serviceRadiusKm: 15 },
  { city: 'Samastipur', centerLat: 25.8629, centerLng: 85.781, serviceRadiusKm: 20 },
  { city: 'Patna', centerLat: 25.5941, centerLng: 85.1376, serviceRadiusKm: 30 },
  { city: 'Bengaluru', centerLat: 12.9716, centerLng: 77.5946, serviceRadiusKm: 35 },
];

export function CityZonesTab({ zones, auditLogs, onRefresh, onNotify }: CityZonesTabProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingZone, setEditingZone] = useState<CityZoneItem | null>(null);

  const [city, setCity] = useState('Dalsinghsarai');
  const [centerLat, setCenterLat] = useState('25.6687');
  const [centerLng, setCenterLng] = useState('85.8368');
  const [serviceRadiusKm, setServiceRadiusKm] = useState('15');
  const [isActive, setIsActive] = useState(true);
  const [isLocked, setIsLocked] = useState(true);
  const [lockExclusive, setLockExclusive] = useState(false);
  const [cityHeadName, setCityHeadName] = useState('');
  const [cityHeadPhone, setCityHeadPhone] = useState('');
  const [cityHeadEmail, setCityHeadEmail] = useState('');
  const [saving, setSaving] = useState(false);

  const loadIntoForm = (zone: CityZoneItem) => {
    setEditingZone(zone);
    setCity(zone.city);
    setCenterLat(String(zone.centerLat));
    setCenterLng(String(zone.centerLng));
    setServiceRadiusKm(String(zone.serviceRadiusKm));
    setIsActive(zone.isActive);
    setIsLocked(zone.isLocked);
    setLockExclusive(zone.lockExclusive);
    setCityHeadName(zone.cityHeadName || '');
    setCityHeadPhone(zone.cityHeadPhone || '');
    setCityHeadEmail(zone.cityHeadEmail || '');
  };

  const resetForm = () => {
    setEditingZone(null);
    setCity('');
    setCenterLat('25.6687');
    setCenterLng('85.8368');
    setServiceRadiusKm('15');
    setIsActive(true);
    setIsLocked(true);
    setLockExclusive(false);
    setCityHeadName('');
    setCityHeadPhone('');
    setCityHeadEmail('');
  };

  const handleToggle = async (
    zone: CityZoneItem,
    patch: { isActive?: boolean; isLocked?: boolean; lockExclusive?: boolean },
    label: string
  ) => {
    setBusyId(zone.id);
    try {
      await adminApi.toggleCityZone({ zoneId: zone.id, ...patch });
      onNotify(`${zone.city}: ${label}`);
      await onRefresh();
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Failed to update city zone',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const latNum = Number(centerLat);
    const lngNum = Number(centerLng);
    const radiusNum = Number(serviceRadiusKm);

    if (!city.trim() || !Number.isFinite(latNum) || !Number.isFinite(lngNum) || radiusNum < 1) {
      onNotify('Enter valid city name, coordinates, and radius (>= 1 km)', 'error');
      return;
    }

    setSaving(true);
    try {
      await adminApi.upsertCityZone({
        id: editingZone?.id,
        city: city.trim(),
        centerLat: latNum,
        centerLng: lngNum,
        serviceRadiusKm: radiusNum,
        isActive,
        isLocked,
        lockExclusive,
        cityHeadName: cityHeadName.trim() || null,
        cityHeadPhone: cityHeadPhone.trim() || null,
        cityHeadEmail: cityHeadEmail.trim() || null,
      });
      onNotify(`Saved zone & Team Head for ${city.trim()}`);
      resetForm();
      await onRefresh();
    } catch (err) {
      onNotify(
        err instanceof ApiRequestError ? err.message : 'Could not save city zone',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const exclusiveZone = zones.find((z) => z.lockExclusive);

  return (
    <div className="space-y-6">
      {exclusiveZone && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <div className="flex items-center gap-2.5">
            <Lock className="h-4 w-4 text-amber-700" />
            <span>
              <strong>Exclusive City Lock Active:</strong> All new Ekride bookings are restricted
              exclusively to <strong>{exclusiveZone.city}</strong> within a{' '}
              <strong>{exclusiveZone.serviceRadiusKm} km</strong> radius circle.
            </span>
          </div>
          <button
            type="button"
            disabled={busyId === exclusiveZone.id}
            onClick={() =>
              handleToggle(exclusiveZone, { lockExclusive: false }, 'Exclusive lock released')
            }
            className="rounded-lg border border-amber-400 bg-white px-3 py-1 font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
          >
            Unlock Pan-India
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Existing City Zones */}
        <div className="space-y-4 xl:col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                City Zones, Service Circles & City Team Heads
              </h2>
              <p className="text-xs text-slate-500">
                Turn cities ON/OFF, adjust booking radius circle (km), lock bookings exclusively to a
                city, or appoint a City Head.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {zones.map((zone) => (
              <div
                key={zone.id}
                className={`rounded-2xl border p-4 shadow-2xs transition ${
                  zone.lockExclusive
                    ? 'border-amber-300 bg-amber-50/40'
                    : zone.isActive
                      ? 'border-slate-200 bg-white'
                      : 'border-rose-200 bg-rose-50/30'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-emerald-600" />
                      <h3 className="text-sm font-bold text-slate-900">{zone.city}</h3>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          zone.isActive
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {zone.isActive ? 'ON' : 'OFF'}
                      </span>
                      {zone.lockExclusive && (
                        <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-950">
                          LOCKED EXCLUSIVE
                        </span>
                      )}
                    </div>
                    <p className="font-mono-data mt-1 text-[11px] text-slate-500">
                      Center: {zone.centerLat.toFixed(4)}, {zone.centerLng.toFixed(4)} · Radius:{' '}
                      <strong>{zone.serviceRadiusKm} km</strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadIntoForm(zone)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Edit
                  </button>
                </div>

                <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <UserCog className="h-3.5 w-3.5 text-emerald-600" />
                    <span>City Team Head:</span>
                    <span className="text-slate-900">
                      {zone.cityHeadName || 'Not appointed'}
                    </span>
                  </div>
                  {(zone.cityHeadPhone || zone.cityHeadEmail) && (
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {[zone.cityHeadPhone, zone.cityHeadEmail].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyId === zone.id}
                    onClick={() =>
                      handleToggle(
                        zone,
                        { isActive: !zone.isActive },
                        zone.isActive ? 'City turned OFF' : 'City turned ON'
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                      zone.isActive
                        ? 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}
                  >
                    <Power className="h-3 w-3" />
                    {zone.isActive ? 'Turn City OFF' : 'Turn City ON'}
                  </button>

                  <button
                    type="button"
                    disabled={busyId === zone.id}
                    onClick={() =>
                      handleToggle(
                        zone,
                        { isLocked: !zone.isLocked },
                        zone.isLocked ? 'Radius fence unlocked' : 'Radius fence locked'
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Compass className="h-3 w-3" />
                    {zone.isLocked ? 'Circle Fence: ON' : 'Circle Fence: OFF'}
                  </button>

                  <button
                    type="button"
                    disabled={busyId === zone.id}
                    onClick={() =>
                      handleToggle(
                        zone,
                        { lockExclusive: !zone.lockExclusive, isActive: true, isLocked: true },
                        zone.lockExclusive
                          ? 'Released exclusive city lock'
                          : `Ekride locked exclusively to ${zone.city}`
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                      zone.lockExclusive
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    {zone.lockExclusive ? (
                      <Unlock className="h-3 w-3" />
                    ) : (
                      <Lock className="h-3 w-3" />
                    )}
                    {zone.lockExclusive ? 'Release Exclusive Lock' : 'Lock Exclusively Here'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Create / Edit City Zone & Team Head Form */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Plus className="h-4 w-4 text-emerald-600" />
              {editingZone ? `Configure ${editingZone.city}` : 'Add / Configure City Zone'}
            </h3>
            {editingZone && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                New City
              </button>
            )}
          </div>

          <div className="mb-3 flex flex-wrap gap-1.5">
            {PRESET_CITIES.map((p) => (
              <button
                key={p.city}
                type="button"
                onClick={() => {
                  setEditingZone(null);
                  setCity(p.city);
                  setCenterLat(String(p.centerLat));
                  setCenterLng(String(p.centerLng));
                  setServiceRadiusKm(String(p.serviceRadiusKm));
                }}
                className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 cursor-pointer"
              >
                {p.city}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-semibold text-slate-700">City Name</label>
              <input
                type="text"
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Dalsinghsarai"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Center Lat</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={centerLat}
                  onChange={(e) => setCenterLat(e.target.value)}
                  className="font-mono-data w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Center Lng</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={centerLng}
                  onChange={(e) => setCenterLng(e.target.value)}
                  className="font-mono-data w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block font-semibold text-slate-700">
                Booking Circle Radius (km)
              </label>
              <input
                type="number"
                min={1}
                max={200}
                step="0.5"
                required
                value={serviceRadiusKm}
                onChange={(e) => setServiceRadiusKm(e.target.value)}
                className="font-mono-data w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
              />
            </div>

            <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50 p-3">
              <p className="font-semibold text-slate-800">Appoint City Team Head</p>
              <input
                type="text"
                value={cityHeadName}
                onChange={(e) => setCityHeadName(e.target.value)}
                placeholder="City Head Full Name"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
              />
              <input
                type="tel"
                value={cityHeadPhone}
                onChange={(e) => setCityHeadPhone(e.target.value)}
                placeholder="Phone (+91...)"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
              />
              <input
                type="email"
                value={cityHeadEmail}
                onChange={(e) => setCityHeadEmail(e.target.value)}
                placeholder="Email (optional)"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
              />
            </div>

            <div className="space-y-1.5 pt-1">
              <label className="flex items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                City Service Active (ON)
              </label>
              <label className="flex items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={isLocked}
                  onChange={(e) => setIsLocked(e.target.checked)}
                />
                Enforce Radius Circle Lock
              </label>
              <label className="flex items-center gap-2 font-medium text-amber-800">
                <input
                  type="checkbox"
                  checked={lockExclusive}
                  onChange={(e) => setLockExclusive(e.target.checked)}
                />
                Lock All Ekride Bookings Exclusively to This City
              </label>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              {saving ? 'Saving Zone...' : 'Save City Zone & Team Head'}
            </button>
          </form>
        </div>
      </div>

      {/* Immutable Admin Security Audit Logs */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-emerald-700" />
            <h3 className="text-sm font-bold text-slate-900">Immutable Admin Audit Trail</h3>
          </div>
          <span className="text-[11px] text-slate-500">Latest {auditLogs.length} actions</span>
        </div>

        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500">No admin mutations logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">City / Target</th>
                  <th className="py-2 pr-3">Admin</th>
                  <th className="py-2 pr-3">Details</th>
                  <th className="py-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 font-mono-data font-semibold text-slate-800">
                      {log.action}
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {log.city || log.targetType}
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {log.adminEmail || log.adminId.slice(0, 8)}
                    </td>
                    <td className="py-2 pr-3 font-mono-data text-[11px] text-slate-500">
                      {JSON.stringify(log.details)}
                    </td>
                    <td className="py-2 text-[11px] text-slate-500">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
