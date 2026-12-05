import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  KeyRound,
  Monitor,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldOff,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { formatRelativeTime } from '../../lib/utils';
import type { DeviceInfo, PlaylistRecord } from '../../types/signage';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Select,
  StatusLabel,
} from '../ui/Primitives';

export const DevicesView: React.FC<{
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  socketTick: number;
}> = ({ onToast, socketTick }) => {
  const { apiFetch, outlets } = useAuth();
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Modals
  const [preRegOpen, setPreRegOpen] = useState(false);
  const [preName, setPreName] = useState('');
  const [preOutletId, setPreOutletId] = useState('');
  const [prePlaylistId, setPrePlaylistId] = useState('');
  const [preOrientation, setPreOrientation] = useState<'landscape' | 'portrait'>('landscape');

  const [approveTarget, setApproveTarget] = useState<DeviceInfo | null>(null);
  const [appName, setAppName] = useState('');
  const [appOutletId, setAppOutletId] = useState('');
  const [appPlaylistId, setAppPlaylistId] = useState('');

  const [inspectTarget, setInspectTarget] = useState<DeviceInfo | null>(null);
  const [logs, setLogs] = useState<{ syncLogs: Array<Record<string, unknown>>; commands: Array<Record<string, unknown>> } | null>(null);
  const [emergencyPlaylistId, setEmergencyPlaylistId] = useState('');

  const [confirmAction, setConfirmAction] = useState<{
    type: 'revoke' | 'rotate' | 'delete';
    device: DeviceInfo;
  } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [devRes, plRes] = await Promise.all([
        apiFetch<{ devices: DeviceInfo[] }>('/api/admin/devices'),
        apiFetch<{ playlists: PlaylistRecord[] }>('/api/admin/playlists'),
      ]);
      setDevices(devRes.devices);
      setPlaylists(plRes.playlists);
      if (!preOutletId && outlets[0]) setPreOutletId(outlets[0].id);
      if (!emergencyPlaylistId && plRes.playlists[0]) setEmergencyPlaylistId(plRes.playlists[0].id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load devices', 'error');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, emergencyPlaylistId, onToast, outlets, preOutletId]);

  useEffect(() => {
    loadData();
  }, [loadData, socketTick]);

  const loadDeviceLogs = async (deviceId: string) => {
    try {
      const res = await apiFetch<{
        syncLogs: Array<Record<string, unknown>>;
        commands: Array<Record<string, unknown>>;
      }>(`/api/admin/devices/${deviceId}/logs`);
      setLogs(res);
    } catch {
      setLogs(null);
    }
  };

  const handlePreRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ device: DeviceInfo }>('/api/admin/devices/pre-register', {
        method: 'POST',
        body: JSON.stringify({
          name: preName,
          outletId: preOutletId || null,
          assignedPlaylistId: prePlaylistId || null,
          orientation: preOrientation,
        }),
      });
      onToast(`Device ${res.device.deviceCode} pre-registered. Pair code: ${res.device.pairingCode}`, 'success');
      setPreRegOpen(false);
      setPreName('');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Pre-registration failed', 'error');
    }
  };

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget) return;
    try {
      await apiFetch(`/api/admin/devices/${approveTarget.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({
          name: appName,
          outletId: appOutletId || null,
          assignedPlaylistId: appPlaylistId || null,
        }),
      });
      onToast(`Approved ${appName}. Device token issued securely to kiosk.`, 'success');
      setApproveTarget(null);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Approval failed', 'error');
    }
  };

  const sendCommand = async (
    deviceId: string,
    commandType: string,
    extra: Record<string, unknown> = {}
  ) => {
    try {
      await apiFetch(`/api/admin/devices/${deviceId}/commands`, {
        method: 'POST',
        body: JSON.stringify({ commandType, ...extra }),
      });
      onToast(`Command "${commandType}" dispatched.`, 'success');
      if (inspectTarget?.id === deviceId) {
        await loadDeviceLogs(deviceId);
      }
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to dispatch command', 'error');
    }
  };

  const handleConfirmSecurityAction = async () => {
    if (!confirmAction) return;
    const { type, device } = confirmAction;
    try {
      if (type === 'revoke') {
        await apiFetch(`/api/admin/devices/${device.id}/revoke`, { method: 'POST' });
        onToast(`Revoked access for ${device.name}.`, 'info');
      } else if (type === 'rotate') {
        await apiFetch(`/api/admin/devices/${device.id}/rotate-token`, { method: 'POST' });
        onToast(`Rotated token for ${device.name}. Re-pair using the new pairing code.`, 'info');
      } else {
        await apiFetch(`/api/admin/devices/${device.id}`, { method: 'DELETE' });
        onToast(`Removed ${device.name}.`, 'success');
        if (inspectTarget?.id === device.id) setInspectTarget(null);
      }
      setConfirmAction(null);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-zinc-900">
            Android Kiosk Displays
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Pair kiosks, monitor live heartbeats, issue remote playback commands, and manage device
            authentication tokens.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadData}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Button variant="primary" size="sm" onClick={() => setPreRegOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Pre-Register Display
          </Button>
        </div>
      </div>

      {loading && devices.length === 0 ? (
        <div className="h-64 animate-pulse rounded-2xl border border-zinc-200 bg-white" />
      ) : devices.length === 0 ? (
        <EmptyState
          icon={<Monitor className="h-6 w-6" />}
          title="No displays registered"
          description="Open /player on your Android display or tablet to obtain a pairing code, or pre-register a kiosk display above."
          action={
            <Button variant="primary" onClick={() => setPreRegOpen(true)}>
              Pre-Register First Display
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b-2 border-zinc-900/80 bg-zinc-100/70 font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-600">
                <tr>
                  <th className="px-5 py-3 font-medium">Display & Outlet</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Pairing / Auth</th>
                  <th className="px-4 py-3 font-medium">Resolution & OS</th>
                  <th className="px-4 py-3 font-medium">Assigned Playlist</th>
                  <th className="px-4 py-3 font-medium">Last Heartbeat</th>
                  <th className="px-5 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {devices.map((d) => (
                  <tr key={d.id} className="transition-colors hover:bg-zinc-50/80">
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={() => {
                          setInspectTarget(d);
                          loadDeviceLogs(d.id);
                        }}
                        className="text-left font-semibold text-zinc-900 hover:text-blue-600 transition-colors cursor-pointer"
                      >
                        {d.name}
                      </button>
                      <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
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
                      <div className="mt-0.5 text-[11px] text-zinc-500 tabular-nums">
                        {d.syncStatus === 'synced'
                          ? `Synced v${d.currentPlaylistVersion}`
                          : d.syncStatus}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px]">
                      {d.pairingStatus === 'pending' ? (
                        <span className="font-semibold text-amber-700">
                          Code: {d.pairingCode || '—'}
                        </span>
                      ) : d.tokenPrefix ? (
                        <span className="text-zinc-600">{d.tokenPrefix}••••</span>
                      ) : (
                        <span className="text-zinc-400">No active token</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-zinc-600">
                      <div className="font-mono text-[11px] tabular-nums">
                        {d.screenResolution || '—'} · {d.orientation}
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate max-w-[160px]">
                        {d.androidVersion || d.appVersion || 'Kiosk Player'}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-zinc-700">
                      {d.assignedPlaylistName || 'Unassigned'}
                      {d.currentMediaItem && (
                        <div className="text-[11px] text-zinc-400 truncate max-w-[160px]">
                          Now: {d.currentMediaItem}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-zinc-500 tabular-nums">
                      {formatRelativeTime(d.lastHeartbeatAt)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {d.pairingStatus === 'pending' ? (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                              setApproveTarget(d);
                              setAppName(d.name);
                              setAppOutletId(d.outletId || outlets[0]?.id || '');
                              setAppPlaylistId(d.assignedPlaylistId || playlists[0]?.id || '');
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Approve
                          </Button>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => sendCommand(d.id, 'sync')}
                            >
                              Sync
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setInspectTarget(d);
                                loadDeviceLogs(d.id);
                              }}
                            >
                              Controls
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Pre-Register Modal */}
      <Modal
        open={preRegOpen}
        onClose={() => setPreRegOpen(false)}
        title="Pre-Register Kiosk Display"
      >
        <form onSubmit={handlePreRegister} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Display Name</label>
            <Input
              placeholder="e.g. Counter Screen 1"
              value={preName}
              onChange={(e) => setPreName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Outlet</label>
            <Select value={preOutletId} onChange={(e) => setPreOutletId(e.target.value)}>
              <option value="">Unassigned</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Default Playlist
              </label>
              <Select value={prePlaylistId} onChange={(e) => setPrePlaylistId(e.target.value)}>
                <option value="">None yet</option>
                {playlists.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Orientation</label>
              <Select
                value={preOrientation}
                onChange={(e) =>
                  setPreOrientation(e.target.value === 'portrait' ? 'portrait' : 'landscape')
                }
              >
                <option value="landscape">Landscape</option>
                <option value="portrait">Portrait</option>
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setPreRegOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Generate Pairing Code
            </Button>
          </div>
        </form>
      </Modal>

      {/* Approve Pairing Modal */}
      <Modal
        open={Boolean(approveTarget)}
        onClose={() => setApproveTarget(null)}
        title={`Approve Kiosk ${approveTarget?.deviceCode || ''}`}
        subtitle={`Pairing Code: ${approveTarget?.pairingCode || ''}`}
      >
        <form onSubmit={handleApprove} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Friendly Display Name
            </label>
            <Input value={appName} onChange={(e) => setAppName(e.target.value)} required />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Outlet</label>
            <Select value={appOutletId} onChange={(e) => setAppOutletId(e.target.value)}>
              <option value="">Select outlet...</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Assign Initial Playlist
            </label>
            <Select value={appPlaylistId} onChange={(e) => setAppPlaylistId(e.target.value)}>
              <option value="">None yet</option>
              {playlists.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setApproveTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Approve & Issue Device Token
            </Button>
          </div>
        </form>
      </Modal>

      {/* Device Inspector & Remote Commands Modal */}
      <Modal
        open={Boolean(inspectTarget)}
        onClose={() => setInspectTarget(null)}
        title={inspectTarget?.name || ''}
        subtitle={`${inspectTarget?.deviceCode || ''} · ${inspectTarget?.outletName || 'No outlet'}`}
        maxWidth="max-w-3xl"
      >
        {inspectTarget && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
              <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3">
                <p className="text-zinc-500">Status</p>
                <div className="mt-1">
                  <StatusLabel state={inspectTarget.isOnline ? 'online' : 'offline'} />
                </div>
              </div>
              <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3">
                <p className="text-zinc-500">Resolution</p>
                <p className="mt-1 font-mono font-medium text-zinc-900 tabular-nums">
                  {inspectTarget.screenResolution || '—'}
                </p>
              </div>
              <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3">
                <p className="text-zinc-500">Last Sync</p>
                <p className="mt-1 font-mono font-medium text-zinc-900 tabular-nums">
                  {formatRelativeTime(inspectTarget.lastSyncedAt)}
                </p>
              </div>
              <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3">
                <p className="text-zinc-500">Available Storage</p>
                <p className="mt-1 font-mono font-medium text-zinc-900 tabular-nums">
                  {inspectTarget.availableStorageMb != null
                    ? `${inspectTarget.availableStorageMb} MB`
                    : '—'}
                </p>
              </div>
            </div>

            {inspectTarget.lastSyncError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
                <span className="font-semibold">Last Sync Error:</span> {inspectTarget.lastSyncError}
              </div>
            )}

            {/* Remote Playback Actions */}
            <div>
              <h4 className="text-xs font-semibold text-zinc-700 mb-2.5">
                Remote Device Commands
              </h4>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => sendCommand(inspectTarget.id, 'sync')}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Request Sync
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => sendCommand(inspectTarget.id, 'restart_playback')}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restart Playback
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => sendCommand(inspectTarget.id, 'clear_cache')}
                >
                  Clear Cached Media
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => sendCommand(inspectTarget.id, 'reboot_app')}
                >
                  Reboot App
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    sendCommand(inspectTarget.id, 'test_command', {
                      message: 'Connectivity ping from CMS',
                    })
                  }
                >
                  <Terminal className="h-3.5 w-3.5" />
                  Send Test Command
                </Button>
              </div>
            </div>

            {/* Emergency Promotion */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                <AlertOctagon className="h-4 w-4 text-amber-700" />
                Emergency Promotion Override
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={emergencyPlaylistId}
                  onChange={(e) => setEmergencyPlaylistId(e.target.value)}
                  className="flex-1 min-w-[200px]"
                >
                  {playlists.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!emergencyPlaylistId}
                  onClick={() =>
                    sendCommand(inspectTarget.id, 'emergency_promo', {
                      playlistId: emergencyPlaylistId,
                      durationMinutes: 60,
                    })
                  }
                >
                  Trigger 60m Override
                </Button>
                {inspectTarget.emergencyPlaylistId && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => sendCommand(inspectTarget.id, 'clear_emergency')}
                  >
                    Clear Override
                  </Button>
                )}
              </div>
            </div>

            {/* Token & Security Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-4">
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setConfirmAction({ type: 'rotate', device: inspectTarget })}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Rotate Token
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setConfirmAction({ type: 'revoke', device: inspectTarget })}
                >
                  <ShieldOff className="h-3.5 w-3.5" />
                  Revoke Access
                </Button>
              </div>
              <Button
                size="sm"
                variant="danger"
                onClick={() => setConfirmAction({ type: 'delete', device: inspectTarget })}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove Device
              </Button>
            </div>

            {/* Recent Logs */}
            {logs && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-zinc-100 pt-4 text-xs">
                <div>
                  <h5 className="font-semibold text-zinc-700 mb-2">Recent Sync Logs</h5>
                  {logs.syncLogs.length === 0 ? (
                    <p className="text-zinc-400">No sync logs recorded.</p>
                  ) : (
                    <ul className="space-y-2">
                      {logs.syncLogs.slice(0, 5).map((l) => (
                        <li key={String(l.id)} className="text-zinc-600">
                          <div className="flex justify-between">
                            <span>
                              v{String(l.targetVersion)} · {String(l.status)}
                            </span>
                            <span className="font-mono text-zinc-400 tabular-nums">
                              {formatRelativeTime(String(l.startedAt))}
                            </span>
                          </div>
                          {Boolean(l.errorMessage) && (
                            <p className="mt-0.5 text-[11px] text-rose-600 break-words">
                              {String(l.errorMessage)}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h5 className="font-semibold text-zinc-700 mb-2">Command History</h5>
                  {logs.commands.length === 0 ? (
                    <p className="text-zinc-400">No commands sent.</p>
                  ) : (
                    <ul className="space-y-2">
                      {logs.commands.slice(0, 5).map((c) => (
                        <li key={String(c.id)} className="text-zinc-600">
                          <div className="flex justify-between">
                            <span>
                              {String(c.commandType)} ({String(c.status)})
                            </span>
                            <span className="font-mono text-zinc-400 tabular-nums">
                              {formatRelativeTime(String(c.createdAt))}
                            </span>
                          </div>
                          {Boolean(c.resultMessage) && (
                            <p className="mt-0.5 text-[11px] text-zinc-500 break-words">
                              {String(c.resultMessage)}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'revoke'
            ? 'Revoke Device Token'
            : confirmAction?.type === 'rotate'
              ? 'Rotate Device Token'
              : 'Remove Device'
        }
        description={
          confirmAction?.type === 'revoke'
            ? `Immediately revoke authentication for "${confirmAction.device.name}"? The display will stop receiving updates.`
            : confirmAction?.type === 'rotate'
              ? `Invalidate current token for "${confirmAction?.device.name}" and generate a fresh pairing code?`
              : `Remove "${confirmAction?.device.name}" and revoke all its credentials?`
        }
        confirmLabel={
          confirmAction?.type === 'revoke'
            ? 'Revoke Token'
            : confirmAction?.type === 'rotate'
              ? 'Rotate Token'
              : 'Remove Device'
        }
        onConfirm={handleConfirmSecurityAction}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};
