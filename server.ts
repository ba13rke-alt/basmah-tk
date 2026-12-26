import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import dotenv from 'dotenv';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ROOT_DIR = path.resolve(import.meta.dirname);
const MAX_QUEUE_PER_DEVICE = 5000;
const SERIAL_REGEX = /^[a-zA-Z0-9_-]{1,80}$/;
const ORG_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SHORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SHORT_CODE_LENGTH = 8;
const SHORT_CODE_REGEX = /^[A-HJ-NP-Z2-9]{8}$/;
const SHORT_AUTH_WINDOW_MS = 60_000;
const SHORT_AUTH_MAX_FAILS = 20;

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): { projectId: string; databaseId: string } {
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    return {
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId : '',
      databaseId:
        typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()
          ? parsed.firestoreDatabaseId.trim()
          : '(default)',
    };
  } catch {
    return {
      projectId: process.env.GOOGLE_CLOUD_PROJECT || '',
      databaseId: '(default)',
    };
  }
}

const fbConfig = loadFirebaseConfig();
const projectId = fbConfig.projectId;
const firestoreDatabaseId = fbConfig.databaseId;
const adminApp = projectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId })
  : null;

interface QueuedPunch {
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

interface RegisteredDevice {
  orgId: string;
  ownerUid: string;
  deviceId: string;
  serialNumber: string;
  protocol: 'zkteco_push_adms' | 'zkteco_tcp_bridge' | 'file_import_only';
  allowSerialOnlyAdms: boolean;
  tokenHash: string;
  shortCodeHash: string;
  createdAt: string;
  lastHeartbeatAt: string | null;
  lastPushAt: string | null;
  totalReceived: number;
  seenKeys: Set<string>;
  queue: QueuedPunch[];
}

// Keyed by `${serialNumber}` (unique physical device serial)
const devicesBySerial = new Map<string, RegisteredDevice>();
// Keyed by SHA-256 hash of uppercased 8-char short code (never stores raw code)
const devicesByShortHash = new Map<string, RegisteredDevice>();
// Per-IP failed attempt tracker for unauthenticated device endpoints (/z/* and /iclock/*)
const shortAuthFailures = new Map<string, { count: number; resetAt: number }>();

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function generateUniqueShortCode(): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const bytes = crypto.randomBytes(SHORT_CODE_LENGTH);
    let code = '';
    for (let i = 0; i < SHORT_CODE_LENGTH; i += 1) {
      code += SHORT_CODE_ALPHABET[bytes[i] % SHORT_CODE_ALPHABET.length];
    }
    if (!devicesByShortHash.has(sha256(code))) {
      return code;
    }
  }
  throw new Error('تعذر توليد رمز قصير فريد، حاول مجددًا.');
}

function isShortAuthRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = shortAuthFailures.get(ip);
  if (!entry || now >= entry.resetAt) return false;
  return entry.count >= SHORT_AUTH_MAX_FAILS;
}

