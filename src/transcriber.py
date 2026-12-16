import asyncio
import base64
import io
import json
import logging
import math
import re
import struct
import threading
import time
import urllib.error
import urllib.request
import wave
from collections import OrderedDict
from typing import Dict, Any, List, Optional, Callable, Tuple

try:
    import numpy as np
except ImportError:
    np = None

from tts_normalizer import (
    strip_callsigns_for_tts,
    clean_display_text,
    normalize_for_russian_tts,
    filter_hesitation_fillers,
    strip_json_artifacts,
    deduplicate_repeated_phrases,
    NOISE_PLACEHOLDER,
    is_noise_placeholder,
)
from tts_tempo_controller import (
    TtsTempoController,
    trim_wav_silence,
    time_stretch_wav_wsola,
    normalize_tts_wav_loudness,
    get_wav_duration_sec,
)

try:
    from i18n_backend import tr as _tr
except ImportError:
    from src.i18n_backend import tr as _tr

logger = logging.getLogger("proxdmr.transcriber")

LANG_NAMES: Dict[str, str] = {
    "ru": "Russian",
    "en": "English",
    "uk": "Ukrainian",
    "de": "German",
    "fr": "French",
    "es": "Spanish",
    "it": "Italian",
    "pl": "Polish",
    "pt": "Portuguese",
    "nl": "Dutch",
    "tr": "Turkish",
    "ja": "Japanese",
    "zh": "Chinese",
    "ko": "Korean",
    "cs": "Czech",
    "ro": "Romanian",
    "bg": "Bulgarian",
    "el": "Greek",
    "hu": "Hungarian",
    "sv": "Swedish",
    "no": "Norwegian",
    "fi": "Finnish",
    "da": "Danish",
    "he": "Hebrew",
    "ar": "Arabic",
    "none": "No translation"
}


LANG_NAME_TO_CODE: Dict[str, str] = {
    "russian": "ru", "english": "en", "ukrainian": "uk", "german": "de",
    "french": "fr", "spanish": "es", "italian": "it", "latvian": "lv",
    "polish": "pl", "japanese": "ja", "chinese": "zh", "portuguese": "pt",
    "dutch": "nl", "turkish": "tr", "czech": "cs", "hungarian": "hu",
    "swedish": "sv", "finnish": "fi", "norwegian": "no", "danish": "da",
    "hebrew": "he", "arabic": "ar"
}

LANG_NAMES_EN: Dict[str, str] = {
    "ru": "Russian",
    "en": "English",
    "uk": "Ukrainian",
    "de": "German",
    "fr": "French",
    "es": "Spanish",
    "it": "Italian",
    "pl": "Polish",
    "pt": "Portuguese",
    "nl": "Dutch",
    "tr": "Turkish",
    "ja": "Japanese",
    "zh": "Chinese",
    "ko": "Korean",
    "cs": "Czech",
    "ro": "Romanian",
    "bg": "Bulgarian",
    "el": "Greek",
    "hu": "Hungarian",
    "sv": "Swedish",
    "no": "Norwegian",
    "fi": "Finnish",
    "da": "Danish",
    "he": "Hebrew",
    "ar": "Arabic",
    "be": "Belarusian",
    "sk": "Slovak",
    "sl": "Slovenian",
    "hr": "Croatian",
    "sr": "Serbian",
    "lv": "Latvian",
    "lt": "Lithuanian",
    "et": "Estonian",
    "hi": "Hindi",
    "fa": "Persian",
    "th": "Thai",
    "vi": "Vietnamese",
    "id": "Indonesian",
    "ms": "Malay",
    "ca": "Catalan",
    "eu": "Basque",
    "gl": "Galician",
    "kk": "Kazakh",
    "ka": "Georgian",
    "hy": "Armenian",
    "az": "Azerbaijani",
    "none": "original language"
}

LANG_3LETTER_MAP: Dict[str, str] = {
    "ru": "RUS", "en": "ENG", "uk": "UKR", "de": "DEU",
    "fr": "FRA", "es": "ESP", "it": "ITA", "pl": "POL",
    "pt": "POR", "nl": "NLD", "tr": "TUR", "ja": "JPN",
    "zh": "CHN", "ko": "KOR", "cs": "CZE", "ro": "RON",
    "bg": "BUL", "el": "GRE", "hu": "HUN", "sv": "SWE",
    "no": "NOR", "fi": "FIN", "da": "DAN", "he": "HEB",
    "ar": "ARA", "be": "BEL", "ca": "CAT", "eu": "EUS",
    "gl": "GLG", "kk": "KAZ", "ka": "KAT", "hy": "HYE",
    "az": "AZE", "hi": "HIN", "th": "THA", "vi": "VIE",
    "id": "IND", "ms": "MSA", "hr": "HRV", "sr": "SRP",
    "sk": "SLK", "sl": "SLV", "lt": "LIT", "lv": "LAV",
    "et": "EST", "fa": "FAS"
}

try:
    try:
        from language_capabilities import (
            LANG_NAMES_EN_ALL as _CAP_NAMES_EN,
            LANG_3LETTER_ALL as _CAP_3LETTER,
            LANG_NAME_TO_CODE_ALL as _CAP_NAME_TO_CODE,
            normalize_lang_code as _cap_normalize_lang_code,
            resolve_asr_language as _cap_resolve_asr_language,
        )
    except ImportError:
        from src.language_capabilities import (
            LANG_NAMES_EN_ALL as _CAP_NAMES_EN,
            LANG_3LETTER_ALL as _CAP_3LETTER,
            LANG_NAME_TO_CODE_ALL as _CAP_NAME_TO_CODE,
            normalize_lang_code as _cap_normalize_lang_code,
            resolve_asr_language as _cap_resolve_asr_language,
        )
    LANG_NAMES_EN.update(_CAP_NAMES_EN)
    LANG_3LETTER_MAP.update(_CAP_3LETTER)
    LANG_NAME_TO_CODE.update(_CAP_NAME_TO_CODE)
    for _lc, _ln in _CAP_NAMES_EN.items():
        LANG_NAMES.setdefault(_lc, _ln)
except Exception:
    def _cap_normalize_lang_code(code: Optional[str]) -> str:
        raw = (code or "").strip().lower()
        return "" if raw in ("", "auto", "none") else raw[:2]

    def _cap_resolve_asr_language(source_iso2: Optional[str], asr_engine: str) -> Tuple[Optional[str], bool]:
        c = _cap_normalize_lang_code(source_iso2)
        return (c or None), False

RETIRED_GEMINI_ASR_SUBSTRINGS = (
    "gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-", "gemini-1.5-",
    "gemini-3.1-flash-lite-preview", "gemini-3-pro-preview",
)
RETIRED_GEMINI_TTS_SUBSTRINGS = (
    "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts",
    "gemini-2.5-pro-preview-tts", "gemini-3.1-flash-live-preview",
)


def is_retired_gemini_asr_model(model_id: Optional[str]) -> bool:
    m = (model_id or "").strip().lower()
    if not m or m == "gemini-2.5-flash-lite":
        return False
    return any(dep in m for dep in RETIRED_GEMINI_ASR_SUBSTRINGS)


def is_retired_gemini_tts_model(model_id: Optional[str]) -> bool:
    m = (model_id or "").strip().lower()
    if not m:
        return False
    return any(dep in m for dep in RETIRED_GEMINI_TTS_SUBSTRINGS)


DEFAULT_MODELS_DATA: List[Dict[str, Any]] = [
    {
        "id": "gemini-3.5-flash-lite",
        "name": "Gemini 3.5 Flash-Lite — 🚀 Ultra-fast (Recommended)",
        "description": "Minimum response latency, ideal for busy radio traffic and saving quota.",
        "badge": "Recommended",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Simultaneous Translation", "Ultra-Low Latency"]
    },
    {
        "id": "gemini-3.8-flash",
        "name": "Gemini 3.8 Flash — ⚡ Latest Flash",
        "description": "Most modern Flash series model for processing audio and text.",
        "badge": "Flash 3.8",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Simultaneous Translation"]
    },
    {
        "id": "gemini-4-hydrogen",
        "name": "Gemini 4 Hydrogen — ⚡ Gemini 4 Fast & Efficient",
        "description": "Fast next-generation Gemini 4 multimodal model with strong audio recognition and translation.",
        "badge": "Next Gen",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Simultaneous Translation", "Low Latency"]
    },
    {
        "id": "gemini-3.5-transcribe",
        "name": "Gemini 3.5 Transcribe — 🎙️ Speech Recognition (ASR)",
        "description": "Specialized Google audio model for automatic speech recognition.",
        "badge": "ASR",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "ASR"]
    },
    {
        "id": "gemini-3.6-flash",
        "name": "Gemini 3.6 Flash — ✨ Stable Flash (High Detail)",
        "description": "Stable Flash architecture with improved recognition of noisy speech and difficult callsigns.",
        "badge": "Next Gen",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Simultaneous Translation", "Noise Reduction"]
    },
    {
        "id": "gemini-4-argon",
        "name": "Gemini 4 Argon — 🧠 Gemini 4 Reasoning",
        "description": "Efficient Gemini 4 frontier reasoning model for difficult radio context and translation.",
        "badge": "Pro",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "High Translation Accuracy", "Deep Context"]
    },
    {
        "id": "gemini-4-neon",
        "name": "Gemini 4 Neon — 🧠 Gemini 4 Frontier",
        "description": "Frontier Gemini 4 model balancing speed and deep multimodal understanding.",
        "badge": "Pro",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Highest Translation Quality", "Deep Context"]
    },
    {
        "id": "gemini-4-carbon",
        "name": "Gemini 4 Carbon — 🧠 Gemini 4 Flagship",
        "description": "Strongest Gemini 4 reasoning model for maximum transcription and translation fidelity.",
        "badge": "Pro",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Highest Translation Quality", "Deep Context"]
    },
    {
        "id": "gemini-flash-latest",
        "name": "Gemini Flash Latest — 🔄 Always Current Flash",
        "description": "Automatically uses Google's latest stable Flash release.",
        "badge": "Auto-Update",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Simultaneous Translation", "Auto-Update"]
    },
    {
        "id": "gemini-flash-lite-latest",
        "name": "Gemini Flash-Lite Latest — 🔄 Always Current Lite",
        "description": "Automatically uses the latest lightweight Gemini Flash-Lite release.",
        "badge": "Auto-Update",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Simultaneous Translation", "Auto-Update"]
    },
    {
        "id": "gemini-3.1-flash-lite",
        "name": "Gemini 3.1 Flash-Lite — ⚡ Free Tier (Legacy until May 2027)",
        "description": "Fast lightweight model (scheduled replacement: Gemini 3.5 Flash-Lite).",
        "badge": "Free Tier",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Simultaneous Translation", "Ultra-Low Latency"]
    },
    {
        "id": "gemini-2.5-flash-lite",
        "name": "Gemini 2.5 Flash-Lite — ⚡ Stable Lite (Legacy)",
        "description": "Lightweight stable 2.5 model with low quota consumption.",
        "badge": "Lite 2.5",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Simultaneous Translation"]
    },
    {
        "id": "gemini-3.1-pro-preview",
        "name": "Gemini 3.1 Pro — 🧠 Pro (Maximum Accuracy)",
        "description": "Flagship Pro model with maximum quality and deep understanding of radio jargon.",
        "badge": "Pro",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "Highest Translation Quality", "Deep Context"]
    },
    {
        "id": "gemini-pro-latest",
        "name": "Gemini Pro Latest — 🧠 Current Pro",
        "description": "Latest release of Google's flagship Pro model.",
        "badge": "Pro",
        "category": "transcribe",
        "capabilities": ["Speech Recognition", "High Translation Accuracy"]
    }
]

DEFAULT_TTS_MODELS_DATA: List[Dict[str, Any]] = [
    {
        "id": "gemini-3.8-flash-lite-tts",
        "name": "Gemini 3.8 Flash-Lite TTS — ⚡ Fast Synthesis (Recommended)",
        "description": "Fast, cost-efficient Text-to-Speech model with ultra-low latency for live radio.",
        "badge": "Recommended",
        "category": "tts",
        "capabilities": ["Speech Synthesis", "Low Latency", "Text-to-Speech"]
    },
    {
        "id": "gemini-3.8-flash-tts",
        "name": "Gemini 3.8 Flash TTS — 🔊 High Quality Synthesis (TTS)",
        "description": "Flagship studio-grade Text-to-Speech model.",
        "badge": "TTS",
        "category": "tts",
        "capabilities": ["Speech Synthesis", "High Quality", "Text-to-Speech"]
    },
    {
        "id": "gemini-3.8-live",
        "name": "Gemini 3.8 Live — 🎙️ Live Voice (Two-Way Audio)",
        "description": "Stable low-latency voice model for Gemini Live API.",
        "badge": "Live Voice",
        "category": "tts",
        "capabilities": ["Real-time Speech Generation", "Live API"]
    }
]

DEFAULT_MODELS = [m["id"] for m in DEFAULT_MODELS_DATA]

_BADGE_I18N_KEYS: Dict[str, str] = {
    "Free Tier": "free_tier",
    "Recommended": "recommended",
    "Min Latency": "min_latency",
    "Free Preview": "free_preview",
    "Next Gen": "next_gen",
    "Flash 3.7": "flash_3_7",
    "Flash 3.8": "flash_3_8",
    "Auto-Update": "auto_update",
    "Flash 2.5": "flash_2_5",
    "Lite 2.5": "lite_2_5",
    "ASR": "asr",
    "Pro": "pro",
    "Fast TTS": "fast_tts",
    "TTS": "tts",
    "Fast": "fast",
    "Live Voice": "live_voice",
    "Live Translate": "live_translate",
    "Flash-Lite": "flash_lite",
    "Flash": "flash",
}

_CAP_I18N_KEYS: Dict[str, str] = {
    "Speech Recognition": "speech_recognition",
    "Simultaneous Translation": "simultaneous_translation",
    "Free Tier": "free_tier",
    "Ultra-Low Latency": "ultra_low_latency",
    "Low Latency": "low_latency",
    "Noise Reduction": "noise_reduction",
    "Auto-Update": "auto_update",
    "ASR": "asr",
    "Highest Translation Quality": "highest_translation_quality",
    "Deep Context": "deep_context",
    "High Translation Accuracy": "high_translation_accuracy",
    "Speech Synthesis": "speech_synthesis",
    "30 Voices": "30_voices",
    "Text-to-Speech": "tts",
    "High Quality": "high_quality",
    "Fast Response": "fast_response",
    "Studio Quality": "studio_quality",
    "Paid Tier": "paid_tier",
    "Real-time Speech Generation": "realtime_tts",
    "Live API": "live_api",
    "Live Audio": "live_audio",
}


def _localize_model_item(item: Dict[str, Any], lang: Optional[str] = None) -> Dict[str, Any]:
    out = dict(item)
    mid = str(item.get("id", "") or "")
    known_ids = {m["id"] for m in DEFAULT_MODELS_DATA} | {m["id"] for m in DEFAULT_TTS_MODELS_DATA}
    if mid in known_ids:
        safe_id = mid.replace(".", "_").replace("-", "_")
        out["name"] = _tr(f"transcriber.model_{safe_id}_name", lang=lang, fallback=item.get("name", mid))
        out["description"] = _tr(f"transcriber.model_{safe_id}_desc", lang=lang, fallback=item.get("description", ""))
    badge = item.get("badge", "")
    bkey = _BADGE_I18N_KEYS.get(badge)
    if bkey:
        out["badge"] = _tr(f"transcriber.badge_{bkey}", lang=lang, fallback=badge)
    out["capabilities"] = [
        _tr(f"transcriber.cap_{_CAP_I18N_KEYS[c]}", lang=lang, fallback=c) if c in _CAP_I18N_KEYS else c
        for c in (item.get("capabilities") or [])
    ]
    return out

PHONETIC_LETTERS_MAP: Dict[str, str] = {
    # English NATO & common DX phonetic words
    "ALPHA": "A", "ALFA": "A", "AMERICA": "A",
    "BRAVO": "B", "BOSTON": "B", "BAKER": "B",
    "CHARLIE": "C", "CANADA": "C",
    "DELTA": "D", "DENMARK": "D", "DAVID": "D",
    "ECHO": "E", "ENGLAND": "E",
    "FOXTROT": "F", "FOX": "F", "FLORIDA": "F",
    "GOLF": "G", "GERMANY": "G", "GEORGE": "G",
    "HOTEL": "H", "HONOLULU": "H", "HAWAII": "H", "HENRY": "H",
    "INDIA": "I", "ITALY": "I",
    "JULIETT": "J", "JULIET": "J", "JAPAN": "J",
    "KILO": "K", "KILOWATT": "K", "KENTUCKY": "K",
    "LIMA": "L", "LONDON": "L",
    "MIKE": "M", "MEXICO": "M", "MARY": "M",
    "NOVEMBER": "N", "NORWAY": "N",
    "OSCAR": "O", "ONTARIO": "O", "OCEAN": "O",
    "PAPA": "P", "PACIFIC": "P", "PETER": "P",
    "QUEBEC": "Q", "QUEEN": "Q",
    "ROMEO": "R", "RADIO": "R", "ROBERT": "R",
    "SIERRA": "S", "SUGAR": "S", "SANTIAGO": "S",
    "TANGO": "T", "TEXAS": "T", "TOKYO": "T",
    "UNIFORM": "U", "UNITED": "U",
    "VICTOR": "V", "VICTORIA": "V",
    "WHISKEY": "W", "WASHINGTON": "W",
    "XRAY": "X", "X-RAY": "X",
    "YANKEE": "Y", "YORK": "Y",
    "ZULU": "Z", "ZANZIBAR": "Z",

    # Russian phonetic transliterations / equivalents
    "АЛЬФА": "A",
    "БРАВО": "B",
    "ЧАРЛИ": "C",
    "ДЕЛЬТА": "D",
    "ЭХО": "E",
    "ФОКСТРОТ": "F", "ФОКС": "F",
    "ГОЛЬФ": "G",
    "ОТЕЛЬ": "H", "ХОТЕЛ": "H",
    "ИНДИЯ": "I",
    "ДЖУЛЬЕТ": "J", "ДЖУЛЬЕТТ": "J",
    "КИЛО": "K",
    "ЛИМА": "L",
    "МАЙК": "M",
    "НОЯБРЬ": "N", "НОВЕМБЕР": "N",
    "ОСКАР": "O",
    "ПАПА": "P",
    "КВЕБЕК": "Q",
    "РОМЕО": "R", "РАДИО": "R",
    "СЬЕРРА": "S", "СИЕРРА": "S", "ШУГАР": "S", "СУГАР": "S",
    "ТАНГО": "T",
    "УНИФОРМ": "U", "ЮНИФОРМ": "U",
    "ВИКТОР": "V",
    "ВИСКИ": "W", "УИСКИ": "W",
    "ИКС-РЭЙ": "X", "ИКСРЭЙ": "X", "РЕНТГЕН": "X",
    "ЯНКИ": "Y",
    "ЗУЛУ": "Z", "ЗУЛУС": "Z"
}

RADIO_JARGON_PHONETIC_RU: Dict[str, str] = {
    r"\bQTH\b": "Кю-Ти-Эйч",
    r"\bQSO\b": "Кю-Эс-О",
    r"\bQSL\b": "Кю-Эс-Эл",
    r"\bQRZ\b": "Кю-Эр-Зет",
    r"\bQRM\b": "Кю-Эр-Эм",
    r"\bQRN\b": "Кю-Эр-Эн",
    r"\bQRO\b": "Кю-Эр-О",
    r"\bQRP\b": "Кю-Эр-Пи",
    r"\bQRT\b": "Кю-Эр-Ти",
    r"\bQRX\b": "Кю-Эр-Икс",
    r"\bQRV\b": "Кю-Эр-Ви",
    r"\bQSY\b": "Кю-Эс-Вай",
    r"\bQSB\b": "Кю-Эс-Би",
    r"\b73\b": "семьдесят три",
    r"\b73['’]?s\b": "семьдесят три",
    r"\bseventy[- ]three\b": "семьдесят три",
    r"\b88\b": "восемьдесят восемь",
    r"\beighty[- ]eight\b": "восемьдесят восемь",
    r"\bCQ\b": "Цэ-Кю",
    r"\bCW\b": "Си-Дабл-ю",
    r"\bSSB\b": "Эс-Эс-Би",
    r"\bDX\b": "Ди-Экс",
    r"\bRST\b": "Эр-Эс-Ти",
    r"\bRS\b": "эр-эс",
    r"\bOM\b": "олд мэн",
    r"\bYL\b": "ян лэди",
    r"\bRoger\b": "роджер",
    r"\bРоджер\b": "роджер",
    r"\bUTC\b": "ю-ти-си",
    r"\bHi-Hi\b": "ха-ха",
    r"\b599\b": "пять-девять-девять",
    r"\b59\b": "пять-девять",
    r"\bfive[- ]nine\b": "пять-девять",
    r"\bfive[- ]nine[- ]nine\b": "пять-девять-девять",
}

RADIO_JARGON_PHONETIC_EN: Dict[str, str] = {
    r"\b73\b": "seventy-three",
    r"\b73['’]?s\b": "seventy-three",
    r"\b88\b": "eighty-eight",
    r"\b599\b": "five-nine-nine",
    r"\b59\b": "five-nine",
}

RADIO_JARGON_PHONETIC_UK: Dict[str, str] = {
    r"\b73\b": "сімдесят три",
    r"\b73['’]?s\b": "сімдесят три",
    r"\bseventy[- ]three\b": "сімдесят три",
    r"\b88\b": "вісімдесят вісім",
    r"\beighty[- ]eight\b": "вісімдесят вісім",
    r"\b599\b": "п'ять-дев'ять-дев'ять",
    r"\b59\b": "п'ять-дев'ять",
    r"\bfive[- ]nine\b": "п'ять-дев'ять",
    r"\bfive[- ]nine[- ]nine\b": "п'ять-дев'ять-дев'ять",
    r"\bQTH\b": "к'ю-ті-ейч",
    r"\bQSO\b": "к'ю-ес-о",
    r"\bQSL\b": "к'ю-ес-ел",
    r"\bRoger\b": "роджер",
    r"\bРоджер\b": "роджер",
}

RADIO_JARGON_PHONETIC_DE: Dict[str, str] = {
    r"\b73\b": "dreiundsiebzig",
    r"\b73['’]?s\b": "dreiundsiebzig",
    r"\bseventy[- ]three\b": "dreiundsiebzig",
    r"\b88\b": "achtundachtzig",
    r"\beighty[- ]eight\b": "achtundachtzig",
    r"\b599\b": "fünf-neun-neun",
    r"\b59\b": "fünf-neun",
    r"\bfive[- ]nine\b": "fünf-neun",
    r"\bfive[- ]nine[- ]nine\b": "fünf-neun-neun",
}

RADIO_JARGON_PHONETIC_ES: Dict[str, str] = {
    r"\b73\b": "setenta y tres",
    r"\b73['’]?s\b": "setenta y tres",
    r"\bseventy[- ]three\b": "setenta y tres",
    r"\b88\b": "ochenta y ocho",
    r"\beighty[- ]eight\b": "ochenta y ocho",
    r"\b599\b": "cinco-nueve-nueve",
    r"\b59\b": "cinco-nueve",
    r"\bfive[- ]nine\b": "cinco-nueve",
    r"\bfive[- ]nine[- ]nine\b": "cinco-nueve-nueve",
}

RADIO_JARGON_PHONETIC_FR: Dict[str, str] = {
    r"\b73\b": "soixante-treize",
    r"\b73['’]?s\b": "soixante-treize",
    r"\bseventy[- ]three\b": "soixante-treize",
    r"\b88\b": "quatre-vingt-huit",
    r"\beighty[- ]eight\b": "quatre-vingt-huit",
    r"\b599\b": "cinq-neuf-neuf",
    r"\b59\b": "cinq-neuf",
    r"\bfive[- ]nine\b": "cinq-neuf",
    r"\bfive[- ]nine[- ]nine\b": "cinq-neuf-neuf",
}

RADIO_JARGON_PHONETIC_IT: Dict[str, str] = {
    r"\b73\b": "settantatré",
    r"\b73['’]?s\b": "settantatré",
    r"\bseventy[- ]three\b": "settantatré",
    r"\b88\b": "ottantotto",
    r"\beighty[- ]eight\b": "ottantotto",
    r"\b599\b": "cinque-nove-nove",
    r"\b59\b": "cinque-nove",
    r"\bfive[- ]nine\b": "cinque-nove",
    r"\bfive[- ]nine[- ]nine\b": "cinque-nove-nove",
}

RADIO_JARGON_PHONETIC_PL: Dict[str, str] = {
    r"\b73\b": "siedemdziesiąt trzy",
    r"\b73['’]?s\b": "siedemdziesiąt trzy",
    r"\bseventy[- ]three\b": "siedemdziesiąt trzy",
    r"\b88\b": "osiemdziesiąt osiem",
    r"\beighty[- ]eight\b": "osiemdziesiąt osiem",
    r"\b599\b": "pięć-dziewięć-dziewięć",
    r"\b59\b": "pięć-dziewięć",
    r"\bfive[- ]nine\b": "pięć-dziewięć",
    r"\bfive[- ]nine[- ]nine\b": "pięć-dziewięć-dziewięć",
}

HAM_73_PHONETIC_BY_LANG: Dict[str, str] = {
    "ru": "семьдесят три",
    "en": "seventy-three",
    "uk": "сімдесят три",
    "de": "dreiundsiebzig",
    "es": "setenta y tres",
    "fr": "soixante-treize",
    "it": "settantatré",
    "pl": "siedemdziesiąt trzy",
    "pt": "setenta e três",
    "nl": "drieënzeventig",
    "tr": "yetmiş üç",
    "ja": "七十三",
    "zh": "七十三",
    "ko": "칠십삼",
    "cs": "sedmdesát tři",
    "ro": "șaptezeci și trei",
    "bg": "седемдесет и три",
    "el": "εβδομήντα τρία",
    "hu": "hetvenhárom",
    "sv": "sjuttiotre",
    "no": "syttitre",
    "fi": "seitsemänkymmentäkolme",
    "da": "treoghalvfjerds",
    "he": "שבעים ושלוש",
    "ar": "ثلاثة وسبعون",
}

HAM_88_PHONETIC_BY_LANG: Dict[str, str] = {
    "ru": "восемьдесят восемь",
    "en": "eighty-eight",
    "uk": "вісімдесят вісім",
    "de": "achtundachtzig",
    "es": "ochenta y ocho",
    "fr": "quatre-vingt-huit",
    "it": "ottantotto",
    "pl": "osiemdziesiąt osiem",
    "pt": "oitenta e oito",
    "nl": "achtentachtig",
    "tr": "seksen sekiz",
    "ja": "八十八",
    "zh": "八十八",
    "ko": "팔십팔",
    "cs": "osmdesát osm",
    "ro": "optzeci și opt",
    "bg": "осемдесет и осем",
    "el": "ογδόντα οκτώ",
    "hu": "nyolcvannyolc",
    "sv": "åttioåtta",
    "no": "syttifire",
    "fi": "kahdeksankymmentäkahdeksan",
    "da": "otteogfirs",
    "he": "שמונים ושמונה",
    "ar": "ثمانية وثمانون",
}

