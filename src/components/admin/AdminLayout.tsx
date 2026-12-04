import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  Image as ImageIcon,
  LayoutDashboard,
  ListVideo,
  LogOut,
  Menu,
  Monitor,
  MonitorPlay,
  Send,
  Settings,
  Tv,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { cn } from '../../lib/utils';
import type { AdminSection } from '../../types/signage';
import { PWAInstallButton } from '../PWAInstallButton';

interface NavItem {
  id: AdminSection;
  label: string;
  icon: React.ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: 'media', label: 'Media Library', icon: <ImageIcon className="h-4 w-4" /> },
  { id: 'playlists', label: 'Playlists', icon: <ListVideo className="h-4 w-4" /> },
  { id: 'scheduling', label: 'Scheduling', icon: <CalendarClock className="h-4 w-4" /> },
  { id: 'devices', label: 'Devices', icon: <Monitor className="h-4 w-4" /> },
  { id: 'publishing', label: 'Publishing', icon: <Send className="h-4 w-4" /> },
  { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4" /> },
];

export const AdminLayout: React.FC<{
  activeSection: AdminSection;
  onSelectSection: (section: AdminSection) => void;
  onOpenPlayer: () => void;
  children: React.ReactNode;
}> = ({ activeSection, onSelectSection, onOpenPlayer, children }) => {
  const { authUser, signOut, timezone } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [maleClock, setMaleClock] = useState('');

  useEffect(() => {
    const updateClock = () => {
      try {
        const tz = timezone || 'Asia/Male';
        const ianaTz = tz.toLowerCase() === 'asia/male' ? 'Indian/Maldives' : tz;
        const formatted = new Intl.DateTimeFormat('en-GB', {
          timeZone: ianaTz,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          day: '2-digit',
          month: 'short',
          hour12: false,
        }).format(new Date());
        setMaleClock(formatted);
      } catch {
        setMaleClock(new Date().toLocaleTimeString());
      }
    };
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, [timezone]);

  const currentTitle = NAV_ITEMS.find((n) => n.id === activeSection)?.label || 'Overview';

  const SidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-200">
      <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-600 text-white">
            <Tv className="h-4 w-4" />
          </div>
          <span className="truncate text-sm font-semibold tracking-tight text-white">
            BistroScreen CMS
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden cursor-pointer"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4 overflow-y-auto" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const active = item.id === activeSection;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                setMobileOpen(false);
              }}
              className={cn(
                'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap',
                active
                  ? 'bg-teal-600/20 text-teal-300'
                  : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
              )}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-3 space-y-2">
        <button
          type="button"
          onClick={onOpenPlayer}
          className="flex w-full items-center gap-2.5 rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <MonitorPlay className="h-4 w-4 text-teal-400 shrink-0" />
          <span className="truncate">Open Kiosk Player</span>
        </button>

        {authUser && (
          <div className="flex items-center justify-between gap-2 rounded-lg px-2 py-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-slate-100">
                {authUser.displayName || authUser.email}
              </p>
              <p className="truncate text-[11px] text-slate-400">
                {authUser.roleName.replace('_', ' ')}
              </p>
            </div>
            <button
              type="button"
              onClick={signOut}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-800 lg:block">
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {/* Mobile Slide-Out Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw]">{SidebarContent}</aside>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden text-slate-400 sm:inline">Signage</span>
              <span className="hidden text-slate-300 sm:inline">/</span>
              <h1 className="truncate font-semibold text-slate-900">{currentTitle}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline-block font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
              {timezone} · {maleClock}
            </span>
            <PWAInstallButton />
            <button
              type="button"
              onClick={onOpenPlayer}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <MonitorPlay className="h-3.5 w-3.5 text-teal-400" />
              <span className="hidden sm:inline">Kiosk Player</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
};
