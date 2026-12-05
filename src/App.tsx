import React, { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { AdminLayout } from './components/admin/AdminLayout';
import { DevicesView } from './components/admin/DevicesView';
import { LoginView } from './components/admin/LoginView';
import { MediaLibraryView } from './components/admin/MediaLibraryView';
import { OverviewView } from './components/admin/OverviewView';
import { PlaylistsView } from './components/admin/PlaylistsView';
import { PublishingView } from './components/admin/PublishingView';
import { SchedulingView } from './components/admin/SchedulingView';
import { SettingsView } from './components/admin/SettingsView';
import { KioskPlayer } from './components/player/KioskPlayer';
import { ToastBanner } from './components/ui/Primitives';
import { AuthProvider, useAuth } from './context/AuthContext';
import type { AdminSection } from './types/signage';

function AppShell() {
  const { authUser, loading, getIdToken } = useAuth();
  const [routeMode, setRouteMode] = useState<'admin' | 'player'>(() =>
    window.location.pathname.startsWith('/player') ? 'player' : 'admin'
  );
  const [activeSection, setActiveSection] = useState<AdminSection>('overview');
  const [publishPlaylistId, setPublishPlaylistId] = useState<string | null>(null);
  const [socketTick, setSocketTick] = useState(0);
  const [toast, setToast] = useState<{
    message: string;
    tone: 'success' | 'error' | 'info';
  } | null>(null);

  const showToast = useCallback(
    (message: string, tone: 'success' | 'error' | 'info' = 'info') => {
      setToast({ message, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Keep browser URL synced with SPA navigation
  useEffect(() => {
    const onPopState = () => {
      setRouteMode(window.location.pathname.startsWith('/player') ? 'player' : 'admin');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = (mode: 'admin' | 'player') => {
    const targetPath = mode === 'player' ? '/player' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setRouteMode(mode);
  };

  // Real-time Socket.IO subscription (with clean HTTP polling fallback in serverless environments)
  useEffect(() => {
    if (routeMode !== 'admin' || !authUser) return;
    let active = true;
    let socket: ReturnType<typeof io> | null = null;
    let pollTimer: number | null = null;

    (async () => {
      let realtimeSupported = true;
      try {
        const healthRes = await fetch('/api/health', { cache: 'no-store' });
        if (healthRes.ok) {
          const health = (await healthRes.json()) as { realtime?: boolean };
          realtimeSupported = health.realtime !== false;
        }
      } catch {
        realtimeSupported = false;
      }

      if (!active) return;

      if (!realtimeSupported) {
        pollTimer = window.setInterval(() => {
          setSocketTick((prev) => prev + 1);
        }, 12000);
        return;
      }

      const token = await getIdToken();
      if (!active || !token) return;
      socket = io({
        path: '/socket.io',
        auth: { role: 'admin', token },
        reconnection: true,
      });

      const bump = () => setSocketTick((prev) => prev + 1);
      socket.on('device:updated', bump);
      socket.on('device:registered', bump);
      socket.on('device:command_updated', bump);
      socket.on('publish:progress', bump);
      socket.on('publish:created', bump);
      socket.on('media:updated', bump);
    })();

    return () => {
      active = false;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      socket?.disconnect();
    };
  }, [authUser, getIdToken, routeMode]);

  if (routeMode === 'player') {
    return <KioskPlayer onExitKiosk={() => navigateTo('admin')} />;
  }

  if (loading) {
    return (
      <div className="bs-ink-login bs-eyebrow flex min-h-screen items-center justify-center text-zinc-300 !text-xs">
        Loading BistroScreen Signage CMS...
      </div>
    );
  }

  if (!authUser) {
    return <LoginView onOpenPlayer={() => navigateTo('player')} />;
  }

  return (
    <>
      <AdminLayout
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        onOpenPlayer={() => navigateTo('player')}
      >
        {activeSection === 'overview' && (
          <OverviewView onNavigate={setActiveSection} socketTick={socketTick} />
        )}
        {activeSection === 'media' && <MediaLibraryView onToast={showToast} />}
        {activeSection === 'playlists' && (
          <PlaylistsView
            onToast={showToast}
            onQuickPublish={(playlistId) => {
              setPublishPlaylistId(playlistId);
              setActiveSection('publishing');
            }}
          />
        )}
        {activeSection === 'scheduling' && <SchedulingView onToast={showToast} />}
        {activeSection === 'devices' && (
          <DevicesView onToast={showToast} socketTick={socketTick} />
        )}
        {activeSection === 'publishing' && (
          <PublishingView
            preselectedPlaylistId={publishPlaylistId}
            onToast={showToast}
            socketTick={socketTick}
          />
        )}
        {activeSection === 'settings' && <SettingsView onToast={showToast} />}
      </AdminLayout>

      {toast && (
        <ToastBanner
          message={toast.message}
          tone={toast.tone}
          onDismiss={() => setToast(null)}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
