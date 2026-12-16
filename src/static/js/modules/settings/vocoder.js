/**
 * ProxDMR AMBE+2 Vocoder Modal & Synthesis Tuning Controls (mbelib-neo)
 */

import { pushNavState, notifyNavClosed, scheduleSyncClientSettings } from '../core/state.js?v=2.9.698';

export function setupDsdfmeModal() {
  const ambeModal = document.getElementById("ambeModal");
  if (!ambeModal) return;

  const closeBtn = document.getElementById("closeAmbeBtn");
  const bottomSaveBtn = document.getElementById("btnCloseAmbeBottom");
  const resetBtn = document.getElementById("btnResetAmbeDefaults");

  const chkSpectralEnh = document.getElementById("chkAmbeSpectralEnh");
  const badgeSpectralEnh = document.getElementById("badgeAmbeSpectralEnh");
  const sliderHighBandGain = document.getElementById("sliderAmbeHighBandGain");
  const valHighBandGain = document.getElementById("valAmbeHighBandGain");
  const sliderUnvoicedGain = document.getElementById("sliderAmbeUnvoicedGain");
  const valUnvoicedGain = document.getElementById("valAmbeUnvoicedGain");

  const ambePresetButtons = document.querySelectorAll(".btn-ambe-preset");
  const saveAmbePresetBtn = document.getElementById("saveAmbePresetBtn");
  const saveAmbePresetText = document.getElementById("saveAmbePresetText");

  let activePresetId = localStorage.getItem("proxdmr_ambe_active_preset") || "1";
  let _ambeModalOpen = false;
  let _ambeSnapshot = null;
  let _ambeDraft = null;

  const DEFAULT_AMBE_PRESETS = {
    "1": { spectral_enh: true, high_band_gain_db: 0.5, unvoiced_gain_db: -1.5 }, // Default / Balanced
    "2": { spectral_enh: true, high_band_gain_db: 4.5, unvoiced_gain_db: 1.0 },  // Bright / Punchy
    "3": { spectral_enh: true, high_band_gain_db: 0.0, unvoiced_gain_db: -1.5 }  // Soft Studio
  };

  function readStoredAmbePreset(pid) {
    const defCfg = DEFAULT_AMBE_PRESETS[pid] || DEFAULT_AMBE_PRESETS["1"];
    let parsed = null;
    const raw = localStorage.getItem(`proxdmr_ambe_preset_${pid}`);
    if (raw) {
      try { parsed = JSON.parse(raw); } catch (_) {}
    }
    return Object.assign({}, defCfg, (parsed && typeof parsed === "object") ? parsed : {});
  }

  function beginAmbeDraftSession() {
    const storedActive = localStorage.getItem("proxdmr_ambe_active_preset") || "1";
    const startId = DEFAULT_AMBE_PRESETS[storedActive] ? storedActive : "1";
    const presetsSnap = {};
    const presetsDraft = {};
    ["1", "2", "3"].forEach((pid) => {
      const cfg = readStoredAmbePreset(pid);
      presetsSnap[pid] = Object.assign({}, cfg);
      presetsDraft[pid] = Object.assign({}, cfg);
    });
    _ambeSnapshot = {
      activePresetId: startId,
      presets: presetsSnap,
      controls: Object.assign({}, presetsSnap[startId])
    };
    _ambeDraft = {
      activePresetId: startId,
      presets: presetsDraft,
      dirtyPresets: {}
    };
    activePresetId = startId;
    updateControlsUI(_ambeDraft.presets[activePresetId]);
    updatePresetButtonsUI();
  }

  function saveCurrentControlsToAmbeDraft(targetId = null) {
    if (!_ambeDraft) return;
    const pid = DEFAULT_AMBE_PRESETS[String(targetId)] ? String(targetId) : activePresetId;
    _ambeDraft.activePresetId = pid;
    _ambeDraft.presets[pid] = Object.assign({}, getCurrentControlsState());
    _ambeDraft.dirtyPresets[pid] = true;
  }

  function commitAmbeDraft() {
    clearTimeout(_syncTimer);
    _syncTimer = null;
    if (_ambeDraft) {
      saveCurrentControlsToAmbeDraft(activePresetId);
      ["1", "2", "3"].forEach((pid) => {
        if (_ambeDraft.dirtyPresets[pid] || pid === activePresetId) {
          localStorage.setItem(`proxdmr_ambe_preset_${pid}`, JSON.stringify(_ambeDraft.presets[pid]));
        }
      });
      localStorage.setItem("proxdmr_ambe_active_preset", activePresetId);
    } else {
      const state = getCurrentControlsState();
      localStorage.setItem("proxdmr_ambe_active_preset", activePresetId);
      localStorage.setItem(`proxdmr_ambe_preset_${activePresetId}`, JSON.stringify(state));
    }
    _ambeModalOpen = false;
    _ambeSnapshot = null;
    _ambeDraft = null;
    updatePresetButtonsUI();
    sendVocoderNow(false);
    scheduleSyncClientSettings(0);
  }

  function rollbackAmbeDraft() {
    clearTimeout(_syncTimer);
    _syncTimer = null;
    const snap = _ambeSnapshot;
    _ambeModalOpen = false;
    _ambeSnapshot = null;
    _ambeDraft = null;
    if (!snap) return;
    activePresetId = snap.activePresetId;
    updateControlsUI(snap.controls);
    updatePresetButtonsUI();
    sendVocoderNow(true, snap.controls);
  }

  function openModal() {
    if (typeof window.closePrimaryModals === "function") {
      window.closePrimaryModals("ambeModal");
    }
    _ambeModalOpen = true;
    ambeModal.classList.add("show");
    ambeModal.style.display = "flex";
    pushNavState("modal", "ambeModal");
  }

  function closeModal(committed = false, fromPopstate = false) {
    if (ambeModal && (ambeModal.classList.contains("show") || ambeModal.classList.contains("active") || ambeModal.style.display === "flex")) {
      if (!committed && _ambeModalOpen) {
        rollbackAmbeDraft();
      } else {
        _ambeModalOpen = false;
        _ambeSnapshot = null;
        _ambeDraft = null;
      }
      ambeModal.classList.remove("show", "active");
      ambeModal.style.display = "none";
      if (!fromPopstate) {
        notifyNavClosed();
      }
    }
  }
  window.closeAmbeModal = (fromPopstate = false) => closeModal(false, Boolean(fromPopstate));

  function formatDb(val) {
    const num = parseFloat(val) || 0.0;
    const u = window.t ? window.t("audio.unit_db", {}, "dB") : "dB";
    return (num > 0 ? `+${num.toFixed(1)}` : num.toFixed(1)) + " " + u;
  }

  function updateControlsUI(cfg) {
    if (chkSpectralEnh) {
      chkSpectralEnh.checked = Boolean(cfg.spectral_enh);
      if (badgeSpectralEnh) {
        badgeSpectralEnh.textContent = cfg.spectral_enh
          ? (window.t ? window.t("common.on", {}, "On") : "On")
          : (window.t ? window.t("audio.limit_off", {}, "Off") : "Off");
        badgeSpectralEnh.style.background = cfg.spectral_enh ? "#1f6feb" : "rgba(110, 118, 129, 0.4)";
      }
    }
    if (sliderHighBandGain) {
      sliderHighBandGain.value = cfg.high_band_gain_db;
      if (valHighBandGain) valHighBandGain.textContent = formatDb(cfg.high_band_gain_db);
    }
    if (sliderUnvoicedGain) {
      sliderUnvoicedGain.value = cfg.unvoiced_gain_db;
      if (valUnvoicedGain) valUnvoicedGain.textContent = formatDb(cfg.unvoiced_gain_db);
    }
  }

  function getCurrentControlsState() {
    return {
      spectral_enh: chkSpectralEnh ? chkSpectralEnh.checked : true,
      high_band_gain_db: sliderHighBandGain ? parseFloat(sliderHighBandGain.value) : 0.5,
      unvoiced_gain_db: sliderUnvoicedGain ? parseFloat(sliderUnvoicedGain.value) : -1.5
    };
  }

  let _syncTimer = null;
  function _readAmbePresetsMap() {
    const out = {};
    ["1", "2", "3"].forEach(pid => {
      const raw = localStorage.getItem(`proxdmr_ambe_preset_${pid}`);
      if (raw) {
        try {
          out[pid] = JSON.parse(raw);
          return;
        } catch (_) {}
      }
      out[pid] = null;
    });
    return out;
  }

  function sendVocoderNow(previewOnly = false, overrideState = null) {
    clearTimeout(_syncTimer);
    _syncTimer = null;
    if (typeof window !== "undefined" && (!window.__proxdmrClientSettingsHydrated || window.__proxdmrHydratingClientSettings)) {
      return;
    }
    const state = overrideState || getCurrentControlsState();
    if (window.ws && typeof window.ws.send === "function" && window.ws.readyState === WebSocket.OPEN) {
      const payload = {
        type: "set_vocoder_settings",
        spectral_enh: Boolean(state.spectral_enh),
        high_band_gain_db: Number(state.high_band_gain_db),
        unvoiced_gain_db: Number(state.unvoiced_gain_db),
        preview_only: Boolean(previewOnly)
      };
      if (!previewOnly) {
        payload.active_preset = activePresetId;
        payload.presets = _readAmbePresetsMap();
      }
      window.ws.send(JSON.stringify(payload));
    }
  }

  function scheduleSyncSettings(immediate = false, previewOnly = false) {
    if (typeof window !== "undefined" && (!window.__proxdmrClientSettingsHydrated || window.__proxdmrHydratingClientSettings)) {
      return;
    }
    clearTimeout(_syncTimer);
    if (immediate) {
      sendVocoderNow(previewOnly);
      return;
    }
    _syncTimer = setTimeout(() => {
      _syncTimer = null;
      sendVocoderNow(previewOnly);
    }, 120);
  }

  function autoSaveCurrentAmbeState(skipRemoteSync = false, immediate = false) {
    if (_ambeModalOpen && _ambeDraft) {
      saveCurrentControlsToAmbeDraft(activePresetId);
      if (!skipRemoteSync) {
        scheduleSyncSettings(immediate, true);
      }
      return;
    }
    const state = getCurrentControlsState();
    localStorage.setItem("proxdmr_ambe_active_preset", activePresetId);
    localStorage.setItem(`proxdmr_ambe_preset_${activePresetId}`, JSON.stringify(state));
    if (!skipRemoteSync) {
      scheduleSyncSettings(immediate, false);
      scheduleSyncClientSettings(immediate ? 0 : 250);
    }
  }

  function updatePresetButtonsUI() {
    const storedActive = localStorage.getItem("proxdmr_ambe_active_preset");
    const persistedActive = (storedActive && DEFAULT_AMBE_PRESETS[storedActive]) ? storedActive : "1";
    if (!_ambeModalOpen) {
      activePresetId = persistedActive;
    }
    ambePresetButtons.forEach(btn => {
      const pId = btn.getAttribute("data-ambe-preset");
      btn.classList.toggle("active", pId === activePresetId);
    });
    document.querySelectorAll(".btn-ambe-mini-preset .mini-preset-label").forEach(lbl => {
      lbl.textContent = `P${persistedActive}`;
    });
    document.querySelectorAll(".ambe-menu .mini-preset-item").forEach(item => {
      const pId = item.getAttribute("data-ambe-preset");
      item.classList.toggle("active", pId === persistedActive);
    });
    if (saveAmbePresetText) {
      saveAmbePresetText.textContent = window.t ? window.t("ambe.btn_save_text", { id: activePresetId }) : `Сохранить в P${activePresetId}`;
    }
    if (saveAmbePresetBtn) {
      saveAmbePresetBtn.title = window.t ? window.t("ambe.btn_save_title", { id: activePresetId }) : `Сохранить текущие параметры вокодера в пресет ${activePresetId}`;
    }
  }

  function applyAmbePreset(id, skipRemoteSync = false) {
    const candidate = id ? id.toString() : "1";
    activePresetId = DEFAULT_AMBE_PRESETS[candidate] ? candidate : "1";

    if (_ambeModalOpen && _ambeDraft) {
      _ambeDraft.activePresetId = activePresetId;
      const cfg = _ambeDraft.presets[activePresetId] || readStoredAmbePreset(activePresetId);
      updateControlsUI(cfg);
      updatePresetButtonsUI();
      if (!skipRemoteSync) {
        sendVocoderNow(true);
      }
      return;
    }

    localStorage.setItem("proxdmr_ambe_active_preset", activePresetId);
    const cfg = readStoredAmbePreset(activePresetId);

    updateControlsUI(cfg);
    updatePresetButtonsUI();
    if (!skipRemoteSync) {
      sendVocoderNow(false);
      scheduleSyncClientSettings(0);
    }
  }
  window.applyAmbePreset = applyAmbePreset;
  window.updateAmbePresetUI = updatePresetButtonsUI;
  window.refreshAmbeVocoderFromStorage = () => {
    if (_ambeModalOpen) return;
    const cur = localStorage.getItem("proxdmr_ambe_active_preset") || "1";
    applyAmbePreset(cur, true);
  };
  window.updateVocoderUI = (conf) => {
    if (_ambeModalOpen) return;
    if (conf && typeof conf === "object" && conf.active_preset && DEFAULT_AMBE_PRESETS[String(conf.active_preset)]) {
      localStorage.setItem("proxdmr_ambe_active_preset", String(conf.active_preset));
    }
    const cur = localStorage.getItem("proxdmr_ambe_active_preset") || "1";
    activePresetId = DEFAULT_AMBE_PRESETS[cur] ? cur : "1";
    if (conf && typeof conf === "object" && (conf.high_band_gain_db !== undefined || conf.unvoiced_gain_db !== undefined)) {
      const defCfg = DEFAULT_AMBE_PRESETS[activePresetId] || DEFAULT_AMBE_PRESETS["1"];
      const merged = Object.assign({}, defCfg, conf);
      updateControlsUI(merged);
      updatePresetButtonsUI();
    } else {
      applyAmbePreset(activePresetId, true);
    }
  };

  function saveCurrentToPreset(id) {
    const targetId = DEFAULT_AMBE_PRESETS[String(id)] ? String(id) : "1";
    activePresetId = targetId;
    if (_ambeModalOpen && _ambeDraft) {
      saveCurrentControlsToAmbeDraft(targetId);
      sendVocoderNow(true);
    } else {
      const state = getCurrentControlsState();
      localStorage.setItem("proxdmr_ambe_active_preset", targetId);
      localStorage.setItem(`proxdmr_ambe_preset_${targetId}`, JSON.stringify(state));
      applyAmbePreset(targetId, false);
    }

    if (saveAmbePresetBtn) {
      saveAmbePresetBtn.classList.add("saved-flash");
      if (saveAmbePresetText) {
        saveAmbePresetText.textContent = window.t ? window.t("ambe.btn_saved_text", { id: targetId }) : `✓ Сохранено в P${targetId}`;
      }
      setTimeout(() => {
        saveAmbePresetBtn.classList.remove("saved-flash");
        if (saveAmbePresetText) {
          saveAmbePresetText.textContent = window.t ? window.t("ambe.btn_save_text", { id: activePresetId }) : `Сохранить в P${activePresetId}`;
        }
      }, 1400);
    }
  }

  // Open modal triggers
  document.addEventListener("click", (e) => {
    const trigger = e.target.closest(".btn-ambe-trigger") || (e.target.id === "btnAmbeMain" ? e.target : null);
    if (trigger) {
      e.preventDefault();
      e.stopPropagation();
      beginAmbeDraftSession();
      openModal();
    }
  });

  if (closeBtn) closeBtn.addEventListener("click", () => {
    closeModal(false, false);
  });
  if (bottomSaveBtn) bottomSaveBtn.addEventListener("click", () => {
    commitAmbeDraft();
    closeModal(true, false);
  });
  if (resetBtn) resetBtn.addEventListener("click", () => {
    const def = Object.assign({}, DEFAULT_AMBE_PRESETS[activePresetId] || DEFAULT_AMBE_PRESETS["1"]);
    updateControlsUI(def);
    if (_ambeModalOpen && _ambeDraft) {
      _ambeDraft.presets[activePresetId] = def;
      _ambeDraft.dirtyPresets[activePresetId] = true;
      sendVocoderNow(true);
    } else {
      saveCurrentToPreset(activePresetId);
    }
  });

  if (ambeModal) {
    ambeModal.addEventListener("click", (e) => {
      if (e.target === ambeModal) {
        closeModal(false, false);
      }
    });
  }

  // Controls input events
  if (chkSpectralEnh) {
    chkSpectralEnh.addEventListener("change", () => {
      if (badgeSpectralEnh) {
        badgeSpectralEnh.textContent = chkSpectralEnh.checked
          ? (window.t ? window.t("common.on", {}, "Вкл") : "Вкл")
          : (window.t ? window.t("audio.limit_off", {}, "Выкл") : "Выкл");
        badgeSpectralEnh.style.background = chkSpectralEnh.checked ? "#1f6feb" : "rgba(110, 118, 129, 0.4)";
      }
      autoSaveCurrentAmbeState(false, true);
    });
  }

  if (sliderHighBandGain) {
    sliderHighBandGain.addEventListener("input", () => {
      if (valHighBandGain) valHighBandGain.textContent = formatDb(sliderHighBandGain.value);
      autoSaveCurrentAmbeState(false, false);
    });
    sliderHighBandGain.addEventListener("change", () => {
      if (valHighBandGain) valHighBandGain.textContent = formatDb(sliderHighBandGain.value);
      autoSaveCurrentAmbeState(false, true);
    });
  }

  if (sliderUnvoicedGain) {
    sliderUnvoicedGain.addEventListener("input", () => {
      if (valUnvoicedGain) valUnvoicedGain.textContent = formatDb(sliderUnvoicedGain.value);
      autoSaveCurrentAmbeState(false, false);
    });
    sliderUnvoicedGain.addEventListener("change", () => {
      if (valUnvoicedGain) valUnvoicedGain.textContent = formatDb(sliderUnvoicedGain.value);
      autoSaveCurrentAmbeState(false, true);
    });
  }

  // Preset buttons
  ambePresetButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      const pId = btn.getAttribute("data-ambe-preset");
      if (pId) applyAmbePreset(pId, false);
    });
  });

  if (saveAmbePresetBtn) {
    saveAmbePresetBtn.addEventListener("click", () => {
      saveCurrentToPreset(activePresetId);
    });
  }

  window.addEventListener("languageChanged", () => {
    updateControlsUI(getCurrentControlsState());
    updatePresetButtonsUI();
  });

  // Initial load without mutating server before WS init
  applyAmbePreset(activePresetId, true);
}

if (typeof window !== "undefined") {
  window.setupDsdfmeModal = setupDsdfmeModal;
  window.__proxdmr = window.__proxdmr || {};
  window.__proxdmr.setupDsdfmeModal = setupDsdfmeModal;
}

export default { setupDsdfmeModal };
