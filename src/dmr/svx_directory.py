# -*- coding: utf-8 -*-
"""
svx_directory.py - SVXReflector Server and TalkGroup Directory Manager for ProxDMR.
Maintains curated and cached SvxLink servers, status portal fetcher,
and popular TG presets.
"""

import asyncio
import json
import logging
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("proxdmr.svx_directory")

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
SVX_HOSTS_CACHE = DATA_DIR / "svx_hosts_cache.json"
SVX_CACHE_TTL_SEC = 12 * 3600
SVX_STATUS_CACHE_TTL_SEC = 20.0

DEFAULT_SVX_TGS: List[Dict[str, Any]] = [
    {"tg": 0, "name": "Standby / Silent (Monitor Only)", "desc": "Отключение активной передачи, только приём групп мониторинга"},
    {"tg": 1, "name": "Global / General", "desc": "Общая глобальная группа SvxLink"},
    {"tg": 9, "name": "Local Repeater", "desc": "Локальная разговорная группа репитера"},
    {"tg": 91, "name": "Worldwide International", "desc": "Международная всемирная группа"},
    {"tg": 250, "name": "Russia (RU)", "desc": "Основная русскоязычная национальная группа"},
    {"tg": 2501, "name": "Russia Round Table", "desc": "Круглый стол и межрегиональные трафики RU"},
    {"tg": 2502, "name": "Russia Northwest / SPb", "desc": "Северо-Западный регион и Санкт-Петербург"},
    {"tg": 2503, "name": "Russia Center / Moscow", "desc": "Центральный регион и Москва"},
    {"tg": 262, "name": "Germany (DL)", "desc": "Германия национальная группа"},
    {"tg": 240, "name": "Sweden (SM)", "desc": "Швеция национальная группа"},
    {"tg": 260, "name": "Poland (SP)", "desc": "Польша национальная группа"},
    {"tg": 235, "name": "United Kingdom (UK)", "desc": "Великобритания национальная группа"},
    {"tg": 208, "name": "France (F)", "desc": "Франция национальная группа"},
    {"tg": 999, "name": "Echo / Audio Test", "desc": "Эхо-тест проверки передачи и звука"},
]

LEGACY_DEAD_SVX_HOSTS = frozenset({
    "reflector.sm0svx.se",
    "svx.qrz.ru",
    "reflector.dstar.su",
    "spb.svxlink.ru",
    "reflector.svxlink.de",
    "reflector.smnet.se",
    "reflector.svxlink.pl",
    "reflector.svxlink.uk",
    "svx.openquad.net",
})

