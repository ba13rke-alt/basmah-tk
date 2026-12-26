import React, { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../lib/appearance';
import {
  Check,
  Copy,
  Cpu,
  Download,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  ConfirmModal,
  EmptyState,
  ErrorBanner,
  Modal,
  PageHeader,
  SuccessBanner,
} from '../components/UIPrimitives';
import {
  commitOnlinePunchesToFirestore,
  deleteDevice,
  saveDevice,
} from '../lib/firestoreService';
import {
  ackOnlineQueue,
  downloadLocalBridgeAgent,
  fetchBridgeStatus,
  pullOnlineQueue,
  registerDeviceOnline,
  unregisterDeviceOnline,
  type OnlineDeviceStatus,
  type RegisterOnlineDeviceResponse,
} from '../lib/bridgeClient';
import { formatReadableError } from '../lib/firebase';
import {
  deviceSchema,
  formatDeviceLimit,
  UNLIMITED_DEVICES,
  type Device,
  type DeviceIntegrationStatus,
  type DeviceProtocol,
  type Employee,
  type Organization,
  type Shift,
} from '../types/models';

const PROTOCOL_LABELS: Record<DeviceProtocol, string> = {
  file_import_only: 'استيراد ملفات يدوي (USB / CSV / DAT)',
  zkteco_push_adms: 'ZKTeco Push (ADMS / Cloud Server)',
  zkteco_tcp_bridge: 'TCP 4370 عبر وكيل مزامنة محلي',
};

const INTEGRATION_LABELS: Record<DeviceIntegrationStatus, { label: string; textClass: string }> = {
  file_import_only: {
    label: 'يعمل عبر استيراد الملفات',
    textClass: 'text-[var(--text-secondary)]',
  },
  pending_hardware_test: {
    label: 'بانتظار ربط واختبار جهاز فعلي',
    textClass: 'text-amber-700',
  },
  agent_required: {
    label: 'يتطلب بوابة مزامنة داخلية',
    textClass: 'text-amber-700',
  },
};

function isRecentlyOnline(lastHeartbeatAt: string | null): boolean {
  if (!lastHeartbeatAt) return false;
  const diffMs = Date.now() - Date.parse(lastHeartbeatAt);
  return diffMs >= 0 && diffMs <= 5 * 60 * 1000;
}

function formatIsoShort(iso: string | null): string {
  if (!iso) return 'لم يتصل بعد';
  return iso.replace('T', ' ').slice(0, 19);
}

interface DevicesViewProps {
  org: Organization;
  uid: string;
  userEmail: string;
  employees: Employee[];
  shifts: Shift[];
  devices: Device[];
  onReload: () => Promise<void>;
}

export const DevicesView: React.FC<DevicesViewProps> = ({
  org,
  uid,
  userEmail,
  employees,
  shifts,
  devices,
  onReload,
}) => {
  const { t, fmt } = useI18n();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Device | null>(null);
  const [form, setForm] = useState({
    name: '',
    brand: 'ZKTeco',
    model: '',
    serialNumber: '',
    ipAddress: '',
    port: 4370,
    location: '',
    protocol: 'zkteco_push_adms' as DeviceProtocol,
    notes: '',
  });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Device | null>(null);

  // Online bridge state
  const [bridgeLoading, setBridgeLoading] = useState(false);
  const [bridgeError, setBridgeError] = useState('');
  const [admsHost, setAdmsHost] = useState('');
  const [admsPort, setAdmsPort] = useState(443);
  const [admsHttps, setAdmsHttps] = useState(true);
  const [admsBaseUrl, setAdmsBaseUrl] = useState('');
  const [bridgePushUrl, setBridgePushUrl] = useState('');
  const [onlineMap, setOnlineMap] = useState<Record<string, OnlineDeviceStatus>>({});
  const [syncingSerial, setSyncingSerial] = useState<string | null>(null);
  const [tokenModal, setTokenModal] = useState<{
    device: Device;
    creds: RegisterOnlineDeviceResponse;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadBridgeStatus = useCallback(async () => {
    setBridgeLoading(true);
    setBridgeError('');
    try {
      const data = await fetchBridgeStatus(org.id);
      setAdmsHost(data.admsHost);
      setAdmsPort(data.admsPort);
      setAdmsHttps(data.admsHttps);
      setAdmsBaseUrl(data.admsBaseUrl);
      setBridgePushUrl(data.bridgePushUrl);
      const map: Record<string, OnlineDeviceStatus> = {};
      for (const s of data.devices) {
        map[s.serialNumber] = s;
      }
      setOnlineMap(map);
    } catch (err) {
      setBridgeError(formatReadableError(err));
    } finally {
      setBridgeLoading(false);
    }
  }, [org.id]);

  useEffect(() => {
    loadBridgeStatus();
  }, [loadBridgeStatus]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setError('تعذّر النسخ التلقائي — يرجى تحديد النص ونسخه يدويًا.');
    }
  };

  const openNew = () => {
    setEditing(null);
    setForm({
      name: '',
      brand: 'ZKTeco',
      model: '',
      serialNumber: '',
      ipAddress: '',
      port: 4370,
      location: '',
      protocol: 'zkteco_push_adms',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (d: Device) => {
    setEditing(d);
    setForm({
      name: d.name,
      brand: d.brand || 'ZKTeco',
      model: d.model,
      serialNumber: d.serialNumber,
      ipAddress: d.ipAddress || '',
      port: d.port || 4370,
      location: d.location || '',
      protocol: d.protocol,
      notes: d.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!editing && org.maxDevices < UNLIMITED_DEVICES && devices.length >= org.maxDevices) {
      setError(`وصلت إلى الحد الأقصى للأجهزة في باقتك (${org.maxDevices}).`);
      return;
    }

    const parsed = deviceSchema.safeParse({
      ...form,
      port: Number(form.port) || 4370,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'تحقق من بيانات الجهاز');
      return;
    }

    const integrationStatus: DeviceIntegrationStatus =
      parsed.data.protocol === 'file_import_only'
        ? 'file_import_only'
        : parsed.data.protocol === 'zkteco_tcp_bridge'
          ? 'agent_required'
          : 'pending_hardware_test';

    setBusy(true);
    try {
      await saveDevice(
        org.id,
        {
          ...parsed.data,
          integrationStatus,
          lastSyncAt: editing?.lastSyncAt || '',
          lastSyncSource: editing?.lastSyncSource || '',
        },
        editing?.id,
      );
      await onReload();
      await loadBridgeStatus();
      setModalOpen(false);
      setSuccess(editing ? 'تم تحديث بيانات الجهاز.' : 'تم تسجيل الجهاز بنجاح.');
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    setError('');
    try {
      await unregisterDeviceOnline({
        orgId: org.id,
        serialNumber: confirmDelete.serialNumber,
      }).catch(() => {});
      await deleteDevice(org.id, confirmDelete.id);
      await onReload();
      await loadBridgeStatus();
      setConfirmDelete(null);
      setSuccess('تم حذف الجهاز وإلغاء ربطه.');
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEnableOnline = async (device: Device) => {
    setError('');
    setSuccess('');
    setSyncingSerial(device.serialNumber);
    try {
      const creds = await registerDeviceOnline({
        orgId: org.id,
        deviceId: device.id,
        serialNumber: device.serialNumber,
        protocol: device.protocol,
      });
      await loadBridgeStatus();
      setTokenModal({ device, creds });
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setSyncingSerial(null);
    }
  };

  const handlePullAndCommit = async (device: Device) => {
    setError('');
    setSuccess('');
    setSyncingSerial(device.serialNumber);
    try {
      const pending = await pullOnlineQueue(org.id, device.serialNumber);
      if (pending.length === 0) {
        setSuccess(`لا توجد بصمات جديدة منتظرة من الجهاز "${device.name}" حاليًا.`);
        return;
      }
      const res = await commitOnlinePunchesToFirestore({
        orgId: org.id,
        uid,
        userEmail,
        device,
        punches: pending,
        employees,
        shifts,
      });
      if (res.ackKeys.length > 0) {
        await ackOnlineQueue(org.id, res.ackKeys);
      }
      await onReload();
      await loadBridgeStatus();
      setSuccess(
        `تم سحب وحفظ ${res.savedCount} بصمة جديدة وتحديث ${res.updatedRecords} سجل حضور` +
          (res.unmatchedCount > 0
            ? ` (بقيت ${res.unmatchedCount} بصمة غير مطابقة لمعرف موظف).`
            : '.'),
      );
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setSyncingSerial(null);
    }
  };

  return (
    <div className="min-w-0 max-w-full">
      <PageHeader
        title={t.pages.devicesTitle}
        subtitle={fmt(t.pages.devicesSubtitle, {
          used: devices.length,
          max: formatDeviceLimit(org.maxDevices),
        })}
        actions={
          <>
            <button
              type="button"
              onClick={loadBridgeStatus}
              disabled={bridgeLoading}
              className="inline-flex items-center gap-2 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-4 w-4 ${bridgeLoading ? 'animate-spin' : ''}`} />
              فحص حالة المزامنة
            </button>
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-2 app-radius-btn bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              إضافة جهاز بصمة
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {bridgeError && <ErrorBanner message={`خادم المزامنة: ${bridgeError}`} onDismiss={() => setBridgeError('')} />}
      {success && <SuccessBanner message={success} onDismiss={() => setSuccess('')} />}

      {/* Quick Online Setup Card */}
      <div className="mb-6 bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-4 sm:p-5 space-y-4 overflow-hidden min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Wifi className="h-5 w-5 text-emerald-600 shrink-0" />
          <h2 className="font-bold text-[var(--text-primary)] text-sm leading-snug">
            إعدادات الربط السريع لجهاز البصمة (أونلاين)
          </h2>
        </div>

        {admsHost && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 text-xs min-w-0">
            <div className="col-span-2 app-radius-btn bg-[var(--accent-soft)] border border-[var(--accent-border)] px-3 sm:px-3.5 py-2.5 flex items-center justify-between gap-2.5 min-w-0 overflow-hidden">
              <div className="min-w-0 flex-1">
                <div className="text-[var(--accent-text)] font-semibold mb-0.5">Server Address</div>
                <div
                  className="font-mono text-[var(--text-primary)] text-xs sm:text-sm font-bold break-all leading-snug"
                  dir="ltr"
                >
                  {admsHost}
                </div>
              </div>
              <button
                type="button"
                onClick={() => copyText('adms_host', admsHost)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] shrink-0 cursor-pointer font-semibold whitespace-nowrap"
              >
                {copiedKey === 'adms_host' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                نسخ
              </button>
            </div>
            <div className="app-radius-btn bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-3 sm:px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0 overflow-hidden">
              <div className="min-w-0">
                <div className="text-[var(--text-muted)] mb-0.5">Port</div>
                <div className="font-mono text-[var(--text-primary)] text-sm font-bold tabular-nums" dir="ltr">
                  {admsPort}
                </div>
              </div>
              <button
                type="button"
                onClick={() => copyText('adms_port', String(admsPort))}
                className="p-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                title="نسخ المنفذ"
              >
                {copiedKey === 'adms_port' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
            <div className="app-radius-btn bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-3 sm:px-3.5 py-2.5 min-w-0 overflow-hidden">
              <div className="text-[var(--text-muted)] mb-0.5">Domain / HTTPS</div>
              <div className="font-mono text-[var(--text-primary)] text-sm font-bold" dir="ltr">
                ON / {admsHttps ? 'ON' : 'OFF'}
              </div>
            </div>
          </div>
        )}

        <ol className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-[var(--text-secondary)]">
          <li><strong className="text-[var(--text-primary)]">1.</strong> أضف جهازك بـ الرقم التسلسلي (<span className="font-mono">SN</span>).</li>
          <li><strong className="text-[var(--text-primary)]">2.</strong> اضغط <strong>«تفعيل ربط ADMS»</strong>.</li>
          <li><strong className="text-[var(--text-primary)]">3.</strong> أدخل القيم بالأعلى في شاشة الجهاز (<span className="font-mono" dir="ltr">Cloud Server</span>).</li>
        </ol>

        {(admsBaseUrl || bridgePushUrl) && (
          <details className="pt-2 border-t border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] min-w-0">
            <summary className="cursor-pointer font-medium text-[var(--text-muted)] hover:text-[var(--text-secondary)] select-none">
              خيارات متقدمة (للأجهزة القديمة أو المطورين)
            </summary>
            <div className="mt-2.5 grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0">
              <div className="app-radius-btn bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-3 py-2 flex items-center justify-between gap-2 min-w-0 overflow-hidden">
                <div className="min-w-0 flex-1">
                  <div className="text-[var(--text-muted)] mb-0.5">ADMS URL</div>
                  <div className="font-mono text-[var(--text-primary)] break-all" dir="ltr">
                    {admsBaseUrl}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('adms_base', admsBaseUrl)}
                  className="p-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                  title="نسخ"
                >
                  {copiedKey === 'adms_base' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
              <div className="app-radius-btn bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-3 py-2 flex items-center justify-between gap-2 min-w-0 overflow-hidden">
                <div className="min-w-0 flex-1">
                  <div className="text-[var(--text-muted)] mb-0.5">Bridge API URL</div>
                  <div className="font-mono text-[var(--text-primary)] break-all" dir="ltr">
                    {bridgePushUrl}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('bridge_base', bridgePushUrl)}
                  className="p-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                  title="نسخ"
                >
                  {copiedKey === 'bridge_base' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          </details>
        )}
      </div>

      {devices.length === 0 ? (
        <EmptyState
          icon={<Cpu className="h-6 w-6" />}
          title="لا توجد أجهزة بصمة مسجّلة بعد"
          description="أضف موديل جهازك (مثل ZKTeco uFace 800 أو MB360) ورقمه التسلسلي لتوليد مفتاح الربط الأونلاين أو رابط ADMS أو أداة المزامنة المحلية."
          action={
            <button
              type="button"
              onClick={openNew}
              className="px-4 py-2 app-radius-btn bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              تسجيل أول جهاز
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {devices.map((device) => {
            const st = INTEGRATION_LABELS[device.integrationStatus];
            const online = onlineMap[device.serialNumber];
            const isLive = online ? isRecentlyOnline(online.lastHeartbeatAt) : false;
            const isBusyThis = syncingSerial === device.serialNumber;

            return (
              <div
                key={device.id}
                className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] app-radius-card p-5 flex flex-col justify-between min-w-0 overflow-hidden"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-[var(--text-primary)] truncate">{device.name}</h3>
                      <p className="mt-0.5 text-xs text-[var(--text-muted)] truncate">
                        {device.brand || 'ZKTeco'} · <span className="font-mono">{device.model}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(device)}
                        className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                        title="تعديل"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(device)}
                        className="p-1.5 app-radius-btn text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                        title="حذف"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-[var(--border-hairline)] space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">الرقم التسلسلي</span>
                      <span className="font-mono text-[var(--text-primary)]">{device.serialNumber}</span>
                    </div>
                    {device.location && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-muted)]">الموقع</span>
                        <span className="text-[var(--text-primary)]">{device.location}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">بروتوكول الربط</span>
                      <span className="text-[var(--text-primary)] text-left">{PROTOCOL_LABELS[device.protocol]}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">الحالة الفعلية</span>
                      <span
                        className={`font-semibold ${
                          isLive
                            ? 'text-[var(--accent-text)]'
                            : online
                              ? 'text-amber-700'
                              : st.textClass
                        }`}
                      >
                        {isLive
                          ? 'متصل أونلاين (تم استقبال إشارة)'
                          : online
                            ? 'مُفعّل — بانتظار إشارة من الجهاز'
                            : st.label}
                      </span>
                    </div>
                    {online && (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--text-muted)]">آخر إشارة / نبضة</span>
                          <span className="font-mono tabular-nums text-[var(--text-secondary)]" dir="ltr">
                            {formatIsoShort(online.lastHeartbeatAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--text-muted)]">بصمات بانتظار السحب</span>
                          <span className={`font-mono tabular-nums font-bold ${online.pendingCount > 0 ? 'text-[var(--accent-text)]' : 'text-[var(--text-secondary)]'}`}>
                            {online.pendingCount}
                          </span>
                        </div>
                      </>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                      <span className="text-[var(--text-muted)]">آخر حفظ في القاعدة</span>
                      <span className="font-mono tabular-nums text-[var(--text-secondary)]" dir="ltr">
                        {device.lastSyncAt || 'لم تتم مزامنة بعد'}
                      </span>
                    </div>
                    {device.lastSyncSource && (
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        المصدر: {device.lastSyncSource}
                      </div>
                    )}
                  </div>
                </div>

                {/* Real Online Actions */}
                <div className="mt-4 pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleEnableOnline(device)}
                    disabled={isBusyThis}
                    className="inline-flex items-center gap-1.5 app-radius-btn bg-[#0B1F3A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#112C52] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {device.protocol === 'zkteco_push_adms'
                      ? online
                        ? 'عرض / تجديد الربط'
                        : 'تفعيل ربط ADMS'
                      : online
                        ? 'تجديد مفتاح الجسر'
                        : 'توليد مفتاح الجسر'}
                  </button>

                  {online && (
                    <button
                      type="button"
                      onClick={() => handlePullAndCommit(device)}
                      disabled={isBusyThis}
                      className="inline-flex items-center gap-1.5 app-radius-btn bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isBusyThis ? 'animate-spin' : ''}`} />
                      سحب البصمات ({online.pendingCount})
                    </button>
                  )}

                  {device.protocol === 'zkteco_tcp_bridge' && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadLocalBridgeAgent(
                          device,
                          bridgePushUrl || `${window.location.origin}/api/bridge/push`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      تحميل أداة الربط المحلي
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* One-time Sync Token Modal */}
      <Modal
        open={!!tokenModal}
        title={tokenModal ? `إعدادات الربط الأونلاين — ${tokenModal.device.name}` : ''}
        onClose={() => setTokenModal(null)}
        maxWidthClass="max-w-xl"
      >
        {tokenModal && (
          <div className="space-y-4 text-sm">
            <div className="app-radius-btn bg-[var(--accent-soft)] border border-[var(--accent-border)] px-3.5 py-2.5 text-xs text-[var(--text-primary)] leading-relaxed">
              تم تفعيل الجهاز رقم <strong className="font-mono" dir="ltr">{tokenModal.creds.serialNumber}</strong> للاستقبال المباشر.
              {tokenModal.creds.allowSerialOnlyAdms
                ? ' يتحقق الخادم من الجهاز تلقائيًا عبر الرقم التسلسلي (SN) — لا تحتاج كتابة أي رابط طويل أو رمز سري داخل شاشة الجهاز.'
                : ' هذا الجهاز مضبوط على وضع الجسر المحلي (TCP 4370) ويتطلب استخدام مفتاح المزامنة السري داخل أداة الجسر.'}
            </div>

            {tokenModal.creds.allowSerialOnlyAdms && (
              <div className="app-radius-card border border-[var(--border-hairline)] overflow-hidden">
                <div className="bg-[#0B1F3A] text-white px-4 py-2.5 text-xs font-bold">
                  إعدادات شاشة جهاز ZKTeco: <span className="font-mono font-normal" dir="ltr">Comm. → Cloud Server Setting</span>
                </div>
                <div className="divide-y divide-[var(--border-hairline)] text-xs">
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--bg-surface)]">
                    <span className="text-[var(--text-secondary)] font-medium">Server Mode</span>
                    <span className="font-mono font-bold text-[var(--text-primary)]" dir="ltr">ADMS</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--bg-surface)]">
                    <span className="text-[var(--text-secondary)] font-medium">Enable Domain Name</span>
                    <span className="font-mono font-bold text-[var(--accent-text)]" dir="ltr">ON</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--accent-soft)] min-w-0">
                    <div className="min-w-0 flex-1">
                      <div className="text-[var(--text-primary)] font-semibold mb-0.5">Server Address (بدون https وبدون مسار)</div>
                      <div className="font-mono font-bold text-[var(--text-primary)] break-all" dir="ltr">
                        {tokenModal.creds.admsHost}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText('modal_host', tokenModal.creds.admsHost)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 app-radius-btn bg-[var(--accent)] text-white text-xs font-semibold cursor-pointer shrink-0"
                    >
                      {copiedKey === 'modal_host' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      نسخ
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--bg-surface)]">
                    <span className="text-[var(--text-secondary)] font-medium">Server Port</span>
                    <span className="font-mono font-bold text-[var(--text-primary)] tabular-nums" dir="ltr">{tokenModal.creds.admsPort}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--bg-surface)]">
                    <span className="text-[var(--text-secondary)] font-medium">Enable Proxy Server</span>
                    <span className="font-mono font-bold text-[var(--text-secondary)]" dir="ltr">OFF</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--bg-surface)]">
                    <span className="text-[var(--text-secondary)] font-medium">HTTPS (إن وُجد في الجهاز)</span>
                    <span className="font-mono font-bold text-[var(--text-primary)]" dir="ltr">{tokenModal.creds.admsHttps ? 'ON' : 'OFF'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--bg-subtle)] min-w-0">
                    <span className="text-[var(--text-secondary)] font-medium shrink-0">Serial Number</span>
                    <span className="font-mono font-bold text-[var(--text-primary)] break-all text-left" dir="ltr">{tokenModal.creds.serialNumber}</span>
                  </div>
                </div>
              </div>
            )}

            <p className="text-xs text-[var(--text-secondary)] leading-relaxed break-words">
              اكتب <strong className="font-mono break-all" dir="ltr">{tokenModal.creds.admsHost}</strong> في خانة <strong>Server Address</strong> داخل جهاز البصمة بدون <span className="font-mono" dir="ltr">https://</span> وبدون <span className="font-mono" dir="ltr">/</span>.
            </p>

            <details className="app-radius-btn border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 px-3.5 py-2.5 min-w-0">
              <summary className="text-xs font-semibold text-[var(--text-secondary)] cursor-pointer select-none">
                الإعدادات المتقدمة (أداة الجسر المحلي TCP 4370 / Webhook مختصر / المفتاح السري)
              </summary>
              <div className="mt-3 space-y-3 min-w-0">
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                    مفتاح المزامنة السري (لأداة الجسر المحلي فقط — يُعرض مرة واحدة)
                  </label>
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      readOnly
                      dir="ltr"
                      value={tokenModal.creds.syncToken}
                      className="flex-1 min-w-0 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-mono text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => copyText('modal_token', tokenModal.creds.syncToken)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 app-radius-btn bg-[#0B1F3A] text-white text-xs font-medium cursor-pointer shrink-0"
                    >
                      {copiedKey === 'modal_token' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      نسخ
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                    مسار Webhook المختصر (للتكاملات البرمجية المخصصة)
                  </label>
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      readOnly
                      dir="ltr"
                      value={tokenModal.creds.shortUrl}
                      className="flex-1 min-w-0 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-mono text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => copyText('modal_short_url', tokenModal.creds.shortUrl)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] text-xs font-medium hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
                    >
                      {copiedKey === 'modal_short_url' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      نسخ
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                    رابط ZKTeco ADMS المباشر (تلقائي عبر الجهاز)
                  </label>
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      readOnly
                      dir="ltr"
                      value={tokenModal.creds.admsUrl}
                      className="flex-1 min-w-0 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-mono text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => copyText('modal_adms', tokenModal.creds.admsUrl)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] text-xs font-medium hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
                    >
                      {copiedKey === 'modal_adms' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      نسخ
                    </button>
                  </div>
                </div>
              </div>
            </details>

            <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadLocalBridgeAgent(tokenModal.device, tokenModal.creds.bridgePushUrl)
                }
                className="inline-flex items-center gap-1.5 app-radius-btn border border-emerald-600/40 bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-text)] hover:bg-emerald-100 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                تحميل أداة الجسر المحلي (.mjs)
              </button>
              <button
                type="button"
                onClick={() => setTokenModal(null)}
                className="px-4 py-2 app-radius-btn bg-[#0B1F3A] text-white text-xs font-medium cursor-pointer"
              >
                تم الحفظ
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add / Edit Device Modal */}
      <Modal
        open={modalOpen}
        title={editing ? 'تعديل جهاز البصمة' : 'تسجيل جهاز بصمة جديد'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">اسم الجهاز *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="مثال: جهاز المدخل الرئيسي"
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">الموديل *</label>
              <input
                type="text"
                required
                dir="ltr"
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
                placeholder="ZKTeco MB360"
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">الرقم التسلسلي (إنجليزي) *</label>
              <input
                type="text"
                required
                dir="ltr"
                value={form.serialNumber}
                onChange={(e) => setForm({ ...form, serialNumber: e.target.value })}
                placeholder="CKPG223960012"
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">الموقع / الفرع</label>
              <input
                type="text"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder="الفرع الرئيسي - البوابة أ"
                className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">طريقة الربط</label>
            <select
              value={form.protocol}
              onChange={(e) => setForm({ ...form, protocol: e.target.value as DeviceProtocol })}
              className="w-full app-radius-btn border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm"
            >
              <option value="zkteco_push_adms">ربط أونلاين مباشر — ZKTeco Push / ADMS</option>
              <option value="zkteco_tcp_bridge">ربط أونلاين عبر وكيل محلي — TCP 4370 (لأجهزة LAN)</option>
              <option value="file_import_only">استيراد ملفات فقط (USB / attlog.dat / CSV)</option>
            </select>
          </div>

          {form.protocol === 'zkteco_push_adms' && (
            <div className="app-radius-btn bg-[var(--accent-soft)] border border-[var(--accent-border)] px-3.5 py-3 text-xs text-[var(--text-primary)] leading-relaxed space-y-1.5">
              <div className="font-bold">ربط أونلاين مباشر — لا تحتاج IP داخلي</div>
              <p>
                يتصل جهاز ZKTeco بالسحابة تلقائيًا عبر الإنترنت باستخدام <strong>الرقم التسلسلي (SN)</strong> فقط. بعد الحفظ اضغط <strong>«تفعيل ربط ADMS»</strong> لتفعيل الاستقبال وعرض إعدادات شاشة الجهاز.
              </p>
              {admsHost && (
                <div className="pt-1 font-mono text-[11px] text-[#0B1F3A] break-all" dir="ltr">
                  Server: <strong>{admsHost}</strong> · Port: <strong>{admsPort}</strong> · Domain: <strong>ON</strong>
                </div>
              )}
            </div>
          )}

          {form.protocol === 'zkteco_tcp_bridge' && (
            <div className="grid sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">عنوان IP الداخلي للجهاز</label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.ipAddress}
                  onChange={(e) => setForm({ ...form, ipAddress: e.target.value })}
                  placeholder="192.168.1.201"
                  className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">المنفذ</label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={form.port}
                  onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                  className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-[var(--text-primary)] mb-1">ملاحظات</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full app-radius-btn border border-[var(--border-strong)] px-3 py-2 text-sm"
            />
          </div>

          <div className="pt-3 flex justify-end gap-2.5 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 app-radius-btn border border-[var(--border-strong)] text-sm text-[var(--text-secondary)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 app-radius-btn bg-[var(--accent)] text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'جارٍ الحفظ...' : 'حفظ الجهاز'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={!!confirmDelete}
        title="حذف الجهاز"
        message={`هل أنت متأكد من حذف "${confirmDelete?.name}" وإلغاء مفتاح المزامنة الخاص به؟`}
        busy={busy}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
};