function recordShortAuthFailure(ip: string): void {
  const now = Date.now();
  if (shortAuthFailures.size > 2000) {
    for (const [k, v] of shortAuthFailures.entries()) {
      if (now >= v.resetAt) shortAuthFailures.delete(k);
    }
  }
  const entry = shortAuthFailures.get(ip);
  if (!entry || now >= entry.resetAt) {
    shortAuthFailures.set(ip, { count: 1, resetAt: now + SHORT_AUTH_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function verifyShortCodeRequest(rawCode: string, ip: string): { reg: RegisteredDevice | null; limited: boolean } {
  if (isShortAuthRateLimited(ip)) {
    return { reg: null, limited: true };
  }
  const code = rawCode.trim().toUpperCase();
  if (!SHORT_CODE_REGEX.test(code)) {
    recordShortAuthFailure(ip);
    return { reg: null, limited: false };
  }
  const incomingHash = sha256(code);
  const reg = devicesByShortHash.get(incomingHash);
  if (!reg || !safeEqualHex(incomingHash, reg.shortCodeHash)) {
    recordShortAuthFailure(ip);
    return { reg: null, limited: false };
  }
  return { reg, limited: false };
}

const DEFAULT_PUBLIC_URL = 'https://basamah-tk.ai.studio';
const PREVIEW_HOST_REGEX = /^ais-(?:dev|pre)-[^.]+\.[^/]+$/i;

function getBaseUrl(req: Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const reqHost = (req.headers['x-forwarded-host'] as string) || req.headers.host || `localhost:${PORT}`;
  const candidate = process.env.APP_URL
    ? process.env.APP_URL.replace(/\/+$/, '')
    : `${proto}://${reqHost}`;

  try {
    const parsed = new URL(candidate);
    if (PREVIEW_HOST_REGEX.test(parsed.hostname)) {
      return DEFAULT_PUBLIC_URL;
    }
    return candidate;
  } catch {
    return DEFAULT_PUBLIC_URL;
  }
}

function getServerEndpointInfo(req: Request): { baseUrl: string; host: string; port: number; https: boolean } {
  const baseUrl = getBaseUrl(req);
  try {
    const parsed = new URL(baseUrl);
    const https = parsed.protocol === 'https:';
    const port = parsed.port ? Number(parsed.port) : https ? 443 : 80;
    return { baseUrl, host: parsed.hostname, port, https };
  } catch {
    return { baseUrl, host: req.hostname || 'localhost', port: PORT, https: false };
  }
}

function normalizePunchDateTime(raw: string): { localDateTime: string; localDate: string; punchTime: string } | null {
  const clean = raw.trim().replace('T', ' ');
  const m = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const yyyy = m[1];
  const mo = m[2].padStart(2, '0');
  const dd = m[3].padStart(2, '0');
  const hh = m[4].padStart(2, '0');
  const mm = m[5];
  const ss = (m[6] || '00').padStart(2, '0');
  if (Number(mo) < 1 || Number(mo) > 12 || Number(dd) < 1 || Number(dd) > 31 || Number(hh) > 23 || Number(mm) > 59 || Number(ss) > 59) {
    return null;
  }
  const localDate = `${yyyy}-${mo}-${dd}`;
  const punchTime = `${hh}:${mm}:${ss}`;
  return { localDateTime: `${localDate} ${punchTime}`, localDate, punchTime };
}

function mapState(raw?: string): 'check_in' | 'check_out' | 'auto' {
  if (!raw) return 'auto';
  const s = raw.trim().toLowerCase();
  if (s === '0' || s === 'in' || s === 'check_in') return 'check_in';
  if (s === '1' || s === 'out' || s === 'check_out') return 'check_out';
  return 'auto';
}

function enqueuePunch(
  reg: RegisteredDevice,
  deviceUserId: string,
  rawDateTime: string,
  rawState: string | undefined,
  sourceProtocol: 'adms_push' | 'tcp_bridge',
): boolean {
  const cleanUser = deviceUserId.trim().slice(0, 40);
  if (!cleanUser) return false;
  const dt = normalizePunchDateTime(rawDateTime);
  if (!dt) return false;

  const key = `${reg.serialNumber}_${cleanUser}_${dt.localDateTime.replace(/[^0-9]/g, '')}`;
  if (reg.seenKeys.has(key)) return false;

  if (reg.queue.length >= MAX_QUEUE_PER_DEVICE) {
    const dropped = reg.queue.shift();
    if (dropped) reg.seenKeys.delete(dropped.key);
  }

  reg.seenKeys.add(key);
  reg.queue.push({
    key,
    orgId: reg.orgId,
    deviceSerial: reg.serialNumber,
    deviceUserId: cleanUser,
    localDateTime: dt.localDateTime,
    localDate: dt.localDate,
    punchTime: dt.punchTime,
    punchType: mapState(rawState),
    sourceProtocol,
    receivedAt: new Date().toISOString(),
  });
  reg.totalReceived += 1;
  return true;
}

function verifyDeviceRequest(serial: string, token: string): RegisteredDevice | null {
  if (!SERIAL_REGEX.test(serial) || !token || token.length < 16 || token.length > 200) {
    return null;
  }
  const reg = devicesBySerial.get(serial);
  if (!reg) return null;
  const incomingHash = sha256(token.trim());
  if (!safeEqualHex(incomingHash, reg.tokenHash)) return null;
  return reg;
}

/**
 * Real ZKTeco ADMS hardware cannot send custom Bearer tokens or query tokens.
 * When a device is explicitly activated in `zkteco_push_adms` mode by its owner,
 * authenticate it by its pre-registered Serial Number (`SN`) with IP rate limiting
 * on failed lookups. If a caller *does* supply a token, always verify it strictly.
 */
function resolveAdmsDevice(req: Request, res: Response): RegisteredDevice | null {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (isShortAuthRateLimited(ip)) {
    res.status(429).type('text/plain').send('TOO_MANY_REQUESTS');
    return null;
  }
  const sn = typeof req.query.SN === 'string' ? req.query.SN.trim() : '';
  const token = extractDeviceToken(req);

  if (!SERIAL_REGEX.test(sn)) {
    recordShortAuthFailure(ip);
    res.status(401).type('text/plain').send('UNAUTHORIZED');
    return null;
  }

  if (token) {
    const verified = verifyDeviceRequest(sn, token);
    if (!verified) {
      recordShortAuthFailure(ip);
      res.status(401).type('text/plain').send('UNAUTHORIZED');
      return null;
    }
    return verified;
  }

  const reg = devicesBySerial.get(sn);
  if (!reg || !reg.allowSerialOnlyAdms) {
    recordShortAuthFailure(ip);
    res.status(401).type('text/plain').send('UNAUTHORIZED');
    return null;
  }
  return reg;
}

function extractDeviceToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const headerToken = req.headers['x-device-token'];
  if (typeof headerToken === 'string') return headerToken.trim();
  const queryToken = req.query.token;
  if (typeof queryToken === 'string') return queryToken.trim();
  return '';
}

interface AuthedRequest extends Request {
  user?: DecodedIdToken;
  idToken?: string;
}

async function requireFirebaseUser(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!adminApp) {
    res.status(503).json({ error: 'لم يتم تهيئة معرّف مشروع Firebase للتحقق من الجلسة.' });
    return;
  }
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولًا.' });
    return;
  }
  const idToken = header.slice(7).trim();
  try {
    // IAM-free Firebase ID token signature & expiry verification
    const decoded = await getAuth(adminApp).verifyIdToken(idToken);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'يجب أن يكون البريد الإلكتروني موثّقًا لتنفيذ هذه العملية.' });
      return;
    }
    req.user = decoded;
    req.idToken = idToken;
    next();
  } catch {
    res.status(401).json({ error: 'انتهت صلاحية جلسة الدخول أو الرمز غير صالح.' });
  }
}

type OrgRole = 'owner' | 'hr_admin' | 'viewer' | 'employee';

/**
 * Verifies the caller's active membership and role inside `orgId` by querying the
 * Firestore REST API with the caller's own Firebase ID token (zero server IAM needed;
 * Firestore evaluates `firestore.rules` strictly for the caller).
 */