DIGITS_PHONETIC_RU: Dict[str, str] = {
    "1": "один", "2": "два", "3": "три", "4": "четыре",
    "5": "пять", "6": "шесть", "7": "семь", "8": "восемь", "9": "девять", "0": "ноль"
}

DIGITS_PHONETIC_EN: Dict[str, str] = {
    "1": "one", "2": "two", "3": "three", "4": "four",
    "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine", "0": "zero"
}

DIGITS_PHONETIC_DE: Dict[str, str] = {
    "1": "eins", "2": "zwei", "3": "drei", "4": "vier",
    "5": "fünf", "6": "sechs", "7": "sieben", "8": "acht", "9": "neun", "0": "null"
}

DIGITS_PHONETIC_ES: Dict[str, str] = {
    "1": "uno", "2": "dos", "3": "tres", "4": "cuatro",
    "5": "cinco", "6": "seis", "7": "siete", "8": "ocho", "9": "nueve", "0": "cero"
}

DIGITS_PHONETIC_FR: Dict[str, str] = {
    "1": "un", "2": "deux", "3": "trois", "4": "quatre",
    "5": "cinq", "6": "six", "7": "sept", "8": "huit", "9": "neuf", "0": "zéro"
}

DIGITS_PHONETIC_IT: Dict[str, str] = {
    "1": "uno", "2": "due", "3": "tre", "4": "quattro",
    "5": "cinque", "6": "sei", "7": "sette", "8": "otto", "9": "nove", "0": "zero"
}

DIGITS_PHONETIC_PL: Dict[str, str] = {
    "1": "jeden", "2": "dwa", "3": "trzy", "4": "cztery",
    "5": "pięć", "6": "sześć", "7": "siedem", "8": "osiem", "9": "dziewięć", "0": "zero"
}

DIGITS_PHONETIC_UK: Dict[str, str] = {
    "1": "один", "2": "два", "3": "три", "4": "чотири",
    "5": "п'ять", "6": "шість", "7": "сім", "8": "вісім", "9": "дев'ять", "0": "нуль"
}

TTS_TEST_PHRASES: Dict[str, str] = {
    "ru": "Всем радиолюбителям, семьдесят три! Проверка голосового синтеза ProxDMR.",
    "en": "To all radio amateurs, seventy-three! ProxDMR voice synthesis test.",
    "uk": "Всім радіоаматорам, сімдесят три! Перевірка голосового синтезу ProxDMR.",
    "de": "An alle Funkamateure, dreiundsiebzig! Test der ProxDMR-Sprachausgabe.",
    "fr": "À tous les radioamateurs, soixante-treize ! Test de synthèse vocale ProxDMR.",
    "es": "A todos los radioaficionados, setenta y tres! Prueba de síntesis de voz ProxDMR.",
    "it": "A tutti i radioamatori, settantatré! Test di sintesi vocale ProxDMR.",
    "pl": "Do wszystkich krótkofalowców, 73! Test syntezy mowy ProxDMR.",
    "pt": "A todos os radioamadores, 73! Teste de síntese de voz ProxDMR.",
    "nl": "Aan alle zendamateurs, 73! Test van ProxDMR-spraaksynthese.",
    "tr": "Tüm amatör telsizcilere, 73! ProxDMR ses sentezi testi.",
    "ja": "すべてのアマチュア無線家の皆様、73！ProxDMR音声合成テストです。",
    "zh": "致全体业余无线电爱好者，73！ProxDMR语音合成测试。",
    "ko": "모든 아마추어 무선사 여러분, 73! ProxDMR 음성 합성 테스트입니다.",
    "cs": "Všem radioamatérům, 73! Test hlasové syntézy ProxDMR.",
    "ro": "Către toți radioamatorii, 73! Test de sinteză vocală ProxDMR.",
    "bg": "До всички радиолюбители, 73! Проверка на гласовия синтез ProxDMR.",
    "el": "Προς όλους τους ραδιοερασιτέχνες, 73! Δοκιμή σύνθεσης φωνής ProxDMR.",
    "hu": "Minden rádióamatőrnek, 73! A ProxDMR beszédszintézis tesztje.",
    "sv": "Till alla radioamatörer, 73! Test av ProxDMR-talsyntes.",
    "no": "Til alle radioamatører, 73! Test av ProxDMR-talesyntese.",
    "fi": "Kaikille radioamatööreille, 73! ProxDMR-puhesynteesitesti.",
    "da": "Til alle radioamatører, 73! Test af ProxDMR-talesyntese.",
    "he": "לכל חובבי הרדיו, 73! בדיקת סינתזת דיבור ProxDMR.",
    "ar": "إلى جميع هواة اللاسلكي، 73! اختبار تركيب الصوت ProxDMR.",
}

def get_tts_test_phrase(lang: Optional[str] = "ru") -> str:
    """Returns an authentic radio-amateur test phrase in the specified target language."""
    if not lang or lang == "none":
        lang = "ru"
    code = lang.lower().strip()
    return TTS_TEST_PHRASES.get(code, TTS_TEST_PHRASES.get("en", "To all radio amateurs, 73! ProxDMR voice synthesis test."))

def normalize_signal_reports_for_tts(text: str, target_lang: str = "ru") -> str:
    """
    Normalizes amateur radio signal reports (RS / RST) to single digit pronunciation:
    e.g. 59 -> 'пять-девять', 599 -> 'пять-девять-девять', 59+20 -> 'пять-девять плюс двадцать'.
    Also converts spelled-out words (e.g. 'пятьдесят девять' -> 'пять-девять').
    """
    if not text:
        return ""
    is_ru = target_lang in ("ru", "rus", "none")
    is_en = target_lang in ("en", "eng")
    is_uk = target_lang in ("uk", "ukr")
    is_de = target_lang in ("de", "deu")
    is_es = target_lang in ("es", "esp")
    is_fr = target_lang in ("fr", "fra")
    is_it = target_lang in ("it", "ita")
    is_pl = target_lang in ("pl", "pol")
    if not (is_ru or is_en or is_uk or is_de or is_es or is_fr or is_it or is_pl):
        return text

    # 1. Spelled-out reports in words (if transcribed or translated into words)
    if is_ru:
        ru_spelled = [
            (r"\bпять\s+девяносто\s+девять\b", "пять-девять-девять"),
            (r"\bпять\s+восемьдесят\s+девять\b", "пять-восемь-девять"),
            (r"\bпять\s+семьдесят\s+девять\b", "пять-семь-девять"),
            (r"\bпятьдесят\s+девять\b", "пять-девять"),
            (r"\bпятьдесят\s+восемь\b", "пять-восемь"),
            (r"\bпятьдесят\s+семь\b", "пять-семь"),
            (r"\bпятьдесят\s+шесть\b", "пять-шесть"),
            (r"\bпятьдесят\s+пять\b", "пять-пять"),
            (r"\bпятьдесят\s+четыре\b", "пять-четыре"),
            (r"\bпятьдесят\s+три\b", "пять-три"),
            (r"\bпятьдесят\s+два\b", "пять-два"),
            (r"\bпятьдесят\s+один\b", "пять-один"),
            (r"\bсорок\s+четыре\b", "четыре-четыре"),
            (r"\bтридцать\s+три\b", "три-три"),
        ]
        for pat, repl in ru_spelled:
            text = re.sub(pat, repl, text, flags=re.IGNORECASE)
    elif is_en:
        en_spelled = [
            (r"\bfive\s+ninety\s+nine\b", "five-nine-nine"),
            (r"\bfifty[\s-]nine\b", "five-nine"),
            (r"\bfifty[\s-]eight\b", "five-eight"),
            (r"\bfifty[\s-]seven\b", "five-seven"),
            (r"\bfifty[\s-]six\b", "five-six"),
            (r"\bfifty[\s-]five\b", "five-five"),
        ]
        for pat, repl in en_spelled:
            text = re.sub(pat, repl, text, flags=re.IGNORECASE)

    # 2. Reports with plus decibels (59+20, 59 + 20, 5-9+20, 5/9+20, 59+10db, etc.)
    db_map_ru = {"10": "десять", "20": "двадцать", "30": "тридцать", "40": "сорок", "50": "пятьдесят", "60": "шестьдесят"}
    db_map_fr = {"10": "dix", "20": "vingt", "30": "trente", "40": "quarante", "50": "cinquante", "60": "soixante"}
    db_map_de = {"10": "zehn", "20": "zwanzig", "30": "dreißig", "40": "vierzig", "50": "fünfzig", "60": "sechzig"}
    db_map_es = {"10": "diez", "20": "veinte", "30": "treinta", "40": "cuarenta", "50": "cincuenta", "60": "sesenta"}
    db_map_it = {"10": "dieci", "20": "venti", "30": "trenta", "40": "quaranta", "50": "cinquanta", "60": "sessanta"}
    db_map_uk = {"10": "десять", "20": "двадцять", "30": "тридцять", "40": "сорок", "50": "п'ятдесят", "60": "шістдесят"}
    db_map_pl = {"10": "dziesięć", "20": "dwadzieścia", "30": "trzydzieści", "40": "czterdzieści", "50": "pięćdziesiąt", "60": "sześćdziesiąt"}
    db_map_en = {"10": "ten", "20": "twenty", "30": "thirty", "40": "forty", "50": "fifty", "60": "sixty"}

    def _repl_plus_db(m):
        db = m.group(1)
        if is_ru:
            r_part = "пять-девять"; plus_word = "плюс"; db_word = db_map_ru.get(db, db)
        elif is_fr:
            r_part = "cinq-neuf"; plus_word = "plus"; db_word = db_map_fr.get(db, db)
        elif is_de:
            r_part = "fünf-neun"; plus_word = "plus"; db_word = db_map_de.get(db, db)
        elif is_es:
            r_part = "cinco-nueve"; plus_word = "más"; db_word = db_map_es.get(db, db)
        elif is_it:
            r_part = "cinque-nove"; plus_word = "più"; db_word = db_map_it.get(db, db)
        elif is_uk:
            r_part = "п'ять-дев'ять"; plus_word = "плюс"; db_word = db_map_uk.get(db, db)
        elif is_pl:
            r_part = "pięć-dziewięć"; plus_word = "plus"; db_word = db_map_pl.get(db, db)
        else:
            r_part = "five-nine"; plus_word = "plus"; db_word = db_map_en.get(db, db)
        return f"{r_part} {plus_word} {db_word}"

    text = re.sub(r"\b(?:59|5[-/]9)\s*(?:\+|плюс|plus)\s*(\d{1,2})\s*(?:дб|db)?\b", _repl_plus_db, text, flags=re.IGNORECASE)

    # Plus without number: 59+, 59 +
    if is_ru:
        plus_solo = "пять-девять с плюсом"
    elif is_fr:
        plus_solo = "cinq-neuf plus"
    elif is_de:
        plus_solo = "fünf-neun plus"
    elif is_es:
        plus_solo = "cinco-nueve más"
    elif is_it:
        plus_solo = "cinque-nove più"
    elif is_uk:
        plus_solo = "п'ять-дев'ять з плюсом"
    elif is_pl:
        plus_solo = "pięć-dziewięć z plusem"
    else:
        plus_solo = "five-nine plus"
    text = re.sub(r"\b(?:59|5[-/]9)\s*\+", plus_solo, text, flags=re.IGNORECASE)

    # 3. Contextual spaced reports e.g. 'рапорт 5 9', 'оценка 5 9 9'
    if is_ru:
        digits_map = DIGITS_PHONETIC_RU
    elif is_uk:
        digits_map = DIGITS_PHONETIC_UK
    elif is_de:
        digits_map = DIGITS_PHONETIC_DE
    elif is_es:
        digits_map = DIGITS_PHONETIC_ES
    elif is_fr:
        digits_map = DIGITS_PHONETIC_FR
    elif is_it:
        digits_map = DIGITS_PHONETIC_IT
    elif is_pl:
        digits_map = DIGITS_PHONETIC_PL
    else:
        digits_map = DIGITS_PHONETIC_EN

    def _repl_spaced(m):
        prefix = m.group(1)
        d1 = digits_map.get(m.group(2), m.group(2))
        d2 = digits_map.get(m.group(3), m.group(3))
        d3 = digits_map.get(m.group(4)) if m.group(4) else None
        if d3:
            return f"{prefix} {d1}-{d2}-{d3}"
        return f"{prefix} {d1}-{d2}"

    text = re.sub(r"\b(рапорт|сигнал|оценка|прием|слышу|слышимость|rst|rs|report)\s+([1-5])\s+([1-9])(?:\s+([1-9]))?\b", _repl_spaced, text, flags=re.IGNORECASE)

    # 4. Formats with separators: 5-9-9, 5/9/9, 5-9, 5/9, 5-8, 5/8
    def _repl_sep3(m):
        d1 = digits_map.get(m.group(1), m.group(1))
        d2 = digits_map.get(m.group(2), m.group(2))
        d3 = digits_map.get(m.group(3), m.group(3))
        return f"{d1}-{d2}-{d3}"

    text = re.sub(r"\b([1-5])[-/]([1-9])[-/]([1-9])\b", _repl_sep3, text)

    def _repl_sep2(m):
        d1 = digits_map.get(m.group(1), m.group(1))
        d2 = digits_map.get(m.group(2), m.group(2))
        return f"{d1}-{d2}"

    text = re.sub(r"\b([1-5])[-/]([1-9])\b", _repl_sep2, text)

    # 5. Standard 3-digit RST reports: 599, 589, 579, 569, 559, 549, 539, 529, 519, 449, 339
    rst_reports = [
        "599", "589", "579", "569", "559", "549", "539", "529", "519",
        "449", "339"
    ]
    for r in rst_reports:
        d1 = digits_map.get(r[0], r[0])
        d2 = digits_map.get(r[1], r[1])
        d3 = digits_map.get(r[2], r[2])
        text = re.sub(rf"\b{r}\b", f"{d1}-{d2}-{d3}", text)

    # 6. Standard 2-digit RS reports: 59, 58, 57, 56, 55, 54, 53, 52, 51, 44, 33
    rs_reports = [
        "59", "58", "57", "56", "55", "54", "53", "52", "51",
        "44", "33"
    ]
    for r in rs_reports:
        d1 = digits_map.get(r[0], r[0])
        d2 = digits_map.get(r[1], r[1])
        text = re.sub(rf"\b{r}\b", f"{d1}-{d2}", text)

    return text

def prepare_text_for_tts(text: str, target_lang: str = "ru", callsign: str = "") -> str:
    """
    Prepares text for TTS speech synthesis:
    1. Removes all callsign tags <call>...</call>, explicit callsign and auto-detected callsigns completely.
    2. Normalizes signal reports (RS / RST) to single digit pronunciation (59 -> пять-девять, 599 -> пять-девять-девять).
    3. Normalizes amateur radio 73 / 88 numbers to spoken words strictly in the TARGET language.
    4. Phoneticizes radio jargon (Q-codes, CQ, Roger) according to target language pronunciation.
    5. Cleans up extra whitespace and punctuation.
    """
    if not text or is_noise_placeholder(text):
        return ""
    text = strip_json_artifacts(text)
    if not text or is_noise_placeholder(text):
        return ""
    # Strip callsigns and their tags (e.g. "<call>KD9CRD</call>", explicit callsign, or CALLSIGN_REGEX)
    clean = strip_callsigns_for_tts(text, callsign=callsign)
    # Normalize signal reports to single digit pronunciation
    clean = normalize_signal_reports_for_tts(clean, target_lang=target_lang)

    # Determine 2-letter lang code
    l_code = (target_lang or "ru").lower().strip()
    if l_code in ("none", "auto", ""):
        l_code = "ru"
    elif len(l_code) > 2:
        l_code = l_code[:2]

    # Universal 73 / 88 normalization for target language (no English "seventy-three" or "севенти фри"!)
    w_73 = HAM_73_PHONETIC_BY_LANG.get(l_code, "семьдесят три" if l_code == "ru" else "73")
    w_88 = HAM_88_PHONETIC_BY_LANG.get(l_code, "восемьдесят восемь" if l_code == "ru" else "88")

    clean = re.sub(r"\b73['’]?s?\b", w_73, clean, flags=re.IGNORECASE)
    clean = re.sub(r"\bseventy[- ]three\b", w_73, clean, flags=re.IGNORECASE)
    clean = re.sub(r"\b88['’]?s?\b", w_88, clean, flags=re.IGNORECASE)
    clean = re.sub(r"\beighty[- ]eight\b", w_88, clean, flags=re.IGNORECASE)

    # Phoneticize radio jargon for pronunciation
    if target_lang in ("ru", "rus", "none"):
        for pattern, replacement in RADIO_JARGON_PHONETIC_RU.items():
            clean = re.sub(pattern, replacement, clean, flags=re.IGNORECASE)
    elif target_lang in ("en", "eng"):
        for pattern, replacement in RADIO_JARGON_PHONETIC_EN.items():
            clean = re.sub(pattern, replacement, clean, flags=re.IGNORECASE)
    elif target_lang in ("uk", "ukr"):
        for pattern, replacement in RADIO_JARGON_PHONETIC_UK.items():
            clean = re.sub(pattern, replacement, clean, flags=re.IGNORECASE)
    elif target_lang in ("de", "deu"):
        for pattern, replacement in RADIO_JARGON_PHONETIC_DE.items():
            clean = re.sub(pattern, replacement, clean, flags=re.IGNORECASE)
    elif target_lang in ("es", "esp"):
        for pattern, replacement in RADIO_JARGON_PHONETIC_ES.items():
            clean = re.sub(pattern, replacement, clean, flags=re.IGNORECASE)
    elif target_lang in ("fr", "fra"):
        for pattern, replacement in RADIO_JARGON_PHONETIC_FR.items():
            clean = re.sub(pattern, replacement, clean, flags=re.IGNORECASE)
    elif target_lang in ("it", "ita"):
        for pattern, replacement in RADIO_JARGON_PHONETIC_IT.items():
            clean = re.sub(pattern, replacement, clean, flags=re.IGNORECASE)
    elif target_lang in ("pl", "pol"):
        for pattern, replacement in RADIO_JARGON_PHONETIC_PL.items():
            clean = re.sub(pattern, replacement, clean, flags=re.IGNORECASE)

    # Fully verbalize all remaining numbers, time expressions, currencies, percentages, and symbols in target language
    from tts_normalizer import verbalize_symbols_and_numbers_multilang, transliterate_latin_to_cyrillic
    clean = verbalize_symbols_and_numbers_multilang(clean, target_lang=l_code)
    if l_code in ("ru", "uk"):
        clean = transliterate_latin_to_cyrillic(clean)

    # Clean formatting and leading/trailing punctuation
    clean = re.sub(r"\s+", " ", clean).strip()
    clean = re.sub(r"\s+([,.:;!?])", r"\1", clean)
    clean = re.sub(r"^[,.:;!?\s]+", "", clean).strip()
    return clean

TTS_STYLE_CONFIG: Dict[str, Dict[str, Any]] = {
    "radio": {
        "prefix": "Say in a calm, flat, neutral, monotone radio operator tone: ",
        "temperature": 0.1,
    },
    "monotone": {
        "prefix": "Say in a strictly flat, monotone, unemotional voice without intonation: ",
        "temperature": 0.0,
    },
    "clear": {
        "prefix": "Say in a clear, professional, neutral broadcaster tone: ",
        "temperature": 0.2,
    },
    "natural": {
        "prefix": "",
        "temperature": 0.7,
    },
}

def resolve_tts_voice(requested_voice: str, gender: str = "male", pitch: str = "medium", last_voice: str = "", turn: int = 1) -> str:
    """
    Selects prebuilt Gemini TTS voice:
    - If requested_voice is specified and not 'auto', returns it.
    - If 'auto', resolves based on detected operator gender and pitch with contrastive dialogue voice alternation:
      * female: high -> Aoede/Zephyr, low -> Despina/Kore, otherwise -> Kore/Aoede/Leda
      * male/other: low -> Charon/Orus, high -> Fenrir/Puck, otherwise -> Charon/Puck/Iapetus
    """
    if requested_voice and requested_voice.lower() != "auto":
        return requested_voice

    g = (gender or "male").lower().strip()
    p = (pitch or "medium").lower().strip()

    if g == "female":
        if p == "high":
            pool = ["Aoede", "Zephyr", "Kore"]
        elif p == "low":
            pool = ["Despina", "Kore", "Leda"]
        else:
            pool = ["Kore", "Aoede", "Leda", "Zephyr"]
    else:
        if p == "low":
            pool = ["Charon", "Orus"]
        elif p == "high":
            pool = ["Fenrir", "Puck"]
        else:
            pool = ["Charon", "Puck", "Iapetus"]

    candidates = [v for v in pool if v != last_voice] or pool
    if turn == 2 and len(candidates) > 1:
        return candidates[-1]
    return candidates[0]

def clean_callsign_word(call: str) -> str:
    """Replaces trailing phonetic word with its letter, e.g. KD9CHARLIE -> KD9C."""
    for word, letter in sorted(PHONETIC_LETTERS_MAP.items(), key=lambda x: -len(x[0])):
        if call.endswith(word) and len(call) > len(word):
            call = call[:-len(word)] + letter
            break
    return call

def clean_transcription_text(text: str) -> str:
    """
    Cleans up transcription output:
    1. Fixes <call> tags ending with phonetic words (e.g. <call>KD9CHARLIE</call> -> <call>KD9C</call>).
    2. Converts untagged callsigns ending with phonetic words.
    3. Recognizes phonetic sequences (e.g. 'Чарли Радио Дельта' or 'Charlie Radio Delta' -> 'CRD').
    4. Merges prefix callsign with phonetic suffix (e.g. KD9C, CRD -> KD9CRD; KD9CRD, CRD -> KD9CRD).
    5. Deduplicates repeated callsigns.
    """
    if not text:
        return ""
    if is_noise_placeholder(text):
        return NOISE_PLACEHOLDER
    text = strip_json_artifacts(text)
    if not text:
        return ""
    if is_noise_placeholder(text):
        return NOISE_PLACEHOLDER

    # 1. Clean <call> tag contents ending with phonetic word (e.g. <call>KD9CHARLIE</call> -> <call>KD9C</call>)
    def fix_call_tag(m):
        c = m.group(1).strip()
        return f"<call>{clean_callsign_word(c.upper())}</call>"

    text = re.sub(r"<call>([^<]+)</call>", fix_call_tag, text, flags=re.IGNORECASE)

    # 2. Check untagged callsigns ending with phonetic word (e.g. KD9CHARLIE -> KD9C)
    for word, letter in sorted(PHONETIC_LETTERS_MAP.items(), key=lambda x: -len(x[0])):
        pattern = r"\b([A-Za-z]{1,2}\d[A-Za-z0-9]*)" + re.escape(word) + r"\b"
        text = re.sub(pattern, r"\1" + letter, text, flags=re.IGNORECASE)

    # 3. Detect sequences of 2+ phonetic words (e.g. 'Чарли Радио Дельта' or 'Charlie Radio Delta')
    sorted_words = sorted(PHONETIC_LETTERS_MAP.keys(), key=lambda x: -len(x))
    word_pattern = "|".join(re.escape(w) for w in sorted_words)
    phonetic_seq_regex = re.compile(
        r"\b(?:" + word_pattern + r")(?:\s*[,–-]?\s*(?:" + word_pattern + r"))+\b",
        re.IGNORECASE
    )

    def replace_phonetic_seq(match):
        seq = match.group(0)
        parts = re.split(r"[\s,–-]+", seq)
        letters = [PHONETIC_LETTERS_MAP[p.upper()] for p in parts if p.upper() in PHONETIC_LETTERS_MAP]
        return "".join(letters)

    text = phonetic_seq_regex.sub(replace_phonetic_seq, text)

    # 4. Merge callsign with suffix letters (e.g. KD9C, CRD -> KD9CRD; KD9CRD, CRD -> KD9CRD)
    def merge_call_and_letters(m):
        call = m.group(1).upper()
        letters = m.group(2).upper()
        if call.endswith(letters):
            return f"<call>{call}</call>"
        if len(letters) >= 2:
            if call.endswith(letters[0]):
                return f"<call>{call[:-1]}{letters}</call>"
            elif re.search(r"\d$", call):
                return f"<call>{call}{letters}</call>"
        return f"<call>{call}</call>, {letters}"

    # <call>TAG</call> followed by comma/dash/spaces and 2-4 uppercase letters
    text = re.sub(
        r"<call>([A-Za-z0-9]+)</call>\s*[,–-]\s*([A-Za-z]{2,4})\b",
        merge_call_and_letters,
        text
    )

    # Untagged call followed by comma/dash/spaces and 2-4 uppercase letters
    text = re.sub(
        r"\b([A-Za-z]{1,2}\d[A-Za-z0-9]*)\s*[,–-]\s*([A-Za-z]{2,4})\b",
        merge_call_and_letters,
        text
    )

    # 5. Remove redundant repetition: <call>KD9CRD</call>, KD9CRD or <call>KD9CRD</call>, <call>KD9CRD</call>
    text = re.sub(r"<call>([A-Za-z0-9]+)</call>\s*[,–-]?\s*(?:<call>)?\1(?:</call>)?", r"<call>\1</call>", text)

    # 6. Ensure no nested <call> tags
    while "<call><call>" in text or "</call></call>" in text:
        text = text.replace("<call><call>", "<call>").replace("</call></call>", "</call>")

    # 7. Strip standalone hesitation sounds ("э", "э-э", etc.)
    text = filter_hesitation_fillers(text)
    # 8. Deduplicate consecutive repeated phrases (1-5 words)
    text = deduplicate_repeated_phrases(text)

    return text.strip()


