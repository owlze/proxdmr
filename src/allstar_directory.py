# -*- coding: utf-8 -*-
"""
AllStarLink official global nodes directory manager & cache service.
Fetches official node database from http://allmondb.allstarlink.org/ (~41,000 nodes).
Caches parsed nodes in src/data/allstar_nodes_cache.json (TTL = 24h).
Provides fast O(1) exact matching and sub-millisecond prefix/substring search.
"""

import asyncio
import html
import json
import logging
import re
import socket
import struct
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import aiohttp
except ImportError:
    aiohttp = None

logger = logging.getLogger("proxdmr.allstar_dir")

DATA_DIR = Path(__file__).resolve().parent / "data"
ASL_CACHE_FILE = DATA_DIR / "allstar_nodes_cache.json"
ASL_ALLMON_URL = "https://allmondb.allstarlink.org/allmondb.php"
ASL_ALLMON_FALLBACK_URL = "http://allmondb.allstarlink.org/"
ASL_MAPDATA_URL = "https://stats.allstarlink.org/api/stats/mapData"
ASL_KEYED_URL = "https://stats.allstarlink.org/stats/keyed"
ASL_CACHE_TTL_SEC = 12 * 3600         # 12 hours (twice daily scheduled sync)
ALLMON_MIN_REFRESH_SEC = 900.0        # 15 minutes official AllmonDB CDN Cache Time
MAPDATA_REFRESH_TTL_SEC = 6 * 3600    # 6 hours systematic mapData refresh
STATS_NODE_MIN_INTERVAL_SEC = 2.2     # <= 27 req/min/IP (strictly under 30 req/min/IP limit)
MAX_HTTP_STATS_PER_BATCH = 8          # cap single-batch stats queries so probe stays fast & safe
KEYED_CACHE_TTL_SEC = 10.0            # 10 seconds cache for live keyed nodes table
PROBE_CACHE_TTL_SEC = 300.0           # 5 minutes (node telemetry cache)
CIRCUIT_BREAKER_COOLDOWN_SEC = 900.0  # 15 minutes
USER_AGENT = "ProxDMR/1.0"


def _clean_mapdata_frequency(raw_freq: str) -> str:
    """Extracts valid amateur radio frequency in MHz (28..1300 MHz), ignoring free-text hub descriptions."""
    s = (raw_freq or "").strip()
    if not s:
        return ""
    m = re.search(r"\b(\d{2,4}\.\d{2,5})(?:\s*([+-](?:\s*\d+(?:\.\d+)?)?))?", s)
    if not m:
        return ""
    try:
        mhz = float(m.group(1))
        if not (28.0 <= mhz <= 1300.0):
            return ""
    except ValueError:
        return ""
    base = m.group(1)
    shift = re.sub(r"\s+", "", m.group(2) or "")
    return f"{base}{shift} MHz" if shift else f"{base} MHz"


def _clean_mapdata_tone(raw_tone: str) -> str:
    """Extracts valid CTCSS frequency (60..260 Hz) or DCS code, ignoring free-text slogans."""
    s = (raw_tone or "").strip()
    if not s:
        return ""
    m_dcs = re.search(r"\b(?:DCS[\s-]*)?D?(\d{3})([NI])?\b", s, re.I)
    if m_dcs and ("D" in s.upper()):
        return f"D{m_dcs.group(1)}{(m_dcs.group(2) or 'N').upper()}"
    m_hz = re.match(r"^(?:PL\s*|CTCSS\s*)?(\d{2,3}(?:\.\d{1,2})?)\s*(?:HZ)?$", s, re.I)
    if m_hz:
        try:
            hz = float(m_hz.group(1))
            if 60.0 <= hz <= 260.0:
                return f"{hz:.1f} Hz"
        except ValueError:
            pass
    return ""

CURATED_POPULAR_NODES = [
    {"node": "1999", "callsign": "PARROT", "name": "Parrot Echo", "location": "Parrot Echo Repeater (audio & mic test)", "country": "LOCAL", "flag": "🦜"},
    {"node": "41522", "callsign": "HUBNET", "name": "HUBNet UK", "location": "United Kingdom National Hub", "country": "GB", "flag": "🇬🇧"},
    {"node": "27339", "callsign": "EASTC", "name": "East Coast Reflector", "location": "US East Coast ASL Hub", "country": "US", "flag": "🇺🇸"},
    {"node": "2143", "callsign": "WANRS", "name": "WAN RS System", "location": "Western PA & Ohio Hub", "country": "US", "flag": "🇺🇸"},
    {"node": "51010", "callsign": "WORLD", "name": "World Conference", "location": "Worldwide ASL Conference", "country": "GLOBAL", "flag": "🌐"},
    {"node": "28554", "callsign": "RU3AID", "name": "Moscow ASL Hub", "location": "Russian AllStarLink Node (RU3AID)", "country": "RU", "flag": "🇷🇺"},
    {"node": "52495", "callsign": "DL-NW", "name": "DL-Nordwest", "location": "German ASL Network", "country": "DE", "flag": "🇩🇪"},
    {"node": "2000", "callsign": "WESTC", "name": "Western Reflector", "location": "US Western System", "country": "US", "flag": "🇺🇸"},
    {"node": "43393", "callsign": "VKHUB", "name": "Australia ASL Hub", "location": "VK National Repeater Hub", "country": "AU", "flag": "🇦🇺"}
]