FALLBACK_SVX_SERVERS: List[Dict[str, Any]] = [
    {
        "id": "SVX-DE-FMFUNKNETZ",
        "name": "FM-Funknetz Germany (Primary)",
        "host": "nc3.fm-funknetz.de",
        "port": 5308,
        "country": "DE",
        "country_code": "DE",
        "country_name": "Germany",
        "portal_url": "https://fm-funknetz.de/",
        "status_url": "",
        "recommended": True,
        "preset_tgs": [1, 262, 2620, 91, 999]
    },
    {
        "id": "SVX-DE-FMFUNKNETZ-2",
        "name": "FM-Funknetz Germany (Backup)",
        "host": "master2.fm-funknetz.de",
        "port": 5308,
        "country": "DE",
        "country_code": "DE",
        "country_name": "Germany",
        "portal_url": "https://fm-funknetz.de/",
        "status_url": "",
        "preset_tgs": [1, 262, 2620, 91, 999]
    },
    {
        "id": "SVX-SE-SM0SVX",
        "name": "Sweden SM0SVX / SK3W (Stockholm)",
        "host": "svxreflector-sthlm.sk3w.se",
        "port": 5300,
        "country": "SE",
        "country_code": "SE",
        "country_name": "Sweden",
        "portal_url": "https://svxportal.sm2ampr.net/",
        "status_url": "",
        "preset_tgs": [240, 2400, 2402, 999]
    },
    {
        "id": "SVX-SE-FERNEBO",
        "name": "Sweden SM0SVX / SK3W (Fernebo)",
        "host": "svxreflector-fernebo.sk3w.se",
        "port": 5300,
        "country": "SE",
        "country_code": "SE",
        "country_name": "Sweden",
        "portal_url": "https://svxportal.sm2ampr.net/",
        "status_url": "",
        "preset_tgs": [240, 2400, 2402, 999]
    },
    {
        "id": "SVX-BE-SVXLINK",
        "name": "Belgium SVXLink (ON)",
        "host": "reflector.be.svx.link",
        "port": 5300,
        "country": "BE",
        "country_code": "BE",
        "country_name": "Belgium",
        "portal_url": "https://portal.be.svx.link/",
        "status_url": "",
        "preset_tgs": [1, 206, 2060, 999]
    },
    {
        "id": "SVX-RO-ROLINK",
        "name": "Romania RoLink Network (YO)",
        "host": "rolink.network",
        "port": 5300,
        "country": "RO",
        "country_code": "RO",
        "country_name": "Romania",
        "portal_url": "https://rolink.network/",
        "status_url": "",
        "preset_tgs": [1, 226, 2261, 999]
    },
    {
        "id": "SVX-IT-ARI",
        "name": "Italy ARI SvxLink (I)",
        "host": "svx.ampr.ari.it",
        "port": 5300,
        "country": "IT",
        "country_code": "IT",
        "country_name": "Italy",
        "portal_url": "http://svx.ampr.ari.it/",
        "status_url": "",
        "preset_tgs": [1, 222, 999]
    },
    {
        "id": "SVX-FR-RRF",
        "name": "France RRF (Réseau Répéteurs Francophones)",
        "host": "rrf.f5nlg.ovh",
        "port": 5300,
        "country": "FR",
        "country_code": "FR",
        "country_name": "France",
        "portal_url": "http://rrf4.f5nlg.ovh:82/",
        "status_url": "",
        "preset_tgs": [1, 208, 999]
    },
    {
        "id": "SVX-PL-FMPOLAND",
        "name": "Poland FM-Poland (SP)",
        "host": "fm-poland.pl",
        "port": 5300,
        "country": "PL",
        "country_code": "PL",
        "country_name": "Poland",
        "portal_url": "https://fm-poland.pl/",
        "status_url": "",
        "preset_tgs": [1, 260, 2600, 999]
    },
    {
        "id": "SVX-UA-UARADIO",
        "name": "Ukraine UARadioLink (UR)",
        "host": "svx.uaradio.link",
        "port": 5300,
        "country": "UA",
        "country_code": "UA",
        "country_name": "Ukraine",
        "portal_url": "",
        "status_url": "",
        "preset_tgs": [1, 255, 999]
    }
]


GENERIC_2LETTER_TLDS = frozenset({
    "IO", "CO", "ME", "TV", "CC", "WS", "FM", "AM", "TO", "AI", "GG", "IM", "JE", "AC", "SH", "TK", "ML", "GA", "CF", "GQ",
})

