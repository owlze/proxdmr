import './modules/ui/icons.js?v=2.9.770';
import './modules/ui/pxi-select.js?v=2.9.821';
import './modules/ui/marquee.js?v=2.9.800';
import { safeEscapeHtml } from './modules/core/formatters.js?v=2.9.787';
import { RecordingsManager } from './modules/audio/player.js?v=2.9.867';
import './modules/ui/theme.js?v=2.9.849';
import './modules/ui/color-picker.js?v=2.9.786';
import './modules/dmr/bm-monitor.js?v=2.9.805';
import './modules/dmr/log-selection.js?v=2.9.805';
import {
  handleCallTranscription,
  handleTranscriptionError,
  updateCallLogTranscription,
  setupSlotTranscribeClick,
  setupSlotLongPress,
  setupCaptionBoxLongPress,
  syncCardSlotTranscribeUI,
  syncAllTranscribeSlotsToServer,
  initSlotTranscribeState,
  initTranscriberSettings,
  disableAllTranscribe,
  disableHotspotTranscribe,
  disableSlotTranscribe,
  isSlotTranscribeActive,
  toggleSlotTranscribe,
  openTranscriberModelPicker,
  closeTranscriberModelPicker,
  openTxtQuickSettingsPopover,
  closeTxtQuickSettingsPopover,
  setSlotMaximized,
  updateSlotLangBadge,
  getCurrentTranscriberModel,
  selectTranscriberModel
} from './modules/dmr/transcriber.js?v=2.9.867';
import { blePtt } from './modules/ptt/ble.js?v=2.9.699';
import { initApkUpdater } from './modules/core/updater.js?v=2.9.711';
import { initAndroidBridge } from './modules/core/android.js?v=2.9.853';
import { initAuth, initAccountManager } from './modules/settings/account.js?v=2.9.699';
import { initLanguageManager } from './modules/settings/language.js?v=2.9.864';
import { initHamQthSettings } from './modules/settings/hamqth.js?v=2.9.734';
import { initGeneralSettings } from './modules/settings/general.js?v=2.9.860';
import { initAlertsSettings } from './modules/settings/alerts.js?v=2.9.854';
import { initSystemUpdater } from './modules/settings/system-updater.js?v=2.9.813';
import { initOrientationLock } from './modules/ui/orientation.js?v=2.9.853';
import {
  initQuickAssign,
  renderQuickMemButtons
} from './modules/dmr/quick-assign.js?v=2.9.787';
import { initStationClocks, updateClocks } from './modules/ui/clocks.js?v=2.9.787';
import {
  renderTranscriptionSummary
} from './modules/dmr/transcription.js?v=2.9.830';
import {
  initSearchManager,
  loadCallDbStats,
  loadTgDbStats,
  closeCallIdModal
} from './modules/dmr/search.js?v=2.9.857';
import {
  initContactsManager,
  openContactEditModal,
  saveContactsToServer,
  renderContactsTree,
  findNodeInTree,
  findParentNodeInTree
} from './modules/dmr/contacts.js?v=2.9.862';
import {
  initWatchdog,
  startSystemLinkWatchdog,
  checkBmApiStatus,
  updateGwStatus
} from './modules/network/watchdog.js?v=2.9.765';
import {
  initHotspotsManager,
  loadHotspots,
  renderHotspotSelect,
  renderHotspotsList,
  openHotspotSettings,
  saveCurrentSettingsState,
  openEditHotspotForm,
  applyActiveHotspotToUI,
  switchActiveHotspot
} from './modules/dmr/hotspots.js?v=2.9.867';
import {
  initBmTgStaticManager
} from './modules/dmr/bm-static-manager.js?v=2.9.798';
import {
  initAudioRouting
} from './modules/audio/routing.js?v=2.9.841';
import {
  initAudioDsp,
  syncActiveAudioRxPreset
} from './modules/audio/dsp.js?v=2.9.860';
import {
  setupDsdfmeModal
} from './modules/settings/vocoder.js?v=2.9.857';
import {
  initPttEngine,
  updatePttLockUI,
  checkPttConnectionStatus,
  notifyPttConnectionBlocked
} from './modules/ptt/engine.js?v=2.9.860';
import { initAboutModal } from './modules/ui/about.js?v=2.9.808';
import { initNavigation, pushNavState, closePrimaryModals } from './modules/ui/navigation.js?v=2.9.857';
import {
  initFullscreen,
  toggleFullscreen,
  isFullscreenActive,
  updateFullscreenButtonsUI
} from './modules/ui/fullscreen.js?v=2.9.699';
import {
  initBmBenchmark,
  renderBmBenchmarkTable,
  handleBmBenchmarkComplete,
  handleBmBenchmarkProgress,
  setBenchmarkRunningUI
} from './modules/dmr/bm-benchmark.js?v=2.9.860';
import {
  getHotspotSlot,
  setCardSlot,
  setActiveSlot,
  getHotspotTg,
  getHotspotPttTarget,
  setHotspotPttTarget,
  updateCardPttHint,
  updateCardModeBadge,
  updateCardTgDisplay,
  updateAllHotspotsTgDisplay,
  updateTgDisplay,
  setHotspotTg,
  setHotspotSlot,
  setTg,
  selectHotspotTargetId,
  getStoredLastRx,
  saveStoredLastRx
} from './modules/ui/vfo-display.js?v=2.9.841';
import {
  loadCardPingHistory,
  saveCardPingHistory,
  getHotspotPingMode,
  setHotspotPingMode,
  toggleHotspotPingMode,
  getHotspotPingScale,
  setHotspotPingScale,
  cycleHotspotPingScale,
  cyclePingScale,
  renderCardPingSparkline,
  generateSparklineGradientStops,
  decimatePingPoints,
  getPingColor,
  getClientPingColor,
  updatePingElement,
  calculateCardPacketLoss,
  calculateClientPacketLoss
} from './modules/network/ping-sparklines.js?v=2.9.826';
import {
  getClientSettingsSnapshot,
  scheduleSyncClientSettings,
  applyServerClientSettings
} from './modules/settings/sync.js?v=2.9.867';
import {
  initVolumeMute,
  isMuteOnPttEnabled,
  setMuteOnPttEnabled,
  isPttAudioMuted,
  isSimultaneousSlotsEnabled,
  setSimultaneousSlotsEnabled,
  isApkClient,
  isVolumeUpPttEnabled,
  setVolumeUpPttEnabled,
  isVolumeDownPttEnabled,
  setVolumeDownPttEnabled,
  toggleVolumeDownPttQuick,
  isGlobalAudioMuted,
  setGlobalAudioMute,
  toggleGlobalAudioMute,
  isHotspotAudioMuted,
  setHotspotAudioMute,
  toggleHotspotAudioMute,
  isHotspotSoloActive,
  getActiveSoloHotspotId,
  toggleHotspotSoloAudio,
  exitSoloAudio,
  handleMuteButtonClick,
  handleMuteButtonDblClick,
  getHotspotVolume,
  setHotspotVolume,
  getHotspotAgc,
  setHotspotAgc,
  getHotspotLoop,
  setHotspotLoop,
  isHotspotCollapsed,
  collapseHotspot,
  expandHotspot,
  toggleHotspotCollapse,
  updateHotspotVolumeAndMuteUI,
  updateAllVolumeAndMuteUI,
  isHotspotVolumeSyncEnabled,
  setHotspotVolumeSyncEnabled,
  isSystemVolumeSyncEnabled,
  setSystemVolumeSyncEnabled,
  onSystemVolumeChanged
} from './modules/audio/volume-mute.js?v=2.9.860';
import {
  KNOWN_BM_MASTERS,
  getBmFlagBadgeHtml,
  getBmServerInfo,
  populateBmServerSelect,
  isHotspotFullyOnline,
  updateCardBmBanner,
  refreshAllCardsBmBanner,
  updateRxBannerFreshness,
  updateCardRxLiveBanner,
  updateRxLiveBanner
} from './modules/dmr/bm-banner.js?v=2.9.863';
import {
  currentBmStatus,
  isTogglingConnection,
  updateBmStatus,
  toggleHotspotConnection
} from './modules/dmr/bm-status.js?v=2.9.864';
import {
  connectWebSocket,
  handleServerMessage,
  startPing,
  pendingPings,
  lastReportedClientRtt,
  serverClockOffsetSec,
  pingTimer
} from './modules/network/ws.js?v=2.9.860';

