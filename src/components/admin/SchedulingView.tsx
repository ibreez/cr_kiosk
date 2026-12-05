import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { cn } from '../../lib/utils';
import { resolveActiveScheduleForDevice } from '../../services/scheduler';
import type { DeviceInfo, PlaylistRecord, ScheduleRecord } from '../../types/signage';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Select,
} from '../ui/Primitives';

const DAYS = [
  { idx: 0, label: 'Sun' },
  { idx: 1, label: 'Mon' },
  { idx: 2, label: 'Tue' },
  { idx: 3, label: 'Wed' },
  { idx: 4, label: 'Thu' },
  { idx: 5, label: 'Fri' },
  { idx: 6, label: 'Sat' },
];

export const SchedulingView: React.FC<{
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}> = ({ onToast }) => {
  const { apiFetch, outlets, timezone } = useAuth();
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistRecord[]>([]);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [localClock, setLocalClock] = useState<{ dateStr: string; timeStr: string; timezone: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [outletId, setOutletId] = useState('');
  const [playlistId, setPlaylistId] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('11:00');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [priority, setPriority] = useState(20);
  const [deleteTarget, setDeleteTarget] = useState<ScheduleRecord | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const [schRes, plRes, devRes] = await Promise.all([
        apiFetch<{ schedules: ScheduleRecord[]; localClock: { dateStr: string; timeStr: string; timezone: string } }>(
          '/api/admin/schedules'
        ),
        apiFetch<{ playlists: PlaylistRecord[] }>('/api/admin/playlists'),
        apiFetch<{ devices: DeviceInfo[] }>('/api/admin/devices'),
      ]);
      setSchedules(schRes.schedules);
      setLocalClock(schRes.localClock);
      setPlaylists(plRes.playlists);
      setDevices(devRes.devices);
      if (!outletId && outlets[0]) setOutletId(outlets[0].id);
      if (!playlistId && plRes.playlists[0]) setPlaylistId(plRes.playlists[0].id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load schedules', 'error');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, onToast, outletId, outlets, playlistId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!outletId || !playlistId) {
      onToast('Select an outlet and a playlist.', 'error');
      return;
    }
    if (daysOfWeek.length === 0) {
      onToast('Select at least one day of the week.', 'error');
      return;
    }

    try {
      await apiFetch('/api/admin/schedules', {
        method: 'POST',
        body: JSON.stringify({
          name,
          outletId,
          playlistId,
          deviceId: deviceId || null,
          startDate,
          endDate: endDate || null,
          startTime,
          endTime,
          daysOfWeek,
          priority: Number(priority),
          timezone: timezone || 'Asia/Male',
        }),
      });
      onToast('Schedule saved and synced to matching displays.', 'success');
      setModalOpen(false);
      setName('');
      await loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save schedule', 'error');
    }
  };

  const toggleActive = async (sch: ScheduleRecord) => {
    try {
      await apiFetch(`/api/admin/schedules/${sch.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !sch.isActive }),
      });
      await loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to toggle schedule', 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/admin/schedules/${deleteTarget.id}`, { method: 'DELETE' });
      onToast('Schedule deleted.', 'success');
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete schedule', 'error');
    }
  };

  const toggleDay = (idx: number) => {
    setDaysOfWeek((prev) =>
      prev.includes(idx) ? prev.filter((d) => d !== idx) : [...prev, idx].sort()
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-zinc-900">
            Daypart & Campaign Scheduling
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Schedule Breakfast, Lunch, Dinner, and promotional playlists in{' '}
            <span className="font-mono text-zinc-700">{localClock?.timezone || timezone}</span>
            {localClock ? (
              <span className="font-mono tabular-nums text-zinc-700">
                {' '}
                ({localClock.dateStr} {localClock.timeStr})
              </span>
            ) : (
              ''
            )}
            . Overlapping rules resolve by highest priority number.
          </p>
        </div>
        <Button variant="primary" onClick={() => setModalOpen(true)}>
          <Plus className="h-4 w-4" />
          New Schedule
        </Button>
      </div>

      {loading && schedules.length === 0 ? (
        <div className="h-64 animate-pulse rounded-2xl border border-zinc-200 bg-white" />
      ) : schedules.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-6 w-6" />}
          title="No schedules configured"
          description="Create daily recurring schedules such as 08:00–11:00 Breakfast or 18:00–23:00 Dinner. Devices switch automatically even while offline."
          action={
            <Button variant="primary" onClick={() => setModalOpen(true)}>
              Create First Schedule
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b-2 border-zinc-900/80 bg-zinc-100/70 font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-600">
                <tr>
                  <th className="px-5 py-3 font-medium">Campaign / Rule</th>
                  <th className="px-4 py-3 font-medium">Playlist</th>
                  <th className="px-4 py-3 font-medium">Target</th>
                  <th className="px-4 py-3 font-medium">Time Window</th>
                  <th className="px-4 py-3 font-medium">Weekdays</th>
                  <th className="px-4 py-3 font-medium text-right">Priority</th>
                  <th className="px-4 py-3 font-medium">State</th>
                  <th className="px-5 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {schedules.map((s) => (
                  <tr key={s.id} className="transition-colors hover:bg-zinc-50/80">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-zinc-900">{s.name}</div>
                      <div className="font-mono text-[11px] text-zinc-500 tabular-nums">
                        {s.startDate} → {s.endDate || 'Ongoing'}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-medium text-zinc-800">{s.playlistName}</td>
                    <td className="px-4 py-3.5 text-zinc-600">
                      {s.outletName} · {s.deviceName}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-zinc-800 tabular-nums">
                      {s.startTime}–{s.endTime}
                    </td>
                    <td className="px-4 py-3.5 text-zinc-600">
                      {s.daysOfWeek.length === 7
                        ? 'Every day'
                        : s.daysOfWeek.map((d) => DAYS[d]?.label).join(', ')}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-zinc-800">
                      {s.priority}
                    </td>
                    <td className="px-4 py-3.5">
                      <button
                        type="button"
                        onClick={() => toggleActive(s)}
                        className={cn(
                          'rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors',
                          s.isActive
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'border-zinc-200 bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
                        )}
                      >
                        {s.isActive ? 'Active' : 'Paused'}
                      </button>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(s)}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 transition-colors cursor-pointer"
                        aria-label={`Delete schedule ${s.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Live Device Schedule Resolution Preview */}
      {devices.filter((d) => d.pairingStatus === 'approved').length > 0 && (
        <Card className="p-5">
          <h3 className="font-display text-[15px] font-semibold text-zinc-900">
            Active Resolution Preview (Right Now in {timezone})
          </h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {devices
              .filter((d) => d.pairingStatus === 'approved')
              .map((dev) => {
                const resolved = resolveActiveScheduleForDevice({
                  deviceId: dev.id,
                  outletId: dev.outletId,
                  assignedPlaylistId: dev.assignedPlaylistId,
                  emergencyPlaylistId: dev.emergencyPlaylistId,
                  emergencyExpiresAt: dev.emergencyExpiresAt,
                  schedules,
                  fallbackTimezone: timezone,
                });
                const plName =
                  playlists.find((p) => p.id === resolved.playlistId)?.name || 'Unassigned';
                return (
                  <div
                    key={dev.id}
                    className="rounded-xl border border-zinc-200/90 bg-zinc-50/70 px-4 py-3 text-xs"
                  >
                    <p className="font-semibold text-zinc-900">{dev.name}</p>
                    <p className="mt-1 text-zinc-600">
                      Playing: <span className="font-medium text-blue-700">{plName}</span>
                    </p>
                    <p className="mt-0.5 text-zinc-500">
                      Source:{' '}
                      {resolved.source === 'schedule'
                        ? `Schedule "${resolved.matchedSchedule?.name}" (P${resolved.matchedSchedule?.priority})`
                        : resolved.source}
                    </p>
                  </div>
                );
              })}
          </div>
        </Card>
      )}

      {/* New Schedule Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Create Daypart Schedule"
        subtitle={`Times evaluated in ${timezone} timezone`}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreateSchedule} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Schedule Name</label>
            <Input
              placeholder="e.g. Breakfast Promotions"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Outlet</label>
              <Select value={outletId} onChange={(e) => setOutletId(e.target.value)} required>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Playlist</label>
              <Select value={playlistId} onChange={(e) => setPlaylistId(e.target.value)} required>
                {playlists.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Target Screen (Optional)
              </label>
              <Select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
                <option value="">All Devices in Outlet</option>
                {devices
                  .filter((d) => d.pairingStatus === 'approved')
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.deviceCode})
                    </option>
                  ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Priority (Higher wins overlaps)
              </label>
              <Input
                type="number"
                min={1}
                max={1000}
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Start Date</label>
              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                End Date (Optional)
              </label>
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Start Time</label>
              <Input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">End Time</label>
              <Input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1.5">Days of Week</label>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d) => {
                const active = daysOfWeek.includes(d.idx);
                return (
                  <button
                    key={d.idx}
                    type="button"
                    onClick={() => toggleDay(d.idx)}
                    className={cn(
                      'rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors',
                      active
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:border-zinc-300'
                    )}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Save Schedule
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Schedule"
        description={`Remove schedule "${deleteTarget?.name}"?`}
        confirmLabel="Delete Schedule"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