def detect_country_flag(callsign: str, location: str, node: str) -> Tuple[str, str]:
    if node in ("1999", "9998", "9999"):
        return ("LOCAL", "🦜")
    if node == "51010":
        return ("GLOBAL", "🌐")
    if node == "28554":
        return ("RU", "🇷🇺")
    c = (callsign or "").upper().strip()
    loc = (location or "").upper()

    if any(c.startswith(p) for p in ("RA", "RC", "RD", "RG", "RN", "RO", "RT", "RU", "RV", "RW", "RX", "RY", "RZ", "UA", "UB", "UC", "UD", "UF", "UG", "UH", "UI")) or bool(re.search(r"\b(RUSSIA|RUSSIAN)\b", loc)):
        return ("RU", "🇷🇺")
    if any(c.startswith(p) for p in ("DL", "DJ", "DK", "DO", "DF", "DH", "DB", "DG", "DC", "DD", "DM")) or "GERMANY" in loc:
        return ("DE", "🇩🇪")
    if any(c.startswith(p) for p in ("G", "M", "2E", "2M", "2D")) or "UNITED KINGDOM" in loc or "ENGLAND" in loc or "UK" in loc:
        return ("GB", "🇬🇧")
    if any(c.startswith(p) for p in ("VK", "AX")) or "AUSTRALIA" in loc:
        return ("AU", "🇦🇺")
    if c.startswith("ZL") or "NEW ZEALAND" in loc:
        return ("NZ", "🇳🇿")
    if any(c.startswith(p) for p in ("VE", "VA", "VO", "VY")) or "CANADA" in loc:
        return ("CA", "🇨🇦")
    if any(c.startswith(p) for p in ("JA", "JH", "JR", "JE", "JF", "JG", "JI", "JJ", "JK", "JL", "JM", "JN", "JO", "JP", "7J", "7K", "7L", "7M", "7N")) or "JAPAN" in loc:
        return ("JP", "🇯🇵")
    if c.startswith("F") or "FRANCE" in loc:
        return ("FR", "🇫🇷")
    if c.startswith("I") or "ITALY" in loc:
        return ("IT", "🇮🇹")
    if any(c.startswith(p) for p in ("EA", "EB", "EC", "ED")) or "SPAIN" in loc:
        return ("ES", "🇪🇸")
    if any(c.startswith(p) for p in ("UR", "US", "UT", "UU", "UV", "UW", "UX", "UY", "UZ")) or "UKRAINE" in loc:
        return ("UA", "🇺🇦")
    if any(c.startswith(p) for p in ("SP", "SQ", "SN", "SO", "3Z")) or "POLAND" in loc:
        return ("PL", "🇵🇱")
    if c.startswith("OE") or "AUSTRIA" in loc:
        return ("AT", "🇦🇹")
    if any(c.startswith(p) for p in ("HB9", "HB0")) or "SWITZERLAND" in loc:
        return ("CH", "🇨🇭")
    if any(c.startswith(p) for p in ("PA", "PB", "PC", "PD", "PE", "PF", "PG", "PH", "PI")) or "NETHERLANDS" in loc:
        return ("NL", "🇳🇱")
    if any(c.startswith(p) for p in ("OH", "OF", "OG", "OI")) or "FINLAND" in loc:
        return ("FI", "🇫🇮")
    if any(c.startswith(p) for p in ("SM", "SA", "SB", "SC", "SD", "SE", "SF", "SG", "SH", "SI", "SJ", "SK")) or "SWEDEN" in loc:
        return ("SE", "🇸🇪")
    if any(c.startswith(p) for p in ("LA", "LB", "LC", "LD", "LE", "LF", "LG", "LH", "LI", "LJ", "LN")) or "NORWAY" in loc:
        return ("NO", "🇳🇴")
    if any(c.startswith(p) for p in ("ZS", "ZR", "ZT", "ZU")) or "SOUTH AFRICA" in loc:
        return ("ZA", "🇿🇦")
    if any(c.startswith(p) for p in ("LU", "LW", "AY", "AZ")) or "ARGENTINA" in loc:
        return ("AR", "🇦🇷")
    if any(c.startswith(p) for p in ("PY", "PP", "PR", "PS", "PT", "PU", "PV", "PW", "PX")) or "BRAZIL" in loc:
        return ("BR", "🇧🇷")
    if any(c.startswith(p) for p in ("XE", "XA", "XB", "XC", "4A", "6D")) or "MEXICO" in loc:
        return ("MX", "🇲🇽")
    if any(c.startswith(p) for p in ("ON", "OO", "OP", "OQ", "OR", "OS", "OT")) or "BELGIUM" in loc:
        return ("BE", "🇧🇪")
    if any(c.startswith(p) for p in ("HS", "E2")) or "THAILAND" in loc:
        return ("TH", "🇹🇭")
    if any(c.startswith(p) for p in ("KP4", "WP4", "NP4")) or "PUERTO RICO" in loc:
        return ("PR", "🇵🇷")
    if c.startswith("VU") or "INDIA" in loc:
        return ("IN", "🇮🇳")
    if any(c.startswith(p) for p in ("DU", "DV", "DW", "DX", "DZ", "4F")) or "PHILIPPINES" in loc:
        return ("PH", "🇵🇭")
    if any(c.startswith(p) for p in ("YB", "YC", "YD", "YE", "YF", "YG", "YH")) or "INDONESIA" in loc:
        return ("ID", "🇮🇩")
    if any(c.startswith(p) for p in ("9M", "9W")) or "MALAYSIA" in loc:
        return ("MY", "🇲🇾")
    if any(c.startswith(p) for p in ("CE", "XQ", "3G")) or "CHILE" in loc:
        return ("CL", "🇨🇱")
    if any(c.startswith(p) for p in ("HK", "HJ", "5J", "5K")) or "COLOMBIA" in loc:
        return ("CO", "🇨🇴")
    if any(c.startswith(p) for p in ("SV", "SX", "SZ", "J4")) or "GREECE" in loc:
        return ("GR", "🇬🇷")
    if any(c.startswith(p) for p in ("OK", "OL")) or "CZECH" in loc:
        return ("CZ", "🇨🇿")
    if any(c.startswith(p) for p in ("YO", "YP", "YQ", "YR")) or "ROMANIA" in loc:
        return ("RO", "🇷🇴")
    if any(c.startswith(p) for p in ("LZ",)) or "BULGARIA" in loc:
        return ("BG", "🇧🇬")
    if any(c.startswith(p) for p in ("HA", "HG")) or "HUNGARY" in loc:
        return ("HU", "🇭🇺")
    if any(c.startswith(p) for p in ("OZ", "OU", "OV", "OW", "5P", "5Q")) or "DENMARK" in loc:
        return ("DK", "🇩🇰")
    if any(c.startswith(p) for p in ("CT", "CQ", "CR", "CS")) or "PORTUGAL" in loc:
        return ("PT", "🇵🇹")
    if any(c.startswith(p) for p in ("EI", "EJ")) or "IRELAND" in loc:
        return ("IE", "🇮🇪")
    if any(c.startswith(p) for p in ("4X", "4Z")) or "ISRAEL" in loc:
        return ("IL", "🇮🇱")
    if any(c.startswith(p) for p in ("TA", "TB", "TC", "YM")) or "TURKEY" in loc or "TURKIYE" in loc:
        return ("TR", "🇹🇷")
    if any(c.startswith(p) for p in ("BV", "BM", "BN", "BO", "BP", "BQ", "BU", "BW", "BX")) or "TAIWAN" in loc:
        return ("TW", "🇹🇼")
    if any(c.startswith(p) for p in ("BA", "BD", "BG", "BH", "BI", "BJ", "BL", "BR", "BT", "BY", "BZ")) or "CHINA" in loc:
        return ("CN", "🇨🇳")
    if any(c.startswith(p) for p in ("HL", "DS", "6K", "6L", "6M", "6N", "D7", "D8", "D9")) or "KOREA" in loc:
        return ("KR", "🇰🇷")
    if any(c.startswith(p) for p in ("W", "K", "N", "AA", "AB", "AC", "AD", "AE", "AF", "AG", "AH", "AI", "AJ", "AK", "AL")) or ", US" in loc or "USA" in loc or "UNITED STATES" in loc:
        return ("US", "🇺🇸")
    return ("INT", "🌐")

