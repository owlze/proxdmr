import json
import os
import uuid
from pathlib import Path
from typing import List, Optional, Dict, Any
from pydantic import BaseModel, Field, field_validator, model_validator

CONFIG_DIR = Path(__file__).resolve().parent.parent / "config"
SETTINGS_FILE = CONFIG_DIR / "settings.json"

class HotspotConfig(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4())[:8])
    name: str = "Main Hotspot"
    callsign: str = "N0CALL"
    dmr_id: int = 0
    bm_ssid: int = Field(default=1, ge=1, le=99)

    @field_validator("bm_ssid", mode="before")
    @classmethod
    def validate_bm_ssid(cls, v: Any) -> int:
        try:
            val = int(v)
            if val < 1:
                return 1
            if val > 99:
                return 99
            return val
        except (ValueError, TypeError):
            return 1
    bm_master_host: str = "2322.master.brandmeister.network"
    bm_master_port: int = 62031
    bm_password: str = ""
    bm_api_key: str = ""
    network_type: str = "bm"
    rpto_options: str = ""
    xlx_module: str = "D"
    dmrplus_reflector: str = "4530"
    ysf_host: str = ""
    ysf_port: int = 42000
    ysf_room_id: str = ""
    ysf_room_name: str = ""
    ysf_room: Optional[str] = None
    ysf_name: Optional[str] = None
    ysf_dg_id: str = ""
    ysf_tx_dg_id: Optional[int] = None
    ysf_room_dg_ids: Dict[str, Any] = Field(default_factory=dict)
    m17_host: str = ""
    m17_port: int = 17000
    m17_reflector: str = ""
    m17_reflector_name: str = ""
    m17_module: str = "C"
    m17_callsign_suffix: str = "D"
    m17_can: int = 0
    m17_link_mode: str = "conn"
    m17_codec_mode: str = "3200"
    m17_dst_mode: str = "reflector"
    m17_meta_text: str = ""
    m17_server_type: str = "mrefd"
    m17_room_modules: Dict[str, str] = Field(default_factory=dict)
    dstar_reflector: str = "XLX250"
    dstar_reflector_name: str = ""
    dstar_host: str = ""
    dstar_port: int = 30001
    dstar_protocol: str = "auto"
    dstar_module: str = "D"
    dstar_local_module: str = "D"
    dstar_my2: str = "PROX"
    dstar_urcall: str = "CQCQCQ  "
    dstar_text: str = ""
    dstar_rx_only: bool = False
    dstar_room_modules: Dict[str, str] = Field(default_factory=dict)
    svx_host: str = ""
    svx_port: int = 5300
    svx_auth_key: str = ""
    svx_server_name: str = ""
    svx_status_url: str = ""
    svx_tg: int = 1
    svx_monitor_tgs: List[int] = Field(default_factory=lambda: [1, 250])
    svx_proto_ver: int = 2
    svx_codec: str = "OPUS"
    svx_tg_timeout: int = 0
    svx_node_info: str = ""
    svx_rx_only: bool = False

    @field_validator("m17_port", mode="before")
    @classmethod
    def validate_m17_port(cls, v: Any) -> int:
        try:
            p = int(v)
            if 1 <= p <= 65535:
                return p
        except (ValueError, TypeError):
            pass
        return 17000

    @field_validator("m17_module", mode="before")
    @classmethod
    def validate_m17_module(cls, v: Any) -> str:
        s = "".join(c for c in str(v or "C").strip().upper() if "A" <= c <= "Z")
        return s[0] if s else "C"

    @field_validator("m17_callsign_suffix", mode="before")
    @classmethod
    def validate_m17_suffix(cls, v: Any) -> str:
        if v is None:
            return "D"
        s = "".join(c for c in str(v).strip().upper() if ("A" <= c <= "Z" or "0" <= c <= "9"))
        return s[:1]

    @field_validator("m17_can", mode="before")
    @classmethod
    def validate_m17_can(cls, v: Any) -> int:
        try:
            c = int(v)
            return max(0, min(15, c))
        except (ValueError, TypeError):
            return 0

    @field_validator("m17_link_mode", mode="before")
    @classmethod
    def validate_m17_link_mode(cls, v: Any) -> str:
        val = str(v or "conn").strip().lower()
        return val if val in ("conn", "lstn") else "conn"

    @field_validator("m17_codec_mode", mode="before")
    @classmethod
    def validate_m17_codec_mode(cls, v: Any) -> str:
        val = str(v or "3200").strip()
        return val if val in ("3200", "1600") else "3200"

    @field_validator("m17_dst_mode", mode="before")
    @classmethod
    def validate_m17_dst_mode(cls, v: Any) -> str:
        val = str(v or "reflector").strip().lower()
        return val if val in ("reflector", "broadcast") else "reflector"

    @field_validator("m17_server_type", mode="before")
    @classmethod
    def validate_m17_server_type(cls, v: Any) -> str:
        val = str(v or "mrefd").strip().lower()
        return val if val in ("mrefd", "urfd", "vex", "custom") else "mrefd"

    @field_validator("dstar_protocol", mode="before")
    @classmethod
    def validate_dstar_protocol(cls, v: Any) -> str:
        val = str(v or "auto").strip().lower()
        return val if val in ("auto", "dextra", "dcs", "dplus") else "auto"

    @field_validator("dstar_module", "dstar_local_module", mode="before")
    @classmethod
    def validate_dstar_module(cls, v: Any) -> str:
        s = "".join(c for c in str(v or "D").strip().upper() if "A" <= c <= "Z")
        return s[0] if s else "D"

    @field_validator("dstar_my2", mode="before")
    @classmethod
    def validate_dstar_my2(cls, v: Any) -> str:
        s = "".join(c for c in str(v or "PROX").strip().upper() if ("A" <= c <= "Z" or "0" <= c <= "9"))
        return s[:4] or "PROX"

    @field_validator("svx_tg", mode="before")
    @classmethod
    def validate_svx_tg(cls, v: Any) -> int:
        try:
            tg = int(v)
            return max(0, min(99999999, tg))
        except (ValueError, TypeError):
            return 1

    @field_validator("svx_monitor_tgs", mode="before")
    @classmethod
    def validate_svx_monitor_tgs(cls, v: Any) -> List[int]:
        if isinstance(v, str):
            parts = [p.strip() for p in v.replace(";", ",").split(",") if p.strip()]
            res = []
            for p in parts:
                try:
                    res.append(max(0, int(p)))
                except (ValueError, TypeError):
                    pass
            return res[:20]
        elif isinstance(v, (list, tuple, set)):
            res = []
            for item in v:
                try:
                    res.append(max(0, int(item)))
                except (ValueError, TypeError):
                    pass
            return res[:20]
        return [1, 250]

    @model_validator(mode="before")
    @classmethod
    def sync_ysf_fields(cls, values: Any) -> Any:
        if isinstance(values, dict):
            net_type = str(values.get("network_type") or "").strip().lower()
            if net_type == "ysf":
                ysf_h = str(values.get("ysf_host") or "").strip()
                if ysf_h.isdigit():
                    values["ysf_host"] = ""
                bm_h = str(values.get("bm_master_host") or "").strip()
                if bm_h.isdigit():
                    values["bm_master_host"] = ""
            elif net_type == "m17":
                if values.get("m17_reflector"):
                    values["m17_reflector"] = str(values["m17_reflector"]).strip().upper()[:8]
                if values.get("m17_module"):
                    m_ch = "".join(c for c in str(values["m17_module"]).strip().upper() if "A" <= c <= "Z")
                    values["m17_module"] = m_ch[0] if m_ch else "C"
                m17_h = str(values.get("m17_host") or "").strip()
                m17_ref = str(values.get("m17_reflector") or "").strip().upper()
                if m17_h and (m17_h.upper() == m17_ref or m17_h.upper().startswith(("M17-", "URF", "VEX")) and "." not in m17_h):
                    values["m17_host"] = ""
                    m17_h = ""
                if not m17_h:
                    bm_h = str(values.get("bm_master_host") or "").strip()
                    if bm_h and "." in bm_h and "brandmeister.network" not in bm_h.lower():
                        values["m17_host"] = bm_h
            elif net_type == "dstar":
                dstar_h = str(values.get("dstar_host") or "").strip()
                bm_h = str(values.get("bm_master_host") or "").strip()
                if dstar_h and not bm_h:
                    values["bm_master_host"] = dstar_h
                elif bm_h and not dstar_h and "brandmeister.network" not in bm_h.lower():
                    values["dstar_host"] = bm_h
                dstar_p = values.get("dstar_port")
                if dstar_p:
                    values["bm_master_port"] = dstar_p
            elif net_type == "svx":
                svx_h = str(values.get("svx_host") or "").strip()
                bm_h = str(values.get("bm_master_host") or "").strip()
                if svx_h and not bm_h:
                    values["bm_master_host"] = svx_h
                elif bm_h and not svx_h and "brandmeister.network" not in bm_h.lower():
                    values["svx_host"] = bm_h
                svx_p = values.get("svx_port")
                if svx_p:
                    values["bm_master_port"] = svx_p
                svx_key = str(values.get("svx_auth_key") or "")
                bm_pw = str(values.get("bm_password") or "")
                if svx_key and not bm_pw:
                    values["bm_password"] = svx_key
                elif bm_pw and not svx_key:
                    values["svx_auth_key"] = bm_pw

            if "ysf_room" in values and values["ysf_room"] and not values.get("ysf_room_id"):
                values["ysf_room_id"] = str(values["ysf_room"])
            elif "ysf_room_id" in values and values["ysf_room_id"] and not values.get("ysf_room"):
                values["ysf_room"] = str(values["ysf_room_id"])

            if "ysf_name" in values and values["ysf_name"] and not values.get("ysf_room_name"):
                values["ysf_room_name"] = str(values["ysf_name"])
            elif "ysf_room_name" in values and values["ysf_room_name"] and not values.get("ysf_name"):
                values["ysf_name"] = str(values["ysf_room_name"])
        return values
    duplex: bool = True
    rx_freq: int = 438800000
    tx_freq: int = 431200000
    color_code: int = 1
    default_tg_ts1: int = 9990
    default_tg_ts2: int = 9990
    default_tg: int = 2501
    default_slot: int = 2
    autoconnect: bool = True
    rx_gain: float = 1.0
    tx_gain: float = 1.0
    talker_alias: str = ""
    send_talker_alias: bool = True
    collapsed: bool = False
    auto_tg_bm: bool = True
    auto_record: bool = True
    allstar_node: str = "1999"
    allstar_mode: str = "node"
    allstar_portal_password: str = ""
    allstar_always_online: bool = True
    allstar_allow_incoming: bool = True
    allstar_show_freq: bool = False
    allstar_show_tone: bool = False
    allstar_show_distance: bool = False
    qth_locator: str = ""
    show_server_load_indicator: bool = True
    hidden: bool = False
    model_config = {"extra": "allow"}

