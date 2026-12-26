import { auth } from './firebase';
import type { Device } from '../types/models';

export interface OnlineDeviceStatus {
  deviceId: string;
  serialNumber: string;
  registered: boolean;
  allowSerialOnlyAdms?: boolean;
  lastHeartbeatAt: string | null;
  lastPushAt: string | null;
  pendingCount: number;
  totalReceived: number;
  createdAt: string;
}

export interface BridgeStatusResponse {
  admsHost: string;
  admsPort: number;
  admsHttps: boolean;
  admsBaseUrl: string;
  bridgePushUrl: string;
  devices: OnlineDeviceStatus[];
  note: string;
}

export interface RegisterOnlineDeviceResponse {
  serialNumber: string;
  allowSerialOnlyAdms: boolean;
  admsHost: string;
  admsPort: number;
  admsHttps: boolean;
  shortCode: string;
  shortPath: string;
  shortUrl: string;
  syncToken: string;
  admsUrl: string;
  bridgePushUrl: string;
}

export interface QueuedBridgePunch {
  key: string;
  orgId: string;
  deviceSerial: string;
  deviceUserId: string;
  localDateTime: string;
  localDate: string;
  punchTime: string;
  punchType: 'check_in' | 'check_out' | 'auto';
  sourceProtocol: 'adms_push' | 'tcp_bridge';
  receivedAt: string;
}

async function getAuthHeader(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (!user) throw new Error('يجب تسجيل الدخول أولًا.');
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`استجابة غير متوقعة من الخادم (HTTP ${res.status})`);
  }
  if (!res.ok) {
    const errMsg = (data as { error?: string })?.error || `فشل الطلب (HTTP ${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export async function fetchBridgeStatus(orgId: string): Promise<BridgeStatusResponse> {
  const headers = await getAuthHeader();
  const res = await fetch(`/api/bridge/status?orgId=${encodeURIComponent(orgId)}`, { headers });
  return parseJsonOrThrow<BridgeStatusResponse>(res);
}

export async function registerDeviceOnline(params: {
  orgId: string;
  deviceId: string;
  serialNumber: string;
  protocol?: string;
}): Promise<RegisterOnlineDeviceResponse> {
  const headers = await getAuthHeader();
  const res = await fetch('/api/bridge/devices/register', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<RegisterOnlineDeviceResponse>(res);
}

export async function unregisterDeviceOnline(params: {
  orgId: string;
  serialNumber: string;
}): Promise<void> {
  const headers = await getAuthHeader();
  const res = await fetch('/api/bridge/devices/unregister', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function pullOnlineQueue(
  orgId: string,
  serialNumber?: string,
): Promise<QueuedBridgePunch[]> {
  const headers = await getAuthHeader();
  const qs = new URLSearchParams({ orgId });
  if (serialNumber) qs.set('serialNumber', serialNumber);
  const res = await fetch(`/api/bridge/queue/pull?${qs.toString()}`, { headers });
  const data = await parseJsonOrThrow<{ punches: QueuedBridgePunch[] }>(res);
  return data.punches;
}

export async function ackOnlineQueue(orgId: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const headers = await getAuthHeader();
  const res = await fetch('/api/bridge/queue/ack', {
    method: 'POST',
    headers,
    body: JSON.stringify({ orgId, keys }),
  });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

/**
 * Generates a ready-to-run local Node.js LAN bridge agent script for office PCs
 * connected to ZKTeco machines on TCP 4370 (using `node-zklib`).
 * Never embeds the secret token inside the downloaded file — reads it from process.env.
 */
export function downloadLocalBridgeAgent(device: Device, pushUrl: string): void {
  const safeIp = (device.ipAddress || '192.168.1.201').replace(/["'`\\]/g, '');
  const safePort = Number(device.port) || 4370;
  const safeSerial = device.serialNumber.replace(/["'`\\]/g, '');
  const safePushUrl = pushUrl.replace(/["'`\\]/g, '');

  const script = `// بصمة تك — أداة المزامنة المحلية لجهاز ZKTeco عبر الشبكة الداخلية (TCP 4370)
// المتطلبات على جهاز الكمبيوتر داخل شبكة الشركة:
//   1. Node.js 20+
//   2. npm install node-zklib
//   3. التشغيل:
//      DEVICE_TOKEN="ضع_مفتاح_المزامنة_هنا" node basmah-zk-bridge.mjs

import ZKLib from 'node-zklib';

const DEVICE_IP = process.env.DEVICE_IP || '${safeIp}';
const DEVICE_PORT = Number(process.env.DEVICE_PORT || ${safePort});
const DEVICE_SERIAL = process.env.DEVICE_SERIAL || '${safeSerial}';
const CLOUD_PUSH_URL = process.env.CLOUD_PUSH_URL || '${safePushUrl}';
const DEVICE_TOKEN = process.env.DEVICE_TOKEN || '';
const INTERVAL_SEC = Math.max(15, Number(process.env.INTERVAL_SEC || 60));

if (!DEVICE_TOKEN) {
  console.error('يرجى تعيين متغير البيئة DEVICE_TOKEN (مفتاح المزامنة من لوحة بصمة تك).');
  process.exit(1);
}

function formatDateTime(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const pad = (n) => String(n).padStart(2, '0');
  return \`\${dt.getFullYear()}-\${pad(dt.getMonth() + 1)}-\${pad(dt.getDate())} \${pad(dt.getHours())}:\${pad(dt.getMinutes())}:\${pad(dt.getSeconds())}\`;
}

async function syncOnce() {
  const zk = new ZKLib(DEVICE_IP, DEVICE_PORT, 10000, 4000);
  try {
    await zk.createSocket();
    const res = await zk.getAttendances();
    const logs = Array.isArray(res?.data) ? res.data : [];
    const punches = logs
      .filter((row) => row && row.deviceUserId && row.recordTime)
      .map((row) => ({
        deviceUserId: String(row.deviceUserId).trim(),
        localDateTime: formatDateTime(row.recordTime),
        punchType: 'auto',
      }));

    if (punches.length === 0) {
      console.log(new Date().toISOString(), 'لا توجد بصمات جديدة في الجهاز.');
      return;
    }

    for (let i = 0; i < punches.length; i += 400) {
      const slice = punches.slice(i, i + 400);
      const resp = await fetch(CLOUD_PUSH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: \`Bearer \${DEVICE_TOKEN}\`,
        },
        body: JSON.stringify({
          serialNumber: DEVICE_SERIAL,
          punches: slice,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        console.error('فشل إرسال الدفعة:', resp.status, data);
      } else {
        console.log(new Date().toISOString(), 'تم الإرسال:', data);
      }
    }
  } catch (err) {
    console.error(new Date().toISOString(), 'خطأ في الاتصال بالجهاز:', err?.message || err);
  } finally {
    try { await zk.disconnect(); } catch {}
  }
}

console.log(\`بدء مزامنة الجهاز \${DEVICE_SERIAL} (\${DEVICE_IP}:\${DEVICE_PORT}) كل \${INTERVAL_SEC} ثانية...\`);
syncOnce();
setInterval(syncOnce, INTERVAL_SEC * 1000);
`;

  const blob = new Blob([script], { type: 'text/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `basmah-zk-bridge-${safeSerial}.mjs`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
