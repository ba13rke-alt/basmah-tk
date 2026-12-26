import type { AppLanguage } from './i18n';
import { UI_PHRASES_CORE, type TranslationTuple } from './uiTranslatorCore';
import { UI_PHRASES_VIEWS } from './uiTranslatorViews';
import { UI_PHRASES_EXTRA } from './uiTranslatorExtra';

const LANG_INDEX: Record<Exclude<AppLanguage, 'ar'>, number> = {
  en: 0,
  ur: 1,
  fr: 2,
  es: 3,
  hi: 4,
};

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'SVG', 'PATH', 'TEXTAREA']);
const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label'] as const;

const MERGED_DICT: Record<string, TranslationTuple> = {
  ...UI_PHRASES_CORE,
  ...UI_PHRASES_VIEWS,
  ...UI_PHRASES_EXTRA,
};

function normalizeKey(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

const NORMALIZED_DICT = new Map<string, TranslationTuple>();
for (const [k, v] of Object.entries(MERGED_DICT)) {
  NORMALIZED_DICT.set(normalizeKey(k), v);
}

const UNIT_HOUR: Record<Exclude<AppLanguage, 'ar'>, string> = {
  en: 'h',
  ur: 'گھنٹے',
  fr: 'h',
  es: 'h',
  hi: 'घं',
};
const UNIT_MIN: Record<Exclude<AppLanguage, 'ar'>, string> = {
  en: 'm',
  ur: 'منٹ',
  fr: 'min',
  es: 'min',
  hi: 'मि',
};
const UNIT_METER: Record<Exclude<AppLanguage, 'ar'>, string> = {
  en: 'm',
  ur: 'میٹر',
  fr: 'm',
  es: 'm',
  hi: 'मी',
};
const UNIT_KM: Record<Exclude<AppLanguage, 'ar'>, string> = {
  en: 'km',
  ur: 'کلومیٹر',
  fr: 'km',
  es: 'km',
  hi: 'किमी',
};

function translateDynamic(s: string, lang: Exclude<AppLanguage, 'ar'>): string | null {
  const idx = LANG_INDEX[lang];

  // Durations: "2 س 15 د", "2 س", "15 د"
  let m = s.match(/^(\d+(?:\.\d+)?)\s*س\s+(\d+)\s*د$/);
  if (m) return `${m[1]}${UNIT_HOUR[lang]} ${m[2]}${UNIT_MIN[lang]}`;
  m = s.match(/^(\d+(?:\.\d+)?)\s*س$/);
  if (m) return `${m[1]}${UNIT_HOUR[lang]}`;
  m = s.match(/^(\d+)\s*د$/);
  if (m) return `${m[1]}${UNIT_MIN[lang]}`;

  // Distances: "500 م", "1.25 كم"
  m = s.match(/^(\d+(?:\.\d+)?)\s*كم$/);
  if (m) return `${m[1]} ${UNIT_KM[lang]}`;
  m = s.match(/^(\d+(?:\.\d+)?)\s*م$/);
  if (m) return `${m[1]} ${UNIT_METER[lang]}`;

  // Locked punch label: "مقفل · تم التسجيل (08:05)"
  m = s.match(/^مقفل\s*·\s*تم التسجيل\s*\(([^)]+)\)$/);
  if (m) {
    const t: TranslationTuple = [
      `Locked · Recorded (${m[1]})`,
      `مقفل · درج شدہ (${m[1]})`,
      `Verrouillé · Enregistré (${m[1]})`,
      `Bloqueado · Registrado (${m[1]})`,
      `लॉक्ड · दर्ज (${m[1]})`,
    ];
    return t[idx];
  }

  // Inside / Outside geofence
  m = s.match(/^أنت داخل نطاق «(.+)»$/);
  if (m) {
    const t: TranslationTuple = [
      `You are inside “${m[1]}”`,
      `آپ «${m[1]}» کی حد کے اندر ہیں`,
      `Vous êtes dans la zone « ${m[1]} »`,
      `Estás dentro de «${m[1]}»`,
      `आप “${m[1]}” सीमा के भीतर हैं`,
    ];
    return t[idx];
  }
  m = s.match(/^أنت خارج نطاق «(.+)»$/);
  if (m) {
    const t: TranslationTuple = [
      `You are outside “${m[1]}”`,
      `آپ «${m[1]}» کی حد سے باہر ہیں`,
      `Vous êtes hors de la zone « ${m[1]} »`,
      `Estás fuera de «${m[1]}»`,
      `आप “${m[1]}” सीमा से बाहर हैं`,
    ];
    return t[idx];
  }

  // Outside shift window message
  m = s.match(/^أنت خارج وقت الدوام حالياً\s*—\s*يبدأ التسجيل الساعة\s*([0-9:]+)\s*\(الدوام من\s*([0-9:]+)\s*إلى\s*([0-9:]+)\)\.?$/);
  if (m) {
    const t: TranslationTuple = [
      `Outside shift hours — opens at ${m[1]} (Shift ${m[2]}–${m[3]}).`,
      `شفٹ کے باہر — اندراج ${m[1]} بجے کھلے گا (شفٹ ${m[2]} تا ${m[3]})۔`,
      `Hors horaire — ouvre à ${m[1]} (${m[2]}–${m[3]}).`,
      `Fuera de turno — abre a las ${m[1]} (${m[2]}–${m[3]}).`,
      `शिफ्ट के बाहर — ${m[1]} बजे खुलेगा (शिफ्ट ${m[2]}–${m[3]})।`,
    ];
    return t[idx];
  }

  // Attendance summary bar counts: "عدد السجلات: 5"
  m = s.match(/^عدد السجلات:\s*(\d+)$/);
  if (m) {
    const t: TranslationTuple = [
      `Records: ${m[1]}`,
      `ریکارڈز: ${m[1]}`,
      `Entrées : ${m[1]}`,
      `Registros: ${m[1]}`,
      `रिकॉर्ड: ${m[1]}`,
    ];
    return t[idx];
  }

  // Import success summary
  m = s.match(/^تم استيراد\s+(\d+)\s+بصمة جديدة وتحديث\s+(\d+)\s+سجل حضور/);
  if (m) {
    const t: TranslationTuple = [
      `Imported ${m[1]} new punches and updated ${m[2]} attendance records.`,
      `${m[1]} نئے پنچ امپورٹ اور ${m[2]} حاضری ریکارڈ اپ ڈیٹ ہوئے۔`,
      `${m[1]} nouveaux pointages importés et ${m[2]} enregistrements mis à jour.`,
      `Se importaron ${m[1]} marcaciones y se actualizaron ${m[2]} registros.`,
      `${m[1]} नए पंच आयात व ${m[2]} रिकॉर्ड अपडेट हुए।`,
    ];
    return t[idx];
  }

  // Punch notification summary
  m = s.match(/^سجّل\s+(.+?)\s+(حضور|انصراف)\s+الساعة\s+([0-9:]+)\s+داخل نطاق\s+(.+?)\s*\((\d+)\s*م\)$/);
  if (m) {
    const action = NORMALIZED_DICT.get(m[2])?.[idx] || m[2];
    const t: TranslationTuple = [
      `${m[1]} punched ${action} at ${m[3]} inside ${m[4]} (${m[5]} m)`,
      `${m[1]} نے ${m[3]} بجے ${m[4]} (${m[5]} میٹر) میں ${action} درج کیا`,
      `${m[1]} a pointé (${action}) à ${m[3]} dans ${m[4]} (${m[5]} m)`,
      `${m[1]} marcó ${action} a las ${m[3]} en ${m[4]} (${m[5]} m)`,
      `${m[1]} ने ${m[3]} बजे ${m[4]} (${m[5]} मी) में ${action} दर्ज किया`,
    ];
    return t[idx];
  }

  // Correction request notification summary
  m = s.match(/^طلب تصحيح\s+(حضور|انصراف)\s+من\s+(.+?)\s+ليوم\s+([0-9-]+)\s+الساعة\s+([0-9:]+)(.*)$/);
  if (m) {
    const action = NORMALIZED_DICT.get(m[1])?.[idx] || m[1];
    const offline = m[5].includes('بدون نت')
      ? (NORMALIZED_DICT.get('(أرسل بدون نت)')?.[idx] || m[5])
      : m[5];
    const t: TranslationTuple = [
      `Correction request (${action}) from ${m[2]} for ${m[3]} at ${m[4]} ${offline}`.trim(),
      `${m[2]} کی جانب سے ${m[3]} (${m[4]}) ${action} درستگی کی درخواست ${offline}`.trim(),
      `Demande de correction (${action}) de ${m[2]} le ${m[3]} à ${m[4]} ${offline}`.trim(),
      `Solicitud de corrección (${action}) de ${m[2]} (${m[3]} ${m[4]}) ${offline}`.trim(),
      `${m[2]} का ${m[3]} (${m[4]}) हेतु ${action} सुधार अनुरोध ${offline}`.trim(),
    ];
    return t[idx];
  }

  // Prefix label + numeric/duration value: e.g. "إجمالي العمل: 2 س 10 د", "التأخير: 15 د", "الغياب: 0"
  m = s.match(/^([^:]+):\s*(.+)$/);
  if (m) {
    const labelTrans = NORMALIZED_DICT.get(m[1].trim())?.[idx];
    if (labelTrans) {
      const valTrim = m[2].trim();
      const valTrans =
        NORMALIZED_DICT.get(valTrim)?.[idx] ??
        translateDynamic(valTrim, lang) ??
        valTrim;
      const colon = lang === 'fr' ? ' :' : ':';
      return `${labelTrans}${colon} ${valTrans}`;
    }
  }

  // Compound strings separated by " · "
  if (s.includes(' · ')) {
    const parts = s.split(' · ');
    let changed = false;
    const mapped = parts.map((part) => {
      const tr = translateNormalized(part.trim(), lang);
      if (tr !== part.trim()) changed = true;
      return tr;
    });
    if (changed) return mapped.join(' · ');
  }

  // Trailing punctuation check (e.g. "حاضر." or "التفاصيل،")
  const trailMatch = s.match(/^(.+?)([.:!?،؛]+)$/);
  if (trailMatch) {
    const inner = NORMALIZED_DICT.get(trailMatch[1].trim())?.[idx];
    if (inner) return `${inner}${trailMatch[2]}`;
  }

  return null;
}

