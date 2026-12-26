import React, { useState } from 'react';
import { Download, WifiOff, X } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useI18n } from '../lib/appearance';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { t } = useI18n();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center gap-2 app-radius-btn border border-[var(--accent)]/30 bg-[var(--accent)]/10 text-[var(--accent-text)] hover:bg-[var(--accent)]/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-1.5 text-xs font-medium' : 'px-4 py-2 text-sm font-medium'
        }`}
      >
        <Download className="h-4 w-4 shrink-0" />
        {t.installApp}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          {t.installIOS}
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
            <div className="w-full max-w-sm app-radius-card bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold text-[var(--text-primary)]">
                  {t.installIOSTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 app-radius-btn text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  aria-label={t.close}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="text-sm text-[var(--text-secondary)] space-y-2.5 leading-relaxed list-decimal list-inside">
                <li>{t.installIOSStep1}</li>
                <li>{t.installIOSStep2}</li>
                <li>{t.installIOSStep3}</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full app-btn-primary py-2 text-sm font-medium cursor-pointer"
              >
                {t.ok}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const { t } = useI18n();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 no-print flex items-center gap-2 app-radius-btn bg-amber-600 px-3.5 py-2 text-xs font-medium text-white border border-amber-700">
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>{t.offlineBanner}</span>
    </div>
  );
};
