# -*- coding: utf-8 -*-
"""
memguard.py — лёгкий самоконтроль памяти процесса ProxDMR и запись heartbeat.
Без внешних зависимостей: RSS читается из /proc/self/status (Linux).
"""
import asyncio
import json
import logging
import os
import time
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Deque, Optional, Tuple, List, Dict, Any

from i18n_backend import tr as _tr

logger = logging.getLogger("proxdmr.memguard")

SAMPLE_INTERVAL_SEC = 300          # замер раз в 5 минут
HEARTBEAT_INTERVAL_SEC = 30        # запись heartbeat каждые 30 секунд
HISTORY_LEN = 288                  # 24 часа истории (288 × 5 мин)
WARN_RSS_MB = 1500.0               # абсолютный порог предупреждения
GROWTH_WINDOW = 12                 # окно тренда: 12 замеров = 1 час
GROWTH_WARN_MB = 300.0             # дефолт порога утечки (перекрывается alerts.json -> thresholds.leak_mb_per_hour)
MODEL_LOAD_GRACE_SEC = 360.0       # пауза сброса базовой линии тренда после загрузки ML-модели (6 мин)
MIN_RISING_STEP_MB = 3.0           # минимальный шаг (МБ), считающийся реальным ростом, а не шумом

_start_ts = time.time()
_started_at_iso = datetime.now(timezone.utc).isoformat()
_trend_baseline_ts: float = _start_ts + 900.0
_samples: Deque[Tuple[float, float]] = deque(maxlen=HISTORY_LEN)
_warnings: Deque[Dict[str, Any]] = deque(maxlen=20)
_task: Optional[asyncio.Task] = None
_data_dir: Optional[Path] = None


def notify_model_loaded(name: str = "") -> None:
    """Сдвигает базовую линию детектора утечек после ленивой загрузки тяжёлой ML-модели."""
    global _trend_baseline_ts
    now = time.time()
    new_baseline = now + MODEL_LOAD_GRACE_SEC
    if new_baseline > _trend_baseline_ts:
        _trend_baseline_ts = new_baseline
    logger.info(
        "[MEMGUARD] Baseline shifted +%ss after ML model load (%s)",
        int(MODEL_LOAD_GRACE_SEC),
        name or "unknown",
    )


def read_leak_threshold_mb(data_dir: Optional[Path] = None) -> float:
    """Читает пользовательский порог thresholds.leak_mb_per_hour из alerts.json."""
    candidates = []
    if data_dir is not None:
        candidates.append(Path(data_dir) / "alerts.json")
    if _data_dir is not None:
        candidates.append(Path(_data_dir) / "alerts.json")
    candidates.append(get_default_data_dir() / "alerts.json")
    candidates.append(Path("/data/alerts.json"))

    seen = set()
    for p in candidates:
        sp = str(p)
        if sp in seen:
            continue
        seen.add(sp)
        try:
            if p.is_file():
                with open(p, "r", encoding="utf-8") as f:
                    cfg = json.load(f)
                thresholds = cfg.get("thresholds") if isinstance(cfg, dict) else None
                if isinstance(thresholds, dict) and thresholds.get("leak_mb_per_hour") is not None:
                    val = float(thresholds["leak_mb_per_hour"])
                    if val >= 50.0:
                        return round(val, 1)
        except Exception:
            continue
    return GROWTH_WARN_MB


def get_default_data_dir() -> Path:
    p_src = Path(__file__).resolve().parent / "data"
    if (p_src / "ping_history.json").exists():
        return p_src
    p_parent = Path(__file__).resolve().parent.parent / "data"
    if (p_parent / "ping_history.json").exists():
        return p_parent
    p_src.mkdir(parents=True, exist_ok=True)
    return p_src


def started_at_iso() -> str:
    return _started_at_iso


def record_warning(text: str) -> None:
    _warnings.append({"ts": int(time.time()), "text": str(text)})


def get_warnings() -> List[Dict[str, Any]]:
    return list(_warnings)


def read_rss_mb() -> float:
    """Текущий RSS процесса в МБ. 0.0, если /proc недоступен."""
    try:
        with open("/proc/self/status", "r", encoding="ascii") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    return round(int(line.split()[1]) / 1024.0, 1)  # kB → MB
    except Exception:
        pass
    return 0.0


def read_cgroup_limit_mb() -> float:
    """Лимит памяти контейнера (cgroup v2), 0.0 если безлимит/недоступно."""
    try:
        with open("/sys/fs/cgroup/memory.max", "r") as f:
            raw = f.read().strip()
        if raw and raw != "max":
            return round(int(raw) / (1024 * 1024), 1)
    except Exception:
        pass
    return 0.0


def uptime_sec() -> int:
    return int(time.time() - _start_ts)


def get_samples() -> list:
    return [{"ts": int(ts), "rss_mb": rss} for ts, rss in _samples]