function translateNormalized(norm: string, lang: Exclude<AppLanguage, 'ar'>): string {
  const exact = NORMALIZED_DICT.get(norm);
  if (exact) return exact[LANG_INDEX[lang]];
  const dyn = translateDynamic(norm, lang);
  if (dyn !== null) return dyn;
  return norm;
}

export function translateText(raw: string, lang: AppLanguage): string {
  if (lang === 'ar' || !raw || !ARABIC_CHAR_RE.test(raw)) return raw;
  const lead = raw.match(/^\s*/)?.[0] || '';
  const tail = raw.match(/\s*$/)?.[0] || '';
  const norm = normalizeKey(raw);
  if (!norm) return raw;
  const translated = translateNormalized(norm, lang);
  if (translated === norm) return raw;
  return `${lead}${translated}${tail}`;
}

const originalTextMap = new WeakMap<Text, string>();
const translatedTextMap = new WeakMap<Text, string>();
const originalAttrMap = new WeakMap<Element, Record<string, string>>();
const translatedAttrMap = new WeakMap<Element, Record<string, string>>();

function shouldSkipElement(el: Element | null): boolean {
  let curr: Element | null = el;
  while (curr) {
    if (SKIP_TAGS.has(curr.tagName)) return true;
    if (curr.hasAttribute('data-no-translate')) return true;
    curr = curr.parentElement;
  }
  return false;
}