/**
 * ProxDMR Duplex & Multi-Instance Web Application
 * Modular Application Orchestrator & Bootstrapper
 */

function _generateClientInstanceId() {
  try {
    let stored = "";
    try {
      stored = sessionStorage.getItem("proxdmr_client_instance_id") || "";
    } catch (_) {}
    if (stored && stored.length >= 16) {
      return stored;
    }
    let newId = "";
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      newId = window.crypto.randomUUID();
    } else {
      const arr = new Uint8Array(16);
      window.crypto.getRandomValues(arr);
      newId = Array.from(arr, b => b.toString(16).padStart(2, "0")).join("");
    }
    try {
      sessionStorage.setItem("proxdmr_client_instance_id", newId);
    } catch (_) {}
    return newId;
  } catch (_) {
    return "cid_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 11);
  }
}

if (typeof window !== "undefined") {
  if (!window.PROXDMR_CLIENT_ID) {
    window.PROXDMR_CLIENT_ID = _generateClientInstanceId();
  }
  if (!window._proxdmrCidFetchPatched && typeof window.fetch === "function") {
    window._proxdmrCidFetchPatched = true;
    const _origFetch = window.fetch.bind(window);
    window.fetch = function(input, init) {
      let isLocalApi = false;
      try {
        const urlStr = typeof input === "string" ? input : (input && input.url ? input.url : "");
        isLocalApi = urlStr.startsWith("/api/") || urlStr.includes(window.location.origin + "/api/");
        if (isLocalApi) {
          const activeLang = (window.I18N && window.I18N.currentLang) || (function () { try { return localStorage.getItem("proxdmr_language") || ""; } catch (_) { return ""; } })();
          if (window.PROXDMR_CLIENT_ID || activeLang) {
            init = init ? Object.assign({}, init) : {};
            const hdrs = new Headers(init.headers || (typeof input !== "string" && input && input.headers ? input.headers : undefined));
            if (window.PROXDMR_CLIENT_ID && !hdrs.has("X-ProxDMR-Client-Id")) {
              hdrs.set("X-ProxDMR-Client-Id", window.PROXDMR_CLIENT_ID);
            }
            if (activeLang && !hdrs.has("X-ProxDMR-Lang")) {
              hdrs.set("X-ProxDMR-Lang", activeLang);
            }
            init.headers = hdrs;
          }
        }
      } catch (_) {}
      const pending = _origFetch(input, init);
      if (!isLocalApi) return pending;
      return pending.then(async (resp) => {
        try {
          if (resp.status === 409) {
            try {
              const data409 = await resp.clone().json();
              if (data409 && data409.code === "SESSION_PAUSED") {
                if (typeof window.enterSessionPausedState === "function") {
                  window.enterSessionPausedState();
                }
              }
            } catch (_) {}
            return resp;
          }
          if (resp.status !== 403 || typeof window.t !== "function") return resp;
          const data = await resp.clone().json();
          if (!data || data.code !== "DEMO_READ_ONLY") return resp;
          const raw = String(data.detail || data.message || "");
          const isExportLock = (data.action === "export") || /export|экспорт|експорт|exporter|esport/i.test(raw);
          const localized = isExportLock
            ? window.t("demo.export_locked", {}, raw)
            : window.t("demo.settings_locked", {}, raw);
          const patched = Object.assign({}, data, { detail: localized, message: localized });
          return new Response(JSON.stringify(patched), {
            status: resp.status,
            statusText: resp.statusText,
            headers: new Headers({ "Content-Type": "application/json" })
          });
        } catch (_) {
          return resp;
        }
      });
    };
  }
}