async function verifyOrgRoleViaFirestore(
  req: AuthedRequest,
  orgId: string,
  allowedRoles: readonly OrgRole[],
): Promise<{ ok: boolean; status?: number; error?: string; role?: string }> {
  if (!projectId || !req.user?.uid || !req.idToken || !ORG_ID_REGEX.test(orgId)) {
    return { ok: false, status: 403, error: 'غير مصرح بالوصول إلى هذه المؤسسة.' };
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId,
  )}/databases/${encodeURIComponent(
    firestoreDatabaseId,
  )}/documents/organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(
    req.user.uid,
  )}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${req.idToken}` },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (resp.status === 403 || resp.status === 404) {
      return { ok: false, status: 403, error: 'لست عضوًا فعّالًا في هذه المؤسسة.' };
    }
    if (!resp.ok) {
      return { ok: false, status: 503, error: 'تعذر التحقق من صلاحيات العضوية مؤقتًا.' };
    }
    const doc = (await resp.json()) as {
      fields?: {
        status?: { stringValue?: string };
        role?: { stringValue?: string };
      };
    };
    const memberStatus = doc?.fields?.status?.stringValue || '';
    const memberRole = doc?.fields?.role?.stringValue || '';
    if (memberStatus !== 'active' || !allowedRoles.includes(memberRole as OrgRole)) {
      return { ok: false, status: 403, error: 'لا تملك الصلاحية الكافية لتنفيذ هذه العملية داخل المؤسسة.' };
    }
    return { ok: true, role: memberRole };
  } catch {
    return { ok: false, status: 503, error: 'تعذر الاتصال بخدمة التحقق من الصلاحيات مؤقتًا.' };
  }
}

const API_RATE_WINDOW_MS = 60_000;
const API_RATE_MAX_PER_IP = 120;
const apiRateByIp = new Map<string, { count: number; resetAt: number }>();

function apiRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  if (apiRateByIp.size > 4000) {
    for (const [k, v] of apiRateByIp.entries()) {
      if (now >= v.resetAt) apiRateByIp.delete(k);
    }
  }
  const entry = apiRateByIp.get(ip);
  if (!entry || now >= entry.resetAt) {
    apiRateByIp.set(ip, { count: 1, resetAt: now + API_RATE_WINDOW_MS });
    next();
    return;
  }
  if (entry.count >= API_RATE_MAX_PER_IP) {
    res.status(429).json({ error: 'تم تجاوز الحد المسموح للطلبات. حاول بعد قليل.' });
    return;
  }
  entry.count += 1;
  next();
}

const BLOCKED_STATIC_PATHS = new Set([
  '/server.ts',
  '/firestore.rules',
  '/firestore.rules.test.ts',
  '/security_spec.md',
  '/firebase-applet-config.json',
  '/firebase-blueprint.json',
  '/package.json',
  '/bun.lock',
  '/tsconfig.json',
  '/eslint.config.mjs',
  '/vite.config.ts',
  '/.env',
  '/.env.example',
  '/.gitignore',
]);

function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security response headers (keeps iframe embedding compatible and allows self geolocation)
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), payment=(), geolocation=(self)');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
  if (IS_PROD || proto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Enforce HTTPS in production for browser requests (legacy ZKTeco /iclock and /z hardware may use plain HTTP)
app.use((req: Request, res: Response, next: NextFunction) => {
  if (
    IS_PROD &&
    req.method === 'GET' &&
    String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'http' &&
    !req.path.startsWith('/iclock') &&
    !req.path.startsWith('/z/')
  ) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
      res.redirect(301, `https://${host}${req.originalUrl}`);
      return;
    }
  }
  next();
});

// Block direct HTTP access to sensitive server files, config files, and hidden directories
app.use((req: Request, res: Response, next: NextFunction) => {
  let reqPath = '';
  try {
    reqPath = decodeURIComponent(req.path || '').toLowerCase();
  } catch {
    res.status(400).type('text/plain').send('BAD_REQUEST');
    return;
  }
  // Allow Vite dev middleware to serve public Firebase web config when imported as an ES module
  if (
    !IS_PROD &&
    reqPath === '/firebase-applet-config.json' &&
    Object.prototype.hasOwnProperty.call(req.query, 'import')
  ) {
    next();
    return;
  }
  if (
    BLOCKED_STATIC_PATHS.has(reqPath) ||
    reqPath.startsWith('/.data') ||
    reqPath.startsWith('/.env') ||
    reqPath.startsWith('/.git') ||
    reqPath.startsWith('/.aistudio') ||
    reqPath.startsWith('/scripts/')
  ) {
    res.status(404).type('text/plain').send('NOT_FOUND');
    return;
  }
  next();
});

app.use('/api', apiRateLimiter, express.json({ limit: '512kb' }));
app.use(
  '/iclock',
  express.text({ type: ['text/plain', 'application/octet-stream', '*/*'], limit: '1mb' }),
);
app.use(
  '/z',
  express.text({ type: ['text/plain', 'application/octet-stream', '*/*'], limit: '1mb' }),
);

// Shared ADMS response helpers reused by both /iclock/* and short /z/:code/* routes
function sendAdmsOptions(res: Response, reg: RegisteredDevice): void {
  reg.lastHeartbeatAt = new Date().toISOString();
  const options = [
    `GET OPTION FROM: ${reg.serialNumber}`,
    'Stamp=9999',
    'OpStamp=9999',
    'ErrorDelay=60',
    'Delay=30',
    'ResLogDay=18250',
    'ResLogDelCount=10000',
    'ResLogCount=50000',
    'TransTimes=00:00;14:05',
    'TransInterval=1',
    'TransFlag=TransData AttLog',
    'Realtime=1',
    'Encrypt=0',
  ].join('\n');
  res.status(200).type('text/plain').send(options);
}

