import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ variant?: 'light' | 'dark' }> = ({ variant = 'light' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          variant === 'dark'
            ? 'inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-zinc-100 hover:border-blue-400/70 hover:bg-blue-500/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer'
            : 'inline-flex items-center gap-2 rounded-xl border border-zinc-900/70 bg-transparent px-3.5 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-900 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer'
        }
      >
        <Download className="h-3.5 w-3.5" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            variant === 'dark'
              ? 'inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-zinc-100 hover:border-blue-400/70 hover:bg-blue-500/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer'
              : 'inline-flex items-center gap-2 rounded-xl border border-zinc-900/70 bg-transparent px-3.5 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-900 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer'
          }
        >
          <Download className="h-3.5 w-3.5" />
          Install on iOS
        </button>

        {showIOSGuide && (
          <div className="bs-fade fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 p-4 backdrop-blur-sm">
            <div className="bs-rise w-full max-w-sm rounded-2xl border border-zinc-900/15 bg-[#FFFEFB] p-6 shadow-2xl">
              <h3 className="font-display text-lg font-semibold text-zinc-900">Install on iPhone or iPad</h3>
              <p className="mt-2 text-sm text-zinc-600 leading-relaxed">
                1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                <br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-zinc-900 py-2.5 text-sm font-semibold text-white hover:bg-blue-600 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