class AppSettings(BaseModel):
    active_hotspot_id: str = "default"
    loopback_mode: bool = False
    mute_on_ptt: bool = True
    volume_down_ptt: bool = True
    volume_up_ptt: bool = True
    sync_hotspot_volume: bool = True
    sync_system_volume: bool = True
    haptic_feedback: bool = True
    haptic_duration: int = 45
    simultaneous_slots: bool = False
    check_mic_on_tx: bool = True
    single_hotspot_audio: bool = False
    mute_fade_enabled: bool = True
    mute_fade_duration: float = 0.3
    show_server_load_indicator: bool = True
    server_load_ram_color: str = "#3399cc"
    server_load_cpu_color: str = "#99cc00"
    server_load_scale_px: int = 1
    server_load_scale_sec: int = 1
    ping_client_color: str = "#22c55e"
    ping_server_color: str = "#22c55e"
    theme: str = "dark"
    bg_type: str = "color"
    bg_color: str = "#04170c"
    bg_type_dark: str = "color"
    bg_color_dark: str = "#04170c"
    bg_type_light: str = "pattern"
    bg_color_light: str = "#f4f6f8"
    language: str = "ru"
    transcriber_enabled: bool = False
    transcriber_api_key: str = ""
    transcriber_api_keys: List[str] = Field(default_factory=list)
    transcriber_engine: str = "groq"
    transcriber_model: str = ""
    translation_engine: str = "groq"
    semantic_optimization: bool = False
    transcriber_target_lang: str = "ru"
    transcriber_source_lang: str = "auto"
    groq_api_key: str = ""
    groq_api_keys: List[str] = Field(default_factory=list)
    gemini_use_first_key_only: bool = False
    groq_use_first_key_only: bool = False
    gemini_use_first_key: Optional[bool] = None
    gemini_use_other_keys: Optional[bool] = None
    groq_use_first_key: Optional[bool] = None
    groq_use_other_keys: Optional[bool] = None
    tts_enabled: bool = False
    tts_engine: str = "piper"
    tts_model: str = ""
    tts_voice: str = "ru_RU-terra5871-medium"
    tts_voices_by_engine: Dict[str, str] = Field(default_factory=dict)
    tts_speed: float = 1.0
    tts_auto_speed: bool = False
    tts_auto_speed_max: float = 1.40
    tts_ducking_level: float = 0.03
    tts_pause_ducking_level: float = 0.13
    tts_mute_others: bool = True
    tts_announce_callsign: bool = False
    tts_skip_short_callsign: bool = True
    tts_piper_use_stress: bool = True
    tts_style: str = "radio"
    quick_mem: Dict[str, Any] = Field(default_factory=dict)
    client_settings: Dict[str, Any] = Field(default_factory=dict)
    recordings_settings: Dict[str, Any] = Field(default_factory=dict)
    qrz_com_username: str = ""
    qrz_com_password: str = ""
    hamqth_username: str = ""
    hamqth_password: str = ""
    disable_update_notifications: bool = False
    enable_network_colors: bool = True
    network_brand_colors: Dict[str, Any] = Field(default_factory=dict)
    hotspots: List[HotspotConfig] = Field(default_factory=list)
    contacts: List[Dict[str, Any]] = Field(default_factory=list)
    contacts_gateway: Dict[str, Any] = Field(default_factory=lambda: {"hotspot_id": "default", "slot": 2})
    ysf_favorites: List[Dict[str, Any]] = Field(default_factory=list)
    m17_favorites: List[Dict[str, Any]] = Field(default_factory=list)
    dstar_favorites: List[Dict[str, Any]] = Field(default_factory=list)
    svx_favorites: List[Dict[str, Any]] = Field(default_factory=list)
    model_config = {"extra": "allow"}

    @field_validator("tts_ducking_level", "tts_pause_ducking_level", mode="before")
    @classmethod
    def _clamp_tts_ducking_levels(cls, v: Any) -> float:
        try:
            f = float(v)
            if f > 1.0:
                f = f / 100.0
            return round(max(0.0, min(0.25, f)), 2)
        except (ValueError, TypeError):
            return 0.03

    @model_validator(mode="after")
    def _normalize_api_key_mode_flags(self) -> "AppSettings":
        if self.gemini_use_first_key is None and self.gemini_use_other_keys is None:
            if self.gemini_use_first_key_only:
                self.gemini_use_first_key = True
                self.gemini_use_other_keys = False
            else:
                self.gemini_use_first_key = True
                self.gemini_use_other_keys = True
        else:
            self.gemini_use_first_key = True if self.gemini_use_first_key is None else bool(self.gemini_use_first_key)
            self.gemini_use_other_keys = True if self.gemini_use_other_keys is None else bool(self.gemini_use_other_keys)
            if not self.gemini_use_first_key and not self.gemini_use_other_keys:
                self.gemini_use_first_key = True
        self.gemini_use_first_key_only = bool(self.gemini_use_first_key and not self.gemini_use_other_keys)

        if self.groq_use_first_key is None and self.groq_use_other_keys is None:
            if self.groq_use_first_key_only:
                self.groq_use_first_key = True
                self.groq_use_other_keys = False
            else:
                self.groq_use_first_key = True
                self.groq_use_other_keys = True
        else:
            self.groq_use_first_key = True if self.groq_use_first_key is None else bool(self.groq_use_first_key)
            self.groq_use_other_keys = True if self.groq_use_other_keys is None else bool(self.groq_use_other_keys)
            if not self.groq_use_first_key and not self.groq_use_other_keys:
                self.groq_use_first_key = True
        self.groq_use_first_key_only = bool(self.groq_use_first_key and not self.groq_use_other_keys)
        return self

    def get_active_hotspot(self) -> Optional[HotspotConfig]:
        for hs in self.hotspots:
            if hs.id == self.active_hotspot_id:
                return hs
        return self.hotspots[0] if self.hotspots else None

