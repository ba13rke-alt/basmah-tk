export interface BiometricLockConfig {
  enabled: boolean;
  userUid: string;
  userEmail?: string;
  displayName?: string;
  credentialId: string | null; // Base64url ID of enrolled WebAuthn platform credential (no secrets/biometrics stored)
  hasHardwareAuth: boolean;
  lockOnBackground: boolean;
  updatedAt: number;
}

const STORAGE_KEY = 'basmah_biometric_lock_v1';

export function loadBiometricLockConfig(userUid?: string | null): BiometricLockConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BiometricLockConfig>;
    if (!parsed || typeof parsed.userUid !== 'string' || !parsed.enabled) return null;
    if (userUid && parsed.userUid !== userUid) return null;
    return {
      enabled: Boolean(parsed.enabled),
      userUid: parsed.userUid,
      userEmail: typeof parsed.userEmail === 'string' ? parsed.userEmail : undefined,
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : undefined,
      credentialId: typeof parsed.credentialId === 'string' ? parsed.credentialId : null,
      hasHardwareAuth: Boolean(parsed.hasHardwareAuth),
      lockOnBackground: parsed.lockOnBackground !== false,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveBiometricLockConfig(config: BiometricLockConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearBiometricLockConfig(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBuffer(str: string): ArrayBuffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(str.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function isPlatformBiometricSupported(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    !('PublicKeyCredential' in window) ||
    !navigator.credentials
  ) {
    return false;
  }
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export interface EnrollResult {
  ok: boolean;
  config?: BiometricLockConfig;
  mode: 'webauthn' | 'assistant';
  message?: string;
}

/**
 * Registers a device-local WebAuthn platform authenticator (Face ID / Touch ID / Android Biometric)
 * linked only as a convenience quick-unlock lock screen on top of an already-authenticated Firebase session.
 * Never stores passwords, tokens, or raw biometric data.
 */
export async function enrollDeviceBiometric(params: {
  userUid: string;
  userEmail: string;
  displayName: string;
  lockOnBackground?: boolean;
}): Promise<EnrollResult> {
  const supported = await isPlatformBiometricSupported();

  if (supported) {
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userIdBytes = new TextEncoder().encode(params.userUid.slice(0, 64));

      const credential = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: {
            name: 'بصمة تك',
            id: window.location.hostname,
          },
          user: {
            id: userIdBytes,
            name: params.userEmail || params.userUid,
            displayName: params.displayName || params.userEmail || 'User',
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 }, // ES256
            { type: 'public-key', alg: -257 }, // RS256
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          timeout: 60000,
          attestation: 'none',
        },
      })) as PublicKeyCredential | null;

      if (credential?.rawId) {
        const config: BiometricLockConfig = {
          enabled: true,
          userUid: params.userUid,
          userEmail: params.userEmail || undefined,
          displayName: params.displayName || undefined,
          credentialId: bufferToBase64Url(credential.rawId),
          hasHardwareAuth: true,
          lockOnBackground: params.lockOnBackground !== false,
          updatedAt: Date.now(),
        };
        saveBiometricLockConfig(config);
        return { ok: true, config, mode: 'webauthn' };
      }
    } catch (err) {
      const domErr = err as { name?: string };
      // If user explicitly cancelled the system prompt, don't silently enable
      if (domErr?.name === 'NotAllowedError') {
        return { ok: false, mode: 'webauthn', message: 'cancelled' };
      }
      // SecurityError inside cross-origin preview iframe falls through to assistant mode
    }
  }

  // Fallback for preview iframes / desktop devices without hardware biometrics
  const fallbackConfig: BiometricLockConfig = {
    enabled: true,
    userUid: params.userUid,
    userEmail: params.userEmail || undefined,
    displayName: params.displayName || undefined,
    credentialId: null,
    hasHardwareAuth: false,
    lockOnBackground: params.lockOnBackground !== false,
    updatedAt: Date.now(),
  };
  saveBiometricLockConfig(fallbackConfig);
  return { ok: true, config: fallbackConfig, mode: 'assistant' };
}

export async function verifyDeviceBiometric(
  config: BiometricLockConfig,
): Promise<{ ok: boolean; cancelled?: boolean; fallback?: boolean }> {
  if (!config.hasHardwareAuth || !config.credentialId) {
    return { ok: true, fallback: true };
  }

  const supported = await isPlatformBiometricSupported();
  if (!supported) {
    return { ok: true, fallback: true };
  }

  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname,
        allowCredentials: [
          {
            type: 'public-key',
            id: base64UrlToBuffer(config.credentialId),
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    });
    return { ok: Boolean(assertion) };
  } catch (err) {
    const domErr = err as { name?: string };
    if (domErr?.name === 'NotAllowedError' || domErr?.name === 'AbortError') {
      return { ok: false, cancelled: true };
    }
    return { ok: true, fallback: true };
  }
}
