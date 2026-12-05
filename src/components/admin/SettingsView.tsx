import React, { useCallback, useEffect, useState } from 'react';
import { Building2, HardDrive, Shield, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { formatRelativeTime } from '../../lib/utils';
import type { ActivityLogRecord, Outlet } from '../../types/signage';
import { Button, Card, Input, Select } from '../ui/Primitives';

interface SettingsPayload {
  outlets: Outlet[];
  roles: Array<{ id: string; name: string; description: string | null }>;
  users: Array<{
    id: string;
    email: string;
    displayName: string | null;
    roleId: string;
    roleName: string;
    isActive: boolean;
    lastLoginAt: string | null;
  }>;
  profile: {
    brandName: string;
    timezone: string;
    defaultImageDurationSec: number;
    defaultTransition: 'fade' | 'none';
  };
  kioskSecurity: {
    heartbeatTimeoutSec: number;
    signedUrlTtlSec: number;
    maxDownloadConcurrency: number;
    pinConfigured: boolean;
  };
  storage: {
    provider: string;
    bucketConfigured: boolean;
    serverless?: boolean;
    persistentMediaReady?: boolean;
    signingSecretConfigured?: boolean;
    credentialWarning?: string | null;
  };
}

interface StorageDiagnosticResult {
  ok: boolean;
  provider: string;
  bucket: string | null;
  endpoint: string | null;
  region: string;
  credentialWarning: string | null;
  keyCountSample: number | null;
  latencyMs: number;
  errorName: string | null;
  errorCode: string | null;
  httpStatusCode: number | null;
  errorMessage: string | null;
  checkedAt: string;
}

export const SettingsView: React.FC<{
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}> = ({ onToast }) => {
  const { apiFetch, authUser, refreshProfile } = useAuth();
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);

  // Form states
  const [brandName, setBrandName] = useState('');
  const [timezone, setTimezone] = useState('Asia/Male');
  const [defaultDuration, setDefaultDuration] = useState(10);
  const [defaultTransition, setDefaultTransition] = useState<'fade' | 'none'>('fade');

  const [newPin, setNewPin] = useState('');
  const [heartbeatTimeout, setHeartbeatTimeout] = useState(90);
  const [maxConcurrency, setMaxConcurrency] = useState(2);

  const [outletName, setOutletName] = useState('');
  const [outletCode, setOutletCode] = useState('');
  const [outletAddress, setOutletAddress] = useState('');
  const [storageDiag, setStorageDiag] = useState<StorageDiagnosticResult | null>(null);
  const [testingStorage, setTestingStorage] = useState(false);

  const loadSettings = useCallback(async () => {
    try {
      const [sRes, actRes] = await Promise.all([
        apiFetch<SettingsPayload>('/api/admin/settings'),
        apiFetch<{ logs: ActivityLogRecord[] }>('/api/admin/activity'),
      ]);
      setSettings(sRes);
      setActivityLogs(actRes.logs);
      setBrandName(sRes.profile.brandName);
      setTimezone(sRes.profile.timezone);
      setDefaultDuration(sRes.profile.defaultImageDurationSec);
      setDefaultTransition(sRes.profile.defaultTransition);
      setHeartbeatTimeout(sRes.kioskSecurity.heartbeatTimeoutSec);
      setMaxConcurrency(sRes.kioskSecurity.maxDownloadConcurrency);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load settings', 'error');
    }
  }, [apiFetch, onToast]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const isSuperAdmin = authUser?.roleName === 'super_admin';

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          brandName,
          timezone,
          defaultImageDurationSec: Number(defaultDuration),
          defaultTransition,
        }),
      });
      onToast('Restaurant profile settings saved.', 'success');
      await refreshProfile();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save profile', 'error');
    }
  };

  const saveKioskSecurity = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings/kiosk', {
        method: 'PATCH',
        body: JSON.stringify({
          ...(newPin.trim() ? { newPin: newPin.trim() } : {}),
          heartbeatTimeoutSec: Number(heartbeatTimeout),
          maxDownloadConcurrency: Number(maxConcurrency),
        }),
      });
      setNewPin('');
      onToast('Kiosk security settings updated.', 'success');
      await loadSettings();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save kiosk security', 'error');
    }
  };

  const addOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/outlets', {
        method: 'POST',
        body: JSON.stringify({
          name: outletName,
          code: outletCode,
          timezone,
          address: outletAddress || null,
        }),
      });
      setOutletName('');
      setOutletCode('');
      setOutletAddress('');
      onToast('Outlet added.', 'success');
      await loadSettings();
      await refreshProfile();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create outlet', 'error');
    }
  };

  const updateUserRole = async (userId: string, roleId: string) => {
    try {
      await apiFetch(`/api/admin/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ roleId }),
      });
      onToast('User role updated.', 'success');
      await loadSettings();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Role update failed', 'error');
    }
  };

  const testStorageConnection = async () => {
    setTestingStorage(true);
    try {
      const result = await apiFetch<StorageDiagnosticResult>('/api/diagnostics/storage');
      setStorageDiag(result);
      if (result.ok) {
        onToast(
          result.provider === 'local'
            ? 'Local storage mode is active.'
            : `Connected to bucket "${result.bucket}" (${result.latencyMs} ms).`,
          'success'
        );
      } else {
        onToast(result.errorMessage || 'Storage bucket check failed', 'error');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Storage diagnostic check failed', 'error');
    } finally {
      setTestingStorage(false);
    }
  };

  if (!settings) {
    return <div className="h-64 animate-pulse rounded-2xl border border-zinc-200 bg-white" />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight text-zinc-900">
          System Settings & Governance
        </h2>
        <p className="mt-0.5 text-xs text-zinc-500">
          Manage restaurant outlets, kiosk security PIN, heartbeat thresholds, team roles, and audit
          logs.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Restaurant Profile */}
        <Card className="p-5">
          <div className="flex items-center gap-2 border-b border-zinc-100 pb-3">
            <Building2 className="h-4 w-4 text-zinc-400" />
            <h3 className="font-display text-[15px] font-semibold text-zinc-900">Restaurant & Playback Defaults</h3>
          </div>
          <form onSubmit={saveProfile} className="mt-4 space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Brand Name</label>
              <Input
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                disabled={!isSuperAdmin}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Timezone</label>
                <Input
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  disabled={!isSuperAdmin}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Default Slide Duration (s)
                </label>
                <Input
                  type="number"
                  min={2}
                  max={300}
                  value={defaultDuration}
                  onChange={(e) => setDefaultDuration(Number(e.target.value))}
                  disabled={!isSuperAdmin}
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Default Transition
              </label>
              <Select
                value={defaultTransition}
                onChange={(e) => setDefaultTransition(e.target.value === 'none' ? 'none' : 'fade')}
                disabled={!isSuperAdmin}
              >
                <option value="fade">Fade</option>
                <option value="none">None</option>
              </Select>
            </div>
            {isSuperAdmin && (
              <Button type="submit" variant="primary" size="sm">
                Save Profile
              </Button>
            )}
          </form>
        </Card>

        {/* Kiosk Security & Sync */}
        <Card className="p-5">
          <div className="flex items-center gap-2 border-b border-zinc-100 pb-3">
            <Shield className="h-4 w-4 text-zinc-400" />
            <h3 className="font-display text-[15px] font-semibold text-zinc-900">Kiosk PIN & Sync Rules</h3>
          </div>
          <form onSubmit={saveKioskSecurity} className="mt-4 space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                New Hidden Kiosk Admin PIN (4–8 digits, default 2580)
              </label>
              <Input
                type="password"
                inputMode="numeric"
                placeholder="Leave blank to keep current PIN"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                disabled={!isSuperAdmin}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Stale Heartbeat Timeout (sec)
                </label>
                <Input
                  type="number"
                  min={30}
                  max={600}
                  value={heartbeatTimeout}
                  onChange={(e) => setHeartbeatTimeout(Number(e.target.value))}
                  disabled={!isSuperAdmin}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Download Concurrency Limit
                </label>
                <Input
                  type="number"
                  min={1}
                  max={6}
                  value={maxConcurrency}
                  onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                  disabled={!isSuperAdmin}
                />
              </div>
            </div>
            <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2.5 text-xs text-zinc-600">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="h-4 w-4 text-zinc-400 shrink-0" />
                  <span>
                    Active Media Storage Provider:{' '}
                    <strong className="font-mono uppercase text-zinc-900">
                      {settings.storage.provider}
                    </strong>{' '}
                    (Signed URL TTL {settings.kioskSecurity.signedUrlTtlSec}s)
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={testingStorage}
                  onClick={testStorageConnection}
                >
                  {testingStorage ? 'Testing...' : 'Test Bucket Connection'}
                </Button>
              </div>
              {settings.storage.credentialWarning && (
                <p className="text-rose-700 font-medium">{settings.storage.credentialWarning}</p>
              )}
              {storageDiag && (
                <div
                  className={`rounded-lg border px-3 py-2 text-[11px] ${
                    storageDiag.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
                  }`}
                >
                  {storageDiag.ok ? (
                    <p>
                      ListObjectsV2 succeeded ({storageDiag.latencyMs} ms) on{' '}
                      <span className="font-mono">{storageDiag.bucket || 'local'}</span>
                      {storageDiag.keyCountSample !== null
                        ? ` · ${storageDiag.keyCountSample} sample object(s)`
                        : ''}
                    </p>
                  ) : (
                    <div className="space-y-0.5">
                      <p className="font-semibold">
                        {storageDiag.errorName || 'Connection Error'}
                        {storageDiag.httpStatusCode ? ` (HTTP ${storageDiag.httpStatusCode})` : ''}
                        {storageDiag.errorCode ? ` · ${storageDiag.errorCode}` : ''}
                      </p>
                      <p>{storageDiag.errorMessage}</p>
                    </div>
                  )}
                </div>
              )}
              {settings.storage.serverless && !settings.storage.persistentMediaReady && (
                <p className="text-amber-700">
                  Serverless mode detected with local storage. Configure Cloudflare R2 or AWS S3
                  environment variables so uploaded media persists across deployments and supports
                  videos larger than 6 MB.
                </p>
              )}
              {settings.storage.serverless && settings.storage.signingSecretConfigured === false && (
                <p className="text-amber-700">
                  Set <code className="font-mono">MEDIA_SIGNING_SECRET</code> in Netlify environment
                  variables for consistent signed URLs and device pairing across serverless instances.
                </p>
              )}
            </div>
            {isSuperAdmin && (
              <Button type="submit" variant="primary" size="sm">
                Update Security Rules
              </Button>
            )}
          </form>
        </Card>
      </div>

      {/* Multi-Outlet Branches */}
      <Card className="p-5 space-y-4">
        <h3 className="font-display text-[15px] font-semibold text-zinc-900">Restaurant Outlets</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {settings.outlets.map((o) => (
            <div
              key={o.id}
              className="rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3.5 text-xs"
            >
              <p className="font-semibold text-zinc-900">{o.name}</p>
              <p className="mt-0.5 font-mono text-zinc-500">
                {o.code} · {o.timezone}
              </p>
              {o.address && <p className="mt-1 text-zinc-500">{o.address}</p>}
            </div>
          ))}
        </div>
        {isSuperAdmin && (
          <form
            onSubmit={addOutlet}
            className="flex flex-wrap items-end gap-3 border-t border-zinc-100 pt-4"
          >
            <div className="flex-1 min-w-[180px]">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Outlet Name</label>
              <Input
                placeholder="e.g. Hulhumalé Beach Branch"
                value={outletName}
                onChange={(e) => setOutletName(e.target.value)}
                required
              />
            </div>
            <div className="w-36">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Outlet Code</label>
              <Input
                placeholder="HUL-02"
                value={outletCode}
                onChange={(e) => setOutletCode(e.target.value)}
                required
              />
            </div>
            <div className="flex-1 min-w-[180px]">
              <label className="block text-xs font-medium text-zinc-700 mb-1">Address</label>
              <Input
                placeholder="Optional street address"
                value={outletAddress}
                onChange={(e) => setOutletAddress(e.target.value)}
              />
            </div>
            <Button type="submit" variant="outline">
              Add Outlet
            </Button>
          </form>
        )}
      </Card>

      {/* Team RBAC & Audit Logs */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-zinc-100 bg-zinc-50/70 px-5 py-4">
            <Users className="h-4 w-4 text-zinc-400" />
            <h3 className="font-display text-[15px] font-semibold text-zinc-900">Team Access & Roles</h3>
          </div>
          <ul className="divide-y divide-zinc-100">
            {settings.users.map((u) => (
              <li
                key={u.id}
                className="flex items-center justify-between gap-3 px-5 py-3 text-xs transition-colors hover:bg-zinc-50/70"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-zinc-900">{u.displayName || u.email}</p>
                  <p className="truncate text-zinc-500">
                    {u.email} · Last login {formatRelativeTime(u.lastLoginAt)}
                  </p>
                </div>
                {isSuperAdmin ? (
                  <Select
                    value={u.roleId}
                    onChange={(e) => updateUserRole(u.id, e.target.value)}
                    className="w-36 text-xs py-1.5"
                    aria-label={`Role for ${u.email}`}
                  >
                    {settings.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name.replace('_', ' ')}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <span className="font-mono text-zinc-600">{u.roleName}</span>
                )}
              </li>
            ))}
          </ul>
        </Card>

        <Card className="overflow-hidden">
          <div className="border-b border-zinc-100 bg-zinc-50/70 px-5 py-4 text-sm font-semibold text-zinc-900">
            Security & Audit Trail
          </div>
          <ul className="max-h-80 divide-y divide-zinc-100 overflow-y-auto">
            {activityLogs.map((log) => (
              <li
                key={log.id}
                className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs transition-colors hover:bg-zinc-50/70"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-zinc-900">{log.action}</p>
                  <p className="truncate text-zinc-500">
                    {log.actorEmail || 'System'} · {log.entityType}
                  </p>
                </div>
                <span className="font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
                  {formatRelativeTime(log.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
};