def load_app_settings() -> AppSettings:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    if not SETTINGS_FILE.exists():
        for def_path in (
            CONFIG_DIR / "default_settings.json",
            Path(__file__).resolve().parent / "default_settings.json",
        ):
            if def_path.exists():
                try:
                    with open(def_path, "r", encoding="utf-8-sig") as f:
                        raw_def = json.load(f)
                    return AppSettings(**raw_def)
                except Exception as e:
                    print(f"[CONFIG] Error loading {def_path}: {e}")
        default_hs = HotspotConfig(id="default", name="Main Hotspot", autoconnect=False)
        return AppSettings(active_hotspot_id="default", hotspots=[default_hs])

    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8-sig") as f:
            raw = json.load(f)

        # Migration from legacy single-hotspot settings.json
        if "hotspots" not in raw:
            hs = HotspotConfig(
                id="default",
                name="Main Hotspot",
                callsign=raw.get("callsign", "N0CALL"),
                dmr_id=raw.get("dmr_id", 0),
                bm_ssid=raw.get("bm_ssid", 1) if raw.get("bm_ssid", 0) > 0 else 1,
                bm_master_host=raw.get("bm_master_host", "2322.master.brandmeister.network"),
                bm_master_port=raw.get("bm_master_port", 62031),
                bm_password=raw.get("bm_password", ""),
                duplex=True,
                rx_freq=438800000,
                tx_freq=431200000,
                color_code=1,
                default_tg_ts1=91,
                default_tg_ts2=raw.get("default_tg", 2501),
                autoconnect=raw.get("bm_autoconnect", False),
                rx_gain=raw.get("rx_gain", 1.0),
                tx_gain=raw.get("tx_gain", 1.0),
            )
            app_settings = AppSettings(
                active_hotspot_id="default",
                loopback_mode=raw.get("loopback_mode", False),
                hotspots=[hs],
            )
            save_app_settings(app_settings)
            return app_settings

        app_settings = AppSettings(**raw)
        settings_modified = False
        if not app_settings.hotspots:
            app_settings.hotspots.append(HotspotConfig(id="default", name="Main Hotspot"))
            settings_modified = True

        for raw_hs in raw.get("hotspots", []):
            if isinstance(raw_hs, dict) and (raw_hs.get("bm_ssid") is None or not (1 <= raw_hs.get("bm_ssid", 1) <= 99)):
                settings_modified = True
                break

        # Clear retired / shut-down Gemini models so user picks an active model on first Gemini use
        _retired_asr_substrings = (
            "gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-", "gemini-1.5-",
            "gemini-3.1-flash-lite-preview", "gemini-3-pro-preview",
        )
        _tm_low = (app_settings.transcriber_model or "").strip().lower()
        if _tm_low and _tm_low != "gemini-2.5-flash-lite" and any(dep in _tm_low for dep in _retired_asr_substrings):
            app_settings.transcriber_model = ""
            settings_modified = True

        _retired_tts_substrings = (
            "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts",
            "gemini-2.5-pro-preview-tts", "gemini-3.1-flash-live-preview",
        )
        _ttsm_low = (app_settings.tts_model or "").strip().lower()
        if _ttsm_low and any(dep in _ttsm_low for dep in _retired_tts_substrings):
            app_settings.tts_model = ""
            settings_modified = True

        # Validate contacts_gateway hotspot_id
        valid_hs_ids = {h.id for h in app_settings.hotspots}
        gw_hid = (app_settings.contacts_gateway or {}).get("hotspot_id")
        if gw_hid not in valid_hs_ids:
            fallback_id = app_settings.hotspots[0].id if app_settings.hotspots else "default"
            if not app_settings.contacts_gateway:
                app_settings.contacts_gateway = {"hotspot_id": fallback_id, "slot": 2}
            else:
                app_settings.contacts_gateway["hotspot_id"] = fallback_id
            settings_modified = True

        # Migrate legacy bg_type
        if getattr(app_settings, "bg_type", None) in ("pattern1", "pattern2"):
            app_settings.bg_type = "pattern"
            settings_modified = True
        if getattr(app_settings, "bg_type_dark", None) in ("pattern1", "pattern2"):
            app_settings.bg_type_dark = "pattern"
            settings_modified = True
        if getattr(app_settings, "bg_type_light", None) in ("pattern1", "pattern2"):
            app_settings.bg_type_light = "pattern"
            settings_modified = True

        if settings_modified:
            save_app_settings(app_settings)
        return app_settings
    except Exception as e:
        print(f"[CONFIG] Error loading settings: {e}, using default")
        default_hs = HotspotConfig(id="default", name="Main Hotspot")
        return AppSettings(active_hotspot_id="default", hotspots=[default_hs])

def save_app_settings(app_settings: AppSettings) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
        json.dump(app_settings.model_dump(), f, indent=2, ensure_ascii=False)