function processAdmsPushBody(req: Request, res: Response, reg: RegisteredDevice): void {
  const table = typeof req.query.table === 'string' ? req.query.table.toUpperCase() : '';
  const nowIso = new Date().toISOString();
  reg.lastHeartbeatAt = nowIso;

  if (table && table !== 'ATTLOG') {
    res.status(200).type('text/plain').send('OK');
    return;
  }

  const rawBody = typeof req.body === 'string' ? req.body : '';
  const lines = rawBody.split(/\r?\n/);
  let accepted = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.includes('\t') ? line.split('\t') : line.split(/\s+/);
    if (parts.length < 2) continue;

    let userId = '';
    let dtStr = '';
    let stateStr: string | undefined;

    if (!line.includes('\t') && parts.length >= 3 && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(parts[1])) {
      // Space-separated format: PIN YYYY-MM-DD HH:MM:SS Status Verify
      userId = parts[0];
      dtStr = `${parts[1]} ${parts[2]}`;
      stateStr = parts[3];
    } else {
      // Standard ZKTeco ADMS TSV ATTLOG: PIN \t YYYY-MM-DD HH:MM:SS \t Status \t Verify \t WorkCode
      userId = parts[0];
      dtStr = parts[1];
      stateStr = parts[2];
    }

    if (enqueuePunch(reg, userId, dtStr, stateStr, 'adms_push')) {
      accepted += 1;
    }
  }

  if (accepted > 0) {
    reg.lastPushAt = nowIso;
  }

  res.status(200).type('text/plain').send(`OK: ${accepted}`);
}

function resolveShortDevice(req: Request, res: Response): RegisteredDevice | null {
  const rawCode = typeof req.params.code === 'string' ? req.params.code : '';
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const { reg, limited } = verifyShortCodeRequest(rawCode, ip);
  if (limited) {
    res.status(429).type('text/plain').send('TOO_MANY_REQUESTS');
    return null;
  }
  if (!reg) {
    res.status(401).type('text/plain').send('UNAUTHORIZED');
    return null;
  }
  return reg;
}

// ---------- 1a. Ultra-Short ZKTeco ADMS Endpoints (/z/:code) ----------
app.get('/z/:code', (req: Request, res: Response) => {
  const reg = resolveShortDevice(req, res);
  if (!reg) return;
  sendAdmsOptions(res, reg);
});

app.post('/z/:code', (req: Request, res: Response) => {
  const reg = resolveShortDevice(req, res);
  if (!reg) return;
  processAdmsPushBody(req, res, reg);
});

app.get('/z/:code/iclock/cdata', (req: Request, res: Response) => {
  const reg = resolveShortDevice(req, res);
  if (!reg) return;
  sendAdmsOptions(res, reg);
});

app.post('/z/:code/iclock/cdata', (req: Request, res: Response) => {
  const reg = resolveShortDevice(req, res);
  if (!reg) return;
  processAdmsPushBody(req, res, reg);
});

app.get('/z/:code/iclock/getrequest', (req: Request, res: Response) => {
  const reg = resolveShortDevice(req, res);
  if (!reg) return;
  reg.lastHeartbeatAt = new Date().toISOString();
  res.status(200).type('text/plain').send('OK');
});

// Catch-all 404/401 on /z/* so unknown short paths never fall through to SPA HTML
app.use('/z', (_req: Request, res: Response) => {
  res.status(404).type('text/plain').send('NOT_FOUND');
});

// ---------- 1b. Classic ZKTeco ADMS / Cloud Push Protocol Endpoints ----------
app.get('/iclock/cdata', (req: Request, res: Response) => {
  const reg = resolveAdmsDevice(req, res);
  if (!reg) return;
  sendAdmsOptions(res, reg);
});

app.post('/iclock/cdata', (req: Request, res: Response) => {
  const reg = resolveAdmsDevice(req, res);
  if (!reg) return;
  processAdmsPushBody(req, res, reg);
});

app.get('/iclock/getrequest', (req: Request, res: Response) => {
  const reg = resolveAdmsDevice(req, res);
  if (!reg) return;
  reg.lastHeartbeatAt = new Date().toISOString();
  res.status(200).type('text/plain').send('OK');
});

app.post('/iclock/devicecmd', (req: Request, res: Response) => {
  const reg = resolveAdmsDevice(req, res);
  if (!reg) return;
  reg.lastHeartbeatAt = new Date().toISOString();
  res.status(200).type('text/plain').send('OK');
});

app.get('/iclock/ping', (req: Request, res: Response) => {
  const reg = resolveAdmsDevice(req, res);
  if (!reg) return;
  reg.lastHeartbeatAt = new Date().toISOString();
  res.status(200).type('text/plain').send('OK');
});

app.post('/iclock/registry', (req: Request, res: Response) => {
  const reg = resolveAdmsDevice(req, res);
  if (!reg) return;
  reg.lastHeartbeatAt = new Date().toISOString();
  const registryCode = reg.shortCodeHash.slice(0, 10).toUpperCase();
  res.status(200).type('text/plain').send(`RegistryCode=${registryCode}`);
});

// Prevent unknown /iclock/* paths from returning SPA HTML
app.use('/iclock', (_req: Request, res: Response) => {
  res.status(404).type('text/plain').send('NOT_FOUND');
});

