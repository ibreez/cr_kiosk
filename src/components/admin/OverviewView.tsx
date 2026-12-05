import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  Film,
  Image as ImageIcon,
  ListVideo,
  Monitor,
  RefreshCw,
  Send,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { formatBytes, formatRelativeTime } from '../../lib/utils';
import type { AdminSection, OverviewResponse } from '../../types/signage';
import { Button, Card, EmptyState, StatusLabel } from '../ui/Primitives';

export const OverviewView: React.FC<{
  onNavigate: (section: AdminSection) => void;
  socketTick: number;
}> = ({ onNavigate, socketTick }) => {
  const { apiFetch } = useAuth();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<OverviewResponse>('/api/admin/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load overview');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, socketTick]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl border border-zinc-200 bg-white" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-2xl border border-zinc-200 bg-white" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <Card className="p-6">
        <p className="text-sm text-rose-600">{error}</p>
        <Button className="mt-4" variant="outline" size="sm" onClick={loadOverview}>
          Retry
        </Button>
      </Card>
    );
  }

  if (!data) return null;

  const stats = [
    { label: 'Total Devices', value: data.metrics.totalDevices, sub: `${data.metrics.pendingDevices} pending` },
    { label: 'Online Screens', value: data.metrics.onlineDevices, sub: 'Live heartbeat' },
    { label: 'Offline Screens', value: data.metrics.offlineDevices, sub: 'Requires check' },
    { label: 'Media Assets', value: data.metrics.totalMedia, sub: 'Images & videos' },
    { label: 'Active Playlists', value: data.metrics.activePlaylists, sub: `${data.metrics.activeSchedules} schedules` },
    { label: 'Published Jobs', value: data.metrics.publishedCampaigns, sub: 'Recent campaigns' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-zinc-900">Operations Overview</h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Local restaurant time ({data.localClock.timezone}):{' '}
            <span className="font-mono tabular-nums text-zinc-700">
              {data.localClock.dateStr} {data.localClock.timeStr}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadOverview}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={() => onNavigate('media')}>
            <Upload className="h-3.5 w-3.5" />
            Upload Media
          </Button>
          <Button variant="primary" size="sm" onClick={() => onNavigate('publishing')}>
            <Send className="h-3.5 w-3.5" />
            Publish Playlist
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {stats.map((s) => (
          <Card
            key={s.label}
            className="p-4.5 transition-all hover:-translate-y-0.5 hover:border-zinc-900/40"
          >
            <p className="bs-eyebrow text-zinc-500">{s.label}</p>
            <p className="mt-2.5 font-display text-3xl font-bold tracking-tight text-zinc-900 tabular-nums">
              {s.value}
            </p>
            <p className="mt-1 text-xs text-zinc-400">{s.sub}</p>
          </Card>
        ))}
      </div>

      {/* Main Split: Devices Status & Recent Uploads */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2 overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-100/40 px-5 py-4">
            <div className="flex items-center gap-2">
              <Monitor className="h-4 w-4 text-zinc-400" />
              <h3 className="font-display text-[15px] font-semibold text-zinc-900">Device Synchronization Status</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('devices')}
              className="text-xs font-semibold text-blue-700 underline decoration-blue-600/30 underline-offset-4 hover:decoration-blue-600 cursor-pointer"
            >
              Manage all
            </button>
          </div>

          {data.devices.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Monitor className="h-5 w-5" />}
                title="No kiosk displays paired yet"
                description="Open the Kiosk Player on an Android display or tablet to generate a pairing code, then approve it under Devices."
                action={
                  <Button size="sm" variant="primary" onClick={() => onNavigate('devices')}>
                    Go to Devices
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b-2 border-zinc-900/80 bg-zinc-100/70 font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-600">
                  <tr>
                    <th className="px-5 py-3 font-medium">Display</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Sync</th>
                    <th className="px-4 py-3 font-medium">Playlist</th>
                    <th className="px-4 py-3 font-medium text-right">Last Heartbeat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {data.devices.map((d) => (
                    <tr key={d.id} className="transition-colors hover:bg-zinc-50/80">
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-zinc-900">{d.name}</div>
                        <div className="font-mono text-[11px] text-zinc-500">
                          {d.deviceCode}
                          {d.outletName ? ` · ${d.outletName}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        {d.pairingStatus === 'pending' ? (
                          <StatusLabel state="pending" />
                        ) : d.pairingStatus === 'revoked' ? (
                          <StatusLabel state="revoked" />
                        ) : (
                          <StatusLabel state={d.isOnline ? 'online' : 'offline'} />
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusLabel
                          state={
                            d.syncStatus === 'synced'
                              ? 'synced'
                              : d.syncStatus === 'syncing'
                                ? 'syncing'
                                : d.syncStatus === 'error'
                                  ? 'error'
                                  : 'offline'
                          }
                          label={
                            d.syncStatus === 'idle'
                              ? 'Idle'
                              : d.syncStatus === 'synced'
                                ? `Synced v${d.currentPlaylistVersion}`
                                : d.syncStatus
                          }
                        />
                      </td>
                      <td className="px-4 py-3.5 text-zinc-600">
                        {d.assignedPlaylistName || 'Unassigned'}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-zinc-500 tabular-nums">
                        {formatRelativeTime(d.lastHeartbeatAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-100/40 px-5 py-4">
            <div className="flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-zinc-400" />
              <h3 className="font-display text-[15px] font-semibold text-zinc-900">Recent Media Uploads</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('media')}
              className="text-xs font-semibold text-blue-700 underline decoration-blue-600/30 underline-offset-4 hover:decoration-blue-600 cursor-pointer"
            >
              Library
            </button>
          </div>

          {data.recentUploads.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500">
              No media uploaded yet. Upload MP4 videos or menu photography in Media Library.
            </div>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {data.recentUploads.map((m) => (
                <li key={m.id} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-zinc-50/70">
                  <div className="h-11 w-16 shrink-0 overflow-hidden rounded-lg border border-zinc-200 bg-zinc-100 flex items-center justify-center">
                    {m.thumbnailUrl || m.mediaType === 'image' ? (
                      <img
                        src={m.thumbnailUrl || m.previewUrl}
                        alt={m.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Film className="h-4 w-4 text-zinc-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-zinc-900">{m.title}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-500 tabular-nums">
                      {m.category} · {formatBytes(m.fileSizeBytes)}
                      {m.width && m.height ? ` · ${m.width}×${m.height}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Bottom Split: Recent Publish Campaigns & Audit Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-100/40 px-5 py-4">
            <div className="flex items-center gap-2">
              <ListVideo className="h-4 w-4 text-zinc-400" />
              <h3 className="font-display text-[15px] font-semibold text-zinc-900">Published Campaigns</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('publishing')}
              className="text-xs font-semibold text-blue-700 underline decoration-blue-600/30 underline-offset-4 hover:decoration-blue-600 cursor-pointer"
            >
              View jobs
            </button>
          </div>
          {data.recentPublishJobs.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500">
              No playlists published yet. Build a playlist and publish it to your kiosk screens.
            </div>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {data.recentPublishJobs.map((job) => (
                <li
                  key={job.id}
                  className="flex items-center justify-between gap-4 px-5 py-3.5 text-xs transition-colors hover:bg-zinc-50/70"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-zinc-900">
                      {job.playlistName}{' '}
                      <span className="font-mono text-zinc-500">v{job.playlistVersion}</span>
                    </p>
                    <p className="mt-0.5 text-zinc-500 tabular-nums">
                      {job.targetDeviceIds.length} device(s) · {formatRelativeTime(job.createdAt)}
                    </p>
                  </div>
                  <StatusLabel
                    state={
                      job.status === 'completed'
                        ? 'synced'
                        : job.status === 'failed'
                          ? 'error'
                          : 'syncing'
                    }
                    label={job.status}
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-100/40 px-5 py-4">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-zinc-400" />
              <h3 className="font-display text-[15px] font-semibold text-zinc-900">Recent Activity</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs font-semibold text-blue-700 underline decoration-blue-600/30 underline-offset-4 hover:decoration-blue-600 cursor-pointer"
            >
              Audit log
            </button>
          </div>
          {data.recentActivity.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500">No recorded events yet.</div>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {data.recentActivity.slice(0, 6).map((act) => (
                <li
                  key={act.id}
                  className="flex items-center justify-between gap-4 px-5 py-3.5 text-xs transition-colors hover:bg-zinc-50/70"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-zinc-900">{act.action}</p>
                    <p className="truncate text-zinc-500">
                      {act.actorEmail || 'System'} · {act.entityType}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
                    {formatRelativeTime(act.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
};
