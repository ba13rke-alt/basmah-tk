import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  DICTIONARIES,
  fmt,
  getLanguageMeta,
  isAppLanguage,
  type AppLanguage,
  type LanguageMeta,
  type Translations,
} from './i18n';
import { installDomTranslator } from './domTranslator';

export type ThemeMode = 'light' | 'dark';
export type AccentColor = 'violet' | 'ocean' | 'cyan' | 'emerald' | 'rose' | 'amber';
export type TextSize = 'sm' | 'md' | 'lg' | 'xl';
export type UIStyle = 'rounded' | 'soft' | 'crisp';

export interface AppearanceSettings {
  theme: ThemeMode;
  accent: AccentColor;
  textSize: TextSize;
  uiStyle: UIStyle;
  language: AppLanguage;
  alertAttendance: boolean;
  alertLate: boolean;
  alertDeviceOffline: boolean;
  alertSound: boolean;
}

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'light',
  accent: 'violet',
  textSize: 'md',
  uiStyle: 'rounded',
  language: 'ar',
  alertAttendance: true,
  alertLate: true,
  alertDeviceOffline: true,
  alertSound: false,
};

export const ACCENT_OPTIONS: Array<{
  id: AccentColor;
  label: string;
  swatch: string;
}> = [
  { id: 'violet', label: 'بنفسجي', swatch: '#6D5DFC' },
  { id: 'ocean', label: 'أزرق', swatch: '#2F7CF6' },
  { id: 'cyan', label: 'سماوي', swatch: '#0891B2' },
  { id: 'emerald', label: 'زمردي', swatch: '#059669' },
  { id: 'rose', label: 'وردي', swatch: '#E11D74' },
  { id: 'amber', label: 'كهرماني', swatch: '#D97706' },
];

export const TEXT_SIZE_OPTIONS: Array<{
  id: TextSize;
  label: string;
  sampleClass: string;
}> = [
  { id: 'sm', label: 'صغير', sampleClass: 'text-sm' },
  { id: 'md', label: 'افتراضي', sampleClass: 'text-base' },
  { id: 'lg', label: 'كبير', sampleClass: 'text-lg' },
  { id: 'xl', label: 'كبير جدًا', sampleClass: 'text-xl' },
];

export const UI_STYLE_OPTIONS: Array<{
  id: UIStyle;
  label: string;
  radiusPx: string;
}> = [
  { id: 'rounded', label: 'دائري', radiusPx: '14px' },
  { id: 'soft', label: 'ناعم', radiusPx: '8px' },
  { id: 'crisp', label: 'حاد', radiusPx: '3px' },
];

const STORAGE_KEY = 'basmah_appearance_v1';

function loadStoredAppearance(): AppearanceSettings {
  if (typeof window === 'undefined') return DEFAULT_APPEARANCE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
    return {
      theme: parsed.theme === 'dark' ? 'dark' : 'light',
      accent: ACCENT_OPTIONS.some((o) => o.id === parsed.accent)
        ? (parsed.accent as AccentColor)
        : DEFAULT_APPEARANCE.accent,
      textSize: TEXT_SIZE_OPTIONS.some((o) => o.id === parsed.textSize)
        ? (parsed.textSize as TextSize)
        : DEFAULT_APPEARANCE.textSize,
      uiStyle: UI_STYLE_OPTIONS.some((o) => o.id === parsed.uiStyle)
        ? (parsed.uiStyle as UIStyle)
        : DEFAULT_APPEARANCE.uiStyle,
      language: isAppLanguage(parsed.language) ? parsed.language : DEFAULT_APPEARANCE.language,
      alertAttendance:
        typeof parsed.alertAttendance === 'boolean' ? parsed.alertAttendance : true,
      alertLate: typeof parsed.alertLate === 'boolean' ? parsed.alertLate : true,
      alertDeviceOffline:
        typeof parsed.alertDeviceOffline === 'boolean' ? parsed.alertDeviceOffline : true,
      alertSound: typeof parsed.alertSound === 'boolean' ? parsed.alertSound : false,
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function applyAppearanceToDom(settings: AppearanceSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (settings.theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.setAttribute('data-accent', settings.accent);
  root.setAttribute('data-text-size', settings.textSize);
  root.setAttribute('data-ui-style', settings.uiStyle);

  const meta = getLanguageMeta(settings.language);
  root.setAttribute('lang', meta.code);
  root.setAttribute('dir', meta.dir);
  const t = DICTIONARIES[meta.code];
  document.title = t.brandTagline;
}

interface AppearanceContextValue {
  saved: AppearanceSettings;
  active: AppearanceSettings;
  previewSettings: (next: AppearanceSettings) => void;
  commitSettings: (next: AppearanceSettings) => void;
  discardPreview: () => void;
  toggleThemeQuick: () => void;
  setLanguageQuick: (lang: AppLanguage) => void;
}

const AppearanceContext = createContext<AppearanceContextValue>({
  saved: DEFAULT_APPEARANCE,
  active: DEFAULT_APPEARANCE,
  previewSettings: () => {},
  commitSettings: () => {},
  discardPreview: () => {},
  toggleThemeQuick: () => {},
  setLanguageQuick: () => {},
});

export const AppearanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [saved, setSaved] = useState<AppearanceSettings>(() => loadStoredAppearance());
  const [active, setActive] = useState<AppearanceSettings>(() => loadStoredAppearance());

  useEffect(() => {
    applyAppearanceToDom(active);
  }, [active]);

  useEffect(() => {
    return installDomTranslator(active.language);
  }, [active.language]);

  const previewSettings = useCallback((next: AppearanceSettings) => {
    setActive(next);
  }, []);

  const commitSettings = useCallback((next: AppearanceSettings) => {
    setSaved(next);
    setActive(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const discardPreview = useCallback(() => {
    setActive(saved);
  }, [saved]);

  const toggleThemeQuick = useCallback(() => {
    setSaved((prev) => {
      const next: AppearanceSettings = {
        ...prev,
        theme: prev.theme === 'dark' ? 'light' : 'dark',
      };
      setActive(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const setLanguageQuick = useCallback((language: AppLanguage) => {
    setSaved((prev) => {
      const next: AppearanceSettings = { ...prev, language };
      setActive(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  return React.createElement(
    AppearanceContext.Provider,
    {
      value: {
        saved,
        active,
        previewSettings,
        commitSettings,
        discardPreview,
        toggleThemeQuick,
        setLanguageQuick,
      },
    },
    children,
  );
};

export function useAppearance(): AppearanceContextValue {
  return useContext(AppearanceContext);
}

export function useI18n(): {
  lang: AppLanguage;
  dir: 'rtl' | 'ltr';
  meta: LanguageMeta;
  t: Translations;
  fmt: typeof fmt;
  setLanguageQuick: (lang: AppLanguage) => void;
} {
  const { active, setLanguageQuick } = useContext(AppearanceContext);
  const meta = getLanguageMeta(active.language);
  return {
    lang: meta.code,
    dir: meta.dir,
    meta,
    t: DICTIONARIES[meta.code],
    fmt,
    setLanguageQuick,
  };
}