// ---------- 2. Local LAN TCP Bridge Agent Push Endpoint ----------
app.post('/api/bridge/push', (req: Request, res: Response) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (isShortAuthRateLimited(ip)) {
    res.status(429).json({ error: 'محاولات فاشلة كثيرة، حاول لاحقًا.' });
    return;
  }
  const body = req.body as {
    serialNumber?: unknown;
    punches?: unknown;
  };
  const sn = typeof body?.serialNumber === 'string' ? body.serialNumber.trim() : '';
  const token = extractDeviceToken(req);
  const reg = verifyDeviceRequest(sn, token);
  if (!reg) {
    recordShortAuthFailure(ip);
    res.status(401).json({ error: 'بيانات اعتماد الجهاز غير صالحة أو الجهاز غير مسجل للمزامنة.' });
    return;
  }

  const nowIso = new Date().toISOString();
  reg.lastHeartbeatAt = nowIso;

  const punches = Array.isArray(body.punches) ? body.punches : [];
  if (punches.length > 500) {
    res.status(400).json({ error: 'الحد الأقصى للدفعة الواحدة هو 500 بصمة.' });
    return;
  }

  let accepted = 0;
  let skipped = 0;

  for (const item of punches) {
    if (!item || typeof item !== 'object') {
      skipped += 1;
      continue;
    }
    const row = item as { deviceUserId?: unknown; localDateTime?: unknown; punchType?: unknown };
    if (typeof row.deviceUserId !== 'string' || typeof row.localDateTime !== 'string') {
      skipped += 1;
      continue;
    }
    const rawType = typeof row.punchType === 'string' ? row.punchType : undefined;
    if (enqueuePunch(reg, row.deviceUserId, row.localDateTime, rawType, 'tcp_bridge')) {
      accepted += 1;
    } else {
      skipped += 1;
    }
  }

  if (accepted > 0) {
    reg.lastPushAt = nowIso;
  }

  res.status(200).json({
    ok: true,
    accepted,
    skipped,
    pendingCount: reg.queue.length,
    serverTime: nowIso,
  });
});

// ---------- 3. Authenticated Management APIs (Firebase ID Token Required) ----------
app.get('/api/bridge/status', requireFirebaseUser, async (req: AuthedRequest, res: Response) => {
  const orgId = typeof req.query.orgId === 'string' ? req.query.orgId.trim() : '';
  if (!ORG_ID_REGEX.test(orgId)) {
    res.status(400).json({ error: 'معرف المؤسسة غير صالح.' });
    return;
  }
  const memberCheck = await verifyOrgRoleViaFirestore(req, orgId, ['owner', 'hr_admin', 'viewer']);
  if (!memberCheck.ok) {
    res.status(memberCheck.status || 403).json({ error: memberCheck.error });
    return;
  }
  const endpoint = getServerEndpointInfo(req);
  const statuses: Array<{
    deviceId: string;
    serialNumber: string;
    registered: boolean;
    allowSerialOnlyAdms: boolean;
    lastHeartbeatAt: string | null;
    lastPushAt: string | null;
    pendingCount: number;
    totalReceived: number;
    createdAt: string;
  }> = [];

  for (const reg of devicesBySerial.values()) {
    if (reg.orgId === orgId && reg.ownerUid === req.user!.uid) {
      statuses.push({
        deviceId: reg.deviceId,
        serialNumber: reg.serialNumber,
        registered: true,
        allowSerialOnlyAdms: reg.allowSerialOnlyAdms,
        lastHeartbeatAt: reg.lastHeartbeatAt,
        lastPushAt: reg.lastPushAt,
        pendingCount: reg.queue.length,
        totalReceived: reg.totalReceived,
        createdAt: reg.createdAt,
      });
    }
  }

  res.json({
    admsHost: endpoint.host,
    admsPort: endpoint.port,
    admsHttps: endpoint.https,
    admsBaseUrl: `${endpoint.baseUrl}/iclock/cdata`,
    bridgePushUrl: `${endpoint.baseUrl}/api/bridge/push`,
    devices: statuses,
    note: 'البصمات الواردة تُحفظ مؤقتًا في خادم المزامنة حتى يتم سحبها واعتمادها داخل Firestore من لوحة الأجهزة.',
  });
});

app.post('/api/bridge/devices/register', requireFirebaseUser, async (req: AuthedRequest, res: Response) => {
  const body = req.body as {
    orgId?: unknown;
    deviceId?: unknown;
    serialNumber?: unknown;
    protocol?: unknown;
  };
  const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
  const deviceId = typeof body?.deviceId === 'string' ? body.deviceId.trim() : '';
  const serialNumber = typeof body?.serialNumber === 'string' ? body.serialNumber.trim() : '';
  const rawProtocol = typeof body?.protocol === 'string' ? body.protocol.trim() : 'zkteco_push_adms';
  const protocol: RegisteredDevice['protocol'] =
    rawProtocol === 'zkteco_tcp_bridge' || rawProtocol === 'file_import_only'
      ? rawProtocol
      : 'zkteco_push_adms';
  const allowSerialOnlyAdms = protocol === 'zkteco_push_adms';

  if (!ORG_ID_REGEX.test(orgId) || !ORG_ID_REGEX.test(deviceId) || !SERIAL_REGEX.test(serialNumber)) {
    res.status(400).json({ error: 'تحقق من معرف المؤسسة والجهاز والرقم التسلسلي.' });
    return;
  }
  const memberCheck = await verifyOrgRoleViaFirestore(req, orgId, ['owner', 'hr_admin']);
  if (!memberCheck.ok) {
    res.status(memberCheck.status || 403).json({ error: memberCheck.error });
    return;
  }

  const existing = devicesBySerial.get(serialNumber);
  if (existing && (existing.ownerUid !== req.user!.uid || existing.orgId !== orgId)) {
    res.status(409).json({ error: 'الرقم التسلسلي مسجل بالفعل لمستخدم أو مؤسسة أخرى على خادم المزامنة.' });
    return;
  }

  if (existing?.shortCodeHash) {
    devicesByShortHash.delete(existing.shortCodeHash);
  }

  const rawToken = crypto.randomBytes(24).toString('hex');
  const shortCode = generateUniqueShortCode();
  const shortCodeHash = sha256(shortCode);
  const nowIso = new Date().toISOString();

  const record: RegisteredDevice = {
    orgId,
    ownerUid: req.user!.uid,
    deviceId,
    serialNumber,
    protocol,
    allowSerialOnlyAdms,
    tokenHash: sha256(rawToken),
    shortCodeHash,
    createdAt: existing?.createdAt || nowIso,
    lastHeartbeatAt: existing?.lastHeartbeatAt || null,
    lastPushAt: existing?.lastPushAt || null,
    totalReceived: existing?.totalReceived || 0,
    seenKeys: existing?.seenKeys || new Set<string>(),
    queue: existing?.queue || [],
  };

  devicesBySerial.set(serialNumber, record);
  devicesByShortHash.set(shortCodeHash, record);

  const endpoint = getServerEndpointInfo(req);
  const shortPath = `/z/${shortCode}`;
  res.status(200).json({
    serialNumber,
    allowSerialOnlyAdms,
    admsHost: endpoint.host,
    admsPort: endpoint.port,
    admsHttps: endpoint.https,
    shortCode,
    shortPath,
    shortUrl: `${endpoint.baseUrl}${shortPath}`,
    syncToken: rawToken,
    admsUrl: `${endpoint.baseUrl}/iclock/cdata`,
    bridgePushUrl: `${endpoint.baseUrl}/api/bridge/push`,
  });
});