document.addEventListener("DOMContentLoaded", () => {
  window.safeEscapeHtml = safeEscapeHtml;
  window.escapeHtml = safeEscapeHtml;
  let isLogVisible = false;
  window.isLogVisible = false;

  let USER_CALLSIGNS = {};
  try {
    const savedUsers = localStorage.getItem("proxdmr_user_callsigns_cache");
    if (savedUsers) USER_CALLSIGNS = JSON.parse(savedUsers);
  } catch (e) {}

  let activeSlot = parseInt(localStorage.getItem("proxdmr_active_slot"), 10) || 2;
  let cachedBmPings = {};
  window.cachedBmPings = cachedBmPings;
  let isPttPressed = false;
  try {
    Object.defineProperty(window, "activeSlot", {
      get: () => activeSlot,
      set: (v) => { activeSlot = v; },
      configurable: true
    });
    Object.defineProperty(window, "isPttPressed", {
      get: () => isPttPressed,
      set: (v) => { isPttPressed = v; },
      configurable: true
    });
    Object.defineProperty(window, "USER_CALLSIGNS", {
      get: () => USER_CALLSIGNS,
      set: (v) => { USER_CALLSIGNS = v; },
      configurable: true
    });
  } catch (_) {}
  window.getActiveHotspotId = () => (window.activeHotspotId || "default");
  window.getCurrentHotspots = () => (window.currentHotspots || []);

  let audioCtx = null;
  try { Object.defineProperty(window, "audioCtx", { get: () => audioCtx, set: (v) => { audioCtx = v; }, configurable: true }); } catch (_) {}
  let micStream = null;
  try { Object.defineProperty(window, "micStream", { get: () => micStream, set: (v) => { micStream = v; }, configurable: true }); } catch (_) {}
  let micSourceNode = null;
  try { Object.defineProperty(window, "micSourceNode", { get: () => micSourceNode, set: (v) => { micSourceNode = v; }, configurable: true }); } catch (_) {}
  let analyserNode = null;
  try { Object.defineProperty(window, "analyserNode", { get: () => analyserNode, set: (v) => { analyserNode = v; }, configurable: true }); } catch (_) {}
  let workletNode = null;
  try { Object.defineProperty(window, "workletNode", { get: () => workletNode, set: (v) => { workletNode = v; }, configurable: true }); } catch (_) {}
  let audioPlayer = new DMRAudioPlayer();
  window.audioPlayer = audioPlayer;
  window.dmrAudioPlayer = audioPlayer;
  let bmMastersList = [];
  let txTimer = null;
  let txStartTime = 0;
  let animationFrameId = null;
  try { Object.defineProperty(window, "animationFrameId", { get: () => animationFrameId, set: (v) => { animationFrameId = v; }, configurable: true }); } catch (_) {}
  let rxVuTimeout = null;

  // Unlock Web Audio on first user interaction (browser autoplay policy)
  const unlockAudio = (e) => {
    if (window.audioPlayer) {
      audioPlayer.ensureInitialized();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    const authModalEl = document.getElementById("authModal");
    const isAuthOpen = Boolean(authModalEl && authModalEl.classList.contains("active"));
    const isDemoClick = Boolean(e && e.target && e.target.closest && e.target.closest("#btnAuthDemoLogin"));
    if (isAuthOpen || isDemoClick || window.isDemoMode || window.isUserSwl || document.body.classList.contains("is-demo-mode")) {
      return;
    }
  };
  document.addEventListener("pointerdown", unlockAudio, { once: true });
  document.addEventListener("keydown", unlockAudio, { once: true });

  // Init BLE PTT panel (only active inside APK with AndroidBridge)
  if (window.blePtt) {
    try { window.blePtt.init(); } catch(e) { console.warn("[BLE] init error", e); }
  }


  function initRecordingsManager() {
    window.recordingsManager = new RecordingsManager();
  }

  // Window bridges for backward compatibility
  window.updateBmStatus = updateBmStatus;
  window.toggleHotspotConnection = toggleHotspotConnection;
  window.refreshAllCardsBmBanner = refreshAllCardsBmBanner;
  window.openEditHotspotForm = openEditHotspotForm;
  window.applyActiveHotspotToUI = applyActiveHotspotToUI;
  window.calculateClientPacketLoss = calculateClientPacketLoss;
  window.getHotspotPingMode = getHotspotPingMode;
  window.handleBmBenchmarkComplete = handleBmBenchmarkComplete;
  window.handleBmBenchmarkProgress = handleBmBenchmarkProgress;
  window.isGlobalAudioMuted = isGlobalAudioMuted;
  window.isVolumeUpPttEnabled = isVolumeUpPttEnabled;
  window.setVolumeUpPttEnabled = setVolumeUpPttEnabled;
  window.isVolumeDownPttEnabled = isVolumeDownPttEnabled;
  window.setVolumeDownPttEnabled = setVolumeDownPttEnabled;
  window.loadCardPingHistory = loadCardPingHistory;
  window.saveCardPingHistory = saveCardPingHistory;
  window.loadHotspots = loadHotspots;
  window.renderBmBenchmarkTable = renderBmBenchmarkTable;
  window.renderHotspotSelect = renderHotspotSelect;
  window.renderHotspotsList = renderHotspotsList;
  window.setBenchmarkRunningUI = setBenchmarkRunningUI;
  window.updateAllHotspotsTgDisplay = updateAllHotspotsTgDisplay;
  window.updateCardModeBadge = updateCardModeBadge;
  window.updatePingElement = updatePingElement;
  window.switchActiveHotspot = switchActiveHotspot;
  window.setTg = setTg;
  window.renderQuickMemButtons = renderQuickMemButtons;
  window.updateTgDisplay = updateTgDisplay;
  window.pushNavState = pushNavState;
  window.setActiveSlot = setActiveSlot;
  window.renderTranscriptionSummary = renderTranscriptionSummary;
  window.updateCardRxLiveBanner = updateCardRxLiveBanner;
  window.openHotspotSettings = openHotspotSettings;
  window.saveCurrentSettingsState = saveCurrentSettingsState;
  window.setCardSlot = setCardSlot;
  window.getHotspotTg = getHotspotTg;
  window.getHotspotPttTarget = getHotspotPttTarget;
  window.setHotspotPttTarget = setHotspotPttTarget;
  window.setHotspotTg = setHotspotTg;
  window.setHotspotSlot = setHotspotSlot;
  window.selectHotspotTargetId = selectHotspotTargetId;
  window.closeCallIdModal = closeCallIdModal;
  window.openContactEditModal = openContactEditModal;
  window.saveContactsToServer = saveContactsToServer;
  window.renderContactsTree = renderContactsTree;
  window.findNodeInTree = findNodeInTree;
  window.findParentNodeInTree = findParentNodeInTree;
  window.scheduleSyncClientSettings = scheduleSyncClientSettings;
  window.getStoredLastRx = getStoredLastRx;
  window.saveStoredLastRx = saveStoredLastRx;

  window.__proxdmr.handleServerMessage = handleServerMessage;
  window.__proxdmr.updateCardTgDisplay = updateCardTgDisplay;
  window.__proxdmr.updateCardModeBadge = updateCardModeBadge;
  window.__proxdmr.getStoredLastRx = getStoredLastRx;
  window.__proxdmr.saveStoredLastRx = saveStoredLastRx;
  window.__proxdmr.toggleFullscreen = toggleFullscreen;
  window.__proxdmr.isFullscreenActive = isFullscreenActive;

  // --- Custom Horizontal Range Slider (1/12 Thumb + Exact Split) & EQ Color Engine (v2.9.847) ---
  function isHorizontalRangeSlider(el) {
    if (!el || el.tagName !== "INPUT" || el.type !== "range") return false;
    return !(
      el.classList.contains("vertical-volume-slider") ||
      el.classList.contains("volume-slider-v") ||
      el.classList.contains("eq10-slider") ||
      el.classList.contains("tx-eq-v-slider")
    );
  }

  function syncRangeThumbWidth(el, explicitWidth) {
    if (!isHorizontalRangeSlider(el)) return;
    const width = Number.isFinite(explicitWidth) && explicitWidth > 0 ? explicitWidth : el.clientWidth;
    if (width > 0) {
      const thumbW = Math.max(12, width / 12);
      el.style.setProperty("--range-thumb-w", `${thumbW.toFixed(2)}px`);
    }
  }

  const _observedRangeSliders = typeof WeakSet !== "undefined" ? new WeakSet() : null;
  const _rangeResizeObserver = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver((entries) => {
        for (const entry of entries) {
          const target = entry.target;
          const w = entry.contentRect && entry.contentRect.width > 0
            ? entry.contentRect.width
            : target.clientWidth;
          syncRangeThumbWidth(target, w);
        }
      })
    : null;

  function observeRangeThumbWidth(el) {
    if (!_rangeResizeObserver || !isHorizontalRangeSlider(el)) return;
    if (_observedRangeSliders) {
      if (_observedRangeSliders.has(el)) return;
      _observedRangeSliders.add(el);
    }
    try {
      _rangeResizeObserver.observe(el);
    } catch (_) {}
  }

  function syncRangeControlIndicator(el) {
    if (!el || el.tagName !== "INPUT" || el.type !== "range") return;
    const min = parseFloat(el.min);
    const max = parseFloat(el.max);
    const val = parseFloat(el.value);
    const lo = Number.isFinite(min) ? min : 0;
    const hi = Number.isFinite(max) && max > lo ? max : 100;
    const cur = Number.isFinite(val) ? Math.min(hi, Math.max(lo, val)) : lo;
    const ratio = (cur - lo) / (hi - lo);
    const pct = ratio * 100;
    el.style.setProperty("--range-ratio", ratio.toFixed(4));
    el.style.setProperty("--range-pct", `${pct.toFixed(1)}%`);

    if (isHorizontalRangeSlider(el)) {
      observeRangeThumbWidth(el);
      syncRangeThumbWidth(el);
    }

    if (el.classList.contains("eq10-slider") || el.classList.contains("tx-eq-v-slider")) {
      const state = cur > 0 ? "boost" : (cur < 0 ? "cut" : "flat");
      el.dataset.eqState = state;
      const bandCol = el.closest(".eq10-band-col, .tx-eq-strip");
      if (bandCol) bandCol.dataset.eqState = state;
    }
  }

  function syncAllRangeControlIndicators(root = document) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll('input[type="range"]').forEach(syncRangeControlIndicator);
  }

  // Programmatic API to override left/right colors on any horizontal slider (pass null/"" to restore theme default)
  function setRangeSliderColors(target, leftColor, rightColor) {
    const el = typeof target === "string" ? document.querySelector(target) : target;
    if (!el || !el.style) return;
    if (leftColor) {
      el.style.setProperty("--slider-color-left", leftColor);
    } else if (leftColor === null || leftColor === "") {
      el.style.removeProperty("--slider-color-left");
    }
    if (rightColor) {
      el.style.setProperty("--slider-color-right", rightColor);
    } else if (rightColor === null || rightColor === "") {
      el.style.removeProperty("--slider-color-right");
    }
  }

  function initCompactControlIndicators() {
    // Hook HTMLInputElement.prototype.value setter so programmatic slider updates also refresh --range-ratio / --range-pct
    try {
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      if (desc && typeof desc.set === "function" && !HTMLInputElement.prototype.__proxRangeHooked) {
        Object.defineProperty(HTMLInputElement.prototype, "value", {
          configurable: true,
          enumerable: desc.enumerable,
          get: desc.get,
          set(v) {
            desc.set.call(this, v);
            if (this.type === "range") {
              syncRangeControlIndicator(this);
            }
          }
        });
        HTMLInputElement.prototype.__proxRangeHooked = true;
      }
    } catch (_) {}

    document.addEventListener("pointerdown", (e) => {
      if (e.target && e.target.type === "range") {
        syncRangeControlIndicator(e.target);
      }
    }, { passive: true, capture: true });

    document.addEventListener("input", (e) => {
      if (e.target && e.target.type === "range") {
        syncRangeControlIndicator(e.target);
      }
    }, { passive: true, capture: true });

    document.addEventListener("change", (e) => {
      if (e.target && e.target.type === "range") {
        syncRangeControlIndicator(e.target);
      }
    }, { passive: true, capture: true });

    window.addEventListener("resize", () => {
      document.querySelectorAll('input[type="range"]').forEach((el) => syncRangeThumbWidth(el));
    }, { passive: true });

    // Auto-initialize dynamically inserted range sliders (TTS quick popover, ASL/YSF/ADN popovers, dynamic modals)
    if (typeof MutationObserver !== "undefined" && document.body) {
      const pendingThumbSync = new Set();
      let thumbSyncRaf = 0;
      const scheduleRangeSync = (sliderEl) => {
        syncRangeControlIndicator(sliderEl);
        pendingThumbSync.add(sliderEl);
        if (!thumbSyncRaf) {
          thumbSyncRaf = requestAnimationFrame(() => {
            thumbSyncRaf = 0;
            pendingThumbSync.forEach((el) => {
              if (el && el.isConnected) {
                syncRangeControlIndicator(el);
              }
            });
            pendingThumbSync.clear();
          });
        }
      };

      const rangeDomObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          if (!mutation.addedNodes || mutation.addedNodes.length === 0) continue;
          for (const node of mutation.addedNodes) {
            if (!node || node.nodeType !== 1) continue;
            if (node.tagName === "INPUT") {
              if (node.type === "range") scheduleRangeSync(node);
            } else if (node.firstElementChild && typeof node.querySelectorAll === "function") {
              const sliders = node.querySelectorAll('input[type="range"]');
              if (sliders.length > 0) {
                sliders.forEach(scheduleRangeSync);
              }
            }
          }
        }
      });

      rangeDomObserver.observe(document.body, { childList: true, subtree: true });
    }

    syncAllRangeControlIndicators();
    window.syncAllRangeControlIndicators = syncAllRangeControlIndicators;
    window.setRangeSliderColors = setRangeSliderColors;
  }

  // --- Equalizer Precision Controls: PC Mouse Wheel + Smartphone 1:3 Relative Touch Drag (v2.9.855) ---
  function initEqPrecisionControls() {
    if (typeof document === "undefined" || typeof window === "undefined" || window._hasEqPrecisionControls) {
      return;
    }
    window._hasEqPrecisionControls = true;

    const EQ_TOUCH_GEAR_RATIO = 3; // 3px finger travel = 1px slider travel (1:3)
    const wheelAccMap = new WeakMap();
    const wheelCommitTimers = new WeakMap();

    function findEqTarget(rawTarget) {
      const el = rawTarget && rawTarget.nodeType === 3 ? rawTarget.parentElement : rawTarget;
      if (!el || typeof el.closest !== "function") return null;
      const col = el.closest(".eq10-band-col, .tx-eq-strip");
      const slider = col
        ? col.querySelector(".eq10-slider, .tx-eq-v-slider")
        : el.closest(".eq10-slider, .tx-eq-v-slider");
      if (!slider || slider.disabled) return null;
      return { col: col || slider.parentElement, slider };
    }

    function parseRangeBounds(slider) {
      const min = parseFloat(slider.min);
      const max = parseFloat(slider.max);
      const stepAttr = parseFloat(slider.step);
      const lo = Number.isFinite(min) ? min : -200;
      const hi = Number.isFinite(max) && max > lo ? max : 200;
      const step = Number.isFinite(stepAttr) && stepAttr > 0 ? stepAttr : 1;
      return { lo, hi, step };
    }

    function snapValue(raw, lo, hi, step) {
      const clamped = Math.min(hi, Math.max(lo, raw));
      const snapped = lo + Math.round((clamped - lo) / step) * step;
      const bounded = Math.min(hi, Math.max(lo, snapped));
      return step >= 1 ? Math.round(bounded) : Number(bounded.toFixed(4));
    }

    // 1. Desktop mouse wheel over each EQ band/slider (away/up = increase, toward/down = decrease, medium speed)
    document.addEventListener("wheel", (e) => {
      const hit = findEqTarget(e.target);
      if (!hit) return;

      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === "function") {
        e.stopImmediatePropagation();
      }

      const rawDy = Number(e.deltaY) || 0;
      if (rawDy === 0) return;

      const normDy = e.deltaMode === 1 ? rawDy * 33 : (e.deltaMode === 2 ? rawDy * 300 : rawDy);
      let dir = 0;
      if (Math.abs(normDy) >= 40) {
        wheelAccMap.set(hit.slider, 0);
        dir = normDy < 0 ? 1 : -1;
      } else {
        const nextAcc = (wheelAccMap.get(hit.slider) || 0) + normDy;
        if (Math.abs(nextAcc) >= 36) {
          dir = nextAcc < 0 ? 1 : -1;
          wheelAccMap.set(hit.slider, nextAcc - Math.sign(nextAcc) * 36);
        } else {
          wheelAccMap.set(hit.slider, nextAcc);
          return;
        }
      }

      const { lo, hi, step } = parseRangeBounds(hit.slider);
      const isEq10 = hit.slider.classList.contains("eq10-slider");
      const wheelStep = isEq10 ? (e.shiftKey ? 1 : 10) : step;
      const curVal = parseFloat(hit.slider.value);
      const baseVal = Number.isFinite(curVal) ? curVal : 0;
      const nextVal = snapValue(baseVal + dir * wheelStep, lo, hi, step);

      if (String(nextVal) !== String(hit.slider.value)) {
        hit.slider.value = String(nextVal);
        syncRangeControlIndicator(hit.slider);
        hit.slider.dispatchEvent(new Event("input", { bubbles: true }));

        const prevTimer = wheelCommitTimers.get(hit.slider);
        if (prevTimer) clearTimeout(prevTimer);
        wheelCommitTimers.set(hit.slider, setTimeout(() => {
          wheelCommitTimers.delete(hit.slider);
          if (hit.slider && hit.slider.isConnected) {
            hit.slider.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }, 250));
      }
    }, { passive: false, capture: true });

    // 2. Smartphone relative 1:3 vertical touch drag (no jump on tap, 3px finger = 1px slider)
    let activeEqTouch = null;

    function findTrackedTouch(touchList, touchId) {
      if (!touchList) return null;
      for (let i = 0; i < touchList.length; i++) {
        if (touchList[i].identifier === touchId) return touchList[i];
      }
      return null;
    }

    function finishEqTouch(e) {
      if (!activeEqTouch) return;
      const ended = findTrackedTouch(e.changedTouches, activeEqTouch.touchId);
      if (!ended) return;

      const { col, slider, didChange } = activeEqTouch;
      activeEqTouch = null;
      if (col) col.classList.remove("eq-touch-dragging");
      if (didChange && slider && slider.isConnected) {
        slider.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    document.addEventListener("touchstart", (e) => {
      if (!e.changedTouches || e.changedTouches.length === 0) return;
      if (activeEqTouch) return;

      const hit = findEqTarget(e.target);
      if (!hit) return;

      if (e.cancelable) e.preventDefault();
      e.stopPropagation();

      const touch = e.changedTouches[0];
      const { lo, hi, step } = parseRangeBounds(hit.slider);
      const rect = hit.slider.getBoundingClientRect();
      const trackPx = Math.max(24, (rect && rect.height ? rect.height : 76) - 14);
      const curVal = parseFloat(hit.slider.value);

      activeEqTouch = {
        touchId: touch.identifier,
        col: hit.col,
        slider: hit.slider,
        lo,
        hi,
        step,
        lastY: touch.clientY,
        virtualVal: Number.isFinite(curVal) ? curVal : 0,
        unitsPerFingerPx: (hi - lo) / (trackPx * EQ_TOUCH_GEAR_RATIO),
        didChange: false
      };

      if (hit.col) hit.col.classList.add("eq-touch-dragging");
      syncRangeControlIndicator(hit.slider);
    }, { passive: false, capture: true });

    document.addEventListener("touchmove", (e) => {
      if (!activeEqTouch) return;
      const touch = findTrackedTouch(e.touches, activeEqTouch.touchId) ||
        findTrackedTouch(e.changedTouches, activeEqTouch.touchId);
      if (!touch) return;

      if (e.cancelable) e.preventDefault();
      e.stopPropagation();

      const dy = activeEqTouch.lastY - touch.clientY; // positive = finger moving UP
      activeEqTouch.lastY = touch.clientY;
      if (dy === 0) return;

      const { lo, hi, step, slider, unitsPerFingerPx } = activeEqTouch;
      activeEqTouch.virtualVal = Math.min(hi, Math.max(lo, activeEqTouch.virtualVal + dy * unitsPerFingerPx));
      const nextVal = snapValue(activeEqTouch.virtualVal, lo, hi, step);

      if (String(nextVal) !== String(slider.value)) {
        slider.value = String(nextVal);
        activeEqTouch.didChange = true;
        syncRangeControlIndicator(slider);
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }, { passive: false, capture: true });

    document.addEventListener("touchend", finishEqTouch, { passive: true, capture: true });
    document.addEventListener("touchcancel", finishEqTouch, { passive: true, capture: true });
  }

  // Start initialization of all subsystems
  initCompactControlIndicators();
  initEqPrecisionControls();
  initAuth();
  initStationClocks();
  updateClocks();
  updateRxBannerFreshness();
  setInterval(() => {
    updateClocks();
    updateRxBannerFreshness();
    document.querySelectorAll(".radio-container").forEach(c => updateCardTgDisplay(c));
  }, 1000);

  initLanguageManager();
  initVolumeMute();
  initAudioRouting();
  initAudioDsp();
  syncAllRangeControlIndicators();
  // syncActiveAudioRxPreset() is intentionally NOT called here.
  // It would read DOM sliders before the WebAudio graph is built (initSync runs on
  // first user interaction), resulting in stale/default EQ values being written to filters.
  // The correct initialization happens in initSync() which force-applies gains directly
  // from this.eq10Gains (loaded from localStorage in the constructor).
  setupDsdfmeModal();
  initPttEngine();
  initHotspotsManager();
  initBmBenchmark();
  initWatchdog();
  initOrientationLock();
  initFullscreen();
  initAndroidBridge();
  initQuickAssign();
  initBmTgStaticManager();
  initAboutModal();
  initNavigation();
  initSearchManager();
  initContactsManager();
  initAccountManager();
  if (window.ProxDMRAdmin && window.ProxDMRAdmin.init) window.ProxDMRAdmin.init();
  initHamQthSettings();
  initGeneralSettings();
  initAlertsSettings();
  initSystemUpdater();
  initApkUpdater();
  initSlotTranscribeState();
  initTranscriberSettings();
  if (typeof updatePttLockUI === "function") updatePttLockUI();
  initRecordingsManager();

  loadHotspots();
  loadTgDbStats();
  loadCallDbStats();
  connectWebSocket();
  startPing();
  startSystemLinkWatchdog();
  checkBmApiStatus();
  setInterval(checkBmApiStatus, 60000);

  // ── Single-Active-Copy Freeze Hook ─────────────────────────────────────
  // При сворачивании / переключении вкладки или заморозке процесса браузером
  // мгновенно сбрасываем все ожидающие сохранения данные на сервер.
  function flushPendingClientStateToServer() {
    try {
      if (typeof window.flushPendingClientSettingsSync === "function") {
        window.flushPendingClientSettingsSync({ keepalive: true });
      }
      if (typeof window.flushPendingContactsSave === "function") {
        window.flushPendingContactsSave();
      }
    } catch (err) {
      console.warn("[FREEZE-HOOK] Flush state error:", err);
    }
  }
  window.flushPendingClientStateToServer = flushPendingClientStateToServer;

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushPendingClientStateToServer();
    }
  });
  window.addEventListener("pagehide", flushPendingClientStateToServer);
  window.addEventListener("freeze", flushPendingClientStateToServer);
});