export function installDomTranslator(lang: AppLanguage): () => void {
  if (typeof document === 'undefined') return () => {};
  const root = document.getElementById('root') || document.body;
  if (!root) return () => {};

  let isApplying = false;
  let scheduled = false;
  const pendingNodes = new Set<Node>();
  const pendingElements = new Set<Element>();

  const processTextNode = (node: Text) => {
    const parent = node.parentElement;
    if (!parent || shouldSkipElement(parent)) return;
    const currentVal = node.nodeValue || '';

    if (lang === 'ar') {
      const orig = originalTextMap.get(node);
      if (orig !== undefined && orig !== currentVal) {
        node.nodeValue = orig;
      }
      translatedTextMap.delete(node);
      return;
    }

    const lastTranslated = translatedTextMap.get(node);
    const savedOrig = originalTextMap.get(node);

    // If current DOM text matches what we previously wrote (including Urdu in Arabic script),
    // re-translate from the saved original Arabic text instead of overwriting it.
    if (lastTranslated !== undefined && currentVal === lastTranslated && savedOrig) {
      const nextVal = translateText(savedOrig, lang);
      if (nextVal !== currentVal) {
        node.nodeValue = nextVal;
      }
      translatedTextMap.set(node, nextVal);
      return;
    }

    if (ARABIC_CHAR_RE.test(currentVal)) {
      originalTextMap.set(node, currentVal);
      const nextVal = translateText(currentVal, lang);
      if (nextVal !== currentVal) {
        node.nodeValue = nextVal;
        translatedTextMap.set(node, nextVal);
      } else {
        translatedTextMap.delete(node);
      }
    } else if (savedOrig && ARABIC_CHAR_RE.test(savedOrig)) {
      const nextVal = translateText(savedOrig, lang);
      if (nextVal !== currentVal) {
        node.nodeValue = nextVal;
        translatedTextMap.set(node, nextVal);
      }
    }
  };

  const processElementAttrs = (el: Element) => {
    if (shouldSkipElement(el)) return;
    let stored = originalAttrMap.get(el);
    let storedTrans = translatedAttrMap.get(el);

    for (const attr of TRANSLATABLE_ATTRS) {
      if (!el.hasAttribute(attr)) continue;
      const currentVal = el.getAttribute(attr) || '';
      if (lang === 'ar') {
        if (stored && stored[attr] !== undefined && stored[attr] !== currentVal) {
          el.setAttribute(attr, stored[attr]);
        }
        if (storedTrans) delete storedTrans[attr];
        continue;
      }

      if (
        storedTrans &&
        storedTrans[attr] !== undefined &&
        currentVal === storedTrans[attr] &&
        stored &&
        stored[attr]
      ) {
        const nextVal = translateText(stored[attr], lang);
        if (nextVal !== currentVal) {
          el.setAttribute(attr, nextVal);
        }
        storedTrans[attr] = nextVal;
        continue;
      }

      if (ARABIC_CHAR_RE.test(currentVal)) {
        if (!stored) {
          stored = {};
          originalAttrMap.set(el, stored);
        }
        stored[attr] = currentVal;
        const nextVal = translateText(currentVal, lang);
        if (nextVal !== currentVal) {
          if (!storedTrans) {
            storedTrans = {};
            translatedAttrMap.set(el, storedTrans);
          }
          el.setAttribute(attr, nextVal);
          storedTrans[attr] = nextVal;
        } else if (storedTrans) {
          delete storedTrans[attr];
        }
      } else if (stored && stored[attr] && ARABIC_CHAR_RE.test(stored[attr])) {
        const nextVal = translateText(stored[attr], lang);
        if (nextVal !== currentVal) {
          if (!storedTrans) {
            storedTrans = {};
            translatedAttrMap.set(el, storedTrans);
          }
          el.setAttribute(attr, nextVal);
          storedTrans[attr] = nextVal;
        }
      }
    }
  };

  const walkSubtree = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      processTextNode(node as Text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (shouldSkipElement(el)) return;
    processElementAttrs(el);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let curr: Node | null = walker.nextNode();
    while (curr) {
      if (curr.nodeType === Node.TEXT_NODE) {
        processTextNode(curr as Text);
      } else if (curr.nodeType === Node.ELEMENT_NODE) {
        processElementAttrs(curr as Element);
      }
      curr = walker.nextNode();
    }
  };

  const flush = () => {
    scheduled = false;
    isApplying = true;
    try {
      pendingElements.forEach((el) => processElementAttrs(el));
      pendingNodes.forEach((n) => walkSubtree(n));
      pendingElements.clear();
      pendingNodes.clear();
    } finally {
      isApplying = false;
    }
  };

  const scheduleFlush = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(flush);
  };

  // Initial pass
  isApplying = true;
  try {
    walkSubtree(root);
  } finally {
    isApplying = false;
  }

  // If Arabic is active, restoration is done — no observer overhead needed
  if (lang === 'ar') {
    return () => {};
  }

  const observer = new MutationObserver((mutations) => {
    if (isApplying) return;
    for (const mut of mutations) {
      if (mut.type === 'characterData') {
        const target = mut.target as Text;
        const val = target.nodeValue || '';
        if (val === translatedTextMap.get(target)) {
          continue;
        }
        if (ARABIC_CHAR_RE.test(val)) {
          originalTextMap.set(target, val);
          translatedTextMap.delete(target);
          pendingNodes.add(target);
        } else {
          // React updated text to non-Arabic (e.g., pure number or name)
          originalTextMap.delete(target);
          translatedTextMap.delete(target);
        }
      } else if (mut.type === 'childList') {
        mut.addedNodes.forEach((n) => pendingNodes.add(n));
      } else if (mut.type === 'attributes' && mut.target.nodeType === Node.ELEMENT_NODE) {
        pendingElements.add(mut.target as Element);
      }
    }
    if (pendingNodes.size > 0 || pendingElements.size > 0) {
      scheduleFlush();
    }
  });

  observer.observe(root, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...TRANSLATABLE_ATTRS],
  });

  return () => {
    observer.disconnect();
    pendingNodes.clear();
    pendingElements.clear();
  };
}