app.post('/api/bridge/devices/unregister', requireFirebaseUser, async (req: AuthedRequest, res: Response) => {
  const body = req.body as { orgId?: unknown; serialNumber?: unknown };
  const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
  const serialNumber = typeof body?.serialNumber === 'string' ? body.serialNumber.trim() : '';
  if (!ORG_ID_REGEX.test(orgId) || !SERIAL_REGEX.test(serialNumber)) {
    res.status(400).json({ error: 'معرف المؤسسة أو الرقم التسلسلي غير صالح.' });
    return;
  }
  const memberCheck = await verifyOrgRoleViaFirestore(req, orgId, ['owner', 'hr_admin']);
  if (!memberCheck.ok) {
    res.status(memberCheck.status || 403).json({ error: memberCheck.error });
    return;
  }
  const existing = devicesBySerial.get(serialNumber);
  if (!existing) {
    res.status(200).json({ ok: true });
    return;
  }
  if (existing.ownerUid !== req.user!.uid || existing.orgId !== orgId) {
    res.status(403).json({ error: 'لا تملك صلاحية إلغاء ربط هذا الجهاز.' });
    return;
  }
  if (existing.shortCodeHash) {
    devicesByShortHash.delete(existing.shortCodeHash);
  }
  devicesBySerial.delete(serialNumber);
  res.status(200).json({ ok: true });
});

app.get('/api/bridge/queue/pull', requireFirebaseUser, async (req: AuthedRequest, res: Response) => {
  const orgId = typeof req.query.orgId === 'string' ? req.query.orgId.trim() : '';
  if (!ORG_ID_REGEX.test(orgId)) {
    res.status(400).json({ error: 'معرف المؤسسة غير صالح.' });
    return;
  }
  const memberCheck = await verifyOrgRoleViaFirestore(req, orgId, ['owner', 'hr_admin', 'viewer']);
  if (!memberCheck.ok) {
    res.status(memberCheck.status || 403).json({ error: memberCheck.error });
    return;
  }
  const serialFilter = typeof req.query.serialNumber === 'string' ? req.query.serialNumber.trim() : '';
  if (serialFilter && !SERIAL_REGEX.test(serialFilter)) {
    res.status(400).json({ error: 'الرقم التسلسلي غير صالح.' });
    return;
  }
  const punches: QueuedPunch[] = [];

  for (const reg of devicesBySerial.values()) {
    if (reg.orgId !== orgId || reg.ownerUid !== req.user!.uid) continue;
    if (serialFilter && reg.serialNumber !== serialFilter) continue;
    punches.push(...reg.queue);
  }

  res.json({ punches });
});

app.post('/api/bridge/queue/ack', requireFirebaseUser, async (req: AuthedRequest, res: Response) => {
  const body = req.body as { orgId?: unknown; keys?: unknown };
  const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
  const rawKeys = Array.isArray(body?.keys) ? body.keys : [];
  if (rawKeys.length > 5000) {
    res.status(400).json({ error: 'تجاوز عدد المفاتيح الحد الأقصى للدفعة.' });
    return;
  }
  const keys = rawKeys.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 160);

  if (!ORG_ID_REGEX.test(orgId)) {
    res.status(400).json({ error: 'معرف المؤسسة غير صالح.' });
    return;
  }
  const memberCheck = await verifyOrgRoleViaFirestore(req, orgId, ['owner', 'hr_admin']);
  if (!memberCheck.ok) {
    res.status(memberCheck.status || 403).json({ error: memberCheck.error });
    return;
  }

  const keySet = new Set(keys);
  let removed = 0;

  for (const reg of devicesBySerial.values()) {
    if (reg.orgId !== orgId || reg.ownerUid !== req.user!.uid) continue;
    const before = reg.queue.length;
    reg.queue = reg.queue.filter((p) => !keySet.has(p.key));
    removed += before - reg.queue.length;
  }

  res.json({ ok: true, removed });
});

