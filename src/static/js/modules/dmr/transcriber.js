import { formatCallerDisplay } from '../core/formatters.js?v=2.9.787';
import { showToast } from '../core/toast.js?v=2.9.699';
import {
  formatCaptionHtml,
  renderTranscriptionSummary,
  updateLogTranscriptionPopoverIfActive
} from './transcription.js?v=2.9.830';
import {
  getHotspotMute,
  getPersistentHotspotMute,
  setHotspotMute,
  getSoloMutedSet,
  saveSoloMutedSet,
  updateHotspotCardMuteUI,
  getHotspotTsAudioMode,
  setHotspotTsAudioMode
} from '../audio/routing.js?v=2.9.841';

/**
 * ProxDMR AI Speech Transcriber & Teleprompter Module
 * Handles Gemini model selection, slot transcribe buttons, live speech caption streams, and settings
 */

function getWs() {
  return window.ws;
}

function openHotspotSettings(hs, tab) {
  if (typeof window.openHotspotSettings === "function") {
    return window.openHotspotSettings(hs, tab);
  }
}

function pruneHeardCalls() {
  if (typeof window.pruneHeardCalls === "function") {
    return window.pruneHeardCalls();
  }
}

function renderLogList() {
  if (typeof window.renderLogList === "function") {
    return window.renderLogList();
  }
}

// --- AI Speech Transcriber & Teleprompter Functions ---

if (!window.transcriberKeysCache) {
  window.transcriberKeysCache = {};
}
try {
  window.transcriberKeysCache.gemini = localStorage.getItem("proxdmr_key_gemini") || "";
  window.transcriberKeysCache.groq = localStorage.getItem("proxdmr_key_groq") || "";
} catch (_) {}

export function getEngineKeys(engine) {
  const eng = (engine || "").toLowerCase().trim();
  const s = window.transcriberSettings || {};
  if (eng === "groq") {
    if (Array.isArray(s.groq_api_keys) && s.groq_api_keys.length > 0) {
      return [...s.groq_api_keys];
    }
    const single = (s.groq_api_key || getCachedTranscriberKey("groq") || "").trim();
    return single ? [single] : [];
  } else if (eng === "gemini") {
    if (Array.isArray(s.api_keys) && s.api_keys.length > 0) {
      return [...s.api_keys];
    }
    const single = (s.api_key || getCachedTranscriberKey("gemini") || "").trim();
    return single ? [single] : [];
  }
  const single = getCachedTranscriberKey(eng);
  return single ? [single] : [];
}

export function getEngineKeyModeFlags(engine) {
  const isGroq = (engine || "").toLowerCase().trim() === "groq";
  const s = window.transcriberSettings || {};
  const rawFirst = isGroq ? s.groq_use_first_key : s.gemini_use_first_key;
  const rawOther = isGroq ? s.groq_use_other_keys : s.gemini_use_other_keys;
  const legacyFirstOnly = isGroq ? Boolean(s.groq_use_first_key_only) : Boolean(s.gemini_use_first_key_only);

  let useFirst = true;
  let useOther = true;
  if (rawFirst === undefined && rawOther === undefined) {
    useFirst = true;
    useOther = !legacyFirstOnly;
  } else {
    useFirst = (rawFirst === undefined) ? true : Boolean(rawFirst);
    useOther = (rawOther === undefined) ? true : Boolean(rawOther);
    if (!useFirst && !useOther) useFirst = true;
  }
  return { useFirst, useOther };
}

export function getActiveEngineKeys(engine) {
  const all = getEngineKeys(engine);
  if (!all.length) return [];
  const { useFirst, useOther } = getEngineKeyModeFlags(engine);
  if (useFirst && useOther) return all;
  if (useFirst && !useOther) return [all[0]];
  if (!useFirst && useOther) return all.length > 1 ? all.slice(1) : [];
  return [all[0]];
}

export function formatKeyButtonBadge(engine, providerLabel) {
  const all = getEngineKeys(engine);
  if (all.length === 0) return `${providerLabel} (0)`;
  const { useFirst, useOther } = getEngineKeyModeFlags(engine);
  if (useFirst && !useOther) return `${providerLabel} (1/${all.length} • #1)`;
  if (!useFirst && useOther) {
    const rem = Math.max(0, all.length - 1);
    return `${providerLabel} (${rem}/${all.length} • #2+)`;
  }
  return `${providerLabel} (${all.length})`;
}

export function getCachedTranscriberKey(engine) {
  if (!window.transcriberKeysCache) window.transcriberKeysCache = {};
  let k = window.transcriberKeysCache[engine];
  if (!k && window.transcriberSettings) {
    if (engine === "gemini") {
      if (Array.isArray(window.transcriberSettings.api_keys) && window.transcriberSettings.api_keys.length > 0) {
        k = window.transcriberSettings.api_keys[0];
      } else {
        k = window.transcriberSettings.api_key;
      }
    } else if (engine === "groq") {
      if (Array.isArray(window.transcriberSettings.groq_api_keys) && window.transcriberSettings.groq_api_keys.length > 0) {
        k = window.transcriberSettings.groq_api_keys[0];
      } else {
        k = window.transcriberSettings.groq_api_key;
      }
    }
  }
  if (!k) {
    try {
      k = localStorage.getItem(`proxdmr_key_${engine}`) || "";
    } catch (_) {}
  }
  return (k || "").trim();
}

export function setTranscriberKey(engine, key) {
  const clean = (key || "").trim();
  if (!window.transcriberKeysCache) window.transcriberKeysCache = {};
  window.transcriberKeysCache[engine] = clean;
  try {
    localStorage.setItem(`proxdmr_key_${engine}`, clean);
  } catch (_) {}
  if (window.transcriberSettings) {
    if (engine === "gemini") {
      window.transcriberSettings.api_key = clean;
      if (!Array.isArray(window.transcriberSettings.api_keys) || window.transcriberSettings.api_keys.length === 0) {
        window.transcriberSettings.api_keys = clean ? [clean] : [];
      } else if (clean) {
        window.transcriberSettings.api_keys[0] = clean;
      }
    } else if (engine === "groq") {
      window.transcriberSettings.groq_api_key = clean;
      if (!Array.isArray(window.transcriberSettings.groq_api_keys) || window.transcriberSettings.groq_api_keys.length === 0) {
        window.transcriberSettings.groq_api_keys = clean ? [clean] : [];
      } else if (clean) {
        window.transcriberSettings.groq_api_keys[0] = clean;
      }
    }
  }
}

window.getCachedTranscriberKey = getCachedTranscriberKey;
window.setTranscriberKey = setTranscriberKey;

window.transcriberSettings = {
  enabled: true,
  gemini_use_first_key: true,
  gemini_use_other_keys: true,
  groq_use_first_key: true,
  groq_use_other_keys: true,
  transcriber_engine: "groq",
  translation_engine: "groq",
  semantic_optimization: false,
  api_key: "",
  groq_api_key: "",
  model: "",
  target_lang: "ru",
  tts_enabled: false,
  tts_engine: "piper",
  tts_model: "",
  tts_voice: "ru_RU-terra5871-medium",
  tts_voices_by_engine: {},
  tts_speed: 1.0,
  tts_auto_speed: false,
  tts_auto_speed_max: 1.40,
  tts_ducking_level: 0.80,
  tts_mute_others: true,
  tts_announce_callsign: false,
  tts_skip_short_callsign: true,
  tts_piper_use_stress: true
};

try {
  window.transcriberSettings.api_key = localStorage.getItem("proxdmr_key_gemini") || "";
  window.transcriberSettings.groq_api_key = localStorage.getItem("proxdmr_key_groq") || "";
  const lsRec = localStorage.getItem("proxdmr_rec_engine");
  if (lsRec) window.transcriberSettings.transcriber_engine = lsRec;
  const lsTrans = localStorage.getItem("proxdmr_trans_engine");
  if (lsTrans) window.transcriberSettings.translation_engine = lsTrans;
} catch (_) {}

window.onTranscriberSettingsUpdate = function(settings) {
  if (!settings) return;
  window.transcriberSettings = Object.assign({}, window.transcriberSettings, settings);
  if (settings.api_key) setTranscriberKey("gemini", settings.api_key);
  if (settings.groq_api_key) setTranscriberKey("groq", settings.groq_api_key);
  if (settings.transcriber_engine) {
    try { localStorage.setItem("proxdmr_rec_engine", settings.transcriber_engine); } catch (_) {}
  }
  if (settings.translation_engine) {
    try { localStorage.setItem("proxdmr_trans_engine", settings.translation_engine); } catch (_) {}
  }
  const optRecEng = document.getElementById("optTranscriberEngine");
  if (optRecEng && settings.transcriber_engine) {
    optRecEng.value = settings.transcriber_engine;
    if (typeof updateRecApiKeyUI === "function") updateRecApiKeyUI(settings.transcriber_engine);
  }
  const optTransEng = document.getElementById("optTranslationEngine");
  if (optTransEng && settings.translation_engine) {
    optTransEng.value = settings.translation_engine;
    if (typeof updateTransApiKeyUI === "function") updateTransApiKeyUI(settings.translation_engine);
  }
  const optSourceLangWs = document.getElementById("optTranscriberSourceLang");
  if (optSourceLangWs && typeof renderSourceLangSelect === "function") {
    const isNoTransWs = (settings.target_lang !== undefined)
      ? (settings.target_lang === "none")
      : Boolean(document.getElementById("optTranscriberNoTranslate") && document.getElementById("optTranscriberNoTranslate").checked);
    renderSourceLangSelect(optSourceLangWs, {
      translationEngine: settings.translation_engine || (optTransEng ? optTransEng.value : undefined),
      recEngine: settings.transcriber_engine || (optRecEng ? optRecEng.value : undefined),
      isNoTranslate: isNoTransWs,
      desiredValue: settings.source_lang !== undefined ? settings.source_lang : undefined,
      hintEl: document.getElementById("hintTranscriberSourceAsrFallback")
    });
  }
  if (settings.semantic_optimization !== undefined) {
    const optSemOpt = document.getElementById("optSemanticOptimization");
    if (optSemOpt) optSemOpt.checked = Boolean(settings.semantic_optimization);
    const popSemOpt = document.getElementById("popTxtSemanticOptimization");
    if (popSemOpt) popSemOpt.checked = Boolean(settings.semantic_optimization);
  }
  if (settings.tts_voices_by_engine && typeof settings.tts_voices_by_engine === "object") {
    mergeRememberedTtsVoices(settings.tts_voices_by_engine);
  }
  if (settings.tts_engine && settings.tts_voice) {
    const wsTgtLang = (settings.target_lang && settings.target_lang !== "none")
      ? settings.target_lang
      : ((window.transcriberSettings && window.transcriberSettings.target_lang !== "none" && window.transcriberSettings.target_lang) || "ru");
    rememberTtsVoice(settings.tts_engine, wsTgtLang, settings.tts_voice);
  }
  if (typeof refreshAllSlotTtsBadges === "function") {
    refreshAllSlotTtsBadges();
  }
  const optTtsEng = document.getElementById("optTtsEngine");
  if (optTtsEng && settings.tts_engine) {
    optTtsEng.value = settings.tts_engine;
  }
  if (typeof updateTtsApiKeyUI === "function") {
    updateTtsApiKeyUI(optTtsEng ? optTtsEng.value : (settings.tts_engine || "piper"));
  }
  const optTtsVoiWs = document.getElementById("optTtsVoice");
  if (optTtsVoiWs && (settings.tts_engine || settings.tts_voice) && typeof populateVoiceSelect === "function") {
    const effEngWs = settings.tts_engine || (optTtsEng ? optTtsEng.value : "piper");
    const effLangWs = (settings.target_lang && settings.target_lang !== "none")
      ? settings.target_lang
      : (typeof resolveCurrentTargetLang === "function" ? resolveCurrentTargetLang() : "ru");
    const effVoiWs = settings.tts_voice || getRememberedTtsVoice(effEngWs, effLangWs);
    populateVoiceSelect(optTtsVoiWs, effEngWs, effLangWs, effVoiWs, document.getElementById("ttsVoiceHint"));
  }
};

export const TTS_TEST_PHRASES = {
  ru: "Всем радиолюбителям, семьдесят три! Проверка голосового синтеза ProxDMR.",
  en: "To all radio amateurs, seventy-three! ProxDMR voice synthesis test.",
  uk: "Всім радіоаматорам, сімдесят три! Перевірка голосового синтезу ProxDMR.",
  de: "An alle Funkamateure, dreiundsiebzig! Test der ProxDMR-Sprachausgabe.",
  fr: "À tous les radioamateurs, soixante-treize ! Test de synthèse vocale ProxDMR.",
  es: "A todos los radioaficionados, setenta y tres! Prueba de síntesis de voz ProxDMR.",
  it: "A tutti i radioamatori, settantatré! Test di sintesi vocale ProxDMR.",
  pl: "Do wszystkich krótkofalowców, 73! Test syntezy mowy ProxDMR.",
  pt: "A todos os radioamadores, 73! Teste de síntese de voz ProxDMR.",
  nl: "Aan alle zendamateurs, 73! Test van ProxDMR-spraaksynthese.",
  tr: "Tüm amatör telsizcilere, 73! ProxDMR ses sentezi testi.",
  ja: "すべてのアマチュア無線家の皆様、73！ProxDMR音声合成テストです。",
  zh: "致全体业余无线电爱好者，73！ProxDMR语音合成测试。",
  ko: "모든 아마추어 무선사 여러분, 73! ProxDMR 음성 합성 테스트입니다.",
  cs: "Všem radioamatérům, 73! Test hlasové syntézy ProxDMR.",
  ro: "Către toți radioamatorii, 73! Test de sinteză vocală ProxDMR.",
  bg: "До всички радиолюбители, 73! Проверка на гласовия синтез ProxDMR.",
  el: "Προς όλους τους ραδιοερασιτέχνες, 73! Δοκιμή σύνθεσης φωνής ProxDMR.",
  hu: "Minden rádióamatőrnek, 73! A ProxDMR beszédszintézis tesztje.",
  sv: "Till alla radioamatörer, 73! Test av ProxDMR-talsyntes.",
  no: "Til alle radioamatører, 73! Test av ProxDMR-talesyntese.",
  fi: "Kaikille radioamatööreille, 73! ProxDMR-puhesynteesitesti.",
  da: "Til alle radioamatører, 73! Test af ProxDMR-talesyntese.",
  he: "לכל חובבי הרדיו, 73! בדיקת סינתזת דיבור ProxDMR.",
  ar: "إلى جميع هواة اللاسلكي، 73! اختبار تركيب الصوت ProxDMR."
};

export function cleanTextForClientTts(text, lang = "ru") {
  if (!text) return "";
  let s = String(text);
  s = s.replace(/<call>[^<]*<\/call>/gi, "");
  const l = (lang || "en").substring(0, 2).toLowerCase();
  if (l === "ru" || l === "bg") {
    s = s.replace(/\b73\b/g, "семьдесят три");
    s = s.replace(/\b88\b/g, "восемьдесят восемь");
  } else if (l === "uk") {
    s = s.replace(/\b73\b/g, "сімдесят три");
    s = s.replace(/\b88\b/g, "вісімдесят вісім");
  } else if (l === "fr") {
    s = s.replace(/\b73\b/g, "soixante-treize");
    s = s.replace(/\b88\b/g, "quatre-vingt-huit");
  } else if (l === "de") {
    s = s.replace(/\b73\b/g, "dreiundsiebzig");
    s = s.replace(/\b88\b/g, "achtundachtzig");
  } else if (l === "es") {
    s = s.replace(/\b73\b/g, "setenta y tres");
    s = s.replace(/\b88\b/g, "ochenta y ocho");
  } else if (l === "it") {
    s = s.replace(/\b73\b/g, "settantatré");
    s = s.replace(/\b88\b/g, "ottantotto");
  } else if (l === "nl") {
    s = s.replace(/\b73\b/g, "drieënzeventig");
    s = s.replace(/\b88\b/g, "achtentachtig");
  } else {
    s = s.replace(/\b73\b/g, "seventy-three");
    s = s.replace(/\b88\b/g, "eighty-eight");
  }
  return s.trim();
}
window.cleanTextForClientTts = cleanTextForClientTts;

export function deduplicateRepeatedPhrases(text, minWords = 1, maxWords = 5) {
  if (!text || typeof text !== "string") return "";
  let result = text;
  let changed = true;

  const norm = (w) => (w || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

  while (changed) {
    changed = false;
    const tokens = [];
    const re = /\S+/g;
    let match;
    while ((match = re.exec(result)) !== null) {
      tokens.push({ word: match[0], start: match.index, end: match.index + match[0].length });
    }
    if (tokens.length < 2) break;

    const normWords = tokens.map(t => norm(t.word));
    const nWords = tokens.length;
    let found = false;

    for (let n = maxWords; n >= minWords; n--) {
      if (found) break;
      for (let i = 0; i <= nWords - 2 * n; i++) {
        const target = normWords.slice(i, i + n);
        if (!target.some(Boolean)) continue;

        let count = 1;
        while (i + (count + 1) * n <= nWords) {
          const next = normWords.slice(i + count * n, i + (count + 1) * n);
          if (target.every((val, idx) => val === next[idx])) {
            count++;
          } else {
            break;
          }
        }

        if (count >= 2) {
          const startChar = tokens[i].start;
          const keepEndChar = tokens[i + n - 1].end;
          const discardEndChar = tokens[i + count * n - 1].end;

          let firstPart = result.substring(startChar, keepEndChar).replace(/[\s,;:–—-]+$/, "");
          const discardedPart = result.substring(keepEndChar, discardEndChar).trim();

          let tailPunct = "";
          for (const p of [".", "!", "?", ",", ";"]) {
            if (discardedPart.endsWith(p) && !firstPart.endsWith(p)) {
              tailPunct = p;
              break;
            }
          }

          const before = result.substring(0, startChar);
          const after = result.substring(discardEndChar);

          result = (before + firstPart + tailPunct + after)
            .replace(/[,:;]\s*([.!?])/g, "$1")
            .replace(/([.!?])\s*([.!?])/g, "$1")
            .replace(/,\s*,/g, ",")
            .replace(/\s+/g, " ")
            .trim();

          changed = true;
          found = true;
          break;
        }
      }
    }
  }
  return result;
}
window.deduplicateRepeatedPhrases = deduplicateRepeatedPhrases;

export const BCP47_LANG_MAP = {
  ru: "ru-RU",
  en: "en-US",
  uk: "uk-UA",
  de: "de-DE",
  fr: "fr-FR",
  es: "es-ES",
  it: "it-IT",
  pl: "pl-PL",
  pt: "pt-PT",
  nl: "nl-NL",
  tr: "tr-TR",
  ja: "ja-JP",
  zh: "zh-CN",
  ko: "ko-KR",
  cs: "cs-CZ",
  ro: "ro-RO",
  bg: "bg-BG",
  el: "el-GR",
  hu: "hu-HU",
  sv: "sv-SE",
  no: "nb-NO",
  fi: "fi-FI",
  da: "da-DK",
  he: "he-IL",
  ar: "ar-SA"
};

export function getTtsTestPhrase(lang = null) {
  const uiLang = (typeof window !== "undefined" && window.I18N && (window.I18N.currentLanguage || window.I18N.currentLang)) ||
                 (typeof localStorage !== "undefined" && localStorage.getItem("proxdmr_language")) ||
                 "ru";
  const code = (lang || uiLang || "ru").toLowerCase().trim();
  if (typeof window !== "undefined" && window.t && (!lang || code === uiLang)) {
    const fromI18n = window.t("transcriber.tts_test_phrase");
    if (fromI18n && fromI18n !== "transcriber.tts_test_phrase") {
      return fromI18n;
    }
  }
  return TTS_TEST_PHRASES[code] || TTS_TEST_PHRASES[uiLang] || TTS_TEST_PHRASES.en || TTS_TEST_PHRASES.ru;
}
window.getTtsTestPhrase = getTtsTestPhrase;

/**
 * Formats raw Gemini / TTS API errors into a short, clean, user-friendly localized message.
 * Never dumps raw JSON or technical stack traces to screen.
 * @param {string|object} rawError
 * @param {"tts"|"transcribe"} context
 * @returns {string} Clean localized message
 */
function formatGeminiError(rawError, context = "tts") {
  let errStr = "";
  if (!rawError) {
    errStr = "";
  } else if (typeof rawError === "string") {
    errStr = rawError;
  } else if (typeof rawError === "object") {
    errStr = rawError.message || rawError.detail || rawError.error || JSON.stringify(rawError);
  }
  const low = (errStr || "").toLowerCase();

  // 1. Quota / Rate limit (RESOURCE_EXHAUSTED / 429)
  if (
    low.includes("resource_exhausted") ||
    low.includes("429") ||
    low.includes("quota") ||
    low.includes("rate_limit") ||
    low.includes("rate-limit") ||
    low.includes("exceeded your current quota")
  ) {
    const retryMatch = errStr.match(/(?:retry\s+in|retry\s+after)\s+([\d\.]+)\s*s?/i);
    if (retryMatch && retryMatch[1]) {
      const sec = Math.ceil(parseFloat(retryMatch[1]));
      if (!isNaN(sec) && sec > 0) {
        if (typeof window.t === "function") {
          const trans = window.t("gemini_err.quota_retry", { sec });
          if (trans && trans !== "gemini_err.quota_retry") return trans;
        }
        return _geminiErrFallback("quota_retry", { sec });
      }
    }
    return _geminiErrLocalized("gemini_err.quota", "quota");
  }

  // 2. Overloaded server (503 / UNAVAILABLE / high demand)
  if (
    low.includes("503") ||
    low.includes("unavailable") ||
    low.includes("overloaded") ||
    low.includes("high demand") ||
    low.includes("temporarily unavailable")
  ) {
    return _geminiErrLocalized("gemini_err.overloaded", "overloaded");
  }

  // 3. Invalid API key (API_KEY_INVALID / 400 / key not valid)
  if (
    low.includes("api_key_invalid") ||
    low.includes("api key not valid") ||
    low.includes("invalid api key") ||
    low.includes("key expired") ||
    low.includes("не указан api ключ")
  ) {
    return _geminiErrLocalized("gemini_err.invalid_key", "invalid_key");
  }

  // 4. Permission Denied (403 / PERMISSION_DENIED)
  if (
    low.includes("permission_denied") ||
    low.includes("403") ||
    low.includes("access denied") ||
    low.includes("forbidden")
  ) {
    return _geminiErrLocalized("gemini_err.permission_denied", "permission_denied");
  }

  // 5. Model Not Found / Unsupported (404 / NOT_FOUND)
  if (
    low.includes("not_found") ||
    low.includes("404") ||
    low.includes("not found") ||
    low.includes("not supported for this model")
  ) {
    return _geminiErrLocalized("gemini_err.model_not_found", "model_not_found");
  }

  // 6. Timeout (504 / DEADLINE_EXCEEDED / timeout)
  if (
    low.includes("deadline_exceeded") ||
    low.includes("504") ||
    low.includes("timeout") ||
    low.includes("таймаут")
  ) {
    return _geminiErrLocalized("gemini_err.timeout", "timeout");
  }

  // 7. Network / connection
  if (
    low.includes("network") ||
    low.includes("сеть") ||
    low.includes("сетев") ||
    low.includes("urlerror") ||
    low.includes("failed to fetch") ||
    low.includes("connection refused") ||
    low.includes("econnrefused")
  ) {
    return _geminiErrLocalized("gemini_err.network", "network");
  }

  // 8. Safety Filter Block
  if (
    low.includes("safety") ||
    low.includes("blockreason") ||
    low.includes("блокировк") ||
    low.includes("фильтр")
  ) {
    return _geminiErrLocalized("gemini_err.safety", "safety");
  }

  // 9. Internal error (500 / INTERNAL)
  if (low.includes("500") || low.includes("internal")) {
    return _geminiErrLocalized("gemini_err.internal", "internal");
  }

  // 10. Default fallback
  const fbType = (context === "transcribe") ? "transcribe_fail" : "tts_fail";
  return _geminiErrLocalized(`gemini_err.${fbType}`, fbType);
}
function _geminiErrLocalized(i18nKey, fbKey, params = {}) {
  if (typeof window.t === "function") {
    const trans = window.t(i18nKey, params);
    if (trans && trans !== i18nKey) return trans;
  }
  return _geminiErrFallback(fbKey, params);
}
function _geminiErrFallback(fbKey, params = {}) {
  const lang = ((typeof window !== "undefined" && window.I18N && (window.I18N.currentLanguage || window.I18N.currentLang)) || "en").slice(0, 2).toLowerCase();
  const sec = params.sec ?? "";
  const table = {
    quota_retry: {
      en: `API quota exceeded (retry in ${sec}s)`, ru: `Исчерпан лимит API (повтор через ${sec} с)`,
      de: `API-Kontingent erschöpft (in ${sec}s wiederholen)`, es: `Cuota API agotada (reintentar en ${sec}s)`,
      fr: `Quota API dépassé (réessayer dans ${sec}s)`, it: `Quota API esaurita (riprova tra ${sec}s)`,
      nl: `API-quotum overschreden (opnieuw proberen over ${sec}s)`, uk: `Вичерпано ліміт API (повтор через ${sec} с)`
    },
    quota: {
      en: "API quota exceeded", ru: "Исчерпан лимит API", de: "API-Kontingent erschöpft",
      es: "Cuota API agotada", fr: "Quota API dépassé", it: "Quota API esaurita",
      nl: "API-quotum overschreden", uk: "Вичерпано ліміт API"
    },
    overloaded: {
      en: "Server overloaded, please retry later", ru: "Сервер перегружен, повторите позже",
      de: "Server überlastet, bitte später versuchen", es: "Servidor sobrecargado, inténtelo más tarde",
      fr: "Serveur surchargé, réessayez plus tard", it: "Server sovraccarico, riprova più tardi",
      nl: "Server overbelast, probeer het later opnieuw", uk: "Сервер перевантажений, повторіть пізніше"
    },
    invalid_key: {
      en: "Invalid API key", ru: "Неверный API ключ", de: "Ungültiger API-Schlüssel",
      es: "Clave API no válida", fr: "Clé API invalide", it: "Chiave API non valida",
      nl: "Ongeldige API-sleutel", uk: "Невірний ключ API"
    },
    permission_denied: {
      en: "Access denied (check API key)", ru: "Доступ запрещен (проверьте ключ API)",
      de: "Zugriff verweigert (API-Schlüssel prüfen)", es: "Acceso denegado (verifique la clave API)",
      fr: "Accès refusé (vérifiez la clé API)", it: "Accesso negato (controlla la chiave API)",
      nl: "Toegang geweigerd (controleer API-sleutel)", uk: "Доступ заборонено (перевірте ключ API)"
    },
    model_not_found: {
      en: "Model unavailable or not found", ru: "Модель недоступна или не найдена",
      de: "Modell nicht verfügbar oder nicht gefunden", es: "Modelo no disponible o no encontrado",
      fr: "Modèle indisponible ou introuvable", it: "Modello non disponibile o non trovato",
      nl: "Model niet beschikbaar of niet gevonden", uk: "Модель недоступна або не знайдена"
    },
    timeout: {
      en: "Server connection timeout", ru: "Таймаут соединения с сервером",
      de: "Server-Verbindungs-Timeout", es: "Tiempo de conexión con el servidor agotado",
      fr: "Délai de connexion dépassé", it: "Timeout connessione al server",
      nl: "Time-out van serververbinding", uk: "Таймаут з'єднання з сервером"
    },
    network: {
      en: "Network or connection error", ru: "Ошибка сети или соединения",
      de: "Netzwerk- oder Verbindungsfehler", es: "Error de red o conexión",
      fr: "Erreur de réseau ou de connexion", it: "Errore di rete o di connessione",
      nl: "Netwerk- of verbindingsfout", uk: "Помилка мережі або з'єднання"
    },
    safety: {
      en: "Blocked by safety filter", ru: "Заблокировано фильтром безопасности",
      de: "Durch Sicherheitsfilter blockiert", es: "Bloqueado por el filtro de seguridad",
      fr: "Bloqué par le filtre de sécurité", it: "Bloccato dal filtro di sicurezza",
      nl: "Geblokkeerd door veiligheidsfilter", uk: "Заблоковано фільтром безпеки"
    },
    internal: {
      en: "Internal Gemini server error", ru: "Внутренняя ошибка сервера Gemini",
      de: "Interner Gemini-Serverfehler", es: "Error interno del servidor Gemini",
      fr: "Erreur interne du serveur Gemini", it: "Errore interno del server Gemini",
      nl: "Interne Gemini-serverfout", uk: "Внутрішня помилка сервера Gemini"
    },
    transcribe_fail: {
      en: "Speech transcription error", ru: "Сбой транскрибации речи",
      de: "Spracherkennungsfehler", es: "Error de transcripción de voz",
      fr: "Erreur de reconnaissance vocale", it: "Errore di riconoscimento vocale",
      nl: "Fout bij spraaktranscriptie", uk: "Збій розпізнавання мовлення"
    },
    tts_fail: {
      en: "Speech synthesis error", ru: "Сбой синтеза речи",
      de: "Sprachsynthesefehler", es: "Error de síntesis de voz",
      fr: "Échec de la synthèse vocale", it: "Errore di sintesi vocale",
      nl: "Fout bij spraaksynthese", uk: "Збій синтезу мовлення"
    }
  };
  const entry = table[fbKey];
  return (entry && (entry[lang] || entry.en)) || "";
}
window.formatGeminiError = formatGeminiError;
if (window.__proxdmr) window.__proxdmr.formatGeminiError = formatGeminiError;

export function resolveCurrentTargetLang() {
  const optNoTranslate = document.getElementById("optTranscriberNoTranslate");
  const optTargetLang = document.getElementById("optTranscriberTargetLang");
  if (optNoTranslate && optNoTranslate.checked) {
    return "ru";
  }
  if (optTargetLang && optTargetLang.value && optTargetLang.value !== "none") {
    return optTargetLang.value;
  }
  if (window.transcriberSettings && window.transcriberSettings.target_lang && window.transcriberSettings.target_lang !== "none") {
    return window.transcriberSettings.target_lang;
  }
  return "ru";
}
window.resolveCurrentTargetLang = resolveCurrentTargetLang;

const SUPPORTED_TARGET_LANGUAGES = [
  { code: "en", flag: "🇬🇧", native: "English", en: "English" },
  { code: "uk", flag: "🇺🇦", native: "Українська", en: "Ukrainian" },
  { code: "de", flag: "🇩🇪", native: "Deutsch", en: "German" },
  { code: "fr", flag: "🇫🇷", native: "Français", en: "French" },
  { code: "es", flag: "🇪🇸", native: "Español", en: "Spanish" },
  { code: "it", flag: "🇮🇹", native: "Italiano", en: "Italian" },
  { code: "ru", flag: "🇷🇺", native: "Русский", en: "Russian" },
  { code: "pl", flag: "🇵🇱", native: "Polski", en: "Polish" },
  { code: "pt", flag: "🇵🇹", native: "Português", en: "Portuguese" },
  { code: "nl", flag: "🇳🇱", native: "Nederlands", en: "Dutch" },
  { code: "tr", flag: "🇹🇷", native: "Türkçe", en: "Turkish" },
  { code: "ja", flag: "🇯🇵", native: "日本語", en: "Japanese" },
  { code: "zh", flag: "🇨🇳", native: "中文", en: "Chinese" },
  { code: "ko", flag: "🇰🇷", native: "한국어", en: "Korean" },
  { code: "cs", flag: "🇨🇿", native: "Čeština", en: "Czech" },
  { code: "ro", flag: "🇷🇴", native: "Română", en: "Romanian" },
  { code: "bg", flag: "🇧🇬", native: "Български", en: "Bulgarian" },
  { code: "el", flag: "🇬🇷", native: "Ελληνικά", en: "Greek" },
  { code: "hu", flag: "🇭🇺", native: "Magyar", en: "Hungarian" },
  { code: "sv", flag: "🇸🇪", native: "Svenska", en: "Swedish" },
  { code: "no", flag: "🇳🇴", native: "Norsk", en: "Norwegian" },
  { code: "fi", flag: "🇫🇮", native: "Suomi", en: "Finnish" },
  { code: "da", flag: "🇩🇰", native: "Dansk", en: "Danish" },
  { code: "he", flag: "🇮🇱", native: "עברית", en: "Hebrew" },
  { code: "ar", flag: "🇸🇦", native: "العربية", en: "Arabic" }
];

const DEFAULT_LANGUAGE_CAPABILITIES = {
  catalog: [
    ...SUPPORTED_TARGET_LANGUAGES,
    { code: "vi", flag: "🇻🇳", native: "Tiếng Việt", en: "Vietnamese", iso3: "VIE" },
    { code: "th", flag: "🇹🇭", native: "ไทย", en: "Thai", iso3: "THA" },
    { code: "id", flag: "🇮🇩", native: "Bahasa Indonesia", en: "Indonesian", iso3: "IND" },
    { code: "fa", flag: "🇮🇷", native: "فارسی", en: "Persian", iso3: "FAS" },
    { code: "ms", flag: "🇲🇾", native: "Bahasa Melayu", en: "Malay", iso3: "MSA" },
    { code: "hi", flag: "🇮🇳", native: "हिन्दी", en: "Hindi", iso3: "HIN" },
    { code: "tl", flag: "🇵🇭", native: "Filipino", en: "Filipino", iso3: "FIL" },
    { code: "be", flag: "🇧🇾", native: "Беларуская", en: "Belarusian", iso3: "BEL" },
    { code: "sk", flag: "🇸🇰", native: "Slovenčina", en: "Slovak", iso3: "SLK" },
    { code: "sl", flag: "🇸🇮", native: "Slovenščina", en: "Slovenian", iso3: "SLV" },
    { code: "hr", flag: "🇭🇷", native: "Hrvatski", en: "Croatian", iso3: "HRV" },
    { code: "sr", flag: "🇷🇸", native: "Српски", en: "Serbian", iso3: "SRP" },
    { code: "bs", flag: "🇧🇦", native: "Bosanski", en: "Bosnian", iso3: "BOS" },
    { code: "mk", flag: "🇲🇰", native: "Македонски", en: "Macedonian", iso3: "MKD" },
    { code: "lt", flag: "🇱🇹", native: "Lietuvių", en: "Lithuanian", iso3: "LIT" },
    { code: "lv", flag: "🇱🇻", native: "Latviešu", en: "Latvian", iso3: "LAV" },
    { code: "et", flag: "🇪🇪", native: "Eesti", en: "Estonian", iso3: "EST" },
    { code: "ca", flag: "🇪🇸", native: "Català", en: "Catalan", iso3: "CAT" },
    { code: "gl", flag: "🇪🇸", native: "Galego", en: "Galician", iso3: "GLG" },
    { code: "eu", flag: "🇪🇸", native: "Euskara", en: "Basque", iso3: "EUS" },
    { code: "kk", flag: "🇰🇿", native: "Қазақша", en: "Kazakh", iso3: "KAZ" },
    { code: "az", flag: "🇦🇿", native: "Azərbaycanca", en: "Azerbaijani", iso3: "AZE" },
    { code: "ka", flag: "🇬🇪", native: "ქართული", en: "Georgian", iso3: "KAT" },
    { code: "hy", flag: "🇦🇲", native: "Հայերեն", en: "Armenian", iso3: "HYE" },
    { code: "sq", flag: "🇦🇱", native: "Shqip", en: "Albanian", iso3: "SQI" },
    { code: "is", flag: "🇮🇸", native: "Íslenska", en: "Icelandic", iso3: "ISL" },
    { code: "af", flag: "🇿🇦", native: "Afrikaans", en: "Afrikaans", iso3: "AFR" },
    { code: "bn", flag: "🇧🇩", native: "বাংলা", en: "Bengali", iso3: "BEN" },
    { code: "ur", flag: "🇵🇰", native: "اردو", en: "Urdu", iso3: "URD" },
    { code: "ta", flag: "🇮🇳", native: "தமிழ்", en: "Tamil", iso3: "TAM" },
    { code: "mr", flag: "🇮🇳", native: "मराठी", en: "Marathi", iso3: "MAR" },
    { code: "uz", flag: "🇺🇿", native: "Oʻzbekcha", en: "Uzbek", iso3: "UZB" },
    { code: "ky", flag: "🇰🇬", native: "Кыргызча", en: "Kyrgyz", iso3: "KIR" },
    { code: "mn", flag: "🇲🇳", native: "Монгол", en: "Mongolian", iso3: "MON" },
    { code: "ne", flag: "🇳🇵", native: "नेपाली", en: "Nepali", iso3: "NEP" },
    { code: "lo", flag: "🇱🇦", native: "ລາວ", en: "Lao", iso3: "LAO" },
    { code: "sw", flag: "🇰🇪", native: "Kiswahili", en: "Swahili", iso3: "SWA" },
    { code: "cy", flag: "🏴", native: "Cymraeg", en: "Welsh", iso3: "CYM" },
    { code: "ga", flag: "🇮🇪", native: "Gaeilge", en: "Irish", iso3: "GLE" },
    { code: "mt", flag: "🇲🇹", native: "Malti", en: "Maltese", iso3: "MLT" }
  ],
  translators: {
    qwen: ["en","uk","de","fr","es","it","ru","pl","pt","nl","tr","ja","zh","ko","cs","ro","bg","el","hu","sv","no","fi","da","he","ar","vi","th","id","fa"],
    groq: ["en","uk","de","fr","es","it","ru","pl","pt","nl","tr","ja","zh","ko","cs","ro","bg","el","hu","sv","no","fi","da","he","ar","vi","th","id","fa","ms","hi","tl","be","sk","sl","hr","sr","bs","mk","lt","lv","et","ca","gl","eu","kk","az","ka","hy","sq","is"],
    gemini: ["en","uk","de","fr","es","it","ru","pl","pt","nl","tr","ja","zh","ko","cs","ro","bg","el","hu","sv","no","fi","da","he","ar","vi","th","id","fa","ms","hi","tl","be","sk","sl","hr","sr","bs","mk","lt","lv","et","ca","gl","eu","kk","az","ka","hy","sq","is","af","bn","ur","ta","mr","uz","ky","mn","ne","lo","sw","cy","ga","mt"]
  },
  asr_ui: {
    rumble: ["en","uk","de","fr","es","it","ru","pl","pt","nl","tr","ja","zh","ko","cs","ro","el","hu","sv","fi","da","ar","vi","th","id","fa","ms","hi","tl","mk"],
    groq: ["en","uk","de","fr","es","it","ru","pl","pt","nl","tr","ja","zh","ko","cs","ro","bg","el","hu","sv","no","fi","da","he","ar","vi","th","id","fa","ms","hi","tl","be","sk","sl","hr","sr","bs","mk","lt","lv","et","ca","gl","eu","kk","az","ka","hy","sq","is","af","bn","ur","ta","mr","uz","mn","ne","lo","sw","cy","mt"],
    gemini: ["en","uk","de","fr","es","it","ru","pl","pt","nl","tr","ja","zh","ko","cs","ro","bg","el","hu","sv","no","fi","da","he","ar","vi","th","id","fa","ms","hi","tl","be","sk","sl","hr","sr","bs","mk","lt","lv","et","ca","gl","eu","kk","az","ka","hy","sq","is","af","bn","ur","ta","mr","uz","ky","mn","ne","lo","sw","cy","ga","mt"]
  },
  asr_native: {
    rumble: ["en","uk","de","fr","es","it","ru","pl","pt","nl","tr","ja","zh","ko","cs","ro","el","hu","sv","fi","da","ar","vi","th","id","fa","ms","hi","tl","mk"],
    groq: ["en","uk","de","fr","es","it","ru","pl","pt","nl","tr","ja","zh","ko","cs","ro","bg","el","hu","sv","no","fi","da","he","ar","vi","th","id","fa","ms","hi","tl","be","sk","sl","hr","sr","bs","mk","lt","lv","et","ca","gl","eu","kk","az","ka","hy","sq","is","af","bn","ur","ta","mr","uz","mn","ne","lo","sw","cy","mt"],
    gemini: ["en","uk","de","fr","es","it","ru","pl","pt","nl","tr","ja","zh","ko","cs","ro","bg","el","hu","sv","no","fi","da","he","ar","vi","th","id","fa","ms","hi","tl","be","sk","sl","hr","sr","bs","mk","lt","lv","et","ca","gl","eu","kk","az","ka","hy","sq","is","af","bn","ur","ta","mr","uz","ky","mn","ne","lo","sw","cy","ga","mt"]
  },
  closest_chain: {
    be: ["ru","uk","pl"], bg: ["mk","ru","uk"], mk: ["bg","sr","ru"], sr: ["mk","hr","ru","cs"],
    hr: ["cs","pl","mk","sr"], bs: ["hr","cs","mk","sr"], sl: ["hr","cs","pl"], sk: ["cs","pl","ru"],
    no: ["da","sv","de"], is: ["da","no","sv"], af: ["nl","de","en"], ca: ["es","fr","it"],
    gl: ["pt","es","fr"], eu: ["es","fr"], et: ["fi","de","ru"], lt: ["pl","cs","de","ru"],
    lv: ["cs","pl","de","ru"], sq: ["it","el","ro"], mt: ["it","ar","en"], cy: ["en","fr"],
    ga: ["en","cy"], he: ["ar","en"], ka: ["ru","tr","el"], hy: ["ru","el","tr"],
    az: ["tr","ru","fa"], uz: ["tr","ru","fa"], kk: ["ru","tr"], ky: ["kk","ru","tr"],
    mn: ["ru","zh"], ur: ["hi","fa","ar"], mr: ["hi","en"], ne: ["hi","en"],
    bn: ["hi","en"], ta: ["hi","en"], lo: ["th","vi"], sw: ["en","ar"]
  },
  aliases: { fil: "tl", iw: "he", nb: "no", nn: "no" }
};

let liveLanguageCapabilities = DEFAULT_LANGUAGE_CAPABILITIES;

function setLiveLanguageCapabilities(caps) {
  if (!caps || !Array.isArray(caps.catalog) || !caps.translators) return;
  liveLanguageCapabilities = caps;
  caps.catalog.forEach(item => {
    if (item && item.code && item.iso3) {
      LANG_3LETTER_MAP[item.code] = item.iso3;
    }
  });
}

function getLangMetaMap() {
  const map = {};
  const list = (liveLanguageCapabilities && liveLanguageCapabilities.catalog) || DEFAULT_LANGUAGE_CAPABILITIES.catalog;
  list.forEach(item => {
    if (item && item.code) map[item.code] = item;
  });
  return map;
}

function normalizeClientLangCode(code) {
  const raw = String(code || "").trim().toLowerCase();
  if (!raw || raw === "auto" || raw === "none") return "";
  const aliases = (liveLanguageCapabilities && liveLanguageCapabilities.aliases) || DEFAULT_LANGUAGE_CAPABILITIES.aliases || {};
  if (aliases[raw]) return aliases[raw];
  return raw.slice(0, 2);
}

function resolveAsrFallbackClient(sourceIso2, asrEngine) {
  const canonical = normalizeClientLangCode(sourceIso2);
  if (!canonical) return { code: null, isFallback: false };
  const eng = String(asrEngine || "groq").trim().toLowerCase();
  const nativeMap = (liveLanguageCapabilities && liveLanguageCapabilities.asr_native) || DEFAULT_LANGUAGE_CAPABILITIES.asr_native;
  const nativeArr = nativeMap && nativeMap[eng];
  if (!Array.isArray(nativeArr) || nativeArr.length === 0) {
    return { code: canonical, isFallback: false };
  }
  const nativeSet = new Set(nativeArr);
  if (nativeSet.has(canonical)) {
    return { code: canonical, isFallback: false };
  }
  const chainMap = (liveLanguageCapabilities && liveLanguageCapabilities.closest_chain) || DEFAULT_LANGUAGE_CAPABILITIES.closest_chain || {};
  const visited = new Set([canonical]);
  const queue = [...(chainMap[canonical] || [])];
  while (queue.length > 0) {
    const cand = queue.shift();
    if (!cand || visited.has(cand)) continue;
    visited.add(cand);
    if (nativeSet.has(cand)) {
      return { code: cand, isFallback: true };
    }
    const nextList = chainMap[cand] || [];
    for (const nxt of nextList) {
      if (nxt && !visited.has(nxt)) queue.push(nxt);
    }
  }
  return { code: null, isFallback: true };
}

function getSourceLanguagesForContext(transEngine, recEngine, isNoTranslate) {
  const caps = liveLanguageCapabilities || DEFAULT_LANGUAGE_CAPABILITIES;
  const metaMap = getLangMetaMap();
  let codes = null;
  if (isNoTranslate) {
    const rEng = String(recEngine || "groq").trim().toLowerCase();
    codes = (caps.asr_ui && caps.asr_ui[rEng]) || (caps.asr_ui && caps.asr_ui.groq);
  } else {
    const tEng = String(transEngine || "groq").trim().toLowerCase();
    codes = (caps.translators && caps.translators[tEng]) || (caps.translators && caps.translators.groq);
  }
  if (!Array.isArray(codes) || codes.length === 0) {
    return SUPPORTED_TARGET_LANGUAGES;
  }
  return codes.map(c => metaMap[c]).filter(Boolean);
}

function formatLocalizedLangName(code) {
  const curLang = (window.I18N && window.I18N.currentLanguage) || "ru";
  const metaMap = getLangMetaMap();
  const meta = metaMap[code];
  try {
    const dn = new Intl.DisplayNames([curLang], { type: "language" });
    const tr = dn.of(code);
    if (tr) return tr.charAt(0).toUpperCase() + tr.slice(1);
  } catch (_) {}
  return (meta && (meta.native || meta.en)) || String(code || "").toUpperCase();
}

function getAsrEngineShortLabel(recEngine) {
  const eng = String(recEngine || "groq").trim().toLowerCase();
  if (eng === "rumble") return "Rumble-2-Flash";
  if (eng === "groq") return "Groq Whisper";
  if (eng === "gemini") return "Gemini ASR";
  return eng.toUpperCase();
}

function updateSourceLangFallbackHint(hintEl, sourceCode, recEngine) {
  if (!hintEl) return;
  const canonical = normalizeClientLangCode(sourceCode);
  if (!canonical) {
    hintEl.style.display = "none";
    hintEl.textContent = "";
    return;
  }
  const res = resolveAsrFallbackClient(canonical, recEngine);
  if (!res.isFallback || !res.code || res.code === canonical) {
    hintEl.style.display = "none";
    hintEl.textContent = "";
    return;
  }
  const engLabel = getAsrEngineShortLabel(recEngine);
  const srcName = formatLocalizedLangName(canonical);
  const fbName = `${formatLocalizedLangName(res.code)} (${get3LetterLangCode(res.code)})`;
  const msg = window.t
    ? window.t(
        "transcriber.source_lang_asr_fallback",
        { engine: engLabel, source: srcName, fallback: fbName },
        `⚡ ${engLabel} не поддерживает «${srcName}» напрямую — для распознавания речи будет использован ближайший язык: ${fbName}.`
      )
    : `⚡ ${engLabel} не поддерживает «${srcName}» напрямую — для распознавания речи будет использован ближайший язык: ${fbName}.`;
  hintEl.textContent = msg;
  hintEl.style.display = "block";
}

const LANG_3LETTER_MAP = {
  "ru": "RUS",
  "en": "ENG",
  "uk": "UKR",
  "de": "DEU",
  "fr": "FRA",
  "es": "ESP",
  "it": "ITA",
  "pl": "POL",
  "pt": "POR",
  "nl": "NLD",
  "tr": "TUR",
  "ja": "JPN",
  "zh": "CHN",
  "ko": "KOR",
  "cs": "CZE",
  "ro": "RON",
  "bg": "BUL",
  "el": "GRE",
  "hu": "HUN",
  "sv": "SWE",
  "no": "NOR",
  "fi": "FIN",
  "da": "DAN",
  "he": "HEB",
  "ar": "ARA",
  "vi": "VIE",
  "th": "THA",
  "id": "IND",
  "fa": "FAS",
  "ms": "MSA",
  "hi": "HIN",
  "tl": "FIL",
  "be": "BEL",
  "sk": "SLK",
  "sl": "SLV",
  "hr": "HRV",
  "sr": "SRP",
  "bs": "BOS",
  "mk": "MKD",
  "lt": "LIT",
  "lv": "LAV",
  "et": "EST",
  "ca": "CAT",
  "gl": "GLG",
  "eu": "EUS",
  "kk": "KAZ",
  "az": "AZE",
  "ka": "KAT",
  "hy": "HYE",
  "sq": "SQI",
  "is": "ISL",
  "af": "AFR",
  "bn": "BEN",
  "ur": "URD",
  "ta": "TAM",
  "mr": "MAR",
  "uz": "UZB",
  "ky": "KIR",
  "mn": "MON",
  "ne": "NEP",
  "lo": "LAO",
  "sw": "SWA",
  "cy": "CYM",
  "ga": "GLE",
  "mt": "MLT",
  "none": "RAW"
};

function get3LetterLangCode(code) {
  if (!code) return "RUS";
  const c = String(code).trim().toLowerCase();
  if (c === "none" || c === "off" || c === "raw" || c === "direct") return "RAW";
  if (LANG_3LETTER_MAP[c]) return LANG_3LETTER_MAP[c];
  if (c.length === 2 && LANG_3LETTER_MAP[c]) return LANG_3LETTER_MAP[c];
  if (c.length === 3) return c.toUpperCase();
  return c.slice(0, 3).toUpperCase();
}
window.get3LetterLangCode = get3LetterLangCode;
window.LANG_3LETTER_MAP = LANG_3LETTER_MAP;

const PROXDMR_SEARCH_LOCALES = ["en", "ru", "uk", "de", "es", "fr", "it", "nl"];
const _langDisplayNamesCache = {};

function _getCachedLangDisplayNames(locale) {
  if (Object.prototype.hasOwnProperty.call(_langDisplayNamesCache, locale)) {
    return _langDisplayNamesCache[locale];
  }
  let dn = null;
  try {
    if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
      dn = new Intl.DisplayNames([locale], { type: "language" });
    }
  } catch (_) {}
  _langDisplayNamesCache[locale] = dn;
  return dn;
}

function buildLangSearchKeywords(langObj, curLang) {
  if (!langObj || !langObj.code) return "";
  const parts = new Set();
  const code = String(langObj.code).toLowerCase();
  parts.add(code);
  const iso3 = get3LetterLangCode(code);
  if (iso3) parts.add(iso3.toLowerCase());
  if (langObj.native) parts.add(String(langObj.native));
  if (langObj.en) parts.add(String(langObj.en));

  const locales = PROXDMR_SEARCH_LOCALES.includes(curLang)
    ? PROXDMR_SEARCH_LOCALES
    : [curLang, ...PROXDMR_SEARCH_LOCALES];
  for (let i = 0; i < locales.length; i++) {
    const dn = _getCachedLangDisplayNames(locales[i]);
    if (!dn) continue;
    try {
      const name = dn.of(code);
      if (name) parts.add(name);
    } catch (_) {}
  }
  return Array.from(parts).join(" ");
}

function renderSourceLangSelect(selectEl, opts = {}) {
  const el = selectEl || document.getElementById("optTranscriberSourceLang");
  if (!el) return;

  el.dataset.pxiSearchable = "true";
  el.dataset.pxiSearchPlaceholder = window.t
    ? window.t("transcriber.source_lang_search_placeholder", {}, "Поиск языка / Search language...")
    : "Поиск языка / Search language...";

  const optTransEngEl = document.getElementById("optTranslationEngine");
  const optRecEngEl = document.getElementById("optTranscriberEngine");
  const optNoTransEl = document.getElementById("optTranscriberNoTranslate");
  const s = window.transcriberSettings || {};

  const transEngine = (
    opts.translationEngine ||
    (optTransEngEl && optTransEngEl.value) ||
    s.translation_engine ||
    "groq"
  ).toLowerCase();
  const recEngine = (
    opts.recEngine ||
    (optRecEngEl && optRecEngEl.value) ||
    s.transcriber_engine ||
    "groq"
  ).toLowerCase();
  const isNoTranslate = (opts.isNoTranslate !== undefined)
    ? Boolean(opts.isNoTranslate)
    : Boolean((optNoTransEl && optNoTransEl.checked) || s.target_lang === "none");

  const rawDesired = (opts.desiredValue !== undefined && opts.desiredValue !== null)
    ? opts.desiredValue
    : (el.value || s.source_lang || "auto");
  const desiredVal = (String(rawDesired).trim().toLowerCase() === "auto" || !rawDesired)
    ? "auto"
    : (normalizeClientLangCode(rawDesired) || "auto");

  const langs = getSourceLanguagesForContext(transEngine, recEngine, isNoTranslate);
  const curLang = (window.I18N && window.I18N.currentLanguage) || "ru";
  const langDisplay = _getCachedLangDisplayNames(curLang);

  el.innerHTML = "";
  const autoOpt = document.createElement("option");
  autoOpt.value = "auto";
  autoOpt.textContent = "AUTO mode";
  autoOpt.dataset.search = "auto авто автоматический автоматичний automatisch automatico automatique automaticamente automatisch";
  el.appendChild(autoOpt);

  let matched = (desiredVal === "auto");
  langs.forEach(l => {
    if (!l || !l.code || l.code === "none") return;
    const opt = document.createElement("option");
    opt.value = l.code;
    let localizedName = "";
    if (langDisplay) {
      try {
        const trans = langDisplay.of(l.code);
        if (trans) {
          localizedName = trans.charAt(0).toUpperCase() + trans.slice(1);
        }
      } catch (_) {}
    }
    if (localizedName && localizedName.toLowerCase() !== l.native.toLowerCase()) {
      opt.textContent = `${l.flag} ${l.native} (${localizedName})`;
    } else {
      opt.textContent = `${l.flag} ${l.native}`;
    }
    opt.dataset.search = buildLangSearchKeywords(l, curLang);
    if (l.code === desiredVal) {
      opt.selected = true;
      matched = true;
    }
    el.appendChild(opt);
  });

  if (!matched) {
    autoOpt.selected = true;
    el.value = "auto";
  } else {
    el.value = desiredVal;
  }

  const hintEl = opts.hintEl || (el.id === "optTranscriberSourceLang" ? document.getElementById("hintTranscriberSourceAsrFallback") : null);
  updateSourceLangFallbackHint(hintEl, el.value, recEngine);
}
window.renderSourceLangSelect = renderSourceLangSelect;

function renderTargetLangSelect(selectEl) {
  const el = selectEl || document.getElementById("optTranscriberTargetLang");
  if (!el) return;
  const curVal = el.value || (window.transcriberSettings && window.transcriberSettings.target_lang) || "ru";
  const curLang = (window.I18N && window.I18N.currentLanguage) || "ru";
  let langDisplay = null;
  try {
    langDisplay = new Intl.DisplayNames([curLang], { type: 'language' });
  } catch (_) {}

  el.innerHTML = "";
  SUPPORTED_TARGET_LANGUAGES.forEach(l => {
    const opt = document.createElement("option");
    opt.value = l.code;
    let localizedName = "";
    if (langDisplay) {
      try {
        const trans = langDisplay.of(l.code);
        if (trans) {
          localizedName = trans.charAt(0).toUpperCase() + trans.slice(1);
        }
      } catch (_) {}
    }
    if (localizedName && localizedName.toLowerCase() !== l.native.toLowerCase()) {
      opt.textContent = `${l.flag} ${l.native} (${localizedName})`;
    } else {
      opt.textContent = `${l.flag} ${l.native}`;
    }
    if (l.code === curVal) {
      opt.selected = true;
    }
    el.appendChild(opt);
  });
  if (curVal && curVal !== "none" && !Array.from(el.options).some(o => o.value === curVal)) {
    const opt = document.createElement("option");
    opt.value = curVal;
    opt.textContent = curVal.toUpperCase();
    opt.selected = true;
    el.appendChild(opt);
  }
}
window.renderTargetLangSelect = renderTargetLangSelect;

function safeEscapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getSlotTranscribeKey(hid, slot) {
  return `proxdmr_transcribe_${resolveHotspotId(hid)}_ts${slot}`;
}

function isSlotTranscribeActive(hid, slot) {
  const key = getSlotTranscribeKey(hid, slot);
  const val = localStorage.getItem(key);
  if (val !== null) return val === "1";
  // Migration: fallback to legacy global key if on default hotspot
  const legacy = localStorage.getItem(`proxdmr_transcribe_ts${slot}`);
  if (legacy === "1" && resolveHotspotId(hid) === "default") {
    return true;
  }
  return false;
}

// ── Slot TTS (Voice Synthesis) Helpers ─────────────────────────────────────
function getSlotTtsKey(hid, slot) {
  return `proxdmr_tts_${resolveHotspotId(hid)}_ts${slot}`;
}

function isSlotTtsActive(hid, slot) {
  try {
    const key = getSlotTtsKey(hid, slot);
    const val = localStorage.getItem(key);
    if (val !== null) return val === "1";
    const legacy = localStorage.getItem(`proxdmr_tts_ts${slot}`);
    if (legacy === "1" && resolveHotspotId(hid) === "default") {
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}


function _isSingleChannelTranscribeContext(elOrHid) {
  if (elOrHid && typeof elOrHid === "object" && elOrHid.nodeType === 1) {
    if (elOrHid.classList.contains("vfo-ysf-row") || elOrHid.classList.contains("vfo-allstar-row")) {
      return true;
    }
    const card = elOrHid.closest(".radio-container");
    if (card) {
      const cNet = String(card.dataset.networkType || "").toLowerCase();
      if (card.classList.contains("card-net-ysf") || card.classList.contains("card-net-m17") || card.classList.contains("card-net-allstar") || cNet === "ysf" || cNet === "m17" || cNet === "allstar") {
        return true;
      }
      if (cNet && cNet !== "ysf" && cNet !== "m17" && cNet !== "allstar") return false;
      elOrHid = card.dataset.hotspotId || null;
    }
  }
  const hidStr = elOrHid ? resolveHotspotId(elOrHid) : resolveHotspotId(window.activeHotspotId);
  const hsList = (typeof window !== "undefined" && Array.isArray(window.currentHotspots)) ? window.currentHotspots : [];
  const hs = hsList.find(h => h && resolveHotspotId(h.id) === hidStr) || (hidStr === "default" ? hsList[0] : null);
  const net = String((hs && hs.network_type) || (typeof window !== "undefined" && typeof window.getHotspotNetworkType === "function" ? window.getHotspotNetworkType(hidStr) : "") || "").toLowerCase();
  return net === "ysf" || net === "m17" || net === "allstar";
}

// ── AI Pipeline Stage Status Helpers ──────────────────────────────────────────
function getCardVfoRow(card, slot) {
  if (!card) return null;
  const netType = (card.dataset.networkType || "").toLowerCase();
  const isAllStar = card.classList.contains("card-net-allstar") || netType === "allstar";
  if (isAllStar) {
    return (slot === 1 || slot === "1") ? (card.querySelector(".vfo-allstar-row") || card.querySelector(".vfo-ts1-row")) : null;
  }
  const isYsf = card.classList.contains("card-net-ysf") || netType === "ysf";
  if (isYsf) {
    return (slot === 1 || slot === "1") ? (card.querySelector(".vfo-ysf-row") || card.querySelector(".vfo-ts1-row")) : null;
  }
  const isM17 = card.classList.contains("card-net-m17") || netType === "m17";
  if (isM17) {
    return (slot === 1 || slot === "1") ? card.querySelector(".vfo-ts1-row") : null;
  }
  return card.querySelector(slot === 1 || slot === "1" ? ".vfo-ts1-row" : ".vfo-ts2-row");
}

function ensurePipelineStage(row) {
  if (!row) return null;
  let stageBox = row.querySelector(".vfo-pipeline-stage");
  if (!stageBox) {
    const tAsr = window.t ? window.t("vfo.pipeline_asr_title", {}, "Транскрибация речи (ASR)") : "Транскрибация речи (ASR)";
    const tTrans = window.t ? window.t("vfo.pipeline_trans_title", {}, "Перевод текста") : "Перевод текста";
    const tTts = window.t ? window.t("vfo.pipeline_tts_title", {}, "Синтез речи (TTS)") : "Синтез речи (TTS)";
    stageBox = document.createElement("div");
    stageBox.className = "vfo-pipeline-stage";
    stageBox.innerHTML = `
      <div class="vfo-pipeline-icon icon-mic" title="${tAsr}" data-i18n-title="vfo.pipeline_asr_title">
        <svg class="pipeline-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="9" y="2" width="6" height="11" rx="3" fill="currentColor" fill-opacity="0.2"/>
          <line x1="9" y1="5" x2="15" y2="5"/>
          <line x1="9" y1="8" x2="15" y2="8"/>
          <path d="M5 10a7 7 0 0 0 14 0"/>
          <line x1="12" y1="17" x2="12" y2="21"/>
          <line x1="8" y1="21" x2="16" y2="21"/>
        </svg>
      </div>
      <div class="vfo-pipeline-icon icon-trans" title="${tTrans}" data-i18n-title="vfo.pipeline_trans_title">
        <svg class="pipeline-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="17 1 21 5 17 9"/>
          <path d="M3 11V9a4 4 0 0 1 4-4h14"/>
          <polyline points="7 23 3 19 7 15"/>
          <path d="M21 13v2a4 4 0 0 1-4 4H3"/>
        </svg>
      </div>
      <div class="vfo-pipeline-icon icon-tts" title="${tTts}" data-i18n-title="vfo.pipeline_tts_title">
        <svg class="pipeline-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" fill-opacity="0.25"/>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
        </svg>
      </div>
    `;
    row.appendChild(stageBox);
  }
  return stageBox;
}

function updateSlotPipelineVisibility(row, slot) {
  if (!row) return;
  const stageBox = ensurePipelineStage(row);
  if (!stageBox) return;

  if (row.classList.contains("vfo-allstar-row") || row.classList.contains("vfo-ysf-row")) {
    stageBox.style.setProperty("display", "flex", "important");
    const iconMic = stageBox.querySelector(".icon-mic");
    const iconTrans = stageBox.querySelector(".icon-trans");
    const iconTts = stageBox.querySelector(".icon-tts");
    if (iconMic) iconMic.style.display = "inline-flex";
    if (iconTrans) iconTrans.style.display = "inline-flex";
    if (iconTts) iconTts.style.display = "inline-flex";
    return;
  }

  const isTrans = row.classList.contains("has-transcribe") ||
                  Boolean(row.querySelector(".vfo-lang-badge.transcribe-on"));
  const ttsBadge = row.querySelector(".vfo-tts-badge");
  const isTts = Boolean(ttsBadge && ttsBadge.classList.contains("tts-on"));

  row.classList.toggle("has-tts", isTts);

  if (isTrans) {
    stageBox.style.setProperty("display", "flex", "important");
  } else {
    stageBox.style.setProperty("display", "none", "important");
  }

  const iconMic = stageBox.querySelector(".icon-mic");
  const iconTrans = stageBox.querySelector(".icon-trans");
  const iconTts = stageBox.querySelector(".icon-tts");

  if (iconMic) iconMic.style.display = isTrans ? "inline-flex" : "none";
  if (iconTrans) iconTrans.style.display = isTrans ? "inline-flex" : "none";
  if (iconTts) iconTts.style.display = (isTrans && isTts) ? "inline-flex" : "none";
}

function isStageLocalEngine(stage, engineOverride = null) {
  const s = window.transcriberSettings || {};
  let eng = engineOverride;
  if (!eng) {
    if (stage === "asr") eng = s.transcriber_engine || "groq";
    else if (stage === "translate") eng = s.translation_engine || "groq";
    else if (stage === "tts") eng = s.tts_engine || "piper";
  }
  eng = (eng || "").toLowerCase().trim();
  const LOCAL_ENGINES = ["whisper", "whisper_local", "vosk", "sherpa", "rumble", "qwen", "marian", "piper", "silero", "supertonic", "browser", "system", "local"];
  return LOCAL_ENGINES.includes(eng);
}

function setPipelineStageState(hid, slot, stage, status, extraData = {}) {
  const targetHid = resolveHotspotId(hid);
  const targetCard = document.querySelector(`.radio-container[data-hotspot-id="${targetHid}"]`) ||
                     document.querySelector(`.radio-container[data-hotspot-id="${hid}"]`);
  if (!targetCard) return;

  const vfoRow = getCardVfoRow(targetCard, slot);
  if (!vfoRow) return;

  const stageBox = ensurePipelineStage(vfoRow);
  if (!stageBox) return;

  updateSlotPipelineVisibility(vfoRow, slot);

  if (stage === "all") {
    stageBox.querySelectorAll(".vfo-pipeline-icon").forEach(icon => {
      if (icon._resetTimer) {
        clearTimeout(icon._resetTimer);
        icon._resetTimer = null;
      }
      if (status === "error") {
        icon.classList.remove("is-request", "is-result", "is-active");
        icon.classList.add("is-error");
        icon._resetTimer = setTimeout(() => {
          icon.classList.remove("is-error");
          icon._resetTimer = null;
        }, 5000);
      } else {
        icon.classList.remove("is-request", "is-result", "is-active", "is-error");
      }
    });
    return;
  }

  let selector = "";
  if (stage === "asr") selector = ".icon-mic";
  else if (stage === "translate") selector = ".icon-trans";
  else if (stage === "tts") selector = ".icon-tts";
  if (!selector) return;

  const icon = stageBox.querySelector(selector);
  if (!icon) return;

  if (icon._resetTimer) {
    clearTimeout(icon._resetTimer);
    icon._resetTimer = null;
  }

  icon.classList.remove("is-request", "is-result", "is-active");

  // Determine local vs network engine
  const isLocal = isStageLocalEngine(stage, extraData && extraData.engine);
  if (isLocal) {
    icon.classList.add("is-local");
    icon.classList.remove("is-network");
  } else {
    icon.classList.add("is-network");
    icon.classList.remove("is-local");
  }

  if (status === "error") {
    icon.classList.add("is-error");
    icon._resetTimer = setTimeout(() => {
      icon.classList.remove("is-error");
      icon._resetTimer = null;
    }, 5000);
  } else {
    // Non-error status clears error
    icon.classList.remove("is-error");

    if (status === "request") {
      icon.classList.add("is-request");
    } else if (status === "active") {
      icon.classList.add("is-active");
    } else if (status === "result") {
      icon.classList.add("is-result");
      icon._resetTimer = setTimeout(() => {
        icon.classList.remove("is-result");
        icon._resetTimer = null;
      }, 800);
    }
  }
}

function handlePipelineStage(msg) {
  if (!msg) return;
  const hid = resolveHotspotId(msg.hotspot_id);
  const slot = msg.slot || 1;
  setPipelineStageState(hid, slot, msg.stage, msg.status, msg);
}

function updateSlotTtsBadge(row, slot, isActive, customLangCode = null) {
  if (!row) return;
  const ttsBadge = row.querySelector(".vfo-tts-badge");
  if (!ttsBadge) return;

  let lang3 = "RUS";
  if (customLangCode) {
    lang3 = get3LetterLangCode(customLangCode);
  } else {
    const s = window.transcriberSettings || {};
    const optNoTrEl = document.getElementById("optTranscriberNoTranslate");
    const isNoTranslate = (s.target_lang === "none") || Boolean(optNoTrEl && optNoTrEl.checked);
    if (isNoTranslate) {
      lang3 = "RAW";
    } else if (s.target_lang && s.target_lang !== "none") {
      lang3 = get3LetterLangCode(s.target_lang);
    } else {
      const optTl = document.getElementById("optTranscriberTargetLang");
      lang3 = get3LetterLangCode((optTl && optTl.value && optTl.value !== "none") ? optTl.value : "ru");
    }
  }

  let codeSpan = ttsBadge.querySelector(".tts-lang-code");
  let spkSpan = ttsBadge.querySelector(".tts-icon-spk");
  if (!codeSpan || !spkSpan || ttsBadge.querySelector(".tts-icon-globe")) {
    ttsBadge.innerHTML = `<span class="tts-icon-spk">🔊</span><span class="tts-lang-code">${lang3}</span>`;
  } else {
    codeSpan.textContent = lang3;
  }

  ttsBadge.classList.toggle("tts-on", Boolean(isActive));
  ttsBadge.removeAttribute("data-i18n-title");
  const langTitleStr = lang3 === "RAW" ? "RAW" : lang3;
  const isSingle = _isSingleChannelTranscribeContext(row);
  if (isSingle) {
    ttsBadge.title = isActive
      ? (window.t ? window.t("transcriber.tts_badge_single_active_hint", { lang: langTitleStr }, `Озвучка речи [${langTitleStr}] включена (клик — выключить, удержание — настройки)`) : `Озвучка речи [${langTitleStr}] включена (клик — выключить, удержание — настройки)`)
      : (window.t ? window.t("transcriber.tts_badge_single_inactive_hint", { lang: langTitleStr }, `Озвучка речи [${langTitleStr}]: клик — вкл/выкл, удержание — настройки`) : `Озвучка речи [${langTitleStr}]: клик — вкл/выкл, удержание — настройки`);
  } else {
    ttsBadge.title = isActive
      ? (window.t ? window.t("transcriber.tts_badge_active_hint", { slot, lang: langTitleStr }, `Озвучка речи TS${slot} [${langTitleStr}] включена (клик — выключить, удержание — настройки)`) : `Озвучка речи TS${slot} [${langTitleStr}] включена (клик — выключить, удержание — настройки)`)
      : (window.t ? window.t("transcriber.tts_badge_inactive_hint", { slot, lang: langTitleStr }, `Озвучка речи TS${slot} [${langTitleStr}]: клик — вкл/выкл, удержание — настройки`) : `Озвучка речи TS${slot} [${langTitleStr}]: клик — вкл/выкл, удержание — настройки`);
  }

  updateSlotPipelineVisibility(row, slot);
}

function refreshAllSlotTtsBadges(customLangCode = null) {
  document.querySelectorAll(".vfo-row[data-slot]").forEach(row => {
    const slot = parseInt(row.dataset.slot, 10);
    const card = row.closest(".radio-container");
    const cid = resolveHotspotId(card ? card.dataset.hotspotId : window.activeHotspotId);
    const active = isSlotTtsActive(cid, slot);
    updateSlotTtsBadge(row, slot, active, customLangCode);
  });

  // Also update recordings player TTS button (#recTtsBtn)
  const recTtsBtn = document.getElementById("recTtsBtn");
  if (recTtsBtn) {
    let recLang3 = "RUS";
    if (customLangCode) {
      recLang3 = get3LetterLangCode(customLangCode);
    } else {
      const s = window.transcriberSettings || {};
      const optNoTrEl = document.getElementById("optTranscriberNoTranslate");
      const isNoTranslate = (s.target_lang === "none") || Boolean(optNoTrEl && optNoTrEl.checked);
      if (isNoTranslate) {
        recLang3 = "RAW";
      } else if (s.target_lang && s.target_lang !== "none") {
        recLang3 = get3LetterLangCode(s.target_lang);
      } else {
        const optTl = document.getElementById("optTranscriberTargetLang");
        recLang3 = get3LetterLangCode((optTl && optTl.value && optTl.value !== "none") ? optTl.value : "ru");
      }
    }
    const recLangSpan = recTtsBtn.querySelector(".rec-tts-lang");
    if (recLangSpan) {
      recLangSpan.textContent = recLang3;
    } else {
      recTtsBtn.innerHTML = `<span class="rec-tts-spk">🔊</span><span class="rec-tts-lang">${recLang3}</span>`;
    }
    recTtsBtn.title = window.t
      ? window.t("recordings.tts_play_title", { lang: recLang3 }, `Озвучить перевод [${recLang3}] синтезатором речи (удержание: настройки)`)
      : `Озвучить перевод [${recLang3}] синтезатором речи (удержание: настройки)`;

    if (typeof setupRecTtsButton === "function") {
      setupRecTtsButton();
    }
  }

  syncTtsSoloMode();
}
window.refreshAllSlotTtsBadges = refreshAllSlotTtsBadges;
if (window.__proxdmr) window.__proxdmr.refreshAllSlotTtsBadges = refreshAllSlotTtsBadges;

function getSoloMutedHsSet() {
  if (typeof window === "undefined") return new Set();
  if (window._ttsSoloMutedHotspots instanceof Set) return window._ttsSoloMutedHotspots;
  const s = new Set();
  try {
    const raw = localStorage.getItem("proxdmr_tts_solo_muted_hs");
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) arr.forEach(k => s.add(k));
    }
  } catch (_) {}
  window._ttsSoloMutedHotspots = s;
  return s;
}

function saveSoloMutedHsSet(s) {
  if (typeof window === "undefined") return;
  window._ttsSoloMutedHotspots = s;
  try {
    if (!s || s.size === 0) {
      localStorage.removeItem("proxdmr_tts_solo_muted_hs");
    } else {
      localStorage.setItem("proxdmr_tts_solo_muted_hs", JSON.stringify(Array.from(s)));
    }
  } catch (_) {}
}

/**
 * Synchronizes TTS Solo Mode across all audio channels/slots.
 * - On any hotspot where real-time TTS is active on TS1 or TS2:
 *   that hotspot is switched to Solo mode, the active TTS slot is unmuted, and the opposite TS on that hotspot is muted.
 * - Other hotspots are muted ONLY if "Solo" (tts_mute_others) is enabled in TTS settings.
 * - When TTS is turned OFF (or "Solo" is unchecked in TTS settings), other hotspots that were
 *   muted specifically by TTS Solo mode are restored to their previous state.
 */
function syncTtsSoloMode() {
  const s = window.transcriberSettings || {};
  const soloEnabled = (s.tts_mute_others !== false);

  const soloSet = (typeof getSoloMutedSet === "function") ? getSoloMutedSet() : (window._ttsSoloMutedSlots || new Set());
  const soloHsSet = getSoloMutedHsSet();

  // 1. Gather all hotspots
  const hsList = (typeof window !== "undefined" && window.currentHotspots) || [];
  const hidSet = new Set();
  hidSet.add(resolveHotspotId("default"));
  if (Array.isArray(hsList)) {
    hsList.forEach(hs => {
      if (hs && hs.id) hidSet.add(resolveHotspotId(hs.id));
    });
  }
  if (typeof document !== "undefined") {
    document.querySelectorAll(".radio-container[data-hotspot-id]").forEach(el => {
      if (el.dataset.hotspotId) hidSet.add(resolveHotspotId(el.dataset.hotspotId));
    });
  }

  // 2. Find which slots have TTS active
  const activeTtsSlots = [];
  const activeTtsHids = new Set();
  hidSet.forEach(hid => {
    [1, 2].forEach(slot => {
      if (isSlotTtsActive(hid, slot)) {
        activeTtsSlots.push({ hid, slot, key: `${hid}_ts${slot}` });
        activeTtsHids.add(hid);
      }
    });
  });

  // 2.5. Restore pre-TTS audio mode for any hotspot that no longer has an active TTS slot
  hidSet.forEach(h => {
    if (!activeTtsHids.has(h)) {
      let prevMode = null;
      if (window._preTtsAudioModes && window._preTtsAudioModes[h]) {
        prevMode = window._preTtsAudioModes[h];
        delete window._preTtsAudioModes[h];
      }
      try {
        const stored = localStorage.getItem("proxdmr_pre_tts_ts_mode_" + h);
        if (stored) {
          if (!prevMode) prevMode = stored;
          localStorage.removeItem("proxdmr_pre_tts_ts_mode_" + h);
        }
      } catch (_) {}
      if (prevMode === "doubl") prevMode = "auto";
      if (prevMode && ["solo", "auto"].includes(prevMode) && typeof setHotspotTsAudioMode === "function") {
        setHotspotTsAudioMode(h, prevMode, { fromTtsInternal: true });
      }
    }
  });

  // 3. Enforce Solo mode & slot mutes on every hotspot that has an active TTS slot
  activeTtsSlots.forEach(({ hid, slot }) => {
    const otherSlot = slot === 1 ? 2 : 1;

    // Remove this hotspot's slots from temporary soloSet (its slots are controlled by its own Solo mode)
    [1, 2].forEach(sl => {
      soloSet.delete(`${hid}_ts${sl}`);
      if (hid === resolveHotspotId("default")) {
        soloSet.delete(`default_ts${sl}`);
      }
    });

    // Ensure this hotspot's master audio is unmuted
    if (soloHsSet.has(hid)) {
      soloHsSet.delete(hid);
    }
    if (typeof window.isHotspotAudioMuted === "function" && window.isHotspotAudioMuted(hid) && typeof window.setHotspotAudioMute === "function") {
      window.setHotspotAudioMute(hid, false);
    }

    // Ensure this hotspot is in Solo TS mode
    if (typeof getHotspotTsAudioMode === "function" && typeof setHotspotTsAudioMode === "function") {
      window._preTtsAudioModes = window._preTtsAudioModes || {};
      const curMode = getHotspotTsAudioMode(hid);
      if (!window._preTtsAudioModes[hid]) {
        window._preTtsAudioModes[hid] = curMode;
      }
      try {
        if (!localStorage.getItem("proxdmr_pre_tts_ts_mode_" + hid)) {
          localStorage.setItem("proxdmr_pre_tts_ts_mode_" + hid, curMode);
        }
      } catch (_) {}
      if (curMode !== "solo") {
        setHotspotTsAudioMode(hid, "solo", { fromTtsInternal: true });
      }
    }

    // Ensure target TS is unmuted and the other TS on this hotspot is muted
    if (getHotspotMute(hid, slot)) {
      setHotspotMute(hid, slot, false);
    }
    if (!getHotspotMute(hid, otherSlot)) {
      setHotspotMute(hid, otherSlot, true);
    }
  });

  // 4. Handle OTHER hotspots (where TTS is NOT active)
  const shouldMuteOtherHotspots = soloEnabled && (activeTtsSlots.length > 0);

  if (shouldMuteOtherHotspots) {
    hidSet.forEach(otherHid => {
      if (activeTtsHids.has(otherHid)) return;

      // Mute other hotspot master audio if not already muted
      if (typeof window.isHotspotAudioMuted === "function" && typeof window.setHotspotAudioMute === "function") {
        if (!window.isHotspotAudioMuted(otherHid)) {
          soloHsSet.add(otherHid);
          window.setHotspotAudioMute(otherHid, true);
        }
      }

      // Temporarily mute both slots on other hotspot if not persistently muted
      [1, 2].forEach(slot => {
        const getPersistFn = (typeof getPersistentHotspotMute === "function") ? getPersistentHotspotMute : getHotspotMute;
        const wasPersistentlyMuted = getPersistFn(otherHid, slot);
        if (!wasPersistentlyMuted) {
          setHotspotMute(otherHid, slot, true, true);
        }
      });
    });
    if (typeof saveSoloMutedSet === "function") {
      saveSoloMutedSet(soloSet);
    }
    saveSoloMutedHsSet(soloHsSet);
  } else {
    // Either TTS Solo ("tts_mute_others") is disabled in settings, or no slots have TTS enabled:
    // Restore all other hotspots/slots that were muted by TTS Solo mode
    if (soloSet.size > 0) {
      const toRestore = Array.from(soloSet);
      soloSet.clear();
      if (typeof saveSoloMutedSet === "function") {
        saveSoloMutedSet(soloSet);
      }
      toRestore.forEach(slotKey => {
        const idx = slotKey.lastIndexOf("_ts");
        if (idx !== -1) {
          const hid = slotKey.substring(0, idx);
          if (activeTtsHids.has(hid)) return;
          const slot = parseInt(slotKey.substring(idx + 3), 10) || 1;
          const wasPersistentMuted = (typeof getPersistentHotspotMute === "function")
            ? getPersistentHotspotMute(hid, slot)
            : false;
          setHotspotMute(hid, slot, wasPersistentMuted, false);
        }
      });
      if (typeof updateHotspotCardMuteUI === "function") {
        updateHotspotCardMuteUI(null);
      }
    }
    if (soloHsSet.size > 0) {
      const hsToRestore = Array.from(soloHsSet);
      soloHsSet.clear();
      saveSoloMutedHsSet(soloHsSet);
      hsToRestore.forEach(hid => {
        if (typeof window.setHotspotAudioMute === "function") {
          window.setHotspotAudioMute(hid, false);
        }
      });
    }
  }

  // Also sync idle ducking on player if present
  if (window.ttsAudioQueueManager && typeof window.ttsAudioQueueManager.syncIdleDucking === "function") {
    window.ttsAudioQueueManager.syncIdleDucking(0.12);
  }
}
window.syncTtsSoloMode = syncTtsSoloMode;
if (window.__proxdmr) window.__proxdmr.syncTtsSoloMode = syncTtsSoloMode;

export function isAnySlotTtsActive() {
  const hsList = (typeof window !== "undefined" && window.currentHotspots) || [];
  const hidSet = new Set();
  hidSet.add(resolveHotspotId("default"));
  if (Array.isArray(hsList)) {
    hsList.forEach(hs => {
      if (hs && hs.id) hidSet.add(resolveHotspotId(hs.id));
    });
  }
  if (typeof document !== "undefined") {
    document.querySelectorAll(".radio-container[data-hotspot-id]").forEach(el => {
      if (el.dataset.hotspotId) hidSet.add(resolveHotspotId(el.dataset.hotspotId));
    });
  }
  for (const hid of hidSet) {
    if (isSlotTtsActive(hid, 1) || isSlotTtsActive(hid, 2)) {
      return true;
    }
  }
  return false;
}
window.isAnySlotTtsActive = isAnySlotTtsActive;
if (window.__proxdmr) window.__proxdmr.isAnySlotTtsActive = isAnySlotTtsActive;


let activeTtsPopoverOverlay = null;
let activeTxtPopoverOverlay = null;

function closeTxtQuickSettingsPopover() {
  if (activeTxtPopoverOverlay) {
    const overlay = activeTxtPopoverOverlay;
    activeTxtPopoverOverlay = null;
    overlay.classList.add("closing");
    setTimeout(() => {
      if (overlay.parentNode) {
        overlay.parentNode.removeChild(overlay);
      }
    }, 160);
  }
}

function closeTtsQuickSettingsPopover() {
  if (activeTtsPopoverOverlay) {
    const overlay = activeTtsPopoverOverlay;
    activeTtsPopoverOverlay = null;
    overlay.classList.add("closing");
    setTimeout(() => {
      if (overlay.parentNode) {
        overlay.parentNode.removeChild(overlay);
      }
    }, 160);
  }
}

function positionTtsQuickSettingsPopover(popup, targetBadge) {
  if (!popup || !targetBadge) return;
  const badgeRect = targetBadge.getBoundingClientRect();
  const screenW = window.innerWidth;
  const screenH = window.innerHeight;

  if (screenW <= 520) {
    popup.style.left = "10px";
    popup.style.right = "10px";
    popup.style.width = "auto";
    popup.style.maxWidth = "calc(100vw - 20px)";
    popup.style.bottom = "14px";
    popup.style.top = "auto";
    return;
  }

  const popupRect = popup.getBoundingClientRect();
  const popupW = popupRect.width || 330;
  const popupH = popupRect.height || 360;

  let top = badgeRect.bottom + 6;
  let left = badgeRect.right - popupW;

  if (top + popupH > screenH - 12) {
    top = Math.max(12, badgeRect.top - popupH - 6);
  }
  if (left < 10) {
    left = Math.max(10, badgeRect.left);
  }
  if (left + popupW > screenW - 10) {
    left = screenW - popupW - 10;
  }

  popup.style.top = `${Math.round(top)}px`;
  popup.style.left = `${Math.round(left)}px`;
  popup.style.right = "auto";
  popup.style.bottom = "auto";
}

function getGeminiTtsVoices() {
  return [
    { value: "auto", label: window.t ? window.t("transcriber.voice_auto", {}, "✨ Авто (по полу и тембру оператора)") : "✨ Авто (по полу и тембру оператора)" },
    { value: "Puck", label: window.t ? window.t("transcriber.voice_puck", {}, "Puck — Мужской, бодрый и отчетливый (Upbeat, по умолчанию)") : "Puck — Мужской, бодрый и отчетливый (Upbeat, по умолчанию)" },
    { value: "Charon", label: window.t ? window.t("transcriber.voice_charon", {}, "Charon — Мужской, информативный и уверенный (Informative)") : "Charon — Мужской, информативный и уверенный (Informative)" },
    { value: "Fenrir", label: window.t ? window.t("transcriber.voice_fenrir", {}, "Fenrir — Мужской, энергичный и выразительный (Excitable)") : "Fenrir — Мужской, энергичный и выразительный (Excitable)" },
    { value: "Orus", label: window.t ? window.t("transcriber.voice_orus", {}, "Orus — Мужской, строгий и солидный (Firm)") : "Orus — Мужской, строгий и солидный (Firm)" },
    { value: "Iapetus", label: window.t ? window.t("transcriber.voice_iapetus", {}, "Iapetus — Мужской, чистый и четкий (Clear)") : "Iapetus — Мужской, чистый и четкий (Clear)" },
    { value: "Kore", label: window.t ? window.t("transcriber.voice_kore", {}, "Kore — Женский, уверенный и четкий (Firm)") : "Kore — Женский, уверенный и четкий (Firm)" },
    { value: "Aoede", label: window.t ? window.t("transcriber.voice_aoede", {}, "Aoede — Женский, мягкий и плавный (Breezy)") : "Aoede — Женский, мягкий и плавный (Breezy)" },
    { value: "Leda", label: window.t ? window.t("transcriber.voice_leda", {}, "Leda — Женский, молодой и легкий (Youthful)") : "Leda — Женский, молодой и легкий (Youthful)" },
    { value: "Zephyr", label: window.t ? window.t("transcriber.voice_zephyr", {}, "Zephyr — Женский, яркий и открытый (Bright)") : "Zephyr — Женский, яркий и открытый (Bright)" },
    { value: "Despina", label: window.t ? window.t("transcriber.voice_despina", {}, "Despina — Женский, спокойный и гладкий (Smooth)") : "Despina — Женский, спокойный и гладкий (Smooth)" },
    { value: "Achernar", label: window.t ? window.t("transcriber.voice_achernar", {}, "Achernar — Нейтральный, мягкий диктор (Soft)") : "Achernar — Нейтральный, мягкий диктор (Soft)" },
  ];
}

const GEMINI_TTS_VOICES = getGeminiTtsVoices();
const _sileroVoicesCache = {};
const LS_TTS_VOICES_MAP = "proxdmr_tts_voices_by_engine";

function _normTtsVoiceLang(lang) {
  const raw = String(lang || "ru").toLowerCase().trim().split(/[-_]/)[0];
  if (!raw || raw === "none") return "ru";
  return raw === "ua" ? "uk" : raw;
}

function _loadRememberedTtsVoicesMap() {
  const merged = {};
  try {
    const raw = localStorage.getItem(LS_TTS_VOICES_MAP);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") Object.assign(merged, parsed);
    }
  } catch (_) {}
  const srvMap = window.transcriberSettings && window.transcriberSettings.tts_voices_by_engine;
  if (srvMap && typeof srvMap === "object") {
    Object.assign(merged, srvMap);
  }
  return merged;
}

function mergeRememberedTtsVoices(serverMap) {
  if (!serverMap || typeof serverMap !== "object") return;
  const merged = _loadRememberedTtsVoicesMap();
  Object.assign(merged, serverMap);
  if (window.transcriberSettings) {
    window.transcriberSettings.tts_voices_by_engine = merged;
  }
  try { localStorage.setItem(LS_TTS_VOICES_MAP, JSON.stringify(merged)); } catch (_) {}
}

function rememberTtsVoice(engine, lang, voiceId) {
  const eng = String(engine || "").toLowerCase().trim();
  const v = String(voiceId || "").trim();
  if (!eng || !v || v.startsWith("__download__")) return;
  if ((eng === "silero" || eng === "piper") && v === "auto") return;
  const cleanL = _normTtsVoiceLang(lang);
  const key = `${eng}:${cleanL}`;
  const map = _loadRememberedTtsVoicesMap();
  map[key] = v;
  if (window.transcriberSettings) {
    window.transcriberSettings.tts_voices_by_engine = map;
  }
  try { localStorage.setItem(LS_TTS_VOICES_MAP, JSON.stringify(map)); } catch (_) {}
}

function getRememberedTtsVoice(engine, lang) {
  const eng = String(engine || "").toLowerCase().trim();
  if (!eng) return null;
  const cleanL = _normTtsVoiceLang(lang);
  const map = _loadRememberedTtsVoicesMap();
  return map[`${eng}:${cleanL}`] || null;
}

/**
 * Dynamically populates a voice select dropdown based on TTS engine and target language.
 * - Gemini API: list of Gemini voices.
 * - Piper TTS: list of downloaded voices for current target language (or download prompt).
 * - System TTS: empty list.
 */
async function populateVoiceSelect(selectEl, engine, targetLang, currentVoiceValue, hintEl) {
  if (!selectEl) return;
  const reqSeq = (selectEl._voicePopSeq || 0) + 1;
  selectEl._voicePopSeq = reqSeq;
  const eng = engine || "gemini";
  const lang = (targetLang || resolveCurrentTargetLang() || "ru").toLowerCase();

  if (eng === "gemini") {
    selectEl.innerHTML = "";
    selectEl.disabled = false;
    const voices = getGeminiTtsVoices();
    voices.forEach(v => {
      const opt = document.createElement("option");
      opt.value = v.value;
      opt.textContent = v.label;
      selectEl.appendChild(opt);
    });
    if (currentVoiceValue && Array.from(selectEl.options).some(o => o.value === currentVoiceValue)) {
      selectEl.value = currentVoiceValue;
    } else {
      selectEl.value = "auto";
    }
    if (hintEl) {
      hintEl.style.display = "none";
      hintEl.textContent = "";
    }
    return;
  }

  if (eng === "groq") {
    selectEl.innerHTML = "";
    selectEl.disabled = false;
    const isArabic = (currentVoiceValue && ["fahad", "sultan", "noura", "lulwa", "aisha"].includes(currentVoiceValue));
    const gMale = window.t ? window.t("transcriber.gender_male", {}, "Мужской") : "Мужской";
    const gFemale = window.t ? window.t("transcriber.gender_female", {}, "Женский") : "Женский";
    const groqVoices = isArabic ? [
      { value: "fahad", label: `Fahad — ${gMale} (Arabic Saudi)` },
      { value: "sultan", label: `Sultan — ${gMale} (Arabic Saudi)` },
      { value: "noura", label: `Noura — ${gFemale} (Arabic Saudi)` },
      { value: "lulwa", label: `Lulwa — ${gFemale} (Arabic Saudi)` },
      { value: "aisha", label: `Aisha — ${gFemale} (Arabic Saudi)` }
    ] : [
      { value: "troy", label: `Troy — ${gMale} (US)` },
      { value: "hannah", label: `Hannah — ${gFemale} (US)` },
      { value: "autumn", label: `Autumn — ${gFemale} (US)` },
      { value: "diana", label: `Diana — ${gFemale} (US)` },
      { value: "austin", label: `Austin — ${gMale} (US)` },
      { value: "daniel", label: `Daniel — ${gMale} (US)` }
    ];
    groqVoices.forEach(v => {
      const opt = document.createElement("option");
      opt.value = v.value;
      opt.textContent = v.label;
      selectEl.appendChild(opt);
    });
    if (currentVoiceValue && Array.from(selectEl.options).some(o => o.value === currentVoiceValue)) {
      selectEl.value = currentVoiceValue;
    } else {
      selectEl.value = groqVoices[0].value;
    }
    if (hintEl) {
      hintEl.style.display = "block";
      hintEl.textContent = window.t
        ? window.t("transcriber.groq_tts_hint", {}, "Сверхбыстрый синтез Groq Orpheus TTS. Использует API-ключ Groq.")
        : "Сверхбыстрый синтез Groq Orpheus TTS. Использует API-ключ Groq.";
    }
    return;
  }


  if (eng === "silero") {
    const cleanLang = _normTtsVoiceLang(lang);
    const isSupported = SILERO_SUPPORTED_LANGUAGES.includes(cleanLang);

    if (!isSupported) {
      selectEl.innerHTML = "";
      selectEl.disabled = true;
      const opt = document.createElement("option");
      opt.value = "";
      opt.disabled = true;
      opt.selected = true;
      const unsupMsg = window.t
        ? window.t("transcriber.silero_lang_unsupported", { lang: cleanLang.toUpperCase() }, `⚠️ Язык [${cleanLang.toUpperCase()}] не поддерживается в Silero TTS`)
        : `⚠️ Язык [${cleanLang.toUpperCase()}] не поддерживается в Silero TTS`;
      opt.textContent = unsupMsg;
      selectEl.appendChild(opt);
      if (hintEl) {
        hintEl.style.display = "block";
        hintEl.innerHTML = `<span style="color:#ff4d4f;font-weight:600;">${unsupMsg}.</span>`;
      }
      return;
    }

    const uiLangNow = (window.I18N && window.I18N.currentLanguage) || "ru";
    const cacheKey = `${cleanLang}:${uiLangNow}`;
    let sileroVoices = Array.isArray(_sileroVoicesCache[cacheKey]) ? _sileroVoicesCache[cacheKey] : [];
    if (sileroVoices.length === 0) {
      try {
        const resp = await fetch(`/api/transcriber/silero/voices?lang=${encodeURIComponent(cleanLang)}`);
        const data = await resp.json();
        if (data && Array.isArray(data.voices) && data.voices.length > 0) {
          sileroVoices = data.voices;
          _sileroVoicesCache[cacheKey] = sileroVoices;
        }
      } catch (_) {}
    }
    if (selectEl._voicePopSeq !== reqSeq) return;
    if (!sileroVoices || sileroVoices.length === 0) {
      sileroVoices = (cleanLang === "ru") ? [
        { id: "kseniya", name: "Kseniya (Female, v5.6)" },
        { id: "aidar", name: "Aidar (Male, v5.6)" },
        { id: "baya", name: "Baya (Female, v5.6)" },
        { id: "eugene", name: "Eugene (Male, v5.6)" },
        { id: "xenia", name: "Kseniya 2 (Female, v5.6)" }
      ] : (cleanLang === "uk" ? [
        { id: "mykyta", name: "Mykyta (Male, v4)" }
      ] : (cleanLang === "en" ? [
        { id: "en_0", name: "Voice 0 (Female)" },
        { id: "en_1", name: "Voice 1 (Male)" },
        { id: "en_2", name: "Voice 2 (Female)" },
        { id: "en_3", name: "Voice 3 (Male)" }
      ] : (cleanLang === "de" ? [
        { id: "eva_k", name: "Eva (Female)" },
        { id: "karlsson", name: "Karlsson (Male)" },
        { id: "bernd_ungerer", name: "Bernd (Male)" },
        { id: "friedrich", name: "Friedrich (Male)" }
      ] : (cleanLang === "es" ? [
        { id: "es_0", name: "Voz 0 (Female)" },
        { id: "es_1", name: "Voz 1 (Male)" }
      ] : (cleanLang === "fr" ? [
        { id: "fr_0", name: "Voix 0 (Female)" },
        { id: "fr_1", name: "Voix 1 (Male)" }
      ] : [])))));
    }
    selectEl.innerHTML = "";
    selectEl.disabled = false;
    const gFemale = window.t ? window.t("transcriber.gender_female", {}, "Female") : "Female";
    const gMale = window.t ? window.t("transcriber.gender_male", {}, "Male") : "Male";
    sileroVoices.forEach(v => {
      const opt = document.createElement("option");
      opt.value = v.id;
      let label = v.name || v.id;
      if (typeof label === "string") {
        label = label
          .replace(/Женский|Жіночий|Female|Weiblich|Femenino|Féminin|Femminile|Vrouwelijk/gi, gFemale)
          .replace(/Мужской|Чоловічий|Male|Männlich|Masculino|Masculin|Maschile|Mannelijk/gi, gMale);
      }
      opt.textContent = label;
      selectEl.appendChild(opt);
    });
    const desiredVoice = currentVoiceValue || getRememberedTtsVoice("silero", cleanLang);
    const rememberedVoice = getRememberedTtsVoice("silero", cleanLang);
    const hasOpt = (val) => Boolean(val && Array.from(selectEl.options).some(o => o.value === val));
    if (hasOpt(desiredVoice)) {
      selectEl.value = desiredVoice;
    } else if (hasOpt(rememberedVoice)) {
      selectEl.value = rememberedVoice;
    } else {
      selectEl.value = sileroVoices.length > 0 ? sileroVoices[0].id : "";
    }
    if (hintEl) {
      hintEl.style.display = "block";
      hintEl.textContent = window.t
        ? window.t("transcriber.silero_tts_hint", {}, "Local offline Silero TTS v5 synthesis on the server CPU (with auto-stress).")
        : "Local offline Silero TTS v5 synthesis on the server CPU (with auto-stress).";
    }
    return;
  }

  if (eng === "supertonic") {
    selectEl.innerHTML = "";
    const rawLang = (lang || "ru").toLowerCase().trim().split(/[-_]/)[0];
    const cleanLang = (rawLang === "ua") ? "uk" : rawLang;
    const isSupported = SUPERTONIC_SUPPORTED_LANGUAGES.includes(cleanLang);

    if (!isSupported) {
      selectEl.disabled = true;
      const opt = document.createElement("option");
      opt.value = "";
      opt.disabled = true;
      opt.selected = true;
      const unsupMsg = window.t
        ? window.t("transcriber.supertonic_lang_unsupported", { lang: cleanLang.toUpperCase() }, `⚠️ Язык [${cleanLang.toUpperCase()}] не поддерживается в Supertonic 3 TTS`)
        : `⚠️ Язык [${cleanLang.toUpperCase()}] не поддерживается в Supertonic 3 TTS`;
      opt.textContent = unsupMsg;
      selectEl.appendChild(opt);
      if (hintEl) {
        hintEl.style.display = "block";
        hintEl.innerHTML = `<span style="color:#ff4d4f;font-weight:600;">${unsupMsg}.</span>`;
      }
      return;
    }

    const loadingOpt = document.createElement("option");
    loadingOpt.value = "";
    loadingOpt.textContent = window.t ? window.t("transcriber.piper_loading", {}, "⏳ Загрузка списка моделей...") : "⏳ Загрузка списка моделей...";
    selectEl.appendChild(loadingOpt);
    selectEl.disabled = true;

    try {
      const resp = await fetch(`/api/transcriber/supertonic/voices?lang=${encodeURIComponent(cleanLang)}`);
      const data = await resp.json();
      selectEl.innerHTML = "";
      selectEl.disabled = false;

      if (data && data.status === "ok" && Array.isArray(data.available_voices)) {
        const coreInstalled = Boolean(data.core_installed);
        const installedVoices = data.available_voices.filter(v => v.installed);
        const uninstalledVoices = data.available_voices.filter(v => !v.installed);

        if (installedVoices.length > 0) {
          const autoOpt = document.createElement("option");
          autoOpt.value = "auto";
          autoOpt.textContent = window.t
            ? window.t("transcriber.voice_auto", {}, "✨ Авто (по полу оператора)")
            : "✨ Авто (по полу оператора)";
          selectEl.appendChild(autoOpt);

          installedVoices.forEach(v => {
            const opt = document.createElement("option");
            opt.value = v.id;
            const vLabel = getSupertonicVoiceLabel(v.id, v.name);
            opt.textContent = `✅ ${vLabel}`;
            selectEl.appendChild(opt);
          });
        }

        uninstalledVoices.forEach(v => {
          const opt = document.createElement("option");
          opt.value = `__download__:${v.id}`;
          const vLabel = getSupertonicVoiceLabel(v.id, v.name);
          const sz = v.download_size_mb || (coreInstalled ? 0.3 : (data.core_size_mb || 380));
          opt.textContent = coreInstalled
            ? `⬇ ${vLabel} (~${sz} MB)`
            : (window.t
              ? window.t("transcriber.supertonic_download_voice_core_opt", { name: vLabel, size: sz }, `⬇ ${vLabel} (~${sz} MB, core + voice)`)
              : `⬇ ${vLabel} (~${sz} MB, core + voice)`);
          selectEl.appendChild(opt);
        });

        if (currentVoiceValue && !String(currentVoiceValue).startsWith("__download__") && Array.from(selectEl.options).some(o => o.value === currentVoiceValue)) {
          selectEl.value = currentVoiceValue;
        } else if (installedVoices.length > 0) {
          selectEl.value = "auto";
        } else if (selectEl.options.length > 0) {
          selectEl.value = selectEl.options[0].value;
        }

        if (hintEl) {
          hintEl.style.display = "block";
          const baseHint = window.t
            ? window.t("transcriber.supertonic_hint", {}, "Локальный ONNX-синтез (31 язык, 44.1 кГц).")
            : "Локальный ONNX-синтез (31 язык, 44.1 кГц).";
          if (data.stress_supported) {
            const stressTag = window.t
              ? window.t("transcriber.supertonic_stress_active", {}, "✓ Автоударения Silero Stress активны")
              : "✓ Автоударения Silero Stress активны";
            hintEl.innerHTML = `${safeEscapeHtml(baseHint)} <span style="color:#3fb950;font-weight:600;margin-left:4px;">${safeEscapeHtml(stressTag)}</span>`;
          } else {
            hintEl.textContent = baseHint;
          }
        }
      } else {
        selectEl.disabled = true;
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = window.t ? window.t("transcriber.piper_load_failed", {}, "— Не удалось загрузить голоса —") : "— Не удалось загрузить голоса —";
        selectEl.appendChild(opt);
      }
    } catch (err) {
      console.error("[SUPERTONIC] Failed to fetch voices:", err);
      selectEl.innerHTML = "";
      selectEl.disabled = true;
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = window.t ? window.t("transcriber.piper_net_error", {}, "— Ошибка связи с сервером —") : "— Ошибка связи с сервером —";
      selectEl.appendChild(opt);
    }
    return;
  }

  if (eng === "browser") {
    selectEl.innerHTML = "";
    selectEl.disabled = true;
    if (hintEl) {
      hintEl.style.display = "block";
      hintEl.textContent = window.t
        ? window.t("transcriber.browser_tts_hint", { lang: lang.toUpperCase() }, `Используется системный голос браузера для языка [${lang.toUpperCase()}].`)
        : `Используется системный голос браузера для языка [${lang.toUpperCase()}].`;
    }
    return;
  }

  if (eng === "piper") {
    selectEl.innerHTML = "";
    const loadingOpt = document.createElement("option");
    loadingOpt.value = "";
    loadingOpt.textContent = window.t ? window.t("transcriber.piper_loading", {}, "⏳ Загрузка списка моделей Piper...") : "⏳ Загрузка списка моделей Piper...";
    selectEl.appendChild(loadingOpt);
    selectEl.disabled = true;

    try {
      const resp = await fetch(`/api/transcriber/piper/check-lang?lang=${encodeURIComponent(lang)}`);
      const data = await resp.json();
      selectEl.innerHTML = "";

      if (data && data.status === "ok") {
        if (data.has_installed && data.installed_voices && data.installed_voices.length > 0) {
          selectEl.disabled = false;
          data.installed_voices.forEach(v => {
            const opt = document.createElement("option");
            opt.value = v.id;
            const gText = v.gender === "female"
              ? (window.t ? window.t("transcriber.gender_female", {}, "Женский") : "Женский")
              : (v.gender === "male" ? (window.t ? window.t("transcriber.gender_male", {}, "Мужской") : "Мужской") : "");
            const qText = v.quality || "medium";
            opt.textContent = `${v.name} — ${gText ? gText + ", " : ""}${qText} (${v.id})`;
            selectEl.appendChild(opt);
          });

          // Show available uninstalled voices for on-demand download
          const uninstalled = (data.available_voices || []).filter(v => !v.installed);
          if (uninstalled.length > 0) {
            uninstalled.forEach(v => {
              const opt = document.createElement("option");
              opt.value = `__download__:${v.id}`;
              const gText = v.gender === "female"
                ? (window.t ? window.t("transcriber.gender_female", {}, "Female") : "Female")
                : (v.gender === "male" ? (window.t ? window.t("transcriber.gender_male", {}, "Male") : "Male") : "");
              const metaStr = `${gText ? gText + ", " : ""}${v.quality || "medium"}`;
              const szVal = v.size_mb || 60;
              opt.textContent = window.t
                ? window.t("transcriber.piper_download_voice_opt", { name: v.name, meta: metaStr, size: szVal }, `⬇️ [Download: ${v.name} (${metaStr}, ~${szVal} MB)]`)
                : `⬇️ [Download: ${v.name} (${metaStr}, ~${szVal} MB)]`;
              selectEl.appendChild(opt);
            });
          }

          if (currentVoiceValue && Array.from(selectEl.options).some(o => o.value === currentVoiceValue)) {
            selectEl.value = currentVoiceValue;
          } else if (data.default_voice && Array.from(selectEl.options).some(o => o.value === data.default_voice)) {
            selectEl.value = data.default_voice;
          } else {
            selectEl.value = data.installed_voices[0].id;
          }

          if (hintEl) {
            hintEl.style.display = "none";
            hintEl.textContent = "";
          }
        } else if (data.supported) {
          selectEl.disabled = false;
          const opt = document.createElement("option");
          opt.value = "__download__";
          opt.textContent = window.t
            ? window.t("transcriber.piper_download_opt", { lang: lang.toUpperCase(), count: data.available_count }, `⬇️ [Скачать модель для ${lang.toUpperCase()}] (доступно: ${data.available_count})`)
            : `⬇️ [Скачать модель для ${lang.toUpperCase()}] (доступно: ${data.available_count})`;
          selectEl.appendChild(opt);
          if (hintEl) {
            hintEl.style.display = "block";
            hintEl.textContent = window.t
              ? window.t("transcriber.piper_download_hint", { lang: lang.toUpperCase(), count: data.available_count }, `Для языка ${lang.toUpperCase()} есть ${data.available_count} моделей. Нажмите для скачивания.`)
              : `Для языка ${lang.toUpperCase()} есть ${data.available_count} моделей. Нажмите для скачивания.`;
          }
        } else {
          selectEl.disabled = true;
          const opt = document.createElement("option");
          opt.value = "";
          opt.textContent = window.t
            ? window.t("transcriber.piper_unsupported_opt", { lang: lang.toUpperCase() }, `— Язык [${lang.toUpperCase()}] не поддерживается в Piper —`)
            : `— Язык [${lang.toUpperCase()}] не поддерживается в Piper —`;
          selectEl.appendChild(opt);
          if (hintEl) {
            hintEl.style.display = "block";
            hintEl.textContent = window.t
              ? window.t("transcriber.piper_unsupported_hint", { lang: lang.toUpperCase() }, `Язык «${lang.toUpperCase()}» отсутствует в каталоге Piper. Используйте Gemini API или System TTS.`)
              : `Язык «${lang.toUpperCase()}» отсутствует в каталоге Piper. Используйте Gemini API или System TTS.`;
          }
        }
      } else {
        selectEl.disabled = true;
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = window.t ? window.t("transcriber.piper_load_failed", {}, "— Не удалось загрузить голоса —") : "— Не удалось загрузить голоса —";
        selectEl.appendChild(opt);
      }
    } catch (err) {
      console.error("[PIPER] Failed to fetch voices:", err);
      selectEl.innerHTML = "";
      selectEl.disabled = true;
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = window.t ? window.t("transcriber.piper_net_error", {}, "— Ошибка связи с сервером —") : "— Ошибка связи с сервером —";
      selectEl.appendChild(opt);
    }
  }
}

let _lastTtsDownloadState = { progress: 0, status: "idle", voiceName: "" };

/**
 * Updates the miniature TTS upload indicators (header, settings frame, quick popover) with percentage progress.
 */
export function updateTtsUploadIndicator(progress, status = "running", voiceName = "") {
  _lastTtsDownloadState = { progress, status, voiceName };
  const pct = Math.max(0, Math.min(100, Math.round(Number(progress) || 0)));
  if (typeof window !== "undefined") {
    window.__proxdmrTtsUploadState = (status === "running" || status === "completed")
      ? { progress: pct, status, voiceName }
      : null;
    if (typeof window.refreshToolbarProcessIndicators === "function") {
      window.refreshToolbarProcessIndicators();
    }
  }
  const indicators = document.querySelectorAll(".header-tts-upload-indicator, #headerTtsUploadIndicator, #settingsTtsUploadIndicator, #quickTtsUploadIndicator");
  if (!indicators || indicators.length === 0) return;

  indicators.forEach(ind => {
    const percentEl = ind.querySelector(".tts-upload-percent, #headerTtsUploadPercent, #settingsTtsUploadPercent");
    if (ind._hideTimer) {
      clearTimeout(ind._hideTimer);
      ind._hideTimer = null;
    }
    if (status === "running") {
      ind.style.display = "inline-flex";
      if (percentEl) percentEl.textContent = `${pct}%`;
      ind.title = voiceName
        ? (window.t ? window.t("transcriber.piper_dl_running_voice", { voice: voiceName, pct }, `Загрузка голосовой модели Piper (${voiceName}): ${pct}%`) : `Загрузка голосовой модели Piper (${voiceName}): ${pct}%`)
        : (window.t ? window.t("transcriber.piper_dl_running", { pct }, `Загрузка голосовой модели Piper TTS: ${pct}%`) : `Загрузка голосовой модели Piper TTS: ${pct}%`);
    } else if (status === "completed") {
      ind.style.display = "inline-flex";
      if (percentEl) percentEl.textContent = "100%";
      ind.title = voiceName
        ? (window.t ? window.t("transcriber.piper_dl_done_voice", { voice: voiceName }, `Модель Piper (${voiceName}) успешно установлена`) : `Модель Piper (${voiceName}) успешно установлена`)
        : (window.t ? window.t("transcriber.piper_dl_done", {}, "Модель Piper TTS успешно установлена") : "Модель Piper TTS успешно установлена");
      ind._hideTimer = setTimeout(() => {
        ind.style.display = "none";
        ind._hideTimer = null;
        if (typeof window !== "undefined") {
          window.__proxdmrTtsUploadState = null;
          if (typeof window.refreshToolbarProcessIndicators === "function") {
            window.refreshToolbarProcessIndicators();
          }
        }
      }, 2500);
    } else if (status === "error") {
      ind.style.display = "inline-flex";
      if (percentEl) percentEl.textContent = "ERR";
      const errStr = voiceName || (window.t ? window.t("common.error", {}, "сбой") : "сбой");
      ind.title = window.t ? window.t("transcriber.piper_dl_err", { error: errStr }, `Ошибка загрузки модели Piper: ${errStr}`) : `Ошибка загрузки модели Piper: ${errStr}`;
      ind._hideTimer = setTimeout(() => {
        ind.style.display = "none";
        ind._hideTimer = null;
        if (typeof window !== "undefined") {
          window.__proxdmrTtsUploadState = null;
          if (typeof window.refreshToolbarProcessIndicators === "function") {
            window.refreshToolbarProcessIndicators();
          }
        }
      }, 3500);
    } else {
      ind.style.display = "none";
    }
  });
}
window.updateTtsUploadIndicator = updateTtsUploadIndicator;

let _piperWatcherStarted = false;
let _piperWatcherTimer = null;
export function initPiperDownloadWatcher(forcePoll = false) {
  if (_piperWatcherStarted && !forcePoll) return;
  _piperWatcherStarted = true;
  let isWatching = false;

  const stopWatcherTimer = () => {
    if (_piperWatcherTimer) {
      clearInterval(_piperWatcherTimer);
      _piperWatcherTimer = null;
    }
  };

  const checkOnce = async () => {
    if (window.isSessionPausedByAnotherDevice) return;
    try {
      const resp = await fetch("/api/transcriber/piper/download/status");
      const data = await resp.json();
      if (data && data.status === "ok" && data.download) {
        const d = data.download;
        if (d.status === "downloading") {
          isWatching = true;
          updateTtsUploadIndicator(d.progress || 0, "running", d.voice_id);
          if (!_piperWatcherTimer) {
            _piperWatcherTimer = setInterval(checkOnce, 2500);
          }
          return;
        }
        if (isWatching && d.status === "completed") {
          isWatching = false;
          updateTtsUploadIndicator(100, "completed", d.voice_id);
        } else if (isWatching && d.status === "error") {
          isWatching = false;
          updateTtsUploadIndicator(0, "error", d.error || "Error");
        }
      }
    } catch (_) {}
    stopWatcherTimer();
  };

  checkOnce();
}
window.initPiperDownloadWatcher = initPiperDownloadWatcher;

/**
 * Checks if target language is supported by Piper TTS.
 * If not supported, displays an informative prompt offering fallback to Gemini API or System TTS.
 * If supported but model not installed, offers to download the default voice.
 */
async function checkAndPromptPiperModel(lang, onModelDownloaded, onFallbackRequested, targetVoiceId = null) {
  const cleanLang = (lang || resolveCurrentTargetLang() || "ru").toLowerCase().trim();
  try {
    const resp = await fetch(`/api/transcriber/piper/check-lang?lang=${encodeURIComponent(cleanLang)}`);
    const data = await resp.json();
    if (!data || data.status !== "ok") {
      return { ok: false, error: "bad_response" };
    }

    if (!data.supported) {
      const msg = window.t
        ? window.t("transcriber.piper_unsupported_confirm", { lang: cleanLang.toUpperCase() }, `Язык «${cleanLang.toUpperCase()}» отсутствует в каталоге моделей Piper TTS.<br><br>Переключить синтез речи на <b>Gemini API</b>?`)
        : `Язык «${cleanLang.toUpperCase()}» отсутствует в каталоге моделей Piper TTS.<br><br>Переключить синтез речи на <b>Gemini API</b>?`;
      let fallback = true;
      if (typeof window.showAppConfirm === "function") {
        fallback = await window.showAppConfirm({
          title: window.t ? window.t("transcriber.piper_unsupported_title", {}, "Язык не поддерживается в Piper TTS") : "Язык не поддерживается в Piper TTS",
          message: msg,
          confirmText: window.t ? window.t("transcriber.switch_to_gemini", {}, "Переключить на Gemini API") : "Переключить на Gemini API",
          cancelText: window.t ? window.t("transcriber.use_system_tts", {}, "Использовать System TTS") : "Использовать System TTS"
        });
      } else {
        fallback = window.confirm(msg.replace(/<[^>]+>/g, ""));
      }

      if (fallback) {
        if (typeof onFallbackRequested === "function") onFallbackRequested("gemini");
      } else {
        if (typeof onFallbackRequested === "function") onFallbackRequested("browser");
      }
      return { ok: false, reason: "unsupported" };
    }

    let normVoiceId = targetVoiceId;
    if (normVoiceId && normVoiceId.startsWith("__download__:")) {
      normVoiceId = normVoiceId.split(":")[1];
    }

    if (normVoiceId) {
      const isInstalled = (data.installed_voices || []).some(v => v.id === normVoiceId);
      if (isInstalled) {
        return { ok: true, installed_voices: data.installed_voices, default_voice: data.default_voice, voice_id: normVoiceId };
      }
    } else if (data.has_installed) {
      return { ok: true, installed_voices: data.installed_voices, default_voice: data.default_voice };
    }

    // Supported -> Offer download
    const voiceToDownload = normVoiceId || data.default_voice || (data.available_voices && data.available_voices[0] && data.available_voices[0].id);
    if (!voiceToDownload) {
      return { ok: false, reason: "no_voice_available" };
    }

    const vObj = (data.available_voices || []).find(v => v.id === voiceToDownload) || {};
    const vName = vObj.name || voiceToDownload;
    const vSize = vObj.size_mb || 60;

    let shouldDownload = false;
    const confirmMsg = normVoiceId
      ? (window.t ? window.t("transcriber.piper_dl_confirm_named", { name: vName, size: vSize, lang: cleanLang.toUpperCase() }, `Скачать модель голоса <b>${vName}</b> (~${vSize} МБ) для языка «${cleanLang.toUpperCase()}»?`) : `Скачать модель голоса <b>${vName}</b> (~${vSize} МБ) для языка «${cleanLang.toUpperCase()}»?`)
      : (window.t ? window.t("transcriber.piper_dl_confirm_rec", { name: vName, size: vSize, lang: cleanLang.toUpperCase() }, `Для языка «${cleanLang.toUpperCase()}» голосовая модель ещё не установлена на сервере.<br><br>Рекомендуемая модель: <b>${vName}</b> (~${vSize} МБ).<br>Скачать модель сейчас?`) : `Для языка «${cleanLang.toUpperCase()}» голосовая модель ещё не установлена на сервере.<br><br>Рекомендуемая модель: <b>${vName}</b> (~${vSize} МБ).<br>Скачать модель сейчас?`);

    const confirmTitle = window.t ? window.t("transcriber.piper_dl_title", {}, "Загрузка модели Piper TTS") : "Загрузка модели Piper TTS";
    const confirmBtn = window.t ? window.t("transcriber.piper_dl_btn", {}, "Скачать модель") : "Скачать модель";
    const cancelBtn = window.t ? window.t("common.cancel", {}, "Отмена") : "Отмена";

    if (typeof window.showAppConfirm === "function") {
      shouldDownload = await window.showAppConfirm({
        title: confirmTitle,
        message: confirmMsg,
        confirmText: confirmBtn,
        cancelText: cancelBtn
      });
    } else {
      shouldDownload = window.confirm(confirmMsg.replace(/<[^>]+>/g, ""));
    }

    if (!shouldDownload) {
      return { ok: false, reason: "cancelled" };
    }

    // Trigger download
    updateTtsUploadIndicator(0, "running", vName);
    const dlResp = await fetch("/api/transcriber/piper/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voice_id: voiceToDownload })
    });
    const dlData = await dlResp.json();
    if (!dlData || dlData.status !== "ok") {
      updateTtsUploadIndicator(0, "error", window.t ? window.t("transcriber.err_start", {}, "Start error") : "Start error");
      return { ok: false, reason: "download_start_failed" };
    }

    // Poll download status
    return new Promise((resolve) => {
      let attempts = 0;
      const pollTimer = setInterval(async () => {
        attempts++;
        try {
          const stResp = await fetch(`/api/transcriber/piper/download/status?voice_id=${encodeURIComponent(voiceToDownload)}`);
          const stData = await stResp.json();
          if (stData && stData.status === "ok" && stData.download) {
            const d = stData.download;
            if (d.status === "completed") {
              clearInterval(pollTimer);
              updateTtsUploadIndicator(100, "completed", vName);
              if (typeof onModelDownloaded === "function") {
                onModelDownloaded(voiceToDownload);
              }
              resolve({ ok: true, downloaded: true, voice_id: voiceToDownload });
            } else if (d.status === "error") {
              clearInterval(pollTimer);
              updateTtsUploadIndicator(0, "error", d.error || (window.t ? window.t("common.error", {}, "Error") : "Error"));
              resolve({ ok: false, reason: "download_failed", error: d.error });
            } else {
              updateTtsUploadIndicator(d.progress || 0, "running", vName);
            }
          }
        } catch (pollErr) {
          console.error("[PIPER] Poll error:", pollErr);
        }
        if (attempts > 300) { // 5 minutes max
          clearInterval(pollTimer);
          updateTtsUploadIndicator(0, "error", window.t ? window.t("transcriber.err_timeout", {}, "Timeout") : "Timeout");
          resolve({ ok: false, reason: "timeout" });
        }
      }, 1000);
    });

  } catch (err) {
    console.error("[PIPER] checkAndPromptPiperModel exception:", err);
    return { ok: false, error: err };
  }
}

const SILERO_SUPPORTED_LANGUAGES = ["en", "ru", "uk", "de", "es", "fr", "ba", "xal", "tt", "uz"];

/**
 * Checks if target language is supported by Silero TTS.
 * If not supported, displays an informative prompt offering fallback to Piper TTS or Gemini API.
 */
async function checkAndPromptSileroModel(lang, onFallbackRequested) {
  const cleanLang = (lang || resolveCurrentTargetLang() || "ru").toLowerCase().trim();
  if (SILERO_SUPPORTED_LANGUAGES.includes(cleanLang)) {
    return { ok: true };
  }

  const langUpper = cleanLang.toUpperCase();
  const msg = window.t
    ? window.t("transcriber.silero_unsupported_confirm", { lang: langUpper }, `Language “<b>${langUpper}</b>” is not available in Silero TTS models (available: RU, UK, EN, DE, ES, FR).<br><br>Switch speech synthesis to <b>Piper TTS</b> or <b>Gemini API</b>?`)
    : `Language “<b>${langUpper}</b>” is not available in Silero TTS models (available: RU, UK, EN, DE, ES, FR).<br><br>Switch speech synthesis to <b>Piper TTS</b> or <b>Gemini API</b>?`;

  let fallback = "piper";
  if (typeof window.showAppConfirm === "function") {
    const res = await window.showAppConfirm({
      title: window.t ? window.t("transcriber.silero_unsupported_title", {}, "Language not supported in Silero TTS") : "Language not supported in Silero TTS",
      message: msg,
      confirmText: window.t ? window.t("transcriber.switch_to_piper", {}, "Switch to Piper TTS") : "Switch to Piper TTS",
      cancelText: window.t ? window.t("transcriber.switch_to_gemini", {}, "Use Gemini API") : "Use Gemini API"
    });
    fallback = res ? "piper" : "gemini";
  } else {
    const res = window.confirm(
      window.t
        ? window.t("transcriber.silero_unsupported_prompt", { lang: langUpper }, `Language ${langUpper} is not supported in Silero TTS. Switch to Piper TTS (OK) or Gemini API (Cancel)?`)
        : `Language ${langUpper} is not supported in Silero TTS. Switch to Piper TTS (OK) or Gemini API (Cancel)?`
    );
    fallback = res ? "piper" : "gemini";
  }

  if (typeof onFallbackRequested === "function") {
    onFallbackRequested(fallback);
  }
  return { ok: false, reason: "unsupported", fallback };
}
window.checkAndPromptSileroModel = checkAndPromptSileroModel;
window.SILERO_SUPPORTED_LANGUAGES = SILERO_SUPPORTED_LANGUAGES;

const SUPERTONIC_SUPPORTED_LANGUAGES = [
  "ar", "bg", "cs", "da", "de", "el", "en", "es", "et", "fi",
  "fr", "hi", "hr", "hu", "id", "it", "ja", "ko", "lt", "lv",
  "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "tr", "uk", "vi"
];

const SILERO_STRESS_SUPPORTED_LANGUAGES = [
  "ru", "uk", "be", "kk", "tt", "uz", "az", "hy", "ka", "ky", "tg"
];

function isSileroStressSupportedLang(lang) {
  if (!lang || lang === "none") return false;
  let clean = String(lang).toLowerCase().trim().split(/[-_]/)[0];
  if (clean === "ua") clean = "uk";
  return SILERO_STRESS_SUPPORTED_LANGUAGES.includes(clean);
}

function getSupertonicVoiceLabel(voiceId, fallbackName = "") {
  const id = String(voiceId || "").toUpperCase();
  const defFallback = fallbackName || id;
  if (window.t && id) {
    return window.t(`supertonic.voice.${id}`, {}, defFallback);
  }
  return defFallback;
}

function updatePiperStressVisibility(engine, lang) {
  const grp = document.getElementById("groupTtsPiperStress");
  if (!grp) return;
  const effEng = (engine || "").toLowerCase().trim();
  const show = (effEng === "piper") && isSileroStressSupportedLang(lang);
  grp.style.display = show ? "block" : "none";
}

/**
 * Checks if target language is supported by Supertonic 3 TTS and if the ONNX core + voice are installed.
 * If language is unsupported, offers switching to Piper TTS or Gemini API.
 * If supported but core/voice not downloaded, prompts to download on-demand with live progress.
 */
async function checkAndPromptSupertonicModel(lang, onModelDownloaded, onFallbackRequested, targetVoiceId = null) {
  const rawLang = (lang || resolveCurrentTargetLang() || "ru").toLowerCase().trim().split(/[-_]/)[0];
  const cleanLang = (rawLang === "ua") ? "uk" : rawLang;
  const langUpper = cleanLang.toUpperCase();

  try {
    const resp = await fetch(`/api/transcriber/supertonic/check-lang?lang=${encodeURIComponent(cleanLang)}`);
    const data = await resp.json();
    if (!data || data.status !== "ok") {
      return { ok: false, error: "bad_response" };
    }

    if (!data.supported) {
      const msg = window.t
        ? window.t(
            "transcriber.supertonic_unsupported_confirm",
            { lang: langUpper },
            `Язык «<b>${langUpper}</b>» отсутствует в Supertonic 3 (поддерживается 31 язык).<br><br>Переключить синтез речи на <b>Piper TTS</b> или <b>Gemini API</b>?`
          )
        : `Язык «<b>${langUpper}</b>» отсутствует в Supertonic 3 (поддерживается 31 язык).<br><br>Переключить синтез речи на <b>Piper TTS</b> или <b>Gemini API</b>?`;

      let fallback = "piper";
      if (typeof window.showAppConfirm === "function") {
        const res = await window.showAppConfirm({
          title: window.t
            ? window.t("transcriber.supertonic_unsupported_title", {}, "Язык не поддерживается в Supertonic 3 TTS")
            : "Язык не поддерживается в Supertonic 3 TTS",
          message: msg,
          confirmText: window.t ? window.t("transcriber.switch_to_piper", {}, "Переключить на Piper TTS") : "Переключить на Piper TTS",
          cancelText: window.t ? window.t("transcriber.switch_to_gemini", {}, "Использовать Gemini API") : "Использовать Gemini API"
        });
        fallback = res ? "piper" : "gemini";
      } else {
        const res = window.confirm(msg.replace(/<[^>]+>/g, ""));
        fallback = res ? "piper" : "gemini";
      }

      if (typeof onFallbackRequested === "function") {
        onFallbackRequested(fallback);
      }
      return { ok: false, reason: "unsupported", fallback };
    }

    let normVoiceId = targetVoiceId;
    if (normVoiceId && String(normVoiceId).startsWith("__download__:")) {
      normVoiceId = String(normVoiceId).split(":")[1];
    }
    if (normVoiceId === "auto" || normVoiceId === "__download__") {
      normVoiceId = null;
    }

    if (normVoiceId) {
      const isInstalled = Boolean(data.core_installed) && (data.installed_voices || []).some(v => v.id === normVoiceId);
      if (isInstalled) {
        return { ok: true, installed_voices: data.installed_voices, default_voice: data.default_voice, voice_id: normVoiceId };
      }
    } else if (data.core_installed && data.has_installed) {
      return { ok: true, installed_voices: data.installed_voices, default_voice: data.default_voice };
    }

    const voiceToDownload = normVoiceId || data.default_voice || "M1";
    const vObj = (data.available_voices || []).find(v => v.id === voiceToDownload) || { id: voiceToDownload, name: voiceToDownload };
    const vLabel = getSupertonicVoiceLabel(voiceToDownload, vObj.name);
    const coreInstalled = Boolean(data.core_installed);
    const coreSizeMb = data.core_size_mb || 380;

    const confirmMsg = !coreInstalled
      ? (window.t
        ? window.t(
            "transcriber.supertonic_dl_confirm_core",
            { name: vLabel, size: coreSizeMb },
            `Для работы Supertonic 3 необходимо скачать базовую модель (~${coreSizeMb} МБ) и голос <b>${vLabel}</b>. Скачать сейчас?`
          )
        : `Для работы Supertonic 3 необходимо скачать базовую модель (~${coreSizeMb} МБ) и голос <b>${vLabel}</b>. Скачать сейчас?`)
      : (window.t
        ? window.t(
            "transcriber.supertonic_dl_confirm_voice",
            { name: vLabel, size: "0.3" },
            `Скачать стиль голоса <b>${vLabel}</b> (~0.3 МБ)?`
          )
        : `Скачать стиль голоса <b>${vLabel}</b> (~0.3 МБ)?`);

    const confirmTitle = window.t ? window.t("transcriber.supertonic_dl_title", {}, "Загрузка модели Supertonic 3 TTS") : "Загрузка модели Supertonic 3 TTS";
    const confirmBtn = window.t ? window.t("transcriber.supertonic_dl_btn", {}, "Скачать модель") : "Скачать модель";
    const cancelBtn = window.t ? window.t("common.cancel", {}, "Отмена") : "Отмена";

    let shouldDownload = false;
    if (typeof window.showAppConfirm === "function") {
      shouldDownload = await window.showAppConfirm({
        title: confirmTitle,
        message: confirmMsg,
        confirmText: confirmBtn,
        cancelText: cancelBtn
      });
    } else {
      shouldDownload = window.confirm(confirmMsg.replace(/<[^>]+>/g, ""));
    }

    if (!shouldDownload) {
      return { ok: false, reason: "cancelled" };
    }

    updateTtsUploadIndicator(0, "running", `Supertonic 3 (${vLabel})`);
    const dlResp = await fetch("/api/transcriber/supertonic/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voice_id: voiceToDownload })
    });
    const dlData = await dlResp.json();
    if (!dlResp.ok || !dlData || dlData.status !== "ok") {
      const errTxt = (dlData && (dlData.message || dlData.detail)) || (window.t ? window.t("transcriber.err_start", {}, "Start error") : "Start error");
      updateTtsUploadIndicator(0, "error", errTxt);
      showToast(
        window.t ? window.t("transcriber.toast_tts_supertonic_err", { error: errTxt }, `⚠️ Supertonic 3: ${errTxt}`) : `⚠️ Supertonic 3: ${errTxt}`,
        3500
      );
      return { ok: false, reason: "download_start_failed", error: errTxt };
    }

    return new Promise((resolve) => {
      let attempts = 0;
      const pollTimer = setInterval(async () => {
        attempts++;
        try {
          const stResp = await fetch(`/api/transcriber/supertonic/download/status?voice_id=${encodeURIComponent(voiceToDownload)}`);
          const stData = await stResp.json();
          if (stData && stData.status === "ok" && stData.download) {
            const d = stData.download;
            if (d.status === "completed") {
              clearInterval(pollTimer);
              updateTtsUploadIndicator(100, "completed", `Supertonic 3 (${vLabel})`);
              if (typeof onModelDownloaded === "function") {
                onModelDownloaded(voiceToDownload);
              }
              resolve({ ok: true, downloaded: true, voice_id: voiceToDownload });
            } else if (d.status === "error") {
              clearInterval(pollTimer);
              updateTtsUploadIndicator(0, "error", d.error || (window.t ? window.t("common.error", {}, "Error") : "Error"));
              showToast(
                window.t ? window.t("transcriber.toast_tts_supertonic_err", { error: d.error || "Error" }, `⚠️ Supertonic 3: ${d.error || "Error"}`) : `⚠️ Supertonic 3: ${d.error || "Error"}`,
                4000
              );
              resolve({ ok: false, reason: "download_failed", error: d.error });
            } else {
              updateTtsUploadIndicator(d.progress || 0, "running", `Supertonic 3 (${vLabel})`);
            }
          }
        } catch (pollErr) {
          console.error("[SUPERTONIC] Poll error:", pollErr);
        }
        if (attempts > 600) { // 10 minutes max for ~380 MB core
          clearInterval(pollTimer);
          updateTtsUploadIndicator(0, "error", window.t ? window.t("transcriber.err_timeout", {}, "Timeout") : "Timeout");
          resolve({ ok: false, reason: "timeout" });
        }
      }, 1000);
    });
  } catch (err) {
    console.error("[SUPERTONIC] checkAndPromptSupertonicModel exception:", err);
    return { ok: false, error: err };
  }
}
window.checkAndPromptSupertonicModel = checkAndPromptSupertonicModel;
window.SUPERTONIC_SUPPORTED_LANGUAGES = SUPERTONIC_SUPPORTED_LANGUAGES;
window.SILERO_STRESS_SUPPORTED_LANGUAGES = SILERO_STRESS_SUPPORTED_LANGUAGES;

function openTtsQuickSettingsPopover(targetBadge, row, slot) {
  closeTtsQuickSettingsPopover();
  closeTxtQuickSettingsPopover();
  if (typeof closeTranscriberModelPicker === "function") {
    closeTranscriberModelPicker();
  }

  const overlay = document.createElement("div");
  overlay.className = "tts-quick-settings-overlay";

  const popup = document.createElement("div");
  popup.className = "tts-quick-settings-popup";

  const s = window.transcriberSettings || {};
  const curEngine = (s.tts_engine && ["gemini", "groq", "piper", "browser", "silero", "supertonic"].includes(s.tts_engine)) ? s.tts_engine : "piper";
  const curModel = (curEngine === "groq") ? (s.tts_model || "canopylabs/orpheus-v1-english") : sanitizeGeminiTtsModel(s.tts_model || "");
  const curVoice = s.tts_voice || (curEngine === "piper" ? "ru_RU-terra5871-medium" : "auto");
  const rawDuck = (s.tts_ducking_level !== undefined && s.tts_ducking_level !== null) ? Number(s.tts_ducking_level) : 0.03;
  const duckLevel = Number.isFinite(rawDuck) ? Math.max(0.0, Math.min(0.25, rawDuck > 1.0 ? rawDuck / 100.0 : rawDuck)) : 0.03;
  const duckPercent = Math.max(0, Math.min(25, Math.round(duckLevel * 100)));
  const rawPauseDuck = (s.tts_pause_ducking_level !== undefined && s.tts_pause_ducking_level !== null) ? Number(s.tts_pause_ducking_level) : 0.13;
  const pauseDuckLevel = Number.isFinite(rawPauseDuck) ? Math.max(0.0, Math.min(0.25, rawPauseDuck > 1.0 ? rawPauseDuck / 100.0 : rawPauseDuck)) : 0.13;
  const pauseDuckPercent = Math.max(0, Math.min(25, Math.round(pauseDuckLevel * 100)));
  const curSolo = (s.tts_mute_others !== undefined) ? Boolean(s.tts_mute_others) : true;
  const curAnnounce = (s.tts_announce_callsign !== undefined) ? Boolean(s.tts_announce_callsign) : false;
  const curSkipShort = (s.tts_skip_short_callsign !== undefined) ? Boolean(s.tts_skip_short_callsign) : true;
  const curPiperStress = (s.tts_piper_use_stress !== undefined) ? Boolean(s.tts_piper_use_stress) : true;
  const curStyle = s.tts_style || "radio";

  const duckMute = window.t ? window.t("transcriber.tts_ducking_mute", {}, "0% (тишина)") : "0% (тишина)";

  // Header
  const header = document.createElement("div");
  header.className = "tts-quick-header";
  const isSingleTtsModal = _isSingleChannelTranscribeContext(row || targetBadge);
  const titleTxt = (slot != null && slot !== "" && !isSingleTtsModal)
    ? (window.t ? window.t("transcriber.tts_modal_title", { slot }, `Синтез речи TS${slot}`) : `Синтез речи TS${slot}`)
    : (window.t ? window.t("transcriber.tts_settings_title", {}, "Настройки синтеза речи") : "Настройки синтеза речи");
  header.innerHTML = `
    <div class="tts-quick-title">
      <span class="tts-quick-icon">🔊</span>
      <span>${titleTxt}</span>
    </div>
    <button type="button" class="tts-quick-close" aria-label="${window.t ? window.t("buttons.close", {}, "Закрыть") : "Закрыть"}">&times;</button>
  `;

  // Body
  const body = document.createElement("div");
  body.className = "tts-quick-body";

  // 0. Target Language select (duplicated from Transcriber settings)
  let curTargetLang = (s.target_lang && s.target_lang !== "none") ? s.target_lang : null;
  if (!curTargetLang) {
    const optTl = document.getElementById("optTranscriberTargetLang");
    curTargetLang = (optTl && optTl.value) ? optTl.value : "ru";
  }

  const rowTargetLang = document.createElement("div");
  rowTargetLang.className = "tts-quick-row";
  rowTargetLang.id = "ttsQuickRowTargetLang";
  rowTargetLang.innerHTML = `
    <label class="tts-quick-label" for="ttsQuickTargetLang">${window.t ? window.t("transcriber.target_lang", {}, "🌐 Целевой язык перевода / Target Language:") : "🌐 Целевой язык перевода / Target Language:"}</label>
    <select class="tts-quick-select" id="ttsQuickTargetLang"></select>
  `;
  const selTargetLang = rowTargetLang.querySelector("#ttsQuickTargetLang");
  renderTargetLangSelect(selTargetLang);
  if (curTargetLang && curTargetLang !== "none") {
    selTargetLang.value = curTargetLang;
  }

  // 1. Engine
  const rowEngine = document.createElement("div");
  rowEngine.className = "tts-quick-row";
  rowEngine.innerHTML = `
    <label class="tts-quick-label">${window.t ? window.t("transcriber.tts_engine_lbl", {}, "🎙️ Движок синтеза речи:") : "🎙️ Движок синтеза речи:"}</label>
    <select class="tts-quick-select" id="ttsQuickEngine">
      <option value="piper" ${curEngine === "piper" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_engine_piper", {}, "🏠 Piper TTS (local)") : "🏠 Piper TTS (local)"}</option>
      <option value="silero" ${curEngine === "silero" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_engine_silero", {}, "🏠 Silero TTS v5 (local)") : "🏠 Silero TTS v5 (local)"}</option>
      <option value="supertonic" ${curEngine === "supertonic" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_engine_supertonic", {}, "🏠 Supertonic 3 TTS (local)") : "🏠 Supertonic 3 TTS (local)"}</option>
      <option value="browser" ${curEngine === "browser" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_engine_browser", {}, "🏠 System TTS (local)") : "🏠 System TTS (local)"}</option>
      <option value="gemini" ${curEngine === "gemini" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_engine_gemini", {}, "🌐 Gemini API") : "🌐 Gemini API"}</option>
      <option value="groq" ${curEngine === "groq" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_engine_groq", {}, "🌐 Groq Cloud TTS") : "🌐 Groq Cloud TTS"}</option>
    </select>
  `;

  // 2. Model (shown if gemini or groq)
  const recLabel = window.t ? window.t("transcriber.model_rec", {}, "⚡ Рекомендуется") : "⚡ Рекомендуется";
  const fastLabel = window.t ? window.t("transcriber.model_fast", {}, "Быстрый") : "Быстрый";
  const qualLabel = window.t ? window.t("transcriber.model_qual", {}, "Качество") : "Качество";
  const rowModel = document.createElement("div");
  rowModel.className = "tts-quick-row";
  rowModel.id = "ttsQuickRowModel";
  rowModel.style.display = (curEngine === "gemini" || curEngine === "groq") ? "flex" : "none";
  const modelLbl = (curEngine === "groq")
    ? (window.t ? window.t("transcriber.tts_model_groq_lbl", {}, "⚡ Модель Groq TTS:") : "⚡ Модель Groq TTS:")
    : (window.t ? window.t("transcriber.tts_model_lbl", {}, "🤖 Модель Gemini TTS:") : "🤖 Модель Gemini TTS:");
  const modelOptionsHtml = (curEngine === "groq") ? `
      <option value="canopylabs/orpheus-v1-english" ${curModel === "canopylabs/orpheus-v1-english" ? "selected" : ""}>Orpheus V1 English (Expressive)</option>
      <option value="canopylabs/orpheus-arabic-saudi" ${curModel === "canopylabs/orpheus-arabic-saudi" ? "selected" : ""}>Orpheus Arabic Saudi</option>
  ` : "";
  rowModel.innerHTML = `
    <label class="tts-quick-label">${modelLbl}</label>
    <select class="tts-quick-select" id="ttsQuickModel">
      ${modelOptionsHtml}
    </select>
  `;
  if (curEngine !== "groq") {
    const initQuickMod = rowModel.querySelector("#ttsQuickModel");
    if (initQuickMod) {
      renderTtsModelOptions(initQuickMod, curModel);
    }
  }

  // 2b. Gemini Speech Style (shown only if gemini)
  const rowStyle = document.createElement("div");
  rowStyle.className = "tts-quick-row";
  rowStyle.id = "ttsQuickRowStyle";
  rowStyle.style.display = (curEngine === "gemini") ? "flex" : "none";
  rowStyle.innerHTML = `
    <label class="tts-quick-label">${window.t ? window.t("transcriber.tts_style_lbl", {}, "🎭 Стиль речи (Gemini):") : "🎭 Стиль речи (Gemini):"}</label>
    <select class="tts-quick-select" id="ttsQuickStyle">
      <option value="radio" ${curStyle === "radio" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_style_radio", {}, "📻 Нейтральный радиообмен (спокойный, без эмоций)") : "📻 Нейтральный радиообмен (спокойный, без эмоций)"}</option>
      <option value="monotone" ${curStyle === "monotone" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_style_monotone", {}, "🤖 Монотонный (сухой, строгий)") : "🤖 Монотонный (сухой, строгий)"}</option>
      <option value="clear" ${curStyle === "clear" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_style_clear", {}, "🎙️ Чёткий дикторский (деловой, информативный)") : "🎙️ Чёткий дикторский (деловой, информативный)"}</option>
      <option value="natural" ${curStyle === "natural" ? "selected" : ""}>${window.t ? window.t("transcriber.tts_style_natural", {}, "🗣️ Естественный (живой, разговорный)") : "🗣️ Естественный (живой, разговорный)"}</option>
    </select>
  `;

  // 3. Voice (dynamic)
  const rowVoice = document.createElement("div");
  rowVoice.className = "tts-quick-row";
  rowVoice.innerHTML = `
    <label class="tts-quick-label">${window.t ? window.t("transcriber.tts_voice_lbl", {}, "🗣️ Голос озвучки:") : "🗣️ Голос озвучки:"}</label>
    <select class="tts-quick-select" id="ttsQuickVoice"></select>
  `;

  // 4. Ducking range slider (during speech, max 25%)
  const rowDucking = document.createElement("div");
  rowDucking.className = "tts-quick-row";
  rowDucking.innerHTML = `
    <div class="tts-quick-row-header">
      <label class="tts-quick-label" for="ttsQuickDucking">${window.t ? window.t("transcriber.tts_ducking_lbl", {}, "🎚️ Громкость эфира при озвучке перевода:") : "🎚️ Громкость эфира при озвучке перевода:"}</label>
      <span class="tts-quick-val" id="ttsQuickDuckingVal">${duckPercent === 0 ? duckMute : `${duckPercent}%`}</span>
    </div>
    <input type="range" class="tts-quick-range" id="ttsQuickDucking" min="0" max="25" step="1" value="${duckPercent}">
  `;

  // 4b. Pause Ducking range slider (in pauses between speech, max 25%)
  const rowPauseDucking = document.createElement("div");
  rowPauseDucking.className = "tts-quick-row";
  rowPauseDucking.innerHTML = `
    <div class="tts-quick-row-header">
      <label class="tts-quick-label" for="ttsQuickPauseDucking">${window.t ? window.t("transcriber.tts_pause_ducking_lbl", {}, "🎚️ Громкость эфира в паузах перевода:") : "🎚️ Громкость эфира в паузах перевода:"}</label>
      <span class="tts-quick-val" id="ttsQuickPauseDuckingVal">${pauseDuckPercent === 0 ? duckMute : `${pauseDuckPercent}%`}</span>
    </div>
    <input type="range" class="tts-quick-range" id="ttsQuickPauseDucking" min="0" max="25" step="1" value="${pauseDuckPercent}">
    <div style="font-size: 0.72rem; color: #8b949e; margin-top: 2px;">${window.t ? window.t("transcriber.tts_pause_ducking_hint", {}, "0% — тишина в паузах, 10–15% — тихий фон, 25% — максимум") : "0% — тишина в паузах, 10–15% — тихий фон, 25% — максимум"}</div>
  `;

  // 5. Solo mode and Announce callsign checkboxes (stacked vertically and left-aligned)
  const rowSolo = document.createElement("div");
  rowSolo.className = "tts-quick-row tts-quick-checkboxes-row";
  rowSolo.style.display = "flex";
  rowSolo.style.flexDirection = "column";
  rowSolo.style.alignItems = "flex-start";
  rowSolo.style.justifyContent = "flex-start";
  rowSolo.style.gap = "6px";
  rowSolo.style.marginTop = "4px";
  rowSolo.style.marginBottom = "0px";
  rowSolo.innerHTML = `
    <label class="tts-quick-cb-label">
      <input type="checkbox" id="ttsQuickSolo" ${curSolo ? "checked" : ""}>
      <span>${window.t ? window.t("transcriber.tts_solo_mode", {}, "Соло режим") : "Соло режим"}</span>
    </label>
    <label class="tts-quick-cb-label">
      <input type="checkbox" id="ttsQuickAnnounceCallsign" ${curAnnounce ? "checked" : ""}>
      <span>${window.t ? window.t("transcriber.tts_announce_callsign", {}, "Проговаривать позывной") : "Проговаривать позывной"}</span>
    </label>
    <label class="tts-quick-cb-label">
      <input type="checkbox" id="ttsQuickSkipShortCallsign" ${curSkipShort ? "checked" : ""}>
      <span>${window.t ? window.t("transcriber.tts_skip_short_callsign", {}, "Не проговаривать Call sign для реплик короче 20 букв") : "Не проговаривать Call sign для реплик короче 20 букв"}</span>
    </label>
    <label class="tts-quick-cb-label" id="ttsQuickRowPiperStress" style="display: ${(curEngine === "piper" && isSileroStressSupportedLang(curTargetLang)) ? "flex" : "none"};" title="${safeEscapeHtml(window.t ? window.t("transcriber.tts_piper_use_stress_title", {}, "Автоматическая расстановка ударений и омографов (Silero Stress)") : "Автоматическая расстановка ударений и омографов (Silero Stress)")}">
      <input type="checkbox" id="ttsQuickPiperStress" ${curPiperStress ? "checked" : ""}>
      <span>${window.t ? window.t("transcriber.tts_piper_use_stress", {}, "Расстановка ударений (Silero Stress)") : "Расстановка ударений (Silero Stress)"}</span>
    </label>
  `;

  body.appendChild(rowTargetLang);
  body.appendChild(rowEngine);
  body.appendChild(rowModel);
  body.appendChild(rowStyle);
  body.appendChild(rowVoice);
  body.appendChild(rowDucking);
  body.appendChild(rowPauseDucking);
  body.appendChild(rowSolo);

  // Footer
  const footer = document.createElement("div");
  footer.className = "tts-quick-footer";
  footer.innerHTML = `
    <div style="display: flex; align-items: center; gap: 8px;">
      <button type="button" class="btn-tts-quick-test" id="btnTtsQuickTest">${window.t ? window.t("transcriber.tts_btn_quick_test", {}, "🔊 Тест") : "🔊 Тест"}</button>
      <div id="quickTtsUploadIndicator" class="header-tts-upload-indicator" style="display: none;" title="${window.t ? window.t("transcriber.piper_dl_tooltip", {}, "Downloading Piper TTS voice model") : "Downloading Piper TTS voice model"}" role="status" tabindex="0" onclick="event.stopPropagation();">
        <img src="/static/img/TTS_Upload.png?v=2.9.172" alt="TTS Upload" class="tts-upload-img">
        <span class="tts-upload-percent">0%</span>
      </div>
    </div>
    <button type="button" class="btn-tts-quick-save" id="btnTtsQuickSave">${window.t ? window.t("transcriber.tts_btn_quick_save", {}, "✓ Save") : "✓ Save"}</button>
  `;

  popup.appendChild(header);
  popup.appendChild(body);
  popup.appendChild(footer);
  overlay.appendChild(popup);
  document.body.appendChild(overlay);
  activeTtsPopoverOverlay = overlay;

  positionTtsQuickSettingsPopover(popup, targetBadge);



  if (_lastTtsDownloadState && _lastTtsDownloadState.status === "running") {
    const qInd = popup.querySelector("#quickTtsUploadIndicator");
    if (qInd) {
      qInd.style.display = "inline-flex";
      const pctEl = qInd.querySelector(".tts-upload-percent");
      const pct = Math.max(0, Math.min(100, Math.round(Number(_lastTtsDownloadState.progress) || 0)));
      if (pctEl) pctEl.textContent = `${pct}%`;
      qInd.title = _lastTtsDownloadState.voiceName
        ? (window.t ? window.t("transcriber.piper_dl_progress", { name: _lastTtsDownloadState.voiceName, pct }, `Downloading Piper voice model (${_lastTtsDownloadState.voiceName}): ${pct}%`) : `Downloading Piper voice model (${_lastTtsDownloadState.voiceName}): ${pct}%`)
        : (window.t ? window.t("transcriber.piper_dl_progress_generic", { pct }, `Downloading Piper TTS voice model: ${pct}%`) : `Downloading Piper TTS voice model: ${pct}%`);
    }
  }

  const selEngine = popup.querySelector("#ttsQuickEngine");
  const selQuickModel = popup.querySelector("#ttsQuickModel");
  const selVoice = popup.querySelector("#ttsQuickVoice");
  const hintVoice = null;
  const getActiveLang = () => (selTargetLang && selTargetLang.value && selTargetLang.value !== "none") ? selTargetLang.value : (resolveCurrentTargetLang() || "ru");

  if (selQuickModel && !selQuickModel._ttsModelWired) {
    selQuickModel._ttsModelWired = true;
    if (selQuickModel.value && selQuickModel.value !== "__REFRESH_TTS_MODELS__") {
      selQuickModel._prevValidModel = selQuickModel.value;
    }
    selQuickModel.addEventListener("change", () => {
      if (selQuickModel.value === "__REFRESH_TTS_MODELS__") {
        refreshGeminiTtsModels(selQuickModel);
        return;
      }
      if (selQuickModel.value) {
        selQuickModel._prevValidModel = selQuickModel.value;
      }
      if (selEngine && selEngine.value === "groq") {
        const isAr = selQuickModel.value.includes("arabic");
        populateVoiceSelect(selVoice, "groq", isAr ? "ar" : "en", isAr ? "fahad" : "troy", hintVoice);
      }
    });
  }

  // Populate dynamic voice select
  populateVoiceSelect(selVoice, curEngine, getActiveLang(), curVoice, hintVoice);

  const rowQuickPiperStress = popup.querySelector("#ttsQuickRowPiperStress");
  const syncQuickPiperStressVisibility = () => {
    if (!rowQuickPiperStress) return;
    const eng = selEngine ? selEngine.value : curEngine;
    const langNow = getActiveLang();
    rowQuickPiperStress.style.display = (eng === "piper" && isSileroStressSupportedLang(langNow)) ? "flex" : "none";
  };
  syncQuickPiperStressVisibility();

  // Wire Target Language change to update voices dynamically
  if (selTargetLang) {
    selTargetLang.addEventListener("change", async () => {
      const chosenLang = getActiveLang();
      const eng = selEngine ? selEngine.value : (s.tts_engine || "gemini");
      syncQuickPiperStressVisibility();
      if (eng === "piper") {
        const checkRes = await checkAndPromptPiperModel(chosenLang, (newVoiceId) => {
          populateVoiceSelect(selVoice, "piper", chosenLang, newVoiceId, hintVoice);
        }, (fallbackEng) => {
          if (selEngine) selEngine.value = fallbackEng;
          rowModel.style.display = (fallbackEng === "gemini") ? "flex" : "none";
          rowStyle.style.display = (fallbackEng === "gemini") ? "flex" : "none";
          syncQuickPiperStressVisibility();
          populateVoiceSelect(selVoice, fallbackEng, chosenLang, null, hintVoice);
        });
        if (checkRes && checkRes.ok) {
          populateVoiceSelect(selVoice, "piper", chosenLang, checkRes.default_voice || null, hintVoice);
        }
      } else if (eng === "supertonic") {
        const checkSt = await checkAndPromptSupertonicModel(chosenLang, (newVoiceId) => {
          populateVoiceSelect(selVoice, "supertonic", chosenLang, newVoiceId, hintVoice);
        }, async (fallbackEng) => {
          if (selEngine) selEngine.value = fallbackEng;
          rowModel.style.display = (fallbackEng === "gemini") ? "flex" : "none";
          rowStyle.style.display = (fallbackEng === "gemini") ? "flex" : "none";
          syncQuickPiperStressVisibility();
          if (fallbackEng === "piper") {
            const pRes = await checkAndPromptPiperModel(chosenLang, (nv) => {
              populateVoiceSelect(selVoice, "piper", chosenLang, nv, hintVoice);
            }, (fb2) => {
              if (selEngine) selEngine.value = fb2;
              rowModel.style.display = (fb2 === "gemini") ? "flex" : "none";
              rowStyle.style.display = (fb2 === "gemini") ? "flex" : "none";
              syncQuickPiperStressVisibility();
              populateVoiceSelect(selVoice, fb2, chosenLang, null, hintVoice);
            });
            if (pRes && pRes.ok) populateVoiceSelect(selVoice, "piper", chosenLang, pRes.default_voice || null, hintVoice);
          } else {
            populateVoiceSelect(selVoice, fallbackEng, chosenLang, null, hintVoice);
          }
        });
        if (checkSt && checkSt.ok) {
          populateVoiceSelect(selVoice, "supertonic", chosenLang, checkSt.voice_id || (selVoice ? selVoice.value : curVoice), hintVoice);
        } else if (checkSt && checkSt.reason !== "unsupported") {
          populateVoiceSelect(selVoice, "supertonic", chosenLang, null, hintVoice);
        }
      } else {
        const keepVoi = getRememberedTtsVoice(eng, chosenLang) || (selVoice && selVoice.value) || curVoice;
        populateVoiceSelect(selVoice, eng, chosenLang, keepVoi, hintVoice);
      }
      positionTtsQuickSettingsPopover(popup, targetBadge);
    });
  }

  // Wire Engine change to show/hide model & update voices
  if (selEngine) {
    selEngine.addEventListener("change", async () => {
      const eng = selEngine.value;
      const chosenLang = getActiveLang();
      rowModel.style.display = (eng === "gemini" || eng === "groq") ? "flex" : "none";
      rowStyle.style.display = (eng === "gemini") ? "flex" : "none";
      syncQuickPiperStressVisibility();
      const lblMod = rowModel.querySelector(".tts-quick-label");
      const selMod = rowModel.querySelector("#ttsQuickModel");
      if (selMod) {
        if (eng === "groq") {
          if (lblMod) lblMod.textContent = window.t ? window.t("transcriber.tts_model_groq_lbl", {}, "⚡ Модель Groq TTS:") : "⚡ Модель Groq TTS:";
          selMod.innerHTML = `
            <option value="canopylabs/orpheus-v1-english">Orpheus V1 English (Expressive)</option>
            <option value="canopylabs/orpheus-arabic-saudi">Orpheus Arabic Saudi</option>
          `;
        } else if (eng === "gemini") {
          if (lblMod) lblMod.textContent = window.t ? window.t("transcriber.tts_model_lbl", {}, "🤖 Модель Gemini TTS:") : "🤖 Модель Gemini TTS:";
          renderTtsModelOptions(selMod, curModel);
        }
      }
      if (eng === "piper") {
        const checkRes = await checkAndPromptPiperModel(chosenLang, (newVoiceId) => {
          populateVoiceSelect(selVoice, "piper", chosenLang, newVoiceId, hintVoice);
        }, (fallbackEng) => {
          selEngine.value = fallbackEng;
          rowModel.style.display = (fallbackEng === "gemini") ? "flex" : "none";
          rowStyle.style.display = (fallbackEng === "gemini") ? "flex" : "none";
          syncQuickPiperStressVisibility();
          populateVoiceSelect(selVoice, fallbackEng, chosenLang, null, hintVoice);
        });
        if (checkRes && checkRes.ok) {
          populateVoiceSelect(selVoice, "piper", chosenLang, curVoice, hintVoice);
        }
      } else if (eng === "supertonic") {
        const checkSt = await checkAndPromptSupertonicModel(chosenLang, (newVoiceId) => {
          populateVoiceSelect(selVoice, "supertonic", chosenLang, newVoiceId, hintVoice);
        }, async (fallbackEng) => {
          selEngine.value = fallbackEng;
          rowModel.style.display = (fallbackEng === "gemini") ? "flex" : "none";
          rowStyle.style.display = (fallbackEng === "gemini") ? "flex" : "none";
          syncQuickPiperStressVisibility();
          if (fallbackEng === "piper") {
            const pRes = await checkAndPromptPiperModel(chosenLang, (nv) => {
              populateVoiceSelect(selVoice, "piper", chosenLang, nv, hintVoice);
            }, (fb2) => {
              selEngine.value = fb2;
              rowModel.style.display = (fb2 === "gemini") ? "flex" : "none";
              rowStyle.style.display = (fb2 === "gemini") ? "flex" : "none";
              syncQuickPiperStressVisibility();
              populateVoiceSelect(selVoice, fb2, chosenLang, null, hintVoice);
            });
            if (pRes && pRes.ok) populateVoiceSelect(selVoice, "piper", chosenLang, pRes.default_voice || null, hintVoice);
          } else {
            populateVoiceSelect(selVoice, fallbackEng, chosenLang, null, hintVoice);
          }
        });
        if (checkSt && checkSt.ok) {
          populateVoiceSelect(selVoice, "supertonic", chosenLang, checkSt.voice_id || curVoice, hintVoice);
        } else if (checkSt && checkSt.reason !== "unsupported") {
          populateVoiceSelect(selVoice, "supertonic", chosenLang, null, hintVoice);
        }
      } else {
        const keepVoi = getRememberedTtsVoice(eng, chosenLang) || curVoice;
        populateVoiceSelect(selVoice, eng, chosenLang, keepVoi, hintVoice);
      }
      positionTtsQuickSettingsPopover(popup, targetBadge);
    });
  }

  // Handle click on download option in voice select
  if (selVoice) {
    selVoice.addEventListener("change", async () => {
      if (selVoice.value && selVoice.value.startsWith("__download__")) {
        const specificVoice = selVoice.value.includes(":") ? selVoice.value.split(":")[1] : null;
        const activeEng = selEngine ? selEngine.value : curEngine;
        if (activeEng === "supertonic") {
          const stRes = await checkAndPromptSupertonicModel(getActiveLang(), (newVoiceId) => {
            populateVoiceSelect(selVoice, "supertonic", getActiveLang(), newVoiceId, hintVoice);
          }, null, specificVoice);
          if (!stRes || !stRes.ok) {
            populateVoiceSelect(selVoice, "supertonic", getActiveLang(), curVoice, hintVoice);
          }
        } else {
          await checkAndPromptPiperModel(getActiveLang(), (newVoiceId) => {
            populateVoiceSelect(selVoice, "piper", getActiveLang(), newVoiceId, hintVoice);
          }, null, specificVoice);
        }
      }
    });
  }

  // Wire Ducking range input display and live ducking (0..25%)
  const rngDucking = popup.querySelector("#ttsQuickDucking");
  const valDucking = popup.querySelector("#ttsQuickDuckingVal");
  if (rngDucking && valDucking) {
    rngDucking.addEventListener("input", () => {
      const rawV = parseInt(rngDucking.value, 10);
      const val = Number.isFinite(rawV) ? Math.max(0, Math.min(25, rawV)) : 0;
      valDucking.textContent = val === 0 ? duckMute : `${val}%`;
      const duckFactor = val / 100.0;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_ducking_level = duckFactor;
      }
      if (window.ttsAudioQueueManager) {
        window.ttsAudioQueueManager.updateLiveDucking(duckFactor);
      }
    });
  }

  // Wire Pause Ducking range input display and live idle ducking (0..25%)
  const rngPauseDucking = popup.querySelector("#ttsQuickPauseDucking");
  const valPauseDucking = popup.querySelector("#ttsQuickPauseDuckingVal");
  if (rngPauseDucking && valPauseDucking) {
    rngPauseDucking.addEventListener("input", () => {
      const rawV = parseInt(rngPauseDucking.value, 10);
      const val = Number.isFinite(rawV) ? Math.max(0, Math.min(25, rawV)) : 0;
      valPauseDucking.textContent = val === 0 ? duckMute : `${val}%`;
      const pauseDuckFactor = val / 100.0;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_pause_ducking_level = pauseDuckFactor;
      }
      if (window.ttsAudioQueueManager) {
        window.ttsAudioQueueManager.syncIdleDucking(0.08);
      }
    });
  }

  // Wire Solo mode checkbox
  const cbSolo = popup.querySelector("#ttsQuickSolo");
  if (cbSolo) {
    cbSolo.addEventListener("change", () => {
      const isSolo = cbSolo.checked;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_mute_others = isSolo;
      }
      const optMute = document.getElementById("optTtsMuteOthers");
      if (optMute) optMute.checked = isSolo;
      syncTtsSoloMode();
      if (typeof window.summaryTtsReader !== "undefined" && window.summaryTtsReader && window.summaryTtsReader.isPlaying) {
        window.summaryTtsReader.applySoloMute(isSolo);
      }
      if (window.ttsAudioQueueManager) {
        window.ttsAudioQueueManager.syncIdleDucking(0.08);
      }
    });
  }

  // Wire Announce callsign checkbox
  const cbAnnounce = popup.querySelector("#ttsQuickAnnounceCallsign");
  if (cbAnnounce) {
    cbAnnounce.addEventListener("change", () => {
      const isAnnounce = cbAnnounce.checked;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_announce_callsign = isAnnounce;
      }
      const optAnnounce = document.getElementById("optTtsAnnounceCallsign");
      if (optAnnounce) optAnnounce.checked = isAnnounce;
    });
  }

  // Wire Skip short callsign checkbox
  const cbSkipShort = popup.querySelector("#ttsQuickSkipShortCallsign");
  if (cbSkipShort) {
    cbSkipShort.addEventListener("change", () => {
      const isSkipShort = cbSkipShort.checked;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_skip_short_callsign = isSkipShort;
      }
      const optSkipShort = document.getElementById("optTtsSkipShortCallsign");
      if (optSkipShort) optSkipShort.checked = isSkipShort;
    });
  }

  // Wire Piper Silero Stress checkbox
  const cbPiperStress = popup.querySelector("#ttsQuickPiperStress");
  if (cbPiperStress) {
    cbPiperStress.addEventListener("change", () => {
      const useStress = cbPiperStress.checked;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_piper_use_stress = useStress;
      }
      const optPiperStress = document.getElementById("optTtsPiperUseStress");
      if (optPiperStress) optPiperStress.checked = useStress;
    });
  }

  // Test button
  const btnTest = popup.querySelector("#btnTtsQuickTest");
  if (btnTest) {
    btnTest.addEventListener("click", async (e) => {
      e.stopPropagation();
      const eng = selEngine ? selEngine.value : "gemini";
      const quickModEl = popup.querySelector("#ttsQuickModel");
      const rawQuickMod = quickModEl ? quickModEl.value : "";
      const mod = (rawQuickMod && rawQuickMod !== "__REFRESH_TTS_MODELS__")
        ? rawQuickMod
        : ((quickModEl && quickModEl._prevValidModel) || (eng === "groq" ? "canopylabs/orpheus-v1-english" : ""));
      if (eng === "gemini" && !sanitizeGeminiTtsModel(mod)) {
        showGeminiModelSelectionNotice("tts");
        return;
      }
      const sty = popup.querySelector("#ttsQuickStyle") ? popup.querySelector("#ttsQuickStyle").value : "radio";
      const voi = selVoice ? selVoice.value : "auto";
      const spd = 1.0;
      const rawQuickTestDuck = rngDucking ? parseFloat(rngDucking.value) : NaN;
      const duckVal = Number.isFinite(rawQuickTestDuck) ? (Math.max(0, Math.min(25, rawQuickTestDuck)) / 100.0) : 0.03;
      const solo = popup.querySelector("#ttsQuickSolo") ? popup.querySelector("#ttsQuickSolo").checked : true;
      const announce = popup.querySelector("#ttsQuickAnnounceCallsign") ? popup.querySelector("#ttsQuickAnnounceCallsign").checked : false;
      const actHid = (typeof window.getActiveHotspotId === "function") ? window.getActiveHotspotId() : "default";

      btnTest.disabled = true;
      const oldTxt = btnTest.textContent;
      btnTest.textContent = "⏳...";

      const uiLang = (typeof window !== "undefined" && window.I18N && (window.I18N.currentLanguage || window.I18N.currentLang)) ||
                     (typeof localStorage !== "undefined" && localStorage.getItem("proxdmr_language")) ||
                     "ru";
      let testLang = uiLang;
      let testVoice = voi || "";
      if (testVoice.startsWith("__download__:")) {
        testVoice = testVoice.split(":")[1];
      } else if (testVoice === "__download__") {
        testVoice = "";
      }
      if (eng === "piper" && testVoice && testVoice !== "auto") {
        const vMatch = testVoice.match(/^([a-z]{2})_[A-Z]{2}-/i);
        if (vMatch) {
          testLang = vMatch[1].toLowerCase();
        }
      }
      let testText = getTtsTestPhrase(testLang);

      try {
        if (eng === "browser") {
          if (!window.speechSynthesis) {
            showToast(window.t ? window.t("transcriber.toast_tts_unsupported", {}, "Web Speech API is not supported by your browser") : "Web Speech API is not supported by your browser", 3000);
          } else {
            // Cancel any running speech
            window.speechSynthesis.cancel();

            // Duck original DMR audio during test
            if (window.ttsAudioQueueManager) {
              window.ttsAudioQueueManager.applyDucking(actHid, slot, duckVal, solo);
            }

            const cleanPhrase = cleanTextForClientTts(testText, testLang);
            const ut = new SpeechSynthesisUtterance(cleanPhrase);
            ut.rate = spd;
            ut.lang = BCP47_LANG_MAP[testLang] || testLang;

            let vol = 80;
            if (typeof window.getHotspotVolume === "function") {
              vol = window.getHotspotVolume(actHid);
            }
            ut.volume = Math.max(0.0, Math.min(1.0, (vol / 100.0) * 0.40));

            try {
              const voices = window.speechSynthesis.getVoices();
              if (voices && voices.length > 0) {
                const langPrefix = testLang.substring(0, 2).toLowerCase();
                const matching = voices.filter(v => v.lang && v.lang.toLowerCase().startsWith(langPrefix));
                if (matching.length > 0) ut.voice = matching[0];
              }
            } catch (_) {}

            let restored = false;
            const onTestDone = () => {
              if (restored) return;
              restored = true;
              if (window.ttsAudioQueueManager) {
                window.ttsAudioQueueManager.finishPlayback();
              }
            };

            ut.onend = onTestDone;
            ut.onerror = onTestDone;

            window.speechSynthesis.speak(ut);
            showToast(window.t ? window.t("transcriber.toast_tts_local", { lang: testLang.toUpperCase() }, `🔊 Local synthesis [${testLang.toUpperCase()}]`) : `🔊 Local synthesis [${testLang.toUpperCase()}]`, 2000);
          }
        } else if (eng === "piper") {
          const checkRes = await checkAndPromptPiperModel(testLang, null, null, testVoice);
          if (!checkRes || !checkRes.ok) {
            btnTest.disabled = false;
            btnTest.textContent = oldTxt;
            return;
          }
          const qPiperStressEl = popup.querySelector("#ttsQuickPiperStress");
          const resp = await fetch("/api/transcriber/tts-test", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: testText,
              engine: "piper",
              voice: testVoice,
              speed: spd,
              target_lang: testLang,
              announce_callsign: announce,
              callsign: "RX6AWG",
              piper_use_stress: qPiperStressEl ? qPiperStressEl.checked : true
            })
          });
          const res = await resp.json();
          if (res.status === "ok" && res.audio_base64) {
            if (window.ttsAudioQueueManager) {
              window.ttsAudioQueueManager.enqueue({
                hotspot_id: actHid,
                slot: slot,
                audio_base64: res.audio_base64,
                text: testText,
                engine: "piper",
                speed: spd,
                ducking_level: duckVal,
                mute_others: solo,
                is_test: true,
                bypassMute: true
              });
            }
            showToast(window.t ? window.t("transcriber.piper_toast_test", { lang: testLang.toUpperCase(), voice: testVoice || "default" }, `🔊 Тест Piper TTS [${testLang.toUpperCase()}] (${testVoice || "default"})...`) : `🔊 Тест Piper TTS [${testLang.toUpperCase()}] (${testVoice || "default"})...`, 2500);
          } else {
            console.warn("[TTS] Quick test Piper error:", res);
            const errDetail = res.message || res.detail || (window.t ? window.t("transcriber.err_synth", {}, "Synthesis error") : "Synthesis error");
            showToast(window.t ? window.t("transcriber.toast_tts_piper_err", { error: errDetail }, `⚠️ Piper TTS: ${errDetail}`) : `⚠️ Piper TTS: ${errDetail}`, 3500);
          }
        } else if (eng === "supertonic") {
          const stLang = getActiveLang() || testLang;
          const stText = getTtsTestPhrase(stLang);
          const checkRes = await checkAndPromptSupertonicModel(stLang, (nv) => {
            populateVoiceSelect(selVoice, "supertonic", stLang, nv, hintVoice);
          }, null, testVoice || null);
          if (!checkRes || !checkRes.ok) {
            btnTest.disabled = false;
            btnTest.textContent = oldTxt;
            return;
          }
          const effStVoice = checkRes.voice_id || testVoice || "auto";
          const resp = await fetch("/api/transcriber/tts-test", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: stText,
              engine: "supertonic",
              voice: effStVoice,
              speed: spd,
              target_lang: stLang,
              announce_callsign: announce,
              callsign: "RX6AWG"
            })
          });
          const res = await resp.json();
          if (res.status === "ok" && res.audio_base64) {
            if (window.ttsAudioQueueManager) {
              window.ttsAudioQueueManager.enqueue({
                hotspot_id: actHid,
                slot: slot,
                audio_base64: res.audio_base64,
                text: stText,
                engine: "supertonic",
                speed: spd,
                ducking_level: duckVal,
                mute_others: solo,
                is_test: true,
                bypassMute: true
              });
            }
            showToast(
              window.t
                ? window.t("transcriber.silero_gemini_toast_test", { engine: "Supertonic 3 TTS", lang: stLang.toUpperCase(), voice: effStVoice || "M1" }, `🔊 Supertonic 3 TTS [${stLang.toUpperCase()}] (${effStVoice || "M1"})...`)
                : `🔊 Supertonic 3 TTS [${stLang.toUpperCase()}] (${effStVoice || "M1"})...`,
              2500
            );
          } else {
            console.warn("[TTS] Quick test Supertonic error:", res);
            const errDetail = res.message || res.detail || (window.t ? window.t("transcriber.err_synth", {}, "Synthesis error") : "Synthesis error");
            showToast(window.t ? window.t("transcriber.toast_tts_supertonic_err", { error: errDetail }, `⚠️ Supertonic 3: ${errDetail}`) : `⚠️ Supertonic 3: ${errDetail}`, 3500);
          }
        } else if (eng === "groq") {
          const testVoice = (voi === "auto" || !voi) ? "troy" : voi;
          const activeKeys = getActiveEngineKeys("groq");
          if (!activeKeys.length) {
            const all = getEngineKeys("groq");
            const warn = all.length > 0
              ? (window.t ? window.t("transcriber.apikeys_warn_no_other_keys", {}, "⚠️ Only 1 key in list — add keys from line 2 or enable key 1") : "⚠️ Only 1 key in list — add keys from line 2 or enable key 1")
              : (window.t ? window.t("transcriber.groq_need_key_test", {}, "⚠️ Specify a Groq API key to test audio") : "⚠️ Specify a Groq API key to test audio");
            showToast(warn, 3500);
            btnTest.disabled = false;
            btnTest.textContent = oldTxt;
            return;
          }

          const resp = await fetch("/api/transcriber/tts-test", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: testText,
              voice: testVoice,
              model: mod || "canopylabs/orpheus-v1-english",
              api_key: null,
              target_lang: testLang,
              engine: "groq",
              speed: spd,
              announce_callsign: announce,
              callsign: "RX6AWG",
              tts_style: sty
            })
          });
          const res = await resp.json();
          if (res.status === "ok" && res.audio_base64) {
            if (window.ttsAudioQueueManager) {
              window.ttsAudioQueueManager.enqueue({
                hotspot_id: actHid,
                slot: slot,
                audio_base64: res.audio_base64,
                text: testText,
                engine: "groq",
                speed: spd,
                ducking_level: duckVal,
                mute_others: solo,
                is_test: true,
                bypassMute: true
              });
            }
            showToast(window.t ? window.t("transcriber.groq_toast_test", { lang: testLang.toUpperCase(), voice: testVoice }, `🔊 Groq TTS Test [${testLang.toUpperCase()}] (${testVoice})...`) : `🔊 Groq TTS Test [${testLang.toUpperCase()}] (${testVoice})...`, 2500);
          } else {
            console.warn("[TTS] Quick test Groq error:", res);
            const errDetail = res.message || res.detail || (window.t ? window.t("transcriber.err_synth", {}, "Synthesis error") : "Synthesis error");
            showToast(window.t ? window.t("transcriber.groq_tts_err", { error: errDetail }, `⚠️ Groq TTS: ${errDetail}`) : `⚠️ Groq TTS: ${errDetail}`, 3500);
          }
        } else {
          const testVoice = (eng === "gemini" && voi === "auto") ? "Puck" : voi;
          if (eng === "gemini") {
            const activeKeys = getActiveEngineKeys("gemini");
            if (!activeKeys.length) {
              const all = getEngineKeys("gemini");
              const warn = all.length > 0
                ? (window.t ? window.t("transcriber.apikeys_warn_no_other_keys", {}, "⚠️ В списке только 1 ключ — добавьте ключи со 2-й строки или включите 1-й ключ") : "⚠️ В списке только 1 ключ — добавьте ключи со 2-й строки или включите 1-й ключ")
                : (window.t ? window.t("transcriber.toast_need_key", {}, "⚠️ Укажите API-ключ Gemini для проверки звука") : "⚠️ Укажите API-ключ Gemini для проверки звука");
              showToast(warn, 3500);
              btnTest.disabled = false;
              btnTest.textContent = oldTxt;
              return;
            }
          }

          const resp = await fetch("/api/transcriber/tts-test", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: testText,
              voice: testVoice,
              model: mod,
              api_key: null,
              target_lang: testLang,
              engine: eng,
              speed: spd,
              announce_callsign: announce,
              callsign: "RX6AWG",
              tts_style: sty
            })
          });
          const res = await resp.json();
          if (res.status === "ok" && res.audio_base64) {
            if (window.ttsAudioQueueManager) {
              window.ttsAudioQueueManager.enqueue({
                hotspot_id: actHid,
                slot: slot,
                audio_base64: res.audio_base64,
                text: testText,
                engine: eng,
                speed: spd,
                ducking_level: duckVal,
                mute_others: solo,
                is_test: true,
                bypassMute: true
              });
            }
            const engLabel = (eng === "silero") ? "Silero TTS" : "Gemini TTS";
            showToast(
              window.t
                ? window.t("transcriber.silero_gemini_toast_test", { engine: engLabel, lang: testLang.toUpperCase(), voice: testVoice || "default" }, `🔊 ${engLabel} Test [${testLang.toUpperCase()}] (${testVoice || "default"})...`)
                : `🔊 ${engLabel} Test [${testLang.toUpperCase()}] (${testVoice || "default"})...`,
              2500
            );
          } else {
            console.warn("[TTS] Quick test error:", res);
            showToast(`⚠️ ${formatGeminiError(res.message || res.detail || res, "tts")}`, 3500);
          }
        }
      } catch (err) {
        console.error("[TTS] Quick test exception:", err);
        showToast(`⚠️ ${formatGeminiError(err, "tts")}`, 3500);
      } finally {
        btnTest.disabled = false;
        btnTest.textContent = oldTxt;
      }
    });
  }

  // Save button
  const btnSave = popup.querySelector("#btnTtsQuickSave");
  if (btnSave) {
    btnSave.addEventListener("click", async (e) => {
      e.stopPropagation();
      const chosenTargetLang = getActiveLang();
      const eng = selEngine ? selEngine.value : "gemini";
      const quickModEl = popup.querySelector("#ttsQuickModel");
      const rawQuickMod = quickModEl ? quickModEl.value : "";
      const mod = (rawQuickMod && rawQuickMod !== "__REFRESH_TTS_MODELS__")
        ? rawQuickMod
        : ((quickModEl && quickModEl._prevValidModel) || (eng === "groq" ? "canopylabs/orpheus-v1-english" : ""));
      if (eng === "gemini" && !sanitizeGeminiTtsModel(mod)) {
        showGeminiModelSelectionNotice("tts");
        return;
      }
      const sty = popup.querySelector("#ttsQuickStyle") ? popup.querySelector("#ttsQuickStyle").value : "radio";
      const rawQuickVoi = (selVoice && selVoice.value && !selVoice.value.startsWith("__download__")) ? selVoice.value : "";
      const voi = rawQuickVoi || getRememberedTtsVoice(eng, chosenTargetLang) || curVoice || "auto";
      rememberTtsVoice(eng, chosenTargetLang, voi);
      const spd = 1.0;
      const rawQuickD = rngDucking ? parseFloat(rngDucking.value) : NaN;
      const dVal = Number.isFinite(rawQuickD) ? (Math.max(0, Math.min(25, rawQuickD)) / 100.0) : 0.03;
      const rawQuickP = rngPauseDucking ? parseFloat(rngPauseDucking.value) : NaN;
      const pVal = Number.isFinite(rawQuickP) ? (Math.max(0, Math.min(25, rawQuickP)) / 100.0) : 0.13;
      const solo = popup.querySelector("#ttsQuickSolo") ? popup.querySelector("#ttsQuickSolo").checked : true;
      const announce = popup.querySelector("#ttsQuickAnnounceCallsign") ? popup.querySelector("#ttsQuickAnnounceCallsign").checked : false;
      const skipShort = popup.querySelector("#ttsQuickSkipShortCallsign") ? popup.querySelector("#ttsQuickSkipShortCallsign").checked : true;
      const piperStress = popup.querySelector("#ttsQuickPiperStress") ? popup.querySelector("#ttsQuickPiperStress").checked : true;

      const normTargetLang = (chosenTargetLang || "ru").toLowerCase().trim().split(/[-_]/)[0];
      const effTargetLang = normTargetLang === "ua" ? "uk" : normTargetLang;
      if (eng === "supertonic" && effTargetLang !== "none" && !SUPERTONIC_SUPPORTED_LANGUAGES.includes(effTargetLang)) {
        showToast(
          window.t
            ? window.t("transcriber.supertonic_unsupported_toast", { lang: effTargetLang.toUpperCase() }, `⚠️ Язык [${effTargetLang.toUpperCase()}] не поддерживается в Supertonic 3 TTS. Выберите Piper TTS или Gemini API.`)
            : `⚠️ Язык [${effTargetLang.toUpperCase()}] не поддерживается в Supertonic 3 TTS. Выберите Piper TTS или Gemini API.`,
          4500
        );
        return;
      }

      btnSave.disabled = true;
      btnSave.textContent = "⏳...";



      // Stop active TTS audio queue if target language changed
      if (chosenTargetLang !== s.target_lang && window.ttsAudioQueueManager) {
        window.ttsAudioQueueManager.stopAll();
      }

      const payload = {
        target_lang: chosenTargetLang,
        tts_engine: eng,
        tts_model: mod,
        tts_voice: voi,
        tts_voices_by_engine: _loadRememberedTtsVoicesMap(),
        tts_speed: spd,
        tts_ducking_level: dVal,
        tts_pause_ducking_level: pVal,
        tts_mute_others: solo,
        tts_announce_callsign: announce,
        tts_skip_short_callsign: skipShort,
        tts_piper_use_stress: piperStress,
        tts_style: sty
      };

      try {
        const resp = await fetch("/api/transcriber/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const resJson = await resp.json();
        if (resJson.status === "ok") {
          if (resJson.settings) {
            window.transcriberSettings = Object.assign({}, window.transcriberSettings, resJson.settings);
            if (resJson.settings.api_key) setTranscriberKey("gemini", resJson.settings.api_key);
            if (resJson.settings.groq_api_key) setTranscriberKey("groq", resJson.settings.groq_api_key);
          } else {
            if (!window.transcriberSettings) window.transcriberSettings = {};
            window.transcriberSettings.target_lang = chosenTargetLang;
            window.transcriberSettings.tts_engine = eng;
            window.transcriberSettings.tts_model = mod;
            window.transcriberSettings.tts_voice = voi;
            window.transcriberSettings.tts_speed = spd;
            window.transcriberSettings.tts_ducking_level = dVal;
            window.transcriberSettings.tts_pause_ducking_level = pVal;
            window.transcriberSettings.tts_mute_others = solo;
            window.transcriberSettings.tts_announce_callsign = announce;
            window.transcriberSettings.tts_skip_short_callsign = skipShort;
            window.transcriberSettings.tts_piper_use_stress = piperStress;
            window.transcriberSettings.tts_style = sty;
          }

          // Refresh TTS badges on all cards
          refreshAllSlotTtsBadges(chosenTargetLang);

          // Sync main settings modal form inputs if they exist
          const optTl = document.getElementById("optTranscriberTargetLang");
          if (optTl) optTl.value = chosenTargetLang;
          const optNoTrans = document.getElementById("optTranscriberNoTranslate");
          if (optNoTrans && optNoTrans.checked) {
            optNoTrans.checked = false;
            optNoTrans.dispatchEvent(new Event("change"));
          }

          const optEng = document.getElementById("optTtsEngine");
          if (optEng) optEng.value = eng;
          const optMod = document.getElementById("optTtsModel");
          if (optMod) optMod.value = mod;
          const grpModel = document.getElementById("groupGeminiTtsModel");
          if (grpModel) grpModel.style.display = (eng === "gemini") ? "block" : "none";
          const optSty = document.getElementById("optTtsStyle");
          if (optSty) optSty.value = sty;
          const grpStyle = document.getElementById("groupGeminiTtsStyle");
          if (grpStyle) grpStyle.style.display = (eng === "gemini") ? "block" : "none";
          const optVoi = document.getElementById("optTtsVoice");
          const optHint = document.getElementById("ttsVoiceHint");
          if (optVoi) {
            populateVoiceSelect(optVoi, eng, chosenTargetLang, voi, optHint);
          }
          const optDck = document.getElementById("optTtsDucking");
          if (optDck) {
            const dPct = Math.max(0, Math.min(25, Math.round(dVal * 100)));
            optDck.value = String(dPct);
            const dValEl = document.getElementById("optTtsDuckingVal");
            if (dValEl) {
              dValEl.textContent = (dPct === 0)
                ? (window.t ? window.t("transcriber.duck_silence", {}, "0% (тишина)") : "0% (тишина)")
                : `${dPct}%`;
            }
          }
          const optPauseDck = document.getElementById("optTtsPauseDucking");
          if (optPauseDck) {
            const pPct = Math.max(0, Math.min(25, Math.round(pVal * 100)));
            optPauseDck.value = String(pPct);
            const pValEl = document.getElementById("optTtsPauseDuckingVal");
            if (pValEl) {
              pValEl.textContent = (pPct === 0)
                ? (window.t ? window.t("transcriber.duck_silence", {}, "0% (тишина)") : "0% (тишина)")
                : `${pPct}%`;
            }
          }
          const optMute = document.getElementById("optTtsMuteOthers");
          if (optMute) optMute.checked = solo;
          const optAnnounce = document.getElementById("optTtsAnnounceCallsign");
          if (optAnnounce) optAnnounce.checked = announce;
          const optSkipShort = document.getElementById("optTtsSkipShortCallsign");
          if (optSkipShort) optSkipShort.checked = skipShort;
          const optPiperStress = document.getElementById("optTtsPiperUseStress");
          if (optPiperStress) optPiperStress.checked = piperStress;
          updatePiperStressVisibility(eng, chosenTargetLang);

          syncTtsSoloMode();
          if (typeof window.summaryTtsReader !== "undefined" && window.summaryTtsReader && window.summaryTtsReader.isPlaying) {
            window.summaryTtsReader.applySoloMute(solo);
          }

          if (window.ttsAudioQueueManager) {
            window.ttsAudioQueueManager.syncIdleDucking(0.15);
          }

          showToast(window.t ? window.t("transcriber.tts_params_saved", {}, "✓ TTS settings saved") : "✓ TTS settings saved", 2500);
          closeTtsQuickSettingsPopover();
        } else {
          showToast(window.t ? window.t("transcriber.tts_settings_save_err", {}, "⚠️ Failed to save TTS settings") : "⚠️ Failed to save TTS settings", 3000);
          btnSave.disabled = false;
          btnSave.textContent = window.t ? window.t("transcriber.tts_btn_quick_save", {}, "✓ Save") : "✓ Save";
        }
      } catch (err) {
        console.error(err);
        showToast(window.t ? window.t("transcriber.net_error", {}, "⚠️ Server connection error") : "⚠️ Server connection error", 3000);
        btnSave.disabled = false;
        btnSave.textContent = window.t ? window.t("transcriber.tts_btn_quick_save", {}, "✓ Save") : "✓ Save";
      }
    });
  }

  // Close handlers
  const closeBtn = header.querySelector(".tts-quick-close");
  if (closeBtn) {
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeTtsQuickSettingsPopover();
    });
  }

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      closeTtsQuickSettingsPopover();
    }
  });

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      window.removeEventListener("keydown", onKeyDown);
      closeTtsQuickSettingsPopover();
    }
  };
  window.addEventListener("keydown", onKeyDown);
}

function setupSlotTtsClick(row, slot) {
  if (!row) return;
  const ttsBadge = row.querySelector(".vfo-tts-badge");
  if (!ttsBadge || ttsBadge._wiredTts) return;
  ttsBadge._wiredTts = true;
  ttsBadge.setAttribute("role", "button");
  ttsBadge.setAttribute("tabindex", "0");

  let pressTimer = null;
  let isLongPress = false;
  let startX = 0;
  let startY = 0;
  const LONG_PRESS_MS = 500;

  const cancelPress = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
    ttsBadge.classList.remove("vfo-tts-pressing");
  };

  const startPress = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    isLongPress = false;
    startX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    startY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
    ttsBadge.classList.add("vfo-tts-pressing");

    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      pressTimer = null;
      isLongPress = true;
      ttsBadge.classList.remove("vfo-tts-pressing");
      triggerHaptic(35);
      openTtsQuickSettingsPopover(ttsBadge, row, slot);
    }, LONG_PRESS_MS);
  };

  const movePress = (e) => {
    if (!pressTimer) return;
    const curX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    const curY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
    if (Math.hypot(curX - startX, curY - startY) > 10) {
      cancelPress();
    }
  };

  ttsBadge.addEventListener("pointerdown", startPress);
  ttsBadge.addEventListener("pointermove", movePress);
  ttsBadge.addEventListener("pointerup", cancelPress);
  ttsBadge.addEventListener("pointercancel", cancelPress);
  ttsBadge.addEventListener("pointerleave", cancelPress);

  ttsBadge.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    cancelPress();
    openTtsQuickSettingsPopover(ttsBadge, row, slot);
  });

  const onTtsClick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (isLongPress) {
      isLongPress = false;
      return;
    }
    toggleSlotTts(row, slot);
  };
  ttsBadge.addEventListener("click", onTtsClick);

  let keyTimer = null;
  let isKeyLongPress = false;
  ttsBadge.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      if (e.repeat) return;
      if (e.shiftKey || e.altKey) {
        e.preventDefault();
        openTtsQuickSettingsPopover(ttsBadge, row, slot);
        return;
      }
      isKeyLongPress = false;
      keyTimer = setTimeout(() => {
        keyTimer = null;
        isKeyLongPress = true;
        openTtsQuickSettingsPopover(ttsBadge, row, slot);
      }, LONG_PRESS_MS);
    }
  });
  ttsBadge.addEventListener("keyup", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      if (keyTimer) {
        clearTimeout(keyTimer);
        keyTimer = null;
      }
      if (!isKeyLongPress) {
        e.preventDefault();
        toggleSlotTts(row, slot);
      }
      isKeyLongPress = false;
    }
  });
}

function setupRecTtsButton() {
  const recTtsBtn = document.getElementById("recTtsBtn");
  if (!recTtsBtn || recTtsBtn._wiredRecTts) return;
  recTtsBtn._wiredRecTts = true;
  recTtsBtn.setAttribute("role", "button");
  recTtsBtn.setAttribute("tabindex", "0");

  let pressTimer = null;
  let isLongPress = false;
  let startX = 0;
  let startY = 0;
  const LONG_PRESS_MS = 500;

  const cancelPress = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
    recTtsBtn.classList.remove("vfo-tts-pressing");
  };

  const getRecSlot = () => {
    const recMgr = window.recordingsManager || (window.__proxdmr && window.__proxdmr.recordingsManager);
    return (recMgr && recMgr.currentRecording) ? recMgr.currentRecording.slot : null;
  };

  const startPress = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    isLongPress = false;
    startX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    startY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
    recTtsBtn.classList.add("vfo-tts-pressing");

    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      pressTimer = null;
      isLongPress = true;
      recTtsBtn.classList.remove("vfo-tts-pressing");
      triggerHaptic(35);
      openTtsQuickSettingsPopover(recTtsBtn, null, getRecSlot());
    }, LONG_PRESS_MS);
  };

  const movePress = (e) => {
    if (!pressTimer) return;
    const curX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    const curY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
    if (Math.hypot(curX - startX, curY - startY) > 10) {
      cancelPress();
    }
  };

  recTtsBtn.addEventListener("pointerdown", startPress);
  recTtsBtn.addEventListener("pointermove", movePress);
  recTtsBtn.addEventListener("pointerup", cancelPress);
  recTtsBtn.addEventListener("pointercancel", cancelPress);
  recTtsBtn.addEventListener("pointerleave", cancelPress);

  recTtsBtn.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    cancelPress();
    openTtsQuickSettingsPopover(recTtsBtn, null, getRecSlot());
  });

  recTtsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (isLongPress) {
      isLongPress = false;
      return;
    }
    if (typeof window.isAnySlotTtsActive === "function" && window.isAnySlotTtsActive()) {
      showToast(window.t ? window.t("transcriber.live_tts_active_rec_err", {}, "⚠️ Активен голосовой синтез на канале эфира. Отключите синтез TS для озвучки записи.") : "⚠️ Активен голосовой синтез на канале эфира. Отключите синтез TS для озвучки записи.", 3000);
      return;
    }
    const recMgr = window.recordingsManager || (window.__proxdmr && window.__proxdmr.recordingsManager);
    if (recMgr && typeof recMgr.toggleTtsPlayback === "function") {
      recMgr.toggleTtsPlayback();
    }
  });

  let keyTimer = null;
  let isKeyLongPress = false;
  recTtsBtn.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      if (e.repeat) return;
      if (e.shiftKey || e.altKey) {
        e.preventDefault();
        openTtsQuickSettingsPopover(recTtsBtn, null, getRecSlot());
        return;
      }
      isKeyLongPress = false;
      keyTimer = setTimeout(() => {
        keyTimer = null;
        isKeyLongPress = true;
        openTtsQuickSettingsPopover(recTtsBtn, null, getRecSlot());
      }, LONG_PRESS_MS);
    }
  });
  recTtsBtn.addEventListener("keyup", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      if (keyTimer) {
        clearTimeout(keyTimer);
        keyTimer = null;
      }
      if (!isKeyLongPress) {
        e.preventDefault();
        if (typeof window.isAnySlotTtsActive === "function" && window.isAnySlotTtsActive()) {
          showToast(window.t ? window.t("transcriber.live_tts_active_rec_err", {}, "⚠️ Активен голосовой синтез на канале эфира. Отключите синтез TS для озвучки записи.") : "⚠️ Активен голосовой синтез на канале эфира. Отключите синтез TS для озвучки записи.", 3000);
          return;
        }
        const recMgr = window.recordingsManager || (window.__proxdmr && window.__proxdmr.recordingsManager);
        if (recMgr && typeof recMgr.toggleTtsPlayback === "function") {
          recMgr.toggleTtsPlayback();
        }
      }
      isKeyLongPress = false;
    }
  });
}

function toggleSlotTts(row, slot) {
  if (!row) return;
  const card = row.closest(".radio-container");
  const rawHid = card ? card.dataset.hotspotId : null;
  const hid = resolveHotspotId(rawHid || window.activeHotspotId);

  const isCurrentlyActive = isSlotTtsActive(hid, slot);
  const newState = !isCurrentlyActive;

  if (newState) {
    // 1. STOP ALL OTHER LIVE SLOT TTS ACROSS ALL HOTSPOTS
    const hsList = (typeof window !== "undefined" && window.currentHotspots) || [];
    const allHids = new Set();
    allHids.add(resolveHotspotId("default"));
    if (Array.isArray(hsList)) {
      hsList.forEach(h => { if (h && h.id) allHids.add(resolveHotspotId(h.id)); });
    }
    if (typeof document !== "undefined") {
      document.querySelectorAll(".radio-container[data-hotspot-id]").forEach(el => {
        if (el.dataset.hotspotId) allHids.add(resolveHotspotId(el.dataset.hotspotId));
      });
    }

    allHids.forEach(h => {
      [1, 2].forEach(s => {
        if (h === hid && s === slot) return; // Skip currently targeted slot
        if (isSlotTtsActive(h, s)) {
          try {
            localStorage.setItem(getSlotTtsKey(h, s), "0");
          } catch (_) {}
          const targetCard = document.querySelector(`.radio-container[data-hotspot-id="${h}"]`) ||
                             (h === "default" ? document.querySelector(".radio-container") : null);
          const otherRow = getCardVfoRow(targetCard, s);
          if (otherRow) {
            updateSlotTtsBadge(otherRow, s, false);
          }
          if (window.ttsAudioQueueManager) {
            window.ttsAudioQueueManager.stopSlot(h, s);
          }
          const ws = getWs();
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({
                type: "set_tts_slot",
                hotspot_id: h,
                slot: s,
                enabled: false
              }));
            } catch (_) {}
          }
        }
      });
    });

    // 2. STOP READING FROM THE LOG (SummaryTtsReader)
    if (typeof window.summaryTtsReader !== "undefined" && window.summaryTtsReader && window.summaryTtsReader.isPlaying) {
      window.summaryTtsReader.stop();
    }

    // 3. STOP RECORDING TTS PLAYBACK IF RUNNING
    const recMgr = window.recordingsManager || (window.__proxdmr && window.__proxdmr.recordingsManager);
    if (recMgr && typeof recMgr.stopTtsPlayback === "function") {
      recMgr.stopTtsPlayback();
    }

    // 4. Unmute global & hotspot audio, activate target TS, switch this HS to Solo mode, and mute opposite TS
    if (typeof window.isGlobalAudioMuted === "function" && window.isGlobalAudioMuted() && typeof window.setGlobalAudioMute === "function") {
      window.setGlobalAudioMute(false);
    }
    const soloHsSet = getSoloMutedHsSet();
    if (soloHsSet.has(hid)) {
      soloHsSet.delete(hid);
      saveSoloMutedHsSet(soloHsSet);
    }
    if (typeof window.isHotspotAudioMuted === "function" && window.isHotspotAudioMuted(hid) && typeof window.setHotspotAudioMute === "function") {
      window.setHotspotAudioMute(hid, false);
    }

    // 5. ACTIVATE THIS TS ON THIS HOTSPOT
    if (card && typeof window.setCardSlot === "function") {
      window.setCardSlot(card, slot, true);
    } else if (typeof window.setActiveSlot === "function") {
      window.setActiveSlot(slot, true);
    }

    // 6. Switch this hotspot to Solo mode and unmute target TS while muting the second TS
    window._preTtsAudioModes = window._preTtsAudioModes || {};
    if (typeof getHotspotTsAudioMode === "function" && typeof setHotspotTsAudioMode === "function") {
      const curMode = getHotspotTsAudioMode(hid);
      if (!window._preTtsAudioModes[hid]) {
        window._preTtsAudioModes[hid] = curMode;
      }
      if (curMode !== "solo") {
        setHotspotTsAudioMode(hid, "solo", { fromTtsInternal: true });
      }
    }
    const otherSlot = slot === 1 ? 2 : 1;
    setHotspotMute(hid, slot, false);
    setHotspotMute(hid, otherSlot, true);
  } else {
    // TURNING TTS OFF:
    // Restore pre-TTS audio mode for this hotspot if saved
    let prevMode = null;
    if (window._preTtsAudioModes && window._preTtsAudioModes[hid]) {
      prevMode = window._preTtsAudioModes[hid];
      delete window._preTtsAudioModes[hid];
    }
    try {
      const stored = localStorage.getItem("proxdmr_pre_tts_ts_mode_" + hid);
      if (stored) {
        if (!prevMode) prevMode = stored;
        localStorage.removeItem("proxdmr_pre_tts_ts_mode_" + hid);
      }
    } catch (_) {}
    if (prevMode && typeof setHotspotTsAudioMode === "function") {
      setHotspotTsAudioMode(hid, prevMode, { fromTtsInternal: true });
    }
  }

  try {
    localStorage.setItem(getSlotTtsKey(hid, slot), newState ? "1" : "0");
  } catch (_) {}

  updateSlotTtsBadge(row, slot, newState);

  // Synchronize TTS Solo mode across all channels
  syncTtsSoloMode();

  // If TTS turned ON and transcription is OFF on this slot, auto-turn ON transcription
  if (newState && !row.classList.contains("has-transcribe")) {
    toggleSlotTranscribe(row, slot);
  } else {
    updateSlotPipelineVisibility(row, slot);
    if (newState && card && card.classList.contains("card-net-allstar")) {
      const vfoAllStar = card.querySelector(".vfo-allstar-row");
      if (vfoAllStar && typeof vfoAllStar.setAslTextView === "function") {
        vfoAllStar.setAslTextView(true);
      }
    } else if (newState && card && card.classList.contains("card-net-ysf")) {
      const vfoYsf = card.querySelector(".vfo-ysf-row");
      if (vfoYsf && typeof vfoYsf.setYsfTextView === "function") {
        vfoYsf.setYsfTextView(true);
      }
    }
  }

  const ws = getWs();
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({
        type: "set_tts_slot",
        hotspot_id: hid,
        slot: slot,
        enabled: newState
      }));
    } catch (err) {
      console.error("[TRANSCRIBER] Failed to send set_tts_slot:", err);
    }
  }

  const isSingleTts = _isSingleChannelTranscribeContext(row || card || hid);
  if (newState) {
    showToast(
      isSingleTts
        ? (window.t ? window.t("transcriber.tts_single_on", {}, "✓ Голосовой синтез включен") : "✓ Голосовой синтез включен")
        : (window.t ? window.t("transcriber.tts_ts_on", { slot }, `✓ Голосовой синтез TS${slot} включен`) : `✓ Голосовой синтез TS${slot} включен`),
      2000,
      card || hid
    );
    if (window.ttsAudioQueueManager) {
      window.ttsAudioQueueManager.syncIdleDucking(0.15);
    }
  } else {
    if (window.ttsAudioQueueManager) {
      window.ttsAudioQueueManager.stopSlot(hid, slot);
      window.ttsAudioQueueManager.syncIdleDucking(0.15);
    }
    showToast(
      isSingleTts
        ? (window.t ? window.t("transcriber.tts_single_off", {}, "✕ Голосовой синтез выключен") : "✕ Голосовой синтез выключен")
        : (window.t ? window.t("transcriber.tts_ts_off", { slot }, `✕ Голосовой синтез TS${slot} выключен`) : `✕ Голосовой синтез TS${slot} выключен`),
      2000,
      card || hid
    );
  }
}

// ── TTS Audio Queue Manager (Sequential Playback, Dynamic Catch-up Rate & Ducking) ──
class TtsAudioQueueManager {
  constructor() {
    this.queue = [];
    this.isPlaying = false;
    this.currentAudio = null;
    this.currentTtsHandle = null;
    this.activeHotspotId = null;
    this.activeSlot = null;
    this._lastPlayedCallId = null;
    this._turnPauseTimer = null;
  }

  enqueue(item) {
    if (!item) return;
    if (window._isHistoryTtsPaused) return;
    this.queue.push(item);

    // Stale queue overflow safeguard when adaptive tempo catch-up is active
    const autoOn = Boolean(window.transcriberSettings && window.transcriberSettings.tts_auto_speed);
    if (autoOn && !item.is_test && !item.bypassMute && this.queue.length > 2) {
      let queuedSec = 0;
      for (let i = 0; i < this.queue.length; i++) {
        const d = Number(this.queue[i] && this.queue[i].audio_duration_sec);
        queuedSec += (Number.isFinite(d) && d > 0) ? d : 3.2;
      }
      while (this.queue.length > 2 && (queuedSec > 16.0 || this.queue.length > 6)) {
        const dropIdx = this.queue.findIndex(it => it && !it.is_test && !it.bypassMute);
        if (dropIdx < 0) break;
        const dropped = this.queue.splice(dropIdx, 1)[0];
        const dd = Number(dropped && dropped.audio_duration_sec);
        queuedSec -= (Number.isFinite(dd) && dd > 0) ? dd : 3.2;
        console.debug("[TTS] Auto-catchup dropped stale queued utterance to stay live:", dropped && dropped.text ? dropped.text.slice(0, 40) : "");
      }
    }

    if (!this.isPlaying) {
      this.playNext();
    }
  }

  playNext() {
    if (this._turnPauseTimer) {
      clearTimeout(this._turnPauseTimer);
      this._turnPauseTimer = null;
    }
    if (this.queue.length === 0) {
      this.isPlaying = false;
      this.finishPlayback();
      return;
    }

    this.isPlaying = true;
    const item = this.queue.shift();
    this.currentItem = item;
    const hid = resolveHotspotId(item.hotspot_id);
    const slot = item.slot || 1;
    this.activeHotspotId = hid;
    this.activeSlot = slot;

    const isNewDialogueTurn = Boolean(
      item.call_id &&
      this._lastPlayedCallId &&
      String(item.call_id) !== String(this._lastPlayedCallId)
    );
    this._lastPlayedCallId = item.call_id ? String(item.call_id) : null;

    const startPlayback = () => {
      // Visual pulse on VFO TTS badge
      this.setBadgeSpeaking(hid, slot, true);

      // Duck original DMR radio channels
      const duckLevel = (item.ducking_level !== undefined && item.ducking_level !== null)
        ? item.ducking_level
        : ((window.transcriberSettings && window.transcriberSettings.tts_ducking_level !== undefined)
            ? window.transcriberSettings.tts_ducking_level
            : 0.80);
      const muteOthers = (item.mute_others !== undefined && item.mute_others !== null)
        ? Boolean(item.mute_others)
        : ((window.transcriberSettings && window.transcriberSettings.tts_mute_others !== undefined)
            ? Boolean(window.transcriberSettings.tts_mute_others)
            : true);
      this.applyDucking(hid, slot, duckLevel, muteOthers);

      // Playback speed: configurable 1.0x - 2.0x (default 1.0x), or 0.85x-1.0x for standalone callsign announcements
      const effectiveSpeed = (item.speed !== undefined && item.speed !== null)
        ? Number(item.speed)
        : ((window.transcriberSettings && window.transcriberSettings.tts_speed !== undefined)
            ? Number(window.transcriberSettings.tts_speed)
            : 1.0);
      const minSpd = (item.is_callsign_announcement || item.speed_applied_on_server) ? 0.85 : 1.0;
      const speed = Math.max(minSpd, Math.min(2.0, effectiveSpeed || 1.0));

      if (item.engine === "browser" || (!item.audio_base64 && item.text)) {
        this.playBrowserSpeech(item, speed);
      } else if (item.audio_base64) {
        this.playAudioBase64(item, speed);
      } else {
        this.playNext();
      }
    };

    if (isNewDialogueTurn) {
      const autoOn = Boolean(window.transcriberSettings && window.transcriberSettings.tts_auto_speed);
      const pauseMs = (typeof item.turn_pause_ms === "number" && Number.isFinite(item.turn_pause_ms))
        ? Math.max(0, Math.min(500, item.turn_pause_ms))
        : ((autoOn && this.queue.length > 0) ? 80 : 280);
      if (pauseMs > 0) {
        this._turnPauseTimer = setTimeout(() => {
          this._turnPauseTimer = null;
          if (!this.isPlaying || this.currentItem !== item) return;
          startPlayback();
        }, pauseMs);
      } else {
        startPlayback();
      }
    } else {
      startPlayback();
    }
  }

  playAudioBase64(item, speed) {
    const hid = resolveHotspotId(item.hotspot_id);
    const slot = item.slot || 1;
    try {
      const binaryString = atob(item.audio_base64);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }

      const player = window.dmrAudioPlayer || window.audioPlayer;
      // When backend already applied speed natively (Piper/Supertonic) or via pitch-preserving WSOLA,
      // avoid re-accelerating in Web Audio AudioBufferSourceNode (which would shift pitch).
      let effectiveRate;
      if (item.speed_applied_on_server === true) {
        const srvClientRate = Number(item.speed);
        effectiveRate = (Number.isFinite(srvClientRate) && srvClientRate >= 0.85 && srvClientRate <= 1.25)
          ? srvClientRate
          : 1.0;
      } else if (item.engine === "piper") {
        effectiveRate = (item.speaker_turn === 2 ? 1.04 : 0.97);
      } else if (item.engine === "supertonic") {
        effectiveRate = 1.0;
      } else {
        effectiveRate = parseFloat(speed) || 1.0;
      }

      if (player && typeof player.playTtsAudio === "function") {
        let endedCalled = false;
        const onDone = () => {
          if (endedCalled) return;
          endedCalled = true;
          this.currentTtsHandle = null;
          this.setBadgeSpeaking(hid, slot, false);
          this.playNext();
        };

        player.playTtsAudio(hid, slot, bytes.buffer, effectiveRate, onDone, {
          isTest: Boolean(item.is_test || item.bypassMute),
          bypassMute: Boolean(item.bypassMute || item.is_test),
          detuneCents: typeof item.detune_cents === "number" ? item.detune_cents : 0
        })
          .then(handle => {
            this.currentTtsHandle = handle;
          })
          .catch(err => {
            console.warn("[TTS] Web Audio playTtsAudio failed, falling back to Audio element:", err);
            this.playAudioBase64Fallback(item, effectiveRate, bytes);
          });
        return;
      }

      this.playAudioBase64Fallback(item, effectiveRate, bytes);
    } catch (err) {
      console.error("[TTS] Failed to decode base64 audio:", err);
      this.setBadgeSpeaking(hid, slot, false);
      this.playNext();
    }
  }

  playAudioBase64Fallback(item, speed, bytes) {
    const hid = resolveHotspotId(item.hotspot_id);
    const slot = item.slot || 1;
    try {
      const blob = new Blob([bytes.buffer], { type: "audio/wav" });
      const blobUrl = URL.createObjectURL(blob);

      const audio = new Audio(blobUrl);
      this.currentAudio = audio;
      audio.preservesPitch = true;
      audio.playbackRate = speed;

      // Apply calibrated volume
      this.syncCurrentVolume();

      const cleanup = () => {
        try { URL.revokeObjectURL(blobUrl); } catch (_) {}
        this.currentAudio = null;
        this.setBadgeSpeaking(hid, slot, false);
      };

      audio.onended = () => {
        cleanup();
        this.playNext();
      };

      audio.onerror = (e) => {
        console.warn("[TTS] Audio playback error:", e);
        cleanup();
        this.playNext();
      };

      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise.catch(err => {
          console.warn("[TTS] Autoplay prevented or audio play error:", err);
          cleanup();
          this.playNext();
        });
      }
    } catch (err) {
      console.error("[TTS] Fallback playback exception:", err);
      this.setBadgeSpeaking(hid, slot, false);
      this.playNext();
    }
  }

  playBrowserSpeech(item, speed) {
    if (!window.speechSynthesis) {
      console.warn("[TTS] Web Speech API not supported");
      this.setBadgeSpeaking(item.hotspot_id, item.slot, false);
      this.playNext();
      return;
    }

    const hid = resolveHotspotId(item.hotspot_id);
    const slot = item.slot || 1;

    try {
      const rawText = item.text || "";
      const targetLang = (window.transcriberSettings && window.transcriberSettings.target_lang) || "ru";
      const cleanText = item.is_callsign_announcement ? rawText : cleanTextForClientTts(rawText, targetLang);
      const utterance = new SpeechSynthesisUtterance(cleanText);
      utterance.rate = Math.max(0.7, Math.min(2.0, speed));
      if (targetLang && targetLang !== "none") {
        utterance.lang = BCP47_LANG_MAP[targetLang] || targetLang;
      }

      // Voice pitch modulation based on detected operator pitch & gender
      let pitchVal = 1.0;
      const p = (item.pitch || "medium").toLowerCase();
      const g = (item.gender || "male").toLowerCase();
      if (p === "low") {
        pitchVal = 0.85;
      } else if (p === "high") {
        pitchVal = 1.25;
      }
      if (g === "female" && pitchVal <= 1.0) {
        pitchVal = Math.min(1.4, pitchVal * 1.15);
      }
      utterance.pitch = pitchVal;

      // Scale volume according to hotspot volume and mute states
      let vol = 80;
      if (typeof window.getHotspotVolume === "function") {
        vol = window.getHotspotVolume(hid);
      } else {
        const v = localStorage.getItem(`proxdmr_vol_${hid}`);
        if (v !== null) vol = parseInt(v, 10) || 80;
      }
      let isMuted = false;
      const isTestItem = Boolean(item && (item.is_test || item.bypassMute));
      if (!isTestItem) {
        if (typeof window.isGlobalAudioMuted === "function" && window.isGlobalAudioMuted()) isMuted = true;
        if (typeof window.isHotspotAudioMuted === "function" && window.isHotspotAudioMuted(hid)) isMuted = true;
        if (typeof window.getHotspotMute === "function" && window.getHotspotMute(hid, slot)) isMuted = true;
      }

      // Web Speech API utterance.volume range is 0.0 - 1.0. Calibrate to match DMR audio level (~0.40 max)
      utterance.volume = isMuted ? 0.0 : Math.max(0.0, Math.min(1.0, (vol / 100.0) * 0.40));

      // Select system voice by gender if available
      try {
        const voices = window.speechSynthesis.getVoices();
        if (voices && voices.length > 0) {
          const langPrefix = targetLang.substring(0, 2).toLowerCase();
          const matchingLangVoices = voices.filter(v => v.lang && v.lang.toLowerCase().startsWith(langPrefix));
          const pool = matchingLangVoices.length > 0 ? matchingLangVoices : voices;
          if (g === "female") {
            const femaleVoice = pool.find(v => /(female|woman|девушка|женский|anna|irina|elena|tatyana|maria|yandex)/i.test(v.name));
            if (femaleVoice) utterance.voice = femaleVoice;
          } else {
            const maleVoice = pool.find(v => /(male|man|мужской|pavel|dmitry|aleksandr|boris|yuriy)/i.test(v.name));
            if (maleVoice) utterance.voice = maleVoice;
          }
        }
      } catch (_) {}

      utterance.onend = () => {
        this.setBadgeSpeaking(hid, slot, false);
        this.playNext();
      };

      utterance.onerror = (err) => {
        console.warn("[TTS] SpeechSynthesis error:", err);
        this.setBadgeSpeaking(hid, slot, false);
        this.playNext();
      };

      window.speechSynthesis.speak(utterance);
    } catch (err) {
      console.error("[TTS] SpeechSynthesis exception:", err);
      this.setBadgeSpeaking(hid, slot, false);
      this.playNext();
    }
  }

  syncIdleDucking(fadeTimeSec = 0.20) {
    const player = window.dmrAudioPlayer || window.audioPlayer;
    if (!player) return;
    const s = window.transcriberSettings || {};
    const rawPauseDuck = (s.tts_pause_ducking_level !== undefined && s.tts_pause_ducking_level !== null)
      ? Number(s.tts_pause_ducking_level)
      : 0.13;
    const pauseDuckNorm = Number.isFinite(rawPauseDuck) ? (rawPauseDuck > 1.0 ? rawPauseDuck / 100.0 : rawPauseDuck) : 0.13;
    const pauseDuckLevel = Math.max(0.0, Math.min(0.25, pauseDuckNorm));
    const soloMode = (s.tts_mute_others !== false);

    // 1. Gather all known hotspots across DOM, currentHotspots and player.channels
    const allHids = new Set();
    allHids.add("default");
    const hsList = (typeof window !== "undefined" && window.currentHotspots) || [];
    if (Array.isArray(hsList)) {
      hsList.forEach(h => {
        if (h && h.id) allHids.add(resolveHotspotId(h.id));
      });
    }
    if (typeof document !== "undefined") {
      document.querySelectorAll(".radio-container[data-hotspot-id]").forEach(el => {
        if (el.dataset.hotspotId) allHids.add(resolveHotspotId(el.dataset.hotspotId));
      });
    }
    if (player.channels && player.channels.forEach) {
      player.channels.forEach((_, k) => allHids.add(resolveHotspotId(k)));
    }

    // 2. Check if any slot has active TTS or summary reader playback
    const summaryReader = (typeof window !== "undefined" && (window.summaryTtsReader || (window.__proxdmr && window.__proxdmr.summaryTtsReader))) || null;
    const isSummaryReading = Boolean(summaryReader && summaryReader.isPlaying);

    let hasActiveTts = isSummaryReading;
    allHids.forEach(hid => {
      [1, 2].forEach(slot => {
        if (isSlotTtsActive(hid, slot)) {
          hasActiveTts = true;
        }
      });
    });

    // 3. Apply ducking to every slot across all hotspots
    allHids.forEach(hid => {
      [1, 2].forEach(slot => {
        if (this.isPlaying && this.activeHotspotId === hid && this.activeSlot === slot) {
          return; // Skip slot currently speaking
        }

        const isSlotTts = isSlotTtsActive(hid, slot);
        const isSummarySlot = isSummaryReading &&
          (resolveHotspotId(summaryReader.activeHotspotId) === hid) &&
          ((parseInt(summaryReader.activeSlot, 10) || 1) === slot);
        const isTranscribedChannel = isSlotTts || isSummarySlot;

        if (isTranscribedChannel) {
          // Channel where TTS is turned ON: duck original radio audio to pause ducking level immediately
          if (pauseDuckLevel < 0.999) {
            player.setSlotDucking(hid, slot, true, pauseDuckLevel, fadeTimeSec);
          } else {
            player.setSlotDucking(hid, slot, false, 1.0, fadeTimeSec);
          }
        } else if (hasActiveTts && soloMode) {
          // TTS Solo mode is ON: all other channels across all hotspots are silenced (0.0 ducking)
          player.setSlotDucking(hid, slot, true, 0.0, fadeTimeSec);
        } else {
          // Normal radio audio level (no TTS active or Solo mode off)
          player.setSlotDucking(hid, slot, false, 1.0, fadeTimeSec);
        }
      });
    });
  }

  applyDucking(hid, slot, duckLevel, muteOthers) {
    const player = window.dmrAudioPlayer || window.audioPlayer;
    if (!player) return;
    try {
      let rawVal = (duckLevel !== undefined && duckLevel !== null) ? Number(duckLevel) : 0.03;
      let residualGain = Number.isFinite(rawVal) ? ((rawVal > 1.0) ? (rawVal / 100.0) : rawVal) : 0.03;
      residualGain = Math.max(0.0, Math.min(0.25, residualGain));

      player.setSlotDucking(hid, slot, (residualGain < 0.999), residualGain, 0.12);
      if (muteOthers && typeof player.setOtherChannelsDucking === "function") {
        player.setOtherChannelsDucking(hid, slot, true, 0.0, 0.12);
      } else {
        const s = window.transcriberSettings || {};
        const rawPauseDuck = (s.tts_pause_ducking_level !== undefined && s.tts_pause_ducking_level !== null)
          ? Number(s.tts_pause_ducking_level)
          : 0.13;
        const pauseDuckNorm = Number.isFinite(rawPauseDuck) ? (rawPauseDuck > 1.0 ? rawPauseDuck / 100.0 : rawPauseDuck) : 0.13;
        const pauseDuckLevel = Math.max(0.0, Math.min(0.25, pauseDuckNorm));

        const allHids = new Set();
        allHids.add("default");
        const hsList = (typeof window !== "undefined" && window.currentHotspots) || [];
        if (Array.isArray(hsList)) {
          hsList.forEach(h => { if (h && h.id) allHids.add(resolveHotspotId(h.id)); });
        }
        if (typeof document !== "undefined") {
          document.querySelectorAll(".radio-container[data-hotspot-id]").forEach(el => {
            if (el.dataset.hotspotId) allHids.add(resolveHotspotId(el.dataset.hotspotId));
          });
        }
        if (player.channels && player.channels.forEach) {
          player.channels.forEach((_, k) => allHids.add(resolveHotspotId(k)));
        }

        allHids.forEach(chHid => {
          [1, 2].forEach(sl => {
            if (chHid === hid && sl === slot) return;
            const isTts = isSlotTtsActive(chHid, sl);
            if (isTts && pauseDuckLevel < 0.999) {
              player.setSlotDucking(chHid, sl, true, pauseDuckLevel, 0.12);
            } else {
              player.setSlotDucking(chHid, sl, false, 1.0, 0.12);
            }
          });
        });
      }
    } catch (e) {
      console.warn("[TTS] Ducking error:", e);
    }
  }

  updateLiveDucking(newLevel) {
    if (!this.isPlaying) return;
    const hid = this.activeHotspotId || (typeof window.getActiveHotspotId === "function" ? window.getActiveHotspotId() : "default");
    const slot = this.activeSlot || 1;
    const s = window.transcriberSettings || {};
    const effectiveDuck = (newLevel !== undefined && newLevel !== null)
      ? newLevel
      : ((s.tts_ducking_level !== undefined && s.tts_ducking_level !== null) ? s.tts_ducking_level : 0.03);
    const muteOthers = (s.tts_mute_others !== undefined) ? Boolean(s.tts_mute_others) : true;
    this.applyDucking(hid, slot, effectiveDuck, muteOthers);
  }

  finishPlayback() {
    if (this._turnPauseTimer) {
      clearTimeout(this._turnPauseTimer);
      this._turnPauseTimer = null;
    }
    this.currentItem = null;
    this.setBadgeSpeaking(this.activeHotspotId, this.activeSlot, false);
    this.isPlaying = false;
    this.activeHotspotId = null;
    this.activeSlot = null;
    this.syncIdleDucking(0.25);
  }

  stopSlot(hid, slot) {
    const targetHid = resolveHotspotId(hid);
    const targetSlot = parseInt(slot, 10) || 1;

    // 1. Purge pending items for this slot from queue
    this.queue = this.queue.filter(item => {
      const itemHid = resolveHotspotId(item.hotspot_id);
      const itemSlot = parseInt(item.slot, 10) || 1;
      return !(itemHid === targetHid && itemSlot === targetSlot);
    });

    // 2. If the active playback is on this slot, abort immediately
    const isCurrentActive = (
      (this.activeHotspotId === targetHid || !this.activeHotspotId) &&
      (this.activeSlot === targetSlot || !this.activeSlot)
    );

    if (this.isPlaying && isCurrentActive) {
      if (this._turnPauseTimer) {
        clearTimeout(this._turnPauseTimer);
        this._turnPauseTimer = null;
      }
      this.currentItem = null;
      if (typeof window !== "undefined" && window.speechSynthesis) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
      if (this.currentTtsHandle && typeof this.currentTtsHandle.stop === "function") {
        try { this.currentTtsHandle.stop(); } catch (_) {}
        this.currentTtsHandle = null;
      }
      if (this.currentAudio) {
        try {
          this.currentAudio.pause();
          this.currentAudio.currentTime = 0;
          this.currentAudio.src = "";
        } catch (_) {}
        this.currentAudio = null;
      }
      this.finishPlayback();

      if (this.queue.length > 0) {
        setTimeout(() => this.playNext(), 50);
      }
    } else {
      this.syncIdleDucking(0.20);
    }
  }

  stopAll() {
    if (this._turnPauseTimer) {
      clearTimeout(this._turnPauseTimer);
      this._turnPauseTimer = null;
    }
    this.currentItem = null;
    this.queue = [];
    if (typeof window !== "undefined" && window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    if (this.currentTtsHandle && typeof this.currentTtsHandle.stop === "function") {
      try { this.currentTtsHandle.stop(); } catch (_) {}
      this.currentTtsHandle = null;
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.currentTime = 0;
        this.currentAudio.src = "";
      } catch (_) {}
      this.currentAudio = null;
    }
    this.finishPlayback();
    this.isPlaying = false;
  }

  syncCurrentVolume() {
    const hid = this.activeHotspotId || (this.currentTtsHandle && this.currentTtsHandle.hotspotId) || "default";
    const slot = this.activeSlot || (this.currentTtsHandle && this.currentTtsHandle.slot) || 1;

    let vol = 80;
    if (typeof window.getHotspotVolume === "function") {
      vol = window.getHotspotVolume(hid);
    } else {
      const v = localStorage.getItem(`proxdmr_vol_${hid}`);
      if (v !== null) vol = parseInt(v, 10) || 80;
    }

    let isMuted = false;
    const isTestItem = Boolean(this.currentItem && (this.currentItem.is_test || this.currentItem.bypassMute));
    if (!isTestItem) {
      if (typeof window.isGlobalAudioMuted === "function" && window.isGlobalAudioMuted()) {
        isMuted = true;
      } else if (typeof window.isHotspotAudioMuted === "function" && window.isHotspotAudioMuted(hid)) {
        isMuted = true;
      } else if (typeof window.getHotspotMute === "function" && window.getHotspotMute(hid, slot)) {
        isMuted = true;
      }
    }

    const ap = (typeof window !== "undefined") ? (window.audioPlayer || window.dmrAudioPlayer) : null;
    const fadeSec = (ap && typeof ap.getMuteFadeSec === "function") ? ap.getMuteFadeSec() : 0.005;

    // 1. If WebAudio TTS handle is active
    if (this.currentTtsHandle && this.currentTtsHandle.gainNode) {
      try {
        const nomGain = (typeof this.currentTtsHandle.nominalGain === "number") ? this.currentTtsHandle.nominalGain : 0.70;
        const targetGain = isMuted ? 0.0 : nomGain;
        const prevMuted = this.currentTtsHandle._lastSyncedMuted;
        this.currentTtsHandle._lastSyncedMuted = isMuted;
        const muteChanged = (prevMuted !== undefined && prevMuted !== isMuted);
        if (muteChanged && ap && typeof ap._rampGainParam === "function") {
          ap._rampGainParam(this.currentTtsHandle.gainNode.gain, targetGain, fadeSec, this.currentTtsHandle.audioCtx || ap.audioCtx);
        } else {
          const now = (this.currentTtsHandle.audioCtx && this.currentTtsHandle.audioCtx.currentTime) || 0;
          this.currentTtsHandle.gainNode.gain.cancelScheduledValues(now);
          this.currentTtsHandle.gainNode.gain.setValueAtTime(targetGain, now);
        }
      } catch (_) {}
    }

    // 2. If HTML5 fallback Audio element is active
    if (this.currentAudio) {
      try {
        const linearVol = isMuted ? 0.0 : Math.max(0.0, Math.min(1.0, (vol / 100.0) * 0.35));
        const prevAudioMuted = this.currentAudio._lastSyncedMuted;
        this.currentAudio._lastSyncedMuted = isMuted;
        const audioMuteChanged = (prevAudioMuted !== undefined && prevAudioMuted !== isMuted);
        if (audioMuteChanged && !this.currentAudio.paused && ap && typeof ap._fadeHtmlAudioVolume === "function") {
          ap._fadeHtmlAudioVolume(this.currentAudio, linearVol, fadeSec);
        } else {
          if (this.currentAudio._muteFadeRafId) {
            try { cancelAnimationFrame(this.currentAudio._muteFadeRafId); } catch (_) {}
            this.currentAudio._muteFadeRafId = null;
          }
          this.currentAudio.volume = linearVol;
        }
      } catch (_) {}
    }
  }

  setBadgeSpeaking(hid, slot, isSpeaking) {
    if (!hid) return;
    const card = document.querySelector(`.radio-container[data-hotspot-id="${resolveHotspotId(hid)}"]`) ||
                 document.querySelector(`.radio-container[data-hotspot-id="${hid}"]`);
    if (!card) return;
    const row = getCardVfoRow(card, slot);
    if (!row) return;
    const badge = row.querySelector(".vfo-tts-badge");
    if (badge) {
      badge.classList.toggle("tts-speaking", Boolean(isSpeaking));
    }
    setPipelineStageState(hid, slot, "tts", isSpeaking ? "active" : "idle");
  }

  clear() {
    this.stopAll();
  }
}

window.ttsAudioQueueManager = new TtsAudioQueueManager();

function handleTtsSpeech(msg) {
  if (!msg) return;
  const hid = resolveHotspotId(msg.hotspot_id);
  const slot = msg.slot || 1;
  if (!isSlotTtsActive(hid, slot)) return;
  if (window.ttsAudioQueueManager) {
    window.ttsAudioQueueManager.enqueue(msg);
  }
}


function resolveTranscribeCallsign(msg, targetCard, vfoRow, slot, callEntry) {
  if (msg && msg.callsign && typeof msg.callsign === "string") {
    const cs = msg.callsign.trim().toUpperCase();
    if (cs && cs !== "---" && cs !== "UNKNOWN" && cs !== "DMR" && !cs.startsWith("ID ")) {
      return cs;
    }
  }
  if (callEntry) {
    const cs = (callEntry.src_callsign || callEntry.callsign || "").trim().toUpperCase();
    if (cs && cs !== "---" && cs !== "UNKNOWN" && cs !== "DMR" && !cs.startsWith("ID ")) {
      return cs;
    }
  }
  if (targetCard && targetCard._lastRx && targetCard._lastRx[slot]) {
    const cs = (targetCard._lastRx[slot].src_callsign || "").trim().toUpperCase();
    if (cs && cs !== "---" && cs !== "UNKNOWN" && cs !== "DMR" && !cs.startsWith("ID ")) {
      return cs;
    }
  }
  if (vfoRow || targetCard) {
    const callerCallEl = (vfoRow && vfoRow.querySelector(".vfo-caller-call")) ||
                         (targetCard && targetCard.querySelector(".vfo-ts1-row .vfo-caller-call"));
    if (callerCallEl) {
      const dsCall = (callerCallEl.dataset.callsign || "").trim().toUpperCase();
      if (dsCall && dsCall !== "---" && dsCall !== "UNKNOWN" && dsCall !== "DMR" && !dsCall.startsWith("ID ")) {
        return dsCall;
      }
      const textCall = (callerCallEl.textContent || "").trim().toUpperCase();
      const isStandby = (callerCallEl.dataset && callerCallEl.dataset.standby === "1") ||
        (window.i18n && window.i18n.isTranslationOf && window.i18n.isTranslationOf("vfo.standby", textCall)) ||
        textCall.includes("ОЖИДАНИЕ") || textCall.includes("STANDBY");
      if (textCall && !isStandby && textCall !== "---" && textCall !== "UNKNOWN" && textCall !== "DMR" && !textCall.startsWith("ID ")) {
        return textCall;
      }
    }
  }
  const srcId = (msg && msg.src_id) || (callEntry && callEntry.src_id) || (targetCard && targetCard._lastRx && targetCard._lastRx[slot] && targetCard._lastRx[slot].src_id);
  if (srcId) {
    return `ID ${srcId}`;
  }
  return "DMR";
}

function formatCaptionEntryHtml(entry) {
  if (!entry) return "";
  const cs = (entry.callsign || "DMR").trim();
  const rawText = (entry.text || "").trim();
  const textHtml = formatCaptionHtml(rawText);



  // Spoken callsign extraction e.g. <call>K7ABC</call> or turn badge
  let spokenBadge = "";
  const callMatch = rawText.match(/<call>([A-Za-z0-9\/]{3,10})<\/call>/i);
  if (callMatch && callMatch[1]) {
    const spokenCs = callMatch[1].toUpperCase();
    if (spokenCs !== cs.toUpperCase()) {
      spokenBadge = ` <span class="vfo-spoken-cs-arrow">▸</span> <strong class="vfo-spoken-cs">${safeEscapeHtml(spokenCs)}</strong>`;
    }
  } else if (entry.speakerTurn && entry.speakerTurn > 0) {
    spokenBadge = ` <span class="vfo-turn-tag turn-${entry.speakerTurn}">#${entry.speakerTurn}</span>`;
  }

  const turnClass = entry.speakerTurn ? ` speaker-turn-${entry.speakerTurn}` : "";

  return `<div class="vfo-caption-entry${turnClass}"><span class="vfo-caption-badge"><strong class="vfo-caption-callsign">${safeEscapeHtml(cs)}</strong>${spokenBadge}</span>: <span class="vfo-caption-text">${textHtml}</span></div>`;
}

function updateCallLogTranscription(msg) {
  if (!msg || !msg.text) return null;
  const newChunk = (msg.text || "").trim();
  if (!newChunk) return null;

  const targetHid = resolveHotspotId(msg.hotspot_id);
  const callId = msg.call_id ? String(msg.call_id) : "";
  const recId = msg.recording_id ? String(msg.recording_id) : "";
  const srcId = msg.src_id ? Number(msg.src_id) : null;
  const createdAt = msg.created_at ? Number(msg.created_at) : null;
  const slot = msg.slot ? Number(msg.slot) : 1;
  const now = Date.now();

  // 1. Resolve matching callEntry from heardCalls
  let callEntry = null;
  if (callId) {
    callEntry = (window.heardCalls || []).find(c => String(c.id) === callId);
  }
  if (!callEntry && recId) {
    callEntry = (window.heardCalls || []).find(c => String(c.id) === recId || String(c.recording_id) === recId);
  }
  if (!callEntry && srcId && createdAt) {
    callEntry = (window.heardCalls || []).find(c => {
      const cTime = c.timestamp || 0;
      return Number(c.src_id) === srcId && Math.abs(cTime - createdAt) < 5.0;
    });
  }
  if (!callEntry && srcId) {
    callEntry = (window.heardCalls || []).find(c => {
      const cHid = c.hotspot_id || "default";
      return (cHid === targetHid || cHid === msg.hotspot_id) &&
             c.slot === slot &&
             Number(c.src_id) === srcId &&
             (now / 1000 - (c.timestamp || 0) < 120);
    });
  }

  // 2. Update or insert callEntry
  if (callEntry) {
    if (callEntry.transcription) {
      if (!callEntry.transcription.includes(newChunk)) {
        callEntry.transcription = `${callEntry.transcription} ${newChunk}`.trim();
      }
    } else {
      callEntry.transcription = newChunk;
    }
    if (msg.lang && msg.lang !== "---") {
      callEntry.transcription_lang = msg.lang;
    }
  } else if (callId || recId) {
    const timeVal = createdAt || (Date.now() / 1000);
    const dateObj = new Date(timeVal * 1000);
    const timeStr = dateObj.toTimeString().substring(0, 8);
    callEntry = {
      id: callId || recId,
      recording_id: recId,
      hotspot_id: targetHid || "default",
      slot: slot,
      src_id: srcId || 0,
      src_callsign: (msg.callsign && msg.callsign !== "DMR" && !msg.callsign.startsWith("ID ")) ? msg.callsign : (msg.src_callsign || ""),
      src_name: msg.src_name || "",
      dst_id: msg.dst_id || 0,
      call_type: "GROUP",
      active: false,
      timestamp: timeVal,
      time_str: timeStr,
      duration: msg.duration || 0,
      transcription: newChunk,
      transcription_lang: (msg.lang && msg.lang !== "---") ? msg.lang : ""
    };
    if (window.heardCalls) { window.heardCalls.unshift(callEntry); }
    pruneHeardCalls();
  }

  // 3. Update window.recordingsManager if available
  if (window.recordingsManager) {
    if (callId) window.recordingsManager.recordedCallIds.add(callId);
    if (recId) window.recordingsManager.recordedCallIds.add(recId);
    if (Array.isArray(window.recordingsManager.recordings)) {
      const rItem = window.recordingsManager.recordings.find(r => 
        (recId && String(r.id) === recId) || (callId && String(r.call_id) === callId)
      );
      if (rItem) {
        rItem.transcription = newChunk;
        if (msg.lang && msg.lang !== "---") rItem.transcription_lang = msg.lang;
      }
    }
    if (window.recordingsManager.currentRecording) {
      const cr = window.recordingsManager.currentRecording;
      if ((recId && String(cr.id) === recId) || (callId && String(cr.call_id) === callId)) {
        cr.transcription = newChunk;
        if (msg.lang && msg.lang !== "---") cr.transcription_lang = msg.lang;
      }
    }
  }

  // 4. Always re-render Live Activity Log (dynamic update of history markers!)
  renderLogList();

  // 5. Update active popover if currently viewing this call
  if (typeof updateLogTranscriptionPopoverIfActive === "function" && callEntry) {
    updateLogTranscriptionPopoverIfActive(callEntry);
  }

  // 6. Always update 24h Transcription Summary if open (dynamic update of transcript mode!)
  if (typeof renderTranscriptionSummary === "function" && window.isTranscriptionSummaryOpen) {
    renderTranscriptionSummary();
  }

  return callEntry;
}

function setLangBadgeText(badge, code) {
  if (!badge) return;
  let micSpan = badge.querySelector(".lang-icon-mic");
  let textSpan = badge.querySelector(".lang-code-text");
  if (!micSpan || !textSpan) {
    badge.innerHTML = `<span class="lang-icon-mic">🎙️</span><span class="lang-code-text">${code || "TXT"}</span>`;
  } else {
    textSpan.textContent = code || "TXT";
  }
}

function getLangBadgeText(badge) {
  if (!badge) return "";
  const textSpan = badge.querySelector(".lang-code-text");
  if (textSpan) return textSpan.textContent.trim();
  return badge.textContent.replace(/🎙️/g, "").trim();
}

function handleCallTranscription(msg) {
  if (!msg || !msg.text) return;

  // A. Always update call log, markers, and transcription summary first!
  const callEntry = updateCallLogTranscription(msg);

  if (window._isHistoryTtsPaused) return;

  // B. Live VFO Card & teleprompter display (only if card and has-transcribe is active on this slot)
  const targetHid = resolveHotspotId(msg.hotspot_id);
  const targetCard = document.querySelector(`.radio-container[data-hotspot-id="${targetHid}"]`) ||
                     document.querySelector(`.radio-container[data-hotspot-id="${msg.hotspot_id}"]`);
  if (!targetCard) return;

  const slot = msg.slot || 1;
  const vfoRow = getCardVfoRow(targetCard, slot);
  if (!vfoRow || !vfoRow.classList.contains("has-transcribe")) return;

  // 1. Update language badge
  const langBadge = vfoRow.querySelector(".vfo-lang-badge");
  if (langBadge) {
    langBadge.classList.remove("has-ai-error", "ai-error-blink");
    setPipelineStageState(msg.hotspot_id, slot, "asr", "result");
    const sTrans = window.transcriberSettings || {};
    if (sTrans.target_lang !== "none") {
      setPipelineStageState(msg.hotspot_id, slot, "translate", "result");
    }
    if (langBadge._errorTimer) {
      clearTimeout(langBadge._errorTimer);
      langBadge._errorTimer = null;
    }
    if (msg.lang && msg.lang !== "---") {
      setLangBadgeText(langBadge, msg.lang.toUpperCase());
      langBadge.classList.add("has-lang");
      langBadge.title = window.t ? window.t("transcriber.lang_original_title", { lang: msg.lang.toUpperCase() }, `Язык оригинала речи: ${msg.lang.toUpperCase()}`) : `Язык оригинала речи: ${msg.lang.toUpperCase()}`;
    }
  }

  // 2. Update caption stream and teleprompter
  const captionStream = vfoRow.querySelector(".vfo-caption-stream");
  const captionBox = vfoRow.querySelector(".vfo-caption-box");
  if (!captionStream || !captionBox) return;

  const now = Date.now();
  const MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes retention

  const callerCallsign = resolveTranscribeCallsign(msg, targetCard, vfoRow, slot, callEntry);
  const resolvedSrcId = msg.src_id || (callEntry && callEntry.src_id) || null;
  const currentCallKey = `${msg.src_id || ""}_${callerCallsign || msg.callsign || ""}`;
  const newChunk = (msg.text || "").trim();

  if (newChunk) {
    if (!Array.isArray(captionStream._entries)) {
      captionStream._entries = [];
    }

    // 1. Prune entries older than 30 minutes
    captionStream._entries = captionStream._entries.filter(e => (now - e.timestamp) <= MAX_AGE_MS);

    // 2. Check if this chunk continues the last active transmission (dialogue separation)
    const lastEntry = captionStream._entries[captionStream._entries.length - 1];
    const hasBothCallIds = Boolean(msg.call_id && lastEntry && lastEntry.callId);
    const isSameTurn = lastEntry && (
      hasBothCallIds
        ? (String(msg.call_id) === String(lastEntry.callId) && !msg.is_new_turn)
        : (lastEntry.callKey === currentCallKey && !msg.is_new_turn && (now - (captionStream._lastMsgTime || 0)) < 4500)
    );

    if (isSameTurn) {
      if (!lastEntry.text.includes(newChunk)) {
        lastEntry.text = lastEntry.text ? `${lastEntry.text} ${newChunk}` : newChunk;
      }
      lastEntry.timestamp = now;
      // Upgrade fallback callsign if real callsign became known
      if (callerCallsign && callerCallsign !== "DMR" && (!lastEntry.callsign || lastEntry.callsign === "DMR" || lastEntry.callsign.startsWith("ID "))) {
        lastEntry.callsign = callerCallsign;
      }
      if (!lastEntry.srcId && resolvedSrcId) {
        lastEntry.srcId = resolvedSrcId;
      }
    } else {
      captionStream._entries.push({
        id: msg.call_id || `${currentCallKey}_${now}`,
        callKey: currentCallKey,
        callId: msg.call_id || null,
        callsign: callerCallsign,
        srcId: resolvedSrcId,
        speakerTurn: msg.speaker_turn || 1,
        pitch: msg.pitch || "medium",
        timestamp: now,
        text: newChunk
      });
    }

    // 3. Keep within 30-minute limit
    captionStream._entries = captionStream._entries.filter(e => (now - e.timestamp) <= MAX_AGE_MS);

    captionStream._lastCallKey = currentCallKey;
    captionStream._lastCallId = msg.call_id || null;
    captionStream._lastMsgTime = now;

    // 4. Render accumulated messages as discrete entries with caller badge
    if (captionStream._entries.length === 0) {
      captionStream.innerHTML = "";
    } else {
      captionStream.innerHTML = captionStream._entries
        .map(formatCaptionEntryHtml)
        .join("");
    }

    // 5. Autoscroll only if user hasn't scrolled up to read earlier text
    requestAnimationFrame(() => {
      if (!captionBox._isUserScrolled) {
        if (captionStream) captionStream.scrollTop = captionStream.scrollHeight;
        captionBox.scrollTop = captionBox.scrollHeight;
      }
    });
  }
}

function triggerSlotTranscribeError(langBadge, slot, errorMsg) {
  if (!langBadge) return;
  console.warn(`[TRANSCRIBER] Gemini TS${slot} raw error:`, errorMsg);
  const cleanError = formatGeminiError(errorMsg, "transcribe");
  const isSingle = _isSingleChannelTranscribeContext(langBadge);
  const errTxt = isSingle
    ? (window.t ? window.t("transcriber.ai_single_error", { error: cleanError }, `⚠️ AI Транскрибатор: ${cleanError}`) : `⚠️ AI Транскрибатор: ${cleanError}`)
    : `⚠️ Gemini (TS${slot}): ${cleanError}`;
  langBadge.title = errTxt;

  // Restart 1Hz 5-cycle blink cleanly (5 cycles: 5 seconds total)
  langBadge.classList.remove("ai-error-blink");
  void langBadge.offsetWidth;
  langBadge.classList.add("ai-error-blink");
  langBadge.classList.add("has-ai-error");

  if (langBadge._errorTimer) clearTimeout(langBadge._errorTimer);
  langBadge._errorTimer = setTimeout(() => {
    langBadge.classList.remove("ai-error-blink");
  }, 5050);

  showToast(errTxt, 3500);
}

function handleTtsError(msg) {
  if (!msg) return;
  setPipelineStageState(msg.hotspot_id, msg.slot || 1, "tts", "error", msg);
  const slot = msg.slot || 1;
  console.warn(`[TTS] Slot TS${slot} raw error:`, msg);
  const cleanError = formatGeminiError(msg.error || msg.message, "tts");
  const isSingle = _isSingleChannelTranscribeContext(msg.hotspot_id);
  const errTxt = isSingle
    ? (window.t ? window.t("transcriber.tts_single_error", { error: cleanError }, `⚠️ TTS: ${cleanError}`) : `⚠️ TTS: ${cleanError}`)
    : `⚠️ TTS (TS${slot}): ${cleanError}`;
  showToast(errTxt, 3500);
}
window.handleTtsError = handleTtsError;
if (window.__proxdmr) window.__proxdmr.handleTtsError = handleTtsError;

function handleTranscriptionError(msg) {
  if (!msg) return;
  const stage = msg.stage || (String(msg.error || "").toLowerCase().includes("translate") || String(msg.error || "").toLowerCase().includes("перевод") ? "translate" : "asr");
  setPipelineStageState(msg.hotspot_id, msg.slot || 1, stage, "error", msg);
  const targetHid = resolveHotspotId(msg.hotspot_id);
  const targetCard = document.querySelector(`.radio-container[data-hotspot-id="${targetHid}"]`) ||
                     document.querySelector(`.radio-container[data-hotspot-id="${msg.hotspot_id}"]`);
  if (!targetCard) return;

  const slot = msg.slot || 1;
  const vfoRow = getCardVfoRow(targetCard, slot);
  if (!vfoRow) return;

  const langBadge = vfoRow.querySelector(".vfo-lang-badge");
  if (!langBadge) return;

  triggerSlotTranscribeError(langBadge, slot, msg.error);
}

function updateSlotLangBadge(row, slot, isActive, langCode = null) {
  if (!row) return;
  const langBadge = row.querySelector(".vfo-lang-badge");
  if (!langBadge) return;

  const effectiveActive = Boolean(isActive && row.classList.contains("has-transcribe"));

  langBadge.removeAttribute("data-i18n-title");
  const isSingle = _isSingleChannelTranscribeContext(row);
  if (effectiveActive) {
    langBadge.classList.add("transcribe-on");
    if (langCode && langCode !== "---") {
      setLangBadgeText(langBadge, langCode.toUpperCase());
      langBadge.classList.add("has-lang");
      langBadge.title = isSingle
        ? (window.t ? window.t("transcriber.lang_badge_single_on", { lang: langCode.toUpperCase() }, `Транскрибатор: ВКЛЮЧЕН (Язык: ${langCode.toUpperCase()}). Клик — выкл, удержание — параметры`) : `Транскрибатор: ВКЛЮЧЕН (Язык: ${langCode.toUpperCase()}). Клик — выкл, удержание — параметры`)
        : (window.t ? window.t("transcriber.lang_badge_on", { slot, lang: langCode.toUpperCase() }, `Транскрибатор TS${slot}: ВКЛЮЧЕН (Язык: ${langCode.toUpperCase()}). Клик — выкл, удержание — параметры`) : `Транскрибатор TS${slot}: ВКЛЮЧЕН (Язык: ${langCode.toUpperCase()}). Клик — выкл, удержание — параметры`);
    } else {
      const curText = getLangBadgeText(langBadge);
      if (!curText || curText === "---" || curText === "AI" || curText === "TXT") {
        setLangBadgeText(langBadge, "TXT");
      }
      langBadge.title = isSingle
        ? (window.t ? window.t("transcriber.lang_badge_single_on", { lang: "AUTO" }, `Транскрибатор: ВКЛЮЧЕН (Язык: AUTO). Клик — выкл, удержание — параметры`) : `Транскрибатор: ВКЛЮЧЕН (Язык: AUTO). Клик — выкл, удержание — параметры`)
        : (window.t ? window.t("transcriber.lang_badge_on", { slot, lang: "AUTO" }, `Транскрибатор TS${slot}: ВКЛЮЧЕН. Клик — выкл, удержание — параметры`) : `Транскрибатор TS${slot}: ВКЛЮЧЕН. Клик — выкл, удержание — параметры`);
    }
  } else {
    langBadge.classList.remove("transcribe-on", "has-lang", "has-ai-error", "ai-error-blink");
    if (langBadge._errorTimer) {
      clearTimeout(langBadge._errorTimer);
      langBadge._errorTimer = null;
    }
    setLangBadgeText(langBadge, "TXT");
    langBadge.title = isSingle
      ? (window.t ? window.t("transcriber.lang_badge_single_off", {}, "Транскрибатор: выключен. Клик — вкл, удержание — параметры") : "Транскрибатор: выключен. Клик — вкл, удержание — параметры")
      : (window.t ? window.t("transcriber.lang_badge_off", { slot }, `Транскрибатор TS${slot}: выключен. Клик — вкл, удержание — параметры`) : `Транскрибатор TS${slot}: выключен. Клик — вкл, удержание — параметры`);
  }

  updateSlotPipelineVisibility(row, slot);
}

// --- Transcriber Model Picker Subsystem ---
const RETIRED_GEMINI_ASR_MODELS = [
  "gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-", "gemini-1.5-",
  "gemini-3.1-flash-lite-preview", "gemini-3-pro-preview"
];
const RETIRED_GEMINI_TTS_MODELS = [
  "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts",
  "gemini-2.5-pro-preview-tts", "gemini-3.1-flash-live-preview"
];

function sanitizeGeminiAsrModel(val) {
  const m = String(val || "").trim();
  if (!m) return "";
  const low = m.toLowerCase();
  if (low === "gemini-2.5-flash-lite") return m;
  if (RETIRED_GEMINI_ASR_MODELS.some(dep => low.includes(dep))) return "";
  return m;
}

function sanitizeGeminiTtsModel(val) {
  const m = String(val || "").trim();
  if (!m || m === "__REFRESH_TTS_MODELS__") return "";
  const low = m.toLowerCase();
  if (low.startsWith("canopylabs/") || RETIRED_GEMINI_TTS_MODELS.some(dep => low.includes(dep))) return "";
  return m;
}

function showGeminiModelSelectionNotice(kind = "transcribe") {
  const msg = (kind === "tts")
    ? (window.t
        ? window.t(
            "transcriber.gemini_tts_model_required",
            {},
            "⚠️ Выберите модель Gemini TTS (кнопка «Обновить список моделей»). Рекомендуем: gemini-3.8-flash-lite-tts (быстрая) или gemini-3.8-flash-tts (макс. качество)."
          )
        : "⚠️ Выберите модель Gemini TTS (кнопка «Обновить список моделей»). Рекомендуем: gemini-3.8-flash-lite-tts (быстрая) или gemini-3.8-flash-tts (макс. качество).")
    : (window.t
        ? window.t(
            "transcriber.gemini_model_required",
            {},
            "⚠️ Выберите модель Gemini в настройках транскрибатора (обновите список моделей). Рекомендуем: gemini-3.5-flash-lite (быстрая и экономичная), gemini-3.8-flash или gemini-4-hydrogen (выше точность), gemini-3.5-transcribe (спец. ASR)."
          )
        : "⚠️ Выберите модель Gemini в настройках транскрибатора (обновите список моделей). Рекомендуем: gemini-3.5-flash-lite (быстрая и экономичная), gemini-3.8-flash или gemini-4-hydrogen (выше точность), gemini-3.5-transcribe (спец. ASR).");
  showToast(msg, 6500);
}

const TRANSCRIBER_MODELS_META = {
  "gemini-3.5-flash-lite": { name: "Gemini 3.5 Flash-Lite", badgeKey: "transcriber.model_badge_rec", badge: "Recommended", descKey: "transcriber.model_desc_35_flash_lite", desc: "🚀 Minimum response latency on busy channels" },
  "gemini-3.8-flash": { name: "Gemini 3.8 Flash", badgeKey: "transcriber.model_badge_new", badge: "Flash 3.8", descKey: "transcriber.model_desc_38_flash", desc: "⚡ Latest Flash release" },
  "gemini-4-hydrogen": { name: "Gemini 4 Hydrogen", badgeKey: "transcriber.model_badge_new", badge: "Gemini 4", descKey: "transcriber.model_desc_4_hydrogen", desc: "⚡ Fast next-gen Gemini 4 multimodal model" },
  "gemini-3.5-transcribe": { name: "Gemini 3.5 Transcribe", badge: "ASR", descKey: "transcriber.model_desc_35_transcribe", desc: "🎙️ Dedicated radio speech transcription" },
  "gemini-3.6-flash": { name: "Gemini 3.6 Flash", badgeKey: "transcriber.model_badge_new", badge: "Stable Flash", descKey: "transcriber.model_desc_36_flash", desc: "✨ Improved recognition for noisy radio speech" },
  "gemini-4-argon": { name: "Gemini 4 Argon", badgeKey: "transcriber.model_badge_pro", badge: "Gemini 4", descKey: "transcriber.model_desc_4_argon", desc: "🧠 Efficient Gemini 4 reasoning model" },
  "gemini-4-neon": { name: "Gemini 4 Neon", badgeKey: "transcriber.model_badge_pro", badge: "Gemini 4", descKey: "transcriber.model_desc_4_neon", desc: "🧠 Frontier Gemini 4 accuracy & speed" },
  "gemini-4-carbon": { name: "Gemini 4 Carbon", badgeKey: "transcriber.model_badge_pro", badge: "Gemini 4", descKey: "transcriber.model_desc_4_carbon", desc: "🧠 Flagship Gemini 4 maximum accuracy" },
  "gemini-flash-latest": { name: "Gemini Flash Latest", badgeKey: "transcriber.model_badge_auto", badge: "Auto Flash", descKey: "transcriber.model_desc_flash_latest", desc: "🔄 Latest stable Flash model" },
  "gemini-flash-lite-latest": { name: "Gemini Flash-Lite Latest", badgeKey: "transcriber.model_badge_auto_lite", badge: "Auto Lite", descKey: "transcriber.model_desc_flash_lite_latest", desc: "🔄 Latest stable Flash-Lite model" },
  "gemini-3.1-flash-lite": { name: "Gemini 3.1 Flash-Lite", badgeKey: "transcriber.model_badge_free", badge: "Free Tier", descKey: "transcriber.model_desc_31_flash_lite", desc: "⚡ Legacy lightweight Flash-Lite (until May 2027)" },
  "gemini-2.5-flash-lite": { name: "Gemini 2.5 Flash-Lite", badge: "Lite 2.5", descKey: "transcriber.model_desc_25_flash_lite", desc: "⚡ Lightweight stable Flash-Lite model" },
  "gemini-3.1-pro-preview": { name: "Gemini 3.1 Pro", badgeKey: "transcriber.model_badge_pro", badge: "Pro", descKey: "transcriber.model_desc_31_pro", desc: "🧠 Flagship model with deep radio jargon understanding" },
};

const TTS_MODELS_META = {
  "gemini-3.8-flash-lite-tts": { name: "Gemini 3.8 Flash-Lite TTS", badgeKey: "transcriber.model_badge_rec", badge: "Recommended", descKey: "transcriber.tts_model_desc_38_flash_lite", desc: "Lightweight Text-to-Speech model with ultra-low latency." },
  "gemini-3.8-flash-tts": { name: "Gemini 3.8 Flash TTS", badge: "TTS", descKey: "transcriber.tts_model_desc_38_flash", desc: "Full-scale high-quality Text-to-Speech model." },
  "gemini-3.8-live": { name: "Gemini 3.8 Live", badgeKey: "transcriber.model_badge_new", badge: "Live Voice", descKey: "transcriber.tts_model_desc_38_live", desc: "Stable real-time voice model for Live API." },
};

function getLocalizedModelLabel(m, isTts = false) {
  const id = (typeof m === 'string') ? m : (m ? (m.id || m.value) : "");
  const meta = isTts ? (TTS_MODELS_META[id] || {}) : (TRANSCRIBER_MODELS_META[id] || {});
  const name = meta.name || (typeof m === 'object' && m ? (m.name || id) : id);
  const desc = (meta.descKey && window.t) ? window.t(meta.descKey, {}, meta.desc || (m && m.description) || "") : (meta.desc || (m && m.description) || "");
  const badge = (meta.badgeKey && window.t) ? window.t(meta.badgeKey, {}, meta.badge || (m && m.badge) || "") : (meta.badge || (m && m.badge) || "");

  if (isTts) {
    const badgePart = badge ? ` — ⚡ ${badge}` : (desc ? ` — ${desc}` : "");
    return { id, name, label: `${name}${badgePart}`, badge, title: desc };
  } else {
    const descPart = desc ? ` — ${desc}` : (badge ? ` — (${badge})` : "");
    return { id, name, label: `${name}${descPart}`, badge, title: desc };
  }
}

function renderTranscriberModelOptions(selectEl) {
  const el = selectEl || document.getElementById("optTranscriberModel");
  if (!el) return;
  const curVal = sanitizeGeminiAsrModel(el.value || (window.transcriberSettings && window.transcriberSettings.model) || localStorage.getItem("proxdmr_transcribe_model") || "");

  const models = (cachedTranscriberModels && cachedTranscriberModels.length > 0)
    ? cachedTranscriberModels.filter(m => {
        if (!m) return false;
        const id = (m.id || "").toLowerCase();
        return !id.includes("tts") && Boolean(sanitizeGeminiAsrModel(m.id));
      })
    : DEFAULT_TRANSCRIBER_MODELS;

  el.innerHTML = "";
  const placeholderOpt = document.createElement("option");
  placeholderOpt.value = "";
  placeholderOpt.textContent = window.t
    ? window.t("transcriber.select_gemini_model_placeholder", {}, "— Выберите модель Gemini —")
    : "— Выберите модель Gemini —";
  if (!curVal) placeholderOpt.selected = true;
  el.appendChild(placeholderOpt);

  models.forEach(m => {
    const info = getLocalizedModelLabel(m, false);
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = info.label;
    if (info.title) opt.title = info.title;
    if (curVal && m.id === curVal) opt.selected = true;
    el.appendChild(opt);
  });
  if (curVal && !Array.from(el.options).some(o => o.value === curVal)) {
    const opt = document.createElement("option");
    opt.value = curVal;
    opt.textContent = curVal;
    opt.selected = true;
    el.appendChild(opt);
  }
}
window.renderTranscriberModelOptions = renderTranscriberModelOptions;

const REFRESH_TTS_MODELS_VALUE = "__REFRESH_TTS_MODELS__";

function getDefaultGeminiTtsModels() {
  const bRec = window.t ? window.t("transcriber.model_badge_rec", {}, "Recommended") : "Recommended";
  const bQual = window.t ? window.t("transcriber.model_qual", {}, "Quality") : "Quality";
  return [
    { id: "gemini-3.8-flash-lite-tts", label: `Gemini 3.8 Flash-Lite TTS (⚡ ${bRec})` },
    { id: "gemini-3.8-flash-tts", label: `Gemini 3.8 Flash TTS (${bQual})` },
    { id: "gemini-3.8-live", label: "Gemini 3.8 Live (🎙️ Live Voice)" }
  ];
}

let cachedTtsModels = null;
let _isRefreshingTtsModels = false;

function _loadCachedTtsModelsFromLS() {
  if (Array.isArray(cachedTtsModels) && cachedTtsModels.length > 0) return cachedTtsModels;
  try {
    const raw = localStorage.getItem("proxdmr_tts_model_opts");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed
          .filter(o => o && o.value && o.value !== REFRESH_TTS_MODELS_VALUE && !String(o.value).startsWith("canopylabs/"))
          .map(o => ({ id: String(o.value), name: String(o.text || o.value), title: String(o.title || "") }));
        if (cleaned.length > 0) {
          cachedTtsModels = cleaned;
          return cachedTtsModels;
        }
      }
    }
  } catch (_) {}
  return null;
}

function _isGeminiTtsModelItem(m) {
  if (!m || !m.id) return false;
  if (m.category === "tts") return true;
  if (m.category === "transcribe") return false;
  const id = String(m.id || "").toLowerCase();
  return id.includes("-tts") || id.includes("native-audio") || id.includes("-live");
}

function _formatGeminiTtsOptionLabel(m) {
  const id = String(m.id || m.value || "");
  if (m.label) {
    return { label: m.label, title: m.title || m.description || "" };
  }
  const bRec = window.t ? window.t("transcriber.model_badge_rec", {}, "Recommended") : "Recommended";
  const bQual = window.t ? window.t("transcriber.model_qual", {}, "Quality") : "Quality";
  if (id === "gemini-3.8-flash-lite-tts") return { label: `Gemini 3.8 Flash-Lite TTS (⚡ ${bRec})`, title: m.description || "" };
  if (id === "gemini-3.8-flash-tts") return { label: `Gemini 3.8 Flash TTS (${bQual})`, title: m.description || "" };
  if (id === "gemini-3.8-live") return { label: "Gemini 3.8 Live (🎙️ Live Voice)", title: m.description || "" };
  const info = getLocalizedModelLabel(m, true);
  return { label: info.label || m.name || id, title: info.title || m.description || "" };
}

function renderTtsModelOptions(selectEl, preferredVal = null) {
  const el = selectEl || document.getElementById("optTtsModel");
  if (!el) return;

  // Do not overwrite Groq TTS model list when Groq engine is active on main optTtsModel
  if (el.id === "optTtsModel") {
    const optEng = document.getElementById("optTtsEngine");
    if (optEng && optEng.value === "groq") return;
  }

  const rawCur = (preferredVal !== null && preferredVal !== undefined && preferredVal !== REFRESH_TTS_MODELS_VALUE)
    ? preferredVal
    : ((el.value && el.value !== REFRESH_TTS_MODELS_VALUE)
      ? el.value
      : (el._prevValidModel || (window.transcriberSettings && window.transcriberSettings.tts_model) || localStorage.getItem("proxdmr_tts_model") || ""));
  const curVal = sanitizeGeminiTtsModel(rawCur);

  const rawModels = _loadCachedTtsModelsFromLS() || getDefaultGeminiTtsModels();
  const models = rawModels.filter(m => Boolean(sanitizeGeminiTtsModel(m.id || m.value)));
  const refreshLabel = window.t
    ? window.t("transcriber.refresh_tts_models", {}, "🔄 Обновить список моделей")
    : "🔄 Обновить список моделей";

  el.innerHTML = "";

  // Placeholder when no Gemini TTS model is explicitly chosen
  const placeholderOpt = document.createElement("option");
  placeholderOpt.value = "";
  placeholderOpt.textContent = window.t
    ? window.t("transcriber.select_gemini_tts_model_placeholder", {}, "— Выберите модель Gemini TTS —")
    : "— Выберите модель Gemini TTS —";
  if (!curVal) placeholderOpt.selected = true;
  el.appendChild(placeholderOpt);

  // Action item to refresh Gemini TTS models list from API
  const refreshOpt = document.createElement("option");
  refreshOpt.value = REFRESH_TTS_MODELS_VALUE;
  refreshOpt.textContent = refreshLabel;
  el.appendChild(refreshOpt);

  const seen = new Set();
  models.forEach(m => {
    const id = String(m.id || m.value || "").trim();
    if (!id || id === REFRESH_TTS_MODELS_VALUE || seen.has(id)) return;
    seen.add(id);
    const fmt = _formatGeminiTtsOptionLabel(m);
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = fmt.label;
    if (fmt.title) opt.title = fmt.title;
    if (curVal && id === curVal) opt.selected = true;
    el.appendChild(opt);
  });

  if (curVal && !seen.has(curVal)) {
    const fmt = _formatGeminiTtsOptionLabel({ id: curVal, name: curVal });
    const opt = document.createElement("option");
    opt.value = curVal;
    opt.textContent = fmt.label;
    opt.selected = true;
    el.appendChild(opt);
  }

  // Never leave the action item selected; allow empty placeholder when unselected
  if (el.value === REFRESH_TTS_MODELS_VALUE) {
    el.value = curVal || "";
  }
  el._prevValidModel = (el.value && el.value !== REFRESH_TTS_MODELS_VALUE) ? el.value : "";
}
window.renderTtsModelOptions = renderTtsModelOptions;

async function refreshGeminiTtsModels(triggerSelectEl = null) {
  const targetEl = triggerSelectEl || document.getElementById("optTtsModel");
  const prevVal = sanitizeGeminiTtsModel(
    (targetEl && targetEl._prevValidModel && targetEl._prevValidModel !== REFRESH_TTS_MODELS_VALUE)
      ? targetEl._prevValidModel
      : ((window.transcriberSettings && window.transcriberSettings.tts_model) || localStorage.getItem("proxdmr_tts_model") || "")
  );

  // Restore previous valid model immediately so the action text never sticks in the select trigger
  if (targetEl && prevVal) {
    targetEl.value = prevVal;
  }

  if (_isRefreshingTtsModels) return;
  _isRefreshingTtsModels = true;

  const mainOptTts = document.getElementById("optTtsModel");
  const quickOptTts = document.getElementById("ttsQuickModel");
  if (targetEl) targetEl.disabled = true;

  showToast(
    window.t ? window.t("transcriber.models_fetching", {}, "⏳ Загрузка...") : "⏳ Загрузка...",
    1800
  );

  try {
    const resp = await fetch("/api/transcriber/models");
    const resJson = await resp.json();
    const allModels = (resJson && Array.isArray(resJson.models)) ? resJson.models : [];
    let ttsModels = (resJson && Array.isArray(resJson.tts_models) && resJson.tts_models.length > 0)
      ? resJson.tts_models
      : allModels.filter(_isGeminiTtsModelItem);

    if (!ttsModels || ttsModels.length === 0) {
      ttsModels = getDefaultGeminiTtsModels();
    }

    cachedTtsModels = ttsModels;

    // Persist fresh Gemini TTS models list (excluding action item)
    try {
      const toSave = ttsModels.map(m => {
        const id = String(m.id || m.value || "");
        const fmt = _formatGeminiTtsOptionLabel(m);
        return { value: id, text: fmt.label, title: fmt.title || "" };
      }).filter(o => o.value && o.value !== REFRESH_TTS_MODELS_VALUE);
      if (toSave.length > 0) {
        localStorage.setItem("proxdmr_tts_model_opts", JSON.stringify(toSave));
      }
    } catch (_) {}

    if (mainOptTts) {
      const optEng = document.getElementById("optTtsEngine");
      if (!optEng || optEng.value !== "groq") {
        renderTtsModelOptions(mainOptTts, prevVal);
      }
    }
    if (quickOptTts && quickOptTts.isConnected) {
      const qEng = document.getElementById("ttsQuickEngine");
      if (!qEng || qEng.value !== "groq") {
        renderTtsModelOptions(quickOptTts, prevVal);
      }
    }

    const updatedMsg = window.t
      ? window.t("transcriber.toast_tts_models_updated", { count: ttsModels.length }, `✓ Список моделей TTS обновлён (${ttsModels.length})`)
      : `✓ Список моделей TTS обновлён (${ttsModels.length})`;
    showToast(updatedMsg, 3000);
  } catch (err) {
    console.error("[TRANSCRIBER] Failed to refresh Gemini TTS models:", err);
    showToast(
      window.t ? window.t("transcriber.models_fetch_err", {}, "⚠️ Ошибка при запросе моделей Gemini API") : "⚠️ Ошибка при запросе моделей Gemini API",
      3500
    );
  } finally {
    _isRefreshingTtsModels = false;
    if (targetEl) targetEl.disabled = false;
  }
}
window.refreshGeminiTtsModels = refreshGeminiTtsModels;

const DEFAULT_TRANSCRIBER_MODELS = [
  {
    id: "gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash-Lite",
    badge: "Recommended",
    badgeType: "recommended",
    description: "🚀 Minimum response latency in busy traffic"
  },
  {
    id: "gemini-3.8-flash",
    name: "Gemini 3.8 Flash",
    badge: "Flash 3.8",
    badgeType: "new",
    description: "⚡ Latest Flash generation"
  },
  {
    id: "gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    badge: "Gemini 4",
    badgeType: "new",
    description: "⚡ Fast next-gen Gemini 4 multimodal model"
  },
  {
    id: "gemini-3.5-transcribe",
    name: "Gemini 3.5 Transcribe",
    badge: "ASR",
    badgeType: "default",
    description: "🎙️ Amateur radio speech recognition"
  },
  {
    id: "gemini-3.6-flash",
    name: "Gemini 3.6 Flash",
    badge: "Stable Flash",
    badgeType: "new",
    description: "✨ Improved noisy speech recognition"
  },
  {
    id: "gemini-4-argon",
    name: "Gemini 4 Argon",
    badge: "Gemini 4",
    badgeType: "pro",
    description: "🧠 Efficient Gemini 4 reasoning model"
  },
  {
    id: "gemini-4-neon",
    name: "Gemini 4 Neon",
    badge: "Gemini 4",
    badgeType: "pro",
    description: "🧠 Frontier Gemini 4 accuracy & speed"
  },
  {
    id: "gemini-4-carbon",
    name: "Gemini 4 Carbon",
    badge: "Gemini 4",
    badgeType: "pro",
    description: "🧠 Flagship Gemini 4 maximum accuracy"
  },
  {
    id: "gemini-flash-latest",
    name: "Gemini Flash Latest",
    badge: "Auto Flash",
    badgeType: "auto",
    description: "🔄 Latest stable Flash release"
  },
  {
    id: "gemini-flash-lite-latest",
    name: "Gemini Flash-Lite Latest",
    badge: "Auto Lite",
    badgeType: "auto",
    description: "🔄 Latest lightweight Lite release"
  },
  {
    id: "gemini-3.1-flash-lite",
    name: "Gemini 3.1 Flash-Lite",
    badge: "Free Tier",
    badgeType: "fast",
    description: "⚡ Legacy lightweight Flash-Lite (until May 2027)"
  },
  {
    id: "gemini-2.5-flash-lite",
    name: "Gemini 2.5 Flash-Lite",
    badge: "Lite 2.5",
    badgeType: "fast",
    description: "⚡ Lightweight stable Flash-Lite model"
  },
  {
    id: "gemini-3.1-pro-preview",
    name: "Gemini 3.1 Pro",
    badge: "Pro",
    badgeType: "pro",
    description: "🧠 Flagship model with deep radio jargon understanding"
  }
];

let cachedTranscriberModels = [...DEFAULT_TRANSCRIBER_MODELS];
let activeModelPickerOverlay = null;

async function loadTranscriberModelsCache() {
  try {
    const resp = await fetch("/api/transcriber/models");
    const data = await resp.json();
    let rawList = (data && Array.isArray(data.transcribe_models) && data.transcribe_models.length > 0)
      ? data.transcribe_models
      : (data && Array.isArray(data.models) ? data.models : []);

    // Strictly filter out any models with TTS in category, id, or name
    const validTranscribeModels = rawList.filter(m => {
      if (!m) return false;
      if (m.category === "tts") return false;
      const id = (m.id || "").toLowerCase();
      const name = (m.name || "").toLowerCase();
      if (id.includes("tts") || name.includes("tts")) return false;
      return true;
    });

    if (validTranscribeModels.length > 0) {
      cachedTranscriberModels = validTranscribeModels.map(m => {
        const meta = (typeof TRANSCRIBER_MODELS_META !== "undefined" && TRANSCRIBER_MODELS_META[m.id]) || null;
        let bType = (meta && meta.badgeType) || "default";
        if (bType === "default") {
          const bLower = (m.badge || "").toLowerCase();
          if (/rekommend|рекоменд|empfohlen|recomend|recommand|consigliat|aanbevolen|recommended/.test(bLower)) bType = "recommended";
          else if (/free|fast|schnell|rápid|rapide|veloce|snel|швидк|быстр|задерж|instant/.test(bLower)) bType = "fast";
          else if (/new|neu|nuev|nouv|nuov|nieuw|нов/.test(bLower)) bType = "new";
          else if (bLower.includes("pro")) bType = "pro";
          else if (/auto|авто/.test(bLower)) bType = "auto";
        }

        let shortName = m.name || m.id;
        if (shortName.includes("—")) {
          shortName = shortName.split("—")[0].trim();
        } else if (shortName.includes("-")) {
          shortName = shortName.split("-")[0].trim();
        }
        return {
          id: m.id,
          name: shortName,
          fullName: m.name || m.id,
          badge: m.badge || "",
          badgeType: bType,
          description: m.description || ""
        };
      });
    }

    const fetchedTts = (data && Array.isArray(data.tts_models) && data.tts_models.length > 0)
      ? data.tts_models
      : ((data && Array.isArray(data.models)) ? data.models.filter(_isGeminiTtsModelItem) : []);
    if (fetchedTts.length > 0) {
      cachedTtsModels = fetchedTts;
    }
  } catch (_) {}
}

function getCurrentTranscriberModel() {
  let m = (window.transcriberSettings && window.transcriberSettings.model) ? window.transcriberSettings.model : "";
  if (!m) {
    const optModel = document.getElementById("optTranscriberModel");
    if (optModel && optModel.value) {
      m = optModel.value;
    }
  }
  return sanitizeGeminiAsrModel(m);
}

async function selectTranscriberModel(modelId, modelName) {
  if (!modelId) return;
  if (!window.transcriberSettings) {
    window.transcriberSettings = {};
  }
  window.transcriberSettings.model = modelId;

  const optModel = document.getElementById("optTranscriberModel");
  if (optModel) {
    optModel.value = modelId;
  }

  try {
    const resp = await fetch("/api/transcriber/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelId })
    });
    const data = await resp.json();
    if (data && data.status === "ok") {
      if (data.settings) {
        window.transcriberSettings = data.settings;
      }
      showToast(window.t ? window.t("transcriber.model_changed", { model: modelName || modelId }, `✓ Модель AI изменена: ${modelName || modelId}`) : `✓ Модель AI изменена: ${modelName || modelId}`, 2500);
    } else {
      showToast(window.t ? window.t("transcriber.model_change_err", {}, "⚠️ Ошибка смены модели транскрибатора") : "⚠️ Ошибка смены модели транскрибатора", 3000);
    }
  } catch (err) {
    console.error("[TRANSCRIBER] Error updating model:", err);
    showToast(window.t ? window.t("transcriber.model_net_err", {}, "⚠️ Ошибка связи с сервером при смене модели") : "⚠️ Ошибка связи с сервером при смене модели", 3000);
  }
}

function closeTranscriberModelPicker() {
  if (activeModelPickerOverlay) {
    const overlay = activeModelPickerOverlay;
    activeModelPickerOverlay = null;
    overlay.classList.add("closing");
    setTimeout(() => {
      if (overlay.parentNode) {
        overlay.parentNode.removeChild(overlay);
      }
    }, 160);
  }
}

function positionModelPicker(popup, targetBadge) {
  if (!popup || !targetBadge) return;
  const badgeRect = targetBadge.getBoundingClientRect();
  const screenW = window.innerWidth;
  const screenH = window.innerHeight;

  if (screenW <= 520) {
    popup.style.left = "10px";
    popup.style.right = "10px";
    popup.style.width = "auto";
    popup.style.maxWidth = "calc(100vw - 20px)";
    popup.style.bottom = "14px";
    popup.style.top = "auto";
    return;
  }

  const popupRect = popup.getBoundingClientRect();
  const popupW = popupRect.width || 324;
  const popupH = popupRect.height || 340;

  let top = badgeRect.bottom + 6;
  let left = badgeRect.right - popupW;

  if (top + popupH > screenH - 12) {
    top = Math.max(12, badgeRect.top - popupH - 6);
  }
  if (left < 10) {
    left = Math.max(10, badgeRect.left);
  }
  if (left + popupW > screenW - 10) {
    left = screenW - popupW - 10;
  }

  popup.style.top = `${Math.round(top)}px`;
  popup.style.left = `${Math.round(left)}px`;
  popup.style.right = "auto";
  popup.style.bottom = "auto";
}

function openTxtQuickSettingsPopover(targetBadge, row, slot) {
  closeTxtQuickSettingsPopover();
  closeTtsQuickSettingsPopover();
  if (typeof closeTranscriberModelPicker === "function") {
    closeTranscriberModelPicker();
  }

  if (!slot && targetBadge) {
    const cardRow = targetBadge.closest(".vfo-ts1-row, .vfo-ts2-row, .vfo-allstar-row, .vfo-ysf-row");
    if (cardRow) {
      slot = (cardRow.classList.contains("vfo-ts1-row") || cardRow.classList.contains("vfo-allstar-row") || cardRow.classList.contains("vfo-ysf-row")) ? 1 : 2;
    } else {
      slot = 1;
    }
  }

  const overlay = document.createElement("div");
  overlay.className = "tts-quick-settings-overlay txt-quick-settings-overlay";

  const popup = document.createElement("div");
  popup.className = "tts-quick-settings-popup txt-quick-settings-popup";
  popup.style.width = "340px";

  const s = window.transcriberSettings || {};
  let curRecEngine = (s.transcriber_engine || s.engine || localStorage.getItem("proxdmr_rec_engine") || "groq").toLowerCase();
  if (!["groq", "gemini", "rumble"].includes(curRecEngine)) curRecEngine = "groq";
  let curTransEngine = (s.translation_engine || localStorage.getItem("proxdmr_trans_engine") || "groq").toLowerCase();
  const curModel = sanitizeGeminiAsrModel(s.model || getCurrentTranscriberModel() || "");
  const optNoTrEl = document.getElementById("optTranscriberNoTranslate");
  const isNoTranslate = (s.target_lang === "none") || Boolean(optNoTrEl && optNoTrEl.checked);
  const optSemEl = document.getElementById("optSemanticOptimization");
  const isSemanticOpt = (s.semantic_optimization !== undefined)
    ? Boolean(s.semantic_optimization)
    : Boolean(optSemEl && optSemEl.checked);
  let curTargetLang = (s.target_lang && s.target_lang !== "none") ? s.target_lang : null;
  if (!curTargetLang) {
    const optTl = document.getElementById("optTranscriberTargetLang");
    curTargetLang = (optTl && optTl.value) ? optTl.value : "ru";
  }

  // Header
  const isSingleTxtModal = _isSingleChannelTranscribeContext(row || targetBadge);
  const txtTitleStr = isSingleTxtModal
    ? (window.t ? window.t("transcriber.txt_modal_single_title", {}, "Транскрибация и перевод") : "Транскрибация и перевод")
    : (window.t ? window.t("transcriber.txt_modal_title", { slot }, `Транскрибация и перевод TS${slot}`) : `Транскрибация и перевод TS${slot}`);
  const header = document.createElement("div");
  header.className = "tts-quick-header";
  header.innerHTML = `
    <div class="tts-quick-title">
      <span class="tts-quick-icon">📝</span>
      <span>${txtTitleStr}</span>
    </div>
    <button type="button" class="tts-quick-close" aria-label="${window.t ? window.t("buttons.close", {}, "Закрыть") : "Закрыть"}">&times;</button>
  `;

  // Body
  const body = document.createElement("div");
  body.className = "tts-quick-body";

  // 1. Recognition Engine
  const rowRecEngine = document.createElement("div");
  rowRecEngine.className = "tts-quick-row";
  rowRecEngine.innerHTML = `
    <label class="tts-quick-label" for="popTxtRecEngine">${window.t ? window.t("transcriber.rec_engine_lbl", {}, "🎙️ Движок транскрибации:") : "🎙️ Движок транскрибации:"}</label>
    <select class="tts-quick-select" id="popTxtRecEngine">
      <option value="gemini"${curRecEngine === "gemini" ? " selected" : ""}>${window.t ? window.t("transcriber.engine_gemini", {}, "🌐 Gemini API") : "🌐 Gemini API"}</option>
      <option value="groq"${curRecEngine === "groq" ? " selected" : ""}>${window.t ? window.t("transcriber.engine_groq", {}, "🌐 Groq Cloud API (Whisper Large-v3)") : "🌐 Groq Cloud API (Whisper Large-v3)"}</option>
      <option value="rumble"${curRecEngine === "rumble" ? " selected" : ""}>${window.t ? window.t("transcriber.engine_rumble", {}, "🏠 Rumble-2-Flash (Локальный) ⚠️CPU-intensive⚠️") : "🏠 Rumble-2-Flash (Локальный) ⚠️CPU-intensive⚠️"}</option>
    </select>
  `;
  const selRecEngine = rowRecEngine.querySelector("#popTxtRecEngine");

  // 2. Gemini Model Row
  const rowModel = document.createElement("div");
  rowModel.className = "tts-quick-row";
  rowModel.id = "popTxtRowModel";
  rowModel.innerHTML = `
    <label class="tts-quick-label" for="popTxtModel">${window.t ? window.t("transcriber.model", {}, "🤖 Модель Gemini для транскрибации:") : "🤖 Модель Gemini для транскрибации:"}</label>
    <select class="tts-quick-select" id="popTxtModel"></select>
  `;
  const selModel = rowModel.querySelector("#popTxtModel");

  // Populate models
  const displayModels = (cachedTranscriberModels && cachedTranscriberModels.length > 0)
    ? cachedTranscriberModels.filter(m => {
        if (!m) return false;
        const id = (m.id || "").toLowerCase();
        const name = (m.name || "").toLowerCase();
        const full = (m.fullName || "").toLowerCase();
        return !id.includes("tts") && !name.includes("tts") && !full.includes("tts");
      })
    : DEFAULT_TRANSCRIBER_MODELS;

  let modelFound = false;
  displayModels.forEach(m => {
    const opt = document.createElement("option");
    opt.value = m.id;
    const info = getLocalizedModelLabel(m, false);
    opt.textContent = info.name + (info.badge ? ` (${info.badge})` : "");
    if (info.title) opt.title = info.title;
    if (m.id === curModel) {
      opt.selected = true;
      modelFound = true;
    }
    selModel.appendChild(opt);
  });
  if (!modelFound && curModel) {
    const opt = document.createElement("option");
    opt.value = curModel;
    opt.textContent = curModel;
    opt.selected = true;
    selModel.appendChild(opt);
  }

  let refreshPopSourceLang = null;

  // Update recognition engine UI
  const updatePopRecEngineUI = (eng) => {
    curRecEngine = eng;
    if (rowModel) {
      rowModel.style.display = (eng === "gemini") ? "flex" : "none";
    }
    if (typeof refreshPopSourceLang === "function") {
      refreshPopSourceLang();
    }
  };
  selRecEngine.addEventListener("change", () => {
    updatePopRecEngineUI(selRecEngine.value);
    try { localStorage.setItem("proxdmr_rec_engine", selRecEngine.value); } catch (_) {}
  });
  updatePopRecEngineUI(curRecEngine);

  // 3. No Translate checkbox
  const rowNoTrans = document.createElement("div");
  rowNoTrans.className = "tts-quick-row";
  rowNoTrans.style.marginTop = "2px";
  rowNoTrans.style.marginBottom = "2px";
  rowNoTrans.innerHTML = `
    <label class="tts-quick-cb-label">
      <input type="checkbox" id="popTxtNoTranslate" ${isNoTranslate ? "checked" : ""}>
      <span>${window.t ? window.t("transcriber.no_translate_lbl", {}, "Результат транскрибации без перевода") : "Результат транскрибации без перевода"}</span>
    </label>
  `;
  const cbNoTranslate = rowNoTrans.querySelector("#popTxtNoTranslate");

  // 3b. Semantic Optimization checkbox
  const semHintTxt = window.t
    ? window.t("transcriber.semantic_optimization_hint", {}, "Сглаживает искажения распознавания и формы речи с учётом контекста последних фраз QSO, не выдумывая фактов.")
    : "Сглаживает искажения распознавания и формы речи с учётом контекста последних фраз QSO, не выдумывая фактов.";
  const rowSemanticOpt = document.createElement("div");
  rowSemanticOpt.className = "tts-quick-row";
  rowSemanticOpt.style.marginTop = "2px";
  rowSemanticOpt.style.marginBottom = "2px";
  rowSemanticOpt.innerHTML = `
    <label class="tts-quick-cb-label" title="${safeEscapeHtml(semHintTxt)}">
      <input type="checkbox" id="popTxtSemanticOptimization" ${isSemanticOpt ? "checked" : ""}>
      <span>${window.t ? window.t("transcriber.semantic_optimization_lbl", {}, "✨ Смысловая оптимизация (сглаживание речи)") : "✨ Смысловая оптимизация (сглаживание речи)"}</span>
    </label>
  `;
  const cbSemanticOpt = rowSemanticOpt.querySelector("#popTxtSemanticOptimization");

  // 4. Translation Engine Row
  const rowTransEngine = document.createElement("div");
  rowTransEngine.className = "tts-quick-row";
  rowTransEngine.id = "popTxtRowTransEngine";
  rowTransEngine.innerHTML = `
    <label class="tts-quick-label" for="popTxtTransEngine">${window.t ? window.t("transcriber.translation_engine_lbl", {}, "🌐 Движок перевода:") : "🌐 Движок перевода:"}</label>
    <select class="tts-quick-select" id="popTxtTransEngine">
      <option value="gemini"${curTransEngine === "gemini" ? " selected" : ""}>${window.t ? window.t("transcriber.translation_engine_gemini", {}, "🌐 Gemini API") : "🌐 Gemini API"}</option>
      <option value="groq"${curTransEngine === "groq" ? " selected" : ""}>${window.t ? window.t("transcriber.translation_engine_groq", {}, "🌐 Groq API (Llama 3.3 70B)") : "🌐 Groq API (Llama 3.3 70B)"}</option>
      <option value="qwen"${curTransEngine === "qwen" ? " selected" : ""}>${window.t ? window.t("transcriber.translation_engine_qwen", {}, "🏠 Qwen 2.5 1.5B") : "🏠 Qwen 2.5 1.5B"}</option>
    </select>
  `;
  const selTransEngine = rowTransEngine.querySelector("#popTxtTransEngine");

  const updatePopTransEngineUI = (eng) => {
    curTransEngine = eng;
    if (typeof refreshPopSourceLang === "function") {
      refreshPopSourceLang();
    }
  };
  selTransEngine.addEventListener("change", () => {
    updatePopTransEngineUI(selTransEngine.value);
    try { localStorage.setItem("proxdmr_trans_engine", selTransEngine.value); } catch (_) {}
  });
  updatePopTransEngineUI(curTransEngine);

  // 5. Source Language select (dynamic per translator / ASR when no-translate)
  let curSourceLang = (s.source_lang) ? s.source_lang : null;
  if (!curSourceLang) {
    const optSl = document.getElementById("optTranscriberSourceLang");
    curSourceLang = (optSl && optSl.value) ? optSl.value : "auto";
  }

  const rowSourceLang = document.createElement("div");
  rowSourceLang.className = "tts-quick-row";
  rowSourceLang.id = "popTxtRowSourceLang";
  rowSourceLang.innerHTML = `
    <label class="tts-quick-label" for="popTxtSourceLang">${window.t ? window.t("transcriber.source_lang", {}, "🌐 Язык, с которого перевод / Source language:") : "🌐 Язык, с которого перевод / Source language:"}</label>
    <select class="tts-quick-select" id="popTxtSourceLang"></select>
    <small id="popTxtSourceAsrFallback" style="display: none; font-size: 0.72rem; line-height: 1.25; color: #f59e0b; margin-top: 2px;"></small>
  `;
  const selSourceLang = rowSourceLang.querySelector("#popTxtSourceLang");
  const popSourceFallbackHint = rowSourceLang.querySelector("#popTxtSourceAsrFallback");

  refreshPopSourceLang = (explicitVal) => {
    const targetVal = explicitVal !== undefined ? explicitVal : (selSourceLang.value || curSourceLang || "auto");
    renderSourceLangSelect(selSourceLang, {
      translationEngine: selTransEngine ? selTransEngine.value : curTransEngine,
      recEngine: selRecEngine ? selRecEngine.value : curRecEngine,
      isNoTranslate: cbNoTranslate ? cbNoTranslate.checked : isNoTranslate,
      desiredValue: targetVal,
      hintEl: popSourceFallbackHint
    });
    curSourceLang = selSourceLang.value || "auto";
  };

  selSourceLang.addEventListener("change", () => {
    curSourceLang = selSourceLang.value || "auto";
    updateSourceLangFallbackHint(popSourceFallbackHint, curSourceLang, selRecEngine ? selRecEngine.value : curRecEngine);
  });
  refreshPopSourceLang(curSourceLang);

  // 6. Target Language select
  const rowTargetLang = document.createElement("div");
  rowTargetLang.className = "tts-quick-row";
  rowTargetLang.id = "popTxtRowTargetLang";
  rowTargetLang.innerHTML = `
    <label class="tts-quick-label" for="popTxtTargetLang">${window.t ? window.t("transcriber.target_lang", {}, "🌐 Целевой язык перевода:") : "🌐 Целевой язык перевода:"}</label>
    <select class="tts-quick-select" id="popTxtTargetLang"></select>
  `;
  const selTargetLang = rowTargetLang.querySelector("#popTxtTargetLang");
  renderTargetLangSelect(selTargetLang);
  if (curTargetLang && curTargetLang !== "none") {
    selTargetLang.value = curTargetLang;
  }

  // Toggle Translation elements based on No Translate checkbox
  const syncTranslationRows = () => {
    const noTrans = cbNoTranslate.checked;
    const disp = noTrans ? "none" : "flex";
    rowTransEngine.style.display = disp;
    rowTargetLang.style.display = disp;
    if (typeof refreshPopSourceLang === "function") {
      refreshPopSourceLang();
    }
  };
  cbNoTranslate.addEventListener("change", syncTranslationRows);
  syncTranslationRows();

  // Assemble body
  body.appendChild(rowRecEngine);
  body.appendChild(rowModel);
  body.appendChild(rowNoTrans);
  body.appendChild(rowSemanticOpt);
  body.appendChild(rowTransEngine);
  body.appendChild(rowSourceLang);
  body.appendChild(rowTargetLang);

  // Footer
  const footer = document.createElement("div");
  footer.className = "tts-quick-footer";
  footer.style.justifyContent = "flex-end";
  footer.innerHTML = `
    <button type="button" class="btn-tts-quick-save" id="btnTxtQuickSave">${window.t ? window.t("transcriber.txt_btn_quick_save", {}, "✓ Сохранить") : "✓ Сохранить"}</button>
  `;

  popup.appendChild(header);
  popup.appendChild(body);
  popup.appendChild(footer);
  overlay.appendChild(popup);
  document.body.appendChild(overlay);
  activeTxtPopoverOverlay = overlay;

  positionTtsQuickSettingsPopover(popup, targetBadge);

  if (window.isDemoMode) {
    popup.querySelectorAll("select, input").forEach(el => {
      if (
        el.id !== "btnTxtQuickClose" &&
        el.id !== "txtQuickTargetLang" &&
        el.id !== "txtQuickNoTranslate"
      ) {
        el.disabled = true;
      }
    });
  }

  // Save handler
  const btnSave = footer.querySelector("#btnTxtQuickSave");
  if (btnSave) {
    btnSave.addEventListener("click", async (e) => {
      e.stopPropagation();

      btnSave.disabled = true;
      btnSave.textContent = window.t ? window.t("transcriber.apikeys_saving", {}, "⏳ Saving...") : "⏳ Saving...";

      if (window.ttsAudioQueueManager) {
        window.ttsAudioQueueManager.stopAll();
      }

      const newRecEng = selRecEngine ? selRecEngine.value : curRecEngine;
      const newTransEng = selTransEngine ? selTransEngine.value : curTransEngine;
      const newModel = selModel ? selModel.value : curModel;
      const newNoTrans = cbNoTranslate ? cbNoTranslate.checked : false;
      const newSemanticOpt = cbSemanticOpt ? cbSemanticOpt.checked : false;
      const newSourceLang = selSourceLang ? selSourceLang.value : (curSourceLang || "auto");
      const newTargetLang = newNoTrans ? "none" : (selTargetLang ? selTargetLang.value : "ru");

      try {
        localStorage.setItem("proxdmr_rec_engine", newRecEng);
        localStorage.setItem("proxdmr_trans_engine", newTransEng);
      } catch (_) {}

      const payload = {
        transcriber_engine: newRecEng,
        translation_engine: newTransEng,
        semantic_optimization: newSemanticOpt,
        model: newModel,
        source_lang: newSourceLang,
        target_lang: newTargetLang
      };

      try {
        const resp = await fetch("/api/transcriber/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const resJson = await resp.json();
        if (resJson && resJson.status === "ok") {
          if (resJson.settings) {
            window.transcriberSettings = Object.assign({}, window.transcriberSettings, resJson.settings);
            if (resJson.settings.api_key) setTranscriberKey("gemini", resJson.settings.api_key);
            if (resJson.settings.groq_api_key) setTranscriberKey("groq", resJson.settings.groq_api_key);
          } else {
            if (!window.transcriberSettings) window.transcriberSettings = {};
            window.transcriberSettings.transcriber_engine = newRecEng;
            window.transcriberSettings.translation_engine = newTransEng;
            window.transcriberSettings.semantic_optimization = newSemanticOpt;
            window.transcriberSettings.model = newModel;
            window.transcriberSettings.target_lang = newTargetLang;
            window.transcriberSettings.api_key = getCachedTranscriberKey("gemini");
            window.transcriberSettings.groq_api_key = getCachedTranscriberKey("groq");
          }
          refreshAllSlotTtsBadges(newTargetLang);

          const optRecEng = document.getElementById("optTranscriberEngine");
          if (optRecEng) {
            optRecEng.value = newRecEng;
            updateRecApiKeyUI(newRecEng);
          }
          const optTransEng = document.getElementById("optTranslationEngine");
          if (optTransEng) {
            optTransEng.value = newTransEng;
            updateTransApiKeyUI(newTransEng);
          }
          const optModel = document.getElementById("optTranscriberModel");
          if (optModel) optModel.value = newModel;

          const optNoTrans = document.getElementById("optTranscriberNoTranslate");
          if (optNoTrans) {
            optNoTrans.checked = newNoTrans;
            updateNoTranslateUI(newNoTrans);
          }

          const optSemOpt = document.getElementById("optSemanticOptimization");
          if (optSemOpt) {
            optSemOpt.checked = newSemanticOpt;
          }

          const optSl = document.getElementById("optTranscriberSourceLang");
          if (optSl) {
            renderSourceLangSelect(optSl, {
              translationEngine: newTransEng,
              recEngine: newRecEng,
              isNoTranslate: newNoTrans,
              desiredValue: newSourceLang,
              hintEl: document.getElementById("hintTranscriberSourceAsrFallback")
            });
          }

          const optTl = document.getElementById("optTranscriberTargetLang");
          if (optTl && !newNoTrans) {
            optTl.value = newTargetLang;
          }

          showToast(window.t ? window.t("transcriber.txt_saved", {}, "✓ Параметры сохранены") : "✓ Параметры сохранены", 2500);
          closeTxtQuickSettingsPopover();
        } else {
          const serverErr = (resJson && (resJson.detail || resJson.message)) ? String(resJson.detail || resJson.message) : "";
          const fallbackErr = window.t ? window.t("transcriber.save_error", {}, "⚠️ Ошибка сохранения параметров") : "⚠️ Ошибка сохранения параметров";
          showToast(serverErr ? `⚠️ ${serverErr.replace(/^⚠️\s*/, "")}` : fallbackErr, 4000);
          btnSave.disabled = false;
          btnSave.textContent = window.t ? window.t("transcriber.txt_btn_quick_save", {}, "✓ Сохранить") : "✓ Сохранить";
        }
      } catch (err) {
        console.error("[TRANSCRIBER] Quick save exception:", err);
        showToast(window.t ? window.t("transcriber.net_error", {}, "⚠️ Ошибка связи с сервером") : "⚠️ Ошибка связи с сервером", 3000);
        btnSave.disabled = false;
        btnSave.textContent = window.t ? window.t("transcriber.txt_btn_quick_save", {}, "✓ Сохранить") : "✓ Сохранить";
      }
    });
  }

  // Close handlers
  const closeBtn = header.querySelector(".tts-quick-close");
  if (closeBtn) {
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeTxtQuickSettingsPopover();
    });
  }

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      closeTxtQuickSettingsPopover();
    }
  });

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      window.removeEventListener("keydown", onKeyDown);
      closeTxtQuickSettingsPopover();
    }
  };
  window.addEventListener("keydown", onKeyDown);
}

function openTranscriberModelPicker(targetBadge) {
  closeTranscriberModelPicker();

  const overlay = document.createElement("div");
  overlay.className = "transcriber-model-picker-overlay";

  const popup = document.createElement("div");
  popup.className = "transcriber-model-picker-popup";

  const curModel = getCurrentTranscriberModel();

  // Header
  const header = document.createElement("div");
  header.className = "model-picker-header";
  header.innerHTML = `
    <div class="model-picker-title">
      <span class="model-picker-icon">⚡</span>
      <span>${window.t ? window.t("transcriber.model_picker_title", {}, "Модели AI (Gemini)") : "Модели AI (Gemini)"}</span>
    </div>
    <button type="button" class="model-picker-close" aria-label="${window.t ? window.t("buttons.close", {}, "Закрыть") : "Закрыть"}">&times;</button>
  `;

  // List container
  const list = document.createElement("div");
  const displayModels = cachedTranscriberModels.filter(m => {
    if (!m) return false;
    const id = (m.id || "").toLowerCase();
    const name = (m.name || "").toLowerCase();
    const full = (m.fullName || "").toLowerCase();
    return !id.includes("tts") && !name.includes("tts") && !full.includes("tts");
  });

  displayModels.forEach(m => {
    const isSelected = (m.id === curModel);
    const info = getLocalizedModelLabel(m, false);
    const locName = info.name || m.name || m.id;
    const locBadge = info.badge || m.badge || "";
    const locDesc = info.title || m.description || "";
    const item = document.createElement("div");
    item.className = `model-picker-item ${isSelected ? "active" : ""}`;
    item.dataset.modelId = m.id;

    const badgeHtml = locBadge ? `<span class="model-picker-badge badge-${m.badgeType || 'default'}">${safeEscapeHtml(locBadge)}</span>` : "";

    item.innerHTML = `
      <div class="model-picker-radio">
        <span class="model-picker-check">✓</span>
      </div>
      <div class="model-picker-info">
        <div class="model-picker-name-row">
          <span class="model-picker-name">${safeEscapeHtml(locName)}</span>
          ${badgeHtml}
        </div>
        <div class="model-picker-desc">${safeEscapeHtml(locDesc)}</div>
      </div>
    `;

    item.addEventListener("click", (e) => {
      e.stopPropagation();
      list.querySelectorAll(".model-picker-item").forEach(el => el.classList.remove("active"));
      item.classList.add("active");
      if (navigator.vibrate) {
        try { navigator.vibrate(25); } catch (_) {}
      }
      selectTranscriberModel(m.id, locName);
      setTimeout(closeTranscriberModelPicker, 130);
    });

    list.appendChild(item);
  });

  popup.appendChild(header);
  popup.appendChild(list);
  overlay.appendChild(popup);
  document.body.appendChild(overlay);
  activeModelPickerOverlay = overlay;

  positionModelPicker(popup, targetBadge);

  const closeBtn = header.querySelector(".model-picker-close");
  if (closeBtn) {
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeTranscriberModelPicker();
    });
  }

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      closeTranscriberModelPicker();
    }
  });

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      window.removeEventListener("keydown", onKeyDown);
      closeTranscriberModelPicker();
    }
  };
  window.addEventListener("keydown", onKeyDown);
}

function setupSlotTranscribeClick(row, slot) {
  if (!row) return;
  const langBadge = row.querySelector(".vfo-lang-badge");
  if (langBadge && !langBadge._clickAttached) {
    langBadge._clickAttached = true;
    langBadge.setAttribute("role", "button");
    langBadge.setAttribute("tabindex", "0");
    langBadge.style.cursor = "pointer";

    let pressTimer = null;
    let startX = 0;
    let startY = 0;
    let isLongPress = false;
    const LONG_PRESS_MS = 500;

    const cancelPress = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
      langBadge.classList.remove("vfo-lang-pressing");
    };

    const startPress = (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      isLongPress = false;
      startX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
      startY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
      langBadge.classList.add("vfo-lang-pressing");

      if (pressTimer) clearTimeout(pressTimer);
      pressTimer = setTimeout(() => {
        pressTimer = null;
        isLongPress = true;
        langBadge.classList.remove("vfo-lang-pressing");
        if (navigator.vibrate) {
          try { navigator.vibrate(35); } catch (_) {}
        }
        openTxtQuickSettingsPopover(langBadge, row, slot);
      }, LONG_PRESS_MS);
    };

    const movePress = (e) => {
      if (!pressTimer) return;
      const curX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
      const curY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
      if (Math.hypot(curX - startX, curY - startY) > 10) {
        cancelPress();
      }
    };

    langBadge.addEventListener("pointerdown", startPress);
    langBadge.addEventListener("pointermove", movePress);
    langBadge.addEventListener("pointerup", cancelPress);
    langBadge.addEventListener("pointercancel", cancelPress);
    langBadge.addEventListener("pointerleave", cancelPress);

    langBadge.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      cancelPress();
      openTxtQuickSettingsPopover(langBadge, row, slot);
    });

    const onLangClick = (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (isLongPress) {
        isLongPress = false;
        return;
      }
      toggleSlotTranscribe(row, slot);
    };
    langBadge.addEventListener("click", onLangClick);

    let keyTimer = null;
    let isKeyLongPress = false;
    langBadge.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        if (e.repeat) return;
        if (e.shiftKey || e.altKey) {
          e.preventDefault();
          openTxtQuickSettingsPopover(langBadge, row, slot);
          return;
        }
        isKeyLongPress = false;
        keyTimer = setTimeout(() => {
          keyTimer = null;
          isKeyLongPress = true;
          openTxtQuickSettingsPopover(langBadge, row, slot);
        }, LONG_PRESS_MS);
      }
    });
    langBadge.addEventListener("keyup", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        if (keyTimer) {
          clearTimeout(keyTimer);
          keyTimer = null;
        }
        if (!isKeyLongPress) {
          e.preventDefault();
          toggleSlotTranscribe(row, slot);
        }
        isKeyLongPress = false;
      }
    });
  }
}

// Alias for compatibility if called anywhere else
function setupSlotLongPress(row, slot) {
  setupSlotTranscribeClick(row, slot);
}

function toggleSlotTranscribe(row, slot) {
  if (!row) return;
  const card = row.closest(".radio-container");
  const rawHid = card ? card.dataset.hotspotId : null;
  const hid = resolveHotspotId(rawHid || window.activeHotspotId);

  const langBadge = row.querySelector(".vfo-lang-badge");
  if (langBadge) {
    langBadge.classList.remove("has-ai-error", "ai-error-blink");
    if (langBadge._errorTimer) {
      clearTimeout(langBadge._errorTimer);
      langBadge._errorTimer = null;
    }
  }

  const isCurrentlyActive = row.classList.contains("has-transcribe");
  const newState = !isCurrentlyActive;

  row.classList.toggle("has-transcribe", newState);
  updateSlotLangBadge(row, slot, newState);

  const key = getSlotTranscribeKey(hid, slot);
  localStorage.setItem(key, newState ? "1" : "0");
  updateSlotPipelineVisibility(row, slot);

  const ws = getWs();
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({
        type: "set_transcribe_slot",
        hotspot_id: hid,
        slot: slot,
        enabled: newState
      }));
    } catch (err) {
      console.error("[TRANSCRIBER] Failed to send set_transcribe_slot:", err);
    }
  }

  if (newState) {
    const otherSlot = slot === 1 ? 2 : 1;

    const otherRow = card ? card.querySelector(`.vfo-ts${otherSlot}-row`) : null;
    if (otherRow) {
      if (otherRow.classList.contains("has-transcribe")) {
        otherRow.classList.remove("has-transcribe");
        updateSlotLangBadge(otherRow, otherSlot, false);
        try {
          localStorage.setItem(getSlotTranscribeKey(hid, otherSlot), "0");
        } catch (_) {}
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({
              type: "set_transcribe_slot",
              hotspot_id: hid,
              slot: otherSlot,
              enabled: false
            }));
          } catch (_) {}
        }
      }
      if (isSlotTtsActive(hid, otherSlot)) {
        try {
          localStorage.setItem(getSlotTtsKey(hid, otherSlot), "0");
        } catch (_) {}
        updateSlotTtsBadge(otherRow, otherSlot, false);
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({
              type: "set_tts_slot",
              hotspot_id: hid,
              slot: otherSlot,
              enabled: false
            }));
          } catch (_) {}
        }
        if (window.ttsAudioQueueManager) {
          window.ttsAudioQueueManager.stopSlot(hid, otherSlot);
        }
        syncTtsSoloMode();
      }
    }

    const isSingleTrOn = _isSingleChannelTranscribeContext(row || card || hid);
    showToast(
      isSingleTrOn
        ? (window.t ? window.t("transcriber.single_on", {}, "✓ Режим транскрибации включен") : "✓ Режим транскрибации включен")
        : (window.t ? window.t("transcriber.ts_on", { slot }, `✓ Режим транскрибации TS${slot} включен`) : `✓ Режим транскрибации TS${slot} включен`),
      2000,
      card || hid
    );
    const hasKey = Boolean(window.transcriberSettings && window.transcriberSettings.api_key);
    if (!hasKey) {
      showToast(window.t ? window.t("transcriber.token_missing_toast", {}, "⚠️ Укажите токен Gemini API в Настройках ➔ AI Транскрибатор") : "⚠️ Укажите токен Gemini API в Настройках ➔ AI Транскрибатор", 4000, card || hid);
      openHotspotSettings(null, "tab-transcriber");
    }
  } else {
    const captionStream = row.querySelector(".vfo-caption-stream");
    const captionBox = row.querySelector(".vfo-caption-box");
    if (captionStream) {
      captionStream._entries = [];
      captionStream.innerHTML = "";
      captionStream._lastCallKey = null;
      captionStream._lastCallId = null;
      captionStream._lastMsgTime = null;
    }
    if (captionStream) {
      captionStream.scrollTop = 0;
    }
    if (captionBox) {
      captionBox.scrollTop = 0;
      captionBox._isUserScrolled = false;
    }
    try {
      localStorage.setItem(getSlotTtsKey(hid, slot), "0");
    } catch (_) {}
    updateSlotTtsBadge(row, slot, false);
    if (window.ttsAudioQueueManager) {
      window.ttsAudioQueueManager.stopSlot(hid, slot);
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({
          type: "set_tts_slot",
          hotspot_id: hid,
          slot: slot,
          enabled: false
        }));
      } catch (_) {}
    }

    // Restore mutual-exclusion auto-muted other slot if it was muted by this transcription
    const otherSlot = slot === 1 ? 2 : 1;
    const autoMuteKey = `proxdmr_transcribe_automuted_${hid}_ts${otherSlot}`;
    let wasAutoMuted = false;
    try {
      wasAutoMuted = sessionStorage.getItem(autoMuteKey) === "1";
      sessionStorage.removeItem(autoMuteKey);
    } catch (_) {}
    if (wasAutoMuted) {
      setHotspotMute(hid, otherSlot, false);
    }

    // Synchronize TTS Solo mode (restores all channels muted by Solo mode)
    syncTtsSoloMode();

    const isSingleTrOff = _isSingleChannelTranscribeContext(row || card || hid);
    showToast(
      isSingleTrOff
        ? (window.t ? window.t("transcriber.single_off", {}, "✕ Режим транскрибации выключен") : "✕ Режим транскрибации выключен")
        : (window.t ? window.t("transcriber.ts_off", { slot }, `✕ Режим транскрибации TS${slot} выключен`) : `✕ Режим транскрибации TS${slot} выключен`),
      2000,
      card || hid
    );
  }

  if (card) {
    updateCardTranscribeLayout(card);
  }
}

function getMaximizedKey(hid) {
  return `proxdmr_max_transcribe_${resolveHotspotId(hid)}`;
}

function alignTranscribeCardHeight(card) {
  // Pure CSS deterministic layout: heights are invariant across all modes
}

function _notifyToolbarTranscribeIndicators() {
  if (typeof window !== "undefined" && typeof window.refreshToolbarProcessIndicators === "function") {
    window.refreshToolbarProcessIndicators();
  }
}

function updateCardTranscribeLayout(card) {
  if (!card) return;
  if (card.classList.contains("card-net-allstar")) {
    const vfoAllStar = card.querySelector(".vfo-allstar-row");
    if (vfoAllStar && typeof vfoAllStar.setAslTextView === "function") {
      const isTranscribeActive = vfoAllStar.classList.contains("has-transcribe");
      vfoAllStar.setAslTextView(isTranscribeActive);
    }
    _notifyToolbarTranscribeIndicators();
    return;
  }
  if (card.classList.contains("card-net-ysf")) {
    card.classList.remove(
      "has-transcribe-mode",
      "transcribe-ts1-only",
      "transcribe-ts2-only",
      "transcribe-both",
      "has-maximized-vfo",
      "card-transcribe-maximized"
    );
    const ts1RowYsf = card.querySelector(".vfo-ts1-row");
    if (ts1RowYsf) {
      ts1RowYsf.classList.remove("has-transcribe", "is-maximized", "vfo-hidden-by-max");
      ts1RowYsf.style.removeProperty("height");
      ts1RowYsf.style.removeProperty("min-height");
      ts1RowYsf.style.removeProperty("max-height");
    }
    const vfoYsf = card.querySelector(".vfo-ysf-row");
    if (vfoYsf && typeof vfoYsf.setYsfTextView === "function") {
      const isTranscribeActive = vfoYsf.classList.contains("has-transcribe");
      vfoYsf.setYsfTextView(isTranscribeActive);
    }
    _notifyToolbarTranscribeIndicators();
    return;
  }
  const ts1Row = card.querySelector(".vfo-ts1-row");
  const ts2Row = card.querySelector(".vfo-ts2-row");
  if (!ts1Row || !ts2Row) return;

  const ts1Active = ts1Row.classList.contains("has-transcribe");
  const ts2Active = ts2Row.classList.contains("has-transcribe");

  // State 0: Neither slot has TXT active -> restore standard un-transcribed dual-watch mode (106px each)
  if (!ts1Active && !ts2Active) {
    card.classList.remove(
      "has-transcribe-mode",
      "transcribe-ts1-only",
      "transcribe-ts2-only",
      "transcribe-both",
      "has-maximized-vfo",
      "card-transcribe-maximized"
    );
    ts1Row.classList.remove("is-maximized", "vfo-hidden-by-max");
    ts2Row.classList.remove("is-maximized", "vfo-hidden-by-max");

    [ts1Row, ts2Row].forEach(row => {
      row.style.removeProperty("height");
      row.style.removeProperty("min-height");
      row.style.removeProperty("max-height");
      row.style.removeProperty("display");
      const box = row.querySelector(".vfo-caption-box");
      if (box) {
        box.style.removeProperty("height");
        box.style.removeProperty("min-height");
        box.style.removeProperty("max-height");
        box.style.removeProperty("display");
      }
    });

    _notifyToolbarTranscribeIndicators();
    return;
  }

  // Active transcribe mode: single slot expands, other is hidden
  card.classList.add("has-transcribe-mode");
  const cid = resolveHotspotId(card.dataset.hotspotId || window.activeHotspotId);
  const savedMaxSlot = localStorage.getItem(getMaximizedKey(cid));

  if (ts1Active) {
    const isMax = ts1Row.classList.contains("is-maximized") ||
                  card.classList.contains("card-transcribe-maximized") ||
                  (savedMaxSlot === "1");
    card.classList.remove("transcribe-ts2-only", "transcribe-both");
    card.classList.add("transcribe-ts1-only");
    card.classList.toggle("has-maximized-vfo", isMax);
    card.classList.toggle("card-transcribe-maximized", isMax);
    ts1Row.classList.toggle("is-maximized", isMax);
    ts1Row.classList.remove("vfo-hidden-by-max");
    ts2Row.classList.remove("is-maximized");
    ts2Row.classList.add("vfo-hidden-by-max");
  } else if (ts2Active) {
    const isMax = ts2Row.classList.contains("is-maximized") ||
                  card.classList.contains("card-transcribe-maximized") ||
                  (savedMaxSlot === "2");
    card.classList.remove("transcribe-ts1-only", "transcribe-both");
    card.classList.add("transcribe-ts2-only");
    card.classList.toggle("has-maximized-vfo", isMax);
    card.classList.toggle("card-transcribe-maximized", isMax);
    ts2Row.classList.toggle("is-maximized", isMax);
    ts2Row.classList.remove("vfo-hidden-by-max");
    ts1Row.classList.remove("is-maximized");
    ts1Row.classList.add("vfo-hidden-by-max");
  }

  // Clear inline styles so CSS deterministic classes govern layout
  [ts1Row, ts2Row].forEach(row => {
    row.style.removeProperty("height");
    row.style.removeProperty("min-height");
    row.style.removeProperty("max-height");
    row.style.removeProperty("display");
    const box = row.querySelector(".vfo-caption-box");
    if (box) {
      box.style.removeProperty("height");
      box.style.removeProperty("min-height");
      box.style.removeProperty("max-height");
      box.style.removeProperty("display");
    }
  });
  _notifyToolbarTranscribeIndicators();
}

function setSlotMaximized(row, slot, isMax, savePref = true) {
  if (!row) return;
  const card = row.closest(".radio-container");
  if (!card) return;
  if (card.classList.contains("card-net-allstar") || card.classList.contains("card-net-ysf") || card.classList.contains("card-net-m17")) return;
  const cid = resolveHotspotId(card.dataset.hotspotId || window.activeHotspotId);

  row.classList.toggle("is-maximized", Boolean(isMax));
  card.classList.toggle("has-maximized-vfo", Boolean(isMax));
  card.classList.toggle("card-transcribe-maximized", Boolean(isMax));

  if (isMax) {
    if (typeof pushNavState === "function") pushNavState("zoom", `ts${slot}`);
    if (savePref) {
      localStorage.setItem(getMaximizedKey(cid), slot.toString());
    }
  } else {
    if (savePref) {
      const saved = localStorage.getItem(getMaximizedKey(cid));
      if (saved === slot.toString()) {
        localStorage.removeItem(getMaximizedKey(cid));
      }
    }
  }

  updateCardTranscribeLayout(card);

  const captionBox = row.querySelector(".vfo-caption-box");
  const captionStream = row.querySelector(".vfo-caption-stream");
  if (captionStream && captionBox) {
    requestAnimationFrame(() => {
      if (!captionBox._isUserScrolled) {
        captionStream.scrollTop = captionStream.scrollHeight;
        captionBox.scrollTop = captionBox.scrollHeight;
      }
    });
  }
}

// ── Font Size & Caption Box Sizing Subsystem ──
const LS_CAPTION_FONT_SIZE_KEY = "proxdmr_caption_font_size";
const MIN_CAPTION_FONT_SIZE = 8;
const MAX_CAPTION_FONT_SIZE = 19;
const DEFAULT_CAPTION_FONT_SIZE = 11;

function getCaptionFontSize() {
  try {
    const saved = localStorage.getItem(LS_CAPTION_FONT_SIZE_KEY);
    if (saved) {
      const parsed = parseInt(saved, 10);
      if (!isNaN(parsed) && parsed >= MIN_CAPTION_FONT_SIZE && parsed <= MAX_CAPTION_FONT_SIZE) {
        return parsed;
      }
    }
  } catch (_) {}
  return DEFAULT_CAPTION_FONT_SIZE;
}

function setCaptionFontSize(size, showNotification = true) {
  const clamped = Math.max(MIN_CAPTION_FONT_SIZE, Math.min(MAX_CAPTION_FONT_SIZE, Math.round(size)));
  document.documentElement.style.setProperty("--caption-font-size", `${clamped}px`);
  try {
    localStorage.setItem(LS_CAPTION_FONT_SIZE_KEY, clamped.toString());
  } catch (_) {}
  updateCaptionFontValDisplays(clamped);
  if (showNotification && typeof showToast === "function") {
    showToast(window.t ? window.t("transcriber.font_size_toast", { size: clamped }, `Шрифт: ${clamped}px`) : `Шрифт: ${clamped}px`, 1200);
  }
}

function changeCaptionFontSize(delta) {
  const cur = getCaptionFontSize();
  setCaptionFontSize(cur + delta, true);
}

function updateCaptionFontValDisplays(size) {
  const cur = size || getCaptionFontSize();
  document.querySelectorAll(".caption-font-val").forEach(el => {
    el.textContent = cur;
  });
}

function ensureCaptionFontControls(captionBox) {
  if (!captionBox || captionBox.querySelector(".caption-font-ctrl")) return;
  const ctrl = document.createElement("div");
  ctrl.className = "caption-font-ctrl";
  ctrl.setAttribute("role", "toolbar");
  const ariaLbl = window.t ? window.t("transcriber.font_size_aria", {}, "Размер шрифта") : "Размер шрифта";
  const downTitle = window.t ? window.t("transcriber.font_down_title", {}, "Уменьшить шрифт (A−)") : "Уменьшить шрифт (A−)";
  const resetTitle = window.t ? window.t("transcriber.font_reset_title", {}, "Сбросить шрифт (11px)") : "Сбросить шрифт (11px)";
  const upTitle = window.t ? window.t("transcriber.font_up_title", {}, "Увеличить шрифт (A+)") : "Увеличить шрифт (A+)";
  ctrl.setAttribute("aria-label", ariaLbl);
  ctrl.setAttribute("data-i18n-aria-label", "transcriber.font_size_aria");
  ctrl.innerHTML = `
    <button type="button" class="btn-caption-font-down" title="${downTitle}" data-i18n-title="transcriber.font_down_title">A−</button>
    <span class="caption-font-val" title="${resetTitle}" data-i18n-title="transcriber.font_reset_title">${getCaptionFontSize()}</span>
    <button type="button" class="btn-caption-font-up" title="${upTitle}" data-i18n-title="transcriber.font_up_title">A+</button>
  `;

  let activeTimer = null;
  const activateCtrl = () => {
    ctrl.classList.add("is-active");
    clearTimeout(activeTimer);
    activeTimer = setTimeout(() => ctrl.classList.remove("is-active"), 1500);
  };

  ctrl.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    activateCtrl();
  });
  ctrl.addEventListener("mousedown", e => e.stopPropagation());
  ctrl.addEventListener("touchstart", (e) => {
    e.stopPropagation();
    activateCtrl();
  }, { passive: true });
  ctrl.addEventListener("click", e => e.stopPropagation());

  const btnDown = ctrl.querySelector(".btn-caption-font-down");
  const btnUp = ctrl.querySelector(".btn-caption-font-up");
  const valSpan = ctrl.querySelector(".caption-font-val");

  btnDown.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    changeCaptionFontSize(-1);
  });

  btnUp.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    changeCaptionFontSize(1);
  });

  valSpan.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setCaptionFontSize(DEFAULT_CAPTION_FONT_SIZE, true);
  });

  captionBox.appendChild(ctrl);
}

function setupCaptionBoxPinchZoom(captionBox) {
  if (!captionBox || captionBox._pinchZoomAttached) return;
  captionBox._pinchZoomAttached = true;

  let initialPinchDist = 0;
  let initialFontSize = 11;
  let isPinching = false;

  captionBox.addEventListener("touchstart", (e) => {
    if (e.touches && e.touches.length === 2) {
      isPinching = true;
      initialFontSize = getCaptionFontSize();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      initialPinchDist = Math.hypot(dx, dy);
    }
  }, { passive: true });

  captionBox.addEventListener("touchmove", (e) => {
    if (isPinching && e.touches && e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const currentDist = Math.hypot(dx, dy);
      const diff = currentDist - initialPinchDist;

      // Every 24px pinch delta changes font by 1px
      const fontDelta = Math.round(diff / 24);
      if (fontDelta !== 0) {
        const targetSize = Math.max(MIN_CAPTION_FONT_SIZE, Math.min(MAX_CAPTION_FONT_SIZE, initialFontSize + fontDelta));
        if (targetSize !== getCaptionFontSize()) {
          setCaptionFontSize(targetSize, false);
        }
      }
    }
  }, { passive: true });

  const endPinch = () => {
    if (isPinching) {
      isPinching = false;
      const finalSize = getCaptionFontSize();
      if (typeof showToast === "function") {
        showToast(window.t ? window.t("transcriber.font_size_toast", { size: finalSize }, `Шрифт: ${finalSize}px`) : `Шрифт: ${finalSize}px`, 1200);
      }
    }
  };

  captionBox.addEventListener("touchend", endPinch, { passive: true });
  captionBox.addEventListener("touchcancel", endPinch, { passive: true });

  // Desktop Ctrl + MouseWheel zoom
  captionBox.addEventListener("wheel", (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 1 : -1;
      changeCaptionFontSize(delta);
    }
  }, { passive: false });
}

function setupCaptionBoxLongPress(row, slot) {
  if (!row) return;
  const captionBox = row.querySelector(".vfo-caption-box");
  if (!captionBox) return;

  ensureCaptionFontControls(captionBox);
  setupCaptionBoxPinchZoom(captionBox);

  if (captionBox._longPressAttached) return;
  captionBox._longPressAttached = true;
  const isInCurtainFrame = row.classList.contains("vfo-allstar-row") || row.classList.contains("vfo-ysf-row");
  captionBox.title = isInCurtainFrame
    ? (window.t ? window.t("vfo.caption_box_title", {}, "AI Расшифровка речи") : "AI Расшифровка речи")
    : (window.t ? window.t("transcriber.caption_expand_hint", {}, "AI Расшифровка речи (длительное удержание для увеличения)") : "AI Расшифровка речи (длительное удержание для увеличения)");

  // Track scroll position to allow user reading history without forced autoscroll
  const captionStream = row.querySelector(".vfo-caption-stream");
  const onCaptionScroll = () => {
    const target = (captionStream && captionStream.scrollHeight > captionStream.clientHeight) ? captionStream : captionBox;
    const atBottom = target.scrollHeight - target.scrollTop - target.clientHeight <= 10;
    captionBox._isUserScrolled = !atBottom;
  };
  if (captionStream) {
    captionStream.addEventListener("scroll", onCaptionScroll, { passive: true });
    captionStream.addEventListener("wheel", () => setTimeout(onCaptionScroll, 50), { passive: true });
    captionStream.addEventListener("touchend", () => setTimeout(onCaptionScroll, 50), { passive: true });
  }
  captionBox.addEventListener("scroll", onCaptionScroll, { passive: true });
  captionBox.addEventListener("wheel", () => setTimeout(onCaptionScroll, 50), { passive: true });
  captionBox.addEventListener("touchend", () => setTimeout(onCaptionScroll, 50), { passive: true });

  let pressTimer = null;
  let startX = 0;
  let startY = 0;
  let isTriggered = false;

  const clearTimer = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
    captionBox.classList.remove("is-holding");
  };

  const startPress = (clientX, clientY) => {
    clearTimer();
    const curCard = row.closest(".radio-container");
    if (row.classList.contains("vfo-allstar-row") || row.classList.contains("vfo-ysf-row") ||
        (curCard && (curCard.classList.contains("card-net-allstar") || curCard.classList.contains("card-net-ysf") || curCard.classList.contains("card-net-m17")))) {
      return;
    }
    isTriggered = false;
    startX = clientX;
    startY = clientY;
    captionBox.classList.add("is-holding");

    pressTimer = setTimeout(() => {
      isTriggered = true;
      clearTimer();
      if (navigator.vibrate) {
        try { navigator.vibrate(60); } catch (_) {}
      }
      const card = row.closest(".radio-container");
      const isCurrentlyMax = row.classList.contains("is-maximized") ||
                            Boolean(card && card.classList.contains("card-transcribe-maximized"));
      const nextState = !isCurrentlyMax;
      setSlotMaximized(row, slot, nextState, true);
      if (nextState) {
        showToast(window.t ? window.t("transcriber.mode_expanded", { slot }, `Увеличенный режим транскрибации TS${slot}`) : `Увеличенный режим транскрибации TS${slot}`, 2000);
      } else {
        showToast(window.t ? window.t("transcriber.mode_standard", {}, "Стандартный режим TS1 / TS2") : "Стандартный режим TS1 / TS2", 1500);
      }
      row._suppressClickUntil = Date.now() + 500;
    }, 480);
  };

  captionBox.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (e.target && e.target.closest && e.target.closest(".caption-font-ctrl")) return;
    startPress(e.clientX, e.clientY);
  });

  captionBox.addEventListener("pointermove", (e) => {
    if (!pressTimer) return;
    const dx = Math.abs(e.clientX - startX);
    const dy = Math.abs(e.clientY - startY);
    if (dx > 14 || dy > 14) {
      clearTimer();
    }
  });

  captionBox.addEventListener("touchmove", (e) => {
    if (!pressTimer) return;
    if (e.touches && e.touches[0]) {
      const dx = Math.abs(e.touches[0].clientX - startX);
      const dy = Math.abs(e.touches[0].clientY - startY);
      if (dx > 14 || dy > 14) {
        clearTimer();
      }
    }
  }, { passive: true });

  const endPress = (e) => {
    if (isTriggered) {
      e.preventDefault();
      e.stopPropagation();
    }
    clearTimer();
  };

  captionBox.addEventListener("pointerup", endPress);
  captionBox.addEventListener("pointercancel", endPress);
  captionBox.addEventListener("pointerleave", endPress);

  captionBox.addEventListener("contextmenu", (e) => {
    if (isTriggered || pressTimer) {
      e.preventDefault();
      e.stopPropagation();
    }
  });

  captionBox.addEventListener("click", (e) => {
    if (isTriggered) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
}

// Auto-prune caption box entries older than 30 minutes every minute
setInterval(() => {
  const now = Date.now();
  const MAX_AGE_MS = 30 * 60 * 1000;
  document.querySelectorAll(".vfo-caption-stream").forEach(stream => {
    if (Array.isArray(stream._entries) && stream._entries.length > 0) {
      const initialLen = stream._entries.length;
      stream._entries = stream._entries.filter(e => (now - e.timestamp) <= MAX_AGE_MS);
      if (stream._entries.length !== initialLen) {
        if (stream._entries.length === 0) {
          stream.innerHTML = "";
        } else {
          stream.innerHTML = stream._entries
            .map(formatCaptionEntryHtml)
            .join("");
        }
      }
    }
  });
}, 60000);

function clearAllTranscribeLocalStorage() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (
        k.match(/^proxdmr_transcribe_.*_ts[12]$/) ||
        k === "proxdmr_transcribe_ts1" ||
        k === "proxdmr_transcribe_ts2" ||
        k.startsWith("proxdmr_max_transcribe_") ||
        k.startsWith("proxdmr_transcribe_automuted_")
      ) {
        localStorage.setItem(k, "0");
      }
      if (
        k !== "proxdmr_tts_solo_muted_slots" &&
        k !== "proxdmr_tts_model" &&
        k !== "proxdmr_tts_model_opts" &&
        (k.match(/^proxdmr_tts_.*_ts[12]$/) || k === "proxdmr_tts_ts1" || k === "proxdmr_tts_ts2" || k.startsWith("proxdmr_tts_"))
      ) {
        localStorage.setItem(k, "0");
      }
    }
  } catch (_) {}
}

function disableSlotTranscribe(row, slot, hid, silent = true, notifyWs = true) {
  if (!row) return;
  const cid = resolveHotspotId(hid);
  const key = getSlotTranscribeKey(cid, slot);
  const ttsKey = getSlotTtsKey(cid, slot);
  try {
    localStorage.setItem(key, "0");
    localStorage.setItem(ttsKey, "0");
  } catch (_) {}

  const wasActive = row.classList.contains("has-transcribe");
  row.classList.remove("has-transcribe");
  updateSlotLangBadge(row, slot, false);
  updateSlotTtsBadge(row, slot, false);
  if (window.ttsAudioQueueManager) {
    window.ttsAudioQueueManager.stopSlot(cid, slot);
  }

  // Restore mutual-exclusion auto-muted other slot if it was muted by this transcription
  const otherSlot = slot === 1 ? 2 : 1;
  const autoMuteKey = `proxdmr_transcribe_automuted_${cid}_ts${otherSlot}`;
  try {
    if (sessionStorage.getItem(autoMuteKey) === "1") {
      sessionStorage.removeItem(autoMuteKey);
      setHotspotMute(cid, otherSlot, false);
    }
  } catch (_) {}

  const langBadge = row.querySelector(".vfo-lang-badge");
  if (langBadge) {
    langBadge.classList.remove("has-ai-error", "ai-error-blink");
    if (langBadge._errorTimer) {
      clearTimeout(langBadge._errorTimer);
      langBadge._errorTimer = null;
    }
  }

  if (row.classList.contains("is-maximized")) {
    setSlotMaximized(row, slot, false, true);
  }
  const captionStream = row.querySelector(".vfo-caption-stream");
  const captionBox = row.querySelector(".vfo-caption-box");
  if (captionStream) {
    captionStream._entries = [];
    captionStream.innerHTML = "";
    captionStream._lastCallKey = null;
    captionStream._lastCallId = null;
    captionStream._lastMsgTime = null;
    captionStream.scrollTop = 0;
  }
  if (captionBox) {
    captionBox.scrollTop = 0;
    captionBox._isUserScrolled = false;
  }

  const ws = getWs();
  if (notifyWs && ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({
        type: "set_transcribe_slot",
        hotspot_id: cid,
        slot: slot,
        enabled: false
      }));
    } catch (_) {}
  }

  const card = row.closest(".radio-container");
  if (card) {
    updateCardTranscribeLayout(card);
  }

  syncTtsSoloMode();

  if (!silent && wasActive) {
    const isSingleDis = _isSingleChannelTranscribeContext(row || cid);
    showToast(
      isSingleDis
        ? (window.t ? window.t("transcriber.single_off", {}, "✕ Режим транскрибации выключен") : "✕ Режим транскрибации выключен")
        : (window.t ? window.t("transcriber.ts_off", { slot }, `✕ Режим транскрибации TS${slot} выключен`) : `✕ Режим транскрибации TS${slot} выключен`),
      1500
    );
  }
}

function disableHotspotTranscribe(hid, silent = true, notifyWs = true) {
  if (typeof closeTranscriberModelPicker === "function") {
    closeTranscriberModelPicker();
  }
  const cid = resolveHotspotId(hid);
  const card = document.querySelector(`.radio-container[data-hotspot-id="${cid}"]`);
  [1, 2].forEach(slot => {
    const row = card ? getCardVfoRow(card, slot) : null;
    if (row) {
      disableSlotTranscribe(row, slot, cid, silent, false);
    } else {
      try {
        localStorage.setItem(getSlotTranscribeKey(cid, slot), "0");
      } catch (_) {}
    }
  });

  const ws = getWs();
  if (notifyWs && ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({
        type: "disable_hotspot_transcribe",
        hotspot_id: cid
      }));
    } catch (_) {}
  }

  syncTtsSoloMode();
}

function disableAllTranscribe(silent = true, notifyWs = true) {
  if (typeof closeTranscriberModelPicker === "function") {
    closeTranscriberModelPicker();
  }
  if (typeof closeTxtQuickSettingsPopover === "function") {
    closeTxtQuickSettingsPopover();
  }
  if (typeof closeTtsQuickSettingsPopover === "function") {
    closeTtsQuickSettingsPopover();
  }
  if (window.ttsAudioQueueManager) {
    window.ttsAudioQueueManager.stopAll();
  }
  clearAllTranscribeLocalStorage();

  const cards = document.querySelectorAll(".radio-container");
  cards.forEach(card => {
    const hid = resolveHotspotId(card.dataset.hotspotId);
    [1, 2].forEach(slot => {
      const row = getCardVfoRow(card, slot);
      if (row) {
        disableSlotTranscribe(row, slot, hid, silent, false);
      }
    });
  });

  document.querySelectorAll(".vfo-row[data-slot]").forEach(row => {
    const slot = parseInt(row.dataset.slot, 10);
    const card = row.closest(".radio-container");
    const hid = resolveHotspotId(card ? card.dataset.hotspotId : window.activeHotspotId);
    disableSlotTranscribe(row, slot, hid, silent, false);
  });

  const ws = getWs();
  if (notifyWs && ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({
        type: "disable_all_transcribe_slots"
      }));
    } catch (_) {}
  }

  syncTtsSoloMode();
  if (!silent) {
    showToast(window.t ? window.t("transcriber.all_off", {}, "✕ Все распознаватели текста выключены") : "✕ Все распознаватели текста выключены", 2000);
  }
}

function disableAllTts(silent = true, notifyWs = true) {
  if (typeof closeTtsQuickSettingsPopover === "function") {
    closeTtsQuickSettingsPopover();
  }
  if (window.ttsAudioQueueManager) {
    window.ttsAudioQueueManager.stopAll();
  }
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k !== "proxdmr_tts_solo_muted_slots" && k !== "proxdmr_tts_model" && k !== "proxdmr_tts_model_opts" && k.startsWith("proxdmr_tts_")) {
        localStorage.removeItem(k);
      }
    }
  } catch (_) {}

  const cards = document.querySelectorAll(".radio-container");
  cards.forEach(card => {
    const hid = resolveHotspotId(card.dataset.hotspotId);
    [1, 2].forEach(slot => {
      try {
        localStorage.setItem(getSlotTtsKey(hid, slot), "0");
      } catch (_) {}
      const row = getCardVfoRow(card, slot);
      if (row) {
        updateSlotTtsBadge(row, slot, false);
      }
    });
  });

  document.querySelectorAll(".vfo-row[data-slot]").forEach(row => {
    const slot = parseInt(row.dataset.slot, 10);
    const card = row.closest(".radio-container");
    const cid = resolveHotspotId(card ? card.dataset.hotspotId : window.activeHotspotId);
    try {
      localStorage.setItem(getSlotTtsKey(cid, slot), "0");
    } catch (_) {}
    updateSlotTtsBadge(row, slot, false);
  });

  const ws = getWs();
  if (notifyWs && ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({
        type: "disable_all_tts_slots"
      }));
    } catch (_) {}
  }

  if (window._preTtsAudioModes) {
    try {
      Object.keys(window._preTtsAudioModes).forEach(h => {
        const m = window._preTtsAudioModes[h];
        try { localStorage.removeItem("proxdmr_pre_tts_ts_mode_" + h); } catch (_) {}
        if (m && typeof setHotspotTsAudioMode === "function") {
          setHotspotTsAudioMode(h, m, { fromTtsInternal: true });
        }
      });
    } catch (_) {}
    window._preTtsAudioModes = {};
  }

  syncTtsSoloMode();
  if (!silent) {
    showToast(window.t ? window.t("transcriber.all_tts_off", {}, "✕ Все каналы озвучки выключены") : "✕ Все каналы озвучки выключены", 2000);
  }
}

window.disableSlotTranscribe = disableSlotTranscribe;
window.disableHotspotTranscribe = disableHotspotTranscribe;
window.disableAllTranscribe = disableAllTranscribe;
window.disableAllTts = disableAllTts;

window.addEventListener("beforeunload", () => {
  try {
    disableAllTranscribe(true, true);
  } catch (_) {}
  try {
    disableAllTts(true, true);
  } catch (_) {}
  try {
    navigator.sendBeacon("/api/transcriber/disable_all");
  } catch (_) {}
});

window.addEventListener("pagehide", () => {
  try {
    disableAllTranscribe(true, true);
  } catch (_) {}
  try {
    disableAllTts(true, true);
  } catch (_) {}
  try {
    navigator.sendBeacon("/api/transcriber/disable_all");
  } catch (_) {}
});

function syncCardSlotTranscribeUI(card, hid) {
  if (!card) return;
  const cid = resolveHotspotId(hid || card.dataset.hotspotId);
  const isCardInTranscribeMode = card.classList.contains("has-transcribe-mode") ||
                                 Boolean(card.querySelector(".vfo-allstar-row.has-transcribe, .vfo-ysf-row.has-transcribe"));

  // When a card is first wired or not actively in transcribe mode, always start in standard view with TXT/TTS off
  if (!isCardInTranscribeMode) {
    try {
      localStorage.setItem(getSlotTranscribeKey(cid, 1), "0");
      localStorage.setItem(getSlotTranscribeKey(cid, 2), "0");
      localStorage.setItem(getSlotTtsKey(cid, 1), "0");
      localStorage.setItem(getSlotTtsKey(cid, 2), "0");
    } catch (_) {}
  } else {
    // Enforce single-slot mutual exclusion from saved preferences
    const ts1Active = isSlotTranscribeActive(cid, 1);
    const ts2Active = isSlotTranscribeActive(cid, 2);
    if (ts1Active && ts2Active) {
      try {
        localStorage.setItem(getSlotTranscribeKey(cid, 2), "0");
        localStorage.setItem(getSlotTtsKey(cid, 2), "0");
      } catch (_) {}
    }
  }

  [1, 2].forEach(slot => {
    const row = getCardVfoRow(card, slot);
    if (!row) return;
    const isActive = isCardInTranscribeMode ? isSlotTranscribeActive(cid, slot) : false;
    row.classList.toggle("has-transcribe", isActive);
    row.classList.remove("is-maximized");
    updateSlotLangBadge(row, slot, isActive);
    setupSlotTranscribeClick(row, slot);
    setupCaptionBoxLongPress(row, slot);

    setupSlotTtsClick(row, slot);
    updateSlotTtsBadge(row, slot, isCardInTranscribeMode ? isSlotTtsActive(cid, slot) : false);
    updateSlotPipelineVisibility(row, slot);
  });

  updateCardTranscribeLayout(card);
}

function syncAllTranscribeSlotsToServer() {
  const ws = getWs();
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const hotspots = (Array.isArray(window.currentHotspots) && window.currentHotspots.length) ? currentHotspots : [{ id: "default" }];
  hotspots.forEach(hs => {
    const hid = resolveHotspotId(hs.id);
    [1, 2].forEach(slot => {
      const isActive = isSlotTranscribeActive(hid, slot);
      if (isActive) {
        try {
          ws.send(JSON.stringify({
            type: "set_transcribe_slot",
            hotspot_id: hid,
            slot: slot,
            enabled: true
          }));
        } catch (_) {}
      }
      const isTtsActive = isSlotTtsActive(hid, slot);
      if (isTtsActive) {
        try {
          ws.send(JSON.stringify({
            type: "set_tts_slot",
            hotspot_id: hid,
            slot: slot,
            enabled: true
          }));
        } catch (_) {}
      }
    });
  });
}

function initSlotTranscribeState() {
  // Requirements: All text recognizers MUST be automatically disabled on program startup for all hotspots.
  clearAllTranscribeLocalStorage();
  disableAllTranscribe(true, true);
  disableAllTts(true, true);

  const cards = document.querySelectorAll(".radio-container");
  cards.forEach(card => {
    const hid = resolveHotspotId(card.dataset.hotspotId);
    [1, 2].forEach(slot => {
      const row = getCardVfoRow(card, slot);
      if (row) {
        row.classList.remove("has-transcribe");
        updateSlotLangBadge(row, slot, false);
        setupSlotTranscribeClick(row, slot);
        setupCaptionBoxLongPress(row, slot);

        updateSlotTtsBadge(row, slot, false);
        setupSlotTtsClick(row, slot);
      }
    });
  });

  if (typeof window !== "undefined") {
    window._initialTranscribeResetDone = true;
  }
  try {
    fetch("/api/transcriber/disable_all", { method: "POST" }).catch(() => {});
  } catch (_) {}
}

// ── Multi-Key Management Popover & Frame Controls ──
let activeApiKeysPopoverOverlay = null;

export function closeApiKeysManagerPopover() {
  if (activeApiKeysPopoverOverlay) {
    const overlay = activeApiKeysPopoverOverlay;
    activeApiKeysPopoverOverlay = null;
    overlay.classList.add("closing");
    setTimeout(() => {
      if (overlay.parentNode) {
        overlay.parentNode.removeChild(overlay);
      }
    }, 160);
  }
}

export function openApiKeysManagerPopover(engine, anchorBtn) {
  closeApiKeysManagerPopover();
  closeTxtQuickSettingsPopover();
  closeTtsQuickSettingsPopover();

  const eng = (engine || "gemini").toLowerCase().trim();
  const isGroq = eng === "groq";
  const s = window.transcriberSettings || {};

  const overlay = document.createElement("div");
  overlay.className = "tts-quick-settings-overlay apikeys-popover-overlay";
  overlay.style.zIndex = "10010";

  const popup = document.createElement("div");
  popup.className = "tts-quick-settings-popup apikeys-popover-popup";
  popup.style.width = "460px";
  popup.style.maxWidth = "calc(100vw - 20px)";
  popup.style.position = "fixed";
  popup.style.top = "50%";
  popup.style.left = "50%";
  popup.style.transform = "translate(-50%, -50%)";
  popup.style.zIndex = "10011";

  const t = window.t || ((k, _, def) => def);
  const titleText = isGroq
    ? t("transcriber.apikeys_groq_title", {}, "⚡ Ключи Groq Cloud API")
    : t("transcriber.apikeys_gemini_title", {}, "🔑 Ключи Google Gemini API");
  const consoleUrl = isGroq ? "https://console.groq.com/keys" : "https://aistudio.google.com/app/apikey";
  const consoleName = isGroq ? "Groq Console ↗" : "Google AI Studio ↗";

  // Header
  const header = document.createElement("div");
  header.className = "tts-quick-header";
  header.innerHTML = `
    <div class="tts-quick-title">
      <span class="tts-quick-icon">${isGroq ? "⚡" : "🔑"}</span>
      <span>${titleText.replace(/^[⚡🔑]\s*/, "")}</span>
    </div>
    <div style="display: flex; align-items: center; gap: 10px;">
      <a href="${consoleUrl}" target="_blank" rel="noopener noreferrer" class="apikeys-console-link">${consoleName}</a>
      <button type="button" class="tts-quick-close" aria-label="${t("buttons.close", {}, "Закрыть")}">&times;</button>
    </div>
  `;

  // Body
  const body = document.createElement("div");
  body.className = "tts-quick-body";
  body.style.padding = "12px 14px 10px";

  const hintText = document.createElement("div");
  hintText.style.fontSize = "0.78rem";
  hintText.style.color = "var(--text-muted, #8b949e)";
  hintText.style.marginBottom = "8px";
  hintText.style.lineHeight = "1.4";
  hintText.textContent = t("transcriber.apikeys_hint", {}, "Введите по одному ключу на строку. Первая строка — слот платного/основного ключа. Все последующие строки — бесплатный пул.");
  body.appendChild(hintText);

  // Editor container
  const editor = document.createElement("div");
  editor.id = "popApiKeysEditor";
  editor.className = "apikeys-popover-editor";
  editor.contentEditable = "true";
  editor.spellcheck = false;
  const phPaid = t("transcriber.apikeys_ph_paid", {}, "main/paid key");
  const phFree = t("transcriber.apikeys_ph_free", {}, "free pool");
  editor.dataset.placeholder = isGroq
    ? [`gsk_... (${phPaid})`, `gsk_... (${phFree})`, "gsk_..."].join("\n")
    : [`AIzaSy... (${phPaid})`, `AIzaSy... (${phFree})`, "AIzaSy..."].join("\n");

  // Mode checkboxes container
  const modeContainer = document.createElement("div");
  modeContainer.className = "apikeys-mode-options";

  // Checkbox 1: Use first key (paid)
  const rowFirst = document.createElement("label");
  rowFirst.className = "apikeys-mode-row";
  const chkUseFirst = document.createElement("input");
  chkUseFirst.type = "checkbox";
  chkUseFirst.id = "popChkUseFirstKey";
  const badgeFirst = document.createElement("span");
  badgeFirst.className = "apikeys-first-badge";
  const txtFirst = document.createElement("span");
  txtFirst.textContent = t("transcriber.apikeys_use_first", {}, "Использовать первый в списке ключ (платный)");
  rowFirst.appendChild(chkUseFirst);
  rowFirst.appendChild(badgeFirst);
  rowFirst.appendChild(txtFirst);

  // Checkbox 2: Use other keys (rotation)
  const rowOthers = document.createElement("label");
  rowOthers.className = "apikeys-mode-row";
  const chkUseOthers = document.createElement("input");
  chkUseOthers.type = "checkbox";
  chkUseOthers.id = "popChkUseOtherKeys";
  const txtOthers = document.createElement("span");
  txtOthers.textContent = t("transcriber.apikeys_use_others", {}, "Использовать все остальные ключи (перебор при лимитах)");
  rowOthers.appendChild(chkUseOthers);
  rowOthers.appendChild(txtOthers);

  modeContainer.appendChild(rowFirst);
  modeContainer.appendChild(rowOthers);

  // Initialize checkbox values from current settings
  const curFlags = getEngineKeyModeFlags(eng);
  chkUseFirst.checked = curFlags.useFirst;
  chkUseOthers.checked = curFlags.useOther;

  // Enforce mutex: cannot both be unchecked
  chkUseFirst.addEventListener("change", () => {
    if (!chkUseFirst.checked && !chkUseOthers.checked) {
      chkUseOthers.checked = true;
    }
    applyLineClasses();
    updateEditorState();
  });

  chkUseOthers.addEventListener("change", () => {
    if (!chkUseOthers.checked && !chkUseFirst.checked) {
      chkUseFirst.checked = true;
    }
    applyLineClasses();
    updateEditorState();
  });

  function applyLineClasses() {
    let firstKeyMarked = false;
    const children = Array.from(editor.children);
    children.forEach((child) => {
      if (child.tagName !== "DIV") return;
      child.classList.remove("apikeys-line-first", "apikeys-line-other");
      const txt = (child.textContent || "").trim();
      if (txt && !txt.startsWith("#") && !firstKeyMarked) {
        child.classList.add("apikeys-line-first");
        firstKeyMarked = true;
      } else {
        child.classList.add("apikeys-line-other");
      }
    });
    editor.classList.toggle("apikeys-skip-first", !chkUseFirst.checked);
    editor.classList.toggle("apikeys-skip-others", !chkUseOthers.checked);
  }

  function getKeysFromEditor() {
    if (editor.children && editor.children.length > 0) {
      const keys = [];
      for (let i = 0; i < editor.children.length; i++) {
        const parts = (editor.children[i].textContent || "").split(/\r?\n/);
        parts.forEach(p => {
          const trimmed = p.trim();
          if (trimmed && !trimmed.startsWith("#")) keys.push(trimmed);
        });
      }
      if (keys.length > 0) return keys;
    }
    const raw = editor.innerText || editor.textContent || "";
    return raw.split(/\r?\n/)
      .map(k => k.trim())
      .filter(k => k.length > 0 && !k.startsWith("#"));
  }

  function renderKeys(keysList) {
    editor.innerHTML = "";
    keysList.forEach(k => {
      const d = document.createElement("div");
      d.textContent = k;
      editor.appendChild(d);
    });
    applyLineClasses();
  }

  // Load existing keys
  const existingKeys = getEngineKeys(eng);
  renderKeys(existingKeys);

  // Intercept paste for strict line-by-line div structure
  editor.addEventListener("paste", (e) => {
    e.preventDefault();
    const clipText = (e.clipboardData || window.clipboardData).getData("text/plain") || "";
    const lines = clipText.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0 && !l.startsWith("#"));
    if (lines.length > 1 || editor.children.length === 0) {
      const current = getKeysFromEditor();
      const combined = current.concat(lines);
      renderKeys(combined);
    } else {
      document.execCommand("insertText", false, clipText);
      applyLineClasses();
    }
    updateEditorState();
  });

  body.appendChild(editor);
  body.appendChild(modeContainer);

  // Status text line
  const statusEl = document.createElement("div");
  statusEl.id = "popApiKeysStatus";
  statusEl.style.fontSize = "0.76rem";
  statusEl.style.minHeight = "20px";
  statusEl.style.marginTop = "8px";
  statusEl.style.lineHeight = "1.35";
  statusEl.style.color = "var(--text-muted, #8b949e)";
  body.appendChild(statusEl);

  let btnSave = null;

  function updateEditorState() {
    const currentKeys = getKeysFromEditor();
    const total = currentKeys.length;
    applyLineClasses();

    if (total === 0) {
      if (btnSave) btnSave.disabled = false;
      statusEl.style.color = "var(--text-muted, #8b949e)";
      statusEl.textContent = t("transcriber.apikeys_empty_hint", {}, "Список пуст. Вставьте хотя бы один ключ.");
      return;
    }

    const useFirst = chkUseFirst.checked;
    const useOther = chkUseOthers.checked;

    if (!useFirst && useOther && total === 1) {
      if (btnSave) btnSave.disabled = true;
      statusEl.style.color = "#f59e0b";
      statusEl.textContent = t(
        "transcriber.apikeys_warn_no_other_keys",
        {},
        "⚠️ Only 1 key in list — add keys starting on line 2 or enable the 1st key"
      );
      return;
    }

    if (btnSave) btnSave.disabled = false;
    statusEl.style.color = "var(--text-muted, #8b949e)";
    if (useFirst && !useOther) {
      statusEl.textContent = t(
        "transcriber.apikeys_status_first_only",
        { count: total },
        `Found keys: ${total} • Active: #1 only (paid, no rotation)`
      );
    } else if (!useFirst && useOther) {
      const activeCount = Math.max(0, total - 1);
      statusEl.textContent = t(
        "transcriber.apikeys_status_others_only",
        { count: total, active: activeCount },
        `Found keys: ${total} • Active: #2–${total} (${activeCount} rotating, #1 in reserve)`
      );
    } else {
      statusEl.textContent = t(
        "transcriber.apikeys_status_all",
        { count: total },
        `Found keys: ${total} • Active: all ${total} (rotating)`
      );
    }
  }

  editor.addEventListener("input", () => {
    applyLineClasses();
    updateEditorState();
  });

  // Footer action buttons
  const footer = document.createElement("div");
  footer.className = "apikeys-popover-footer";

  const btnTestText = t("transcriber.apikeys_btn_test", {}, "Проверить");
  const btnTest = document.createElement("button");
  btnTest.type = "button";
  btnTest.className = "btn-secondary";
  btnTest.style.fontSize = "0.8rem";
  btnTest.style.padding = "5px 12px";
  btnTest.style.display = "inline-flex";
  btnTest.style.alignItems = "center";
  btnTest.style.gap = "5px";
  btnTest.style.cursor = "pointer";
  btnTest.innerHTML = `<span>🔄</span><span>${btnTestText}</span>`;

  const rightBtns = document.createElement("div");
  rightBtns.style.display = "flex";
  rightBtns.style.gap = "6px";

  const btnCancel = document.createElement("button");
  btnCancel.type = "button";
  btnCancel.className = "btn-secondary";
  btnCancel.style.fontSize = "0.8rem";
  btnCancel.style.padding = "5px 12px";
  btnCancel.style.cursor = "pointer";
  btnCancel.textContent = t("buttons.cancel", {}, "Отмена");

  btnSave = document.createElement("button");
  btnSave.type = "button";
  btnSave.className = "btn-primary btn-tts-quick-save";
  btnSave.style.fontSize = "0.8rem";
  btnSave.style.padding = "5px 16px";
  btnSave.style.cursor = "pointer";
  btnSave.textContent = t("buttons.save", {}, "Сохранить");

  updateEditorState();

  rightBtns.appendChild(btnCancel);
  rightBtns.appendChild(btnSave);
  footer.appendChild(btnTest);
  footer.appendChild(rightBtns);

  popup.appendChild(header);
  popup.appendChild(body);
  popup.appendChild(footer);
  overlay.appendChild(popup);
  document.body.appendChild(overlay);
  activeApiKeysPopoverOverlay = overlay;

  // Close handlers
  const closeBtn = header.querySelector(".tts-quick-close");
  if (closeBtn) closeBtn.addEventListener("click", closeApiKeysManagerPopover);
  btnCancel.addEventListener("click", closeApiKeysManagerPopover);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeApiKeysManagerPopover();
  });

  // Test button handler
  btnTest.addEventListener("click", async () => {
    const keysToTest = getKeysFromEditor();
    if (!keysToTest || keysToTest.length === 0) {
      statusEl.style.color = "#ef4444";
      statusEl.textContent = t("transcriber.apikeys_err_empty_test", {}, "❌ Введите хотя бы один ключ для проверки");
      return;
    }

    const testingText = t("updates.checking", {}, "Проверка...");
    btnTest.disabled = true;
    btnTest.innerHTML = `<span>⏳</span><span>${testingText}</span>`;
    statusEl.style.color = "var(--text-muted)";
    statusEl.textContent = t("transcriber.apikeys_testing_count", { count: keysToTest.length }, `Проверка ${keysToTest.length} ключей...`);

    try {
      const resp = await fetch("/api/transcriber/test-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine: eng,
          keys: keysToTest
        })
      });
      const data = await resp.json();
      if (data && data.status === "ok" && Array.isArray(data.results)) {
        editor.innerHTML = "";
        let validCount = 0;
        let invalidCount = 0;
        let rateLimitCount = 0;

        data.results.forEach(item => {
          const lineDiv = document.createElement("div");
          lineDiv.textContent = item.key;
          const code = item.http_code;
          if (item.valid) {
            validCount++;
            lineDiv.className = "key-valid";
            lineDiv.title = t("transcriber.apikeys_key_valid", {}, "OK: Ключ действителен (200)");
          } else if (code === 429) {
            rateLimitCount++;
            lineDiv.className = "key-ratelimit";
            lineDiv.title = item.error
              ? `429 Rate Limit: ${item.error}`
              : t("transcriber.apikeys_429_title", {}, "429: Rate limit exceeded");
          } else {
            invalidCount++;
            lineDiv.className = "key-invalid";
            lineDiv.title = item.error ? `${t("common.error", {}, "Error")}: ${item.error}` : t("transcriber.apikeys_key_invalid", {}, "Invalid");
          }
          editor.appendChild(lineDiv);
        });

        applyLineClasses();

        if (invalidCount === 0 && rateLimitCount === 0) {
          statusEl.style.color = "#22c55e";
          statusEl.textContent = t("transcriber.apikeys_all_valid", { count: validCount }, `✅ All keys (${validCount}) verified and working!`);
        } else if (rateLimitCount > 0 && invalidCount === 0) {
          statusEl.style.color = "#fbbf24";
          statusEl.textContent = t(
            "transcriber.apikeys_rate_limited_summary",
            { valid: validCount, limited: rateLimitCount },
            `⚠️ Available: ${validCount}, temporarily rate-limited (429): ${rateLimitCount} (auto-rotation will be used).`
          );
        } else {
          statusEl.style.color = "#ef4444";
          statusEl.textContent = t("transcriber.apikeys_partial_valid", { valid: validCount, invalid: invalidCount + rateLimitCount }, `⚠️ ${validCount} активных, ${invalidCount + rateLimitCount} с ошибками или лимитом.`);
        }
      } else {
        statusEl.style.color = "#ef4444";
        statusEl.textContent = t("transcriber.apikeys_err_server_test", {}, "Ошибка при проверке ключей на сервере");
      }
    } catch (err) {
      statusEl.style.color = "#ef4444";
      statusEl.textContent = `${t("bmtg_static.net_error", {}, "Сетевая ошибка")}: ${err.message || err}`;
    } finally {
      btnTest.disabled = false;
      btnTest.innerHTML = `<span>🔄</span><span>${btnTestText}</span>`;
    }
  });

  // Save button handler
  btnSave.addEventListener("click", async () => {
    const finalKeys = getKeysFromEditor();
    const useFirst = Boolean(chkUseFirst.checked);
    const useOther = Boolean(chkUseOthers.checked);

    btnSave.disabled = true;
    btnSave.textContent = t("transcriber.apikeys_saving", {}, "Сохранение...");

    if (!window.transcriberSettings) window.transcriberSettings = {};
    if (!window.transcriberKeysCache) window.transcriberKeysCache = {};

    if (isGroq) {
      window.transcriberSettings.groq_api_keys = finalKeys;
      window.transcriberSettings.groq_api_key = finalKeys[0] || "";
      window.transcriberSettings.groq_use_first_key = useFirst;
      window.transcriberSettings.groq_use_other_keys = useOther;
      window.transcriberSettings.groq_use_first_key_only = Boolean(useFirst && !useOther);
      window.transcriberKeysCache.groq = finalKeys[0] || "";
      try {
        if (finalKeys[0]) localStorage.setItem("proxdmr_key_groq", finalKeys[0]);
        else localStorage.removeItem("proxdmr_key_groq");
      } catch (_) {}
    } else {
      window.transcriberSettings.api_keys = finalKeys;
      window.transcriberSettings.api_key = finalKeys[0] || "";
      window.transcriberSettings.gemini_use_first_key = useFirst;
      window.transcriberSettings.gemini_use_other_keys = useOther;
      window.transcriberSettings.gemini_use_first_key_only = Boolean(useFirst && !useOther);
      window.transcriberKeysCache.gemini = finalKeys[0] || "";
      try {
        if (finalKeys[0]) localStorage.setItem("proxdmr_key_gemini", finalKeys[0]);
        else localStorage.removeItem("proxdmr_key_gemini");
      } catch (_) {}
    }

    const gemFlagsNow = getEngineKeyModeFlags("gemini");
    const groqFlagsNow = getEngineKeyModeFlags("groq");
    let savedOk = false;

    try {
      const payload = {
        api_key: window.transcriberSettings.api_key || "",
        api_keys: window.transcriberSettings.api_keys || [],
        gemini_use_first_key: isGroq ? gemFlagsNow.useFirst : useFirst,
        gemini_use_other_keys: isGroq ? gemFlagsNow.useOther : useOther,
        gemini_use_first_key_only: Boolean(isGroq ? (gemFlagsNow.useFirst && !gemFlagsNow.useOther) : (useFirst && !useOther)),
        groq_api_key: window.transcriberSettings.groq_api_key || "",
        groq_api_keys: window.transcriberSettings.groq_api_keys || [],
        groq_use_first_key: isGroq ? useFirst : groqFlagsNow.useFirst,
        groq_use_other_keys: isGroq ? useOther : groqFlagsNow.useOther,
        groq_use_first_key_only: Boolean(isGroq ? (useFirst && !useOther) : (groqFlagsNow.useFirst && !groqFlagsNow.useOther))
      };
      const resp = await fetch("/api/transcriber/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const resJson = await resp.json().catch(() => null);
      if (resp.ok && resJson && resJson.status === "ok") {
        savedOk = true;
        if (resJson.settings) {
          window.transcriberSettings = Object.assign({}, window.transcriberSettings, resJson.settings);
        }
      }
    } catch (err) {
      console.warn("[TRANSCRIBER] Failed to save keys to server:", err);
    }

    if (!savedOk) {
      btnSave.disabled = false;
      btnSave.textContent = t("buttons.save", {}, "Сохранить");
      statusEl.style.color = "#ef4444";
      statusEl.textContent = t("transcriber.settings_save_err", {}, "⚠️ Ошибка сохранения настроек на сервере");
      return;
    }

    const optRecEng = document.getElementById("optTranscriberEngine");
    const optTransEng = document.getElementById("optTranslationEngine");
    const optTtsEng = document.getElementById("optTtsEngine");
    if (typeof updateRecApiKeyUI === "function") updateRecApiKeyUI(optRecEng ? optRecEng.value : "gemini");
    if (typeof updateTransApiKeyUI === "function") updateTransApiKeyUI(optTransEng ? optTransEng.value : "gemini");
    if (typeof updateTtsApiKeyUI === "function") updateTtsApiKeyUI(optTtsEng ? optTtsEng.value : "gemini");

    if (typeof showToast === "function") {
      const engLabel = isGroq ? "Groq" : "Gemini";
      showToast(t("transcriber.apikeys_saved_toast", { engine: engLabel, count: finalKeys.length }, `Ключи ${engLabel} сохранены (${finalKeys.length})`), 2500);
    }
    closeApiKeysManagerPopover();
  });
}

let _rumbleStatusPollTimer = null;

function refreshRumbleAsrStatusUI() {
  const statusEl = document.getElementById("rumbleAsrStatusText");
  const dlBtn = document.getElementById("btnDownloadRumbleModel");
  const t = window.t || ((k, _, def) => def);
  if (!statusEl) return;

  if (dlBtn && !dlBtn._wiredRumbleDl) {
    dlBtn._wiredRumbleDl = true;
    dlBtn.addEventListener("click", async () => {
      dlBtn.disabled = true;
      statusEl.textContent = t("transcriber.rumble_status_downloading", {}, "⏳ Скачивание модели Rumble-2-Flash с Hugging Face...");
      try {
        const resp = await fetch("/api/transcriber/rumble/download", { method: "POST" });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || data.status === "error") {
          statusEl.textContent = "❌ " + (data.message || "Download error");
          dlBtn.disabled = false;
          return;
        }
        refreshRumbleAsrStatusUI();
      } catch (err) {
        statusEl.textContent = "❌ " + String(err);
        dlBtn.disabled = false;
      }
    });
  }

  fetch("/api/transcriber/rumble/status")
    .then(r => r.json())
    .then(data => {
      const info = data && data.rumble;
      if (!info) return;
      const dl = info.download || {};
      if (dl.active) {
        statusEl.textContent = t("transcriber.rumble_status_downloading", {}, "⏳ Скачивание модели Rumble-2-Flash с Hugging Face...");
        if (dlBtn) { dlBtn.style.display = "none"; dlBtn.disabled = true; }
        clearTimeout(_rumbleStatusPollTimer);
        _rumbleStatusPollTimer = setTimeout(() => {
          const sub = document.getElementById("subBlockRumbleRec");
          if (sub && sub.style.display !== "none") refreshRumbleAsrStatusUI();
        }, 3000);
      } else if (info.installed) {
        const sizeLabel = info.size_mb ? ` (${info.size_mb} MB)` : "";
        statusEl.textContent = info.loaded
          ? (t("transcriber.rumble_status_loaded", {}, "✅ Модель загружена в ОЗУ и готова") + sizeLabel)
          : (t("transcriber.rumble_status_ready", {}, "✅ Модель установлена и готова к работе") + sizeLabel);
        if (dlBtn) { dlBtn.style.display = "none"; dlBtn.disabled = false; }
      } else if (dl.status === "failed" && dl.error) {
        statusEl.textContent = "❌ " + dl.error;
        if (dlBtn) { dlBtn.style.display = "inline-flex"; dlBtn.disabled = false; }
      } else {
        statusEl.textContent = t("transcriber.rumble_status_missing", {}, "⏳ Модель не скачана (~970 МБ). Нажмите «Скачать» или она загрузится автоматически при первом запуске.");
        if (dlBtn) { dlBtn.style.display = "inline-flex"; dlBtn.disabled = false; }
      }
    })
    .catch(() => {});
}

function updateRecApiKeyUI(engine) {
  const lbl = document.getElementById("lblTranscriberRecApiKey");
  const btn = document.getElementById("btnManageRecApiKeys");
  const btnText = document.getElementById("btnManageRecApiKeysText");
  const btnIcon = document.getElementById("btnManageRecApiKeysIcon");
  const link = document.getElementById("linkTranscriberRecApiKey");
  const hint = document.getElementById("hintTranscriberRecApiKey");
  const gRecKey = document.getElementById("groupRecApiKey");
  const subGemini = document.getElementById("subBlockGeminiRec");
  const subRumble = document.getElementById("subBlockRumbleRec");
  if (!btn) return;

  const eng = (engine || "gemini").toLowerCase().trim();
  if (subGemini) {
    subGemini.style.display = (eng === "gemini") ? "block" : "none";
  }
  if (subRumble) {
    subRumble.style.display = (eng === "rumble") ? "block" : "none";
  }
  if (eng === "rumble") {
    if (gRecKey) gRecKey.style.display = "none";
    refreshRumbleAsrStatusUI();
    return;
  }
  if (gRecKey) gRecKey.style.display = "block";

  const t = window.t || ((k, _, def) => def);
  const keys = getEngineKeys(eng);

  const badge = formatKeyButtonBadge(eng, eng === "groq" ? "Groq API" : "Gemini API");
  if (eng === "gemini") {
    if (lbl) lbl.textContent = t("transcriber.rec_key_gemini_lbl", {}, "🔑 Ключ Gemini API:");
    if (btnIcon) btnIcon.textContent = "🔑";
    if (btnText) btnText.textContent = badge;
    if (link) {
      link.href = "https://aistudio.google.com/app/apikey";
      link.textContent = "Google AI Studio ↗";
    }
    if (hint) hint.textContent = t("transcriber.rec_key_gemini_hint", {}, "Бесплатный ключ от Google AI Studio (aistudio.google.com). Нажмите для добавления и проверки.");
  } else if (eng === "groq") {
    if (lbl) lbl.textContent = t("transcriber.rec_key_groq_lbl", {}, "⚡ Ключи Groq Cloud API (для Whisper):");
    if (btnIcon) btnIcon.textContent = "⚡";
    if (btnText) btnText.textContent = badge;
    if (link) {
      link.href = "https://console.groq.com/keys";
      link.textContent = t("transcriber.get_api_key_btn", {}, "🔑 Получить ключ ↗");
    }
    if (hint) hint.textContent = t("transcriber.rec_key_groq_hint", {}, "Бесплатный ключ на console.groq.com (до 2000 запросов/день). Нажмите для добавления и проверки.");
  }
}

function updateTransApiKeyUI(engine) {
  const lbl = document.getElementById("lblTranscriberTransApiKey");
  const btn = document.getElementById("btnManageTransApiKeys");
  const btnText = document.getElementById("btnManageTransApiKeysText");
  const btnIcon = document.getElementById("btnManageTransApiKeysIcon");
  const link = document.getElementById("linkTranscriberTransApiKey");
  const hint = document.getElementById("hintTranscriberTransApiKey");
  const gKey = document.getElementById("groupTransApiKey");
  if (!btn) return;

  const eng = (engine || "gemini").toLowerCase().trim();
  if (eng === "qwen") {
    if (gKey) gKey.style.display = "none";
    return;
  }
  const optNoTrEl = document.getElementById("optTranscriberNoTranslate");
  const isNoTr = optNoTrEl && optNoTrEl.checked;
  if (gKey && !isNoTr) gKey.style.display = "block";

  const t = window.t || ((k, _, def) => def);
  const keys = getEngineKeys(eng);

  const badge = formatKeyButtonBadge(eng, eng === "groq" ? "Groq API" : "Gemini API");
  if (eng === "gemini") {
    if (lbl) lbl.textContent = t("transcriber.trans_key_gemini_lbl", {}, "🔑 Ключи Gemini API (для перевода):");
    if (btnIcon) btnIcon.textContent = "🔑";
    if (btnText) btnText.textContent = badge;
    if (link) {
      link.href = "https://aistudio.google.com/app/apikey";
      link.textContent = "Google AI Studio ↗";
    }
    if (hint) hint.textContent = t("transcriber.trans_key_gemini_hint", {}, "Используется для перевода текста через Gemini. Нажмите для добавления и проверки.");
  } else if (eng === "groq") {
    if (lbl) lbl.textContent = t("transcriber.trans_key_groq_lbl", {}, "⚡ Ключи Groq Cloud API (для перевода Llama 3.3):");
    if (btnIcon) btnIcon.textContent = "⚡";
    if (btnText) btnText.textContent = badge;
    if (link) {
      link.href = "https://console.groq.com/keys";
      link.textContent = t("transcriber.get_api_key_btn", {}, "🔑 Получить ключ ↗");
    }
    if (hint) hint.textContent = t("transcriber.trans_key_groq_hint", {}, "Используется для сверхбыстрого перевода через модель Llama 3.3 70B. Нажмите для добавления и проверки.");
  }
}

export function updateTtsApiKeyUI(engine) {
  const lbl = document.getElementById("lblTranscriberTtsApiKey");
  const btn = document.getElementById("btnManageTtsApiKeys");
  const btnText = document.getElementById("btnManageTtsApiKeysText");
  const btnIcon = document.getElementById("btnManageTtsApiKeysIcon");
  const link = document.getElementById("linkTranscriberTtsApiKey");
  const hint = document.getElementById("hintTranscriberTtsApiKey");
  const gKey = document.getElementById("groupTtsApiKey");
  if (!btn || !gKey) return;

  const eng = (engine || "gemini").toLowerCase().trim();
  if (eng !== "gemini" && eng !== "groq") {
    gKey.style.display = "none";
    return;
  }
  gKey.style.display = "block";

  const t = window.t || ((k, _, def) => def);
  const badge = formatKeyButtonBadge(eng, eng === "groq" ? "Groq API" : "Gemini API");

  if (eng === "gemini") {
    if (lbl) lbl.textContent = t("transcriber.tts_key_gemini_lbl", {}, "🔑 Ключи Gemini API (для синтеза речи):");
    if (btnIcon) btnIcon.textContent = "🔑";
    if (btnText) btnText.textContent = badge;
    if (link) {
      link.href = "https://aistudio.google.com/app/apikey";
      link.textContent = "Google AI Studio ↗";
    }
    if (hint) hint.textContent = t("transcriber.tts_key_gemini_hint", {}, "Единый список ключей Gemini API. Нажмите для настройки режима (платный / бесплатный пул) и проверки.");
  } else if (eng === "groq") {
    if (lbl) lbl.textContent = t("transcriber.tts_key_groq_lbl", {}, "⚡ Ключи Groq Cloud API (для синтеза речи):");
    if (btnIcon) btnIcon.textContent = "⚡";
    if (btnText) btnText.textContent = badge;
    if (link) {
      link.href = "https://console.groq.com/keys";
      link.textContent = t("transcriber.get_api_key_btn", {}, "🔑 Получить ключ ↗");
    }
    if (hint) hint.textContent = t("transcriber.tts_key_groq_hint", {}, "Единый список ключей Groq Cloud API. Нажмите для настройки режима (платный / бесплатный пул) и проверки.");
  }
}

function updateNoTranslateUI(isNoTranslate) {
  const gEngine = document.getElementById("groupTranslationEngine");
  const gKey = document.getElementById("groupTransApiKey");
  const gTarget = document.getElementById("groupTranscriberTargetLang");
  const disp = isNoTranslate ? "none" : "block";
  if (gEngine) gEngine.style.display = disp;
  if (gKey) {
    const optTlEng = document.getElementById("optTranslationEngine");
    const isQwen = optTlEng && optTlEng.value === "qwen";
    gKey.style.display = (isNoTranslate || isQwen) ? "none" : "block";
  }
  if (gTarget) gTarget.style.display = disp;
}

function initSpeechRecognitionFrame() {
  const frame  = document.getElementById('speechRecognitionFrame');
  const toggle = document.getElementById('speechRecognitionToggle');
  const body   = document.getElementById('speechRecognitionBody');
  if (!frame || !toggle) return;

  frame.classList.add('collapsed');
  if (!toggle._wired) {
    toggle._wired = true;
    toggle.addEventListener('click', () => frame.classList.toggle('collapsed'));
  }

  const optRecEng = document.getElementById('optTranscriberEngine');
  const optTransEng = document.getElementById('optTranslationEngine');
  const optNoTrans = document.getElementById('optTranscriberNoTranslate');
  const btnRecKeys = document.getElementById('btnManageRecApiKeys');
  const btnTransKeys = document.getElementById('btnManageTransApiKeys');

  if (btnRecKeys && !btnRecKeys._wired) {
    btnRecKeys._wired = true;
    btnRecKeys.addEventListener('click', () => {
      const curEng = (optRecEng ? optRecEng.value : 'gemini').toLowerCase();
      openApiKeysManagerPopover(curEng, btnRecKeys);
    });
  }

  if (btnTransKeys && !btnTransKeys._wired) {
    btnTransKeys._wired = true;
    btnTransKeys.addEventListener('click', () => {
      const curEng = (optTransEng ? optTransEng.value : 'gemini').toLowerCase();
      openApiKeysManagerPopover(curEng, btnTransKeys);
    });
  }

  const refreshSettingsSourceLang = () => {
    const optSl = document.getElementById('optTranscriberSourceLang');
    if (!optSl) return;
    renderSourceLangSelect(optSl, {
      translationEngine: optTransEng ? optTransEng.value : undefined,
      recEngine: optRecEng ? optRecEng.value : undefined,
      isNoTranslate: optNoTrans ? optNoTrans.checked : false,
      hintEl: document.getElementById('hintTranscriberSourceAsrFallback')
    });
  };

  if (optRecEng && !optRecEng._wired) {
    optRecEng._wired = true;
    optRecEng.addEventListener('change', () => {
      try { localStorage.setItem("proxdmr_rec_engine", optRecEng.value); } catch (_) {}
      updateRecApiKeyUI(optRecEng.value);
      refreshSettingsSourceLang();
      if (optRecEng.value === "gemini") {
        const mEl = document.getElementById("optTranscriberModel");
        const curM = sanitizeGeminiAsrModel((mEl && mEl.value) || (window.transcriberSettings && window.transcriberSettings.model) || "");
        if (!curM) showGeminiModelSelectionNotice("transcribe");
      }
    });
  }

  if (optTransEng && !optTransEng._wired) {
    optTransEng._wired = true;
    optTransEng.addEventListener('change', () => {
      try { localStorage.setItem("proxdmr_trans_engine", optTransEng.value); } catch (_) {}
      updateTransApiKeyUI(optTransEng.value);
      refreshSettingsSourceLang();
      if (optTransEng.value === "gemini") {
        const mEl = document.getElementById("optTranscriberModel");
        const curM = sanitizeGeminiAsrModel((mEl && mEl.value) || (window.transcriberSettings && window.transcriberSettings.model) || "");
        if (!curM) showGeminiModelSelectionNotice("transcribe");
      }
    });
  }

  if (optNoTrans && !optNoTrans._wired) {
    optNoTrans._wired = true;
    optNoTrans.addEventListener('change', () => {
      updateNoTranslateUI(optNoTrans.checked);
      refreshSettingsSourceLang();
    });
  }

  const optSourceLangMain = document.getElementById('optTranscriberSourceLang');
  if (optSourceLangMain && !optSourceLangMain._fallbackWired) {
    optSourceLangMain._fallbackWired = true;
    optSourceLangMain.addEventListener('change', () => {
      updateSourceLangFallbackHint(
        document.getElementById('hintTranscriberSourceAsrFallback'),
        optSourceLangMain.value,
        optRecEng ? optRecEng.value : ((window.transcriberSettings && window.transcriberSettings.transcriber_engine) || 'groq')
      );
    });
  }
}

// ── Gemini TTS frame: collapse / test speech ─────────────────────────────
function initGeminiTtsFrame() {
  const frame  = document.getElementById('geminiTtsFrame');
  const toggle = document.getElementById('geminiTtsToggle');
  if (!frame || !toggle) return;

  // Frame is collapsed by default on open
  frame.classList.add('collapsed');
  if (!toggle._wired) {
    toggle._wired = true;
    toggle.addEventListener('click', () => frame.classList.toggle('collapsed'));
  }

  const optEngine = document.getElementById('optTtsEngine');
  const groupModel = document.getElementById('groupGeminiTtsModel');
  const groupStyle = document.getElementById('groupGeminiTtsStyle');
  const updateEngineUI = () => {
    if (!optEngine) return;
    const curEng = optEngine.value;
    const isGemini = curEng === 'gemini';
    const isGroq = curEng === 'groq';
    const optTtsModel = document.getElementById('optTtsModel');
    const lblTtsModel = document.getElementById('lblTtsModel');

    if (groupModel) groupModel.style.display = (isGemini || isGroq) ? 'block' : 'none';
    if (groupStyle) groupStyle.style.display = isGemini ? 'block' : 'none';
    updateTtsApiKeyUI(curEng);
    updatePiperStressVisibility(curEng, resolveCurrentTargetLang());

    if (optTtsModel) {
      if (isGemini) {
        if (lblTtsModel) lblTtsModel.textContent = window.t ? window.t("transcriber.tts_model_lbl", {}, "🤖 Gemini TTS Model:") : "🤖 Gemini TTS Model:";
        const savedMod = sanitizeGeminiTtsModel((window.transcriberSettings && window.transcriberSettings.tts_model) || localStorage.getItem("proxdmr_tts_model") || "");
        renderTtsModelOptions(optTtsModel, savedMod);
      } else if (isGroq) {
        if (lblTtsModel) lblTtsModel.textContent = window.t ? window.t("transcriber.tts_model_groq_lbl", {}, "⚡ Groq TTS Model:") : "⚡ Groq TTS Model:";
        optTtsModel.innerHTML = `
          <option value="canopylabs/orpheus-v1-english">Orpheus V1 English (⚡ Expressive, US)</option>
          <option value="canopylabs/orpheus-arabic-saudi">Orpheus Arabic Saudi</option>
        `;
        const savedMod = (window.transcriberSettings && window.transcriberSettings.tts_model) || "canopylabs/orpheus-v1-english";
        if (Array.from(optTtsModel.options).some(o => o.value === savedMod)) {
          optTtsModel.value = savedMod;
        } else {
          optTtsModel.value = "canopylabs/orpheus-v1-english";
        }
      }
    }
  };
  const btnTtsKeys = document.getElementById('btnManageTtsApiKeys');
  if (btnTtsKeys && !btnTtsKeys._wired) {
    btnTtsKeys._wired = true;
    btnTtsKeys.addEventListener('click', () => {
      const curEng = (optEngine && optEngine.value) || 'gemini';
      openApiKeysManagerPopover(curEng, btnTtsKeys);
    });
  }

  if (optEngine && !optEngine._wired) {
    optEngine._wired = true;
    optEngine.addEventListener('change', async () => {
      updateEngineUI();
      if (optEngine.value === "gemini" && !sanitizeGeminiTtsModel(document.getElementById("optTtsModel")?.value)) {
        showGeminiModelSelectionNotice("tts");
      }
      const effLang = resolveCurrentTargetLang();
      const optVoi = document.getElementById("optTtsVoice");
      const hint = document.getElementById("ttsVoiceHint");
      if (optEngine.value === "piper") {
        const checkRes = await checkAndPromptPiperModel(effLang, (newVoiceId) => {
          populateVoiceSelect(optVoi, "piper", effLang, newVoiceId, hint);
        }, (fallbackEng) => {
          optEngine.value = fallbackEng;
          updateEngineUI();
          populateVoiceSelect(optVoi, fallbackEng, effLang, null, hint);
        });
        if (checkRes.ok) {
          populateVoiceSelect(optVoi, "piper", effLang, (window.transcriberSettings && window.transcriberSettings.tts_voice), hint);
        }
      } else if (optEngine.value === "silero") {
        const checkSilero = await checkAndPromptSileroModel(effLang, async (fallbackEng) => {
          optEngine.value = fallbackEng;
          updateEngineUI();
          if (fallbackEng === "piper") {
            await checkAndPromptPiperModel(effLang, (newVoiceId) => {
              populateVoiceSelect(optVoi, "piper", effLang, newVoiceId, hint);
            }, (fb2) => {
              optEngine.value = fb2;
              updateEngineUI();
              populateVoiceSelect(optVoi, fb2, effLang, null, hint);
            });
          } else {
            populateVoiceSelect(optVoi, fallbackEng, effLang, null, hint);
          }
        });
        if (checkSilero.ok) {
          const remSilero = getRememberedTtsVoice("silero", effLang) || (window.transcriberSettings && window.transcriberSettings.tts_voice);
          populateVoiceSelect(optVoi, "silero", effLang, remSilero, hint);
        }
      } else if (optEngine.value === "supertonic") {
        const checkSt = await checkAndPromptSupertonicModel(effLang, (newVoiceId) => {
          populateVoiceSelect(optVoi, "supertonic", effLang, newVoiceId, hint);
        }, async (fallbackEng) => {
          optEngine.value = fallbackEng;
          updateEngineUI();
          if (fallbackEng === "piper") {
            const pRes = await checkAndPromptPiperModel(effLang, (newVoiceId) => {
              populateVoiceSelect(optVoi, "piper", effLang, newVoiceId, hint);
            }, (fb2) => {
              optEngine.value = fb2;
              updateEngineUI();
              populateVoiceSelect(optVoi, fb2, effLang, null, hint);
            });
            if (pRes && pRes.ok) {
              populateVoiceSelect(optVoi, "piper", effLang, pRes.default_voice || null, hint);
            }
          } else {
            populateVoiceSelect(optVoi, fallbackEng, effLang, null, hint);
          }
        });
        if (checkSt && checkSt.ok) {
          populateVoiceSelect(optVoi, "supertonic", effLang, checkSt.voice_id || (window.transcriberSettings && window.transcriberSettings.tts_voice), hint);
        } else if (checkSt && checkSt.reason !== "unsupported") {
          populateVoiceSelect(optVoi, "supertonic", effLang, null, hint);
        }
      } else {
        populateVoiceSelect(optVoi, optEngine.value, effLang, (window.transcriberSettings && window.transcriberSettings.tts_voice), hint);
      }
    });
    updateEngineUI();
  }
  const optModelEl = document.getElementById('optTtsModel');
  if (optModelEl && !optModelEl._groqModelWired) {
    optModelEl._groqModelWired = true;
    optModelEl.addEventListener('change', () => {
      if (optEngine && optEngine.value === 'groq') {
        const optVoi = document.getElementById('optTtsVoice');
        const hint = document.getElementById('ttsVoiceHint');
        const isAr = optModelEl.value.includes('arabic');
        populateVoiceSelect(optVoi, 'groq', isAr ? 'ar' : 'en', isAr ? 'fahad' : 'troy', hint);
      }
    });
  }


  const optVoice = document.getElementById("optTtsVoice");
  if (optVoice && !optVoice._downloadWired) {
    optVoice._downloadWired = true;
    optVoice.addEventListener("change", async () => {
      if (optVoice.value && optVoice.value.startsWith("__download__")) {
        const specificVoice = optVoice.value.includes(":") ? optVoice.value.split(":")[1] : null;
        const effLang = resolveCurrentTargetLang();
        const hint = document.getElementById("ttsVoiceHint");
        const curEng = optEngine ? optEngine.value : "piper";
        if (curEng === "supertonic") {
          const stRes = await checkAndPromptSupertonicModel(effLang, async (newVoiceId) => {
            await populateVoiceSelect(optVoice, "supertonic", effLang, newVoiceId, hint);
            if (optVoice) optVoice.value = newVoiceId;
            if (window.transcriberSettings) window.transcriberSettings.tts_voice = newVoiceId;
            fetch("/api/transcriber/settings", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ tts_engine: "supertonic", tts_voice: newVoiceId })
            }).catch(() => {});
          }, null, specificVoice);
          if (!stRes || !stRes.ok) {
            populateVoiceSelect(optVoice, "supertonic", effLang, (window.transcriberSettings && window.transcriberSettings.tts_voice), hint);
          }
        } else {
          await checkAndPromptPiperModel(effLang, (newVoiceId) => {
            populateVoiceSelect(optVoice, "piper", effLang, newVoiceId, hint);
          }, null, specificVoice);
        }
      }
    });
  }

  const optTargetLangEl = document.getElementById("optTranscriberTargetLang");
  if (optTargetLangEl && !optTargetLangEl._piperLangWired) {
    optTargetLangEl._piperLangWired = true;
    optTargetLangEl.addEventListener("change", async () => {
      const curEng = optEngine ? optEngine.value : "gemini";
      const newLang = optTargetLangEl.value || "ru";
      updatePiperStressVisibility(curEng, newLang);
      if (newLang === "none") return;
      const optVoi = document.getElementById("optTtsVoice");
      const hint = document.getElementById("ttsVoiceHint");
      if (curEng === "piper") {
        const checkRes = await checkAndPromptPiperModel(newLang, (newVoiceId) => {
          populateVoiceSelect(optVoi, "piper", newLang, newVoiceId, hint);
        }, (fallbackEng) => {
          if (optEngine) optEngine.value = fallbackEng;
          updateEngineUI();
          populateVoiceSelect(optVoi, fallbackEng, newLang, null, hint);
        });
        if (checkRes.ok) {
          populateVoiceSelect(optVoi, "piper", newLang, null, hint);
        }
      } else if (curEng === "silero") {
        const checkSilero = await checkAndPromptSileroModel(newLang, async (fallbackEng) => {
          if (optEngine) optEngine.value = fallbackEng;
          updateEngineUI();
          if (fallbackEng === "piper") {
            await checkAndPromptPiperModel(newLang, (newVoiceId) => {
              populateVoiceSelect(optVoi, "piper", newLang, newVoiceId, hint);
            }, (fb2) => {
              if (optEngine) optEngine.value = fb2;
              updateEngineUI();
              populateVoiceSelect(optVoi, fb2, newLang, null, hint);
            });
          } else {
            populateVoiceSelect(optVoi, fallbackEng, newLang, null, hint);
          }
        });
        if (checkSilero.ok) {
          populateVoiceSelect(optVoi, "silero", newLang, getRememberedTtsVoice("silero", newLang), hint);
        }
      } else if (curEng === "supertonic") {
        const checkSt = await checkAndPromptSupertonicModel(newLang, (newVoiceId) => {
          populateVoiceSelect(optVoi, "supertonic", newLang, newVoiceId, hint);
        }, async (fallbackEng) => {
          if (optEngine) optEngine.value = fallbackEng;
          updateEngineUI();
          if (fallbackEng === "piper") {
            const pRes = await checkAndPromptPiperModel(newLang, (newVoiceId) => {
              populateVoiceSelect(optVoi, "piper", newLang, newVoiceId, hint);
            }, (fb2) => {
              if (optEngine) optEngine.value = fb2;
              updateEngineUI();
              populateVoiceSelect(optVoi, fb2, newLang, null, hint);
            });
            if (pRes && pRes.ok) populateVoiceSelect(optVoi, "piper", newLang, pRes.default_voice || null, hint);
          } else {
            populateVoiceSelect(optVoi, fallbackEng, newLang, null, hint);
          }
        });
        if (checkSt && checkSt.ok) {
          populateVoiceSelect(optVoi, "supertonic", newLang, checkSt.voice_id || (optVoi ? optVoi.value : null), hint);
        } else if (checkSt && checkSt.reason !== "unsupported") {
          populateVoiceSelect(optVoi, "supertonic", newLang, null, hint);
        }
      } else if (curEng === "browser") {
        populateVoiceSelect(optVoi, "browser", newLang, null, hint);
      } else {
        populateVoiceSelect(optVoi, curEng, newLang, null, hint);
      }
    });
  }

  window.testGeminiTts = async function () {
    const btn = document.getElementById('btnTestTts');
    const optTtsEngine = document.getElementById('optTtsEngine');
    const optTtsModel = document.getElementById('optTtsModel');
    const optTtsVoice = document.getElementById('optTtsVoice');
    const optApiKey = document.getElementById('optTranscriberApiKey');
    const optTtsDucking = document.getElementById('optTtsDucking');
    const optTtsMuteOthers = document.getElementById('optTtsMuteOthers');
    const optTtsAnnounceCallsign = document.getElementById('optTtsAnnounceCallsign');
    const optTtsStyle = document.getElementById('optTtsStyle');

    const engine = optTtsEngine ? optTtsEngine.value : 'gemini';
    const curTargetL = resolveCurrentTargetLang();
    const normCurTargetL = (curTargetL || 'ru').toLowerCase().trim().split(/[-_]/)[0];
    const effCurTargetL = normCurTargetL === 'ua' ? 'uk' : normCurTargetL;
    if (engine === 'silero' && curTargetL && !SILERO_SUPPORTED_LANGUAGES.includes(effCurTargetL)) {
      showToast(
        window.t
          ? window.t("transcriber.silero_unsupported_toast", { lang: effCurTargetL.toUpperCase() }, `⚠️ Language [${effCurTargetL.toUpperCase()}] is not supported by Silero TTS. Choose Piper TTS or Gemini API.`)
          : `⚠️ Language [${effCurTargetL.toUpperCase()}] is not supported by Silero TTS. Choose Piper TTS or Gemini API.`,
        4000
      );
      return;
    }
    if (engine === 'supertonic' && curTargetL && !SUPERTONIC_SUPPORTED_LANGUAGES.includes(effCurTargetL)) {
      showToast(
        window.t
          ? window.t("transcriber.supertonic_unsupported_toast", { lang: effCurTargetL.toUpperCase() }, `⚠️ Язык [${effCurTargetL.toUpperCase()}] не поддерживается в Supertonic 3 TTS. Выберите Piper TTS или Gemini API.`)
          : `⚠️ Язык [${effCurTargetL.toUpperCase()}] не поддерживается в Supertonic 3 TTS. Выберите Piper TTS или Gemini API.`,
        4000
      );
      return;
    }
    const rawTestMod = optTtsModel ? optTtsModel.value : "";
    const model = (rawTestMod && rawTestMod !== REFRESH_TTS_MODELS_VALUE)
      ? rawTestMod
      : ((optTtsModel && optTtsModel._prevValidModel) || (engine === 'groq' ? 'canopylabs/orpheus-v1-english' : ''));
    if (engine === 'gemini' && !sanitizeGeminiTtsModel(model)) {
      showGeminiModelSelectionNotice("tts");
      return;
    }
    const style = optTtsStyle ? optTtsStyle.value : 'radio';
    const voice = (optTtsVoice && optTtsVoice.value && !optTtsVoice.value.startsWith('__download__')) ? optTtsVoice.value : (engine === 'groq' ? 'troy' : 'auto');
    const speed = 1.0;
    const rawMainTestDuck = optTtsDucking ? parseFloat(optTtsDucking.value) : NaN;
    const duckVal = Number.isFinite(rawMainTestDuck) ? (Math.max(0, Math.min(25, rawMainTestDuck)) / 100.0) : 0.03;
    const solo = optTtsMuteOthers ? optTtsMuteOthers.checked : true;
    const announce = optTtsAnnounceCallsign ? optTtsAnnounceCallsign.checked : false;
    const actHid = (typeof window.getActiveHotspotId === 'function') ? window.getActiveHotspotId() : 'default';
    const uiLang = (typeof window !== "undefined" && window.I18N && (window.I18N.currentLanguage || window.I18N.currentLang)) ||
                   (typeof localStorage !== "undefined" && localStorage.getItem("proxdmr_language")) ||
                   "ru";
    let testLang = uiLang;
    let testVoice = (!voice || voice === 'auto') ? '' : voice;
    if (testVoice.startsWith('__download__:')) {
      testVoice = testVoice.split(':')[1];
    } else if (testVoice === '__download__') {
      testVoice = '';
    }
    if (engine === 'piper' && testVoice && testVoice !== 'auto') {
      const vMatch = testVoice.match(/^([a-z]{2})_[A-Z]{2}-/i);
      if (vMatch) {
        testLang = vMatch[1].toLowerCase();
      }
    }
    const testText = getTtsTestPhrase(testLang);

    let key = "";
    if (engine === 'groq') {
      const activeKeys = getActiveEngineKeys('groq');
      if (!activeKeys.length) {
        const all = getEngineKeys('groq');
        const warn = all.length > 0
          ? (window.t ? window.t("transcriber.apikeys_warn_no_other_keys", {}, "⚠️ Only 1 key in list — add keys starting on line 2 or enable the 1st key") : "⚠️ Only 1 key in list — add keys starting on line 2 or enable the 1st key")
          : (window.t ? window.t("transcriber.groq_need_key_test", {}, "⚠️ Enter a Groq API key to test audio") : "⚠️ Enter a Groq API key to test audio");
        showToast(warn, 3500);
        return;
      }
    } else if (engine === 'gemini') {
      const activeKeys = getActiveEngineKeys('gemini');
      if (!activeKeys.length) {
        const all = getEngineKeys('gemini');
        const warn = all.length > 0
          ? (window.t ? window.t("transcriber.apikeys_warn_no_other_keys", {}, "⚠️ В списке только 1 ключ — добавьте ключи со 2-й строки или включите 1-й ключ") : "⚠️ В списке только 1 ключ — добавьте ключи со 2-й строки или включите 1-й ключ")
          : (window.t ? window.t("transcriber.toast_need_key", {}, "⚠️ Укажите API-ключ Gemini для проверки звука") : "⚠️ Укажите API-ключ Gemini для проверки звука");
        showToast(warn, 3500);
        return;
      }
    }

    if (engine === 'browser') {
      if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
        if (window.ttsAudioQueueManager) {
          window.ttsAudioQueueManager.applyDucking(actHid, 1, duckVal, solo);
        }
        const cleanPhrase = cleanTextForClientTts(testText, testLang);
        const u = new SpeechSynthesisUtterance(cleanPhrase);
        u.rate = speed;
        u.lang = BCP47_LANG_MAP[testLang] || testLang;

        let vol = 80;
        if (typeof window.getHotspotVolume === 'function') {
          vol = window.getHotspotVolume(actHid);
        }
        u.volume = Math.max(0.0, Math.min(1.0, (vol / 100.0) * 0.40));

        try {
          const voices = window.speechSynthesis.getVoices();
          if (voices && voices.length > 0) {
            const langPrefix = testLang.substring(0, 2).toLowerCase();
            const matching = voices.filter(v => v.lang && v.lang.toLowerCase().startsWith(langPrefix));
            if (matching.length > 0) u.voice = matching[0];
          }
        } catch (_) {}

        let restored = false;
        const onDone = () => {
          if (restored) return;
          restored = true;
          if (window.ttsAudioQueueManager) {
            window.ttsAudioQueueManager.finishPlayback();
          }
        };
        u.onend = onDone;
        u.onerror = onDone;

        showToast(window.t ? window.t("transcriber.toast_tts_local", { lang: testLang.toUpperCase() }, `🔊 Локальный синтез речи [${testLang.toUpperCase()}]`) : `🔊 Локальный синтез речи [${testLang.toUpperCase()}]`, 2500);
        window.speechSynthesis.speak(u);
      } else {
        showToast(window.t ? window.t("transcriber.toast_tts_unsupported", {}, "⚠️ Браузерный синтез речи не поддерживается") : "⚠️ Браузерный синтез речи не поддерживается", 3000);
      }
      return;
    }

    if (engine === 'piper') {
      const checkRes = await checkAndPromptPiperModel(testLang, null, null, testVoice);
      if (!checkRes || !checkRes.ok) {
        return;
      }
      const optPiperStressEl = document.getElementById('optTtsPiperUseStress');
      if (btn) { btn.disabled = true; btn.textContent = window.t ? window.t("transcriber.tts_synthesizing", {}, "⏳ Синтез...") : "⏳ Синтез..."; }
      try {
        const resp = await fetch('/api/transcriber/tts-test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: testText,
            engine: 'piper',
            voice: testVoice,
            speed: speed,
            target_lang: testLang,
            announce_callsign: announce,
            callsign: "RX6AWG",
            piper_use_stress: optPiperStressEl ? optPiperStressEl.checked : true
          })
        });
        const data = await resp.json();
        if (data && data.status === 'ok' && data.audio_base64) {
          showToast(window.t ? window.t("transcriber.toast_tts_piper", { lang: testLang.toUpperCase(), voice: testVoice || "default" }, `🔊 Озвучка Piper TTS [${testLang.toUpperCase()}] (${testVoice || "default"})`) : `🔊 Озвучка Piper TTS [${testLang.toUpperCase()}] (${testVoice || "default"})`, 2500);
          if (window.ttsAudioQueueManager) {
            window.ttsAudioQueueManager.enqueue({
              hotspot_id: actHid,
              slot: 1,
              audio_base64: data.audio_base64,
              text: testText,
              engine: 'piper',
              speed: speed,
              ducking_level: duckVal,
              mute_others: solo,
              is_test: true,
              bypassMute: true
            });
          }
        } else {
          console.warn('[TTS] Settings Piper test error:', data);
          const errDetail = data.message || data.detail || (window.t ? window.t("transcriber.err_synth", {}, "Synthesis error") : "Synthesis error");
          showToast(window.t ? window.t("transcriber.toast_tts_piper_err", { error: errDetail }, `⚠️ Piper TTS: ${errDetail}`) : `⚠️ Piper TTS: ${errDetail}`, 3500);
        }
      } catch (err) {
        console.error('[TTS] Piper test error:', err);
        const errDetail = err.message || err;
        showToast(window.t ? window.t("transcriber.toast_tts_piper_err", { error: errDetail }, `⚠️ Piper TTS: ${errDetail}`) : `⚠️ Piper TTS: ${errDetail}`, 3500);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = window.t ? window.t("transcriber.tts_btn_test", {}, "🔊 Проверить звук") : "🔊 Проверить звук"; }
      }
      return;
    }

    if (engine === 'supertonic') {
      const stLang = effCurTargetL || testLang;
      const stText = getTtsTestPhrase(stLang);
      const hint = document.getElementById('ttsVoiceHint');
      const checkRes = await checkAndPromptSupertonicModel(stLang, (nv) => {
        if (optTtsVoice) populateVoiceSelect(optTtsVoice, 'supertonic', stLang, nv, hint);
      }, null, testVoice || null);
      if (!checkRes || !checkRes.ok) {
        return;
      }
      const effStVoice = checkRes.voice_id || testVoice || 'auto';
      if (btn) { btn.disabled = true; btn.textContent = window.t ? window.t("transcriber.tts_synthesizing", {}, "⏳ Синтез...") : "⏳ Синтез..."; }
      try {
        const resp = await fetch('/api/transcriber/tts-test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: stText,
            engine: 'supertonic',
            voice: effStVoice,
            speed: speed,
            target_lang: stLang,
            announce_callsign: announce,
            callsign: "RX6AWG"
          })
        });
        const data = await resp.json();
        if (data && data.status === 'ok' && data.audio_base64) {
          showToast(
            window.t
              ? window.t("transcriber.tts_playback_toast", { engine: "Supertonic 3 TTS", lang: stLang.toUpperCase(), voice: effStVoice || "M1" }, `🔊 Supertonic 3 TTS [${stLang.toUpperCase()}] (${effStVoice || "M1"})`)
              : `🔊 Supertonic 3 TTS [${stLang.toUpperCase()}] (${effStVoice || "M1"})`,
            2500
          );
          if (window.ttsAudioQueueManager) {
            window.ttsAudioQueueManager.enqueue({
              hotspot_id: actHid,
              slot: 1,
              audio_base64: data.audio_base64,
              text: stText,
              engine: 'supertonic',
              speed: speed,
              ducking_level: duckVal,
              mute_others: solo,
              is_test: true,
              bypassMute: true
            });
          }
        } else {
          console.warn('[TTS] Settings Supertonic test error:', data);
          const errDetail = data.message || data.detail || (window.t ? window.t("transcriber.err_synth", {}, "Synthesis error") : "Synthesis error");
          showToast(window.t ? window.t("transcriber.toast_tts_supertonic_err", { error: errDetail }, `⚠️ Supertonic 3: ${errDetail}`) : `⚠️ Supertonic 3: ${errDetail}`, 3500);
        }
      } catch (err) {
        console.error('[TTS] Supertonic test error:', err);
        const errDetail = err.message || err;
        showToast(window.t ? window.t("transcriber.toast_tts_supertonic_err", { error: errDetail }, `⚠️ Supertonic 3: ${errDetail}`) : `⚠️ Supertonic 3: ${errDetail}`, 3500);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = window.t ? window.t("transcriber.tts_btn_test", {}, "🔊 Проверить звук") : "🔊 Проверить звук"; }
      }
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = window.t ? window.t("transcriber.tts_synthesizing", {}, "⏳ Синтез...") : "⏳ Синтез..."; }
    try {
      const resp = await fetch('/api/transcriber/tts-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: testText,
          model: model,
          voice: voice,
          api_key: (engine === 'gemini' || engine === 'groq') ? null : key,
          target_lang: testLang,
          engine: engine,
          speed: speed,
          announce_callsign: announce,
          callsign: "RX6AWG",
          tts_style: style
        })
      });
      const data = await resp.json();
      if (data && data.status === 'ok' && data.audio_base64) {
        const engTitle = engine === 'groq' ? 'Groq TTS' : (engine === 'piper' ? 'Piper TTS' : 'Gemini TTS');
        showToast(window.t ? window.t("transcriber.tts_playback_toast", { engine: engTitle, lang: testLang.toUpperCase(), voice: voice || "default" }, `🔊 Playback ${engTitle} [${testLang.toUpperCase()}] (${voice || "default"})`) : `🔊 Playback ${engTitle} [${testLang.toUpperCase()}] (${voice || "default"})`, 2500);
        if (window.ttsAudioQueueManager) {
          window.ttsAudioQueueManager.enqueue({
            hotspot_id: actHid,
            slot: 1,
            audio_base64: data.audio_base64,
            text: testText,
            engine: engine,
            speed: speed,
            ducking_level: duckVal,
            mute_others: solo,
            is_test: true,
            bypassMute: true
          });
        }
      } else {
        console.warn('[TTS] Settings test error:', data);
        showToast(`⚠️ ${formatGeminiError(data.message || data.detail || data, 'tts')}`, 3500);
      }
    } catch (err) {
      console.error('[TTS] Test error:', err);
      showToast(`⚠️ ${formatGeminiError(err, 'tts')}`, 3500);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = window.t ? window.t("transcriber.tts_btn_test", {}, "🔊 Проверить звук") : "🔊 Проверить звук"; }
    }
  };
}

window.addEventListener("languageChanged", () => {
  const optRecEng = document.getElementById("optTranscriberEngine");
  const optTransEng = document.getElementById("optTranslationEngine");
  const optTtsEng = document.getElementById("optTtsEngine");
  if (typeof updateRecApiKeyUI === "function") {
    updateRecApiKeyUI(optRecEng ? optRecEng.value : "groq");
  }
  if (typeof updateTransApiKeyUI === "function") {
    updateTransApiKeyUI(optTransEng ? optTransEng.value : "groq");
  }
  if (typeof updateTtsApiKeyUI === "function") {
    updateTtsApiKeyUI(optTtsEng ? optTtsEng.value : "gemini");
  }
});

function initTranscriberSettings() {
  initPiperDownloadWatcher();
  const form = document.getElementById("transcriberSettingsForm");
  const optEnabled = document.getElementById("optTranscriberEnabled");
  const optApiKey = document.getElementById("optTranscriberApiKey");
  const optModel = document.getElementById("optTranscriberModel");
  if (optModel) {
    Array.from(optModel.options).forEach(opt => {
      const val = (opt.value || "").toLowerCase();
      const txt = (opt.textContent || "").toLowerCase();
      if (val.includes("tts") || txt.includes("tts")) {
        opt.remove();
      }
    });
  }
  const optTtsModel = document.getElementById("optTtsModel");
  const optTtsEngine = document.getElementById("optTtsEngine");
  const optTtsVoice = document.getElementById("optTtsVoice");
  const optTtsDucking = document.getElementById("optTtsDucking");
  const optTtsPauseDucking = document.getElementById("optTtsPauseDucking");
  const optTtsMuteOthers = document.getElementById("optTtsMuteOthers");
  const optNoTranslate = document.getElementById("optTranscriberNoTranslate");
  const optTargetLang = document.getElementById("optTranscriberTargetLang");
  const groupTargetLang = document.getElementById("groupTranscriberTargetLang");
  const btnFetchModels = document.getElementById("btnFetchTranscriberModels");

  // Init collapsible frames
  initSpeechRecognitionFrame();
  initGeminiTtsFrame();

  // ── Model selectors: localStorage persistence ──────────────────────────
  const LS_TRANSCRIBE_MODEL   = 'proxdmr_transcribe_model';
  const LS_TRANSCRIBE_OPTS    = 'proxdmr_transcribe_model_opts';
  const LS_TTS_MODEL          = 'proxdmr_tts_model';
  const LS_TTS_OPTS           = 'proxdmr_tts_model_opts';

  function restoreSelectFromLS(selectEl, lsModelKey, lsOptsKey) {
    if (!selectEl) return;
    // Restore cached option list if available
    const savedOpts = localStorage.getItem(lsOptsKey);
    if (savedOpts) {
      try {
        const opts = JSON.parse(savedOpts);
        if (Array.isArray(opts) && opts.length > 0) {
          // Validation: if this is TTS select, ensure it does NOT contain misplaced transcribe-only models
          if (lsOptsKey === LS_TTS_OPTS) {
            const hasTts = opts.some(o => {
              const val = (o.value || "").toLowerCase();
              return val.includes("tts") || val.includes("live") || val.includes("audio");
            });
            const has38 = opts.some(o => (o.value || "") === "gemini-3.8-flash-lite-tts");
            const hasRetiredTts = opts.some(o => (o.value || "") === "gemini-3.1-flash-tts-preview");
            if (!hasTts || !has38 || hasRetiredTts) {
              // Cache was poisoned or outdated — purge it and retain default TTS options
              localStorage.removeItem(LS_TTS_OPTS);
              localStorage.removeItem(LS_TTS_MODEL);
              return;
            }
          }
          if (lsOptsKey === LS_TRANSCRIBE_OPTS) {
            // Strictly exclude any option with 'tts' in value or text
            opts = opts.filter(o => {
              const val = (o.value || "").toLowerCase();
              const txt = (o.text || "").toLowerCase();
              return !val.includes("tts") && !txt.includes("tts");
            });
            const hasFlashLite = opts.some(o => (o.value || "") === "gemini-3.5-flash-lite");
            const hasRetiredAsr = opts.some(o => (o.value || "") === "gemini-3.1-flash-lite-preview");
            if (opts.length === 0 || !hasFlashLite || hasRetiredAsr) {
              // Cache was outdated — purge it and retain default options
              localStorage.removeItem(LS_TRANSCRIBE_OPTS);
              return;
            }
          }

          selectEl.innerHTML = "";
          opts.forEach(o => {
            const val = (o.value || "").toLowerCase();
            const txt = (o.text || "").toLowerCase();
            if (lsOptsKey === LS_TRANSCRIBE_OPTS && (val.includes("tts") || txt.includes("tts"))) {
              return;
            }
            const opt = document.createElement("option");
            opt.value = o.value;
            opt.textContent = o.text;
            if (o.title) opt.title = o.title;
            selectEl.appendChild(opt);
          });
        }
      } catch (_) {}
    }
    // Restore selected value
    const savedVal = localStorage.getItem(lsModelKey);
    if (savedVal) {
      const exists = Array.from(selectEl.options).some(o => o.value === savedVal);
      if (exists) selectEl.value = savedVal;
    }
  }

  function saveSelectOptsToLS(selectEl, lsModelKey, lsOptsKey) {
    if (!selectEl) return;
    const opts = Array.from(selectEl.options)
      .filter(o => {
        if (!o.value || o.value === REFRESH_TTS_MODELS_VALUE) return false;
        if (lsOptsKey === LS_TRANSCRIBE_OPTS) {
          const val = (o.value || "").toLowerCase();
          const txt = (o.textContent || "").toLowerCase();
          return !val.includes("tts") && !txt.includes("tts");
        }
        return true;
      })
      .map(o => ({
        value: o.value, text: o.textContent, title: o.title || ""
      }));
    try {
      localStorage.setItem(lsOptsKey,  JSON.stringify(opts));
      if (selectEl.value && selectEl.value !== REFRESH_TTS_MODELS_VALUE) {
        localStorage.setItem(lsModelKey, selectEl.value);
      }
    } catch (_) {}
  }

  // Dynamic localized rendering for models and target languages
  const optSourceLang = document.getElementById("optTranscriberSourceLang");
  renderTranscriberModelOptions(optModel);
  renderTtsModelOptions(optTtsModel);
  renderSourceLangSelect(optSourceLang);
  renderTargetLangSelect(optTargetLang);

  // Restore selected value from LS if present
  const savedTranscribeModel = sanitizeGeminiAsrModel(localStorage.getItem(LS_TRANSCRIBE_MODEL));
  if (savedTranscribeModel && optModel && Array.from(optModel.options).some(o => o.value === savedTranscribeModel)) {
    optModel.value = savedTranscribeModel;
  }
  const savedTtsModel = sanitizeGeminiTtsModel(localStorage.getItem(LS_TTS_MODEL));
  if (savedTtsModel && savedTtsModel !== REFRESH_TTS_MODELS_VALUE && optTtsModel && Array.from(optTtsModel.options).some(o => o.value === savedTtsModel)) {
    optTtsModel.value = savedTtsModel;
    optTtsModel._prevValidModel = savedTtsModel;
  }

  // Extra safety: purge any TTS options that might still be present in optModel
  if (optModel) {
    Array.from(optModel.options).forEach(opt => {
      const val = (opt.value || "").toLowerCase();
      const txt = (opt.textContent || "").toLowerCase();
      if (val.includes("tts") || txt.includes("tts")) {
        opt.remove();
      }
    });
  }

  saveSelectOptsToLS(optModel, LS_TRANSCRIBE_MODEL, LS_TRANSCRIBE_OPTS);
  saveSelectOptsToLS(optTtsModel, LS_TTS_MODEL, LS_TTS_OPTS);

  // Save selected value on change (and trigger live Gemini TTS models refresh on action item)
  if (optModel)    optModel.addEventListener("change",    () => localStorage.setItem(LS_TRANSCRIBE_MODEL, optModel.value));
  if (optTtsModel) {
    optTtsModel.addEventListener("change", () => {
      if (optTtsModel.value === REFRESH_TTS_MODELS_VALUE) {
        refreshGeminiTtsModels(optTtsModel);
        return;
      }
      if (optTtsModel.value) {
        optTtsModel._prevValidModel = optTtsModel.value;
        localStorage.setItem(LS_TTS_MODEL, optTtsModel.value);
      }
    });
  }

  const duckValEl = document.getElementById("optTtsDuckingVal");
  if (optTtsDucking && duckValEl) {
    optTtsDucking.addEventListener("input", () => {
      const rawV = parseInt(optTtsDucking.value, 10);
      const val = Number.isFinite(rawV) ? Math.max(0, Math.min(25, rawV)) : 0;
      duckValEl.textContent = val === 0 ? (window.t ? window.t("transcriber.duck_silence", {}, "0% (тишина)") : "0% (тишина)") : `${val}%`;
      const duckFactor = val / 100.0;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_ducking_level = duckFactor;
      }
      if (window.ttsAudioQueueManager) {
        window.ttsAudioQueueManager.updateLiveDucking(duckFactor);
      }
    });
  }

  const pauseDuckValEl = document.getElementById("optTtsPauseDuckingVal");
  if (optTtsPauseDucking && pauseDuckValEl) {
    optTtsPauseDucking.addEventListener("input", () => {
      const rawV = parseInt(optTtsPauseDucking.value, 10);
      const val = Number.isFinite(rawV) ? Math.max(0, Math.min(25, rawV)) : 0;
      pauseDuckValEl.textContent = val === 0 ? (window.t ? window.t("transcriber.duck_silence", {}, "0% (тишина)") : "0% (тишина)") : `${val}%`;
      const pauseDuckFactor = val / 100.0;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_pause_ducking_level = pauseDuckFactor;
      }
      if (window.ttsAudioQueueManager) {
        window.ttsAudioQueueManager.syncIdleDucking(0.08);
      }
    });
  }

  const optTtsAutoSpeed = document.getElementById("optTtsAutoSpeed");
  const groupTtsAutoSpeedMax = document.getElementById("groupTtsAutoSpeedMax");
  const optTtsAutoSpeedMax = document.getElementById("optTtsAutoSpeedMax");
  const optTtsAutoSpeedMaxVal = document.getElementById("optTtsAutoSpeedMaxVal");
  if (optTtsAutoSpeed) {
    optTtsAutoSpeed.addEventListener("change", () => {
      const enabled = optTtsAutoSpeed.checked;
      if (groupTtsAutoSpeedMax) groupTtsAutoSpeedMax.style.display = enabled ? "block" : "none";
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_auto_speed = enabled;
      }
    });
  }
  if (optTtsAutoSpeedMax && optTtsAutoSpeedMaxVal) {
    optTtsAutoSpeedMax.addEventListener("input", () => {
      const mv = Math.max(1.10, Math.min(1.70, parseFloat(optTtsAutoSpeedMax.value) || 1.40));
      optTtsAutoSpeedMaxVal.textContent = `${mv.toFixed(2).replace(/\.?0+$/, "")}x`;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_auto_speed_max = mv;
      }
    });
  }

  const updateNoTranslateUI = () => {
    const isNoTrans = optNoTranslate ? optNoTranslate.checked : false;
    if (optTargetLang) {
      optTargetLang.disabled = isNoTrans;
    }
    if (groupTargetLang) {
      groupTargetLang.style.opacity = isNoTrans ? "0.4" : "1";
      groupTargetLang.style.filter = isNoTrans ? "grayscale(80%)" : "none";
      groupTargetLang.style.pointerEvents = isNoTrans ? "none" : "";
    }
    refreshAllSlotTtsBadges(isNoTrans ? "none" : (optTargetLang ? optTargetLang.value : "ru"));
  };

  if (optNoTranslate) {
    optNoTranslate.addEventListener("change", updateNoTranslateUI);
  }
  if (optTargetLang) {
    optTargetLang.addEventListener("change", () => {
      refreshAllSlotTtsBadges(optTargetLang.value);
    });
  }
  if (optTtsMuteOthers) {
    optTtsMuteOthers.addEventListener("change", () => {
      const isSolo = optTtsMuteOthers.checked;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_mute_others = isSolo;
      }
      const qSolo = document.getElementById("ttsQuickSolo");
      if (qSolo) qSolo.checked = isSolo;
      syncTtsSoloMode();
      if (typeof window.summaryTtsReader !== "undefined" && window.summaryTtsReader && window.summaryTtsReader.isPlaying) {
        window.summaryTtsReader.applySoloMute(isSolo);
      }
      if (window.ttsAudioQueueManager) {
        window.ttsAudioQueueManager.syncIdleDucking(0.08);
      }
    });
  }
  const optTtsAnnounceCallsign = document.getElementById("optTtsAnnounceCallsign");
  if (optTtsAnnounceCallsign) {
    optTtsAnnounceCallsign.addEventListener("change", () => {
      const isAnnounce = optTtsAnnounceCallsign.checked;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_announce_callsign = isAnnounce;
      }
      const qAnnounce = document.getElementById("ttsQuickAnnounceCallsign");
      if (qAnnounce) qAnnounce.checked = isAnnounce;
    });
  }
  const optTtsSkipShortCallsign = document.getElementById("optTtsSkipShortCallsign");
  if (optTtsSkipShortCallsign) {
    optTtsSkipShortCallsign.addEventListener("change", () => {
      const isSkipShort = optTtsSkipShortCallsign.checked;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_skip_short_callsign = isSkipShort;
      }
      const qSkipShort = document.getElementById("ttsQuickSkipShortCallsign");
      if (qSkipShort) qSkipShort.checked = isSkipShort;
    });
  }
  const optTtsPiperUseStress = document.getElementById("optTtsPiperUseStress");
  if (optTtsPiperUseStress) {
    optTtsPiperUseStress.addEventListener("change", () => {
      const useStress = optTtsPiperUseStress.checked;
      if (window.transcriberSettings) {
        window.transcriberSettings.tts_piper_use_stress = useStress;
      }
      const qPiperStress = document.getElementById("ttsQuickPiperStress");
      if (qPiperStress) qPiperStress.checked = useStress;
    });
  }
  const optSemanticOptimization = document.getElementById("optSemanticOptimization");
  if (optSemanticOptimization) {
    optSemanticOptimization.addEventListener("change", () => {
      const useSemOpt = optSemanticOptimization.checked;
      if (window.transcriberSettings) {
        window.transcriberSettings.semantic_optimization = useSemOpt;
      }
      const popSemOpt = document.getElementById("popTxtSemanticOptimization");
      if (popSemOpt) popSemOpt.checked = useSemOpt;
    });
  }

  fetch("/api/transcriber/settings")
    .then(r => r.json())
    .then(data => {
      if (data && data.language_capabilities) {
        setLiveLanguageCapabilities(data.language_capabilities);
      }
      if (data && data.settings) {
        window.transcriberSettings = Object.assign({}, window.transcriberSettings, data.settings);
        if (data.settings.tts_voices_by_engine && typeof data.settings.tts_voices_by_engine === "object") {
          mergeRememberedTtsVoices(data.settings.tts_voices_by_engine);
        }
        if (data.settings.tts_engine && data.settings.tts_voice) {
          rememberTtsVoice(data.settings.tts_engine, data.settings.target_lang || "ru", data.settings.tts_voice);
        }
        if (data.settings.api_key) setTranscriberKey("gemini", data.settings.api_key);
        if (data.settings.groq_api_key) setTranscriberKey("groq", data.settings.groq_api_key);
        if (optModel && data.settings.model) {
          let mVal = data.settings.model;
          optModel.value = mVal;
        }
        let curRecEng = data.settings.transcriber_engine;
        if (!curRecEng) {
          try { curRecEng = localStorage.getItem("proxdmr_rec_engine"); } catch (_) {}
        }
        if (!curRecEng || !["groq", "gemini", "rumble"].includes(curRecEng)) curRecEng = "groq";

        let curTransEng = data.settings.translation_engine;
        if (!curTransEng) {
          try { curTransEng = localStorage.getItem("proxdmr_trans_engine"); } catch (_) {}
        }
        if (!curTransEng || !["groq", "gemini", "qwen"].includes(curTransEng)) curTransEng = "groq";

        const optTrEng = document.getElementById('optTranscriberEngine');
        if (optTrEng) optTrEng.value = curRecEng;
        const optTlEng = document.getElementById('optTranslationEngine');
        if (optTlEng) optTlEng.value = curTransEng;

        const isNoTrans = (data.settings.target_lang === "none");
        if (optNoTranslate) optNoTranslate.checked = isNoTrans;

        updateRecApiKeyUI(curRecEng);
        updateTransApiKeyUI(curTransEng);
        updateNoTranslateUI(isNoTrans);
        let effEngine = (data.settings.tts_engine && ["gemini", "groq", "piper", "browser", "silero", "supertonic"].includes(data.settings.tts_engine)) ? data.settings.tts_engine : "piper";
        const effVoice = data.settings.tts_voice || "ru_RU-terra5871-medium";
        if (optTtsEngine) {
          optTtsEngine.value = effEngine;
          const groupModel = document.getElementById('groupGeminiTtsModel');
          if (groupModel) groupModel.style.display = (effEngine === 'gemini' || effEngine === 'groq') ? 'block' : 'none';
          const groupStyle = document.getElementById('groupGeminiTtsStyle');
          if (groupStyle) groupStyle.style.display = (effEngine === 'gemini') ? 'block' : 'none';
        }
        const optTtsModel = document.getElementById('optTtsModel');
        const lblTtsModel = document.getElementById('lblTtsModel');
        if (optTtsModel && effEngine === 'groq') {
          if (lblTtsModel) lblTtsModel.textContent = window.t ? window.t("transcriber.tts_model_groq_lbl", {}, "⚡ Groq TTS Model:") : "⚡ Groq TTS Model:";
          optTtsModel.innerHTML = `
            <option value="canopylabs/orpheus-v1-english">Orpheus V1 English (⚡ Expressive, US)</option>
            <option value="canopylabs/orpheus-arabic-saudi">Orpheus Arabic Saudi</option>
          `;
          if (data.settings.tts_model) optTtsModel.value = data.settings.tts_model;
        } else if (optTtsModel && effEngine === 'gemini') {
          renderTtsModelOptions(optTtsModel, data.settings.tts_model || null);
        } else if (data.settings.tts_model && optTtsModel) {
          optTtsModel.value = data.settings.tts_model;
        }
        const optTtsStyle = document.getElementById('optTtsStyle');
        if (data.settings.tts_style && optTtsStyle) optTtsStyle.value = data.settings.tts_style;
        if (data.settings.tts_ducking_level !== undefined && optTtsDucking) {
          let dVal = Number(data.settings.tts_ducking_level);
          const rawDPct = Number.isFinite(dVal) ? ((dVal <= 1.0) ? Math.round(dVal * 100) : Math.round(dVal)) : 3;
          const dPct = Math.max(0, Math.min(25, rawDPct));
          window.transcriberSettings.tts_ducking_level = dPct / 100.0;
          optTtsDucking.value = String(dPct);
          if (duckValEl) {
            duckValEl.textContent = (dPct === 0) ? (window.t ? window.t("transcriber.duck_silence", {}, "0% (тишина)") : "0% (тишина)") : `${dPct}%`;
          }
        }
        if (data.settings.tts_pause_ducking_level !== undefined && optTtsPauseDucking) {
          let pVal = Number(data.settings.tts_pause_ducking_level);
          const rawPPct = Number.isFinite(pVal) ? ((pVal <= 1.0) ? Math.round(pVal * 100) : Math.round(pVal)) : 13;
          const pPct = Math.max(0, Math.min(25, rawPPct));
          window.transcriberSettings.tts_pause_ducking_level = pPct / 100.0;
          optTtsPauseDucking.value = String(pPct);
          if (pauseDuckValEl) {
            pauseDuckValEl.textContent = (pPct === 0) ? (window.t ? window.t("transcriber.duck_silence", {}, "0% (тишина)") : "0% (тишина)") : `${pPct}%`;
          }
        }
        if (data.settings.tts_mute_others !== undefined && optTtsMuteOthers) optTtsMuteOthers.checked = Boolean(data.settings.tts_mute_others);
        if (data.settings.tts_announce_callsign !== undefined && optTtsAnnounceCallsign) optTtsAnnounceCallsign.checked = Boolean(data.settings.tts_announce_callsign);
        if (data.settings.tts_skip_short_callsign !== undefined && optTtsSkipShortCallsign) optTtsSkipShortCallsign.checked = Boolean(data.settings.tts_skip_short_callsign);
        if (data.settings.tts_piper_use_stress !== undefined && optTtsPiperUseStress) optTtsPiperUseStress.checked = Boolean(data.settings.tts_piper_use_stress);
        if (data.settings.semantic_optimization !== undefined && optSemanticOptimization) optSemanticOptimization.checked = Boolean(data.settings.semantic_optimization);
        if (optTtsAutoSpeed) {
          const autoEn = Boolean(data.settings.tts_auto_speed);
          optTtsAutoSpeed.checked = autoEn;
          if (groupTtsAutoSpeedMax) groupTtsAutoSpeedMax.style.display = autoEn ? "block" : "none";
        }
        if (optTtsAutoSpeedMax) {
          const mVal = Math.max(1.10, Math.min(1.70, parseFloat(data.settings.tts_auto_speed_max) || 1.40));
          optTtsAutoSpeedMax.value = mVal.toFixed(2);
          if (optTtsAutoSpeedMaxVal) {
            optTtsAutoSpeedMaxVal.textContent = `${mVal.toFixed(2).replace(/\.?0+$/, "")}x`;
          }
        }

        if (window.ttsAudioQueueManager) {
          window.ttsAudioQueueManager.syncIdleDucking(0.15);
        }

        const isNoTranslate = (data.settings.target_lang === "none");
        if (optNoTranslate) optNoTranslate.checked = isNoTranslate;
        if (optSourceLang) {
          renderSourceLangSelect(optSourceLang, {
            translationEngine: curTransEng,
            recEngine: curRecEng,
            isNoTranslate: isNoTranslate,
            desiredValue: data.settings.source_lang || optSourceLang.value || "auto",
            hintEl: document.getElementById("hintTranscriberSourceAsrFallback")
          });
        }
        if (optTargetLang) {
          if (!isNoTranslate && data.settings.target_lang) {
            optTargetLang.value = data.settings.target_lang;
          } else if (!optTargetLang.value) {
            optTargetLang.value = "ru";
          }
        }
        updateNoTranslateUI();

        const effLang = (!isNoTranslate && data.settings.target_lang) ? data.settings.target_lang : (optTargetLang ? optTargetLang.value : "ru");
        updatePiperStressVisibility(effEngine, effLang);
        const ttsVoiceHint = document.getElementById("ttsVoiceHint");
        if (optTtsVoice) {
          populateVoiceSelect(optTtsVoice, effEngine, effLang, effVoice, ttsVoiceHint);
        }
        refreshAllSlotTtsBadges();
      }
    })
    .catch(err => console.error("[TRANSCRIBER] Failed to load settings:", err));

  loadTranscriberModelsCache();


  const btnGeminiHelp = document.getElementById("btnGeminiApiHelp");
  const btnCloseGeminiHelp = document.getElementById("btnCloseGeminiApiHelp");
  const geminiHelpCard = document.getElementById("geminiApiHelpCard");

  if (btnGeminiHelp && geminiHelpCard) {
    btnGeminiHelp.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      geminiHelpCard.classList.toggle("hidden");
    });
  }

  if (btnCloseGeminiHelp && geminiHelpCard) {
    btnCloseGeminiHelp.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      geminiHelpCard.classList.add("hidden");
    });
  }

  if (btnFetchModels) {
    btnFetchModels.addEventListener("click", async () => {
      const key = (window.transcriberKeysCache && window.transcriberKeysCache.gemini)
                ? window.transcriberKeysCache.gemini.trim()
                : ((window.transcriberSettings && window.transcriberSettings.api_key) || "");

      btnFetchModels.disabled = true;
      const originalText = btnFetchModels.textContent;
      btnFetchModels.textContent = window.t ? window.t("transcriber.models_fetching", {}, "⏳ Загрузка...") : "⏳ Загрузка...";

      try {
        const url = "/api/transcriber/models";
        const resp = await fetch(url);
        const resJson = await resp.json();
        if (resJson && ((resJson.models && resJson.models.length > 0) || (resJson.transcribe_models && resJson.transcribe_models.length > 0))) {
          const allModels = Array.isArray(resJson.models) ? resJson.models : [];

          // Transcription models: Audio -> Text & Translation (Strictly NO TTS)
          function isTranscriptionModel(m) {
            if (!m) return false;
            if (m.category === "tts") return false;
            const id = (m.id || "").toLowerCase();
            const name = (m.name || "").toLowerCase();
            if (id.includes("tts") || name.includes("tts")) return false;
            if (id.includes("native-audio")) return false;
            if (id.includes("-live") && !id.includes("live-translate")) return false;
            if (id.includes("-image") || id.includes("embedding") || id.startsWith("veo") || id.startsWith("lyria") || id.startsWith("imagen") || id.includes("omni")) return false;
            return true;
          }

          // TTS models: Text -> Audio
          function isTtsModel(m) {
            if (m.category === "tts") return true;
            if (m.category === "transcribe") return false;
            const id = (m.id || "").toLowerCase();
            if (id.includes("-tts") || id.includes("native-audio") || id.includes("-live")) return true;
            return false;
          }

          function populateSelect(selectEl, models, lsModelKey, lsOptsKey) {
            if (!selectEl || !models || models.length === 0) return;
            const prevVal = selectEl.value;
            const isTts = (lsModelKey === LS_TTS_MODEL);
            selectEl.innerHTML = "";
            models.forEach(m => {
              const info = getLocalizedModelLabel(m, isTts);
              const opt = document.createElement("option");
              opt.value = m.id;
              opt.textContent = info.label;
              if (info.title) opt.title = info.title;
              if (info.badge) opt.dataset.badge = info.badge;
              selectEl.appendChild(opt);
            });
            const exists = Array.from(selectEl.options).some(o => o.value === prevVal);
            if (exists) {
              selectEl.value = prevVal;
            } else if (selectEl.options.length > 0) {
              selectEl.value = selectEl.options[0].value;
            }
            saveSelectOptsToLS(selectEl, lsModelKey, lsOptsKey);
          }

          let transcribeModels = (resJson.transcribe_models && resJson.transcribe_models.length > 0)
            ? resJson.transcribe_models.filter(isTranscriptionModel)
            : allModels.filter(isTranscriptionModel);

          let ttsModels = (resJson.tts_models && resJson.tts_models.length > 0)
            ? resJson.tts_models
            : allModels.filter(isTtsModel);

          // Guarantee valid lists even if remote backend returned unusual response
          if (ttsModels.length === 0) {
            ttsModels = [
              { id: "gemini-3.1-flash-tts-preview", name: "Gemini 3.1 Flash TTS Preview — ⚡ Latest (Recommended)", description: "Latest TTS: low latency, 30 voices, streaming support, multi-speaker.", badge: "Recommended" },
              { id: "gemini-3.8-flash-lite-tts", name: "Gemini 3.8 Flash-Lite TTS — ⚡ Fast Synthesis (TTS)", description: "Lightweight Text-to-Speech model with ultra-low latency.", badge: "Fast TTS" },
              { id: "gemini-3.8-flash-tts", name: "Gemini 3.8 Flash TTS — 🔊 Speech Synthesis (TTS)", description: "Full-quality Text-to-Speech model.", badge: "TTS" },
              { id: "gemini-2.5-flash-preview-tts", name: "Gemini 2.5 Flash TTS Preview — 🚀 Fast (Free Tier)", description: "Fast and cost-effective speech synthesis with minimal latency.", badge: "Fast" },
              { id: "gemini-2.5-pro-preview-tts", name: "Gemini 2.5 Pro TTS Preview — 🧠 Studio Quality (Paid)", description: "Studio-quality speech synthesis — for podcasts and audiobooks. Paid tier only.", badge: "Pro" },
              { id: "gemini-3.1-flash-live-preview", name: "Gemini 3.1 Flash Live — 🎙️ Live Voice (Two-way Audio)", description: "Interactive real-time voice Live API model.", badge: "Live Voice" }
            ];
          }

          if (transcribeModels.length === 0) {
            transcribeModels = cachedTranscriberModels.filter(isTranscriptionModel);
          }

          populateSelect(optModel, transcribeModels, LS_TRANSCRIBE_MODEL, LS_TRANSCRIBE_OPTS);
          cachedTtsModels = ttsModels;
          if (optTtsModel) {
            const curTtsPrev = (optTtsModel.value && optTtsModel.value !== REFRESH_TTS_MODELS_VALUE)
              ? optTtsModel.value
              : (optTtsModel._prevValidModel || localStorage.getItem(LS_TTS_MODEL) || "gemini-3.1-flash-tts-preview");
            renderTtsModelOptions(optTtsModel, curTtsPrev);
            saveSelectOptsToLS(optTtsModel, LS_TTS_MODEL, LS_TTS_OPTS);
          }

          const updatedMsg = window.t ? window.t("transcriber.toast_models_updated", { transcribe: transcribeModels.length, tts: ttsModels.length }, `✓ Models updated: ${transcribeModels.length} for transcription, ${ttsModels.length} for synthesis`) : `✓ Models updated: ${transcribeModels.length} for transcription, ${ttsModels.length} for synthesis`;
          showToast(updatedMsg, 3000);
        } else {
          showToast(window.t ? window.t("transcriber.models_fetch_fail", {}, "⚠️ Failed to fetch models. Check your API key.") : "⚠️ Failed to fetch models. Check your API key.", 3500);
        }
      } catch (err) {
        console.error(err);
        showToast(window.t ? window.t("transcriber.models_fetch_err", {}, "⚠️ Error querying Gemini API models") : "⚠️ Error querying Gemini API models", 3500);
      } finally {
        btnFetchModels.disabled = false;
        btnFetchModels.textContent = originalText;
      }
    });
  }

  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const isNoTrans = optNoTranslate ? optNoTranslate.checked : false;
      const sourceLangVal = optSourceLang && optSourceLang.value ? optSourceLang.value : "auto";
      const targetLangVal = isNoTrans ? "none" : (optTargetLang && optTargetLang.value ? optTargetLang.value : "ru");

      const chosenTtsEng = optTtsEngine ? optTtsEngine.value : "piper";
      const normSaveLang = (targetLangVal || "ru").toLowerCase().trim().split(/[-_]/)[0];
      const effSaveLang = normSaveLang === "ua" ? "uk" : normSaveLang;
      if (chosenTtsEng === "silero" && targetLangVal !== "none" && !SILERO_SUPPORTED_LANGUAGES.includes(effSaveLang)) {
        showToast(
          window.t
            ? window.t("transcriber.silero_unsupported_toast", { lang: effSaveLang.toUpperCase() }, `⚠️ Language [${effSaveLang.toUpperCase()}] is not supported in Silero TTS. Choose Piper TTS or Gemini API.`)
            : `⚠️ Language [${effSaveLang.toUpperCase()}] is not supported in Silero TTS. Choose Piper TTS or Gemini API.`,
          4500
        );
        return;
      }
      if (chosenTtsEng === "supertonic" && targetLangVal !== "none" && !SUPERTONIC_SUPPORTED_LANGUAGES.includes(effSaveLang)) {
        showToast(
          window.t
            ? window.t("transcriber.supertonic_unsupported_toast", { lang: effSaveLang.toUpperCase() }, `⚠️ Язык [${effSaveLang.toUpperCase()}] не поддерживается в Supertonic 3 TTS. Выберите Piper TTS или Gemini API.`)
            : `⚠️ Язык [${effSaveLang.toUpperCase()}] не поддерживается в Supertonic 3 TTS. Выберите Piper TTS или Gemini API.`,
          4500
        );
        await checkAndPromptSupertonicModel(effSaveLang, null, (fallbackEng) => {
          if (optTtsEngine) optTtsEngine.value = fallbackEng;
          updatePiperStressVisibility(fallbackEng, effSaveLang);
          const optVoi = document.getElementById("optTtsVoice");
          const hint = document.getElementById("ttsVoiceHint");
          if (optVoi) populateVoiceSelect(optVoi, fallbackEng, effSaveLang, null, hint);
        });
        return;
      }

      const recEng = document.getElementById("optTranscriberEngine") ? document.getElementById("optTranscriberEngine").value : "gemini";
      const transEng = document.getElementById("optTranslationEngine") ? document.getElementById("optTranslationEngine").value : "gemini";
      const recInp = document.getElementById("optTranscriberRecApiKey");
      const transInp = document.getElementById("optTranscriberTransApiKey");
      if (recInp && recInp.value.trim()) {
        setTranscriberKey(recEng, recInp.value.trim());
      }
      if (transInp && transInp.value.trim()) {
        setTranscriberKey(transEng, transInp.value.trim());
      }
      try {
        localStorage.setItem("proxdmr_rec_engine", recEng);
        localStorage.setItem("proxdmr_trans_engine", transEng);
      } catch (_) {}

      const sKeys = window.transcriberSettings || {};
      const gemFlags = getEngineKeyModeFlags("gemini");
      const groqFlags = getEngineKeyModeFlags("groq");
      const selectedAsrModel = sanitizeGeminiAsrModel(optModel ? optModel.value : "");
      const selectedTtsModel = (chosenTtsEng === "groq")
        ? ((optTtsModel && optTtsModel.value) || "canopylabs/orpheus-v1-english")
        : sanitizeGeminiTtsModel((optTtsModel && optTtsModel.value && optTtsModel.value !== REFRESH_TTS_MODELS_VALUE) ? optTtsModel.value : (optTtsModel && optTtsModel._prevValidModel));
      if ((recEng === "gemini" || (transEng === "gemini" && targetLangVal !== "none")) && !selectedAsrModel) {
        showGeminiModelSelectionNotice("transcribe");
        return;
      }
      if (chosenTtsEng === "gemini" && !selectedTtsModel) {
        showGeminiModelSelectionNotice("tts");
        return;
      }
      const payload = {
        enabled: true,
        api_key: getCachedTranscriberKey("gemini"),
        api_keys: getEngineKeys("gemini"),
        gemini_use_first_key: gemFlags.useFirst,
        gemini_use_other_keys: gemFlags.useOther,
        gemini_use_first_key_only: Boolean(gemFlags.useFirst && !gemFlags.useOther),
        groq_api_key: getCachedTranscriberKey("groq"),
        groq_api_keys: getEngineKeys("groq"),
        groq_use_first_key: groqFlags.useFirst,
        groq_use_other_keys: groqFlags.useOther,
        groq_use_first_key_only: Boolean(groqFlags.useFirst && !groqFlags.useOther),
        model: selectedAsrModel,
        transcriber_engine: recEng,
        translation_engine: transEng,
        semantic_optimization: (optSemanticOptimization ? optSemanticOptimization.checked : false),
        source_lang: sourceLangVal,
        target_lang: targetLangVal,
        tts_engine: chosenTtsEng,
        tts_model: selectedTtsModel,
        tts_voice: (() => {
          const chosenEng = optTtsEngine ? optTtsEngine.value : "gemini";
          const rawV = (optTtsVoice && optTtsVoice.value && !optTtsVoice.value.startsWith("__download__")) ? optTtsVoice.value : "";
          const finalV = rawV || getRememberedTtsVoice(chosenEng, targetLangVal) || (sKeys && sKeys.tts_voice) || "auto";
          rememberTtsVoice(chosenEng, targetLangVal, finalV);
          return finalV;
        })(),
        tts_voices_by_engine: _loadRememberedTtsVoicesMap(),
        tts_speed: 1.0,
        tts_auto_speed: (optTtsAutoSpeed ? optTtsAutoSpeed.checked : false),
        tts_auto_speed_max: optTtsAutoSpeedMax ? Math.max(1.10, Math.min(1.70, parseFloat(optTtsAutoSpeedMax.value) || 1.40)) : 1.40,
        tts_ducking_level: (() => {
          const rawD = optTtsDucking ? parseFloat(optTtsDucking.value) : NaN;
          return Number.isFinite(rawD) ? (Math.max(0, Math.min(25, rawD)) / 100.0) : 0.03;
        })(),
        tts_pause_ducking_level: (() => {
          const rawP = optTtsPauseDucking ? parseFloat(optTtsPauseDucking.value) : NaN;
          return Number.isFinite(rawP) ? (Math.max(0, Math.min(25, rawP)) / 100.0) : 0.13;
        })(),
        tts_mute_others: optTtsMuteOthers ? optTtsMuteOthers.checked : true,
        tts_announce_callsign: (optTtsAnnounceCallsign ? optTtsAnnounceCallsign.checked : false),
        tts_skip_short_callsign: (optTtsSkipShortCallsign ? optTtsSkipShortCallsign.checked : true),
        tts_piper_use_stress: (optTtsPiperUseStress ? optTtsPiperUseStress.checked : true),
        tts_style: (document.getElementById("optTtsStyle") ? document.getElementById("optTtsStyle").value : "radio")
      };

      try {
        const resp = await fetch("/api/transcriber/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const resJson = await resp.json();
        if (resJson.status === "ok") {
          window.transcriberSettings = Object.assign({}, window.transcriberSettings, resJson.settings);
          if (resJson.settings) {
            if (resJson.settings.api_key) setTranscriberKey("gemini", resJson.settings.api_key);
            if (resJson.settings.groq_api_key) setTranscriberKey("groq", resJson.settings.groq_api_key);
          }
          const qAnnounce = document.getElementById("ttsQuickAnnounceCallsign");
          if (qAnnounce) qAnnounce.checked = Boolean(resJson.settings && resJson.settings.tts_announce_callsign);
          const qSkipShort = document.getElementById("ttsQuickSkipShortCallsign");
          if (qSkipShort && resJson.settings && resJson.settings.tts_skip_short_callsign !== undefined) {
            qSkipShort.checked = Boolean(resJson.settings.tts_skip_short_callsign);
          }
          const qPiperStress = document.getElementById("ttsQuickPiperStress");
          if (qPiperStress && resJson.settings && resJson.settings.tts_piper_use_stress !== undefined) {
            qPiperStress.checked = Boolean(resJson.settings.tts_piper_use_stress);
          }
          const popSemOpt = document.getElementById("popTxtSemanticOptimization");
          if (popSemOpt && resJson.settings && resJson.settings.semantic_optimization !== undefined) {
            popSemOpt.checked = Boolean(resJson.settings.semantic_optimization);
          }
          const qSolo = document.getElementById("ttsQuickSolo");
          if (qSolo) qSolo.checked = Boolean(resJson.settings && resJson.settings.tts_mute_others);
          const qStyle = document.getElementById("ttsQuickStyle");
          if (qStyle) qStyle.value = (resJson.settings && resJson.settings.tts_style) || "radio";
          refreshAllSlotTtsBadges();
          if (window.ttsAudioQueueManager) {
            window.ttsAudioQueueManager.syncIdleDucking(0.15);
          }
          showToast(window.t ? window.t("transcriber.settings_saved", {}, "✓ Настройки AI Транскрибатора сохранены") : "✓ Настройки AI Транскрибатора сохранены", 3000);
          if (typeof window.triggerModalSavePulse === "function") {
            window.triggerModalSavePulse(form, { closeSettings: false });
          }
        }
      } catch (err) {
        if (window._settingsModalAutoCloseTimer) {
          clearTimeout(window._settingsModalAutoCloseTimer);
          window._settingsModalAutoCloseTimer = null;
        }
        const modal = form.closest ? form.closest(".modal-content, .modal-dialog, #settingsModal") : null;
        if (modal) modal.classList.remove("modal-save-pulse");
        console.error(err);
        showToast(window.t ? window.t("transcriber.settings_save_err", {}, "⚠️ Ошибка сохранения настроек транскрибатора") : "⚠️ Ошибка сохранения настроек транскрибатора", 3500);
      }
    });
  }
}


// --- Module Exports ---
export {
  safeEscapeHtml,
  getSlotTranscribeKey,
  isSlotTranscribeActive,
  resolveTranscribeCallsign,
  formatCaptionEntryHtml,
  updateCallLogTranscription,
  handleCallTranscription,
  triggerSlotTranscribeError,
  handleTranscriptionError,
  updateSlotLangBadge,
  DEFAULT_TRANSCRIBER_MODELS,
  loadTranscriberModelsCache,
  getCurrentTranscriberModel,
  selectTranscriberModel,
  closeTranscriberModelPicker,
  positionModelPicker,
  openTranscriberModelPicker,
  setupSlotTranscribeClick,
  setupSlotLongPress,
  toggleSlotTranscribe,
  getMaximizedKey,
  alignTranscribeCardHeight,
  updateCardTranscribeLayout,
  setSlotMaximized,
  setupCaptionBoxLongPress,
  ensureCaptionFontControls,
  setupCaptionBoxPinchZoom,
  clearAllTranscribeLocalStorage,
  disableSlotTranscribe,
  disableHotspotTranscribe,
  disableAllTranscribe,
  syncCardSlotTranscribeUI,
  syncAllTranscribeSlotsToServer,
  initSlotTranscribeState,
  initTranscriberSettings,
  handleTtsSpeech,
  setupSlotTtsClick,
  setupRecTtsButton,
  toggleSlotTts,
  updateSlotTtsBadge,
  isSlotTtsActive,
  getSlotTtsKey,
  openTtsQuickSettingsPopover,
  closeTtsQuickSettingsPopover,
  openTxtQuickSettingsPopover,
  closeTxtQuickSettingsPopover,
  formatGeminiError,
  handleTtsError,
  TtsAudioQueueManager,
  GEMINI_TTS_VOICES,
  getGeminiTtsVoices,
  populateVoiceSelect,
  checkAndPromptPiperModel,
  checkAndPromptSileroModel,
  checkAndPromptSupertonicModel,
  SILERO_SUPPORTED_LANGUAGES,
  SUPERTONIC_SUPPORTED_LANGUAGES,
  SILERO_STRESS_SUPPORTED_LANGUAGES,
  isStageLocalEngine,
  SUPPORTED_TARGET_LANGUAGES,
  renderSourceLangSelect,
  renderTargetLangSelect,
  renderTranscriberModelOptions,
  renderTtsModelOptions,
  getLocalizedModelLabel,
  get3LetterLangCode,
  LANG_3LETTER_MAP,
  refreshAllSlotTtsBadges,
  syncTtsSoloMode,
  ensurePipelineStage,
  updateSlotPipelineVisibility,
  setPipelineStageState,
  handlePipelineStage,
  getCaptionFontSize,
  setCaptionFontSize,
  changeCaptionFontSize,
  TRANSCRIBER_MODELS_META,
  TTS_MODELS_META
};

if (typeof window !== "undefined") {
  try {
    setCaptionFontSize(getCaptionFontSize(), false);
  } catch (_) {}
  window.getCaptionFontSize = getCaptionFontSize;
  window.setCaptionFontSize = setCaptionFontSize;
  window.changeCaptionFontSize = changeCaptionFontSize;
  window.handleCallTranscription = handleCallTranscription;
  window.handleTranscriptionError = handleTranscriptionError;
  window.handleTtsError = handleTtsError;
  window.formatGeminiError = formatGeminiError;
  window.updateCallLogTranscription = updateCallLogTranscription;
  window.handleTtsSpeech = handleTtsSpeech;
  window.setupSlotTranscribeClick = setupSlotTranscribeClick;
  window.setupSlotTtsClick = setupSlotTtsClick;
  window.setupRecTtsButton = setupRecTtsButton;
  window.setupSlotLongPress = setupSlotLongPress;
  window.setupCaptionBoxLongPress = setupCaptionBoxLongPress;
  window.ensureCaptionFontControls = ensureCaptionFontControls;
  window.setupCaptionBoxPinchZoom = setupCaptionBoxPinchZoom;
  window.syncCardSlotTranscribeUI = syncCardSlotTranscribeUI;
  window.syncAllTranscribeSlotsToServer = syncAllTranscribeSlotsToServer;
  window.disableAllTranscribe = disableAllTranscribe;
  window.disableHotspotTranscribe = disableHotspotTranscribe;
  window.disableSlotTranscribe = disableSlotTranscribe;
  window.isSlotTranscribeActive = isSlotTranscribeActive;
  window.isSlotTtsActive = isSlotTtsActive;
  window.toggleSlotTranscribe = toggleSlotTranscribe;
  window.toggleSlotTts = toggleSlotTts;
  window.updateSlotTtsBadge = updateSlotTtsBadge;
  window.openTranscriberModelPicker = openTranscriberModelPicker;
  window.closeTranscriberModelPicker = closeTranscriberModelPicker;
  window.openTtsQuickSettingsPopover = openTtsQuickSettingsPopover;
  window.closeTtsQuickSettingsPopover = closeTtsQuickSettingsPopover;
  window.openTxtQuickSettingsPopover = openTxtQuickSettingsPopover;
  window.closeTxtQuickSettingsPopover = closeTxtQuickSettingsPopover;
  window.getCurrentTranscriberModel = getCurrentTranscriberModel;
  window.selectTranscriberModel = selectTranscriberModel;
  window.initSlotTranscribeState = initSlotTranscribeState;
  window.initTranscriberSettings = initTranscriberSettings;
  window.setSlotMaximized = setSlotMaximized;
  window.alignTranscribeCardHeight = alignTranscribeCardHeight;
  window.updateCardTranscribeLayout = updateCardTranscribeLayout;
  window.updateSlotLangBadge = updateSlotLangBadge;
  window.GEMINI_TTS_VOICES = GEMINI_TTS_VOICES;
  window.getGeminiTtsVoices = getGeminiTtsVoices;
  window.populateVoiceSelect = populateVoiceSelect;
  window.checkAndPromptPiperModel = checkAndPromptPiperModel;
  window.checkAndPromptSileroModel = checkAndPromptSileroModel;
  window.checkAndPromptSupertonicModel = checkAndPromptSupertonicModel;
  window.SILERO_SUPPORTED_LANGUAGES = SILERO_SUPPORTED_LANGUAGES;
  window.SUPERTONIC_SUPPORTED_LANGUAGES = SUPERTONIC_SUPPORTED_LANGUAGES;
  window.SILERO_STRESS_SUPPORTED_LANGUAGES = SILERO_STRESS_SUPPORTED_LANGUAGES;
  window.isStageLocalEngine = isStageLocalEngine;
  window.SUPPORTED_TARGET_LANGUAGES = SUPPORTED_TARGET_LANGUAGES;
  window.renderSourceLangSelect = renderSourceLangSelect;
  window.renderTargetLangSelect = renderTargetLangSelect;
  window.renderTranscriberModelOptions = renderTranscriberModelOptions;
  window.renderTtsModelOptions = renderTtsModelOptions;
  window.getLocalizedModelLabel = getLocalizedModelLabel;
  window.get3LetterLangCode = get3LetterLangCode;
  window.LANG_3LETTER_MAP = LANG_3LETTER_MAP;
  window.refreshAllSlotTtsBadges = refreshAllSlotTtsBadges;
  window.syncTtsSoloMode = syncTtsSoloMode;
  window.handlePipelineStage = handlePipelineStage;
  window.getCardVfoRow = getCardVfoRow;
  window.setPipelineStageState = setPipelineStageState;
  window.updateSlotPipelineVisibility = updateSlotPipelineVisibility;
  window.isAnySlotTtsActive = isAnySlotTtsActive;

  window.__proxdmr = window.__proxdmr || {};
  window.__proxdmr.handleCallTranscription = handleCallTranscription;
  window.__proxdmr.handleTranscriptionError = handleTranscriptionError;
  window.__proxdmr.updateCallLogTranscription = updateCallLogTranscription;
  window.__proxdmr.handleTtsSpeech = handleTtsSpeech;
  window.__proxdmr.toggleSlotTranscribe = toggleSlotTranscribe;
  window.__proxdmr.toggleSlotTts = toggleSlotTts;
  window.__proxdmr.setupRecTtsButton = setupRecTtsButton;
  window.__proxdmr.openTranscriberModelPicker = openTranscriberModelPicker;
  window.__proxdmr.closeTranscriberModelPicker = closeTranscriberModelPicker;
  window.__proxdmr.openTtsQuickSettingsPopover = openTtsQuickSettingsPopover;
  window.__proxdmr.closeTtsQuickSettingsPopover = closeTtsQuickSettingsPopover;
  window.__proxdmr.openTxtQuickSettingsPopover = openTxtQuickSettingsPopover;
  window.__proxdmr.closeTxtQuickSettingsPopover = closeTxtQuickSettingsPopover;
  window.__proxdmr.syncCardSlotTranscribeUI = syncCardSlotTranscribeUI;
  window.__proxdmr.syncAllTranscribeSlotsToServer = syncAllTranscribeSlotsToServer;
  window.__proxdmr.disableAllTranscribe = disableAllTranscribe;
  window.__proxdmr.disableAllTts = disableAllTts;
  window.__proxdmr.disableHotspotTranscribe = disableHotspotTranscribe;
  window.__proxdmr.disableSlotTranscribe = disableSlotTranscribe;
  window.__proxdmr.isSlotTranscribeActive = isSlotTranscribeActive;
  window.__proxdmr.isSlotTtsActive = isSlotTtsActive;
  window.__proxdmr.isAnySlotTtsActive = isAnySlotTtsActive;
  window.__proxdmr.alignTranscribeCardHeight = alignTranscribeCardHeight;
  window.__proxdmr.updateCardTranscribeLayout = updateCardTranscribeLayout;
  window.__proxdmr.populateVoiceSelect = populateVoiceSelect;
  window.__proxdmr.checkAndPromptPiperModel = checkAndPromptPiperModel;
  window.__proxdmr.checkAndPromptSileroModel = checkAndPromptSileroModel;
  window.__proxdmr.checkAndPromptSupertonicModel = checkAndPromptSupertonicModel;
  window.__proxdmr.renderSourceLangSelect = renderSourceLangSelect;
  window.__proxdmr.renderTargetLangSelect = renderTargetLangSelect;
  window.__proxdmr.renderTranscriberModelOptions = renderTranscriberModelOptions;
  window.__proxdmr.renderTtsModelOptions = renderTtsModelOptions;
  window.__proxdmr.getGeminiTtsVoices = getGeminiTtsVoices;
  window.__proxdmr.getLocalizedModelLabel = getLocalizedModelLabel;
  window.__proxdmr.get3LetterLangCode = get3LetterLangCode;
  window.__proxdmr.LANG_3LETTER_MAP = LANG_3LETTER_MAP;
  window.__proxdmr.refreshAllSlotTtsBadges = refreshAllSlotTtsBadges;
  window.__proxdmr.syncTtsSoloMode = syncTtsSoloMode;
  window.addEventListener("languageChanged", () => {
    try { renderSourceLangSelect(); } catch (_) {}
    try { renderTargetLangSelect(); } catch (_) {}
    try { renderTranscriberModelOptions(); } catch (_) {}
    try { renderTtsModelOptions(); } catch (_) {}
    try {
      const optVoiLc = document.getElementById("optTtsVoice");
      const optEngLc = document.getElementById("optTtsEngine");
      const sLc = window.transcriberSettings || {};
      const engLc = (optEngLc && optEngLc.value) || sLc.tts_engine || "piper";
      const langLc = resolveCurrentTargetLang();
      const voiLc = (optVoiLc && optVoiLc.value) || sLc.tts_voice || getRememberedTtsVoice(engLc, langLc);
      if (optVoiLc) populateVoiceSelect(optVoiLc, engLc, langLc, voiLc, document.getElementById("ttsVoiceHint"));
    } catch (_) {}
    try { refreshAllSlotTtsBadges(); } catch (_) {}
    try {
      document.querySelectorAll(".radio-card").forEach((c) => {
        try { syncCardSlotTranscribeUI(c); } catch (_) {}
      });
    } catch (_) {}
  });
}