class SlotAudioBuffer:
    def __init__(self, hid: str, slot: int):
        self.hid = hid
        self.slot = slot
        self.pcm = bytearray()
        self.src_id: int = 0
        self.dst_id: int = 0
        self.callsign: str = ""
        self.call_id: str = ""
        self.speaker_turn: int = 1
        self.acoustic_pitch: str = "medium"
        self.last_speech_time: float = 0.0
        self.silence_frames: int = 0
        self.speech_frames: int = 0
        self.chunk_seq: int = 0
        self.active: bool = False

    def reset(self):
        self.pcm.clear()
        self.src_id = 0
        self.dst_id = 0
        self.callsign = ""
        self.call_id = ""
        self.speaker_turn = 1
        self.acoustic_pitch = "medium"
        self.last_speech_time = 0.0
        self.silence_frames = 0
        self.speech_frames = 0
        self.chunk_seq = 0
        self.active = False

    def feed_frame(
        self,
        pcm_bytes: bytes,
        src_id: int,
        callsign: str,
        call_id: str = "",
        speaker_turn: int = 1,
        acoustic_pitch: str = "medium",
        dst_id: int = 0
    ) -> Optional[Tuple[int, str, bytes, str, int, str, int]]:
        """
        Feeds 16-bit 8000 Hz PCM.
        Returns (src_id, callsign, pcm, call_id, speaker_turn, acoustic_pitch, dst_id) if a chunk is ready, else None.
        """
        if not self.active:
            self.reset()
            self.active = True
            self.dst_id = dst_id
            self.src_id = src_id
            self.callsign = callsign
            self.call_id = call_id
            self.speaker_turn = speaker_turn
            self.acoustic_pitch = acoustic_pitch

        # Detect speaker or session change (e.g. new PTT keying / new call_id on the same repeater)
        call_changed = bool(call_id and self.call_id and str(call_id) != str(self.call_id))
        src_changed = bool(src_id and self.src_id and src_id != self.src_id)
        if (call_changed or src_changed) and len(self.pcm) > 0:
            duration_sec = len(self.pcm) / (8000.0 * 2.0)
            prev_chunk = None
            if duration_sec >= 0.8 and (self.speech_frames >= 5 or len(self.pcm) >= 16000):
                prev_chunk = (
                    self.src_id,
                    self.callsign,
                    bytes(self.pcm),
                    self.call_id,
                    self.speaker_turn,
                    self.acoustic_pitch,
                    self.dst_id
                )
            self.reset()
            self.active = True
            self.dst_id = dst_id
            self.src_id = src_id
            self.callsign = callsign
            self.call_id = call_id
            self.speaker_turn = speaker_turn
            self.acoustic_pitch = acoustic_pitch
            self.pcm.extend(pcm_bytes)
            return prev_chunk

        if src_id and not self.src_id:
            self.src_id = src_id
        if dst_id and not self.dst_id:
            self.dst_id = dst_id
        if callsign and not self.callsign:
            self.callsign = callsign
        if call_id and not self.call_id:
            self.call_id = call_id
        if speaker_turn:
            self.speaker_turn = speaker_turn
        if acoustic_pitch:
            self.acoustic_pitch = acoustic_pitch

        self.pcm.extend(pcm_bytes)

        # Calculate RMS energy for speech activity detection
        num_samples = len(pcm_bytes) // 2
        if num_samples > 0:
            if np is not None:
                arr = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32)
                rms = float(np.sqrt(np.mean(arr * arr)))
            else:
                shorts = struct.unpack(f"<{num_samples}h", pcm_bytes)
                sum_sq = sum(s * s for s in shorts)
                rms = math.sqrt(sum_sq / num_samples)
        else:
            rms = 0.0

        if rms > 350.0:
            self.speech_frames += 1
            self.silence_frames = 0
            self.last_speech_time = time.time()
        else:
            self.silence_frames += 1

        duration_sec = len(self.pcm) / (8000.0 * 2.0)

        should_chunk = False
        if duration_sec >= 3.0 and (self.silence_frames * 0.06 >= 0.72) and (self.speech_frames >= 10):
            should_chunk = True
        elif duration_sec >= 12.0 and (self.speech_frames >= 10):
            should_chunk = True

        if should_chunk:
            c_pcm = self.extract_pcm()
            return (
                self.src_id,
                self.callsign,
                c_pcm,
                self.call_id,
                self.speaker_turn,
                self.acoustic_pitch,
                self.dst_id
            )

        return None

    def extract_pcm(self) -> bytes:
        chunk = bytes(self.pcm)
        self.pcm.clear()
        self.silence_frames = 0
        self.speech_frames = 0
        self.chunk_seq += 1
        return chunk

    def finalize(self) -> Optional[Tuple[int, str, bytes, str, int, str, int]]:
        """Called when transmission ends (PTT released / slot timeout)."""
        duration_sec = len(self.pcm) / (8000.0 * 2.0)
        if duration_sec >= 0.8 and (self.speech_frames >= 5 or len(self.pcm) >= 16000):
            res = (
                self.src_id,
                self.callsign,
                bytes(self.pcm),
                self.call_id,
                self.speaker_turn,
                self.acoustic_pitch,
                self.dst_id
            )
            self.reset()
            return res
        self.reset()
        return None


