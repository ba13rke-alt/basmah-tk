import type { GeofenceLocation, PunchType } from '../types/models';

export interface GpsPosition {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
}

export interface GeofenceCheckResult {
  geofence: GeofenceLocation;
  distanceMeters: number;
  isInside: boolean;
}

export interface OfflineCorrectionItem {
  localId: string;
  orgId: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  workDate: string;
  requestedTime: string;
  punchType: Extract<PunchType, 'check_in' | 'check_out'>;
  reason: string;
  latitude?: number;
  longitude?: number;
  distanceMeters?: number;
  createdAtIso: string;
}

const OFFLINE_QUEUE_KEY = 'basmah_offline_corrections_v1';

/** Haversine distance in meters between two WGS-84 coordinates. */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/** Find the closest active geofence and whether the coordinates are inside its radius. */
export function findNearestGeofence(
  latitude: number,
  longitude: number,
  geofences: GeofenceLocation[],
): GeofenceCheckResult | null {
  const active = geofences.filter((g) => g.isActive);
  if (active.length === 0) return null;

  let best: GeofenceCheckResult | null = null;
  for (const geofence of active) {
    const distanceMeters = calculateDistanceMeters(
      latitude,
      longitude,
      geofence.latitude,
      geofence.longitude,
    );
    const isInside = distanceMeters <= geofence.radiusMeters;
    if (!best) {
      best = { geofence, distanceMeters, isInside };
    } else if (isInside && !best.isInside) {
      best = { geofence, distanceMeters, isInside };
    } else if (isInside === best.isInside && distanceMeters < best.distanceMeters) {
      best = { geofence, distanceMeters, isInside };
    }
  }
  return best;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} م`;
  return `${(meters / 1000).toFixed(2)} كم`;
}

export function buildGoogleMapsUrl(latitude: number, longitude: number): string {
  return `https://www.google.com/maps?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
}

export function getCurrentGpsPosition(): Promise<GpsPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('المتصفح الحالي لا يدعم تحديد الموقع الجغرافي (GPS).'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 0),
          timestamp: pos.timestamp || Date.now(),
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(
            new Error(
              'تم رفض صلاحية الموقع الجغرافي. يرجى تفعيل الموقع للمتصفح أو التطبيق ثم المحاولة مجدداً.',
            ),
          );
          return;
        }
        if (err.code === err.POSITION_UNAVAILABLE) {
          reject(new Error('تعذّر تحديد موقعك الحالي. تأكد من تفعيل GPS في الجهاز.'));
          return;
        }
        if (err.code === err.TIMEOUT) {
          reject(new Error('انتهت مهلة تحديد الموقع الجغرافي. حاول مرة أخرى في مكان مفتوح.'));
          return;
        }
        reject(new Error('حدث خطأ أثناء قراءة الموقع الجغرافي.'));
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      },
    );
  });
}

// ---------- Offline Correction Outbox ----------
export function loadOfflineCorrections(orgId?: string): OfflineCorrectionItem[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const items = parsed.filter(
      (it): it is OfflineCorrectionItem =>
        Boolean(it) && typeof it === 'object' && typeof (it as OfflineCorrectionItem).localId === 'string',
    );
    return orgId ? items.filter((it) => it.orgId === orgId) : items;
  } catch {
    return [];
  }
}

function saveOfflineCorrections(items: OfflineCorrectionItem[]): void {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function queueOfflineCorrection(
  item: Omit<OfflineCorrectionItem, 'localId' | 'createdAtIso'>,
): OfflineCorrectionItem {
  const full: OfflineCorrectionItem = {
    ...item,
    localId: `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    createdAtIso: new Date().toISOString(),
  };
  const current = loadOfflineCorrections();
  saveOfflineCorrections([full, ...current].slice(0, 50));
  return full;
}

export function removeOfflineCorrection(localId: string): void {
  const current = loadOfflineCorrections();
  saveOfflineCorrections(current.filter((it) => it.localId !== localId));
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '').toLowerCase();
  const msg = String((err as { message?: unknown }).message || '').toLowerCase();
  return (
    code.includes('unavailable') ||
    code.includes('network') ||
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('unavailable')
  );
}

/**
 * Shows a native system notification using the device/phone's own default notification tone.
 * Prefers ServiceWorkerRegistration.showNotification (required on Android Chrome & installed PWAs),
 * falling back to window.Notification on desktop browsers without an active service worker.
 */
export async function showDeviceDefaultNotification(params: {
  title: string;
  body: string;
  tag?: string;
  silent?: boolean;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const isSilent = Boolean(params.silent);
  const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
    body: params.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: params.tag || 'basmah-alert',
    renotify: true,
    silent: isSilent,
  };
  if (!isSilent) {
    options.vibrate = [180, 80, 180];
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(params.title, options);
        return true;
      }
    }
  } catch {
    // Fall through to window.Notification constructor
  }

  try {
    new Notification(params.title, options);
    return true;
  } catch {
    return false;
  }
}

/** Kept as a no-op stub for backwards compatibility — notifications now use the phone default OS tone. */
export function playNotificationChime(): void {
  // Intentionally empty: replaced by native device default notification tone via showDeviceDefaultNotification.
}
