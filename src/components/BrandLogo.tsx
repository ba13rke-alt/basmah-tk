import React from 'react';
import { useI18n } from '../lib/appearance';
import basmahLogoIcon from '../assets/images/basmah_logo_icon_1798131019462.jpg';

interface BrandLogoProps {
  variant?: 'light' | 'dark' | 'auto';
  size?: 'sm' | 'md' | 'lg';
  showMarkOnly?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  variant = 'auto',
  size = 'md',
  showMarkOnly = false,
}) => {
  const { t } = useI18n();
  const iconBox =
    size === 'sm' ? 'h-8 w-8 rounded-[10px]' : size === 'lg' ? 'h-12 w-12 rounded-[14px]' : 'h-9 w-9 rounded-[11px]';
  const textSize =
    size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  const textClass =
    variant === 'light'
      ? 'text-white'
      : variant === 'dark'
        ? 'text-slate-900'
        : 'text-[var(--text-primary)]';

  return (
    <div className="inline-flex items-center gap-2.5 shrink-0">
      <div
        className={`${iconBox} overflow-hidden shrink-0 ring-1 ring-white/15 shadow-[0_6px_18px_-6px_rgba(109,93,252,0.55)] bg-[#060B21]`}
      >
        <img
          src={basmahLogoIcon}
          alt={t.brand}
          className="h-full w-full object-cover scale-[1.08]"
          draggable={false}
        />
      </div>
      {!showMarkOnly && (
        <span
          className={`${textSize} font-bold tracking-tight whitespace-nowrap ${textClass}`}
          style={{ fontFamily: 'var(--font-display)' }}
        >
          {t.brand}
        </span>
      )}
    </div>
  );
};