// ---------- 4. Web Push (Closed-App Notifications via VAPID) ----------
interface StoredPushSubscription {
  ownerUid: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  deviceLabel: string;
  createdAt: string;
}

interface PushStoreData {
  vapidPublicKey: string;
  vapidPrivateKey: string;
  subscriptionsByOrg: Record<string, StoredPushSubscription[]>;
}

const PUSH_STORE_DIR = path.join(ROOT_DIR, '.data');
const PUSH_STORE_FILE = path.join(PUSH_STORE_DIR, 'push-store.json');
const MAX_PUSH_SUBS_PER_ORG = 20;
const PUSH_RATE_WINDOW_MS = 60_000;
const PUSH_RATE_MAX_PER_UID = 15;
const pushRateByUid = new Map<string, { count: number; resetAt: number }>();

function loadPushStore(): PushStoreData {
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();

  let fileData: Partial<PushStoreData> = {};
  try {
    if (fs.existsSync(PUSH_STORE_FILE)) {
      const raw = fs.readFileSync(PUSH_STORE_FILE, 'utf8');
      fileData = JSON.parse(raw) as Partial<PushStoreData>;
    }
  } catch {
    fileData = {};
  }

  let vapidPublicKey = envPublic || (typeof fileData.vapidPublicKey === 'string' ? fileData.vapidPublicKey : '');
  let vapidPrivateKey = envPrivate || (typeof fileData.vapidPrivateKey === 'string' ? fileData.vapidPrivateKey : '');
  let generated = false;

  if (!vapidPublicKey || !vapidPrivateKey) {
    const keys = generateVAPIDKeys();
    vapidPublicKey = keys.publicKey;
    vapidPrivateKey = keys.privateKey;
    generated = true;
  }

  const subscriptionsByOrg: Record<string, StoredPushSubscription[]> = {};
  if (fileData.subscriptionsByOrg && typeof fileData.subscriptionsByOrg === 'object') {
    for (const [orgId, list] of Object.entries(fileData.subscriptionsByOrg)) {
      if (ORG_ID_REGEX.test(orgId) && Array.isArray(list)) {
        subscriptionsByOrg[orgId] = list.filter(
          (item): item is StoredPushSubscription =>
            Boolean(item && typeof item.endpoint === 'string' && item.keys?.p256dh && item.keys?.auth && item.ownerUid),
        );
      }
    }
  }

  const store: PushStoreData = { vapidPublicKey, vapidPrivateKey, subscriptionsByOrg };
  if (generated) {
    savePushStore(store);
  }
  return store;
}

function savePushStore(store: PushStoreData): void {
  try {
    fs.mkdirSync(PUSH_STORE_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(PUSH_STORE_FILE, JSON.stringify(store), { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.warn('Could not persist Web Push store to disk:', err);
  }
}

const pushStore = loadPushStore();
const vapidSubject = (process.env.VAPID_SUBJECT || 'mailto:admin@basamah-tk.ai.studio').trim();
let webPushReady = false;
try {
  setVapidDetails(vapidSubject, pushStore.vapidPublicKey, pushStore.vapidPrivateKey);
  webPushReady = true;
} catch (err) {
  console.warn('Web Push VAPID configuration failed:', err);
}

function isValidPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length < 12 || endpoint.length > 1000) return false;
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isPushRateLimited(uid: string): boolean {
  const now = Date.now();
  if (pushRateByUid.size > 2000) {
    for (const [k, v] of pushRateByUid.entries()) {
      if (now >= v.resetAt) pushRateByUid.delete(k);
    }
  }
  const entry = pushRateByUid.get(uid);
  if (!entry || now >= entry.resetAt) {
    pushRateByUid.set(uid, { count: 1, resetAt: now + PUSH_RATE_WINDOW_MS });
    return false;
  }
  if (entry.count >= PUSH_RATE_MAX_PER_UID) return true;
  entry.count += 1;
  return false;
}

async function dispatchWebPushToOrg(params: {
  orgId: string;
  title: string;
  body: string;
  tag: string;
  url: string;
  onlyOwnerUid?: string;
}): Promise<{ sent: number; failed: number; pruned: number }> {
  if (!webPushReady) return { sent: 0, failed: 0, pruned: 0 };
  const list = pushStore.subscriptionsByOrg[params.orgId] || [];
  const targets = params.onlyOwnerUid
    ? list.filter((s) => s.ownerUid === params.onlyOwnerUid)
    : list;

  if (targets.length === 0) return { sent: 0, failed: 0, pruned: 0 };

  const payload = JSON.stringify({
    title: params.title,
    body: params.body,
    tag: params.tag,
    url: params.url.startsWith('/') ? params.url : '/',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
  });

  let sent = 0;
  let failed = 0;
  const expiredEndpoints = new Set<string>();

  await Promise.all(
    targets.map(async (sub) => {
      try {
        await sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload,
          { TTL: 86400, urgency: 'high' },
        );
        sent += 1;
      } catch (err: unknown) {
        failed += 1;
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredEndpoints.add(sub.endpoint);
        }
      }
    }),
  );

  if (expiredEndpoints.size > 0) {
    pushStore.subscriptionsByOrg[params.orgId] = list.filter((s) => !expiredEndpoints.has(s.endpoint));
    savePushStore(pushStore);
  }

  return { sent, failed, pruned: expiredEndpoints.size };
}

app.get('/api/push/public-key', requireFirebaseUser, (_req: AuthedRequest, res: Response) => {
  if (!webPushReady) {
    res.status(503).json({ error: 'خدمة الإشعارات الفورية غير مهيأة حالياً.' });
    return;
  }
  res.json({ publicKey: pushStore.vapidPublicKey, enabled: true });
});

