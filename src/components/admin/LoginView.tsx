import React from 'react';
import { MonitorPlay, ShieldCheck, Tv } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { PWAInstallButton } from '../PWAInstallButton';
import { Button, Card } from '../ui/Primitives';

export const LoginView: React.FC<{ onOpenPlayer: () => void }> = ({ onOpenPlayer }) => {
  const { signInWithGoogle, authError, loading } = useAuth();

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col justify-between px-4 py-8 sm:px-6">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-600 text-white">
            <Tv className="h-5 w-5" />
          </div>
          <span className="text-base font-semibold tracking-tight text-white">
            BistroScreen Signage CMS
          </span>
        </div>
        <div className="flex items-center gap-3">
          <PWAInstallButton variant="dark" />
          <button
            type="button"
            onClick={onOpenPlayer}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <MonitorPlay className="h-3.5 w-3.5 text-teal-400" />
            Open Kiosk Player
          </button>
        </div>
      </header>

      <main className="mx-auto my-auto w-full max-w-md py-12">
        <Card className="border-slate-800 bg-slate-900 p-8 text-slate-100 shadow-2xl">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-500/15 text-teal-400">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="mt-5 text-2xl font-semibold tracking-tight text-white">
            Restaurant Signage Control
          </h1>
          <p className="mt-2 text-sm text-slate-400 leading-relaxed">
            Sign in with your authorized Google workspace account to manage restaurant media,
            playlists, schedules, and Android kiosk displays.
          </p>

          {authError && (
            <div className="mt-5 rounded-lg border border-red-500/40 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200">
              {authError}
            </div>
          )}

          <div className="mt-6 space-y-3">
            <Button
              type="button"
              variant="primary"
              size="lg"
              className="w-full"
              onClick={signInWithGoogle}
              disabled={loading}
            >
              Sign in with Google
            </Button>

            <button
              type="button"
              onClick={onOpenPlayer}
              className="w-full rounded-lg border border-slate-700 bg-slate-800/70 px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Launch Kiosk Display Mode
            </button>
          </div>

          <p className="mt-6 border-t border-slate-800 pt-4 text-xs text-slate-400">
            First authorized user automatically receives Super Admin privileges. Kiosk screens pair
            separately via six-character device codes.
          </p>
        </Card>
      </main>

      <footer className="mx-auto w-full max-w-5xl text-center text-xs text-slate-500">
        BistroScreen Digital Signage Platform · Timezone Asia/Male
      </footer>
    </div>
  );
};
