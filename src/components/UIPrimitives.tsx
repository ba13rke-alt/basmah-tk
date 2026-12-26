import React from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-[var(--border-hairline)] mb-6 no-print">
    <div className="min-w-0">
      <h1
        className="text-2xl font-bold text-[var(--text-primary)] tracking-tight"
        style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
      >
        {title}
      </h1>
      {subtitle && <p className="mt-1 text-sm text-[var(--text-secondary)]">{subtitle}</p>}
    </div>
    {actions && <div className="flex items-center gap-2.5 flex-wrap shrink-0">{actions}</div>}
  </div>
);

export const ErrorBanner: React.FC<{ message: string; onDismiss?: () => void }> = ({
  message,
  onDismiss,
}) => (
  <div
    role="alert"
    className="mb-5 flex items-start gap-3 app-radius-btn border border-rose-300/70 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-800 dark:text-rose-200 no-print"
  >
    <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
    <span className="flex-1 leading-relaxed">{message}</span>
    {onDismiss && (
      <button
        type="button"
        onClick={onDismiss}
        className="p-0.5 text-rose-500 hover:text-rose-700 dark:hover:text-rose-200 cursor-pointer"
        aria-label="إغلاق الرسالة"
      >
        <X className="h-4 w-4" />
      </button>
    )}
  </div>
);

export const SuccessBanner: React.FC<{ message: string; onDismiss?: () => void }> = ({
  message,
  onDismiss,
}) => (
  <div
    role="status"
    className="mb-5 flex items-start gap-3 app-radius-btn border border-emerald-300/70 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200 no-print"
  >
    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
    <span className="flex-1 leading-relaxed">{message}</span>
    {onDismiss && (
      <button
        type="button"
        onClick={onDismiss}
        className="p-0.5 text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-200 cursor-pointer"
        aria-label="إغلاق الرسالة"
      >
        <X className="h-4 w-4" />
      </button>
    )}
  </div>
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="app-card px-6 py-14 text-center">
    <div
      className="mx-auto mb-3.5 h-12 w-12 app-radius-btn flex items-center justify-center"
      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
    >
      {icon}
    </div>
    <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
    <p className="mt-1.5 text-sm text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
      {description}
    </p>
    {action && <div className="mt-5 flex justify-center">{action}</div>}
  </div>
);

export const LoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div className="app-card divide-y divide-[var(--border-hairline)] overflow-hidden">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="px-5 py-4 flex items-center gap-4 animate-pulse">
        <div className="h-4 w-24 bg-[var(--bg-subtle)] rounded" />
        <div className="h-4 flex-1 max-w-xs bg-[var(--bg-subtle)] rounded" />
        <div className="h-4 w-20 bg-[var(--bg-subtle)] rounded mr-auto" />
      </div>
    ))}
  </div>
);

export const Modal: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}> = ({ open, title, onClose, children, maxWidthClass = 'max-w-xl' }) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4 no-print"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`w-full ${maxWidthClass} max-h-[90vh] overflow-y-auto app-card shadow-2xl`}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border-hairline)] sticky top-0 bg-[var(--bg-surface)] z-10">
          <h2 className="text-lg font-bold text-[var(--text-primary)]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 app-radius-btn text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
};

export const ConfirmModal: React.FC<{
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  message,
  confirmLabel = 'تأكيد الحذف',
  busy = false,
  onConfirm,
  onCancel,
}) => (
  <Modal open={open} title={title} onClose={onCancel} maxWidthClass="max-w-md">
    <p className="text-sm text-[var(--text-secondary)] leading-relaxed mb-6">{message}</p>
    <div className="flex items-center justify-end gap-2.5">
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="px-4 py-2 app-btn-secondary text-sm font-medium disabled:opacity-50 cursor-pointer"
      >
        إلغاء
      </button>
      <button
        type="button"
        onClick={onConfirm}
        disabled={busy}
        className="px-4 py-2 app-radius-btn bg-rose-600 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
      >
        {busy ? 'جارٍ التنفيذ...' : confirmLabel}
      </button>
    </div>
  </Modal>
);