def growth_over_window_mb() -> float:
    """Устойчивый монотонный прирост RSS за последний час (с фильтрацией разовых ступенек ML и шума)."""
    baseline_ts = max(_start_ts + 900.0, _trend_baseline_ts)
    warm_samples = [(ts, rss) for ts, rss in _samples if ts >= baseline_ts]
    if len(warm_samples) < GROWTH_WINDOW + 1:
        return 0.0
    window = warm_samples[-(GROWTH_WINDOW + 1):]
    values = [v for _, v in window]
    total_growth = values[-1] - values[0]
    if total_growth <= 0.0:
        return 0.0
    if min(values) < values[0] - 5.0:
        return 0.0

    deltas = [values[i] - values[i - 1] for i in range(1, len(values))]
    # Считаем только значимые шаги роста (>= MIN_RISING_STEP_MB), отсекая рабочий шум < 3 МБ
    rising_steps = sum(1 for d in deltas if d >= MIN_RISING_STEP_MB)
    if rising_steps < 8:
        return 0.0

    # Защита от разовой ступеньки (напр., подгрузка модели/кэша): если 1 шаг дал >55% всего прироста,
    # вычитаем этот скачок и оцениваем только оставшийся устойчивый рост.
    max_step = max(deltas) if deltas else 0.0
    if max_step > total_growth * 0.55:
        sustained = total_growth - max_step
        return round(max(0.0, sustained), 1)
    return round(total_growth, 1)


def write_heartbeat(data_dir: Optional[Path] = None) -> None:
    """Записывает атомарно proxdmr_heartbeat.json в data_dir."""
    target_dir = data_dir or _data_dir or get_default_data_dir()
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass

    tasks_count = 0
    try:
        tasks_count = len(asyncio.all_tasks())
    except Exception:
        pass

    rss = read_rss_mb()
    limit = read_cgroup_limit_mb()
    growth = growth_over_window_mb()
    leak_thresh = read_leak_threshold_mb(target_dir)
    leak_suspected = bool(growth >= leak_thresh)

    payload = {
        "ts": int(time.time()),
        "uptime_sec": uptime_sec(),
        "rss_mb": rss,
        "tasks": tasks_count,
        "limit_mb": limit,
        "leak_suspected": leak_suspected,
        "leak_growth_mb": growth,
        "leak_threshold_mb": leak_thresh,
        "warnings": list(_warnings),
    }

    tmp_file = target_dir / "proxdmr_heartbeat.json.tmp"
    final_file = target_dir / "proxdmr_heartbeat.json"
    try:
        with open(tmp_file, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        try:
            os.chmod(tmp_file, 0o644)
        except Exception:
            pass
        os.replace(tmp_file, final_file)
        try:
            os.chmod(final_file, 0o644)
        except Exception:
            pass
    except Exception as e:
        logger.debug(f"[MEMGUARD] Failed to write heartbeat: {e}")


def get_diag_dict() -> Dict[str, Any]:
    """Удобный хелпер для эндпоинта /api/admin/diag."""
    tasks_count = 0
    try:
        tasks_count = len(asyncio.all_tasks())
    except Exception:
        pass
    return {
        "uptime_sec": uptime_sec(),
        "started_at": started_at_iso(),
        "memory": {
            "rss_mb": read_rss_mb(),
            "container_limit_mb": read_cgroup_limit_mb(),
            "growth_last_hour_mb": growth_over_window_mb(),
            "history": get_samples(),
        },
        "asyncio_tasks": tasks_count,
        "warnings": list(_warnings),
    }


async def _loop():
    logger.info("[MEMGUARD] Started (heartbeat %ss, sample %ss, warn %s MB)",
                HEARTBEAT_INTERVAL_SEC, SAMPLE_INTERVAL_SEC, WARN_RSS_MB)
    last_sample_ts = 0.0
    while True:
        try:
            now = time.time()
            rss = read_rss_mb()

            if now - last_sample_ts >= SAMPLE_INTERVAL_SEC:
                last_sample_ts = now
                if rss > 0:
                    _samples.append((now, rss))
                    tasks = len(asyncio.all_tasks())
                    limit = read_cgroup_limit_mb()
                    effective_warn_mb = max(WARN_RSS_MB, round(limit * 0.78, 1)) if limit > 0 else WARN_RSS_MB
                    logger.info(f"[MEMGUARD] RSS={rss} MB, tasks={tasks}, limit={limit or 'none'} MB, warn={effective_warn_mb} MB")
                    if rss >= effective_warn_mb:
                        msg = _tr("memguard.rss_warn", fallback="RSS {rss} MB exceeded threshold {limit} MB", rss=rss, limit=effective_warn_mb)
                        logger.warning(f"[MEMGUARD] RSS {rss} MB exceeded threshold {effective_warn_mb} MB")
                        record_warning(f"[MEMGUARD] {msg}")
                    if limit and rss >= limit * 0.85:
                        msg = _tr("memguard.rss_oom_warn", fallback="RSS {rss} MB ≥ 85% of container limit {limit} MB — near OOM", rss=rss, limit=limit)
                        logger.warning(f"[MEMGUARD] RSS {rss} MB >= 85% container limit {limit} MB")
                        record_warning(f"[MEMGUARD] {msg}")
                    growth = growth_over_window_mb()
                    leak_thresh = read_leak_threshold_mb()
                    if growth >= leak_thresh:
                        msg = _tr("memguard.growth_warn", fallback="Possible leak: +{growth} MB over the last hour", growth=growth)
                        logger.warning(f"[MEMGUARD] Possible leak: +{growth} MB over 1h (threshold={leak_thresh} MB)")
                        record_warning(f"[MEMGUARD] {msg}")

            write_heartbeat()
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.debug(f"[MEMGUARD] loop error: {e}")
        await asyncio.sleep(HEARTBEAT_INTERVAL_SEC)


def start(data_dir: Optional[Path] = None) -> None:
    global _task, _data_dir
    if data_dir is not None:
        _data_dir = data_dir
    else:
        _data_dir = get_default_data_dir()
    if _task is None or _task.done():
        _task = asyncio.create_task(_loop())


def stop() -> None:
    global _task
    if _task and not _task.done():
        _task.cancel()
    _task = None