CCTLD_TO_ISO_COUNTRY: Dict[str, Tuple[str, str]] = {
    "RU": ("RU", "Russia"),
    "SU": ("RU", "Russia"),
    "XN--P1AI": ("RU", "Russia"),  # .рф
    "DE": ("DE", "Germany"),
    "PL": ("PL", "Poland"),
    "SE": ("SE", "Sweden"),
    "UA": ("UA", "Ukraine"),
    "BY": ("BY", "Belarus"),
    "KZ": ("KZ", "Kazakhstan"),
    "FR": ("FR", "France"),
    "IT": ("IT", "Italy"),
    "ES": ("ES", "Spain"),
    "NL": ("NL", "Netherlands"),
    "BE": ("BE", "Belgium"),
    "AT": ("AT", "Austria"),
    "CH": ("CH", "Switzerland"),
    "CZ": ("CZ", "Czechia"),
    "SK": ("SK", "Slovakia"),
    "HU": ("HU", "Hungary"),
    "RO": ("RO", "Romania"),
    "BG": ("BG", "Bulgaria"),
    "FI": ("FI", "Finland"),
    "NO": ("NO", "Norway"),
    "DK": ("DK", "Denmark"),
    "PT": ("PT", "Portugal"),
    "GR": ("GR", "Greece"),
    "TR": ("TR", "Turkey"),
    "IL": ("IL", "Israel"),
    "UK": ("GB", "United Kingdom"),
    "GB": ("GB", "United Kingdom"),
    "IE": ("IE", "Ireland"),
    "US": ("US", "United States"),
    "CA": ("CA", "Canada"),
    "AU": ("AU", "Australia"),
    "NZ": ("NZ", "New Zealand"),
    "JP": ("JP", "Japan"),
    "KR": ("KR", "South Korea"),
    "CN": ("CN", "China"),
    "BR": ("BR", "Brazil"),
    "AR": ("AR", "Argentina"),
    "CL": ("CL", "Chile"),
    "MX": ("MX", "Mexico"),
    "ZA": ("ZA", "South Africa"),
    "RS": ("RS", "Serbia"),
    "HR": ("HR", "Croatia"),
    "SI": ("SI", "Slovenia"),
    "BA": ("BA", "Bosnia and Herzegovina"),
    "MK": ("MK", "North Macedonia"),
    "ME": ("ME", "Montenegro"),
    "EE": ("EE", "Estonia"),
    "LV": ("LV", "Latvia"),
    "LT": ("LT", "Lithuania"),
    "MD": ("MD", "Moldova"),
    "AM": ("AM", "Armenia"),
    "GE": ("GE", "Georgia"),
    "AZ": ("AZ", "Azerbaijan"),
    "IS": ("IS", "Iceland"),
    "LU": ("LU", "Luxembourg"),
    "CY": ("CY", "Cyprus"),
    "MT": ("MT", "Malta"),
    "IN": ("IN", "India"),
    "ID": ("ID", "Indonesia"),
    "MY": ("MY", "Malaysia"),
    "PH": ("PH", "Philippines"),
    "TH": ("TH", "Thailand"),
    "SG": ("SG", "Singapore"),
}


def infer_country_from_domain(host: str) -> Tuple[str, str]:
    """
    Infers (country_code, country_name) from a domain name (ccTLD or country subdomain label).
    Returns ('GLOBAL', 'International') if the host is an IP address or has a generic TLD without country hints.
    """
    clean = str(host or "").strip().lower()
    if ":" in clean:
        clean = clean.split(":", 1)[0].strip()
    clean = clean.rstrip(".")
    if not clean or all(c.isdigit() or c == "." for c in clean):
        return "GLOBAL", "International"

    try:
        clean_idna = clean.encode("idna").decode("ascii")
    except Exception:
        clean_idna = clean

    parts = [p for p in clean_idna.split(".") if p]
    if len(parts) < 2:
        return "GLOBAL", "International"

    tld = parts[-1].upper()
    if tld in ("RU", "SU", "XN--P1AI") or clean.endswith(".рф"):
        return "RU", "Russia"
    if tld == "UK":
        return "GB", "United Kingdom"
    if tld in CCTLD_TO_ISO_COUNTRY and tld not in GENERIC_2LETTER_TLDS:
        return CCTLD_TO_ISO_COUNTRY[tld]
    if len(tld) == 2 and tld.isalpha() and tld not in GENERIC_2LETTER_TLDS:
        return tld, tld

    # Check intermediate subdomain labels (e.g. reflector.be.svx.link -> 'be' -> BE)
    for seg in reversed(parts[:-1]):
        seg_up = seg.upper()
        if seg_up in CCTLD_TO_ISO_COUNTRY and seg_up not in GENERIC_2LETTER_TLDS:
            return CCTLD_TO_ISO_COUNTRY[seg_up]
        for kw, (cc, cname) in (
            ("poland", ("PL", "Poland")),
            ("russia", ("RU", "Russia")),
            ("ukraine", ("UA", "Ukraine")),
            ("UARADIO".lower(), ("UA", "Ukraine")),
            ("funknetz", ("DE", "Germany")),
            ("germany", ("DE", "Germany")),
            ("sweden", ("SE", "Sweden")),
            ("france", ("FR", "France")),
            ("italy", ("IT", "Italy")),
            ("romania", ("RO", "Romania")),
            ("rolink", ("RO", "Romania")),
            ("belgium", ("BE", "Belgium")),
        ):
            if kw in seg:
                return cc, cname

    return "GLOBAL", "International"