app.post('/api/push/subscribe', requireFirebaseUser, async (req: AuthedRequest, res: Response) => {
  const body = req.body as {
    orgId?: unknown;
    subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    deviceLabel?: unknown;
  };
  const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
  const endpoint = body?.subscription?.endpoint;
  const p256dh = body?.subscription?.keys?.p256dh;
  const authKey = body?.subscription?.keys?.auth;
  const deviceLabel = typeof body?.deviceLabel === 'string' ? stripControlChars(body.deviceLabel).slice(0, 120) : '';

  if (
    !ORG_ID_REGEX.test(orgId) ||
    !isValidPushEndpoint(endpoint) ||
    typeof p256dh !== 'string' ||
    p256dh.length < 16 ||
    p256dh.length > 300 ||
    typeof authKey !== 'string' ||
    authKey.length < 8 ||
    authKey.length > 150
  ) {
    res.status(400).json({ error: 'بيانات اشتراك الإشعارات غير صالحة.' });
    return;
  }

  const memberCheck = await verifyOrgRoleViaFirestore(req, orgId, ['owner', 'hr_admin', 'viewer']);
  if (!memberCheck.ok) {
    res.status(memberCheck.status || 403).json({ error: memberCheck.error });
    return;
  }

  const current = pushStore.subscriptionsByOrg[orgId] || [];
  const filtered = current.filter((s) => s.endpoint !== endpoint);
  const entry: StoredPushSubscription = {
    ownerUid: req.user!.uid,
    endpoint,
    keys: { p256dh, auth: authKey },
    deviceLabel,
    createdAt: new Date().toISOString(),
  };
  filtered.unshift(entry);
  pushStore.subscriptionsByOrg[orgId] = filtered.slice(0, MAX_PUSH_SUBS_PER_ORG);
  savePushStore(pushStore);

  res.status(200).json({ ok: true, count: pushStore.subscriptionsByOrg[orgId].length });
});

app.post('/api/push/unsubscribe', requireFirebaseUser, (req: AuthedRequest, res: Response) => {
  const body = req.body as { orgId?: unknown; endpoint?: unknown };
  const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
  const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
  if (!ORG_ID_REGEX.test(orgId) || !endpoint) {
    res.status(400).json({ error: 'بيانات إلغاء الاشتراك غير صالحة.' });
    return;
  }
  const current = pushStore.subscriptionsByOrg[orgId] || [];
  pushStore.subscriptionsByOrg[orgId] = current.filter(
    (s) => !(s.endpoint === endpoint && s.ownerUid === req.user!.uid),
  );
  savePushStore(pushStore);
  res.status(200).json({ ok: true });
});

app.post('/api/push/notify-owner', requireFirebaseUser, async (req: AuthedRequest, res: Response) => {
  if (isPushRateLimited(req.user!.uid)) {
    res.status(429).json({ error: 'تم تجاوز الحد المؤقت للإشعارات.' });
    return;
  }
  const body = req.body as {
    orgId?: unknown;
    title?: unknown;
    body?: unknown;
    tag?: unknown;
    url?: unknown;
  };
  const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
  const title = typeof body?.title === 'string' ? stripControlChars(body.title).slice(0, 120) : 'بصمة تك — إشعار فوري';
  const message = typeof body?.body === 'string' ? stripControlChars(body.body).slice(0, 240) : '';
  const tag = typeof body?.tag === 'string' ? stripControlChars(body.tag).slice(0, 80) : `basmah-${Date.now()}`;
  const url = typeof body?.url === 'string' && body.url.startsWith('/') && !body.url.startsWith('//') ? body.url.slice(0, 120) : '/';

  if (!ORG_ID_REGEX.test(orgId) || !message) {
    res.status(400).json({ error: 'بيانات الإشعار غير مكتملة.' });
    return;
  }

  const memberCheck = await verifyOrgRoleViaFirestore(req, orgId, ['owner', 'hr_admin', 'employee']);
  if (!memberCheck.ok) {
    res.status(memberCheck.status || 403).json({ error: memberCheck.error });
    return;
  }

  const result = await dispatchWebPushToOrg({ orgId, title, body: message, tag, url });
  res.status(200).json({ ok: true, ...result });
});

app.post('/api/push/test', requireFirebaseUser, async (req: AuthedRequest, res: Response) => {
  const body = req.body as { orgId?: unknown };
  const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
  if (!ORG_ID_REGEX.test(orgId)) {
    res.status(400).json({ error: 'معرف المؤسسة غير صالح.' });
    return;
  }
  const memberCheck = await verifyOrgRoleViaFirestore(req, orgId, ['owner', 'hr_admin', 'viewer']);
  if (!memberCheck.ok) {
    res.status(memberCheck.status || 403).json({ error: memberCheck.error });
    return;
  }
  const result = await dispatchWebPushToOrg({
    orgId,
    title: 'بصمة تك',
    body: 'تم تفعيل الإشعارات الفورية بنجاح — ستصلك حتى عند إغلاق التطبيق بنغمة جوالك الافتراضية.',
    tag: `basmah-test-${Date.now()}`,
    url: '/',
    onlyOwnerUid: req.user!.uid,
  });
  res.status(200).json({ ok: true, ...result });
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'المسار غير موجود.' });
});

async function start(): Promise<void> {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });

    // When running behind the preview proxy with HMR disabled, Vite 8's default
    // /@vite/client still opens a WebSocket to port 24678 which fails immediately.
    // Serve a clean shim preserving dynamic CSS injection without opening a socket.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res
        .status(200)
        .type('application/javascript')
        .send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || !queryToInject) return url;
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + queryToInject;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Basmah Tech server listening on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
