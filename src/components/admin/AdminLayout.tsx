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
    <div className="bs-ink flex h-full flex-col text-zinc-300">
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white -rotate-6 shadow-[3px_3px_0_0_rgba(255,255,255,0.18)]">
            <Tv className="h-4 w-4" />
          </div>
          <span className="font-display truncate text-[15px] font-bold tracking-tight text-white">
            BistroScreen CMS
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-xl p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white lg:hidden cursor-pointer"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-5 overflow-y-auto" aria-label="Main navigation">
        <p className="bs-eyebrow px-3.5 pb-2 text-zinc-500">Workspace</p>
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
                'flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all duration-150 cursor-pointer whitespace-nowrap',
                active
                  ? 'bs-nav-active text-white'
                  : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100 hover:translate-x-0.5'
              )}
            >
              <span className={cn('shrink-0', active ? 'text-blue-400' : 'text-zinc-500')}>
                {item.icon}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-white/[0.08] p-3.5 space-y-2.5">
        <button
          type="button"
          onClick={onOpenPlayer}
          className="flex w-full items-center gap-2.5 rounded-xl border border-blue-500/40 bg-blue-500/10 px-3.5 py-2.5 text-xs font-semibold text-blue-200 hover:bg-blue-500/20 hover:border-blue-400/70 transition-colors cursor-pointer"
        >
          <MonitorPlay className="h-4 w-4 text-blue-400 shrink-0" />
          <span className="truncate">Open Kiosk Player</span>
        </button>

        {authUser && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-zinc-100">
                {authUser.displayName || authUser.email}
              </p>
              <p className="bs-eyebrow truncate !text-[10px] text-blue-300/80">
                {authUser.roleName.replace('_', ' ')}
              </p>
            </div>
            <button
              type="button"
              onClick={signOut}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen text-zinc-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-[264px] shrink-0 border-r border-black/40 lg:block">
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {/* Mobile Slide-Out Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-zinc-950/60 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="bs-fade relative z-10 w-[264px] max-w-[80vw]">{SidebarContent}</aside>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b-2 border-zinc-900 bg-[#F3EFE6]/90 px-4 py-3 backdrop-blur-md sm:px-7">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-xl border border-zinc-300 p-2 text-zinc-700 hover:bg-white lg:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="bs-eyebrow hidden text-zinc-500 sm:inline">Signage</span>
              <span className="hidden text-blue-600 font-mono sm:inline">//</span>
              <h1 className="truncate font-display text-xl font-bold text-zinc-900">{currentTitle}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden md:inline-block rounded-lg border border-zinc-900/80 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-blue-300 tabular-nums whitespace-nowrap">
              {timezone} · {maleClock}
            </span>
            <PWAInstallButton />
            <button
              type="button"
              onClick={onOpenPlayer}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-[3px_3px_0_0_#1B1915] hover:shadow-[1px_1px_0_0_#1B1915] hover:translate-x-0.5 hover:translate-y-0.5"
            >
              <MonitorPlay className="h-3.5 w-3.5 text-white" />
              <span className="hidden sm:inline">Kiosk Player</span>
            </button>
          </div>
        </header>

        <main className="bs-fade mx-auto w-full max-w-7xl flex-1 p-4 sm:p-8">{children}</main>
      </div>
    </div>
  );
};