class SVXDirectoryManager:
    """Manages SVXReflector directories and JSON status."""

    def __init__(self):
        self._servers: List[Dict[str, Any]] = []
        self._servers_by_id: Dict[str, Dict[str, Any]] = {}
        self._status_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}
        self._last_loaded: float = 0.0
        self._lock = asyncio.Lock()

        self._load_cached_servers()

    def _load_cached_servers(self):
        loaded_from_cache = False
        if SVX_HOSTS_CACHE.is_file():
            try:
                with open(SVX_HOSTS_CACHE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if isinstance(data, dict) and "servers" in data and isinstance(data["servers"], list):
                    cached_list = [
                        item for item in data["servers"]
                        if isinstance(item, dict)
                        and str(item.get("host") or "").strip()
                        and str(item.get("host") or "").strip().lower() not in LEGACY_DEAD_SVX_HOSTS
                    ]
                    if cached_list:
                        self._servers = cached_list
                        self._last_loaded = float(data.get("updated_at", 0.0))
                        loaded_from_cache = True
                        logger.info(f"[SVX_DIR] Loaded {len(self._servers)} SVX servers from disk cache")
            except Exception as e:
                logger.warning(f"[SVX_DIR] Error reading hosts cache: {e}")

        if not loaded_from_cache:
            self._servers = [dict(s) for s in FALLBACK_SVX_SERVERS]
        else:
            # Ensure all fallback servers are present alongside any user-added custom servers
            existing_hosts = {str(s.get("host") or "").strip().lower() for s in self._servers}
            for fb in FALLBACK_SVX_SERVERS:
                fb_host = str(fb.get("host") or "").strip().lower()
                if fb_host and fb_host not in existing_hosts:
                    self._servers.append(dict(fb))
                    existing_hosts.add(fb_host)

        for srv in self._servers:
            cc = str(srv.get("country_code") or srv.get("country") or "").strip().upper()
            if not cc or cc in ("GLOBAL", "XX"):
                inf_cc, inf_name = infer_country_from_domain(str(srv.get("host") or ""))
                if inf_cc and inf_cc != "GLOBAL":
                    srv["country"] = inf_cc
                    srv["country_code"] = inf_cc
                    srv["country_name"] = inf_name

        self._rebuild_lookup()

    def _save_cached_servers(self):
        try:
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            tmp_path = SVX_HOSTS_CACHE.with_suffix(".json.tmp")
            payload = {
                "updated_at": time.time(),
                "servers": self._servers,
            }
            with open(tmp_path, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
            tmp_path.replace(SVX_HOSTS_CACHE)
        except Exception as e:
            logger.warning(f"[SVX_DIR] Failed to save SVX hosts cache: {e}")

    def _rebuild_lookup(self):
        self._servers_by_id.clear()
        for s in self._servers:
            sid = (s.get("id") or "").upper()
            if sid:
                self._servers_by_id[sid] = s

    def register_custom_server(
        self,
        host: str,
        port: int = 5300,
        name: str = "",
        status_url: str = "",
    ) -> Optional[Dict[str, Any]]:
        """
        Permanently adds or updates a custom SVXReflector server in the SVX servers list
        and persists it to data/svx_hosts_cache.json. Infers country flag from domain name.
        """
        clean_host = str(host or "").strip()
        if ":" in clean_host and not clean_host.startswith("["):
            h_part, p_part = clean_host.rsplit(":", 1)
            clean_host = h_part.strip()
            if p_part.strip().isdigit() and (not port or port == 5300):
                port = int(p_part.strip())
        if not clean_host:
            return None
        try:
            clean_port = int(port or 5300)
            if not (1 <= clean_port <= 65535):
                clean_port = 5300
        except (TypeError, ValueError):
            clean_port = 5300

        inf_cc, inf_country_name = infer_country_from_domain(clean_host)
        host_lower = clean_host.lower()

        for existing in self._servers:
            if str(existing.get("host") or "").strip().lower() == host_lower:
                changed = False
                if int(existing.get("port") or 5300) != clean_port:
                    existing["port"] = clean_port
                    changed = True
                cur_cc = str(existing.get("country_code") or existing.get("country") or "").strip().upper()
                if (not cur_cc or cur_cc in ("GLOBAL", "XX")) and inf_cc != "GLOBAL":
                    existing["country"] = inf_cc
                    existing["country_code"] = inf_cc
                    existing["country_name"] = inf_country_name
                    changed = True
                if status_url and not existing.get("status_url"):
                    existing["status_url"] = status_url.strip()
                    changed = True
                if changed:
                    self._save_cached_servers()
                return existing

        clean_name = str(name or "").strip()
        if not clean_name or clean_name.lower() == host_lower:
            clean_name = clean_host

        slug = "".join(ch if ch.isalnum() else "-" for ch in clean_host.upper()).strip("-")
        custom_id = f"SVX-{inf_cc if inf_cc != 'GLOBAL' else 'CUSTOM'}-{slug}"[:48]
        base_id = custom_id
        seq = 2
        while custom_id.upper() in self._servers_by_id:
            custom_id = f"{base_id}-{seq}"
            seq += 1

        new_entry: Dict[str, Any] = {
            "id": custom_id,
            "name": clean_name,
            "host": clean_host,
            "port": clean_port,
            "country": inf_cc,
            "country_code": inf_cc,
            "country_name": inf_country_name,
            "portal_url": "",
            "status_url": str(status_url or "").strip(),
            "preset_tgs": [1, 91, 999],
            "custom": True,
        }
        self._servers.append(new_entry)
        self._rebuild_lookup()
        self._save_cached_servers()
        logger.info(f"[SVX_DIR] Registered permanent custom SVX server: {clean_host}:{clean_port} (country={inf_cc})")
        return new_entry

    def get_servers(self) -> List[Dict[str, Any]]:
        return list(self._servers)

    def get_default_tgs(self) -> List[Dict[str, Any]]:
        return list(DEFAULT_SVX_TGS)

    def find_server(self, query: str) -> Optional[Dict[str, Any]]:
        clean = (query or "").strip().upper()
        if not clean:
            return None
        if clean in self._servers_by_id:
            return self._servers_by_id[clean]
        for sid, s in self._servers_by_id.items():
            if (
                sid.startswith(clean)
                or clean == (s.get("host") or "").strip().upper()
                or clean in (s.get("name") or "").upper()
            ):
                return s
        return None

    async def fetch_server_status_json(self, status_url: str, force: bool = False) -> Dict[str, Any]:
        clean_url = (status_url or "").strip()
        if not clean_url.startswith("http://") and not clean_url.startswith("https://"):
            return {"nodes": [], "active_tgs": []}

        now = time.time()
        if not force and clean_url in self._status_cache:
            ts, data = self._status_cache[clean_url]
            if now - ts < SVX_STATUS_CACHE_TTL_SEC:
                return data

        loop = asyncio.get_running_loop()

        def fetch_json() -> str:
            req = urllib.request.Request(clean_url, headers={"User-Agent": "ProxDMR/2.9"})
            with urllib.request.urlopen(req, timeout=4) as resp:
                return resp.read().decode("utf-8", errors="replace")

        try:
            raw_text = await loop.run_in_executor(None, fetch_json)
            parsed = json.loads(raw_text)

            nodes_list: List[str] = []
            active_tgs: List[int] = []

            # Format 1: svxreflector /status returns dict of nodes
            if isinstance(parsed, dict):
                nodes_dict = parsed.get("nodes") or parsed.get("Nodes")
                if isinstance(nodes_dict, dict):
                    nodes_list = sorted(list(nodes_dict.keys()))
                elif isinstance(nodes_dict, list):
                    nodes_list = [str(n.get("callsign", n)) for n in nodes_dict]

                tgs = parsed.get("active_tgs") or parsed.get("talkgroups")
                if isinstance(tgs, list):
                    active_tgs = [int(tg) for tg in tgs if str(tg).isdigit()]

            res = {
                "nodes": nodes_list,
                "nodes_count": len(nodes_list),
                "active_tgs": active_tgs,
                "fetched_at": now
            }
            self._status_cache[clean_url] = (now, res)
            return res
        except Exception as e:
            logger.debug(f"[SVX_DIR] Status fetch failed for {clean_url}: {e}")
            res = {"nodes": [], "nodes_count": 0, "active_tgs": [], "error": str(e)}
            self._status_cache[clean_url] = (now, res)
            return res


svx_dir_mgr = SVXDirectoryManager()
