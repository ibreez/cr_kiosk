import React from 'react';
import { MonitorPlay, ShieldCheck, Tv } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { PWAInstallButton } from '../PWAInstallButton';
import { Button, Card } from '../ui/Primitives';

export const LoginView: React.FC<{ onOpenPlayer: () => void }> = ({ onOpenPlayer }) => {
  const { signInWithGoogle, authError, loading } = useAuth();

  return (
    <div className="bs-ink-login min-h-screen flex flex-col justify-between px-4 py-8 sm:px-6">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white -rotate-6 shadow-[3px_3px_0_0_rgba(255,255,255,0.2)]">
            <Tv className="h-4.5 w-4.5" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-white">
            BistroScreen Signage CMS
          </span>
        </div>
        <div className="flex items-center gap-3">
          <PWAInstallButton variant="dark" />
          <button
            type="button"
            onClick={onOpenPlayer}
            className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-zinc-100 hover:border-blue-400/70 hover:bg-blue-500/15 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <MonitorPlay className="h-3.5 w-3.5 text-blue-400" />
            Open Kiosk Player
          </button>
        </div>
      </header>

      <main className="mx-auto my-auto w-full max-w-md py-12">
        <Card className="bs-card-dark bs-rise !border-white/10 p-9 text-zinc-100 shadow-2xl">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600 text-white shadow-[4px_4px_0_0_rgba(255,255,255,0.16)]">
            <ShieldCheck className="h-5.5 w-5.5" />
          </div>
          <h1 className="mt-6 font-display text-[2rem] font-bold leading-[1.05] tracking-tight text-white">
            Restaurant Signage Control
          </h1>
          <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
            Sign in with your authorized Google workspace account to manage restaurant media,
            playlists, schedules, and Android kiosk displays.
          </p>

          {authError && (
            <div className="mt-5 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200">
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
              className="w-full rounded-xl border border-white/20 bg-transparent px-4 py-3 text-sm font-semibold text-zinc-200 hover:border-blue-400/70 hover:bg-blue-500/10 transition-colors cursor-pointer"
            >
              Launch Kiosk Display Mode
            </button>
          </div>

          <p className="bs-eyebrow mt-7 border-t border-white/10 pt-4 !text-[10px] !leading-relaxed text-zinc-500">
            First authorized user automatically receives Super Admin privileges. Kiosk screens pair
            separately via six-character device codes.
          </p>
        </Card>
      </main>

      <footer className="bs-eyebrow mx-auto w-full max-w-5xl text-center text-zinc-500">
        BistroScreen Digital Signage Platform · Timezone Asia/Male
      </footer>
    </div>
  );
};
