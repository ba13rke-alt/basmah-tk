import React, { useState } from 'react';
import { Clock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { useI18n } from '../lib/appearance';
import type { Organization } from '../types/models';

interface SubscriptionGateProps {
  org: Organization;
  onRefresh: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const SubscriptionGate: React.FC<SubscriptionGateProps> = ({
  org,
  onRefresh,
  onSignOut,
}) => {
  const { dir, t } = useI18n();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const isPending = org.subscriptionStatus === 'pending';
  const isExpired = org.subscriptionStatus === 'expired';

  const title = isPending
    ? t.gate.pendingTitle
    : isExpired
      ? t.gate.expiredTitle
      : t.gate.suspendedTitle;

  const description = isPending
    ? t.gate.pendingDesc
    : isExpired
      ? t.gate.expiredDesc
      : t.gate.suspendedDesc;

  return (
    <div
      dir={dir}
      className="min-h-screen bg-[var(--bg-canvas)] flex flex-col items-center justify-center p-6"
    >
      <div className="w-full max-w-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-8">
        <div className="flex items-center justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <BrandLogo variant="auto" size="md" />
          <span
            className={`text-xs font-semibold ${
              isPending ? 'text-amber-700 dark:text-amber-300' : 'text-rose-600 dark:text-rose-300'
            }`}
          >
            {t.subStatus[org.subscriptionStatus]}
          </span>
        </div>

        <div className="mt-6 flex items-start gap-4">
          <div
            className={`h-11 w-11 app-radius-card flex items-center justify-center shrink-0 ${
              isPending
                ? 'bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300'
                : 'bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300'
            }`}
          >
            {isPending ? <Clock className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
          </div>
          <div>
            <h1
              className="text-xl font-bold text-[var(--text-primary)]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {title}
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed">{description}</p>
          </div>
        </div>

        <div className="mt-6 app-radius-card border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 divide-y divide-[var(--border-hairline)] text-sm">
          <div className="flex items-center justify-between px-4 py-3 gap-4">
            <span className="text-[var(--text-muted)]">{t.gate.orgLabel}</span>
            <span className="font-semibold text-[var(--text-primary)] truncate">{org.name}</span>
          </div>
          <div className="flex items-center justify-between px-4 py-3 gap-4">
            <span className="text-[var(--text-muted)]">{t.gate.codeLabel}</span>
            <span className="font-mono text-xs text-[var(--text-primary)]" dir="ltr">
              {org.code}
            </span>
          </div>
          <div className="flex items-center justify-between px-4 py-3 gap-4">
            <span className="text-[var(--text-muted)]">{t.gate.planLabel}</span>
            <span className="font-semibold text-[var(--accent-text)]">{org.planName}</span>
          </div>
          {org.contactPhone && (
            <div className="flex items-center justify-between px-4 py-3 gap-4">
              <span className="text-[var(--text-muted)]">{t.gate.phoneLabel}</span>
              <span className="font-mono text-xs text-[var(--text-primary)]" dir="ltr">
                {org.contactPhone}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between px-4 py-3 gap-4">
            <span className="text-[var(--text-muted)]">{t.gate.emailLabel}</span>
            <span className="font-mono text-xs text-[var(--text-secondary)] truncate" dir="ltr">
              {org.ownerEmail}
            </span>
          </div>
          {!isPending && (
            <div className="flex items-center justify-between px-4 py-3 gap-4">
              <span className="text-[var(--text-muted)]">{t.gate.expiryLabel}</span>
              <span className="font-mono tabular-nums text-xs text-[var(--text-primary)]">
                {org.subscriptionEndsAt}
              </span>
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="flex-1 inline-flex items-center justify-center gap-2 app-radius-card bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? t.checking : t.gate.refreshBtn}
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center justify-center gap-2 app-radius-card border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-3 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="h-4 w-4" />
            {t.signOut}
          </button>
        </div>
      </div>
    </div>
  );
};
