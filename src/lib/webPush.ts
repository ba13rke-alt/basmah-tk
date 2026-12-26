import { type User } from 'firebase/auth';
import { auth } from './firebase';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function waitForServiceWorkerReady(timeoutMs = 8000): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) return existing;
    const readyPromise = navigator.serviceWorker.ready;
    const timeoutPromise = new Promise<null>((resolve) =>
      window.setTimeout(() => resolve(null), timeoutMs),
    );
    return await Promise.race([readyPromise, timeoutPromise]);
  } catch {
    return null;
  }
}

async function getFreshIdToken(user?: User | null): Promise<string | null> {
  const target = user || auth.currentUser;
  if (!target) return null;
  try {
    return await target.getIdToken();
  } catch {
    return null;
  }
}

export async function syncOwnerPushSubscription(
  orgId: string,
  user: User,
): Promise<{ ok: boolean; active: boolean; reason?: string }> {
  if (!isWebPushSupported()) {
    return { ok: false, active: false, reason: 'المتصفح الحالي لا يدعم إشعارات الخلفية عند إغلاق التطبيق.' };
  }
  if (Notification.permission !== 'granted') {
    return { ok: false, active: false, reason: 'إذن الإشعارات غير مفعّل.' };
  }

  const token = await getFreshIdToken(user);
  if (!token) return { ok: false, active: false, reason: 'جلسة الدخول غير متوفرة.' };

  try {
    const keyRes = await fetch('/api/push/public-key', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!keyRes.ok) {
      return { ok: false, active: false, reason: 'تعذر تهيئة مفتاح الإشعارات على الخادم.' };
    }
    const keyData = (await keyRes.json()) as { publicKey?: string };
    if (!keyData.publicKey) {
      return { ok: false, active: false, reason: 'مفتاح الإشعارات غير متاح.' };
    }

    const reg = await waitForServiceWorkerReady();
    if (!reg || !reg.pushManager) {
      return { ok: false, active: false, reason: 'خدمة التطبيق في الخلفية غير جاهزة بعد — أعد فتح الصفحة.' };
    }

    const expectedKey = urlBase64ToUint8Array(keyData.publicKey);
    let sub = await reg.pushManager.getSubscription();
    if (sub?.options?.applicationServerKey) {
      const existingBytes = new Uint8Array(sub.options.applicationServerKey);
      const matches =
        existingBytes.length === expectedKey.length &&
        existingBytes.every((b, idx) => b === expectedKey[idx]);
      if (!matches) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey,
      });
    }

    const jsonSub = sub.toJSON();
    if (!jsonSub.endpoint || !jsonSub.keys?.p256dh || !jsonSub.keys?.auth) {
      return { ok: false, active: false, reason: 'بيانات اشتراك الإشعارات غير مكتملة.' };
    }

    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        orgId,
        subscription: {
          endpoint: jsonSub.endpoint,
          keys: {
            p256dh: jsonSub.keys.p256dh,
            auth: jsonSub.keys.auth,
          },
        },
        deviceLabel: (navigator.userAgent || '').slice(0, 100),
      }),
    });

    if (!saveRes.ok) {
      return { ok: false, active: false, reason: 'تعذر حفظ اشتراك الإشعارات.' };
    }

    return { ok: true, active: true };
  } catch (err) {
    console.warn('Web Push subscription failed:', err);
    return { ok: false, active: false, reason: 'تعذر تفعيل الإشعارات عند إغلاق التطبيق على هذا الجهاز.' };
  }
}

export async function unsubscribeOwnerPush(orgId: string, user: User): Promise<void> {
  if (!isWebPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager?.getSubscription() : null;
    const endpoint = sub?.endpoint || '';
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
    const token = await getFreshIdToken(user);
    if (token && endpoint) {
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orgId, endpoint }),
      }).catch(() => {});
    }
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Triggers real RFC 8291 Web Push notification to all registered devices of the org owner
 * so they receive the alert even when the app/browser is completely closed.
 * Best-effort: never blocks or throws if the network or push service is temporarily unavailable.
 */
export async function triggerOwnerPushNotification(params: {
  orgId: string;
  title: string;
  body: string;
  tag: string;
  url?: string;
}): Promise<void> {
  const token = await getFreshIdToken();
  if (!token) return;
  try {
    await fetch('/api/push/notify-owner', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        orgId: params.orgId,
        title: params.title.slice(0, 120),
        body: params.body.slice(0, 240),
        tag: params.tag.slice(0, 80),
        url: params.url && params.url.startsWith('/') ? params.url : '/',
      }),
    });
  } catch {
    // Non-fatal: Firestore ownerNotifications doc is already committed
  }
}

export async function sendTestOwnerPush(orgId: string): Promise<boolean> {
  const token = await getFreshIdToken();
  if (!token) return false;
  try {
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orgId }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { sent?: number };
    return (data.sent || 0) > 0;
  } catch {
    return false;
  }
}