class GeminiTranscriberService:
    def __init__(self, broadcast_fn: Optional[Callable[[Dict[str, Any]], Any]] = None):
        self.broadcast_fn = broadcast_fn
        self.enabled: bool = False
        self.api_key: str = ""
        self.api_keys: List[str] = []
        self._key_index: int = 0
        self.gemini_use_first_key_only: bool = False
        self.gemini_use_first_key: bool = True
        self.gemini_use_other_keys: bool = True
        self.transcriber_engine: str = "groq"
        self.model: str = ""
        self.translation_engine: str = "groq"
        self.semantic_optimization: bool = False
        self.groq_api_key: str = ""
        self.groq_api_keys: List[str] = []
        self._groq_key_index: int = 0
        self.groq_use_first_key_only: bool = False
        self.groq_use_first_key: bool = True
        self.groq_use_other_keys: bool = True
        self._key_lock = threading.Lock()
        # (key, scope) -> monotonic expiry ts; scope="*" means global hard invalid ban (401/403)
        self._key_cooldowns: Dict[Tuple[str, str], float] = {}
        self.source_lang: str = "auto"
        self.target_lang: str = "ru"

        # TTS configuration
        self.tts_enabled: bool = False
        self.tts_engine: str = "piper"
        self.tts_model: str = ""
        self.tts_voice: str = "auto"
        self.tts_speed: float = 1.0
        self.tts_auto_speed: bool = False
        self.tts_auto_speed_max: float = 1.40
        self.tts_ducking_level: float = 0.03
        self._tempo_controller = TtsTempoController()
        self.tts_pause_ducking_level: float = 0.13
        self.tts_mute_others: bool = True
        self.tts_announce_callsign: bool = False
        self.tts_skip_short_callsign: bool = True
        self.tts_piper_use_stress: bool = True
        self.tts_style: str = "radio"
        self._announced_call_ids: OrderedDict = OrderedDict()
        self._tts_enabled_slots: set = set()

        # Rate limiter (sliding window, max 15 requests in 60 seconds)
        self._request_timestamps: List[float] = []
        self._rate_limit_lock = asyncio.Lock()

        # Audio buffers per (hid, slot)
        self._buffers: Dict[str, SlotAudioBuffer] = {}
        self._slot_dialogue_state: Dict[Tuple[str, int], dict] = {}
        self._slot_qso_context: Dict[Tuple[str, int], List[Dict[str, Any]]] = {}
        # Set of active (hid, slot) keys that have transcription turned ON
        self._enabled_slots: set = set()

    def configure(
        self,
        enabled: bool,
        api_key: str,
        model: str,
        target_lang: str,
        source_lang: str = "auto",
        api_keys: Optional[List[str]] = None,
        tts_enabled: bool = False,
        tts_engine: str = "piper",
        tts_model: str = "",
        tts_voice: str = "auto",
        tts_speed: float = 1.0,
        tts_auto_speed: bool = False,
        tts_auto_speed_max: float = 1.40,
        tts_ducking_level: float = 0.03,
        tts_pause_ducking_level: float = 0.13,
        tts_mute_others: bool = True,
        tts_announce_callsign: bool = False,
        tts_skip_short_callsign: bool = True,
        tts_piper_use_stress: bool = True,
        tts_style: str = "radio",
        transcriber_engine: str = "gemini",
        translation_engine: str = "gemini",
        semantic_optimization: bool = False,
        groq_api_key: str = "",
        groq_api_keys: Optional[List[str]] = None,
        gemini_use_first_key_only: bool = False,
        groq_use_first_key_only: bool = False,
        gemini_use_first_key: Optional[bool] = None,
        gemini_use_other_keys: Optional[bool] = None,
        groq_use_first_key: Optional[bool] = None,
        groq_use_other_keys: Optional[bool] = None
    ):
        prev_pool_sig = (
            tuple(self.api_keys),
            tuple(self.groq_api_keys),
            self.gemini_use_first_key,
            self.gemini_use_other_keys,
            self.groq_use_first_key,
            self.groq_use_other_keys,
        )

        self.api_keys = list(dict.fromkeys(k.strip() for k in (api_keys or []) if k and k.strip()))
        if not self.api_keys and api_key and api_key.strip():
            self.api_keys = [api_key.strip()]
        self.api_key = self.api_keys[0] if self.api_keys else (api_key or "").strip()
        if gemini_use_first_key is None and gemini_use_other_keys is None:
            self.gemini_use_first_key = True
            self.gemini_use_other_keys = not bool(gemini_use_first_key_only)
        else:
            self.gemini_use_first_key = True if gemini_use_first_key is None else bool(gemini_use_first_key)
            self.gemini_use_other_keys = True if gemini_use_other_keys is None else bool(gemini_use_other_keys)
            if not self.gemini_use_first_key and not self.gemini_use_other_keys:
                self.gemini_use_first_key = True
        self.gemini_use_first_key_only = bool(self.gemini_use_first_key and not self.gemini_use_other_keys)

        self.groq_api_keys = list(dict.fromkeys(k.strip() for k in (groq_api_keys or []) if k and k.strip()))
        if not self.groq_api_keys and groq_api_key and groq_api_key.strip():
            self.groq_api_keys = [groq_api_key.strip()]
        self.groq_api_key = self.groq_api_keys[0] if self.groq_api_keys else (groq_api_key or "").strip()
        if groq_use_first_key is None and groq_use_other_keys is None:
            self.groq_use_first_key = True
            self.groq_use_other_keys = not bool(groq_use_first_key_only)
        else:
            self.groq_use_first_key = True if groq_use_first_key is None else bool(groq_use_first_key)
            self.groq_use_other_keys = True if groq_use_other_keys is None else bool(groq_use_other_keys)
            if not self.groq_use_first_key and not self.groq_use_other_keys:
                self.groq_use_first_key = True
        self.groq_use_first_key_only = bool(self.groq_use_first_key and not self.groq_use_other_keys)

        new_pool_sig = (
            tuple(self.api_keys),
            tuple(self.groq_api_keys),
            self.gemini_use_first_key,
            self.gemini_use_other_keys,
            self.groq_use_first_key,
            self.groq_use_other_keys,
        )
        if new_pool_sig != prev_pool_sig:
            with self._key_lock:
                self._key_cooldowns.clear()

        self.transcriber_engine = (transcriber_engine or "groq").lower().strip()
        if self.transcriber_engine not in ("groq", "gemini", "rumble"):
            self.transcriber_engine = "groq"
        self.translation_engine = (translation_engine or "groq").lower().strip()
        if self.translation_engine not in ("groq", "gemini", "qwen"):
            self.translation_engine = "groq"
        self.semantic_optimization = bool(semantic_optimization)

        if self.transcriber_engine == "groq":
            self.enabled = bool(enabled and len(self.get_all_groq_keys()) > 0)
        elif self.transcriber_engine == "rumble":
            self.enabled = bool(enabled)
        else:
            self.enabled = bool(enabled and len(self.get_all_keys()) > 0)

        m = model.strip() if model and model.strip() else ""
        if is_retired_gemini_asr_model(m):
            m = ""
        self.model = m
        self.source_lang = (source_lang or "auto").strip().lower()
        self.target_lang = target_lang.strip() if target_lang and target_lang.strip() else "ru"
        self.tts_enabled = bool(tts_enabled)
        self.tts_engine = (tts_engine or "piper").lower().strip()
        if self.tts_engine not in ("gemini", "groq", "piper", "browser", "silero", "supertonic"):
            self.tts_engine = "piper"
        raw_tts_model = (tts_model or "").strip()
        if self.tts_engine == "groq":
            self.tts_model = raw_tts_model if (raw_tts_model and "orpheus" in raw_tts_model.lower()) else "canopylabs/orpheus-v1-english"
        else:
            if not raw_tts_model or "orpheus" in raw_tts_model.lower() or is_retired_gemini_tts_model(raw_tts_model):
                self.tts_model = ""
            else:
                self.tts_model = raw_tts_model
        self.tts_voice = tts_voice or "auto"
        self.tts_speed = float(tts_speed or 1.0)
        self.tts_auto_speed = bool(tts_auto_speed)
        self.tts_auto_speed_max = round(max(1.10, min(1.75, float(tts_auto_speed_max or 1.40))), 2)
        raw_d = float(tts_ducking_level if tts_ducking_level is not None else 0.03)
        if raw_d > 1.0:
            raw_d = raw_d / 100.0
        self.tts_ducking_level = round(max(0.0, min(0.25, raw_d)), 2)
        raw_pd = float(tts_pause_ducking_level if tts_pause_ducking_level is not None else 0.13)
        if raw_pd > 1.0:
            raw_pd = raw_pd / 100.0
        self.tts_pause_ducking_level = round(max(0.0, min(0.25, raw_pd)), 2)
        self.tts_mute_others = bool(tts_mute_others)
        self.tts_announce_callsign = bool(tts_announce_callsign)
        self.tts_skip_short_callsign = bool(tts_skip_short_callsign)
        self.tts_piper_use_stress = bool(tts_piper_use_stress)
        self.tts_style = (tts_style or "radio").lower().strip()

        if self.tts_engine == "piper":
            try:
                from piper_service import PiperService
                psrv = PiperService.get_instance()
                eff_l = (self.target_lang or "ru").lower().strip()
                if eff_l != "none":
                    v_lang = psrv.get_voice_lang(self.tts_voice)
                    if not self.tts_voice or self.tts_voice in ("auto", "Puck", "Charon", "Kore", "Fenrir", "Aoede", "Leda", "Zephyr", "Despina", "Achernar", "Orus", "Iapetus") or v_lang != eff_l:
                        new_v = psrv.get_installed_voice_for_lang(eff_l) or psrv.get_default_voice_for_lang(eff_l)
                        if new_v:
                            self.tts_voice = new_v
                    if self.tts_voice and psrv.is_voice_installed(self.tts_voice):
                        try:
                            loop = asyncio.get_running_loop()
                            loop.create_task(psrv.preload_voice_async(self.tts_voice))
                        except RuntimeError:
                            pass
            except Exception as e:
                logger.debug(f"[TRANSCRIBER] Piper configure voice check error: {e}")

        if self.enabled:
            try:
                from fast_lid_service import FastLidService
                FastLidService.get_instance().start_preload_background()
            except Exception as e:
                logger.debug(f"[TRANSCRIBER] FastLID preload trigger skipped: {e}")

        logger.info(
            f"[TRANSCRIBER] Configured: enabled={self.enabled}, engine={self.transcriber_engine}, "
            f"model={self.model}, trans_engine={self.translation_engine}, semantic_opt={self.semantic_optimization}, "
            f"target_lang={self.target_lang}, gemini_keys={len(self.api_keys)}, groq_keys={len(self.groq_api_keys)}, "
            f"tts={self.tts_enabled}/{self.tts_engine}/{self.tts_model}"
        )

    def is_enabled(self) -> bool:
        if not self.enabled:
            return False
        if self.transcriber_engine == "groq":
            return bool(self.get_all_groq_keys())
        elif self.transcriber_engine == "rumble":
            return True
        return bool(self.get_all_keys())

    def _select_pool_by_flags(self, raw_list: List[str], single_fallback: str, use_first: bool, use_other: bool) -> List[str]:
        full = list(raw_list) if raw_list else ([single_fallback] if single_fallback else [])
        if not full:
            return []
        if use_first and use_other:
            return full
        if use_first and not use_other:
            return [full[0]]
        if not use_first and use_other:
            # ВАЖНО: Ключ №1 (платный) строго исключён! Если ключей меньше 2 — пул пуст (НЕ трогать full[0]!).
            return full[1:] if len(full) > 1 else []
        return [full[0]]

    def get_all_keys(self) -> List[str]:
        return self._select_pool_by_flags(
            self.api_keys, self.api_key, self.gemini_use_first_key, self.gemini_use_other_keys
        )

    def get_all_groq_keys(self) -> List[str]:
        return self._select_pool_by_flags(
            self.groq_api_keys, self.groq_api_key, self.groq_use_first_key, self.groq_use_other_keys
        )

    def _mark_key_cooldown(self, key: str, seconds: float, reason: str = "", scope: str = "default"):
        if not key or seconds <= 0:
            return
        # 401/403 (seconds >= 1800) disables key globally across all operations;
        # 429/5xx cooldowns are scoped per operation (asr / translate / tts / semantic)
        eff_scope = "*" if seconds >= 1800.0 else (scope or "default")
        entry = (key, eff_scope)
        until = time.monotonic() + seconds
        with self._key_lock:
            prev = self._key_cooldowns.get(entry, 0.0)
            if until > prev:
                self._key_cooldowns[entry] = until
        masked = f"...{key[-6:]}" if len(key) > 6 else "***"
        logger.warning(f"[TRANSCRIBER] Key {masked} [{eff_scope}] placed on cooldown for {int(seconds)}s ({reason})")

    def _clear_key_cooldown(self, key: str, scope: str = "default"):
        if not key:
            return
        eff_scope = scope or "default"
        with self._key_lock:
            self._key_cooldowns.pop((key, eff_scope), None)
            self._key_cooldowns.pop((key, "*"), None)

    def _format_key_slot_label(self, key: str, is_groq: bool) -> str:
        full_list = self.groq_api_keys if is_groq else self.api_keys
        total = len(full_list)
        try:
            pos = full_list.index(key) + 1
        except ValueError:
            pos = 1
            total = max(1, total)
        masked = f"...{key[-6:]}" if len(key) > 6 else "***"
        return f"#{pos}/{total} ({masked})"

    def _pick_next_from_pool(
        self,
        keys: List[str],
        is_groq: bool,
        exclude: Optional[set] = None,
        scope: str = "default",
    ) -> str:
        if not keys:
            return ""
        eff_scope = scope or "default"
        prov = "GROQ" if is_groq else "GEMINI"
        if len(keys) == 1:
            only_key = keys[0]
            logger.info(f"[TRANSCRIBER] [KEY-RR] {prov} [{eff_scope}] -> {self._format_key_slot_label(only_key, is_groq)}")
            return only_key

        now_m = time.monotonic()
        excl = exclude or set()
        selected_key = ""
        fallback_rem = 0
        with self._key_lock:
            # Очистка истёкших карантинов
            expired = [ek for ek, ts in self._key_cooldowns.items() if ts <= now_m]
            for ek in expired:
                self._key_cooldowns.pop(ek, None)

            n = len(keys)
            start_idx = (self._groq_key_index if is_groq else self._key_index) % n

            # 1-й проход: строгий круговой перебор — берём следующий здоровый ключ от start_idx
            for offset in range(n):
                idx = (start_idx + offset) % n
                cand = keys[idx]
                if cand in excl:
                    continue
                if (cand, "*") not in self._key_cooldowns and (cand, eff_scope) not in self._key_cooldowns:
                    next_idx = (idx + 1) % n
                    if is_groq:
                        self._groq_key_index = next_idx
                    else:
                        self._key_index = next_idx
                    selected_key = cand
                    break

            if not selected_key:
                # 2-й проход (все неисключённые ключи на карантине):
                # порядок строго от start_idx по кругу; избегаем жёстко забаненных (401/403), если есть мягкие (429/5xx);
                # при близких таймерах (корзина 2с) сохраняется строгий Round-Robin без залипания на одном ключе.
                ordered = [keys[(start_idx + off) % n] for off in range(n) if keys[(start_idx + off) % n] not in excl]
                if not ordered:
                    ordered = [keys[(start_idx + off) % n] for off in range(n)]
                soft_only = [k for k in ordered if (k, "*") not in self._key_cooldowns]
                pool_fb = soft_only if soft_only else ordered

                def _cd_ts(k: str) -> float:
                    return max(
                        self._key_cooldowns.get((k, "*"), 0.0),
                        self._key_cooldowns.get((k, eff_scope), 0.0),
                    )

                selected_key = min(pool_fb, key=lambda k: int(_cd_ts(k) // 2.0))
                fallback_rem = max(0, int(round(_cd_ts(selected_key) - now_m)))
                best_pos = keys.index(selected_key)
                if is_groq:
                    self._groq_key_index = (best_pos + 1) % n
                else:
                    self._key_index = (best_pos + 1) % n

        label = self._format_key_slot_label(selected_key, is_groq)
        if fallback_rem > 0:
            logger.info(f"[TRANSCRIBER] [KEY-RR] {prov} [{eff_scope}] -> {label} [cooldown-fb, rem={fallback_rem}s]")
        else:
            logger.info(f"[TRANSCRIBER] [KEY-RR] {prov} [{eff_scope}] -> {label}")
        return selected_key

    def _get_next_key(self, exclude: Optional[set] = None, scope: str = "default") -> str:
        return self._pick_next_from_pool(self.get_all_keys(), is_groq=False, exclude=exclude, scope=scope)

    def _get_next_groq_key(self, exclude: Optional[set] = None, scope: str = "default") -> str:
        return self._pick_next_from_pool(self.get_all_groq_keys(), is_groq=True, exclude=exclude, scope=scope)

    def _classify_key_error(self, err: Optional[str]) -> Tuple[bool, float]:
        if not err:
            return False, 0.0
        low = str(err).lower()
        # 1) Невалидный / заблокированный / отозванный ключ -> глобальный карантин 30 мин + переключить ключ
        if any(t in low for t in (
            "http 401", "http 403", "api_key_invalid", "api key not valid",
            "invalid_api_key", "invalid api key", "permission_denied", "permission denied",
            "key expired", "suspended"
        )):
            return True, 1800.0
        # 2) Суточный лимит (RPD / Per Day Quota) -> карантин 10 мин (по scope) + переключить ключ
        if any(t in low for t in ("429", "quota", "resource_exhausted", "rate_limit", "rate limit", "too many requests")):
            if any(d in low for d in ("perday", "per_day", "per day", "daily", "rpd", "requests per day", "tokens per day")):
                return True, 600.0
            return True, 60.0
        # 3) Временный сбой шлюза/сервера/сети -> короткий карантин 10с (по scope) + попробовать следующий ключ
        if any(t in low for t in (
            "http 500", "http 502", "http 503", "http 504",
            "unavailable", "overloaded", "таймаут", "timeout", "timed out",
            "connection reset", "urlopen error", "remote end closed"
        )):
            return True, 10.0
        return False, 0.0

    def set_slot_enabled(self, hid: str, slot: int, enabled: bool):
        key = f"{hid}_{slot}"
        if enabled:
            self._enabled_slots.add(key)
        else:
            self._enabled_slots.discard(key)
            self._tts_enabled_slots.discard(key)
            self._tempo_controller.reset_slot(hid, slot)
            if key in self._buffers:
                self._buffers[key].reset()
        logger.info(f"[TRANSCRIBER] Slot {key} enabled={enabled} (total active: {len(self._enabled_slots)})")

    def set_slot_tts_enabled(self, hid: str, slot: int, enabled: bool):
        key = f"{hid}_{slot}"
        if enabled:
            self._tts_enabled_slots.add(key)
            # Auto-enable transcription if TTS is turned on
            self.set_slot_enabled(hid, slot, True)
        else:
            self._tts_enabled_slots.discard(key)
            self._tempo_controller.reset_slot(hid, slot)
        logger.info(f"[TRANSCRIBER] Slot {key} TTS enabled={enabled} (total active: {len(self._tts_enabled_slots)})")

    def is_slot_tts_enabled(self, hid: str, slot: int) -> bool:
        if not self.is_enabled():
            return False
        return f"{hid}_{slot}" in self._tts_enabled_slots

    def disable_all_slots(self):
        """Disables speech recognition and TTS on all slots across all hotspots and clears audio buffers."""
        prev_count = len(self._enabled_slots)
        self._enabled_slots.clear()
        self._tts_enabled_slots.clear()
        self._tempo_controller.reset_all()
        for buf in list(self._buffers.values()):
            try:
                buf.reset()
            except Exception:
                pass
        self._buffers.clear()
        logger.info(f"[TRANSCRIBER] All slots disabled ({prev_count} previously active) and audio buffers cleared")

    def disable_hotspot(self, hid: str):
        """Disables speech recognition for all slots on a specific hotspot and clears its audio buffers."""
        self.set_slot_enabled(hid, 1, False)
        self.set_slot_enabled(hid, 2, False)
        self.set_slot_tts_enabled(hid, 1, False)
        self.set_slot_tts_enabled(hid, 2, False)
        for slot in (1, 2):
            key = f"{hid}_{slot}"
            if key in self._buffers:
                try:
                    self._buffers[key].reset()
                except Exception:
                    pass
                self._buffers.pop(key, None)
        logger.info(f"[TRANSCRIBER] Disabled all transcribe/TTS slots for hotspot '{hid}'")

    def is_slot_enabled(self, hid: str, slot: int) -> bool:
        if not self.is_enabled():
            return False
        return f"{hid}_{slot}" in self._enabled_slots

    def _get_buffer(self, hid: str, slot: int) -> SlotAudioBuffer:
        key = f"{hid}_{slot}"
        if key not in self._buffers:
            self._buffers[key] = SlotAudioBuffer(hid, slot)
        return self._buffers[key]

    def feed_audio(
        self,
        hid: str,
        slot: int,
        src_id: int,
        callsign: str,
        pcm_bytes: bytes,
        call_id: str = "",
        speaker_turn: int = 1,
        acoustic_pitch: str = "medium",
        dst_id: int = 0
    ):
        if not self.is_slot_enabled(hid, slot):
            return

        buf = self._get_buffer(hid, slot)
        chunk_tuple = buf.feed_frame(
            pcm_bytes,
            src_id,
            callsign,
            call_id=call_id,
            speaker_turn=speaker_turn,
            acoustic_pitch=acoustic_pitch,
            dst_id=dst_id
        )
        if chunk_tuple:
            c_src, c_cs, c_pcm, c_cid, c_turn, c_pitch, c_dst = chunk_tuple
            asyncio.create_task(
                self._process_chunk(
                    hid, slot, c_src, c_cs, c_pcm,
                    is_final=False, call_id=c_cid,
                    speaker_turn=c_turn, acoustic_pitch=c_pitch,
                    dst_id=c_dst
                )
            )

    def on_call_ended(self, hid: str, slot: int, call_id: str = ""):
        if not self.is_slot_enabled(hid, slot):
            return

        buf = self._get_buffer(hid, slot)
        final_tuple = buf.finalize()
        if final_tuple:
            c_src, c_cs, c_pcm, c_cid, c_turn, c_pitch, c_dst = final_tuple
            cid = call_id or c_cid
            asyncio.create_task(
                self._process_chunk(
                    hid, slot, c_src, c_cs, c_pcm,
                    is_final=True, call_id=cid,
                    speaker_turn=c_turn, acoustic_pitch=c_pitch,
                    dst_id=c_dst
                )
            )


    def _post_multipart_groq_asr(
        self,
        wav_bytes: bytes,
        api_key: str,
        forced_lang_iso2: Optional[str] = None
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        import urllib.request, urllib.error, uuid, json
        boundary = f"----WebKitFormBoundary{uuid.uuid4().hex}"
        body = bytearray()
        body.extend(f"--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nwhisper-large-v3\r\n".encode("utf-8"))
        body.extend(f"--{boundary}\r\nContent-Disposition: form-data; name=\"response_format\"\r\n\r\nverbose_json\r\n".encode("utf-8"))
        body.extend(f"--{boundary}\r\nContent-Disposition: form-data; name=\"temperature\"\r\n\r\n0.0\r\n".encode("utf-8"))
        sl_info = self._source_lang_info()
        eff_iso2 = (sl_info[1] if sl_info else None) or (_cap_normalize_lang_code(forced_lang_iso2) or None)
        if eff_iso2:
            groq_asr_iso2, _groq_fb = _cap_resolve_asr_language(eff_iso2, "groq")
            if groq_asr_iso2:
                body.extend(f"--{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\n{groq_asr_iso2}\r\n".encode("utf-8"))
        body.extend(f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n".encode("utf-8"))
        body.extend(wav_bytes)
        body.extend(b"\r\n")
        body.extend(f"--{boundary}--\r\n".encode("utf-8"))

        req = urllib.request.Request(
            "https://api.groq.com/openai/v1/audio/transcriptions",
            data=bytes(body),
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "Authorization": f"Bearer {api_key}",
                "User-Agent": "ProxDMR/1.0"
            },
            method="POST"
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                text = (data.get("text") or "").strip()
                if eff_iso2:
                    lang = eff_iso2
                else:
                    raw_l = (data.get("language") or "ru").strip().lower()
                    lang = LANG_NAME_TO_CODE.get(raw_l, raw_l[:2])
                return {"text": text, "lang": lang}, None
        except urllib.error.HTTPError as e:
            err_msg = f"Groq HTTP {e.code}"
            try:
                err_data = json.loads(e.read().decode("utf-8", errors="replace"))
                if "error" in err_data and "message" in err_data["error"]:
                    err_code = err_data["error"].get("code") or ""
                    err_msg = f"Groq HTTP {e.code} ({err_code}): {err_data['error']['message']}"
            except Exception:
                pass
            return None, err_msg
        except Exception as e:
            return None, f"Groq: {e}"


    def _require_gemini_model(self) -> Tuple[Optional[str], Optional[str]]:
        """Validates that a non-retired Gemini ASR/translation model is explicitly chosen."""
        model_name = (self.model or "").strip()
        if model_name.startswith("models/"):
            model_name = model_name[len("models/"):]
        if not model_name or is_retired_gemini_asr_model(model_name):
            return None, _tr(
                "transcriber.gemini_model_required",
                fallback=(
                    "Gemini model is not selected. Open Transcriber Settings, refresh the model list, and choose a model. "
                    "Recommended: gemini-3.5-flash-lite (fast & economical), gemini-3.8-flash or gemini-4-hydrogen (higher accuracy), "
                    "or gemini-3.5-transcribe (dedicated ASR)."
                ),
            )
        return model_name, None

    def _require_gemini_tts_model(self, model: Optional[str] = None) -> Tuple[Optional[str], Optional[str]]:
        """Validates that a non-retired Gemini TTS model is explicitly chosen."""
        tts_model = ((model if model is not None else self.tts_model) or "").strip()
        if tts_model.startswith("models/"):
            tts_model = tts_model[len("models/"):]
        if not tts_model or "orpheus" in tts_model.lower() or is_retired_gemini_tts_model(tts_model):
            return None, _tr(
                "transcriber.gemini_tts_model_required",
                fallback=(
                    "Gemini TTS model is not selected. Open Speech Synthesis Settings, refresh the model list, and choose a model. "
                    "Recommended: gemini-3.8-flash-lite-tts (fast & economical) or gemini-3.8-flash-tts (maximum quality)."
                ),
            )
        return tts_model, None

    def _post_groq_json_prompt(
        self,
        sys_prompt: str,
        user_prompt: str,
        api_key: str,
        max_tokens: int = 350
    ) -> Tuple[Optional[str], Optional[str]]:
        import urllib.request, urllib.error, json
        candidate_models = ["qwen/qwen3.8-27b", "openai/gpt-oss-20b", "openai/gpt-oss-120b"]
        last_err = None
        for cand_model in candidate_models:
            payload = {
                "model": cand_model,
                "messages": [
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": user_prompt}
                ],
                "temperature": 0.0,
                "response_format": {"type": "json_object"},
                "max_tokens": max_tokens
            }
            req = urllib.request.Request(
                "https://api.groq.com/openai/v1/chat/completions",
                data=json.dumps(payload).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {api_key}",
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ProxDMR/1.0"
                },
                method="POST"
            )
            try:
                with urllib.request.urlopen(req, timeout=10) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    content = data.get("choices", [{}])[0].get("message", {}).get("content", "").strip()

                    # Strip markdown code blocks if model wrapped JSON in ```json ... ```
                    raw_json = content
                    if "```" in raw_json:
                        m = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", raw_json)
                        if m:
                            raw_json = m.group(1).strip()

                    parsed = None
                    try:
                        parsed = json.loads(raw_json)
                    except Exception:
                        pass

                    if isinstance(parsed, dict):
                        if "error" in parsed:
                            err_text = str(parsed.get("error", "")).strip()
                            logger.warning(f"[TRANSCRIBER] Groq translate model refusal: {err_text}")
                            return None, f"Groq Model Refusal: {err_text}"

                        for tr_key in ("text", "translation", "translated_text"):
                            if tr_key in parsed and isinstance(parsed[tr_key], str):
                                return parsed[tr_key].strip(), None

                        logger.warning(f"[TRANSCRIBER] Groq translate JSON missing 'text' key: {raw_json}")
                        return None, "Groq translation missing text field"

                    if raw_json.startswith("{") or "error" in raw_json.lower() or "incomplete" in raw_json.lower():
                        return None, f"Groq invalid translation output: {raw_json}"

                    if raw_json:
                        return raw_json, None

                    return None, "Groq returned empty translation"
            except urllib.error.HTTPError as e:
                err_msg = f"Groq Translate HTTP {e.code}"
                try:
                    err_data = json.loads(e.read().decode("utf-8", errors="replace"))
                    if "error" in err_data and "message" in err_data["error"]:
                        err_code = err_data["error"].get("code") or ""
                        err_msg = f"Groq Translate HTTP {e.code} ({err_code}): {err_data['error']['message']}"
                except Exception:
                    pass
                last_err = err_msg
                # Продолжать перебор модели ТОЛЬКО если сама модель не найдена/устарела (не когда битый ключ 401/403!)
                if e.code in (400, 404) and any(t in err_msg.lower() for t in ("model", "decommissioned", "not_found", "not exist", "does not exist")):
                    continue
                return None, err_msg
            except Exception as e:
                last_err = f"Groq Translate: {e}"
        return None, last_err

    def _post_groq_json_prompt_with_retry(
        self,
        sys_prompt: str,
        user_prompt: str,
        max_tokens: int = 350,
        scope: str = "semantic"
    ) -> Tuple[Optional[str], Optional[str]]:
        keys = self.get_all_groq_keys()
        if not keys:
            if self.groq_api_keys and not self.groq_use_first_key and self.groq_use_other_keys and len(self.groq_api_keys) < 2:
                return None, _tr("transcriber.no_extra_groq_keys", fallback="No additional Groq keys (#2+) in list: add free keys or enable key #1")
            return None, _tr("transcriber.no_groq_key", fallback="Groq API key is not configured")
        attempts = 1 if len(keys) == 1 else min(len(keys), 50)
        last_err = None
        tried_keys: set = set()
        for _ in range(attempts):
            key = self._get_next_groq_key(exclude=tried_keys, scope=scope)
            if not key:
                break
            tried_keys.add(key)
            res, err = self._post_groq_json_prompt(sys_prompt, user_prompt, key, max_tokens=max_tokens)
            if not err and res:
                self._clear_key_cooldown(key, scope=scope)
                return res, None
            last_err = err
            should_switch, cd_sec = self._classify_key_error(err)
            if cd_sec > 0 and len(keys) > 1:
                self._mark_key_cooldown(key, cd_sec, str(err)[:80], scope=scope)
            if should_switch and len(keys) > 1:
                logger.warning(f"[TRANSCRIBER] Groq Chat key ...{key[-6:] if len(key)>6 else key} error ({err}). Switching key...")
                continue
            else:
                break
        return None, last_err

    def _post_groq_translate(
        self,
        text: str,
        source_lang: str,
        target_lang: str,
        api_key: str,
        context_block: str = ""
    ) -> Tuple[Optional[str], Optional[str]]:
        source_lang_en = self._resolve_lang_name_en(source_lang)
        target_lang_en = self._resolve_lang_name_en(target_lang)
        sys_prompt = self._build_stage2_translation_instruction(
            source_lang_en,
            target_lang_en,
            semantic_optimization=self.semantic_optimization
        )
        ctx_prefix = f"{context_block}\n\n" if context_block else ""
        user_prompt = f"{ctx_prefix}Translate this amateur radio transmission from {source_lang_en} into {target_lang_en}:\n{text}"
        return self._post_groq_json_prompt(sys_prompt, user_prompt, api_key, max_tokens=350)

    def _pcm_to_wav(self, pcm_bytes: bytes, sample_rate: int = 8000) -> bytes:
        bio = io.BytesIO()
        with wave.open(bio, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(sample_rate)
            wav.writeframes(pcm_bytes)
        return bio.getvalue()

    async def _check_rate_limit(self) -> bool:
        active_keys = self.get_all_keys()
        if self.gemini_use_first_key and not self.gemini_use_other_keys:
            max_rpm = 120  # Платный / выделенный ключ №1 — не душим 15 RPM лимитом бесплатного тира
        else:
            max_rpm = max(15, len(active_keys) * 15)
        async with self._rate_limit_lock:
            now = time.time()
            self._request_timestamps = [t for t in self._request_timestamps if now - t < 60.0]
            if len(self._request_timestamps) >= max_rpm:
                logger.warning(
                    f"[TRANSCRIBER] Rate limit reached: {len(self._request_timestamps)}/{max_rpm} reqs in last 60s. Skipping."
                )
                return False
            self._request_timestamps.append(now)
            return True

    def _source_lang_info(self) -> Optional[Tuple[str, str, str]]:
        sl = getattr(self, "source_lang", "auto") or "auto"
        iso_2 = _cap_normalize_lang_code(sl)
        if not iso_2:
            return None
        name_en = LANG_NAMES_EN.get(iso_2, iso_2.upper())
        iso_3 = LANG_3LETTER_MAP.get(iso_2, iso_2.upper())
        return (name_en, iso_2, iso_3)

    def _build_stage1_asr_instruction(self, source_lang_name: Optional[str] = None) -> str:
        lang_directive = f"IN {source_lang_name.upper()}" if source_lang_name else "IN THE ORIGINAL LANGUAGE SPOKEN"
        return (
            "You are a professional, highly disciplined speech-to-text transcriber specializing in amateur radio communications (DMR / Ham Radio).\n"
            f"Your task is to listen to the amateur radio operator's voice transmission and return an accurate, verbatim transcription {lang_directive} without translation.\n\n"
            "VOICE CHARACTERISTICS DETECTION:\n"
            "- Determine the speaker's biological voice gender: 'male' or 'female'. If uncertain, use 'male'.\n"
            "- Determine the speaker's vocal pitch/timbre: 'low', 'medium', or 'high'. If uncertain, use 'medium'.\n\n"
            "TRANSCRIPTION COMPLETENESS:\n"
            "- Transcribe every intelligible word accurately in the original spoken language without omission or translation.\n\n"
            "PRIMARY RULE: CALLSIGN RECOGNITION, SUFFIX REPETITION AND ASSEMBLY\n"
            "In radio communications, operators state their callsigns and frequently repeat the suffix letters using NATO/ITU phonetic words "
            "(e.g. 'KD9CRD, Charlie Radio Delta', or 'KD9C, Charlie Radio Delta', or 'Kilo Delta Nine Charlie Radio Delta').\n"
            "- CRITICAL: Callsigns consist of 1-2 prefix letters, 1 digit, and 1-3 suffix letters (e.g. KD9CRD).\n"
            "- Phonetic words (Charlie, Radio, Delta, etc.) represent INDIVIDUAL LETTERS ('C', 'R', 'D'). They are NEVER full words in a callsign (NEVER write '<call>KD9CHARLIE</call>').\n"
            "- Phonetic words used to spell or confirm letters MUST NEVER BE TRANSLATED into Russian or other languages (NEVER write 'Чарли Радио Дельта')!\n"
            "- Redundant phonetic repetition of the callsign suffix ('Charlie Radio Delta' right after 'KD9CRD' or 'KD9C') MUST BE ASSEMBLED directly into the callsign: '<call>KD9CRD</call>'. Do NOT repeat the letters or phonetic words in the text.\n"
            "- WHENEVER YOU HEAR A SEQUENCE OF PHONETIC WORDS AND DIGITS, IT IS A RADIO CALLSIGN!\n"
            "  Always assemble sequences of phonetic letter words and digits into a single standard callsign in UPPERCASE LATIN LETTERS "
            "and wrap it in the <call>CALLSIGN</call> tag (e.g. <call>RF5LI</call>, <call>KD9CRD</call>).\n\n"
            "PHONETIC WORDS DICTIONARY FOR CALLSIGN LETTERS (NATO, Romance, DX):\n"
            "A: Alpha, Alfa, America; B: Bravo, Boston; C: Charlie, Canada; D: Delta, Denmark; E: Echo, England; "
            "F: Foxtrot, Fox; G: Golf, Germany; H: Hotel, Honolulu; I: India, Italy; J: Juliett, Juliet, Japan; "
            "K: Kilo, Kilowatt; L: Lima, London; M: Mike, Mexico; N: November, Norway; O: Oscar, Ontario; "
            "P: Papa, Pacific; Q: Quebec; R: Radio, Romeo; S: Sierra, Sugar; T: Tango, Texas; U: Uniform, United; "
            "V: Victor, Victoria; W: Whiskey, Washington; X: X-ray; Y: Yankee; Z: Zulu, Zanzibar.\n\n"
            "ADDITIONAL REQUIREMENTS:\n"
            "1. Always format callsigns in UPPERCASE LATIN LETTERS wrapped in <call>CALLSIGN</call>.\n"
            "2. Preserve amateur radio jargon, Q-codes (73, QTH, QSO, QSL, Roger) and RST signal reports (59, 599, 58, 57, 59+20, etc.) without alteration. Keep signal reports as digits, NEVER write them out in words.\n"
            "3. Ignore radio static, noise bursts, clicks, and filler sounds. If no intelligible speech is detected, return an empty text field.\n"
            "4. Response MUST strictly be in valid JSON format:\n"
            '{"lang": "3-letter uppercase ISO language code of original speech (e.g. RUS, ENG, SPA, FRA, DEU, UKR, etc.)", "gender": "male or female", "pitch": "low, medium, or high", "text": "verbatim transcription in original spoken language with callsigns in <call>...</call>"}'
        )

    @staticmethod
    def _resolve_lang_name_en(lang_code: Optional[str]) -> str:
        raw = (lang_code or "").strip().lower()
        if not raw or raw in ("---", "auto", "none", "unknown"):
            return "the original spoken language"
        if raw in LANG_NAMES_EN:
            return LANG_NAMES_EN[raw]
        iso3_aliases = {
            "spa": "es", "esp": "es",
            "ger": "de", "deu": "de",
            "fre": "fr", "fra": "fr",
            "dut": "nl", "nld": "nl",
            "chi": "zh", "zho": "zh", "chn": "zh",
            "gre": "el", "ell": "el",
            "cze": "cs", "ces": "cs",
            "slo": "sk", "slk": "sk",
            "rum": "ro", "ron": "ro",
            "ukr": "uk", "rus": "ru", "eng": "en",
            "jpn": "ja", "kor": "ko", "por": "pt",
            "pol": "pl", "ita": "it", "tur": "tr",
            "hun": "hu", "swe": "sv", "nor": "no",
            "fin": "fi", "dan": "da", "heb": "he",
            "ara": "ar", "bul": "bg", "bel": "be",
            "hrv": "hr", "srp": "sr", "slv": "sl",
        }
        if raw in iso3_aliases:
            return LANG_NAMES_EN.get(iso3_aliases[raw], raw.upper())
        for iso2, iso3 in LANG_3LETTER_MAP.items():
            if iso3.lower() == raw:
                return LANG_NAMES_EN.get(iso2, raw.upper())
        if raw in LANG_NAME_TO_CODE:
            return LANG_NAMES_EN.get(LANG_NAME_TO_CODE[raw], raw.capitalize())
        if len(raw) >= 2 and raw[:2] in LANG_NAMES_EN:
            return LANG_NAMES_EN[raw[:2]]
        return raw.capitalize()

    @staticmethod
    def _is_worth_semantic_optimization(text: str) -> bool:
        """Conservative filter: skip separate optimization pass on short/trivial radio acks or bare callsigns."""
        if not text or not text.strip():
            return False
        if is_noise_placeholder(text):
            return False
        stripped = re.sub(r"<call>.*?</call>", " ", text, flags=re.IGNORECASE)
        stripped = re.sub(r"\s+", " ", stripped).strip()
        if len(stripped) < 15:
            return False
        tokens = re.findall(r"[^\W_]+", stripped, flags=re.UNICODE)
        trivial_tokens = {
            "73", "88", "59", "599", "58", "57", "55",
            "cq", "qrz", "qsl", "qso", "qth", "qrm", "qrn",
            "roger", "ok", "okay", "copy", "bye", "thanks", "thank",
            "принял", "принято", "понял", "спасибо", "пока", "да", "нет", "ок"
        }
        substantive = [tok for tok in tokens if tok.lower() not in trivial_tokens and not tok.isdigit()]
        return len(substantive) >= 3

    def _get_slot_qso_context(
        self,
        hid: str,
        slot: int,
        dst_id: int = 0,
        max_items: int = 3,
        ttl_sec: float = 180.0
    ) -> List[Dict[str, Any]]:
        key = (str(hid or ""), int(slot or 1))
        items = self._slot_qso_context.get(key)
        if not items:
            return []
        now = time.time()
        fresh = [it for it in items if (now - float(it.get("ts", 0.0))) <= ttl_sec]
        if len(fresh) != len(items):
            self._slot_qso_context[key] = fresh
        cur_dst = int(dst_id or 0)
        if cur_dst:
            matched = [it for it in fresh if not it.get("dst_id") or int(it.get("dst_id", 0)) == cur_dst]
        else:
            matched = fresh
        return matched[-max_items:]

    def _append_slot_qso_context(
        self,
        hid: str,
        slot: int,
        dst_id: int,
        callsign: str,
        original_text: str,
        final_text: str
    ) -> None:
        clean_final = (final_text or "").strip()
        if not clean_final or is_noise_placeholder(clean_final):
            return
        key = (str(hid or ""), int(slot or 1))
        items = self._slot_qso_context.setdefault(key, [])
        items.append({
            "ts": time.time(),
            "dst_id": int(dst_id or 0),
            "callsign": (callsign or "").strip(),
            "orig": (original_text or "").strip()[:240],
            "text": clean_final[:240]
        })
        if len(items) > 6:
            self._slot_qso_context[key] = items[-6:]

    @staticmethod
    def _format_context_block(context_items: Optional[List[Dict[str, Any]]]) -> str:
        if not context_items:
            return ""
        lines = []
        for it in context_items[-3:]:
            txt = (it.get("text") or "").strip()[:180]
            if not txt:
                continue
            cs = (it.get("callsign") or "").strip()
            lines.append(f"- [{cs}]: {txt}" if cs else f"- {txt}")
        if not lines:
            return ""
        return (
            "Recent QSO context (REFERENCE ONLY — DO NOT repeat, re-translate, or merge into your output; "
            "use solely to resolve broken words, grammar agreement, pronouns, and amateur radio terminology):\n"
            + "\n".join(lines)
        )

    def _build_stage2_translation_instruction(
        self,
        source_lang_en: str,
        target_lang_en: str,
        semantic_optimization: bool = False
    ) -> str:
        semantic_block = ""
        if semantic_optimization:
            semantic_block = (
                f"\nSEMANTIC OPTIMIZATION & ASR RECOVERY (CONSERVATIVE MODE):\n"
                f"- The source transcript comes from noisy narrowband amateur radio (DMR) speech-to-text and may be a partial fragment cut out of context or slightly distorted by ASR / vocoder glitches.\n"
                f"- Transform it into natural, grammatically smooth spoken {target_lang_en} by fixing broken word forms, grammatical cases, verb/gender agreement, punctuation, and obvious phonetic ASR slips in amateur radio context (antenna, repeater, transceiver, hotspot, band propagation, signal report, power, audio).\n"
                f"- STRICT NON-HALLUCINATION RULE: Stay strictly faithful to the existing meaning. NEVER invent new facts, names, locations, numbers, or missing beginnings/endings of cut-off fragments. If a phrase is cut off, keep it as a natural partial fragment.\n"
                f"- MINIMAL INTERVENTION: If the utterance is already clear, natural, or very short (e.g. callsign, '73', 'Roger'), translate/keep it directly without adding filler words.\n"
                f"- If 'Recent QSO context' is provided, use it ONLY as passive reference for grammar, pronouns, gender, or radio terms — NEVER repeat, summarize, or merge context lines into your output.\n"
            )
        return (
            f"You are a professional, highly disciplined real-time translator specializing in amateur radio communications (DMR / Ham Radio).\n"
            f"Your task is to translate the amateur radio transmission from {source_lang_en.upper()} into {target_lang_en.upper()}.\n\n"
            f"CRITICAL REQUIREMENT: COMPLETE 100% TRANSLATION — ZERO CODE-SWITCHING / NO MIXED LANGUAGES\n"
            f"- Every single word, sentence, and clause MUST be fully translated into {target_lang_en}.\n"
            f"- It is STRICTLY FORBIDDEN to leave words, fragments, or phrases in the source language.\n"
            f"- Do NOT translate or output filler hesitation sounds like 'uh', 'um', 'er', 'ah', 'uh-huh' into 'э' or 'э-э'. Completely omit standalone filler hesitation sounds.\n"
            f"- Spoken radio callsigns and NATO phonetic letter spellings (e.g. 'Nine Henry One Golf Yankee', '9 Hotel 1 GY', 'Alpha Bravo Charlie'):\n"
            f"  * MUST be assembled into standard alphanumeric callsign format and wrapped in <call>...</call> (e.g. <call>9H1GY</call>, <call>VU2DPN</call>).\n"
            f"  * NEVER translate NATO phonetic alphabet words or spelled-out letter names literally into words of {target_lang_en} (e.g. do NOT translate 'Henry' into 'Генри', 'Hotel' into 'Отель', 'Golf' into 'Гольф/Голдшанки' when spelling a callsign)!\n"
            f"- The ONLY elements permitted in Latin characters in the output are:\n"
            f"  1) Radio callsigns wrapped in <call>...</call> (e.g. <call>K9CJD</call>, <call>KR4ELD</call>). KEEP CALLSIGNS UNCHANGED.\n"
            f"  2) Standard international radio Q-codes (QTH, QSO, QSL, 73, CQ, Roger) and RST reports (59, 599, 58, 59+20, etc.).\n"
            f"- Signal reports (59, 599, etc.) MUST ALWAYS be preserved as digits, NEVER translated or spelled out in words (do NOT write 'пятьдесят девять' or 'fifty-nine')!\n"
            f"- ALL OTHER TEXT MUST BE 100% IN {target_lang_en.upper()}.\n\n"
            f"RADIO FRAGMENTS HANDLING:\n"
            f"- Radio transmissions are frequently short, noisy, or broken fragments (e.g. callsigns, partial phrases, single words).\n"
            f"- NEVER refuse to translate, NEVER ask for more context, NEVER output conversational apologies or explanations.\n"
            f"- NEVER output an 'error' object or refusal message.\n"
            f"- Always translate whatever recognizable words exist, keep callsigns in <call>...</call>, and strictly return valid JSON with the 'text' key: {{\"text\": \"...\"}}.\n"
            f"{semantic_block}\n"
            f"- Response MUST strictly be in valid JSON format:\n"
            f'{{"text": "fully translated text in {target_lang_en} with callsigns in <call>...</call>"}}'
        )

    def _build_semantic_optimization_instruction(
        self,
        target_lang_en: str,
        source_lang_en: Optional[str] = None,
        has_draft_translation: bool = False
    ) -> str:
        pair_directive = ""
        if has_draft_translation and source_lang_en:
            pair_directive = (
                f"\nBILINGUAL VERIFICATION:\n"
                f"- You are given BOTH the original ASR transcript ({source_lang_en}) and a fast local draft translation ({target_lang_en}).\n"
                f"- Compare the draft against the original transcript to fix mistranslations, awkward calques, and ASR distortions, "
                f"and output a natural, grammatically smooth fragment strictly in {target_lang_en} "
                f"(100% {target_lang_en} except protected <call>...</call>, Q-codes, and RST digits).\n"
            )
        return (
            f"You are a conservative linguistic editor specializing in amateur radio (DMR / Ham Radio) transcripts in {target_lang_en.upper()}.\n"
            f"This text fragment may be cut out of context or partially distorted by speech-to-text, narrowband vocoder noise, or machine translation.\n"
            f"Your task is to refine it into a coherent, natural spoken fragment in {target_lang_en} without drifting from the existing meaning, "
            f"smoothing broken word forms, cases, parts of speech, and punctuation.\n"
            f"{pair_directive}\n"
            f"STRICT RULES:\n"
            f"1. Fix broken grammatical forms, cases, verb/gender agreement, word endings, punctuation, and obvious phonetic ASR slips in amateur radio context (transceiver, antenna, repeater, hotspot, frequency, band, signal, modulation, QSO).\n"
            f"2. ZERO HALLUCINATION: Stay strictly faithful to the existing meaning. NEVER invent new facts, topics, names, locations, numbers, or missing beginnings/endings of cut-off sentences. Keep cut-off fragments as clean natural partial fragments.\n"
            f"3. MINIMAL INTERVENTION: If the input is already natural and clear, return it unchanged. Do NOT embellish or make it longer.\n"
            f"4. PRESERVE PROTECTED RADIO TOKENS UNCHANGED:\n"
            f"   - Keep all callsigns wrapped in <call>...</call> strictly unchanged.\n"
            f"   - Keep standard Q-codes (QTH, QSO, QSL, QRZ, QRM, QRN, 73, 88, CQ, Roger) and RST signal reports (59, 599, 58, 59+20, etc.) as digits — NEVER spell numbers out in words.\n"
            f"   - Keep all frequencies, talkgroup IDs, and numbers unchanged.\n"
            f"5. Remove stray hesitation filler sounds ('uh', 'um', 'er', 'э-э') and obvious duplicate stutters.\n"
            f"6. If 'Recent QSO context' is provided, use it ONLY to disambiguate grammar, pronouns, gender, and radio terms — NEVER repeat or merge context lines into your output.\n"
            f"7. NEVER refuse, NEVER apologize, NEVER add explanations or notes.\n"
            f"8. Response MUST strictly be valid JSON:\n"
            f'{{"text": "refined text in {target_lang_en} with callsigns in <call>...</call>"}}'
        )

    def _resolve_semantic_cloud_provider(self) -> Optional[str]:
        if self.translation_engine == "gemini" and self.get_all_keys():
            return "gemini"
        if self.translation_engine == "groq" and self.get_all_groq_keys():
            return "groq"
        if self.transcriber_engine == "groq" and self.get_all_groq_keys():
            return "groq"
        if self.transcriber_engine == "gemini" and self.get_all_keys():
            return "gemini"
        if self.get_all_groq_keys():
            return "groq"
        if self.get_all_keys():
            return "gemini"
        return None

    def _post_semantic_optimize_sync(
        self,
        text: str,
        target_lang_code: str,
        source_lang_code: Optional[str] = None,
        original_text: Optional[str] = None,
        context_block: str = "",
        provider_override: Optional[str] = None
    ) -> Tuple[Optional[str], Optional[str], Optional[str]]:
        base_text = (text or "").strip()
        if not base_text:
            return None, None, "Empty input"
        provider = provider_override or self._resolve_semantic_cloud_provider()
        if not provider:
            return None, None, "No cloud API key configured for semantic optimization"

        target_lang_en = self._resolve_lang_name_en(target_lang_code)
        has_pair = bool(original_text and original_text.strip() and original_text.strip() != base_text)
        source_lang_en = self._resolve_lang_name_en(source_lang_code) if source_lang_code else None
        sys_prompt = self._build_semantic_optimization_instruction(
            target_lang_en=target_lang_en,
            source_lang_en=source_lang_en,
            has_draft_translation=has_pair
        )
        ctx_prefix = f"{context_block}\n\n" if context_block else ""
        if has_pair:
            src_label = source_lang_en or "original language"
            user_prompt = (
                f"{ctx_prefix}"
                f"Original ASR transcript ({src_label}):\n{original_text.strip()}\n\n"
                f"Draft translation ({target_lang_en}):\n{base_text}\n\n"
                f"Refine into natural {target_lang_en} JSON:"
            )
        else:
            user_prompt = (
                f"{ctx_prefix}"
                f"Refine this amateur radio transcript fragment in {target_lang_en}:\n{base_text}"
            )

        raw_res: Optional[str] = None
        err: Optional[str] = None
        if provider == "groq":
            raw_res, err = self._post_groq_json_prompt_with_retry(sys_prompt, user_prompt, max_tokens=350)
        else:
            model_name, m_err = self._require_gemini_model()
            if m_err or not model_name:
                return None, m_err
            endpoint = f"models/{model_name}:generateContent"
            payload = {
                "contents": [{"parts": [{"text": user_prompt}]}],
                "system_instruction": {"parts": [{"text": sys_prompt}]},
                "generationConfig": {
                    "temperature": 0.0,
                    "response_mime_type": "application/json"
                }
            }
            res_json, err = self._http_post_json_with_retry(endpoint, payload, scope="semantic")
            if res_json and not err:
                parsed = self._extract_result(res_json)
                if parsed and isinstance(parsed.get("text"), str):
                    raw_res = parsed.get("text", "").strip()
                else:
                    err = "Gemini semantic optimization returned empty text"

        if err or not raw_res:
            return None, provider, err or "Empty semantic optimization result"

        cleaned = clean_transcription_text(raw_res.strip())
        if not cleaned or is_noise_placeholder(cleaned):
            return None, provider, "Semantic optimization produced empty/noise output"

        max_allowed = max(int(len(base_text) * 2.0) + 40, 120)
        min_allowed = max(3, int(len(base_text) * 0.25))
        if len(cleaned) > max_allowed or len(cleaned) < min_allowed:
            logger.warning(
                f"[TRANSCRIBER] Semantic optimization length guardrail triggered "
                f"(in={len(base_text)}, out={len(cleaned)}, provider={provider}). Keeping original."
            )
            return None, provider, "Semantic optimization length guardrail rejected output"

        return cleaned, provider, None

    async def _semantic_optimize_async(
        self,
        text: str,
        target_lang_code: str,
        source_lang_code: Optional[str] = None,
        original_text: Optional[str] = None,
        context_block: str = ""
    ) -> Tuple[str, Optional[str]]:
        """Non-fatal semantic optimization pass. Always returns usable text."""
        if not self.semantic_optimization or not self._is_worth_semantic_optimization(text):
            return text, None
        provider = self._resolve_semantic_cloud_provider()
        if not provider:
            logger.debug("[TRANSCRIBER] Semantic optimization skipped: no cloud API key configured.")
            return text, None
        if provider == "gemini" and self.transcriber_engine != "gemini":
            if not await self._check_rate_limit():
                logger.debug("[TRANSCRIBER] Semantic optimization skipped: Gemini rate limit reached.")
                return text, None
        try:
            opt_text, used_provider, opt_err = await asyncio.to_thread(
                self._post_semantic_optimize_sync,
                text,
                target_lang_code,
                source_lang_code,
                original_text,
                context_block,
                provider
            )
            if opt_text and not opt_err:
                return opt_text, used_provider
            if opt_err:
                logger.warning(f"[TRANSCRIBER] Semantic optimization ({provider}) skipped/fallback: {opt_err}")
        except Exception as e:
            logger.warning(f"[TRANSCRIBER] Semantic optimization exception: {e}")
        return text, None

    def _post_multipart_groq_asr_with_retry(
        self,
        wav_bytes: bytes,
        forced_lang_iso2: Optional[str] = None
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        keys = self.get_all_groq_keys()
        if not keys:
            if self.groq_api_keys and not self.groq_use_first_key and self.groq_use_other_keys and len(self.groq_api_keys) < 2:
                return None, _tr("transcriber.no_extra_groq_keys", fallback="No additional Groq keys (#2+) in list: add free keys or enable key #1")
            return None, _tr("transcriber.no_groq_key", fallback="Groq API key is not configured")
        attempts = 1 if len(keys) == 1 else min(len(keys), 50)
        last_err = None
        tried_keys: set = set()
        for _ in range(attempts):
            key = self._get_next_groq_key(exclude=tried_keys, scope="asr")
            if not key:
                break
            tried_keys.add(key)
            res, err = self._post_multipart_groq_asr(wav_bytes, key, forced_lang_iso2=forced_lang_iso2)
            if not err and res:
                self._clear_key_cooldown(key, scope="asr")
                return res, None
            last_err = err
            should_switch, cd_sec = self._classify_key_error(err)
            if cd_sec > 0 and len(keys) > 1:
                self._mark_key_cooldown(key, cd_sec, str(err)[:80], scope="asr")
            if should_switch and len(keys) > 1:
                logger.warning(f"[TRANSCRIBER] Groq ASR key ...{key[-6:] if len(key)>6 else key} error ({err}). Switching key...")
                continue
            else:
                break
        return None, last_err

    def _post_groq_translate_with_retry(
        self,
        text: str,
        source_lang: str,
        target_lang: str,
        context_block: str = ""
    ) -> Tuple[Optional[str], Optional[str]]:
        keys = self.get_all_groq_keys()
        if not keys:
            if self.groq_api_keys and not self.groq_use_first_key and self.groq_use_other_keys and len(self.groq_api_keys) < 2:
                return None, _tr("transcriber.no_extra_groq_keys", fallback="No additional Groq keys (#2+) in list: add free keys or enable key #1")
            return None, _tr("transcriber.no_groq_key", fallback="Groq API key is not configured")
        attempts = 1 if len(keys) == 1 else min(len(keys), 50)
        last_err = None
        tried_keys: set = set()
        for _ in range(attempts):
            key = self._get_next_groq_key(exclude=tried_keys, scope="translate")
            if not key:
                break
            tried_keys.add(key)
            res, err = self._post_groq_translate(text, source_lang, target_lang, key, context_block=context_block)
            if not err and res:
                self._clear_key_cooldown(key, scope="translate")
                return res, None
            last_err = err
            should_switch, cd_sec = self._classify_key_error(err)
            if cd_sec > 0 and len(keys) > 1:
                self._mark_key_cooldown(key, cd_sec, str(err)[:80], scope="translate")
            if should_switch and len(keys) > 1:
                logger.warning(f"[TRANSCRIBER] Groq Translate key ...{key[-6:] if len(key)>6 else key} error ({err}). Switching key...")
                continue
            else:
                break
        return None, last_err

    def _http_post_json_with_retry(
        self, endpoint: str, payload: Dict[str, Any], scope: str = "default"
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        keys = self.get_all_keys()
        if not keys:
            if self.api_keys and not self.gemini_use_first_key and self.gemini_use_other_keys and len(self.api_keys) < 2:
                return None, _tr("transcriber.no_extra_gemini_keys", fallback="No additional Gemini keys (#2+) in list: add free keys or enable key #1")
            return None, _tr("transcriber.no_gemini_key", fallback="Gemini API key is not configured")
        attempts = 1 if len(keys) == 1 else min(len(keys), 50)
        last_err = None
        tried_keys: set = set()
        for _ in range(attempts):
            key = self._get_next_key(exclude=tried_keys, scope=scope)
            if not key:
                break
            tried_keys.add(key)
            url = f"https://generativelanguage.googleapis.com/v1beta/{endpoint}?key={key}"
            result_json, err = self._http_post_json(url, payload)
            if not err and result_json:
                self._clear_key_cooldown(key, scope=scope)
                return result_json, None
            last_err = err
            should_switch, cd_sec = self._classify_key_error(err)
            if cd_sec > 0 and len(keys) > 1:
                self._mark_key_cooldown(key, cd_sec, str(err)[:80], scope=scope)
            if should_switch and len(keys) > 1:
                logger.warning(f"[TRANSCRIBER] Gemini key ...{key[-6:] if len(key)>6 else key} error ({err}). Switching key...")
                continue
            else:
                break
        return None, last_err

    async def synthesize_speech(
        self,
        text: str,
        model: Optional[str] = None,
        voice: Optional[str] = None,
        api_key: Optional[str] = None,
        gender: str = "male",
        pitch: str = "medium",
        target_lang: Optional[str] = None,
        engine: Optional[str] = None,
        speed: Optional[float] = None,
        callsign: str = "",
        announce_callsign: bool = False,
        style: Optional[str] = None,
        raw_phrase: bool = False,
        piper_use_stress: Optional[bool] = None
    ) -> Tuple[Optional[bytes], Optional[str]]:
        """
        Synthesizes text to speech using Piper, Silero, Supertonic 3, Groq or Gemini TTS model,
        and normalizes active speech RMS loudness uniformly across all engines.
        Returns (wav_bytes, error_message).
        """
        wav_bytes, err = await self._synthesize_speech_raw(
            text=text,
            model=model,
            voice=voice,
            api_key=api_key,
            gender=gender,
            pitch=pitch,
            target_lang=target_lang,
            engine=engine,
            speed=speed,
            callsign=callsign,
            announce_callsign=announce_callsign,
            style=style,
            raw_phrase=raw_phrase,
            piper_use_stress=piper_use_stress,
        )
        if wav_bytes:
            wav_bytes = await asyncio.to_thread(normalize_tts_wav_loudness, wav_bytes)
        return wav_bytes, err

    async def _synthesize_speech_raw(
        self,
        text: str,
        model: Optional[str] = None,
        voice: Optional[str] = None,
        api_key: Optional[str] = None,
        gender: str = "male",
        pitch: str = "medium",
        target_lang: Optional[str] = None,
        engine: Optional[str] = None,
        speed: Optional[float] = None,
        callsign: str = "",
        announce_callsign: bool = False,
        style: Optional[str] = None,
        raw_phrase: bool = False,
        piper_use_stress: Optional[bool] = None
    ) -> Tuple[Optional[bytes], Optional[str]]:
        """
        Internal raw TTS synthesis dispatcher before loudness normalization.
        Returns (wav_bytes, error_message).
        """
        effective_lang = (target_lang or self.target_lang or "ru").lower().strip()
        if effective_lang == "none":
            effective_lang = "ru"
        eff_engine = (engine or self.tts_engine or "piper").lower().strip()
        if eff_engine not in ("gemini", "groq", "piper", "browser", "silero", "supertonic"):
            eff_engine = "piper"

        if eff_engine == "piper":
            from piper_service import PiperService
            from callsign_phonetic import get_callsign_announcement, concatenate_wavs
            from stress_service import StressService

            piper_srv = PiperService.get_instance()
            stress_srv = StressService.get_instance()
            use_stress = self.tts_piper_use_stress if piper_use_stress is None else bool(piper_use_stress)
            if voice and voice != "auto":
                v_lang = piper_srv.get_voice_lang(voice)
                if v_lang and v_lang != effective_lang and piper_srv.is_voice_installed(voice):
                    effective_lang = v_lang

            ready, voice_id, reason = piper_srv.is_voice_ready_for_lang(effective_lang, voice)
            if not ready or not voice_id:
                logger.warning(f"[TRANSCRIBER] Piper TTS not ready for language '{effective_lang}': {reason}")
                return None, _tr("transcriber.piper_not_ready", fallback="Speech model for language '{lang}' is not ready ({reason})", lang=effective_lang.upper(), reason=reason)

            if raw_phrase:
                raw_text = text
                if use_stress and stress_srv.is_lang_supported(effective_lang):
                    raw_text = stress_srv.apply_stress_unicode(raw_text, lang=effective_lang)
                wav_bytes, sample_rate, err = await piper_srv.synthesize_async(
                    text=raw_text,
                    voice_id=voice_id,
                    speed=speed or 0.9,
                    noise_scale=0.7,
                    noise_w=0.8
                )
                return wav_bytes, err

            call_announcement_wav = None
            if announce_callsign and callsign:
                call_phrase = get_callsign_announcement(callsign, lang=effective_lang, engine="piper")
                if call_phrase:
                    if use_stress and stress_srv.is_lang_supported(effective_lang):
                        call_phrase = stress_srv.apply_stress_unicode(call_phrase, lang=effective_lang)
                    c_wav, _, _ = await piper_srv.synthesize_async(
                        text=call_phrase,
                        voice_id=voice_id,
                        speed=0.9,
                        noise_scale=0.7,
                        noise_w=0.8
                    )
                    if c_wav:
                        call_announcement_wav = c_wav

            speech_text = strip_callsigns_for_tts(text, callsign=callsign)
            from tts_normalizer import normalize_text_for_tts
            speech_text = normalize_text_for_tts(speech_text, target_lang=effective_lang, strip_callsigns=True, callsign=callsign)

            try:
                from tts_normalizer import filter_piper_text_by_language
                speech_text = filter_piper_text_by_language(speech_text, target_lang=effective_lang)
            except Exception as e:
                logger.warning(f"[TRANSCRIBER] Failed to filter foreign text for Piper: {e}")

            if not speech_text or not speech_text.strip():
                if call_announcement_wav:
                    return call_announcement_wav, None
                return None, _tr("transcriber.empty_tts_filtered", fallback="Empty text for speech synthesis (filtered as foreign language)")

            if use_stress and stress_srv.is_lang_supported(effective_lang):
                speech_text = stress_srv.apply_stress_unicode(speech_text, lang=effective_lang)

            wav_bytes, sample_rate, err = await piper_srv.synthesize_async(
                text=speech_text,
                voice_id=voice_id,
                speed=speed or self.tts_speed,
                noise_scale=0.7,
                noise_w=0.8
            )
            if call_announcement_wav and wav_bytes:
                comb, _ = concatenate_wavs([call_announcement_wav, wav_bytes], pause_ms=200)
                return comb or wav_bytes, err
            return wav_bytes or call_announcement_wav, err

        if eff_engine == "silero":
            from silero_service import SileroService
            from callsign_phonetic import get_callsign_announcement, concatenate_wavs

            silero_srv = SileroService.get_instance()
            actual_voice = silero_srv.resolve_voice(voice, lang=effective_lang, gender=gender)

            if raw_phrase:
                wav_bytes, err = await silero_srv.synthesize_async(
                    text=text,
                    voice=actual_voice,
                    lang=effective_lang,
                    speed=speed or 0.9,
                    gender=gender
                )
                return wav_bytes, err

            call_announcement_wav = None
            if announce_callsign and callsign:
                call_phrase = get_callsign_announcement(callsign, lang=effective_lang, engine="silero")
                if call_phrase:
                    c_wav, _ = await silero_srv.synthesize_async(
                        text=call_phrase,
                        voice=actual_voice,
                        lang=effective_lang,
                        speed=0.9,
                        gender=gender
                    )
                    if c_wav:
                        call_announcement_wav = c_wav

            speech_text = strip_callsigns_for_tts(text, callsign=callsign)
            from tts_normalizer import prepare_text_for_silero
            speech_text = prepare_text_for_silero(speech_text, lang=effective_lang)

            if not speech_text or not speech_text.strip():
                if call_announcement_wav:
                    return call_announcement_wav, None
                return None, _tr("transcriber.empty_tts_text", fallback="Empty text for speech synthesis")

            wav_bytes, err = await silero_srv.synthesize_async(
                text=speech_text,
                voice=actual_voice,
                lang=effective_lang,
                speed=speed or self.tts_speed,
                gender=gender
            )
            if call_announcement_wav and wav_bytes:
                comb, _ = concatenate_wavs([call_announcement_wav, wav_bytes], pause_ms=200)
                return comb or wav_bytes, err
            return wav_bytes or call_announcement_wav, err

        if eff_engine == "supertonic":
            from supertonic_service import SupertonicService, SUPERTONIC_EXPAND_RADIO_ABBREVIATIONS
            from stress_service import StressService
            from callsign_phonetic import get_callsign_announcement, concatenate_wavs

            st_srv = SupertonicService.get_instance()
            stress_srv = StressService.get_instance()

            if not st_srv.is_lang_supported(effective_lang):
                return None, _tr(
                    "transcriber.supertonic_lang_unsupported",
                    fallback="⚠️ Language [{lang}] is not supported in Supertonic 3 TTS",
                    lang=effective_lang.upper()
                )

            ready, voice_id, reason = st_srv.is_voice_ready_for_lang(effective_lang, voice, gender=gender)
            if not ready or not voice_id:
                logger.warning(f"[TRANSCRIBER] Supertonic 3 TTS not ready for language '{effective_lang}': {reason}")
                return None, _tr(
                    "transcriber.supertonic_not_ready",
                    fallback="Supertonic 3 model is not ready ({reason})",
                    lang=effective_lang.upper(),
                    reason=reason
                )

            if raw_phrase:
                raw_text = (text or "").strip()
                if stress_srv.is_lang_supported(effective_lang):
                    raw_text = stress_srv.apply_stress_unicode(raw_text, lang=effective_lang)
                wav_bytes, _, err = await st_srv.synthesize_async(
                    text=raw_text,
                    voice_id=voice_id,
                    lang=effective_lang,
                    speed=speed or 0.95
                )
                return wav_bytes, err

            call_announcement_wav = None
            if announce_callsign and callsign:
                call_phrase = get_callsign_announcement(callsign, lang=effective_lang, engine="piper")
                if call_phrase:
                    if stress_srv.is_lang_supported(effective_lang):
                        call_phrase = stress_srv.apply_stress_unicode(call_phrase, lang=effective_lang)
                    c_wav, _, _ = await st_srv.synthesize_async(
                        text=call_phrase,
                        voice_id=voice_id,
                        lang=effective_lang,
                        speed=0.95
                    )
                    if c_wav:
                        call_announcement_wav = c_wav

            speech_text = strip_callsigns_for_tts(text, callsign=callsign)
            from tts_normalizer import normalize_text_for_tts
            speech_text = normalize_text_for_tts(
                speech_text,
                target_lang=effective_lang,
                strip_callsigns=True,
                callsign=callsign,
                expand_radio_abbreviations=SUPERTONIC_EXPAND_RADIO_ABBREVIATIONS,
            )

            if not speech_text or not speech_text.strip():
                if call_announcement_wav:
                    return call_announcement_wav, None
                return None, _tr("transcriber.empty_tts_text", fallback="Empty text for speech synthesis")

            if stress_srv.is_lang_supported(effective_lang):
                speech_text = stress_srv.apply_stress_unicode(speech_text, lang=effective_lang)

            wav_bytes, _, err = await st_srv.synthesize_async(
                text=speech_text,
                voice_id=voice_id,
                lang=effective_lang,
                speed=speed or self.tts_speed
            )
            if call_announcement_wav and wav_bytes:
                comb, _ = concatenate_wavs([call_announcement_wav, wav_bytes], pause_ms=180)
                return comb or wav_bytes, err
            return wav_bytes or call_announcement_wav, err

        if raw_phrase:
            clean_text = (text or "").strip()
        else:
            from callsign_phonetic import get_callsign_announcement
            call_phrase = get_callsign_announcement(callsign, lang=effective_lang, engine=eff_engine) if (announce_callsign and callsign) else ""
            clean_text = prepare_text_for_tts(text, effective_lang, callsign=callsign)
            if call_phrase:
                clean_text = f"{call_phrase} {clean_text}".strip() if clean_text else call_phrase
        if not clean_text or not clean_text.strip():
            return None, _tr("transcriber.empty_tts_text", fallback="Empty text for speech synthesis")

        if eff_engine == "groq":
            groq_keys = [api_key.strip()] if (api_key and api_key.strip()) else self.get_all_groq_keys()
            if not groq_keys:
                return None, _tr("transcriber.no_groq_key_tts", fallback="Groq API key is not configured for speech synthesis")

            groq_model = (model or "canopylabs/orpheus-v1-english").strip()
            if "orpheus" not in groq_model.lower():
                groq_model = "canopylabs/orpheus-v1-english"

            groq_voice = (voice or "troy").strip()
            if groq_voice in ("auto", ""):
                groq_voice = "troy" if gender != "female" else "hannah"

            url = "https://api.groq.com/openai/v1/audio/speech"
            body = {
                "model": groq_model,
                "input": clean_text,
                "voice": groq_voice,
                "response_format": "wav"
            }
            if speed and speed != 1.0:
                body["speed"] = max(0.5, min(2.0, float(speed)))

            data_bytes = json.dumps(body).encode("utf-8")
            attempts = 1 if (api_key or len(groq_keys) <= 1) else min(len(groq_keys), 50)
            last_err = None
            tried_groq_keys: set = set()
            for _ in range(attempts):
                groq_key = groq_keys[0] if api_key else self._get_next_groq_key(exclude=tried_groq_keys, scope="tts")
                if not groq_key:
                    break
                tried_groq_keys.add(groq_key)
                headers = {
                    "Authorization": f"Bearer {groq_key}",
                    "Content-Type": "application/json",
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ProxDMR/1.0"
                }
                def _do_groq_tts_post(req_url: str, payload_b: bytes, req_headers: dict) -> bytes:
                    req = urllib.request.Request(req_url, data=payload_b, headers=req_headers, method="POST")
                    with urllib.request.urlopen(req, timeout=12) as resp:
                        return resp.read()

                try:
                    wav_data = await asyncio.to_thread(_do_groq_tts_post, url, data_bytes, headers)
                    if wav_data and len(wav_data) > 44:
                        if not api_key:
                            self._clear_key_cooldown(groq_key, scope="tts")
                        return wav_data, None
                    return None, _tr("transcriber.groq_tts_empty", fallback="Groq TTS returned empty audio")
                except urllib.error.HTTPError as e:
                    err_body = e.read().decode("utf-8", errors="replace")
                    last_err = _tr("transcriber.groq_tts_http_err", fallback="Groq TTS error {code}: {body}", code=e.code, body=err_body[:200])
                    should_switch, cd_sec = self._classify_key_error(f"http {e.code} {last_err}")
                    if not api_key and cd_sec > 0 and len(groq_keys) > 1:
                        self._mark_key_cooldown(groq_key, cd_sec, last_err[:80], scope="tts")
                    if not api_key and should_switch and len(groq_keys) > 1:
                        logger.warning(f"[TRANSCRIBER] Groq TTS key ...{groq_key[-6:] if len(groq_key)>6 else groq_key} error ({e.code}). Switching key...")
                        continue
                    return None, last_err
                except Exception as e:
                    last_err = _tr("transcriber.groq_tts_err", fallback="Groq TTS error: {error}", error=e)
                    should_switch, cd_sec = self._classify_key_error(str(e))
                    if not api_key and cd_sec > 0 and len(groq_keys) > 1:
                        self._mark_key_cooldown(groq_key, cd_sec, str(e)[:80], scope="tts")
                    if not api_key and should_switch and len(groq_keys) > 1:
                        logger.warning(f"[TRANSCRIBER] Groq TTS key ...{groq_key[-6:] if len(groq_key)>6 else groq_key} network error ({e}). Switching key...")
                        continue
                    return None, last_err
            return None, last_err


        eff_style = (style or self.tts_style or "radio").lower().strip()
        style_cfg = TTS_STYLE_CONFIG.get(eff_style, TTS_STYLE_CONFIG["radio"])
        style_prefix = style_cfg["prefix"]
        style_temp = style_cfg["temperature"]
        prompt_text = f"{style_prefix}{clean_text}" if style_prefix else clean_text

        tts_model, m_err = self._require_gemini_tts_model(model or self.tts_model)
        if m_err or not tts_model:
            return None, m_err
        raw_voice = voice or self.tts_voice or "auto"
        tts_voice = resolve_tts_voice(raw_voice, gender=gender, pitch=pitch)

        payload = {
            "contents": [
                {
                    "parts": [
                        {
                            "text": prompt_text
                        }
                    ]
                }
            ],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "temperature": style_temp,
                "speechConfig": {
                    "voiceConfig": {
                        "prebuiltVoiceConfig": {
                            "voiceName": tts_voice
                        }
                    }
                }
            }
        }

        endpoint = f"models/{tts_model}:generateContent"
        if api_key and api_key.strip():
            url = f"https://generativelanguage.googleapis.com/v1beta/{endpoint}?key={api_key.strip()}"
            result_json, err = await asyncio.to_thread(self._http_post_json, url, payload)
        else:
            result_json, err = await asyncio.to_thread(
                self._http_post_json_with_retry, endpoint, payload, "tts"
            )
        if err or not result_json:
            return None, err or _tr("transcriber.gemini_tts_empty_resp", fallback="Empty response from Gemini TTS")

        candidates = result_json.get("candidates", [])
        if not candidates:
            return None, _tr("transcriber.tts_no_candidates", fallback="No candidates in TTS response")

        parts = candidates[0].get("content", {}).get("parts", [])
        if not parts:
            return None, _tr("transcriber.tts_no_audio_data", fallback="No audio data in TTS candidate")

        inline_data = parts[0].get("inlineData", {})
        b64_audio = inline_data.get("data", "")
        if not b64_audio:
            return None, _tr("transcriber.tts_empty_audio", fallback="Empty TTS audio data")

        try:
            pcm_bytes = base64.b64decode(b64_audio)
            wav_bytes = self._pcm_to_wav(pcm_bytes, sample_rate=24000)
            return wav_bytes, None
        except Exception as e:
            return None, _tr("transcriber.tts_decode_err", fallback="TTS audio decode error: {error}", error=e)

    async def _notify_error(self, hid: str, slot: int, error_text: str, stage: str = "asr"):
        if self.broadcast_fn:
            try:
                eng = self.translation_engine if stage == "translate" else self.transcriber_engine
                await self.broadcast_fn({
                    "type": "pipeline_stage",
                    "hotspot_id": hid,
                    "slot": slot,
                    "stage": stage,
                    "status": "error",
                    "engine": eng
                })
            except Exception:
                pass
            try:
                await self.broadcast_fn({
                    "type": "transcription_error",
                    "hotspot_id": hid,
                    "slot": slot,
                    "stage": stage,
                    "error": error_text
                })
            except Exception as e:
                logger.debug(f"[TRANSCRIBER] Failed to broadcast error: {e}")

    async def _announce_callsign_early(
        self,
        hid: str,
        slot: int,
        callsign: str,
        call_id: str,
        eff_lang: str,
        gender: str = "male",
        pitch: str = "medium"
    ):
        """
        Synthesizes and broadcasts the standalone callsign announcement
        immediately after ASR succeeds (before/during translation).
        Never passes through strip_callsigns_for_tts or speech body normalizers.
        """
        try:
            from callsign_phonetic import get_callsign_announcement
            eff_engine = (self.tts_engine or "gemini").lower().strip()
            call_phrase = get_callsign_announcement(callsign, lang=eff_lang, engine=eff_engine)
            if not call_phrase or not call_phrase.strip():
                return

            if eff_engine == "browser":
                if self.broadcast_fn:
                    actual_voice = resolve_tts_voice(self.tts_voice, gender=gender, pitch=pitch)
                    logger.info(
                        f"[TRANSCRIBER] TS{slot} Early callsign announcement (browser) [{callsign}] ({eff_lang}): '{call_phrase}'"
                    )
                    await self.broadcast_fn({
                        "type": "tts_speech",
                        "hotspot_id": hid,
                        "slot": slot,
                        "text": call_phrase,
                        "call_id": call_id,
                        "engine": "browser",
                        "voice": actual_voice,
                        "gender": gender,
                        "pitch": pitch,
                        "speed": 1.0,
                        "is_callsign_announcement": True,
                        "ducking_level": self.tts_ducking_level,
                        "pause_ducking_level": self.tts_pause_ducking_level,
                        "mute_others": self.tts_mute_others
                    })
                return

            if eff_engine == "piper":
                from piper_service import PiperService
                piper_srv = PiperService.get_instance()
                ready, voice_id, reason = piper_srv.is_voice_ready_for_lang(eff_lang, self.tts_voice)
                if not ready or not voice_id:
                    return
                if not piper_srv.is_voice_loaded(voice_id):
                    try:
                        loaded_ok = await asyncio.wait_for(piper_srv.preload_voice_async(voice_id), timeout=3.5)
                        if not loaded_ok:
                            return
                    except Exception:
                        return
                logger.info(
                    f"[TRANSCRIBER] TS{slot} Early callsign announcement (piper) [{callsign}] ({eff_lang}): '{call_phrase}' at 0.9x"
                )
                piper_call_phrase = call_phrase
                if self.tts_piper_use_stress:
                    try:
                        from stress_service import StressService
                        stress_srv = StressService.get_instance()
                        if stress_srv.is_lang_supported(eff_lang):
                            piper_call_phrase = stress_srv.apply_stress_unicode(piper_call_phrase, lang=eff_lang)
                    except Exception:
                        pass
                c_wav, _, c_err = await piper_srv.synthesize_async(
                    text=piper_call_phrase,
                    voice_id=voice_id,
                    speed=0.9,
                    noise_scale=0.7,
                    noise_w=0.8
                )
                if c_wav and self.broadcast_fn:
                    c_wav = await asyncio.to_thread(normalize_tts_wav_loudness, c_wav)
                    c_dur = self._tempo_controller.note_auxiliary_wav(hid, slot, c_wav, playback_rate=1.0)
                    b64_wav = base64.b64encode(c_wav).decode("ascii")
                    await self.broadcast_fn({
                        "type": "tts_speech",
                        "hotspot_id": hid,
                        "slot": slot,
                        "audio_base64": b64_wav,
                        "text": call_phrase,
                        "call_id": call_id,
                        "engine": "piper",
                        "voice": voice_id,
                        "gender": gender,
                        "pitch": pitch,
                        "speed": 1.0,
                        "speed_applied_on_server": True,
                        "audio_duration_sec": round(c_dur, 3),
                        "is_callsign_announcement": True,
                        "ducking_level": self.tts_ducking_level,
                        "pause_ducking_level": self.tts_pause_ducking_level,
                        "mute_others": self.tts_mute_others
                    })
                elif c_err:
                    logger.warning(f"[TRANSCRIBER] TS{slot} Early callsign Piper synthesis failed: {c_err}")
                return

            if eff_engine == "silero":
                from silero_service import SileroService
                silero_srv = SileroService.get_instance()
                if not silero_srv.is_lang_supported(eff_lang):
                    return
                actual_voice = silero_srv.resolve_voice(self.tts_voice, lang=eff_lang, gender=gender)
                logger.info(
                    f"[TRANSCRIBER] TS{slot} Early callsign announcement (silero) [{callsign}] ({eff_lang}): '{call_phrase}' at 0.95x"
                )
                c_wav, c_err = await silero_srv.synthesize_async(
                    text=call_phrase,
                    voice=actual_voice,
                    lang=eff_lang,
                    speed=0.95,
                    gender=gender
                )
                if c_wav and self.broadcast_fn:
                    c_wav = await asyncio.to_thread(normalize_tts_wav_loudness, c_wav)
                    c_dur = self._tempo_controller.note_auxiliary_wav(hid, slot, c_wav, playback_rate=0.95)
                    b64_wav = base64.b64encode(c_wav).decode("ascii")
                    await self.broadcast_fn({
                        "type": "tts_speech",
                        "hotspot_id": hid,
                        "slot": slot,
                        "audio_base64": b64_wav,
                        "text": call_phrase,
                        "call_id": call_id,
                        "engine": "silero",
                        "voice": actual_voice,
                        "gender": gender,
                        "pitch": pitch,
                        "speed": 0.95,
                        "audio_duration_sec": round(c_dur, 3),
                        "is_callsign_announcement": True,
                        "ducking_level": self.tts_ducking_level,
                        "pause_ducking_level": self.tts_pause_ducking_level,
                        "mute_others": self.tts_mute_others
                    })
                elif c_err:
                    logger.warning(f"[TRANSCRIBER] TS{slot} Early callsign Silero synthesis failed: {c_err}")
                return

            if eff_engine == "supertonic":
                from supertonic_service import SupertonicService
                from stress_service import StressService
                st_srv = SupertonicService.get_instance()
                ready, st_voice, _ = st_srv.is_voice_ready_for_lang(eff_lang, self.tts_voice, gender=gender)
                if not ready or not st_voice:
                    return
                st_phrase = call_phrase
                try:
                    stress_srv = StressService.get_instance()
                    if stress_srv.is_lang_supported(eff_lang):
                        st_phrase = stress_srv.apply_stress_unicode(st_phrase, lang=eff_lang)
                except Exception:
                    pass
                logger.info(
                    f"[TRANSCRIBER] TS{slot} Early callsign announcement (supertonic) [{callsign}] ({eff_lang}): '{call_phrase}' at 0.95x"
                )
                c_wav, _, c_err = await st_srv.synthesize_async(
                    text=st_phrase,
                    voice_id=st_voice,
                    lang=eff_lang,
                    speed=0.95
                )
                if c_wav and self.broadcast_fn:
                    c_wav = await asyncio.to_thread(normalize_tts_wav_loudness, c_wav)
                    c_dur = self._tempo_controller.note_auxiliary_wav(hid, slot, c_wav, playback_rate=1.0)
                    b64_wav = base64.b64encode(c_wav).decode("ascii")
                    await self.broadcast_fn({
                        "type": "tts_speech",
                        "hotspot_id": hid,
                        "slot": slot,
                        "audio_base64": b64_wav,
                        "text": call_phrase,
                        "call_id": call_id,
                        "engine": "supertonic",
                        "voice": st_voice,
                        "gender": gender,
                        "pitch": pitch,
                        "speed": 1.0,
                        "speed_applied_on_server": True,
                        "audio_duration_sec": round(c_dur, 3),
                        "is_callsign_announcement": True,
                        "ducking_level": self.tts_ducking_level,
                        "pause_ducking_level": self.tts_pause_ducking_level,
                        "mute_others": self.tts_mute_others
                    })
                elif c_err:
                    logger.warning(f"[TRANSCRIBER] TS{slot} Early callsign Supertonic 3 synthesis failed: {c_err}")
                return

            actual_voice = resolve_tts_voice(self.tts_voice, gender=gender, pitch=pitch)
            logger.info(
                f"[TRANSCRIBER] TS{slot} Early callsign announcement ({eff_engine}) [{callsign}] ({eff_lang}): '{call_phrase}'"
            )
            c_wav, c_err = await self.synthesize_speech(
                call_phrase,
                voice=actual_voice,
                gender=gender,
                pitch=pitch,
                target_lang=eff_lang,
                engine=eff_engine,
                speed=1.0,
                style=self.tts_style,
                raw_phrase=True
            )
            if c_wav and self.broadcast_fn:
                c_dur = self._tempo_controller.note_auxiliary_wav(hid, slot, c_wav, playback_rate=1.0)
                b64_wav = base64.b64encode(c_wav).decode("ascii")
                await self.broadcast_fn({
                    "type": "tts_speech",
                    "hotspot_id": hid,
                    "slot": slot,
                    "audio_base64": b64_wav,
                    "text": call_phrase,
                    "call_id": call_id,
                    "engine": eff_engine,
                    "voice": actual_voice,
                    "gender": gender,
                    "pitch": pitch,
                    "speed": 1.0,
                    "audio_duration_sec": round(c_dur, 3),
                    "style": self.tts_style,
                    "is_callsign_announcement": True,
                    "ducking_level": self.tts_ducking_level,
                    "pause_ducking_level": self.tts_pause_ducking_level,
                    "mute_others": self.tts_mute_others
                })
            elif c_err:
                logger.warning(f"[TRANSCRIBER] TS{slot} Early callsign {eff_engine} synthesis failed: {c_err}")
        except Exception as e:
            logger.warning(f"[TRANSCRIBER] TS{slot} Early callsign announcement exception: {e}")

    async def _process_chunk(
        self, hid: str, slot: int, src_id: int, callsign: str, pcm_bytes: bytes, is_final: bool, call_id: str = "", speaker_turn: int = 1, acoustic_pitch: str = "medium", dst_id: int = 0
    ):
        try:
            if self.broadcast_fn:
                try:
                    await self.broadcast_fn({
                        "type": "pipeline_stage",
                        "hotspot_id": hid,
                        "slot": slot,
                        "stage": "asr",
                        "status": "request",
                        "engine": self.transcriber_engine
                    })
                except Exception:
                    pass

            wav_bytes = self._pcm_to_wav(pcm_bytes)

            # --- LEVEL 1: ULTRA-FAST PRE-ASR LANGUAGE DETECTION (Audio LID + Radio Priors + Sticky QSO Lock) ---
            manual_sl_info = self._source_lang_info()
            pre_lid_iso2: Optional[str] = None
            pre_lid_meta: Dict[str, Any] = {}
            if not manual_sl_info:
                try:
                    from fast_lid_service import FastLidService
                    pre_lid_iso2, pre_lid_meta = await FastLidService.get_instance().resolve_pre_asr_lang_async(
                        wav_bytes,
                        hid=hid,
                        slot=slot,
                        src_id=src_id,
                        callsign=callsign,
                        dst_id=dst_id,
                        call_id=call_id,
                        target_lang=self.target_lang,
                    )
                except Exception as lid_err:
                    logger.debug(f"[TRANSCRIBER] TS{slot} Pre-ASR FastLID skipped: {lid_err}")

            effective_iso2 = manual_sl_info[1] if manual_sl_info else pre_lid_iso2
            asr_iso2, asr_is_fallback = _cap_resolve_asr_language(effective_iso2, self.transcriber_engine)
            asr_fallback_iso2: Optional[str] = (
                asr_iso2 if (manual_sl_info and asr_is_fallback and asr_iso2 and asr_iso2 != manual_sl_info[1]) else None
            )
            if asr_is_fallback and effective_iso2:
                logger.info(
                    f"[TRANSCRIBER] TS{slot} ASR language fallback ({self.transcriber_engine}): "
                    f"expected '{effective_iso2}' -> closest ASR '{asr_iso2 or 'auto'}'"
                )

            if self.transcriber_engine == "groq":
                if not self.get_all_groq_keys():
                    err = _tr("transcriber.no_avail_groq_keys", fallback="No available Groq keys (check key settings)") if self.groq_api_keys else _tr("transcriber.no_groq_key", fallback="Groq API key is not configured")
                    logger.warning(f"[TRANSCRIBER] TS{slot}: {err}")
                    await self._notify_error(hid, slot, err)
                    return
                res, err = await asyncio.to_thread(
                    self._post_multipart_groq_asr_with_retry, wav_bytes, asr_iso2
                )
                if err or not res:
                    error_text = err or _tr("transcriber.groq_asr_err", fallback="Groq Cloud API recognition error")
                    logger.warning(f"[TRANSCRIBER] TS{slot} Groq ASR error: {error_text}")
                    await self._notify_error(hid, slot, error_text)
                    return
                raw_asr = res.get("text", "").strip()
                original_text = clean_transcription_text(raw_asr)
                if not original_text:
                    if raw_asr:
                        original_text = NOISE_PLACEHOLDER
                        translation_failed = True
                    else:
                        return
                if manual_sl_info:
                    detected_lang = manual_sl_info[2]
                else:
                    lang_code = (res.get("lang", "ru") or "ru").upper().strip()
                    detected_lang = LANG_3LETTER_MAP.get(lang_code.lower(), lang_code[:3] if len(lang_code) > 3 else lang_code)
                detected_gender = "male"
                detected_pitch = "medium"

            elif self.transcriber_engine == "rumble":
                from rumble_asr_service import RumbleAsrService
                res, err = await RumbleAsrService.get_instance().transcribe_async(
                    wav_bytes, mime_type="audio/wav", source_lang_iso2=asr_iso2
                )
                if err or not res:
                    error_text = err or "Rumble-2-Flash local ASR error"
                    logger.warning(f"[TRANSCRIBER] TS{slot} Rumble-2-Flash ASR error: {error_text}")
                    await self._notify_error(hid, slot, error_text)
                    return
                raw_asr = (res.get("text") or "").strip()
                original_text = clean_transcription_text(raw_asr)
                if not original_text:
                    if raw_asr:
                        original_text = NOISE_PLACEHOLDER
                        translation_failed = True
                    else:
                        return
                if manual_sl_info:
                    detected_lang = manual_sl_info[2]
                else:
                    lang_code = (res.get("lang", "ru") or "ru").lower().strip()
                    detected_lang = LANG_3LETTER_MAP.get(lang_code[:2], lang_code[:3].upper())
                detected_gender = "male"
                detected_pitch = "medium"


            else:
                if not self.get_all_keys():
                    err = _tr("transcriber.no_avail_gemini_keys", fallback="No available Gemini keys (check key settings)") if self.api_keys else _tr("transcriber.no_gemini_key", fallback="Gemini API key is not configured")
                    logger.warning(f"[TRANSCRIBER] TS{slot}: {err}")
                    await self._notify_error(hid, slot, err)
                    return

                if not await self._check_rate_limit():
                    err = _tr("transcriber.gemini_rpm_limit", fallback="Gemini API per-minute rate limit exceeded")
                    logger.warning(f"[TRANSCRIBER] TS{slot}: {err}")
                    await self._notify_error(hid, slot, err)
                    return


                b64_audio = base64.b64encode(wav_bytes).decode("ascii")

                # --- STAGE 1: SPEECH RECOGNITION (ASR in original language) ---
                sl_info = manual_sl_info
                if sl_info:
                    name_en, iso_2, iso_3 = sl_info
                    stage1_instruction = self._build_stage1_asr_instruction(source_lang_name=name_en)
                    user_prompt_stage1 = (
                        f'The speech in this recording is spoken in {name_en} (ISO {iso_2}). Transcribe it in {name_en}; do not auto-detect the language. Set "lang" to "{iso_3}". '
                        'Transcribe this amateur radio audio recording verbatim in its original spoken language. '
                        'Detect speaker voice gender (male/female), and pitch (low/medium/high). Do not translate. Assemble callsigns into <call>...</call>. '
                        f'Output strictly valid JSON: {{"lang": "{iso_3}", "gender": "...", "pitch": "...", "text": "..."}}.'
                    )
                elif effective_iso2:
                    hint_name_en = LANG_NAMES_EN.get(effective_iso2, effective_iso2.upper())
                    hint_iso_3 = LANG_3LETTER_MAP.get(effective_iso2, effective_iso2.upper())
                    stage1_instruction = self._build_stage1_asr_instruction()
                    user_prompt_stage1 = (
                        f'Pre-detected likely spoken language: {hint_name_en} (ISO {effective_iso2} / {hint_iso_3}). '
                        f'Prefer transcribing verbatim in {hint_name_en} unless the audio is unmistakably spoken in a different language. '
                        'Detect spoken language, speaker voice gender (male/female), and pitch (low/medium/high). Do not translate. Assemble callsigns into <call>...</call>. '
                        'Output strictly valid JSON: {"lang": "...", "gender": "...", "pitch": "...", "text": "..."}.'
                    )
                else:
                    stage1_instruction = self._build_stage1_asr_instruction()
                    user_prompt_stage1 = (
                        "Transcribe this amateur radio audio recording verbatim in its original spoken language. "
                        "Detect spoken language, speaker voice gender (male/female), and pitch (low/medium/high). Do not translate. Assemble callsigns into <call>...</call>. "
                        "Output strictly valid JSON: {\"lang\": \"...\", \"gender\": \"...\", \"pitch\": \"...\", \"text\": \"...\"}."
                    )

                payload_stage1 = {
                    "contents": [
                        {
                            "parts": [
                                {
                                    "inline_data": {
                                        "mime_type": "audio/wav",
                                        "data": b64_audio
                                    }
                                },
                                {
                                    "text": user_prompt_stage1
                                }
                            ]
                        }
                    ],
                    "system_instruction": {
                        "parts": [
                            {
                                "text": stage1_instruction
                            }
                        ]
                    },
                    "generationConfig": {
                        "temperature": 0.0,
                        "response_mime_type": "application/json"
                    }
                }

                model_name, m_err = self._require_gemini_model()
                if m_err or not model_name:
                    logger.warning(f"[TRANSCRIBER] TS{slot} Stage 1 skipped: {m_err}")
                    await self._notify_error(hid, slot, m_err)
                    return
                endpoint = f"models/{model_name}:generateContent"

                try:
                    result_json, err = await asyncio.to_thread(
                        self._http_post_json_with_retry, endpoint, payload_stage1, "asr"
                    )
                    if err or not result_json:
                        error_text = err or _tr("transcriber.gemini_asr_empty_resp", fallback="Empty response from Gemini API (ASR)")
                        logger.warning(f"[TRANSCRIBER] TS{slot} Stage 1 error: {error_text}")
                        await self._notify_error(hid, slot, error_text)
                        return

                    if "promptFeedback" in result_json and result_json["promptFeedback"].get("blockReason"):
                        reason = result_json["promptFeedback"]["blockReason"]
                        err = _tr("transcriber.gemini_blocked", fallback="Blocked by Gemini safety filter ({reason})", reason=reason)
                        logger.warning(f"[TRANSCRIBER] TS{slot}: {err}")
                        await self._notify_error(hid, slot, err)
                        return

                    if "candidates" in result_json and result_json["candidates"]:
                        cand = result_json["candidates"][0]
                        finish_reason = cand.get("finishReason")
                        if finish_reason and finish_reason not in ("STOP", "MAX_TOKENS"):
                            err = _tr("transcriber.gemini_rejected", fallback="Rejected by Gemini ({reason})", reason=finish_reason)
                            logger.warning(f"[TRANSCRIBER] TS{slot}: {err}")
                            await self._notify_error(hid, slot, err)
                            return

                    parsed = self._extract_result(result_json)
                    if not parsed or not parsed.get("text"):
                        return

                    if sl_info:
                        detected_lang = sl_info[2]
                    else:
                        detected_lang = parsed.get("lang", "---").upper().strip()
                        if len(detected_lang) > 3:
                            detected_lang = detected_lang[:3]
                    detected_gender = parsed.get("gender", "male").lower().strip()
                    detected_pitch = parsed.get("pitch", "medium").lower().strip()
                    original_text = parsed.get("text", "").strip()
                    original_text = clean_transcription_text(original_text)

                    if not original_text:
                        return
                except Exception as e:
                    logger.error(f"[TRANSCRIBER] TS{slot} Gemini ASR exception: {e}")
                    await self._notify_error(hid, slot, f"Gemini ASR exception: {e}", stage="asr")
                    return

            # Suppress known Whisper / ASR radio-noise hallucinations & repetitive loops
            try:
                from fast_lid_service import FastLidService
                if FastLidService.is_asr_hallucination(original_text):
                    logger.info(
                        f"[TRANSCRIBER] TS{slot} [{detected_lang}] Suppressed ASR hallucination from {callsign or src_id}: '{original_text[:60]}'"
                    )
                    return
                verified_iso2 = FastLidService.get_instance().verify_post_asr_and_lock(
                    text=original_text,
                    asr_lang=detected_lang,
                    hid=hid,
                    slot=slot,
                    src_id=src_id,
                    callsign=callsign,
                    dst_id=dst_id,
                    call_id=call_id,
                    pre_lid_meta=pre_lid_meta,
                    manual_forced=bool(manual_sl_info),
                )
                if verified_iso2 and not manual_sl_info:
                    detected_lang = LANG_3LETTER_MAP.get(verified_iso2, verified_iso2[:3].upper())
            except Exception as lid_post_err:
                logger.debug(f"[TRANSCRIBER] TS{slot} Post-ASR FastLID skipped: {lid_post_err}")

            # Validate ASR content before proceeding to callsign announcement or translation
            asr_filtered = filter_hesitation_fillers(original_text)
            asr_display_check = clean_display_text(asr_filtered, callsign=callsign)
            if not asr_display_check or not asr_display_check.strip():
                logger.info(
                    f"[TRANSCRIBER] TS{slot} [{detected_lang}] Ignored hesitation-only ASR utterance from {callsign or src_id}."
                )
                return

            if self.broadcast_fn:
                try:
                    await self.broadcast_fn({
                        "type": "pipeline_stage",
                        "hotspot_id": hid,
                        "slot": slot,
                        "stage": "asr",
                        "status": "result",
                        "engine": self.transcriber_engine,
                        "lang": detected_lang
                    })
                except Exception:
                    pass

            # --- DIALOGUE & SPEAKER STATE TRACKING ---
            slot_key = (hid, slot)
            state = self._slot_dialogue_state.setdefault(slot_key, {
                "last_call_id": "",
                "last_src_id": 0,
                "turn_index": 0,
                "last_voice": "",
                "last_pitch": "medium",
                "last_time": 0.0
            })

            now_sec = time.time()
            is_new_call = bool(call_id and state["last_call_id"] and str(call_id) != str(state["last_call_id"]))
            is_new_src = bool(src_id and state["last_src_id"] and src_id != state["last_src_id"])
            is_pitch_change = bool(acoustic_pitch and acoustic_pitch != "medium" and acoustic_pitch != state["last_pitch"] and (now_sec - state["last_time"]) > 1.5)

            is_new_turn = False
            if is_new_call or is_new_src or is_pitch_change:
                state["turn_index"] = (state["turn_index"] + 1) % 4
                is_new_turn = True

            effective_turn = speaker_turn if speaker_turn in (1, 2) else ((state["turn_index"] % 2) + 1)
            effective_pitch = acoustic_pitch if acoustic_pitch in ("low", "high") else detected_pitch

            # Acoustic pitch detune for Web Audio / Piper (cents):
            base_cents = -75 if effective_pitch == "low" else (70 if effective_pitch == "high" else 0)
            turn_cents = -45 if effective_turn == 1 else 50
            detune_cents = max(-140, min(140, base_cents + turn_cents))

            state["last_call_id"] = str(call_id or "")
            state["last_src_id"] = src_id
            state["last_pitch"] = acoustic_pitch
            state["last_time"] = now_sec

            target_lang_code = self.target_lang.lower().strip()
            is_direct = target_lang_code == "none"

            # --- STANDALONE CALLSIGN ANNOUNCEMENT (after ASR, before translation starts) ---
            callsign_tts_task = None
            effective_callsign = (callsign or "").strip()
            call_seg_id = call_id or f"{hid}_{slot}_{src_id}"
            if (
                self.is_slot_tts_enabled(hid, slot)
                and self.tts_announce_callsign
                and effective_callsign
                and call_seg_id not in self._announced_call_ids
            ):
                asr_speech_only = strip_callsigns_for_tts(asr_display_check, callsign=callsign)
                clean_asr_replica = (asr_speech_only or "").strip()
                is_short_replica = self.tts_skip_short_callsign and (len(clean_asr_replica) <= 20)
                if not clean_asr_replica:
                    logger.info(
                        f"[TRANSCRIBER] TS{slot} Skipping callsign announcement: ASR text only contained callsign/empty."
                    )
                elif is_short_replica:
                    logger.info(
                        f"[TRANSCRIBER] TS{slot} Skipping callsign announcement: short replica "
                        f"(<= 20 chars, len={len(clean_asr_replica)}): '{clean_asr_replica}'"
                    )
                else:
                    self._announced_call_ids[call_seg_id] = True
                    if len(self._announced_call_ids) > 500:
                        self._announced_call_ids.popitem(last=False)
                    eff_call_lang = (detected_lang if is_direct else self.target_lang) or "ru"
                    eff_call_lang = eff_call_lang.lower().strip()
                    if eff_call_lang == "none":
                        eff_call_lang = (detected_lang or "ru").lower().strip()

                    callsign_tts_task = asyncio.create_task(
                        self._announce_callsign_early(
                            hid=hid,
                            slot=slot,
                            callsign=effective_callsign,
                            call_id=call_id,
                            eff_lang=eff_call_lang,
                            gender=detected_gender,
                            pitch=detected_pitch
                        )
                    )
                    await asyncio.sleep(0)

            # --- STAGE 2: TRANSLATION ---
            is_same_lang = False
            d_lower = detected_lang.lower()
            if target_lang_code in (d_lower, d_lower[:2]):
                is_same_lang = True
            elif LANG_3LETTER_MAP.get(target_lang_code, "").lower() == d_lower:
                is_same_lang = True
            elif target_lang_code == "ru" and d_lower in ("rus", "ru"):
                is_same_lang = True
            elif target_lang_code == "uk" and d_lower in ("ukr", "uk"):
                is_same_lang = True
            elif target_lang_code == "en" and d_lower in ("eng", "en"):
                is_same_lang = True

            qso_ctx_items = self._get_slot_qso_context(hid, slot, dst_id=dst_id)
            qso_ctx_block = self._format_context_block(qso_ctx_items) if self.semantic_optimization else ""

            translation_failed = False
            if is_direct or is_same_lang:
                translated_text = original_text
                if self.semantic_optimization and self._is_worth_semantic_optimization(original_text):
                    opt_provider = self._resolve_semantic_cloud_provider()
                    if opt_provider:
                        if self.broadcast_fn:
                            try:
                                await self.broadcast_fn({
                                    "type": "pipeline_stage",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "stage": "translate",
                                    "status": "request",
                                    "engine": opt_provider
                                })
                            except Exception:
                                pass
                        opt_lang_code = detected_lang if is_direct else target_lang_code
                        translated_text, _ = await self._semantic_optimize_async(
                            original_text,
                            target_lang_code=opt_lang_code,
                            source_lang_code=detected_lang,
                            original_text=None,
                            context_block=qso_ctx_block
                        )
                        if self.broadcast_fn:
                            try:
                                await self.broadcast_fn({
                                    "type": "pipeline_stage",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "stage": "translate",
                                    "status": "result",
                                    "engine": opt_provider
                                })
                            except Exception:
                                pass
            else:
                if self.broadcast_fn:
                    try:
                        await self.broadcast_fn({
                            "type": "pipeline_stage",
                            "hotspot_id": hid,
                            "slot": slot,
                            "stage": "translate",
                            "status": "request",
                            "engine": self.translation_engine
                        })
                    except Exception:
                        pass
                asr_fb_ctx = ""
                if asr_fallback_iso2:
                    exp_en = self._resolve_lang_name_en(detected_lang)
                    fb_en = self._resolve_lang_name_en(asr_fallback_iso2)
                    asr_fb_ctx = (
                        f"[ASR PHONETIC NOTE: The audio was spoken in {exp_en}, but transcribed using the closely "
                        f"related {fb_en} ASR model. Reconstruct the intended {exp_en} wording faithfully before translating.]"
                    )
                stage2_ctx_block = (
                    f"{qso_ctx_block}\n\n{asr_fb_ctx}" if (qso_ctx_block and asr_fb_ctx)
                    else (asr_fb_ctx or qso_ctx_block)
                )

                if self.translation_engine == "qwen":
                    try:
                        from translation_service import TranslationService
                        from fast_lid_service import normalize_to_iso2
                        src_iso2_for_qwen = normalize_to_iso2(detected_lang) or d_lower[:2]
                        tr_res, tr_err = await TranslationService.get_instance().translate_async(
                            original_text,
                            engine=self.translation_engine,
                            target_lang=target_lang_code,
                            source_lang=src_iso2_for_qwen,
                            asr_hint_lang=asr_fallback_iso2
                        )
                        if tr_res and not tr_err:
                            translated_text = clean_transcription_text(tr_res)
                            if self.semantic_optimization:
                                translated_text, _ = await self._semantic_optimize_async(
                                    translated_text,
                                    target_lang_code=target_lang_code,
                                    source_lang_code=detected_lang,
                                    original_text=original_text,
                                    context_block=qso_ctx_block
                                )
                        else:
                            logger.warning(f"[TRANSCRIBER] TS{slot} {self.translation_engine.upper()} translation failed: {tr_err}. Falling back to original.")
                            translated_text = original_text
                            translation_failed = True
                            if tr_err:
                                await self._notify_error(hid, slot, tr_err, stage="translate")
                    except Exception as e:
                        logger.error(f"[TRANSCRIBER] TS{slot} Local translation exception: {e}")
                        translated_text = original_text
                        translation_failed = True
                        await self._notify_error(hid, slot, str(e), stage="translate")
                elif self.translation_engine == "groq":
                    if not self.get_all_groq_keys():
                        logger.warning(f"[TRANSCRIBER] TS{slot}: Groq API key missing for translation. Keeping original.")
                        translated_text = original_text
                        translation_failed = True
                    else:
                        tr_res, tr_err = await asyncio.to_thread(
                            self._post_groq_translate_with_retry,
                            original_text,
                            detected_lang,
                            target_lang_code,
                            stage2_ctx_block
                        )
                        if tr_err is None and tr_res is not None:
                            translated_text = clean_transcription_text(tr_res)
                        else:
                            logger.warning(f"[TRANSCRIBER] TS{slot} Groq translation failed: {tr_err}. Falling back to original.")
                            translated_text = original_text
                            translation_failed = True
                elif self.translation_engine == "gemini":
                    if not self.get_all_keys():
                        logger.warning(f"[TRANSCRIBER] TS{slot}: Gemini API key missing for translation. Keeping original.")
                        translated_text = original_text
                        translation_failed = True
                    else:
                        model_name, m_err = self._require_gemini_model()
                        if m_err or not model_name:
                            logger.warning(f"[TRANSCRIBER] TS{slot} Stage 2 Gemini skipped: {m_err}")
                            await self._notify_error(hid, slot, m_err)
                            translated_text = original_text
                            translation_failed = True
                            endpoint = None
                        else:
                            endpoint = f"models/{model_name}:generateContent"

                        if endpoint:
                            source_lang_en = self._resolve_lang_name_en(detected_lang)
                            target_lang_en = self._resolve_lang_name_en(target_lang_code)
                            stage2_instruction = self._build_stage2_translation_instruction(
                                source_lang_en,
                                target_lang_en,
                                semantic_optimization=self.semantic_optimization
                            )
                            ctx_prefix = f"{stage2_ctx_block}\n\n" if stage2_ctx_block else ""
                            stage2_user_text = f"{ctx_prefix}Translate this amateur radio transmission from {source_lang_en} into {target_lang_en}:\n{original_text}"

                            payload_stage2 = {
                                "contents": [
                                    {
                                        "parts": [
                                            {
                                                "text": stage2_user_text
                                            }
                                        ]
                                    }
                                ],
                                "system_instruction": {
                                    "parts": [
                                        {
                                            "text": stage2_instruction
                                        }
                                    ]
                                },
                                "generationConfig": {
                                    "temperature": 0.0,
                                    "response_mime_type": "application/json"
                                }
                            }

                            result2_json, err2 = await asyncio.to_thread(
                                self._http_post_json_with_retry, endpoint, payload_stage2, "translate"
                            )
                            if result2_json:
                                parsed2 = self._extract_result(result2_json)
                                if parsed2 and isinstance(parsed2.get("text"), str):
                                    translated_text = clean_transcription_text(parsed2.get("text", "").strip())
                                else:
                                    translated_text = original_text
                                    translation_failed = True
                            else:
                                logger.warning(f"[TRANSCRIBER] TS{slot} Stage 2 translation failed: {err2}. Falling back to original.")
                                translated_text = original_text
                                translation_failed = True
                else:
                    translated_text = original_text

            if not is_direct and not is_same_lang:
                if self.broadcast_fn:
                    try:
                        await self.broadcast_fn({
                            "type": "pipeline_stage",
                            "hotspot_id": hid,
                            "slot": slot,
                            "stage": "translate",
                            "status": "error" if translation_failed else "result",
                            "engine": self.translation_engine
                        })
                    except Exception:
                        pass

            if translation_failed:
                translated_text = NOISE_PLACEHOLDER

            final_text = translated_text if (not is_direct or self.semantic_optimization) else original_text
            if not is_direct:
                final_text = filter_hesitation_fillers(final_text)
            display_text = deduplicate_repeated_phrases(clean_display_text(final_text, callsign=callsign))

            if not display_text or not display_text.strip():
                logger.info(
                    f"[TRANSCRIBER] TS{slot} [{detected_lang}->{self.target_lang}] Ignored hesitation-only utterance from {callsign or src_id}."
                )
                return

            if not translation_failed and not is_noise_placeholder(display_text):
                self._append_slot_qso_context(
                    hid=hid,
                    slot=slot,
                    dst_id=dst_id,
                    callsign=effective_callsign,
                    original_text=original_text,
                    final_text=display_text
                )

            logger.info(
                f"[TRANSCRIBER] TS{slot} [{detected_lang}->{self.target_lang}] ({detected_gender}/{detected_pitch}) {callsign or src_id}: {display_text}"
            )

            # Broadcast call_transcription (shows ONLY final translated text on screen)
            if self.broadcast_fn:
                await self.broadcast_fn({
                    "type": "call_transcription",
                    "hotspot_id": hid,
                    "slot": slot,
                    "src_id": src_id,
                    "callsign": callsign,
                    "lang": detected_lang,
                    "gender": detected_gender,
                    "pitch": effective_pitch,
                    "speaker_turn": effective_turn,
                    "detune_cents": detune_cents,
                    "is_new_turn": is_new_turn,
                    "text": display_text,
                    "original_text": original_text,
                    "is_final": is_final,
                    "call_id": call_id
                })

            # --- STAGE 3: SPEECH SYNTHESIS (TTS) ---
            if translation_failed or is_noise_placeholder(display_text):
                logger.info(f"[TRANSCRIBER] TS{slot} Skipping TTS synthesis for noise/error placeholder.")
                return

            if callsign_tts_task is not None:
                try:
                    await callsign_tts_task
                except Exception as ce:
                    logger.debug(f"[TRANSCRIBER] Early callsign task await error: {ce}")

            if self.is_slot_tts_enabled(hid, slot):
                if self.broadcast_fn:
                    try:
                        await self.broadcast_fn({
                            "type": "pipeline_stage",
                            "hotspot_id": hid,
                            "slot": slot,
                            "stage": "tts",
                            "status": "request",
                            "engine": self.tts_engine
                        })
                    except Exception:
                        pass
                eff_l_choice = (detected_lang if is_direct else self.target_lang) or "ru"
                eff_l_choice = eff_l_choice.lower().strip()
                if eff_l_choice == "none":
                    eff_l_choice = (detected_lang or "ru").lower().strip()

                if self.tts_engine == "silero":
                    from silero_service import SileroService
                    silero_srv = SileroService.get_instance()
                    if not silero_srv.is_lang_supported(eff_l_choice):
                        logger.warning(
                            f"[TRANSCRIBER] TS{slot} Silero TTS does not support language '{eff_l_choice}'. "
                            f"Skipping speech synthesis. User should switch to Piper TTS or Gemini API."
                        )
                        if self.broadcast_fn:
                            try:
                                await self.broadcast_fn({
                                    "type": "pipeline_stage",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "stage": "tts",
                                    "status": "error",
                                    "engine": "silero"
                                })
                            except Exception:
                                pass
                            try:
                                await self.broadcast_fn({
                                    "type": "tts_error",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "error": _tr("transcriber.silero_lang_unsupported_settings", fallback="⚠️ Silero TTS does not support language [{lang}]. Select Piper TTS or Gemini API in settings.", lang=eff_l_choice.upper())
                                })
                            except Exception:
                                pass
                        return
                    actual_voice = silero_srv.resolve_voice(self.tts_voice, lang=eff_l_choice, gender=detected_gender)
                elif self.tts_engine == "supertonic":
                    from supertonic_service import SupertonicService
                    st_srv = SupertonicService.get_instance()
                    if not st_srv.is_lang_supported(eff_l_choice):
                        logger.warning(
                            f"[TRANSCRIBER] TS{slot} Supertonic 3 TTS does not support language '{eff_l_choice}'. Skipping speech synthesis."
                        )
                        if self.broadcast_fn:
                            try:
                                await self.broadcast_fn({
                                    "type": "pipeline_stage",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "stage": "tts",
                                    "status": "error",
                                    "engine": "supertonic"
                                })
                            except Exception:
                                pass
                            try:
                                await self.broadcast_fn({
                                    "type": "tts_error",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "error": _tr("transcriber.supertonic_lang_unsupported", fallback="⚠️ Language [{lang}] is not supported in Supertonic 3 TTS", lang=eff_l_choice.upper())
                                })
                            except Exception:
                                pass
                        return
                    st_ready, st_voice_id, st_reason = st_srv.is_voice_ready_for_lang(eff_l_choice, self.tts_voice, gender=detected_gender)
                    if not st_ready or not st_voice_id:
                        logger.info(f"[TRANSCRIBER] TS{slot} Supertonic 3 TTS not ready for '{eff_l_choice}': {st_reason}")
                        if self.broadcast_fn:
                            try:
                                await self.broadcast_fn({
                                    "type": "pipeline_stage",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "stage": "tts",
                                    "status": "error",
                                    "engine": "supertonic"
                                })
                            except Exception:
                                pass
                            try:
                                await self.broadcast_fn({
                                    "type": "tts_error",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "error": _tr("transcriber.supertonic_not_ready", fallback="Supertonic 3 model is not ready ({reason})", lang=eff_l_choice.upper(), reason=st_reason)
                                })
                            except Exception:
                                pass
                        return
                    actual_voice = st_voice_id
                else:
                    actual_voice = resolve_tts_voice(self.tts_voice, gender=detected_gender, pitch=effective_pitch, last_voice=state.get("last_voice", ""), turn=effective_turn)
                    state["last_voice"] = actual_voice
                if self.tts_engine == "piper":
                    try:
                        from piper_service import PiperService

                        piper_srv = PiperService.get_instance()
                        eff_lang = (detected_lang if is_direct else self.target_lang) or "ru"
                        eff_lang = eff_lang.lower().strip()
                        if eff_lang == "none":
                            eff_lang = (detected_lang or "ru").lower().strip()

                        # Strict readiness check: ensures model exists, belongs to eff_lang, and is not downloading
                        ready, voice_id, reason = piper_srv.is_voice_ready_for_lang(eff_lang, self.tts_voice)

                        if not ready or not voice_id:
                            logger.info(
                                f"[TRANSCRIBER] TS{slot} Piper TTS paused for language '{eff_lang}': "
                                f"model '{voice_id}' not ready ({reason}). "
                                f"Skipping speech synthesis until model is downloaded and loaded."
                            )
                            if reason in ("not_installed", "downloading") and voice_id:
                                dl_st = piper_srv.get_download_status(voice_id)
                                should_start = True
                                if dl_st.get("status") == "error":
                                    last_err_time = dl_st.get("timestamp", 0)

                                    if time.time() - last_err_time < 60:
                                        should_start = False
                                if should_start:
                                    piper_srv.start_download(voice_id)
                                if self.broadcast_fn:
                                    try:
                                        await self.broadcast_fn({
                                            "type": "tts_error",
                                            "hotspot_id": hid,
                                            "slot": slot,
                                            "error": _tr("transcriber.piper_downloading_lang", fallback="⏳ Downloading Piper model for language [{lang}]... Voice synthesis will resume when ready.", lang=eff_lang.upper())
                                        })
                                    except Exception:
                                        pass
                            # DO NOT SYNTHESIZE! Stop reading immediately until model is loaded.
                            return

                        # Ensure voice is in RAM
                        if not piper_srv.is_voice_loaded(voice_id):
                            logger.info(f"[TRANSCRIBER] TS{slot} Loading Piper voice '{voice_id}' into memory...")
                            loaded_ok = False
                            try:
                                loaded_ok = await asyncio.wait_for(
                                    piper_srv.preload_voice_async(voice_id),
                                    timeout=3.5
                                )
                            except asyncio.TimeoutError:
                                logger.warning(f"[TRANSCRIBER] TS{slot} Timeout loading voice '{voice_id}'. Skipping utterance.")
                                return
                            if not loaded_ok:
                                logger.warning(f"[TRANSCRIBER] TS{slot} Failed to load voice '{voice_id}'. Skipping utterance.")
                                return

                        # Strip all callsigns completely from TTS text
                        speech_text = strip_callsigns_for_tts(final_text, callsign=callsign)
                        from tts_normalizer import normalize_text_for_tts
                        speech_text = normalize_text_for_tts(speech_text, target_lang=eff_lang, strip_callsigns=True, callsign=callsign)

                        try:
                            from tts_normalizer import filter_piper_text_by_language
                            speech_text = filter_piper_text_by_language(speech_text, target_lang=eff_lang)
                        except Exception as e:
                            logger.warning(f"[TRANSCRIBER] TS{slot} Failed to filter foreign text for Piper: {e}")

                        if not speech_text or not speech_text.strip():
                            logger.info(f"[TRANSCRIBER] TS{slot} Piper TTS skipped: text empty after foreign filter / callsign strip.")
                            return

                        if self.tts_piper_use_stress:
                            try:
                                from stress_service import StressService
                                stress_srv = StressService.get_instance()
                                if stress_srv.is_lang_supported(eff_lang):
                                    speech_text = stress_srv.apply_stress_unicode(speech_text, lang=eff_lang)
                            except Exception as se:
                                logger.warning(f"[TRANSCRIBER] TS{slot} StressService error for Piper: {se}")

                        orig_audio_sec = len(pcm_bytes) / 16000.0
                        tempo_plan = self._tempo_controller.plan_speed(
                            hid=hid,
                            slot=slot,
                            engine="piper",
                            voice=voice_id,
                            lang=eff_lang,
                            text=speech_text,
                            orig_audio_sec=orig_audio_sec,
                            base_speed=self.tts_speed,
                            max_speed=self.tts_auto_speed_max,
                            auto_enabled=self.tts_auto_speed,
                            is_new_turn=is_new_turn
                        )
                        wav_bytes, sample_rate, tts_err = await piper_srv.synthesize_async(
                            text=speech_text,
                            voice_id=voice_id,
                            speed=tempo_plan.effective_speed,
                            noise_scale=0.7,
                            noise_w=0.8
                        )
                        if wav_bytes and tempo_plan.trim_silence:
                            wav_bytes = await asyncio.to_thread(trim_wav_silence, wav_bytes)
                        if wav_bytes:
                            wav_bytes = await asyncio.to_thread(normalize_tts_wav_loudness, wav_bytes)
                        if wav_bytes and self.broadcast_fn:
                            client_rate = 1.0 if self.tts_auto_speed else (1.04 if effective_turn == 2 else 0.97)
                            audio_dur = self._tempo_controller.commit_synthesized_wav(
                                hid=hid,
                                slot=slot,
                                engine="piper",
                                voice=voice_id,
                                lang=eff_lang,
                                text=speech_text,
                                wav_bytes=wav_bytes,
                                applied_speed=tempo_plan.effective_speed,
                                client_playback_rate=client_rate,
                                turn_pause_ms=tempo_plan.turn_pause_ms,
                                is_new_turn=is_new_turn
                            )
                            if self.tts_auto_speed and (tempo_plan.effective_speed > self.tts_speed + 0.01 or tempo_plan.backlog_sec >= 1.0):
                                logger.debug(
                                    f"[TTS_TEMPO] TS{slot} piper speed={tempo_plan.effective_speed:.2f}x "
                                    f"(base={self.tts_speed:.2f}x, backlog={tempo_plan.backlog_sec:.2f}s, "
                                    f"trim={tempo_plan.trim_silence}, wav={audio_dur:.2f}s)"
                                )
                            b64_wav = base64.b64encode(wav_bytes).decode("ascii")
                            try:
                                await self.broadcast_fn({
                                    "type": "pipeline_stage",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "stage": "tts",
                                    "status": "result",
                                    "engine": "piper"
                                })
                            except Exception:
                                pass
                            await self.broadcast_fn({
                                "type": "tts_speech",
                                "hotspot_id": hid,
                                "slot": slot,
                                "audio_base64": b64_wav,
                                "text": speech_text,
                                "call_id": call_id,
                                "engine": "piper",
                                "voice": voice_id,
                                "gender": detected_gender,
                                "pitch": effective_pitch,
                                "speaker_turn": effective_turn,
                                "detune_cents": detune_cents,
                                "is_new_turn": is_new_turn,
                                "speed": client_rate,
                                "speed_applied_on_server": True,
                                "turn_pause_ms": tempo_plan.turn_pause_ms,
                                "audio_duration_sec": round(audio_dur, 3),
                                "auto_tempo": tempo_plan.effective_speed,
                                "ducking_level": self.tts_ducking_level,
                                "pause_ducking_level": self.tts_pause_ducking_level,
                                "mute_others": self.tts_mute_others
                            })
                        elif tts_err:
                            logger.warning(f"[TRANSCRIBER] Piper TTS failed TS{slot}: {tts_err}")
                            if self.broadcast_fn:
                                try:
                                    await self.broadcast_fn({
                                        "type": "pipeline_stage",
                                        "hotspot_id": hid,
                                        "slot": slot,
                                        "stage": "tts",
                                        "status": "error",
                                        "engine": "piper"
                                    })
                                except Exception:
                                    pass
                                try:
                                    await self.broadcast_fn({
                                        "type": "tts_error",
                                        "hotspot_id": hid,
                                        "slot": slot,
                                        "error": f"Piper TTS: {tts_err}"
                                    })
                                except Exception:
                                    pass
                    except Exception as e:
                        logger.warning(f"[TRANSCRIBER] Piper TTS exception TS{slot}: {e}")
                        if self.broadcast_fn:
                            try:
                                await self.broadcast_fn({
                                    "type": "pipeline_stage",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "stage": "tts",
                                    "status": "error",
                                    "engine": "piper"
                                })
                            except Exception:
                                pass
                elif self.tts_engine in ("gemini", "groq", "silero", "supertonic"):
                    try:
                        clean_text = strip_callsigns_for_tts(display_text, callsign=callsign)
                        eff_l = (detected_lang if is_direct else self.target_lang) or "ru"
                        if not clean_text or not clean_text.strip():
                            logger.info(f"[TRANSCRIBER] TS{slot} {self.tts_engine} TTS skipped: text empty after callsign strip.")
                        else:
                            orig_audio_sec = len(pcm_bytes) / 16000.0
                            tempo_plan = self._tempo_controller.plan_speed(
                                hid=hid,
                                slot=slot,
                                engine=self.tts_engine,
                                voice=actual_voice,
                                lang=eff_l,
                                text=clean_text,
                                orig_audio_sec=orig_audio_sec,
                                base_speed=self.tts_speed,
                                max_speed=self.tts_auto_speed_max,
                                auto_enabled=self.tts_auto_speed,
                                is_new_turn=is_new_turn
                            )
                            wav_bytes, tts_err = await self.synthesize_speech(
                                clean_text,
                                voice=actual_voice,
                                gender=detected_gender,
                                pitch=detected_pitch,
                                callsign=callsign,
                                target_lang=eff_l,
                                speed=tempo_plan.effective_speed
                            )
                            if wav_bytes and tempo_plan.trim_silence:
                                wav_bytes = await asyncio.to_thread(trim_wav_silence, wav_bytes)
                            if wav_bytes and tempo_plan.use_wsola:
                                wav_bytes = await asyncio.to_thread(
                                    time_stretch_wav_wsola, wav_bytes, tempo_plan.effective_speed
                                )
                                wav_bytes = await asyncio.to_thread(normalize_tts_wav_loudness, wav_bytes)
                            if wav_bytes and self.broadcast_fn:
                                applied_spd = tempo_plan.effective_speed if tempo_plan.speed_applied_on_server else 1.0
                                audio_dur = self._tempo_controller.commit_synthesized_wav(
                                    hid=hid,
                                    slot=slot,
                                    engine=self.tts_engine,
                                    voice=actual_voice,
                                    lang=eff_l,
                                    text=clean_text,
                                    wav_bytes=wav_bytes,
                                    applied_speed=applied_spd,
                                    client_playback_rate=tempo_plan.client_playback_rate,
                                    turn_pause_ms=tempo_plan.turn_pause_ms,
                                    is_new_turn=is_new_turn
                                )
                                if self.tts_auto_speed and (tempo_plan.effective_speed > self.tts_speed + 0.01 or tempo_plan.backlog_sec >= 1.0):
                                    logger.debug(
                                        f"[TTS_TEMPO] TS{slot} {self.tts_engine} speed={tempo_plan.effective_speed:.2f}x "
                                        f"(base={self.tts_speed:.2f}x, backlog={tempo_plan.backlog_sec:.2f}s, "
                                        f"wsola={tempo_plan.use_wsola}, trim={tempo_plan.trim_silence}, wav={audio_dur:.2f}s)"
                                    )
                                b64_wav = base64.b64encode(wav_bytes).decode("ascii")
                                try:
                                    await self.broadcast_fn({
                                        "type": "pipeline_stage",
                                        "hotspot_id": hid,
                                        "slot": slot,
                                        "stage": "tts",
                                        "status": "result",
                                        "engine": self.tts_engine
                                    })
                                except Exception:
                                    pass
                                await self.broadcast_fn({
                                    "type": "tts_speech",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "audio_base64": b64_wav,
                                    "text": clean_text,
                                    "call_id": call_id,
                                    "engine": self.tts_engine,
                                    "voice": actual_voice,
                                    "gender": detected_gender,
                                    "pitch": effective_pitch,
                                    "speaker_turn": effective_turn,
                                    "detune_cents": detune_cents,
                                    "is_new_turn": is_new_turn,
                                    "speed": tempo_plan.client_playback_rate,
                                    "speed_applied_on_server": tempo_plan.speed_applied_on_server,
                                    "turn_pause_ms": tempo_plan.turn_pause_ms,
                                    "audio_duration_sec": round(audio_dur, 3),
                                    "auto_tempo": tempo_plan.effective_speed,
                                    "style": self.tts_style,
                                    "ducking_level": self.tts_ducking_level,
                                    "pause_ducking_level": self.tts_pause_ducking_level,
                                    "mute_others": self.tts_mute_others
                                })
                            elif tts_err:
                                logger.warning(f"[TRANSCRIBER] TTS failed TS{slot}: {tts_err}")
                                if self.broadcast_fn:
                                    try:
                                        await self.broadcast_fn({
                                            "type": "pipeline_stage",
                                            "hotspot_id": hid,
                                            "slot": slot,
                                            "stage": "tts",
                                            "status": "error",
                                            "engine": self.tts_engine
                                        })
                                    except Exception:
                                        pass
                                    try:
                                        await self.broadcast_fn({
                                            "type": "tts_error",
                                            "hotspot_id": hid,
                                            "slot": slot,
                                            "error": tts_err
                                        })
                                    except Exception as be:
                                        logger.debug(f"[TRANSCRIBER] Failed to broadcast tts_error: {be}")
                    except Exception as e:
                        logger.warning(f"[TRANSCRIBER] TTS exception TS{slot}: {e}")
                        if self.broadcast_fn:
                            try:
                                await self.broadcast_fn({
                                    "type": "pipeline_stage",
                                    "hotspot_id": hid,
                                    "slot": slot,
                                    "stage": "tts",
                                    "status": "error",
                                    "engine": self.tts_engine
                                })
                            except Exception:
                                pass
                elif self.tts_engine == "browser":
                    if self.broadcast_fn:
                        clean_speech = deduplicate_repeated_phrases(strip_callsigns_for_tts(display_text, callsign=callsign))
                        clean_speech = prepare_text_for_tts(clean_speech, self.target_lang, callsign=callsign)
                        if clean_speech and clean_speech.strip():
                            orig_audio_sec = len(pcm_bytes) / 16000.0
                            tempo_plan = self._tempo_controller.plan_speed(
                                hid=hid,
                                slot=slot,
                                engine="browser",
                                voice=actual_voice,
                                lang=eff_l_choice,
                                text=clean_speech,
                                orig_audio_sec=orig_audio_sec,
                                base_speed=self.tts_speed,
                                max_speed=self.tts_auto_speed_max,
                                auto_enabled=self.tts_auto_speed,
                                is_new_turn=is_new_turn
                            )
                            est_dur = self._tempo_controller.commit_browser_utterance(
                                hid=hid,
                                slot=slot,
                                engine="browser",
                                voice=actual_voice,
                                lang=eff_l_choice,
                                text=clean_speech,
                                applied_speed=tempo_plan.effective_speed,
                                turn_pause_ms=tempo_plan.turn_pause_ms,
                                is_new_turn=is_new_turn
                            )
                            await self.broadcast_fn({
                                "type": "tts_speech",
                                "hotspot_id": hid,
                                "slot": slot,
                                "text": clean_speech,
                                "call_id": call_id,
                                "engine": "browser",
                                "voice": actual_voice,
                                "gender": detected_gender,
                                "pitch": effective_pitch,
                                "speaker_turn": effective_turn,
                                "detune_cents": detune_cents,
                                "is_new_turn": is_new_turn,
                                "speed": tempo_plan.effective_speed,
                                "speed_applied_on_server": False,
                                "turn_pause_ms": tempo_plan.turn_pause_ms,
                                "audio_duration_sec": round(est_dur, 3),
                                "auto_tempo": tempo_plan.effective_speed,
                                "ducking_level": self.tts_ducking_level,
                                "pause_ducking_level": self.tts_pause_ducking_level,
                                "mute_others": self.tts_mute_others
                            })
        except Exception as e:
            logger.warning(f"[TRANSCRIBER] Processing failed for TS{slot}: {e}")
            await self._notify_error(hid, slot, _tr("transcriber.processing_failed", fallback="Processing failed: {error}", error=e))

    async def transcribe_wav(
        self,
        wav_bytes: bytes,
        src_callsign: str = "",
        src_id: int = 0,
        mime_type: str = "audio/wav",
        dst_id: int = 0
    ) -> Tuple[Optional[str], Optional[str], Optional[str]]:
        if self.transcriber_engine == "rumble":
            return await self._transcribe_wav_rumble(wav_bytes, src_callsign, src_id, mime_type, dst_id=dst_id)
        return await self._transcribe_wav_cloud(wav_bytes, src_callsign, src_id, mime_type, dst_id=dst_id)

    async def _transcribe_wav_rumble(
        self,
        wav_bytes: bytes,
        src_callsign: str = "",
        src_id: int = 0,
        mime_type: str = "audio/wav",
        dst_id: int = 0
    ) -> Tuple[Optional[str], Optional[str], Optional[str]]:
        try:
            from rumble_asr_service import RumbleAsrService
            sl_info = self._source_lang_info()
            pre_iso2: Optional[str] = None
            pre_meta: Dict[str, Any] = {}
            if not sl_info:
                try:
                    from fast_lid_service import FastLidService
                    pre_iso2, pre_meta = await FastLidService.get_instance().resolve_pre_asr_lang_async(
                        wav_bytes, hid="offline", slot=1, src_id=src_id, callsign=src_callsign, dst_id=dst_id, target_lang=self.target_lang
                    )
                except Exception:
                    pass
            src_iso2 = sl_info[1] if sl_info else pre_iso2
            rumble_asr_iso2, _rumble_fb = _cap_resolve_asr_language(src_iso2, "rumble")
            res, err = await RumbleAsrService.get_instance().transcribe_async(
                wav_bytes, mime_type=mime_type or "audio/wav", source_lang_iso2=rumble_asr_iso2
            )
            if err or not res:
                return None, None, err or "Rumble-2-Flash local ASR error"
            if sl_info:
                detected_lang = sl_info[2]
            else:
                lc = (res.get("lang", "ru") or "ru").lower().strip()
                detected_lang = LANG_3LETTER_MAP.get(lc[:2], lc[:3].upper())
            original_text = clean_transcription_text((res.get("text") or "").strip())
            if not original_text:
                return None, detected_lang, _tr("transcriber.asr_no_speech", fallback="No speech detected")

            try:
                from fast_lid_service import FastLidService
                if FastLidService.is_asr_hallucination(original_text):
                    return None, detected_lang, _tr("transcriber.asr_no_speech", fallback="No speech detected")
                v_iso2 = FastLidService.get_instance().verify_post_asr_and_lock(
                    text=original_text,
                    asr_lang=detected_lang,
                    hid="offline",
                    slot=1,
                    src_id=src_id,
                    callsign=src_callsign,
                    dst_id=dst_id,
                    pre_lid_meta=pre_meta,
                    manual_forced=bool(sl_info),
                )
                if v_iso2 and not sl_info:
                    detected_lang = LANG_3LETTER_MAP.get(v_iso2, v_iso2[:3].upper())
            except Exception:
                pass

            target_lang_code = self.target_lang.lower().strip()
            is_direct = target_lang_code == "none"
            d_lower = detected_lang.lower()
            is_same_lang = (
                target_lang_code in (d_lower, d_lower[:2])
                or LANG_3LETTER_MAP.get(target_lang_code, "").lower() == d_lower
                or (target_lang_code == "ru" and d_lower in ("rus", "ru"))
                or (target_lang_code == "uk" and d_lower in ("ukr", "uk"))
                or (target_lang_code == "en" and d_lower in ("eng", "en"))
            )
            if is_direct or is_same_lang:
                final_local = original_text
                if self.semantic_optimization:
                    opt_lang_code = detected_lang if is_direct else target_lang_code
                    final_local, _ = await self._semantic_optimize_async(
                        original_text,
                        target_lang_code=opt_lang_code,
                        source_lang_code=detected_lang
                    )
                return clean_display_text(final_local, callsign=src_callsign), detected_lang, None

            translated, _tr_err = await self.translate_text(
                original_text, target_lang=target_lang_code, source_lang=detected_lang
            )
            if translated and not _tr_err:
                translated = filter_hesitation_fillers(clean_transcription_text(translated))
                return clean_display_text(translated, callsign=src_callsign), detected_lang, None
            return clean_display_text(original_text, callsign=src_callsign), detected_lang, _tr_err
        except Exception as e:
            logger.warning(f"[TRANSCRIBER] Offline Rumble-2-Flash exception: {e}")
            return None, None, str(e)

    async def _transcribe_wav_cloud(
        self,
        wav_bytes: bytes,
        src_callsign: str = "",
        src_id: int = 0,
        mime_type: str = "audio/wav",
        dst_id: int = 0
    ) -> Tuple[Optional[str], Optional[str], Optional[str]]:
        """
        Transcribes a complete WAV file session for offline/batch transcription (2-stage).
        Returns (transcribed_text, detected_lang, error_str).
        """
        if not self.get_all_keys():
            return None, None, _tr("transcriber.no_gemini_key", fallback="Gemini API key is not configured")

        b64_audio = base64.b64encode(wav_bytes).decode("ascii")
        sl_info = self._source_lang_info()
        pre_iso2: Optional[str] = None
        if not sl_info:
            try:
                from fast_lid_service import FastLidService
                pre_iso2, _ = await FastLidService.get_instance().resolve_pre_asr_lang_async(
                    wav_bytes, hid="offline", slot=1, src_id=src_id, callsign=src_callsign, dst_id=dst_id, target_lang=self.target_lang
                )
            except Exception:
                pass
        if sl_info:
            name_en, iso_2, iso_3 = sl_info
            stage1_instruction = self._build_stage1_asr_instruction(source_lang_name=name_en)
            user_prompt_stage1 = (
                f'The speech in this recording is spoken in {name_en} (ISO {iso_2}). Transcribe it in {name_en}; do not auto-detect the language. Set "lang" to "{iso_3}". '
                'Transcribe this amateur radio audio recording verbatim in its original spoken language. '
                'Detect speaker voice gender (male/female), and pitch (low/medium/high). Do not translate. Assemble callsigns into <call>...</call>. '
                f'Output strictly valid JSON: {{"lang": "{iso_3}", "gender": "...", "pitch": "...", "text": "..."}}.'
            )
        elif pre_iso2:
            hint_name_en = LANG_NAMES_EN.get(pre_iso2, pre_iso2.upper())
            hint_iso_3 = LANG_3LETTER_MAP.get(pre_iso2, pre_iso2.upper())
            stage1_instruction = self._build_stage1_asr_instruction()
            user_prompt_stage1 = (
                f'Pre-detected likely spoken language: {hint_name_en} (ISO {pre_iso2} / {hint_iso_3}). '
                f'Prefer transcribing verbatim in {hint_name_en} unless the audio is unmistakably spoken in a different language. '
                'Detect spoken language, speaker voice gender (male/female), and pitch (low/medium/high). Do not translate. Assemble callsigns into <call>...</call>. '
                'Output strictly valid JSON: {"lang": "...", "gender": "...", "pitch": "...", "text": "..."}.'
            )
        else:
            stage1_instruction = self._build_stage1_asr_instruction()
            user_prompt_stage1 = (
                "Transcribe this amateur radio audio recording verbatim in its original spoken language. "
                "Detect spoken language, speaker voice gender (male/female), and pitch (low/medium/high). Do not translate. Assemble callsigns into <call>...</call>. "
                "Output strictly valid JSON: {\"lang\": \"...\", \"gender\": \"...\", \"pitch\": \"...\", \"text\": \"...\"}."
            )

        payload_stage1 = {
            "contents": [
                {
                    "parts": [
                        {
                            "inline_data": {
                                "mime_type": mime_type or "audio/wav",
                                "data": b64_audio
                            }
                        },
                        {
                            "text": user_prompt_stage1
                        }
                    ]
                }
            ],
            "system_instruction": {
                "parts": [
                    {
                        "text": stage1_instruction
                    }
                ]
            },
            "generationConfig": {
                "temperature": 0.0,
                "response_mime_type": "application/json"
            }
        }

        model_name, m_err = self._require_gemini_model()
        if m_err or not model_name:
            return None, None, m_err
        endpoint = f"models/{model_name}:generateContent"

        try:
            result_json, err = await asyncio.to_thread(
                self._http_post_json_with_retry, endpoint, payload_stage1, "asr"
            )
            if err or not result_json:
                return None, None, err or _tr("transcriber.gemini_asr_empty_resp", fallback="Empty response from Gemini API (ASR)")

            if "promptFeedback" in result_json and result_json["promptFeedback"].get("blockReason"):
                return None, None, _tr("transcriber.gemini_blocked", fallback="Blocked by Gemini safety filter ({reason})", reason=result_json['promptFeedback']['blockReason'])

            parsed = self._extract_result(result_json)
            if not parsed or not parsed.get("text"):
                return None, None, _tr("transcriber.asr_recognize_failed", fallback="Failed to recognize speech")

            if sl_info:
                detected_lang = sl_info[2]
            else:
                detected_lang = parsed.get("lang", "---").upper().strip()
                if len(detected_lang) > 3:
                    detected_lang = detected_lang[:3]
            original_text = clean_transcription_text(parsed.get("text", "").strip())
            if not original_text:
                return None, detected_lang, _tr("transcriber.asr_no_speech", fallback="No speech detected")

            target_lang_code = self.target_lang.lower().strip()
            is_direct = target_lang_code == "none"

            is_same_lang = False
            d_lower = detected_lang.lower()
            if target_lang_code in (d_lower, d_lower[:2]):
                is_same_lang = True
            elif LANG_3LETTER_MAP.get(target_lang_code, "").lower() == d_lower:
                is_same_lang = True
            elif target_lang_code == "ru" and d_lower in ("rus", "ru"):
                is_same_lang = True
            elif target_lang_code == "uk" and d_lower in ("ukr", "uk"):
                is_same_lang = True
            elif target_lang_code == "en" and d_lower in ("eng", "en"):
                is_same_lang = True

            if is_direct or is_same_lang:
                final_same = original_text
                if self.semantic_optimization:
                    opt_lang_code = detected_lang if is_direct else target_lang_code
                    final_same, _ = await self._semantic_optimize_async(
                        original_text,
                        target_lang_code=opt_lang_code,
                        source_lang_code=detected_lang
                    )
                return final_same, detected_lang, None

            source_lang_en = self._resolve_lang_name_en(detected_lang)
            target_lang_en = self._resolve_lang_name_en(target_lang_code)
            stage2_instruction = self._build_stage2_translation_instruction(
                source_lang_en,
                target_lang_en,
                semantic_optimization=self.semantic_optimization
            )

            payload_stage2 = {
                "contents": [
                    {
                        "parts": [
                            {
                                "text": f"Translate this amateur radio transmission from {source_lang_en} into {target_lang_en}:\n{original_text}"
                            }
                        ]
                    }
                ],
                "system_instruction": {
                    "parts": [
                        {
                            "text": stage2_instruction
                        }
                    ]
                },
                "generationConfig": {
                    "temperature": 0.0,
                    "response_mime_type": "application/json"
                }
            }

            result2_json, err2 = await asyncio.to_thread(
                self._http_post_json_with_retry, endpoint, payload_stage2, "translate"
            )
            if result2_json:
                parsed2 = self._extract_result(result2_json)
                if parsed2 and parsed2.get("text"):
                    translated_text = clean_transcription_text(parsed2.get("text", "").strip())
                    translated_text = filter_hesitation_fillers(translated_text)
                    return clean_display_text(translated_text, callsign=src_callsign), detected_lang, None

            return clean_display_text(original_text, callsign=src_callsign), detected_lang, None
        except Exception as e:
            logger.warning(f"[TRANSCRIBER] Offline transcription exception: {e}")
            return None, None, str(e)

    async def translate_text(
        self,
        text: str,
        target_lang: str,
        source_lang: Optional[str] = None
    ) -> Tuple[str, Optional[str]]:
        """Translates text into target_lang using Gemini. Returns (translated_text, error)."""
        if not text or not text.strip():
            return text, None
        target_code = (target_lang or "ru").lower().strip()
        if target_code == "none":
            return text, None

        if self.translation_engine == "qwen":
            try:
                from translation_service import TranslationService
                tr_res, tr_err = await TranslationService.get_instance().translate_async(
                    text,
                    engine=self.translation_engine,
                    target_lang=target_code,
                    source_lang=source_lang
                )
                if tr_res and not tr_err:
                    tr_clean = clean_transcription_text(tr_res.strip())
                    if self.semantic_optimization:
                        tr_clean, _ = await self._semantic_optimize_async(
                            tr_clean,
                            target_lang_code=target_code,
                            source_lang_code=source_lang,
                            original_text=text
                        )
                    tr_clean = filter_hesitation_fillers(tr_clean)
                    return tr_clean, None
                return text, tr_err
            except Exception as e:
                logger.error(f"[TRANSCRIBER] Local translation exception ({self.translation_engine}): {e}")
                return text, str(e)

        if self.translation_engine == "groq":
            if not self.get_all_groq_keys():
                return text, "Groq API key missing"
            tr_res, tr_err = await asyncio.to_thread(
                self._post_groq_translate_with_retry, text, (source_lang or ""), target_code
            )
            if tr_res:
                tr_clean = clean_transcription_text(tr_res.strip())
                tr_clean = filter_hesitation_fillers(tr_clean)
                return tr_clean, None
            return text, tr_err

        target_lang_en = self._resolve_lang_name_en(target_code)
        source_lang_en = self._resolve_lang_name_en(source_lang) if source_lang else "any language"
        stage2_instruction = self._build_stage2_translation_instruction(
            source_lang_en,
            target_lang_en,
            semantic_optimization=self.semantic_optimization
        )
        payload_stage2 = {
            "contents": [
                {
                    "parts": [
                        {
                            "text": f"Translate this amateur radio transmission from {source_lang_en} into {target_lang_en}:\n{text}"
                        }
                    ]
                }
            ],
            "system_instruction": {
                "parts": [
                    {
                        "text": stage2_instruction
                    }
                ]
            },
            "generationConfig": {
                "temperature": 0.0,
                "response_mime_type": "application/json"
            }
        }
        model_name, m_err = self._require_gemini_model()
        if m_err or not model_name:
            return text, m_err
        endpoint = f"models/{model_name}:generateContent"
        try:
            result2_json, err2 = await asyncio.to_thread(
                self._http_post_json_with_retry, endpoint, payload_stage2, "translate"
            )
            if result2_json:
                parsed2 = self._extract_result(result2_json)
                if parsed2 and parsed2.get("text"):
                    translated_text = clean_transcription_text(parsed2.get("text", "").strip())
                    translated_text = filter_hesitation_fillers(translated_text)
                    return translated_text, None
            return text, err2
        except Exception as e:
            return text, str(e)

    def _http_post_json(self, url: str, payload: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Content-Type": "application/json",
                "User-Agent": "ProxDMR-Transcriber/0.54"
            },
            method="POST"
        )
        try:
            with urllib.request.urlopen(req, timeout=12.0) as resp:
                data = resp.read().decode("utf-8")
                return json.loads(data), None
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            logger.error(f"[TRANSCRIBER] Gemini API HTTP {e.code}: {err_body}")
            clean_msg = f"HTTP {e.code}"
            try:
                err_data = json.loads(err_body)
                if isinstance(err_data, dict) and "error" in err_data:
                    m = err_data["error"].get("message", "")
                    s = err_data["error"].get("status", "")
                    if m:
                        clean_msg = f"HTTP {e.code} ({s}): {m}" if s else f"HTTP {e.code}: {m}"
            except Exception:
                if err_body:
                    clean_msg = f"HTTP {e.code}: {err_body[:120]}"
            return None, clean_msg
        except urllib.error.URLError as e:
            logger.error(f"[TRANSCRIBER] Gemini network error: {e.reason}")
            return None, _tr("transcriber.net_err_reason", fallback="Network error: {reason}", reason=e.reason)
        except TimeoutError:
            logger.error(f"[TRANSCRIBER] Gemini timeout (>12s)")
            return None, _tr("transcriber.gemini_timeout", fallback="Gemini API connection timeout (>12s)")
        except Exception as e:
            logger.error(f"[TRANSCRIBER] Gemini request error: {e}")
            return None, _tr("transcriber.req_err", fallback="Request error: {error}", error=e)

    def _extract_result(self, resp_json: Dict[str, Any]) -> Optional[Dict[str, str]]:
        try:
            candidates = resp_json.get("candidates", [])
            if not candidates:
                return None
            parts = candidates[0].get("content", {}).get("parts", [])
            if not parts:
                return None
            raw_text = parts[0].get("text", "").strip()
            if not raw_text:
                return None

            # Attempt clean JSON parse
            try:
                data = json.loads(raw_text)
                if isinstance(data, dict):
                    return {
                        "lang": str(data.get("lang", "---")),
                        "gender": str(data.get("gender", "male")).lower().strip(),
                        "pitch": str(data.get("pitch", "medium")).lower().strip(),
                        "text": str(data.get("text", ""))
                    }
            except Exception:
                pass

            # Fallback if markdown fence was included
            if "```" in raw_text:
                clean = raw_text.split("```")[1]
                if clean.startswith("json"):
                    clean = clean[4:]
                data = json.loads(clean.strip())
                if isinstance(data, dict):
                    return {
                        "lang": str(data.get("lang", "---")),
                        "gender": str(data.get("gender", "male")).lower().strip(),
                        "pitch": str(data.get("pitch", "medium")).lower().strip(),
                        "text": str(data.get("text", ""))
                    }

            # Fallback: treat whole response as text
            return {"lang": "---", "gender": "male", "pitch": "medium", "text": raw_text}
        except Exception as e:
            logger.debug(f"[TRANSCRIBER] Failed to parse model candidate: {e}")
            return None

    def fetch_available_models_with_pool(self, explicit_key: Optional[str] = None) -> List[Dict[str, Any]]:
        """Queries Gemini API models.list using active key pool or explicit key, with fallback."""
        if explicit_key and explicit_key.strip() and not explicit_key.startswith("•"):
            return self.fetch_available_models(explicit_key.strip())
        active_keys = self.get_all_keys()
        if not active_keys:
            return [_localize_model_item(m) for m in (DEFAULT_MODELS_DATA + DEFAULT_TTS_MODELS_DATA)]
        tried = set()
        for _ in range(min(len(active_keys), 3)):
            cand = self._get_next_key(exclude=tried, scope="models")
            if not cand:
                break
            tried.add(cand)
            res = self.fetch_available_models(cand)
            if res and res != [_localize_model_item(m) for m in (list(DEFAULT_MODELS_DATA) + list(DEFAULT_TTS_MODELS_DATA))]:
                return res
        return [_localize_model_item(m) for m in (list(DEFAULT_MODELS_DATA) + list(DEFAULT_TTS_MODELS_DATA))]

    @staticmethod
    def fetch_available_models(api_key: str) -> List[Dict[str, Any]]:
        """Queries Gemini API models.list and returns models capable of speech recognition/translation and TTS speech synthesis."""
        fallback_all = [_localize_model_item(m) for m in (DEFAULT_MODELS_DATA + DEFAULT_TTS_MODELS_DATA)]
        if not api_key:
            return fallback_all

        url = f"https://generativelanguage.googleapis.com/v1beta/models?key={api_key.strip()}"
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "ProxDMR-Transcriber/0.56"},
            method="GET"
        )
        try:
            with urllib.request.urlopen(req, timeout=10.0) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                models = data.get("models", [])
                result = []

                # Exclude truly unrelated modalities: images, videos, music, robotics, deep research, embeddings
                exclude_substrings = [
                    "image", "nano-banana", "imagen", "lyria", "music", "robotics",
                    "computer-use", "antigravity", "deep-research", "gemma", "customtools",
                    "aqa", "veo", "embedding", "gemini-omni"
                ]

                known_map = {m["id"]: m for m in (DEFAULT_MODELS_DATA + DEFAULT_TTS_MODELS_DATA)}

                for m in models:
                    name = m.get("name", "")
                    short_id = name[len("models/"):] if name.startswith("models/") else name
                    id_lower = short_id.lower()

                    if not id_lower.startswith("gemini-"):
                        continue

                    # Filter out non-audio modalities and retired/shut-down models
                    if any(ex in id_lower for ex in exclude_substrings):
                        continue
                    if is_retired_gemini_asr_model(short_id) or is_retired_gemini_tts_model(short_id):
                        continue

                    # If already in curated catalog, use curated details
                    if short_id in known_map:
                        result.append(_localize_model_item(known_map[short_id]))
                    else:
                        disp = m.get("displayName") or short_id
                        disp_lower = disp.lower()
                        if "tts" in id_lower or "tts" in disp_lower or "native-audio" in id_lower:
                            category = "tts"
                            badge = "TTS"
                            desc = _tr("transcriber.dyn_tts_desc", fallback="Specialized Gemini speech synthesis model (Text-to-Speech).")
                            caps = [_tr("transcriber.cap_speech_synthesis", fallback="Speech Synthesis"), _tr("transcriber.cap_tts", fallback="Text-to-Speech")]
                            name_str = f"{disp} — 🔊 {_tr('transcriber.dyn_tts_name', fallback='Speech Synthesis (TTS)')}"
                        elif "live-translate" in id_lower:
                            category = "transcribe"
                            badge = "Live Translate"
                            desc = _tr("transcriber.dyn_live_translate_desc", fallback="Real-time speech translation model.")
                            caps = [_tr("transcriber.cap_speech_recognition", fallback="Speech Recognition"), _tr("transcriber.cap_simultaneous_translation", fallback="Simultaneous Translation")]
                            name_str = f"{disp} — 🌐 {_tr('transcriber.dyn_live_translate_name', fallback='Simultaneous Translation (Live)')}"
                        elif "live" in id_lower:
                            category = "tts"
                            badge = "Live Voice"
                            desc = _tr("transcriber.dyn_live_voice_desc", fallback="Interactive Live API voice model with speech generation.")
                            caps = [_tr("transcriber.cap_speech_synthesis", fallback="Speech Synthesis"), _tr("transcriber.cap_live_audio", fallback="Live Audio")]
                            name_str = f"{disp} — 🎙️ Live Voice"
                        elif "transcribe" in id_lower:
                            category = "transcribe"
                            badge = "ASR"
                            desc = _tr("transcriber.dyn_asr_desc", fallback="Specialized model for audio transcription and speech translation.")
                            caps = [_tr("transcriber.cap_speech_transcription", fallback="Speech Transcription"), _tr("transcriber.cap_simultaneous_translation", fallback="Simultaneous Translation")]
                            name_str = f"{disp} — ⚡ {_tr('transcriber.dyn_asr_name', fallback='Speech Recognition (ASR)')}"
                        elif "lite" in id_lower:
                            category = "transcribe"
                            badge = "Flash-Lite"
                            desc = _tr("transcriber.dyn_lite_desc", fallback="Lightweight model with minimum latency for speech recognition and translation.")
                            caps = [_tr("transcriber.cap_speech_recognition", fallback="Speech Recognition"), _tr("transcriber.cap_simultaneous_translation", fallback="Simultaneous Translation"), _tr("transcriber.cap_low_latency", fallback="Low Latency")]
                            name_str = f"{disp} — ⚡ {_tr('transcriber.dyn_speech_plus_translate', fallback='Speech + Translate')} ({badge})"
                        elif "pro" in id_lower:
                            category = "transcribe"
                            badge = "Pro"
                            desc = _tr("transcriber.dyn_pro_desc", fallback="Flagship Pro model with high quality understanding of complex speech context.")
                            caps = [_tr("transcriber.cap_speech_recognition", fallback="Speech Recognition"), _tr("transcriber.cap_high_translation_accuracy", fallback="High Translation Accuracy"), _tr("transcriber.cap_deep_context", fallback="Deep Context")]
                            name_str = f"{disp} — 🧠 {_tr('transcriber.dyn_pro_name', fallback='Pro (Maximum Accuracy)')}"
                        else:
                            category = "transcribe"
                            badge = "Flash"
                            desc = _tr("transcriber.dyn_flash_desc", fallback="High-speed model for radio speech recognition and simultaneous translation.")
                            caps = [_tr("transcriber.cap_speech_recognition", fallback="Speech Recognition"), _tr("transcriber.cap_simultaneous_translation", fallback="Simultaneous Translation")]
                            name_str = f"{disp} — ⚡ {_tr('transcriber.dyn_speech_plus_translate', fallback='Speech + Translate')} ({badge})"

                        result.append({
                            "id": short_id,
                            "name": name_str,
                            "description": desc,
                            "badge": _tr(f"transcriber.badge_{_BADGE_I18N_KEYS[badge]}", fallback=badge) if badge in _BADGE_I18N_KEYS else badge,
                            "category": category,
                            "capabilities": caps
                        })

                # Ensure we always have both transcription and TTS models even if Google API omitted preview models
                existing_ids = {m["id"] for m in result}
                has_tts = any(m.get("category") == "tts" for m in result)
                if not has_tts:
                    for dm in DEFAULT_TTS_MODELS_DATA:
                        if dm["id"] not in existing_ids:
                            result.append(_localize_model_item(dm))

                has_transcribe = any(m.get("category") == "transcribe" for m in result)
                if not has_transcribe:
                    for dm in DEFAULT_MODELS_DATA:
                        if dm["id"] not in existing_ids:
                            result.append(_localize_model_item(dm))

                # Sort: transcription models first, then TTS models
                def sort_key(item):
                    cid = item["id"].lower()
                    cat = item.get("category", "transcribe")
                    if cat == "transcribe":
                        order = 0
                        if cid == "gemini-3.5-flash-lite": sub = 0
                        elif cid == "gemini-3.8-flash": sub = 1
                        elif cid == "gemini-4-hydrogen": sub = 2
                        elif cid == "gemini-3.5-transcribe": sub = 3
                        elif cid == "gemini-3.6-flash": sub = 4
                        elif cid == "gemini-4-argon": sub = 5
                        elif cid == "gemini-4-neon": sub = 6
                        elif cid == "gemini-4-carbon": sub = 7
                        elif cid == "gemini-flash-latest": sub = 8
                        elif cid == "gemini-flash-lite-latest": sub = 9
                        elif cid == "gemini-3.1-flash-lite": sub = 10
                        elif cid == "gemini-2.5-flash-lite": sub = 11
                        elif "flash-lite" in cid: sub = 12
                        elif "flash" in cid: sub = 13
                        elif "transcribe" in cid: sub = 14
                        elif "pro" in cid: sub = 15
                        else: sub = 16
                    else:
                        order = 1
                        if cid == "gemini-3.8-flash-lite-tts": sub = 0
                        elif cid == "gemini-3.8-flash-tts": sub = 1
                        elif cid == "gemini-3.8-live": sub = 2
                        elif "tts" in cid: sub = 3
                        elif "live" in cid or "native-audio" in cid: sub = 4
                        else: sub = 5
                    return (order, sub, cid)

                result.sort(key=sort_key)
                return result if result else fallback_all
        except Exception as e:
            logger.error(f"[TRANSCRIBER] fetch_available_models error: {e}")
            return fallback_all