class AllStarDirectoryManager:
    def __init__(self):
        self._nodes: List[Dict[str, Any]] = list(CURATED_POPULAR_NODES)
        self._node_index: Dict[str, Dict[str, Any]] = {n["node"]: n for n in CURATED_POPULAR_NODES}
        self._last_loaded_ts: float = 0.0
        self._last_network_sync_ts: float = 0.0
        self._last_mapdata_sync_ts: float = 0.0
        self._last_sync_throttled: bool = False
        self._last_single_stats_req_ts: float = 0.0
        self._source: str = "builtin"
        self._updating: bool = False
        self._probe_cache: Dict[str, Dict[str, Any]] = {}
        self._probe_cache_ts: Dict[str, float] = {}
        self._stats_http_lock: Optional[asyncio.Lock] = None
        self._stats_circuit_broken: bool = False
        self._stats_circuit_broken_ts: float = 0.0
        self._keyed_cache: List[Dict[str, Any]] = []
        self._keyed_cache_ts: float = 0.0
        self._keyed_fail_ts: float = 0.0
        self._keyed_lock: Optional[asyncio.Lock] = None

    def _get_stats_http_lock(self) -> asyncio.Lock:
        if self._stats_http_lock is None:
            self._stats_http_lock = asyncio.Lock()
        return self._stats_http_lock

    def _get_keyed_lock(self) -> asyncio.Lock:
        if self._keyed_lock is None:
            self._keyed_lock = asyncio.Lock()
        return self._keyed_lock

    def get_sync_cooldown_remaining(self) -> int:
        if self._last_network_sync_ts <= 0 or len(self._nodes) <= 100:
            return 0
        rem = ALLMON_MIN_REFRESH_SEC - (time.time() - self._last_network_sync_ts)
        return max(0, int(round(rem))) if rem > 0 else 0

    def get_stats(self) -> Dict[str, Any]:
        with_geo = sum(1 for n in self._nodes if n.get("lat") is not None and n.get("lon") is not None)
        return {
            "total": len(self._nodes),
            "with_geo": with_geo,
            "last_sync": int(self._last_loaded_ts),
            "last_mapdata_sync": int(self._last_mapdata_sync_ts),
            "cooldown_sec": self.get_sync_cooldown_remaining(),
            "source": self._source
        }

    def _load_cache(self) -> bool:
        if not ASL_CACHE_FILE.exists():
            return False
        try:
            with open(ASL_CACHE_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            nodes = data.get("nodes", [])
            if isinstance(nodes, list) and len(nodes) > 10:
                self._nodes = nodes
                self._node_index = {str(n.get("node")): n for n in nodes if "node" in n}
                # Ensure curated nodes are present in index
                for cn in CURATED_POPULAR_NODES:
                    if cn["node"] not in self._node_index:
                        self._nodes.insert(0, cn)
                        self._node_index[cn["node"]] = cn
                self._last_loaded_ts = data.get("generated_at", ASL_CACHE_FILE.stat().st_mtime)
                self._source = "cache"
                logger.info(f"[ASL-DIR] Loaded {len(self._nodes)} nodes from cache")
                return True
        except Exception as e:
            logger.warning(f"[ASL-DIR] Failed to read cache {ASL_CACHE_FILE}: {e}")
        return False

    def _save_cache(self):
        try:
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            payload = {
                "generated_at": int(time.time()),
                "count": len(self._nodes),
                "nodes": self._nodes
            }
            tmp_file = ASL_CACHE_FILE.with_suffix(".tmp")
            with open(tmp_file, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
            tmp_file.replace(ASL_CACHE_FILE)
            logger.info(f"[ASL-DIR] Saved {len(self._nodes)} nodes to {ASL_CACHE_FILE}")
        except Exception as e:
            logger.error(f"[ASL-DIR] Failed to write cache: {e}")

    def _download_mapdata_sync(self) -> Dict[str, Dict[str, Any]]:
        """Downloads and parses https://stats.allstarlink.org/api/stats/mapData (lat, lon, frequency, ctcss)."""
        import gzip
        import ssl
        req = urllib.request.Request(
            ASL_MAPDATA_URL,
            headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"}
        )
        ctx = ssl.create_default_context()
        with urllib.request.urlopen(req, timeout=15, context=ctx) as resp:
            raw = resp.read()
            if resp.headers.get("Content-Encoding") == "gzip":
                raw = gzip.decompress(raw)
            content = raw.decode("utf-8", errors="replace")

        geo_map: Dict[str, Dict[str, Any]] = {}
        for line in content.splitlines():
            cols = line.split("\t")
            if len(cols) < 4:
                continue
            n_str = cols[0].strip()
            if not n_str or not n_str.isdigit():
                continue
            lat_val: Optional[float] = None
            lon_val: Optional[float] = None
            try:
                lt = float(cols[2].strip())
                ln = float(cols[3].strip())
                if -90.0 <= lt <= 90.0 and -180.0 <= ln <= 180.0 and not (abs(lt) < 0.001 and abs(ln) < 0.001):
                    lat_val = round(lt, 5)
                    lon_val = round(ln, 5)
            except (ValueError, IndexError):
                pass
            raw_loc = cols[4].strip() if len(cols) > 4 else ""
            freq_clean = _clean_mapdata_frequency(cols[5] if len(cols) > 5 else "")
            tone_clean = _clean_mapdata_tone(cols[6] if len(cols) > 6 else "")
            if lat_val is not None or freq_clean or tone_clean or raw_loc:
                geo_map[n_str] = {
                    "lat": lat_val,
                    "lon": lon_val,
                    "frequency": freq_clean,
                    "ctcss": tone_clean,
                    "map_location": raw_loc,
                }
        return geo_map

    def _apply_mapdata_to_nodes(self, nodes_list: List[Dict[str, Any]], geo_map: Dict[str, Dict[str, Any]]) -> int:
        if not geo_map:
            return 0
        enriched_count = 0
        for item in nodes_list:
            n_str = str(item.get("node") or "").strip()
            g = geo_map.get(n_str)
            if not g:
                continue
            if g.get("lat") is not None and g.get("lon") is not None:
                item["lat"] = g["lat"]
                item["lon"] = g["lon"]
            if g.get("frequency"):
                item["frequency"] = g["frequency"]
            elif not item.get("frequency"):
                # Try extracting frequency if AllmonDB description itself carried one
                item["frequency"] = _clean_mapdata_frequency(item.get("name", ""))
            if g.get("ctcss"):
                item["ctcss"] = g["ctcss"]
            if not item.get("location") and g.get("map_location"):
                item["location"] = g["map_location"]
            enriched_count += 1
        return enriched_count

    def _download_and_parse(self) -> List[Dict[str, Any]]:
        import gzip
        import ssl
        content = ""
        last_err = None
        for url_candidate in (ASL_ALLMON_URL, ASL_ALLMON_FALLBACK_URL):
            try:
                req = urllib.request.Request(
                    url_candidate,
                    headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"}
                )
                ctx = ssl.create_default_context() if url_candidate.startswith("https://") else None
                with urllib.request.urlopen(req, timeout=15, context=ctx) as resp:
                    raw = resp.read()
                    if resp.headers.get("Content-Encoding") == "gzip":
                        raw = gzip.decompress(raw)
                    content = raw.decode("utf-8", errors="replace")
                if content and "|" in content:
                    break
            except Exception as exc:
                last_err = exc
                logger.warning(f"[ASL-DIR] Fetch attempt failed for {url_candidate}: {exc}")

        if not content:
            raise RuntimeError(f"Unable to fetch AllmonDB: {last_err}")

        lines = content.splitlines()
        parsed = []
        seen = set()

        # Preserve previously cached geo/freq/tone metadata across refreshes if mapData is temporarily throttled
        prev_index = self._node_index or {}

        # Add curated nodes first
        for cn in CURATED_POPULAR_NODES:
            c_copy = dict(cn)
            old_c = prev_index.get(c_copy["node"])
            if old_c:
                for k_extra in ("frequency", "ctcss", "lat", "lon"):
                    if old_c.get(k_extra) is not None and k_extra not in c_copy:
                        c_copy[k_extra] = old_c[k_extra]
            parsed.append(c_copy)
            seen.add(c_copy["node"])

        for l in lines:
            parts = l.strip().split("|")
            if len(parts) >= 2:
                n_str = parts[0].strip()
                if not n_str or not n_str.isdigit():
                    continue
                if n_str in seen:
                    continue
                call = parts[1].strip()
                desc = parts[2].strip() if len(parts) > 2 else ""
                loc = parts[3].strip() if len(parts) > 3 else ""
                country, flag = detect_country_flag(call, loc, n_str)
                name = desc if desc else (f"{call} Repeater" if call else f"Node {n_str}")
                old_entry = prev_index.get(n_str) or {}
                freq_from_desc = _clean_mapdata_frequency(desc)
                item = {
                    "node": n_str,
                    "callsign": call,
                    "name": name,
                    "location": loc or desc,
                    "country": country,
                    "flag": flag,
                    "frequency": old_entry.get("frequency") or freq_from_desc or "",
                    "ctcss": old_entry.get("ctcss") or "",
                    "lat": old_entry.get("lat"),
                    "lon": old_entry.get("lon"),
                }
                parsed.append(item)
                seen.add(n_str)
        return parsed

    async def refresh_mapdata(self, force: bool = False) -> int:
        """Systematically refreshes repeater GPS coordinates, frequencies, and CTCSS tones from stats/mapData."""
        now = time.time()
        # Respect Stats API 1 req/min/IP limit and CDN friendliness (min 120s even on force)
        min_gap = 120.0 if force else MAPDATA_REFRESH_TTL_SEC
        if self._last_mapdata_sync_ts > 0 and (now - self._last_mapdata_sync_ts) < min_gap:
            return 0
        try:
            geo_map = await asyncio.to_thread(self._download_mapdata_sync)
            if geo_map:
                cnt = self._apply_mapdata_to_nodes(self._nodes, geo_map)
                self._node_index = {n["node"]: n for n in self._nodes}
                self._last_mapdata_sync_ts = time.time()
                await asyncio.to_thread(self._save_cache)
                logger.info(f"[ASL-DIR] Enriched {cnt} AllStarLink nodes with GPS/Freq/CTCSS from stats/mapData")
                return cnt
        except Exception as e:
            logger.warning(f"[ASL-DIR] stats/mapData refresh warning: {e}")
        return 0

    async def fetch_nodes(self, force: bool = False) -> List[Dict[str, Any]]:
        self._last_sync_throttled = False
        if self._updating:
            return self._nodes

        now = time.time()
        # Try loading from disk first if memory holds only builtin curated nodes
        if len(self._nodes) <= len(CURATED_POPULAR_NODES):
            self._load_cache()

        has_cached_geo = any(n.get("lat") is not None for n in self._nodes[:200])

        # Enforce official AllStarLink 15-minute (900s) CDN cooldown even when force=True!
        if force and self._last_network_sync_ts > 0 and len(self._nodes) > 100:
            if (now - self._last_network_sync_ts) < ALLMON_MIN_REFRESH_SEC:
                self._last_sync_throttled = True
                logger.info(
                    f"[ASL-DIR] Manual sync throttled by 15m AllmonDB CDN policy ({self.get_sync_cooldown_remaining()}s remaining)"
                )
                if not has_cached_geo:
                    await self.refresh_mapdata(force=True)
                return self._nodes

        # If cache exists and is fresh, and not forced, reuse it (backfilling mapData once if geo is missing)
        if not force and len(self._nodes) > 100 and (now - self._last_loaded_ts) < ASL_CACHE_TTL_SEC:
            if not has_cached_geo and self._last_mapdata_sync_ts == 0.0:
                asyncio.create_task(self.refresh_mapdata(force=True))
            return self._nodes

        self._updating = True
        try:
            logger.info(f"[ASL-DIR] Fetching AllStarLink database from {ASL_ALLMON_URL}...")
            parsed = await asyncio.to_thread(self._download_and_parse)
            if len(parsed) > 100:
                try:
                    geo_map = await asyncio.to_thread(self._download_mapdata_sync)
                    if geo_map:
                        self._apply_mapdata_to_nodes(parsed, geo_map)
                        self._last_mapdata_sync_ts = time.time()
                except Exception as map_err:
                    logger.warning(f"[ASL-DIR] Optional mapData enrichment skipped during sync: {map_err}")
                self._nodes = parsed
                self._node_index = {n["node"]: n for n in parsed}
                self._last_loaded_ts = time.time()
                self._last_network_sync_ts = self._last_loaded_ts
                self._source = "allmondb.allstarlink.org (HTTPS)"
                await asyncio.to_thread(self._save_cache)
                logger.info(f"[ASL-DIR] Successfully synchronized {len(self._nodes)} AllStarLink nodes")
        except Exception as e:
            logger.error(f"[ASL-DIR] Sync error: {e}")
            if len(self._nodes) <= len(CURATED_POPULAR_NODES):
                self._load_cache()
        finally:
            self._updating = False

        return self._nodes

    def get_node_info(self, node: str, fallback_callsign: str = "", fallback_location: str = "") -> Dict[str, Any]:
        """Returns normalized node information with flag, callsign, extracted city, frequency, CTCSS, and GPS."""
        if not self._node_index:
            self._load_cache()
        n_str = str(node or "").strip()
        fb_call = (fallback_callsign or "").strip()
        fb_loc = (fallback_location or "").strip()
        info = self._node_index.get(n_str)
        if info:
            loc = (info.get("location") or fb_loc or info.get("name") or "").strip()
            city = loc.split(",")[0].split("/")[0].strip() if loc else ""
            call = info.get("callsign") or fb_call or f"Node {n_str}"
            flag = info.get("flag") or "🌐"
            country = info.get("country") or "INT"
            if flag == "🌐" and (call or loc):
                det_country, det_flag = detect_country_flag(call, loc, n_str)
                if det_flag != "🌐":
                    country, flag = det_country, det_flag
            return {
                "node": n_str,
                "callsign": call,
                "name": info.get("name") or call,
                "location": loc,
                "city": city,
                "country": country,
                "flag": flag,
                "frequency": info.get("frequency") or "",
                "ctcss": info.get("ctcss") or "",
                "lat": info.get("lat"),
                "lon": info.get("lon"),
            }

        # Fallback if node not in global directory (including incoming AppAuth callsign)
        is_callsign_peer = bool(n_str and not n_str.isdigit())
        eff_call = fb_call or (n_str if is_callsign_peer else f"Node {n_str}")
        country, flag = detect_country_flag(eff_call, fb_loc, n_str) if (fb_call or fb_loc or is_callsign_peer) else ("INT", "🌐")
        fb_city = fb_loc.split(",")[0].split("/")[0].strip() if fb_loc else ""
        return {
            "node": n_str,
            "callsign": eff_call,
            "name": fb_loc or eff_call,
            "location": fb_loc,
            "city": fb_city,
            "country": country,
            "flag": flag,
            "frequency": "",
            "ctcss": "",
            "lat": None,
            "lon": None,
        }

    def get_nodes_by_callsign(self, callsign: str) -> List[Dict[str, Any]]:
        """Returns all AllStarLink directory nodes matching a given callsign."""
        cs = str(callsign or "").strip().upper()
        if not cs:
            return []
        if len(self._nodes) <= len(CURATED_POPULAR_NODES):
            self._load_cache()
        base_cs = cs.split("/")[0].split("-")[0].strip()
        targets = {cs}
        if base_cs and len(base_cs) >= 3:
            targets.add(base_cs)
        matches: List[Dict[str, Any]] = []
        seen_nodes = set()
        for item in self._nodes:
            item_cs = str(item.get("callsign") or "").strip().upper()
            if not item_cs:
                continue
            item_base = item_cs.split("/")[0].split("-")[0].strip()
            if item_cs in targets or item_base in targets:
                n_str = str(item.get("node") or "").strip()
                if not n_str or n_str in seen_nodes:
                    continue
                seen_nodes.add(n_str)
                matches.append({
                    "node": n_str,
                    "callsign": item_cs,
                    "name": item.get("name") or item_cs,
                    "location": item.get("location") or "",
                    "country": item.get("country") or "INT",
                    "flag": item.get("flag") or "🌐",
                })
                if len(matches) >= 15:
                    break
        return matches

    def search(self, query: str = "", limit: int = 50) -> Dict[str, Any]:
        q = (query or "").strip().lower()
        if not q:
            curated_keys = [cn["node"] for cn in CURATED_POPULAR_NODES]
            res = []
            seen = set()
            for k in curated_keys:
                if k in self._node_index:
                    res.append(self._node_index[k])
                    seen.add(k)
            for item in self._nodes:
                if item["node"] not in seen:
                    res.append(item)
                    seen.add(item["node"])
                if len(res) >= limit:
                    break
            return {
                "status": "ok",
                "total": len(self._nodes),
                "count": len(res),
                "last_sync": int(self._last_loaded_ts),
                "nodes": res
            }

        q_upper = q.upper()
        exact = []
        prefix_node = []
        prefix_call = []
        text_matches = []

        if q in self._node_index:
            exact.append(self._node_index[q])

        for item in self._nodes:
            n = item["node"]
            if n == q:
                continue
            call = item.get("callsign", "").upper()
            name = item.get("name", "").lower()
            loc = item.get("location", "").lower()

            if n.startswith(q):
                prefix_node.append(item)
            elif call == q_upper:
                prefix_call.insert(0, item)
            elif call.startswith(q_upper):
                prefix_call.append(item)
            elif q in name or q in loc or q in call.lower():
                text_matches.append(item)

            if len(exact) + len(prefix_node) + len(prefix_call) + len(text_matches) >= limit * 2:
                break

        combined = exact + prefix_node + prefix_call + text_matches
        results = []
        seen = set()
        for it in combined:
            if it["node"] not in seen:
                seen.add(it["node"])
                results.append(it)
                if len(results) >= limit:
                    break

        return {
            "status": "ok",
            "total": len(self._nodes),
            "count": len(results),
            "last_sync": int(self._last_loaded_ts),
            "nodes": results
        }

    @staticmethod
    def is_valid_public_asl_node(node_str: str) -> bool:
        """Checks that node ID is a routable public AllStarLink node (excludes <2000 private & 3xxxxxx EchoLink)."""
        s = str(node_str or "").strip()
        if not s.isdigit():
            return False
        n = int(s)
        if n < 2000 or n in (9998, 9999):
            return False
        if len(s) >= 7 and s.startswith("3"):
            return False
        return n <= 2999999

    @classmethod
    def parse_keyed_html(cls, raw_html: str) -> List[Dict[str, Any]]:
        """Parses server-rendered HTML table from https://stats.allstarlink.org/stats/keyed."""
        if not raw_html:
            return []
        tbody_m = re.search(r"<tbody[^>]*>(.*?)</tbody>", raw_html, re.S | re.I)
        body_html = tbody_m.group(1) if tbody_m else raw_html
        rows = re.findall(r"<tr[^>]*>(.*?)</tr>", body_html, re.S | re.I)

        def _clean(fragment: str) -> str:
            txt = html.unescape(re.sub(r"<[^>]+>", " ", fragment or ""))
            return re.sub(r"\s+", " ", txt).strip()

        results: List[Dict[str, Any]] = []
        seen = set()
        for row in rows:
            tds = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S | re.I)
            if len(tds) < 6:
                continue
            node_m = re.search(r"/stats/(\d+)", tds[0])
            node_str = node_m.group(1) if node_m else _clean(tds[0])
            if not cls.is_valid_public_asl_node(node_str) or node_str in seen:
                continue
            seen.add(node_str)

            raw_call = _clean(tds[2])
            freq = _clean(tds[3])
            ctcss = _clean(tds[4])
            page_loc = _clean(tds[5])
            conn_html = tds[6] if len(tds) >= 7 else ""

            linked_asl: List[str] = []
            for cn in re.findall(r"/stats/(\d+)", conn_html):
                if cn != node_str and cls.is_valid_public_asl_node(cn) and cn not in linked_asl:
                    linked_asl.append(cn)
            all_links = re.findall(r'/stats/([^"\'>\s/]+)', conn_html)

            results.append({
                "node": node_str,
                "raw_callsign": raw_call,
                "frequency": freq,
                "ctcss": ctcss,
                "page_location": page_loc,
                "linked_nodes": linked_asl,
                "public_links_count": len(linked_asl),
                "total_links_count": len(all_links),
            })
        return results

    def _fetch_keyed_sync(self) -> List[Dict[str, Any]]:
        import ssl
        req = urllib.request.Request(
            ASL_KEYED_URL,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
            },
        )
        ctx = ssl.create_default_context()
        with urllib.request.urlopen(req, timeout=10.0, context=ctx) as resp:
            raw_html = resp.read().decode("utf-8", errors="replace")

        parsed_rows = self.parse_keyed_html(raw_html)
        enriched: List[Dict[str, Any]] = []
        for item in parsed_rows:
            node_str = item["node"]
            raw_call = item["raw_callsign"]
            page_loc = item["page_location"]
            short_call = raw_call.split()[0].strip() if raw_call else ""
            info = self.get_node_info(node_str, fallback_callsign=short_call or raw_call, fallback_location=page_loc)

            call_clean = (short_call or info.get("callsign") or "").strip()
            if call_clean.startswith("Node "):
                call_clean = ""
            city_clean = (info.get("city") or "").strip()
            if city_clean.isdigit():
                city_clean = ""

            if call_clean and city_clean and city_clean.lower() != call_clean.lower():
                label = f"{call_clean} · {city_clean}"
            elif call_clean:
                label = call_clean
            elif city_clean:
                label = city_clean
            else:
                label = info.get("name") or f"Node {node_str}"

            enriched.append({
                "node": node_str,
                "callsign": call_clean or info.get("callsign") or f"Node {node_str}",
                "label": label,
                "location": page_loc or info.get("location") or "",
                "city": city_clean,
                "country": info.get("country") or "INT",
                "flag": info.get("flag") or "🌐",
                "frequency": item["frequency"],
                "public_links_count": item["public_links_count"],
                "total_links_count": item["total_links_count"],
                "linked_nodes": item["linked_nodes"][:12],
            })
        return enriched

    def _build_fallback_keyed_pool(self) -> List[Dict[str, Any]]:
        fallback: List[Dict[str, Any]] = []
        for cn in CURATED_POPULAR_NODES:
            node_str = str(cn.get("node", "")).strip()
            if not node_str or node_str in ("1999", "9999"):
                continue
            call_str = str(cn.get("callsign") or f"Node {node_str}").strip()
            city_str = str(cn.get("city") or "").strip()
            label = f"{call_str} · {city_str}" if (call_str and city_str and city_str.lower() != call_str.lower()) else (call_str or cn.get("name") or f"Node {node_str}")
            fallback.append({
                "node": node_str,
                "callsign": call_str,
                "label": label,
                "location": str(cn.get("location") or ""),
                "city": city_str,
                "country": str(cn.get("country") or "INT"),
                "flag": str(cn.get("flag") or "🌐"),
                "frequency": "",
                "public_links_count": 1,
                "total_links_count": 1,
                "linked_nodes": [],
            })
        return fallback

    async def fetch_keyed_nodes(self, force: bool = False) -> List[Dict[str, Any]]:
        """Returns enriched list of currently keyed public AllStarLink nodes (cached for 10s, with 10s failure backoff)."""
        now = time.time()
        if not force and self._keyed_cache and (now - self._keyed_cache_ts) < KEYED_CACHE_TTL_SEC:
            return self._keyed_cache
        if not force and self._keyed_fail_ts > 0.0 and (now - self._keyed_fail_ts) < 10.0:
            if self._keyed_cache and (now - self._keyed_cache_ts) < 300.0:
                return self._keyed_cache
            return self._build_fallback_keyed_pool()

        async with self._get_keyed_lock():
            now = time.time()
            if not force and self._keyed_cache and (now - self._keyed_cache_ts) < KEYED_CACHE_TTL_SEC:
                return self._keyed_cache
            if not force and self._keyed_fail_ts > 0.0 and (now - self._keyed_fail_ts) < 10.0:
                if self._keyed_cache and (now - self._keyed_cache_ts) < 300.0:
                    return self._keyed_cache
                return self._build_fallback_keyed_pool()
            try:
                items = await asyncio.to_thread(self._fetch_keyed_sync)
                if isinstance(items, list) and items:
                    self._keyed_cache = items
                    self._keyed_cache_ts = time.time()
                    self._keyed_fail_ts = 0.0
                    return self._keyed_cache
                if self._keyed_cache and (now - self._keyed_cache_ts) < 300.0:
                    return self._keyed_cache
                return self._build_fallback_keyed_pool()
            except Exception as e:
                self._keyed_fail_ts = time.time()
                logger.warning(f"[ASL-DIR] Failed to fetch live keyed nodes from {ASL_KEYED_URL}: {e}")
                if self._keyed_cache and (now - self._keyed_cache_ts) < 300.0:
                    return self._keyed_cache
                return self._build_fallback_keyed_pool()

    @staticmethod
    def _query_dns_txt(node_str: str) -> Tuple[bool, str, int]:
        domain = f"{node_str}.nodes.allstarlink.org"
        q = struct.pack(">HHHHHH", 0x1234, 0x0100, 1, 0, 0, 0)
        for p in domain.split("."):
            q += bytes([len(p)]) + p.encode("ascii", "ignore")
        q += b"\x00" + struct.pack(">HH", 16, 1)

        for dns_ip in ("8.8.8.8", "1.1.1.1"):
            try:
                with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                    s.settimeout(0.75)
                    s.sendto(q, (dns_ip, 53))
                    resp, _ = s.recvfrom(1024)
                    ip_m = re.search(rb'IP=([0-9.]+)', resp)
                    pt_m = re.search(rb'PT=([0-9]+)', resp)
                    if ip_m:
                        ip = ip_m.group(1).decode("ascii")
                        port = int(pt_m.group(1).decode("ascii")) if pt_m else 4569
                        return True, ip, port
            except Exception:
                continue
        return False, "", 0

    @staticmethod
    def _iax_poke(ip: str, port: int) -> Tuple[bool, int]:
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.settimeout(0.60)
                poke = struct.pack("!HHIBBBB", 0x8001, 0, 0, 0, 0, 6, 30)
                t0 = time.time()
                s.sendto(poke, (ip, port))
                data, addr = s.recvfrom(512)
                rtt_ms = max(1, round((time.time() - t0) * 1000))
                if len(data) >= 12:
                    sc, dc, ts, oseq, iseq, ftype, subclass = struct.unpack("!HHIBBBB", data[:12])
                    if ftype == 6 and subclass == 3:  # PONG
                        ack = struct.pack("!HHIBBBB", 0x8001, sc & 0x7FFF, ts, iseq, (oseq + 1) & 0xFF, 6, 4)
                        s.sendto(ack, addr)
                        return True, rtt_ms
        except Exception:
            pass
        return False, 0

    def is_stats_circuit_broken(self) -> bool:
        """Returns True if upstream AllStar stats API has consecutive failures and should be bypassed."""
        if getattr(self, "_stats_circuit_broken", False):
            if time.time() - getattr(self, "_stats_circuit_broken_ts", 0) > CIRCUIT_BREAKER_COOLDOWN_SEC:
                logger.info("[ASL-DIR] Stats API circuit breaker cooldown elapsed (15m), probing again.")
                self._stats_circuit_broken = False
                return False
            return True
        return False

    def _fetch_stats(self, node_str: str) -> dict:
        if self.is_stats_circuit_broken():
            return {}
        try:
            import ssl
            import urllib.error
            url = f"https://stats.allstarlink.org/api/stats/{node_str}"
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            ctx = ssl.create_default_context()
            with urllib.request.urlopen(req, timeout=2.5, context=ctx) as r:
                if r.status == 200:
                    d = json.loads(r.read().decode("utf-8", "ignore"))
                    return d.get("stats", {}).get("data", {}) or {}
        except urllib.error.HTTPError as e:
            if e.code == 429:
                logger.warning(f"[ASL-DIR] Rate limit 429 from stats.allstarlink.org ({node_str})! Tripping circuit breaker for 15 min.")
                self._stats_circuit_broken = True
                self._stats_circuit_broken_ts = time.time()
        except urllib.error.URLError as e:
            err_str = str(e).lower()
            if "111" in err_str or "connection refused" in err_str:
                logger.warning(f"[ASL-DIR] Connection refused from stats.allstarlink.org ({e}) for node {node_str}! Tripping circuit breaker for 15 min.")
                self._stats_circuit_broken = True
                self._stats_circuit_broken_ts = time.time()
        except Exception:
            pass
        return {}

    async def probe_nodes_batch(self, nodes: List[str], force: bool = False) -> Dict[str, Dict[str, Any]]:
        """
        Probes a batch of ASL nodes (DNS TXT + stateless IAX2 POKE + ASL Stats API).
        Results are cached in memory for 300 seconds (or 600s during circuit break).
        """
        now = time.time()
        results: Dict[str, Dict[str, Any]] = {}
        nodes_to_probe: List[str] = []
        is_circuit_broken = self.is_stats_circuit_broken()
        effective_ttl = 600.0 if is_circuit_broken else PROBE_CACHE_TTL_SEC

        for raw_n in (nodes or [])[:35]:
            n_str = str(raw_n).strip()
            if not n_str or not n_str.isdigit():
                continue
            if not force and n_str in self._probe_cache:
                cache_age = now - self._probe_cache_ts.get(n_str, 0)
                if cache_age < effective_ttl:
                    results[n_str] = self._probe_cache[n_str]
                    continue
            nodes_to_probe.append(n_str)

        if not nodes_to_probe:
            return results

        # Large batch (> 20 nodes, e.g. directory search) or circuit broken: skip HTTP stats completely
        fetch_http_stats = (len(nodes_to_probe) <= 20) and (not is_circuit_broken)

        # Build quick lookup from fresh live _keyed_cache (< 30s) for zero-cost live keyed status
        live_keyed_lookup: Dict[str, Dict[str, Any]] = {}
        if self._keyed_cache and (now - self._keyed_cache_ts) < 30.0:
            for k_it in self._keyed_cache:
                kn = str(k_it.get("node") or "").strip()
                if kn:
                    live_keyed_lookup[kn] = k_it

        # Step 1 & 2: DNS TXT + IAX2 POKE in parallel
        async def _probe_reachability(n_str: str) -> Dict[str, Any]:
            dir_meta = self.get_node_info(n_str)
            if n_str in ("1999", "9998", "9999"):
                return {
                    "node": n_str,
                    "online": True,
                    "pong": True,
                    "rtt_ms": 1,
                    "links_count": 0,
                    "keyed": False,
                    "traffic_level": "low",
                    "tx_duty_pct": 0.0,
                    "keyups_per_hour": 0.0,
                    "frequency": "",
                    "ctcss": "",
                    "lat": None,
                    "lon": None,
                    "checked_at": int(now),
                    "checked_stats": True,
                }

            dns_found, ip, port = await asyncio.to_thread(self._query_dns_txt, n_str)
            pong = False
            rtt_ms = 0
            if dns_found and ip:
                pong, rtt_ms = await asyncio.to_thread(self._iax_poke, ip, port)

            online = bool(dns_found or pong)
            k_live = live_keyed_lookup.get(n_str)
            init_links = int(k_live.get("public_links_count") or 0) if k_live else 0
            return {
                "node": n_str,
                "online": online,
                "pong": pong,
                "rtt_ms": rtt_ms if pong else 0,
                "links_count": init_links,
                "keyed": bool(k_live),
                "traffic_level": "offline" if not online else ("live" if k_live else "low"),
                "tx_duty_pct": 0.0,
                "keyups_per_hour": 0.0,
                "frequency": dir_meta.get("frequency") or "",
                "ctcss": dir_meta.get("ctcss") or "",
                "lat": dir_meta.get("lat"),
                "lon": dir_meta.get("lon"),
                "checked_at": int(now),
                "checked_stats": False,
            }

        reach_results = await asyncio.gather(*(_probe_reachability(n) for n in nodes_to_probe))
        node_map = {r["node"]: r for r in reach_results}

        # Step 3: For matrix buttons (<= 20 nodes), serialize all stats.allstarlink.org HTTP requests globally
        # strictly enforcing >= 2.2s between requests (<= 27 req/min/IP, well below official 30 req/min/IP limit!)
        if fetch_http_stats:
            async with self._get_stats_http_lock():
                http_queries_done = 0
                for n_str in nodes_to_probe:
                    item = node_map[n_str]
                    if not item["online"]:
                        continue
                    if self.is_stats_circuit_broken():
                        break

                    cached_entry = self._probe_cache.get(n_str)
                    cached_age = time.time() - self._probe_cache_ts.get(n_str, 0)
                    if cached_entry and cached_entry.get("checked_stats") and cached_age < effective_ttl:
                        for k_f in ("links_count", "keyed", "tx_duty_pct", "keyups_per_hour", "traffic_level", "checked_stats"):
                            if k_f in cached_entry:
                                item[k_f] = cached_entry[k_f]
                        continue

                    if http_queries_done >= MAX_HTTP_STATS_PER_BATCH:
                        continue

                    elapsed_since_last = time.monotonic() - self._last_single_stats_req_ts
                    if self._last_single_stats_req_ts > 0 and elapsed_since_last < STATS_NODE_MIN_INTERVAL_SEC:
                        await asyncio.sleep(STATS_NODE_MIN_INTERVAL_SEC - elapsed_since_last)

                    self._last_single_stats_req_ts = time.monotonic()
                    http_queries_done += 1
                    st = await asyncio.to_thread(self._fetch_stats, n_str)
                    if st:
                        linked = st.get("linkedNodes") or st.get("links") or []
                        links_count = len(linked) if isinstance(linked, list) else 0
                        keyed = bool(st.get("keyed")) or bool(live_keyed_lookup.get(n_str))
                        uptime_sec = max(1, int(st.get("apprptuptime") or 0))
                        tx_sec = max(0, int(st.get("totaltxtime") or 0))
                        keyups = max(0, int(st.get("totalkeyups") or 0))

                        tx_duty_pct = 0.0
                        keyups_per_hour = 0.0
                        if uptime_sec >= 60:
                            tx_duty_pct = round(min(100.0, (tx_sec / uptime_sec) * 100.0), 1)
                            keyups_per_hour = round(keyups / max(0.1, uptime_sec / 3600.0), 1)

                        if keyed:
                            traffic_level = "live"
                        elif tx_duty_pct >= 8.0 or keyups_per_hour >= 35.0 or links_count >= 20:
                            traffic_level = "high"
                        elif tx_duty_pct >= 1.5 or keyups_per_hour >= 6.0 or links_count >= 3:
                            traffic_level = "medium"
                        else:
                            traffic_level = "low"

                        item["links_count"] = links_count
                        item["keyed"] = keyed
                        item["tx_duty_pct"] = tx_duty_pct
                        item["keyups_per_hour"] = keyups_per_hour
                        item["traffic_level"] = traffic_level
                        item["checked_stats"] = True

        for n_str, res in node_map.items():
            # Do not overwrite previously cached checked_stats metrics if this batch deferred HTTP stats for n_str
            prev_c = self._probe_cache.get(n_str)
            if not res.get("checked_stats") and prev_c and prev_c.get("checked_stats"):
                for k_f in ("links_count", "tx_duty_pct", "keyups_per_hour", "checked_stats"):
                    if k_f in prev_c:
                        res[k_f] = prev_c[k_f]
                if not res.get("keyed") and prev_c.get("traffic_level") in ("high", "medium"):
                    res["traffic_level"] = prev_c["traffic_level"]
            self._probe_cache[n_str] = res
            self._probe_cache_ts[n_str] = now
            results[n_str] = res

        return results

    def feed_node_stats(self, node: str, stats: Dict[str, Any]) -> Dict[str, Any]:
        """Allows client to feed stats obtained directly from stats.allstarlink.org."""
        node_str = str(node).strip()
        if not node_str:
            return {}
        cur = self._probe_cache.get(node_str) or {
            "node": node_str,
            "online": True,
            "pong": True,
            "rtt_ms": 1,
            "links_count": 0,
            "keyed": False,
            "traffic_level": "low",
            "tx_duty_pct": 0.0,
            "keyups_per_hour": 0.0,
            "checked_at": int(time.time()),
        }
        if stats and isinstance(stats, dict):
            linked = stats.get("linkedNodes") or stats.get("links") or []
            links_count = len(linked) if isinstance(linked, list) else int(stats.get("links_count") or 0)
            cur["links_count"] = links_count

            keyed = bool(stats.get("keyed"))
            cur["keyed"] = keyed

            uptime_sec = max(1, int(stats.get("apprptuptime") or 0))
            tx_sec = max(0, int(stats.get("totaltxtime") or 0))
            keyups = max(0, int(stats.get("totalkeyups") or 0))

            tx_duty_pct = 0.0
            keyups_per_hour = 0.0
            if uptime_sec >= 60:
                tx_duty_pct = round(min(100.0, (tx_sec / uptime_sec) * 100.0), 1)
                keyups_per_hour = round(keyups / max(0.1, uptime_sec / 3600.0), 1)
                cur["tx_duty_pct"] = tx_duty_pct
                cur["keyups_per_hour"] = keyups_per_hour

            if keyed:
                traffic_level = "live"
            elif tx_duty_pct >= 8.0 or keyups_per_hour >= 35.0 or links_count >= 20:
                traffic_level = "high"
            elif tx_duty_pct >= 1.5 or keyups_per_hour >= 6.0 or links_count >= 3:
                traffic_level = "medium"
            else:
                traffic_level = "low"
            cur["traffic_level"] = traffic_level
            cur["online"] = True
            cur["checked_stats"] = True
            cur["checked_at"] = int(time.time())
            cur["stats_fed_by_client"] = True

        self._probe_cache[node_str] = cur
        self._probe_cache_ts[node_str] = time.time()
        return cur

    async def periodic_update_loop(self):
        """Background loop to ensure nodes database is loaded on startup and updated daily."""
        try:
            await self.fetch_nodes(force=False)
        except Exception as e:
            logger.warning(f"[ASL-DIR] Initial startup fetch error: {e}")

        while True:
            try:
                await asyncio.sleep(ASL_CACHE_TTL_SEC)
                logger.info("[ASL-DIR] Running scheduled AllStarLink node directory refresh (twice daily, 12h)...")
                await self.fetch_nodes(force=True)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"[ASL-DIR] Periodic update error: {e}")

allstar_dir_mgr = AllStarDirectoryManager()
allstar_dir = allstar_dir_mgr
