import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function createQuickGoogleProvider(loginHint?: string | null): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  if (loginHint) {
    provider.setCustomParameters({ login_hint: loginHint });
  }
  return provider;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Expected permission denial when unauthenticated confirms server connectivity
    return true;
  }
}

export function formatReadableError(error: unknown): string {
  if (!(error instanceof Error)) return 'حدث خطأ غير متوقع أثناء الاتصال بقاعدة البيانات.';
  try {
    const parsed = JSON.parse(error.message) as Partial<FirestoreErrorInfo>;
    const msg = parsed.error || error.message;
    if (msg.includes('Missing or insufficient permissions')) {
      return 'لا تملك صلاحية تنفيذ هذه العملية. تأكد من تسجيل الدخول بحساب مفعّل وعضوية صالحة في المؤسسة.';
    }
    if (msg.includes('Quota exceeded')) {
      return 'تم تجاوز الحد اليومي المجاني لعمليات قاعدة البيانات. سيتجدد الحد غدًا تلقائيًا.';
    }
    return msg;
  } catch {
    if (error.message.includes('popup-closed-by-user')) {
      return 'تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.';
    }
    if (error.message.includes('popup-blocked')) {
      return 'المتصفح منع فتح نافذة تسجيل الدخول. يرجى السماح بالنوافذ المنبثقة لهذا الموقع.';
    }
    if (error.message.includes('auth/operation-not-allowed')) {
      return 'تسجيل الدخول بالبريد وكلمة المرور غير مفعّل بعد في Firebase Authentication. يرجى تفعيله من لوحة Firebase Console.';
    }
    if (
      error.message.includes('auth/invalid-credential') ||
      error.message.includes('auth/wrong-password') ||
      error.message.includes('auth/user-not-found')
    ) {
      return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
    }
    if (error.message.includes('auth/email-already-in-use')) {
      return 'هذا الحساب مسجّل مسبقًا. استخدم تبويب تسجيل الدخول.';
    }
    if (error.message.includes('auth/weak-password')) {
      return 'كلمة المرور ضعيفة جدًا. استخدم 6 أحرف على الأقل.';
    }
    if (error.message.includes('auth/invalid-email')) {
      return 'صيغة البريد الإلكتروني غير صحيحة.';
    }
    if (error.message.includes('auth/network-request-failed')) {
      return 'تعذّر الاتصال بخدمة تسجيل الدخول من Google (خطأ شبكة). تحقّق من اتصال الإنترنت، أوقف أي VPN أو حظر إعلانات مؤقتًا، أو افتح الرابط مباشرةً في متصفح Chrome بدل المتصفح الداخلي لتطبيقات المحادثة ثم أعد المحاولة.';
    }
    if (error.message.includes('auth/cancelled-popup-request')) {
      return 'تم إلغاء نافذة تسجيل الدخول لفتح نافذة أخرى. يرجى المحاولة مرة واحدة فقط.';
    }
    if (error.message.includes('auth/unauthorized-domain')) {
      return 'هذا النطاق غير مصرح له بتسجيل الدخول عبر Google حاليًا. افتح التطبيق من الرابط الرسمي أو راجع مدير المنصة.';
    }
    if (error.message.includes('auth/web-storage-unsupported')) {
      return 'المتصفح يمنع حفظ بيانات الجلسة (Cookies / Storage). اسمح بملفات تعريف الارتباط أو استخدم متصفح Chrome.';
    }
    if (error.message.includes('auth/internal-error')) {
      return 'حدث خطأ مؤقت في نافذة تسجيل الدخول. أعد المحاولة بعد ثوانٍ أو افتح الرابط في Chrome.';
    }
    if (error.message.includes('auth/too-many-requests')) {
      return 'تم حظر المحاولات مؤقتًا بسبب كثرة المحاولات الخاطئة. يرجى المحاولة لاحقًا.';
    }
    if (error.message.includes('Missing or insufficient permissions')) {
      return 'لا تملك صلاحية تنفيذ هذه العملية.';
    }
    if (error.message.includes('the client is offline')) {
      return 'الاتصال بقاعدة البيانات السحابية غير متاح حاليًا.';
    }
    return error.message;
  }
}
