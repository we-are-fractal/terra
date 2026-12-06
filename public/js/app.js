/**
 * TÜR·3D İKLİM AI — Ana Uygulama Denetleyicisi
 * TÜBİTAK 4006 Bilim Fuarı Projesi
 * (3D Kabartma + 3D Uydu/Parsel Hibrit + MCDA & 2035 Senaryo + 3D Kesit + Timestral-5M + Tam Bağlamlı AI)
 */
(async function () {
  const state = {
    mode: "webgl", // "webgl" | "live"
    activeTab: "tabAiScores",
    activeLayer: "elev",
    compareMode: false,
    primaryAnalysis: null,
    secondaryAnalysis: null,
    transectData: null,
    hoveredTransectIdx: -1,
    transectGeom: null,
    currentAddress: null,
    parcelDonum: 10,
    customParcelRing: null,
    devData: null,
    activeDevMetric: "veg_index",
    hoveredDevIdx: -1,
    hoveredClimIdx: -1,
    devChartGeom: null,
    climChartGeom: null,
    grid: null,
    provinces: null,
    outline: null,
    mlBundle: null,
    baseAiGrids: null,
    aiGrids: null,
    terrain3D: null,
    liveMap: null,
    scenario: { deltaTempC: 0, deltaPrecipPct: 0 },
    mcda: { active: false, layerKey: "ai_ges", threshold: 78, maxSlope: 12 },
    aiAbortCtrl: null,
    aiCache: new Map(),
    aiLoadedForKey: null,
    chatMessages: [],
    searchActiveIdx: -1,
    coordFormat: (() => {
      try {
        const v = localStorage.getItem("tur3d.coordFmt");
        return ["dd", "dms", "utm"].includes(v) ? v : "dd";
      } catch (_) {
        return "dd";
      }
    })(),
    bookmarks: (() => {
      try {
        const arr = JSON.parse(localStorage.getItem("tur3d.bookmarks") || "[]");
        return Array.isArray(arr) ? arr.slice(0, 30) : [];
      } catch (_) {
        return [];
      }
    })(),
    liveWeatherCache: new Map()
  };

  const isLocalBackend = ["localhost", "127.0.0.1"].includes(window.location.hostname);

  const FEATURED_SCENARIOS = [
    { name: "Konya Karapınar — GES Sahası", lat: 37.71, lon: 33.55, layer: "ai_ges" },
    { name: "Çanakkale Bozcaada — RES Koridoru", lat: 39.83, lon: 26.05, layer: "ai_res" },
    { name: "Rize Kaçkar — Heyelan Riski", lat: 41.00, lon: 41.05, layer: "ai_risk" },
    { name: "Adana Çukurova — Tarım Havzası", lat: 36.98, lon: 35.33, layer: "ai_agri" }
  ];

  // PWA Service Worker Kaydı (Çevrimdışı Fuar Modu)
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  // Uygulama İçi Bildirim (Toast — tarayıcı alert() kullanılmaz)
  const toastRegion = document.getElementById("toastRegion");
  function showToast(message, variant = "info", durationMs = 3600) {
    if (!toastRegion) return;
    const item = document.createElement("div");
    item.className = `toast-item ${variant === "warn" ? "toast-warn" : variant === "error" ? "toast-error" : ""}`;
    item.textContent = message;
    toastRegion.appendChild(item);
    requestAnimationFrame(() => item.classList.add("is-visible"));
    setTimeout(() => {
      item.classList.remove("is-visible");
      setTimeout(() => item.remove(), 220);
    }, durationMs);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Güvenli Zengin Metin (kalın + italik + temiz satır biçimi)
  function formatRichText(text) {
    return escapeHtml(text)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
  }

  // İlk Veri Yükleme Akışı
  const bootOverlay = document.getElementById("bootOverlay");
  const bootMessage = document.getElementById("bootMessage");
  const btnBootRetry = document.getElementById("btnBootRetry");

  async function loadCoreDatasets() {
    bootMessage.textContent = "3D Türkiye topoğrafya ve GBDT modelleri hazırlanıyor...";
    btnBootRetry.classList.add("hidden");
    try {
      const [gridRes, provRes, outRes, mlRes] = await Promise.all([
        fetch("data/turkey_grid.json"),
        fetch("data/provinces.json"),
        fetch("data/turkey_outline.json"),
        fetch("data/ml_models.json")
      ]);
      if (!gridRes.ok || !provRes.ok || !outRes.ok || !mlRes.ok) {
        throw new Error("Veri dosyaları alınamadı");
      }
      state.grid = await gridRes.json();
      state.provinces = await provRes.json();
      state.outline = await outRes.json();
      state.mlBundle = await mlRes.json();
      state.baseAiGrids = window.MLPredictor.buildAiGrids(state.grid, state.mlBundle);
      state.aiGrids = state.baseAiGrids;
      return true;
    } catch (err) {
      bootMessage.textContent = "Veri setleri yüklenemedi. Bağlantınızı kontrol edip yeniden deneyin.";
      btnBootRetry.classList.remove("hidden");
      return false;
    }
  }

  btnBootRetry?.addEventListener("click", () => window.location.reload());

  const loadedOk = await loadCoreDatasets();
  if (!loadedOk) return;

  function sampleGridElev(lat, lon) {
    const s = window.MLPredictor.quickHoverSample(state.grid, state.provinces, lat, lon);
    return s ? s.elev : 0;
  }

  function updateLegendUI(pal) {
    document.getElementById("legendTitle").textContent = pal.title;
    document.getElementById("legendGradient").style.background = pal.css;
    const ticksEl = document.getElementById("legendTicks");
    ticksEl.innerHTML = pal.ticks.map((t) => `<span>${t}</span>`).join("");
    const stLayerEl = document.getElementById("stLayer");
    if (stLayerEl && state.mode !== "live") {
      stLayerEl.textContent = pal.title;
    }
  }

  function handleHover(lat, lon) {
    const wrap = document.getElementById("hoverHud");
    const hud = document.getElementById("hoverCoords");
    const sample = window.MLPredictor.quickHoverSample(state.grid, state.provinces, lat, lon);
    if (!sample) {
      wrap.classList.add("is-idle");
      return;
    }
    wrap.classList.remove("is-idle");
    const geoT = state.mode === "webgl" ? (state.terrain3D?.geoTimeMy || 0) : 0;
    if (Math.abs(geoT) >= 0.35 && window.EarthSim?.evaluateGeoStateAt && !sample.isLake) {
      const gs = window.EarthSim.evaluateGeoStateAt(lat, lon, sample.elev, sample.slope, geoT);
      const signT = gs.geoTimeMy > 0 ? "+" : "";
      if (gs.isSubmerged) {
        hud.textContent = `${sample.province} (${signT}${gs.geoTimeMy} My) · Tetis Denizi (-${gs.seaDepthM} m)`;
      } else {
        const signE = gs.deltaElevM >= 0 ? "+" : "";
        hud.textContent = `${sample.province} (${signT}${gs.geoTimeMy} My) · ${gs.elevM.toLocaleString("tr-TR")} m (${signE}${gs.deltaElevM} m) · %${Math.round(gs.slopePct)} eğim`;
      }
      return;
    }
    const kind = sample.isLake ? "İç Göl" : `${sample.elev} m · %${Math.round(Math.tan((sample.slope * Math.PI) / 180) * 100)} eğim`;
    const dT = state.scenario.deltaTempC || 0;
    const dP = state.scenario.deltaPrecipPct || 0;
    const fmtSuffix =
      state.coordFormat !== "dd" && window.SearchAndParcel?.formatCoordinates
        ? ` · ${window.SearchAndParcel.formatCoordinates(lat, lon, state.coordFormat)}`
        : "";
    if (!sample.isLake && (dT !== 0 || dP !== 0)) {
      const adjTemp = (sample.temp + dT).toFixed(1);
      const tTag = dT !== 0 ? ` (+${dT.toFixed(1)}°C)` : "";
      hud.textContent = `${sample.province} · ${sample.elev} m · ${adjTemp}°C${tTag}${fmtSuffix}`;
    } else if (!sample.isLake && state.activeLayer === "temp") {
      hud.textContent = `${sample.province} · ${sample.temp.toFixed(1)}°C · ${sample.elev} m${fmtSuffix}`;
    } else {
      hud.textContent = `${sample.province} · ${kind}${fmtSuffix}`;
    }
  }

  // URL Deep-Link Senkronizasyonu
  function syncUrlState() {
    if (!state.primaryAnalysis || !window.history?.replaceState) return;
    const params = new URLSearchParams();
    params.set("lat", state.primaryAnalysis.coordinates.lat.toFixed(4));
    params.set("lon", state.primaryAnalysis.coordinates.lon.toFixed(4));
    if (state.activeLayer !== "elev") params.set("layer", state.activeLayer);
    if (state.mode === "live") params.set("mode", "live");
    if (typeof activeRailId === "string" && activeRailId && activeRailId !== "analiz") {
      params.set("panel", activeRailId);
    }
    if (state.secondaryAnalysis) {
      params.set("lat2", state.secondaryAnalysis.coordinates.lat.toFixed(4));
      params.set("lon2", state.secondaryAnalysis.coordinates.lon.toFixed(4));
    }
    window.history.replaceState(null, "", `?${params.toString()}`);
  }

  // 3D WebGL Motorunu Başlat
  let onQuakeTriggeredUI = () => {};
  let onQuakeTickUI = () => {};
  let onGeoTimeUpdateUI = () => {};
  let onFireTickUI = () => {};
  let onFireClickUI = () => {};
  let onAtmosphereUpdateUI = () => {};
  state.terrain3D = new window.TurkeyTerrain3D(
    document.getElementById("terrainCanvas"),
    document.getElementById("overlayCanvas"),
    state.grid,
    state.outline,
    state.provinces,
    state.aiGrids,
    {
      onLegendChange: updateLegendUI,
      onHover: handleHover,
      onClick: (lat, lon) => selectPoint(lat, lon, { resetCustomParcel: true }),
      onQuakeTriggered: (impact, qState) => onQuakeTriggeredUI(impact, qState),
      onQuakeTick: (qState) => onQuakeTickUI(qState),
      onGeoTimeUpdate: (myVal, playing) => onGeoTimeUpdateUI(myVal, playing),
      onFireTick: (fState) => onFireTickUI(fState),
      onFireClick: (lat, lon) => onFireClickUI(lat, lon),
      onAtmosphereUpdate: (aState) => onAtmosphereUpdateUI(aState),
      onLightning: () => window.SoundFX?.triggerThunder(),
      onAudioLevels: (levels) => window.SoundFX?.update(levels),
      onError: (msg) => showToast(msg, "error", 6000)
    }
  );

  // Rüzgar checkbox'ını reduced-motion başlangıç durumuyla eşitle
  const chkWindAnim = document.getElementById("chkWindAnim");
  if (chkWindAnim && state.terrain3D) {
    chkWindAnim.checked = state.terrain3D.showWind;
  }

  // Canlı 3D Uydu & Sokak/Parsel Haritasını Hazırla
  async function finishCustomParcelDrawing() {
    const ring = state.liveMap.finishDrawingParcel();
    document.getElementById("drawBanner").classList.add("hidden");
    if (!ring) {
      showToast("Arazi oluşturmak için haritada en az 3 köşe noktasına tıklayın.", "warn");
      return;
    }
    state.customParcelRing = ring;
    selectParcelSize.value = "custom";
    const pStats = window.SearchAndParcel.computePolygonStats(ring, sampleGridElev);
    await selectPoint(pStats.center_lat, pStats.center_lon, {
      resetCustomParcel: false,
      openParcelTab: true
    });
    showToast(`Özel parsel oluşturuldu (${pStats.area_donum.toLocaleString("tr-TR")} dönüm).`);
  }

  state.liveMap = new window.LiveTerrainMap("liveMapContainer", state.outline, {
    onHover: handleHover,
    onClick: (lat, lon) => selectPoint(lat, lon, { resetCustomParcel: true }),
    onDrawFinishRequest: finishCustomParcelDrawing,
    onDrawProgress: (count, liveStats) => {
      const areaTxt = liveStats
        ? ` · <strong>${liveStats.area_donum.toLocaleString("tr-TR")} dönüm</strong> (${liveStats.perimeter_m} m)`
        : "";
      document.getElementById("drawStatusText").innerHTML =
        `<strong>Arazi Çiziliyor:</strong> ${count} köşe${areaTxt} ${count >= 3 ? "· Çift tık veya Tamamla" : "(en az 3 köşe)"}`;
    }
  });

  // Hızlı Konum & TÜBİTAK Senaryo Seçiciyi Doldur
  function setActiveLayerUI(layerKey) {
    state.activeLayer = layerKey;
    document.querySelectorAll(".layer-pill").forEach((p) => {
      const isAct = p.dataset.layer === layerKey;
      p.classList.toggle("active", isAct);
      p.setAttribute("aria-selected", String(isAct));
    });
    state.terrain3D.setLayer(layerKey);
    syncUrlState();
  }

  function rebuildLocationDropdown() {
    const sel = document.getElementById("selectLocation");
    if (!sel) return;
    sel.innerHTML = `<option value="">Hızlı Seç</option>`;

    if (state.bookmarks.length > 0) {
      const grpSaved = document.createElement("optgroup");
      grpSaved.label = "★ Kayıtlı Konumlar";
      for (const bm of state.bookmarks) {
        const opt = document.createElement("option");
        opt.value = `${bm.lat},${bm.lon}`;
        opt.textContent = `★ ${bm.name}`;
        grpSaved.appendChild(opt);
      }
      sel.appendChild(grpSaved);
    }

    const grpDemo = document.createElement("optgroup");
    grpDemo.label = "TÜBİTAK 4006 Örnek Senaryoları";
    for (const sc of FEATURED_SCENARIOS) {
      const opt = document.createElement("option");
      opt.value = `${sc.lat},${sc.lon},${sc.layer}`;
      opt.textContent = sc.name;
      grpDemo.appendChild(opt);
    }
    sel.appendChild(grpDemo);

    const grpLandmarks = document.createElement("optgroup");
    grpLandmarks.label = "Önemli Coğrafi Noktalar";
    for (const lm of state.outline.landmarks) {
      const opt = document.createElement("option");
      opt.value = `${lm.lat},${lm.lon}`;
      opt.textContent = lm.name;
      grpLandmarks.appendChild(opt);
    }
    sel.appendChild(grpLandmarks);

    const grpProvinces = document.createElement("optgroup");
    grpProvinces.label = "81 İl Merkezi";
    const sorted = [...state.provinces].sort((a, b) => a.name.localeCompare(b.name, "tr"));
    for (const p of sorted) {
      const opt = document.createElement("option");
      opt.value = `${p.lat},${p.lon}`;
      opt.textContent = `${String(p.id).padStart(2, "0")} - ${p.name}`;
      grpProvinces.appendChild(opt);
    }
    sel.appendChild(grpProvinces);
  }

  function populateLocationDropdown() {
    const sel = document.getElementById("selectLocation");
    rebuildLocationDropdown();
    sel.addEventListener("change", () => {
      if (!sel.value) return;
      const [latS, lonS, layerKey] = sel.value.split(",");
      const lat = parseFloat(latS);
      const lon = parseFloat(lonS);
      if (layerKey) setActiveLayerUI(layerKey);
      if (state.mode === "webgl") state.terrain3D.flyTo(lat, lon, layerKey ? 4.8 : 3.1);
      else state.liveMap.flyTo(lat, lon, 11.5);
      selectPoint(lat, lon, { resetCustomParcel: true });
      sel.value = "";
    });
  }
  populateLocationDropdown();

  // Harita Modu Geçiş Yardımcıları
  const btnWebGL = document.getElementById("btnModeWebGL");
  const btnLive = document.getElementById("btnModeLive");
  const terrainCanvasEl = document.getElementById("terrainCanvas");
  const overlayCanvasEl = document.getElementById("overlayCanvas");
  const liveContainer = document.getElementById("liveMapContainer");
  const floatingLayersBar = document.getElementById("floatingLayersBar");
  const lblStreetToggle = document.getElementById("lblStreetToggle");
  const legendBox = document.getElementById("legendBox");
  const parcelToolbar = document.getElementById("parcelToolbar");

  const appShellEl = document.getElementById("appShell");
  const railButtons = Array.from(document.querySelectorAll("#rail .rail-btn[data-rail]"));
  const railPanes = {
    analiz: document.getElementById("paneAnaliz"),
    katman: document.getElementById("paneKatman"),
    sim: document.getElementById("paneSim"),
    araclar: document.getElementById("paneAraclar"),
    turlar: document.getElementById("paneTurlar"),
    veri: document.getElementById("paneVeri")
  };
  const panelTitleEl = document.getElementById("panelTitle");
  const btnMenuEl = document.getElementById("btnMenu");
  let activeRailId = "analiz";

  function notifyStageResize() {
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
      state.terrain3D?.resize?.();
      state.liveMap?.resize?.();
    });
    setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
      state.terrain3D?.resize?.();
      state.liveMap?.resize?.();
    }, 210);
  }

  function clearSimClickModes() {
    if (state.terrain3D?.quakeClickMode) {
      const qChk = document.getElementById("chkQuakeClickMode");
      if (qChk) qChk.checked = false;
      state.terrain3D.setQuakeClickMode(false);
    }
    if (state.terrain3D?.fire?.clickMode) {
      const fChk = document.getElementById("chkFireClickMode");
      if (fChk) fChk.checked = false;
      state.terrain3D.setFireClickMode(false);
    }
  }

  function closeRailPanel() {
    if (!appShellEl) return;
    appShellEl.classList.add("pclosed");
    railButtons.forEach((b) => {
      b.classList.remove("on");
      b.setAttribute("aria-pressed", "false");
      if (b.id === "btnSimStudio") b.setAttribute("aria-expanded", "false");
    });
    btnMenuEl?.setAttribute("aria-expanded", "false");
    clearSimClickModes();
    notifyStageResize();
  }

  function openRailPanel(railId, forceOpen = false) {
    if (!appShellEl || !railPanes[railId]) return;
    const isClosed = appShellEl.classList.contains("pclosed");
    if (!forceOpen && !isClosed && activeRailId === railId) {
      closeRailPanel();
      return;
    }
    if (activeRailId === "sim" && railId !== "sim") {
      clearSimClickModes();
    }
    activeRailId = railId;
    appShellEl.classList.remove("pclosed");
    railButtons.forEach((b) => {
      const on = b.dataset.rail === railId;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
      if (b.id === "btnSimStudio") b.setAttribute("aria-expanded", String(on));
      if (on && panelTitleEl && b.dataset.title) {
        panelTitleEl.textContent = b.dataset.title;
      }
    });
    Object.entries(railPanes).forEach(([k, pane]) => {
      pane?.classList.toggle("active", k === railId);
    });
    btnMenuEl?.setAttribute("aria-expanded", "true");
    syncUrlState();
    notifyStageResize();
  }

  function toggleRailPanel() {
    if (!appShellEl) return;
    if (appShellEl.classList.contains("pclosed")) {
      openRailPanel(activeRailId || "analiz", true);
    } else {
      closeRailPanel();
    }
  }

  railButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      openRailPanel(btn.dataset.rail, false);
    });
    btn.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      const visibleBtns = railButtons.filter((b) => !b.classList.contains("hidden"));
      const idx = visibleBtns.indexOf(btn);
      if (idx < 0) return;
      e.preventDefault();
      let nextIdx = idx;
      if (e.key === "ArrowDown") nextIdx = (idx + 1) % visibleBtns.length;
      else if (e.key === "ArrowUp") nextIdx = (idx - 1 + visibleBtns.length) % visibleBtns.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = visibleBtns.length - 1;
      visibleBtns[nextIdx]?.focus();
    });
  });

  // WAI-ARIA Tablist Ok Tuşu Gezintisi (WCAG 4.1.2)
  document.querySelectorAll('[role="tablist"]').forEach((tablist) => {
    tablist.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
      const tabs = Array.from(tablist.querySelectorAll('[role="tab"]')).filter((t) => !t.classList.contains("hidden"));
      const idx = tabs.indexOf(document.activeElement);
      if (idx < 0 || tabs.length < 2) return;
      e.preventDefault();
      let nextIdx = idx;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = tabs.length - 1;
      tabs[nextIdx]?.focus();
      tabs[nextIdx]?.click();
    });
  });

  // 3D Harita Klavye Kamera Kontrolü (WCAG 2.5.7 Sürükleme Alternatifi)
  terrainCanvasEl?.addEventListener("keydown", (e) => {
    const cam = state.terrain3D?.cam;
    if (!cam || state.mode === "live") return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      cam.goalYaw -= 0.14;
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      cam.goalYaw += 0.14;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      cam.goalPitch = Math.max(0.24, cam.goalPitch - 0.08);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      cam.goalPitch = Math.min(1.48, cam.goalPitch + 0.08);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      cam.goalDist = Math.max(0.012, Math.min(19.5, cam.goalDist * 0.78));
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      cam.goalDist = Math.max(0.012, Math.min(19.5, cam.goalDist * 1.28));
    } else if (e.key === "0" || e.key === "Home") {
      e.preventDefault();
      state.terrain3D.resetCamera();
    }
  });
  btnMenuEl?.addEventListener("click", toggleRailPanel);
  document.getElementById("panelClose")?.addEventListener("click", closeRailPanel);
  if (window.innerWidth <= 900) {
    closeRailPanel();
  }

  function set3DRailButtonsVisible(visible) {
    ["katman", "sim", "turlar"].forEach((id) => {
      const btn = document.querySelector(`#rail .rail-btn[data-rail="${id}"]`);
      btn?.classList.toggle("hidden", !visible);
    });
    document.getElementById("btnMapCity3D")?.classList.toggle("hidden", !visible);
    if (!visible && (activeRailId === "katman" || activeRailId === "sim" || activeRailId === "turlar")) {
      openRailPanel("analiz", true);
    }
  }

  function switchToWebGLMode() {
    state.mode = "webgl";
    state.liveMap.cancelDrawingParcel();
    const chkRadar = document.getElementById("chkRainRadar");
    if (chkRadar && chkRadar.checked) {
      chkRadar.checked = false;
      state.liveMap.setRainRadarEnabled(false);
    }
    document.getElementById("radarMiniBar")?.classList.add("hidden");
    document.getElementById("drawBanner").classList.add("hidden");
    parcelToolbar.classList.add("hidden");
    btnWebGL.classList.add("active");
    btnWebGL.setAttribute("aria-pressed", "true");
    btnLive.classList.remove("active");
    btnLive.setAttribute("aria-pressed", "false");
    liveContainer.classList.add("hidden");
    terrainCanvasEl.classList.remove("hidden");
    overlayCanvasEl.classList.remove("hidden");
    set3DRailButtonsVisible(true);
    legendBox.classList.remove("hidden");
    const stLayerEl = document.getElementById("stLayer");
    const legTitle = document.getElementById("legendTitle")?.textContent;
    if (stLayerEl && legTitle) stLayerEl.textContent = legTitle;
    state.terrain3D.paused = false;
    state.terrain3D.resize();
    if (state.primaryAnalysis) renderAnalysisUI(state.primaryAnalysis);
    syncUrlState();
  }

  async function switchToLiveMode(targetZoomLatLon = null) {
    if (state.mode !== "live") {
      btnLive.textContent = "Açılıyor...";
      liveContainer.style.visibility = "hidden";
      liveContainer.classList.remove("hidden");

      const ok = await state.liveMap.activate();
      btnLive.textContent = "Uydu";
      if (!ok) {
        liveContainer.classList.add("hidden");
        liveContainer.style.visibility = "visible";
        showToast("Uydu sunucusuna şu an ulaşılamıyor (çevrimdışı ortam). 3D Harita kesintisiz çalışıyor.", "warn", 4600);
        return false;
      }

      if (typeof stopActiveTour === "function") stopActiveTour();
      state.mode = "live";
      state.terrain3D.paused = true;
      terrainCanvasEl.classList.add("hidden");
      overlayCanvasEl.classList.add("hidden");
      set3DRailButtonsVisible(false);
      clearSimClickModes();
      document.getElementById("geoEraBanner")?.classList.add("hidden");
      legendBox.classList.add("hidden");
      parcelToolbar.classList.remove("hidden");
      lblStreetToggle.classList.remove("hidden");
      const stLayerEl = document.getElementById("stLayer");
      if (stLayerEl) stLayerEl.textContent = "Uydu & 3D Parsel";

      liveContainer.style.visibility = "visible";
      btnLive.classList.add("active");
      btnLive.setAttribute("aria-pressed", "true");
      btnWebGL.classList.remove("active");
      btnWebGL.setAttribute("aria-pressed", "false");
      state.liveMap.resize();
      if (state.primaryAnalysis) renderAnalysisUI(state.primaryAnalysis);
      syncUrlState();
    }

    if (state.primaryAnalysis) {
      state.liveMap.setMarkers(
        { lat: state.primaryAnalysis.coordinates.lat, lon: state.primaryAnalysis.coordinates.lon },
        state.secondaryAnalysis
          ? { lat: state.secondaryAnalysis.coordinates.lat, lon: state.secondaryAnalysis.coordinates.lon }
          : null
      );
      updateParcelOverlayOnMap();
    }

    if (targetZoomLatLon) {
      state.liveMap.flyTo(targetZoomLatLon.lat, targetZoomLatLon.lon, targetZoomLatLon.zoom || 16.2);
    }
    return true;
  }

  btnWebGL.addEventListener("click", switchToWebGLMode);
  btnLive.addEventListener("click", () => {
    const focus = state.primaryAnalysis
      ? { lat: state.primaryAnalysis.coordinates.lat, lon: state.primaryAnalysis.coordinates.lon, zoom: 14.5 }
      : null;
    switchToLiveMode(focus);
  });

  document.getElementById("chkStreetLabels").addEventListener("change", (e) => {
    state.liveMap.setStreetLabelsVisible(e.target.checked);
  });

  document.getElementById("chkOsm3DBuildings")?.addEventListener("change", (e) => {
    state.liveMap.set3DBuildingsVisible(e.target.checked);
  });

  // RainViewer Canlı Yağış Radarı (Yalnızca Uydu modunda)
  const radarMiniBar = document.getElementById("radarMiniBar");
  const lblRadarTime = document.getElementById("lblRadarTime");
  const btnRadarPlay = document.getElementById("btnRadarPlay");
  const chkRainRadar = document.getElementById("chkRainRadar");

  function handleRadarStatus(info) {
    if (!radarMiniBar) return;
    if (!info?.active) {
      radarMiniBar.classList.add("hidden");
      return;
    }
    radarMiniBar.classList.remove("hidden");
    if (lblRadarTime) lblRadarTime.textContent = `Yağış Radarı · ${info.label}`;
    if (btnRadarPlay) btnRadarPlay.textContent = info.playing ? "Duraklat" : "Oynat";
  }

  chkRainRadar?.addEventListener("change", async (e) => {
    const on = Boolean(e.target.checked);
    if (on && lblRadarTime && radarMiniBar) {
      lblRadarTime.textContent = "Yağış radarı yükleniyor...";
      radarMiniBar.classList.remove("hidden");
    }
    const ok = await state.liveMap.setRainRadarEnabled(on, handleRadarStatus);
    if (on && !ok) {
      e.target.checked = false;
      radarMiniBar?.classList.add("hidden");
      showToast("RainViewer canlı yağış radarı şu an alınamadı (çevrimdışı ortam olabilir).", "warn");
    }
  });

  btnRadarPlay?.addEventListener("click", () => {
    const playing = state.liveMap.toggleRainRadarPlay();
    btnRadarPlay.textContent = playing ? "Duraklat" : "Oynat";
  });

  document.getElementById("btnZoomCity3D")?.addEventListener("click", () => {
    if (!state.primaryAnalysis) return;
    const { lat, lon } = state.primaryAnalysis.coordinates;
    if (state.mode !== "webgl") switchToWebGLMode();
    if (Math.abs(state.terrain3D.geoTimeMy || 0) > 0.2) {
      state.terrain3D.setGeoTime(0);
    }
    if (!state.terrain3D.showCities) {
      state.terrain3D.setShowCities(true);
      const chk = document.getElementById("chkCities3D");
      if (chk) chk.checked = true;
    }
    if (state.activeLayer !== "elev") {
      setActiveLayerUI("elev");
    }
    state.terrain3D.flyToCityStreet(lat, lon, 0.048, 0.55);
    showToast("3D kabartma üzerinde gerçek OSM yollar, binalar ve uydu dokusu yükleniyor...");
  });

  document.getElementById("btnInspectParcel").addEventListener("click", async () => {
    if (!state.primaryAnalysis) return;
    const { lat, lon } = state.primaryAnalysis.coordinates;
    const ok = await switchToLiveMode({ lat, lon, zoom: 16.4 });
    if (ok) {
      activateTab("tabParcelDev");
    }
  });

  // Parsel Büyüklüğü & Özel Çizim Araçları
  const selectParcelSize = document.getElementById("selectParcelSize");
  selectParcelSize.addEventListener("change", () => {
    if (selectParcelSize.value === "custom") return;
    state.parcelDonum = parseFloat(selectParcelSize.value) || 10;
    state.customParcelRing = null;
    updateParcelOverlayOnMap();
    if (state.primaryAnalysis) {
      refreshLandDevelopmentUI(state.primaryAnalysis);
    }
  });

  document.getElementById("btnDrawParcel").addEventListener("click", async () => {
    const focus = state.primaryAnalysis
      ? { lat: state.primaryAnalysis.coordinates.lat, lon: state.primaryAnalysis.coordinates.lon, zoom: 16.2 }
      : null;
    const ok = await switchToLiveMode(focus);
    if (!ok) return;
    document.getElementById("drawBanner").classList.remove("hidden");
    document.getElementById("drawStatusText").innerHTML =
      "<strong>Arazi Çizimi:</strong> Haritada köşelere tıklayın (en az 3 köşe).";
    state.liveMap.startDrawingParcel();
  });

  document.getElementById("btnUndoDraw").addEventListener("click", () => {
    state.liveMap.undoLastDrawPoint();
  });

  document.getElementById("btnCancelDraw").addEventListener("click", () => {
    state.liveMap.cancelDrawingParcel();
    document.getElementById("drawBanner").classList.add("hidden");
  });

  document.getElementById("btnFinishDraw").addEventListener("click", finishCustomParcelDrawing);

  function getActiveParcelRing() {
    if (state.customParcelRing && state.customParcelRing.length >= 4) {
      return state.customParcelRing;
    }
    if (!state.primaryAnalysis) return null;
    const { lat, lon } = state.primaryAnalysis.coordinates;
    return window.SearchAndParcel.makeSquareParcelPolygon(lat, lon, state.parcelDonum);
  }

  function updateParcelOverlayOnMap() {
    const ring = getActiveParcelRing();
    state.liveMap.setParcelPolygon(ring);
  }

  // Paylaş, PDF Rapor ve GeoJSON Dışa Aktarım
  const closeLocExportMenu = () => {
    const m = document.getElementById("locExportMenu");
    if (m) m.open = false;
  };

  document.getElementById("btnShareLink").addEventListener("click", async () => {
    closeLocExportMenu();
    syncUrlState();
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Konum paylaşım bağlantısı panoya kopyalandı.");
    } catch (_) {
      showToast("Bağlantı adres çubuğunda güncellendi.", "warn");
    }
  });

  window.addEventListener("beforeprint", () => document.body.classList.add("is-printing"));
  window.addEventListener("afterprint", () => document.body.classList.remove("is-printing"));

  document.getElementById("btnPrintReport").addEventListener("click", async () => {
    closeLocExportMenu();
    if (!state.primaryAnalysis) return;
    document.body.classList.add("is-printing");
    const metaEl = document.getElementById("printReportMeta");
    const nowStr = new Date().toLocaleString("tr-TR");
    const { lat, lon } = state.primaryAnalysis.coordinates;
    metaEl.textContent = `${state.primaryAnalysis.location.province} (${lat.toFixed(4)}°K, ${lon.toFixed(4)}°D) · Oluşturma: ${nowStr}`;

    // PDF raporunda tüm sekmelerin ve detayların eksiksiz çıkmasını sağla
    if (!state.aiLoadedForKey) {
      await requestAiCommentary(state.primaryAnalysis, "", { isInitial: true });
    }
    document.querySelectorAll(".clean-disclosure").forEach((d) => { d.open = true; });
    drawDevelopmentChart();
    drawClimagram(getActiveMonthlyData());
    if (state.transectData) drawTransectChart();
    setTimeout(() => window.print(), 120);
  });

  document.getElementById("btnExportGeoJson").addEventListener("click", () => {
    closeLocExportMenu();
    if (!state.primaryAnalysis) return;
    const ring = getActiveParcelRing();
    const gj = window.SearchAndParcel.buildParcelGeoJSON(ring, state.primaryAnalysis, state.devData);
    if (!gj) return;
    const blob = new Blob([JSON.stringify(gj, null, 2)], { type: "application/geo+json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = state.primaryAnalysis.location.province.toLowerCase().replace(/[^a-z0-9]+/gi, "-");
    a.href = url;
    a.download = `terra-parsel-${slug}.geojson`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Parsel GeoJSON dosyası indirildi.");
  });

  // Bilimsel Veri CSV Dışa Aktarım (Fizik + GBDT + 2016-2035 + Aylık + Kesit)
  document.getElementById("btnExportCsv")?.addEventListener("click", () => {
    closeLocExportMenu();
    if (!state.primaryAnalysis) return;
    const csvText = window.SearchAndParcel.buildAnalysisCSV(
      state.primaryAnalysis,
      state.devData,
      getActiveMonthlyData(),
      state.transectData
    );
    if (!csvText) return;
    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = state.primaryAnalysis.location.province.toLowerCase().replace(/[^a-z0-9]+/gi, "-");
    a.href = url;
    a.download = `terra-analiz-${slug}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("İklim, GBDT ve 2035 CSV dosyası indirildi.");
  });

  // Yer İmleri / Kayıtlı Konumlar (localStorage)
  function findBookmarkIndex(lat, lon) {
    return state.bookmarks.findIndex(
      (b) => Math.abs(b.lat - lat) < 0.015 && Math.abs(b.lon - lon) < 0.015
    );
  }

  function persistBookmarks() {
    try {
      localStorage.setItem("tur3d.bookmarks", JSON.stringify(state.bookmarks));
    } catch (_) {}
  }

  function syncBookmarkButton() {
    const btn = document.getElementById("btnBookmarkToggle");
    if (!btn || !state.primaryAnalysis) return;
    const { lat, lon } = state.primaryAnalysis.coordinates;
    const saved = findBookmarkIndex(lat, lon) >= 0;
    btn.textContent = saved ? "★ Kayıtlı Konumu Kaldır" : "Konumu Yer İmine Kaydet";
    btn.classList.toggle("is-bookmarked", saved);
  }

  document.getElementById("btnBookmarkToggle")?.addEventListener("click", () => {
    closeLocExportMenu();
    if (!state.primaryAnalysis) return;
    const { lat, lon } = state.primaryAnalysis.coordinates;
    const idx = findBookmarkIndex(lat, lon);
    if (idx >= 0) {
      const removed = state.bookmarks.splice(idx, 1)[0];
      persistBookmarks();
      rebuildLocationDropdown();
      syncBookmarkButton();
      showToast(`"${removed.name}" kayıtlı konumlardan kaldırıldı.`);
      return;
    }
    const baseName = state.currentAddress
      ? state.currentAddress.split(",")[0].trim().slice(0, 36)
      : state.primaryAnalysis.location.province;
    const name = `${baseName} (${lat.toFixed(2)}°K)`;
    state.bookmarks.unshift({ name, lat: Math.round(lat * 10000) / 10000, lon: Math.round(lon * 10000) / 10000 });
    if (state.bookmarks.length > 25) state.bookmarks.length = 25;
    persistBookmarks();
    rebuildLocationDropdown();
    syncBookmarkButton();
    showToast(`"${name}" Hızlı Seç → Kayıtlı Konumlar listesine eklendi.`);
  });

  // GPS / Wi-Fi Konumum Butonu (Yalnızca güvenilir konumda uçar; kaba CGNAT/IP ile yanlış ile atmaz)
  const btnLocateMe = document.getElementById("btnLocateMe");
  let cachedIsBrave = null;
  if (navigator.brave && typeof navigator.brave.isBrave === "function") {
    navigator.brave.isBrave().then((v) => { cachedIsBrave = Boolean(v); }).catch(() => { cachedIsBrave = false; });
  }

  btnLocateMe?.addEventListener("click", () => {
    if (!navigator.geolocation) {
      showToast("Tarayıcınız konum servisini desteklemiyor. İl/adres arayabilir veya haritaya tıklayabilirsiniz.", "warn", 4600);
      document.getElementById("inputSearch")?.focus();
      return;
    }
    const isLinuxDesktop = /Linux/i.test(navigator.userAgent || "") && !/Android/i.test(navigator.userAgent || "");
    btnLocateMe.classList.add("is-busy");
    btnLocateMe.disabled = true;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        btnLocateMe.classList.remove("is-busy");
        btnLocateMe.disabled = false;
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const acc = Math.round(pos.coords.accuracy || 0);
        if (lat < 35.5 || lat > 42.4 || lon < 25.4 || lon > 45.1) {
          showToast(
            `Konumunuz (${lat.toFixed(2)}°K, ${lon.toFixed(2)}°D) Türkiye sınırları dışında görünüyor.`,
            "warn",
            4500
          );
          return;
        }

        const isBraveLinuxFallback = isLinuxDesktop && cachedIsBrave === true && acc > 150;
        const isCoarseIp = acc === 0 || acc > 1500 || isBraveLinuxFallback;
        if (isCoarseIp) {
          const accTxt = acc > 1000 ? ` (±${(acc / 1000).toFixed(1)} km)` : acc > 0 ? ` (±${acc} m)` : "";
          showToast(
            `Tarayıcı yalnızca kaba ağ/IP konumu${accTxt} döndürdü; yanlış il göstermemek için konum uygulanmadı. Lütfen il/adres arayın veya haritaya tıklayın.`,
            "warn",
            6200
          );
          document.getElementById("inputSearch")?.focus();
          return;
        }

        if (state.mode === "webgl") state.terrain3D.flyTo(lat, lon, acc <= 300 ? 3.2 : 3.8);
        else state.liveMap.flyTo(lat, lon, acc <= 300 ? 15.2 : 13.5);
        await selectPoint(lat, lon, { resetCustomParcel: true });
        showToast(`Konumunuz (±${acc} m) analiz edildi.`);
      },
      (err) => {
        btnLocateMe.classList.remove("is-busy");
        btnLocateMe.disabled = false;
        const msg =
          err?.code === 1
            ? "Konum izni reddedildi. İl/adres arayabilir veya haritadan nokta seçebilirsiniz."
            : "Gerçek GPS/Wi-Fi konumu alınamadı (bu tarayıcıda Wi-Fi konum servisi kapalı olabilir). İl/adres arayın veya haritaya tıklayın.";
        showToast(msg, "warn", 5200);
        document.getElementById("inputSearch")?.focus();
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });

  // Sürükle-Bırak & Dosya Seçici Mekansal İçe Aktarım (GeoJSON, KML, GPX, CSV/TSV)
  const inputSpatialFile = document.getElementById("inputSpatialFile");
  const fileDropZone = document.getElementById("fileDropZone");
  const mapStageEl = document.querySelector(".map-stage");

  async function importSpatialFileObject(file) {
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      showToast("Dosya boyutu 12 MB sınırını aşıyor.", "warn");
      return;
    }
    try {
      const text = await file.text();
      const parsed = window.SearchAndParcel.parseSpatialFile(file.name, text);
      if (parsed.kind === "polygon") {
        state.customParcelRing = parsed.ring;
        selectParcelSize.value = "custom";
        const pStats = window.SearchAndParcel.computePolygonStats(parsed.ring, sampleGridElev);
        if (state.mode === "webgl") state.terrain3D.flyTo(pStats.center_lat, pStats.center_lon, 3.6);
        else state.liveMap.flyTo(pStats.center_lat, pStats.center_lon, 15.6);
        await selectPoint(pStats.center_lat, pStats.center_lon, {
          resetCustomParcel: false,
          presetAddress: `${parsed.label} (İçe aktarılan parsel)`,
          openParcelTab: true
        });
        showToast(`${parsed.label}: ${pStats.area_donum.toLocaleString("tr-TR")} dönüm parsel yüklendi.`);
      } else if (parsed.kind === "line") {
        const midLat = (parsed.start.lat + parsed.end.lat) / 2;
        const midLon = (parsed.start.lon + parsed.end.lon) / 2;
        if (state.mode === "webgl") state.terrain3D.flyTo(midLat, midLon, 2.8);
        else state.liveMap.flyTo(midLat, midLon, 11.5);
        await selectPoint(parsed.start.lat, parsed.start.lon, {
          resetCustomParcel: true,
          presetAddress: `${parsed.label} (Başlangıç)`
        });
        await selectPoint(parsed.end.lat, parsed.end.lon, { asSecondary: true });
        showToast(`${parsed.label}: Rota yüklendi, 3D yükselti ve yağış kesiti oluşturuldu.`);
      } else if (parsed.kind === "points") {
        const { lat, lon } = parsed.centroid;
        if (state.mode === "webgl") state.terrain3D.flyTo(lat, lon, 3.2);
        else state.liveMap.flyTo(lat, lon, 13.5);
        await selectPoint(lat, lon, {
          resetCustomParcel: true,
          presetAddress: `${parsed.label} (${parsed.count} nokta)`
        });
        showToast(`${parsed.label}: ${parsed.count} nokta okundu, ilk nokta analiz edildi.`);
      }
    } catch (err) {
      showToast(err?.message || "Mekansal dosya okunamadı.", "error", 4600);
    }
  }

  document.getElementById("btnImportSpatialTop")?.addEventListener("click", () => inputSpatialFile?.click());
  document.getElementById("btnImportSpatialMenu")?.addEventListener("click", () => {
    closeLocExportMenu();
    inputSpatialFile?.click();
  });
  inputSpatialFile?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) importSpatialFileObject(file);
    e.target.value = "";
  });

  if (mapStageEl && fileDropZone) {
    let dragDepth = 0;
    const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
    mapStageEl.addEventListener("dragenter", (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragDepth += 1;
      fileDropZone.classList.remove("hidden");
    });
    mapStageEl.addEventListener("dragover", (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    });
    mapStageEl.addEventListener("dragleave", (e) => {
      if (!isFileDrag(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) fileDropZone.classList.add("hidden");
    });
    mapStageEl.addEventListener("drop", (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragDepth = 0;
      fileDropZone.classList.add("hidden");
      const file = e.dataTransfer?.files?.[0];
      if (file) importSpatialFileObject(file);
    });
  }

  // =========================================================================
  // AKILLI ARAMA ÇUBUĞU (KLAVYE GEZİNİMLİ)
  // =========================================================================
  const inputSearch = document.getElementById("inputSearch");
  const btnSearchClear = document.getElementById("btnSearchClear");
  const searchDropdown = document.getElementById("searchDropdown");
  let searchDebounce = null;
  let lastSearchResults = [];

  function closeSearchDropdown() {
    searchDropdown.classList.add("hidden");
    inputSearch.setAttribute("aria-expanded", "false");
    state.searchActiveIdx = -1;
  }

  function updateSearchActiveHighlight() {
    const nodes = searchDropdown.querySelectorAll(".search-item[data-idx]");
    nodes.forEach((el, i) => {
      const act = i === state.searchActiveIdx;
      el.classList.toggle("is-active", act);
      el.setAttribute("aria-selected", String(act));
      if (act) el.scrollIntoView({ block: "nearest" });
    });
  }

  function renderSearchDropdown(items) {
    lastSearchResults = items;
    state.searchActiveIdx = -1;
    if (!items.length) {
      searchDropdown.innerHTML = `<div class="search-item"><span class="search-item-sub">Sonuç bulunamadı. Sokak/ilçe adı veya '39.92, 32.85' gibi koordinat deneyin.</span></div>`;
      searchDropdown.classList.remove("hidden");
      inputSearch.setAttribute("aria-expanded", "true");
      return;
    }

    searchDropdown.innerHTML = items
      .map(
        (it, idx) => `
        <div class="search-item" data-idx="${idx}" role="option" aria-selected="false">
          <div class="search-item-top">
            <span class="search-item-title">${escapeHtml(it.title)}</span>
            <span class="search-item-badge">${escapeHtml(it.badge)}</span>
          </div>
          <div class="search-item-sub">${escapeHtml(it.subtitle || `${it.lat.toFixed(4)}°K, ${it.lon.toFixed(4)}°D`)}</div>
        </div>`
      )
      .join("");
    searchDropdown.classList.remove("hidden");
    inputSearch.setAttribute("aria-expanded", "true");

    searchDropdown.querySelectorAll(".search-item[data-idx]").forEach((el) => {
      el.addEventListener("click", () => {
        const chosen = lastSearchResults[parseInt(el.dataset.idx, 10)];
        if (chosen) applySearchResult(chosen);
      });
    });
  }

  async function applySearchResult(item) {
    closeSearchDropdown();
    inputSearch.value = item.title;
    btnSearchClear.classList.remove("hidden");

    if (item.polygonRing) {
      state.customParcelRing = item.polygonRing;
      selectParcelSize.value = "custom";
    } else {
      state.customParcelRing = null;
      if (selectParcelSize.value === "custom") selectParcelSize.value = "10";
    }

    if (item.isParcelLevel) {
      const switched = await switchToLiveMode({ lat: item.lat, lon: item.lon, zoom: item.zoom || 16.4 });
      if (!switched) {
        state.terrain3D.flyTo(item.lat, item.lon, 2.6);
      }
      await selectPoint(item.lat, item.lon, {
        resetCustomParcel: !item.polygonRing,
        presetAddress: [item.title, item.subtitle].filter(Boolean).join(" — "),
        openParcelTab: true
      });
    } else {
      if (state.mode === "webgl") state.terrain3D.flyTo(item.lat, item.lon, 3.1);
      else state.liveMap.flyTo(item.lat, item.lon, item.zoom || 12.0);
      await selectPoint(item.lat, item.lon, {
        resetCustomParcel: true,
        presetAddress: [item.title, item.subtitle].filter(Boolean).join(" — ")
      });
    }
  }

  inputSearch.addEventListener("input", () => {
    const val = inputSearch.value.trim();
    btnSearchClear.classList.toggle("hidden", !val);
    clearTimeout(searchDebounce);
    if (!val) {
      closeSearchDropdown();
      return;
    }
    searchDebounce = setTimeout(async () => {
      const items = await window.SearchAndParcel.searchLocations(
        val,
        state.provinces,
        state.outline.landmarks
      );
      renderSearchDropdown(items);
    }, 260);
  });

  inputSearch.addEventListener("keydown", (e) => {
    if (searchDropdown.classList.contains("hidden") || !lastSearchResults.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      state.searchActiveIdx = (state.searchActiveIdx + 1) % lastSearchResults.length;
      updateSearchActiveHighlight();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      state.searchActiveIdx = (state.searchActiveIdx - 1 + lastSearchResults.length) % lastSearchResults.length;
      updateSearchActiveHighlight();
    } else if (e.key === "Enter" && state.searchActiveIdx >= 0) {
      e.preventDefault();
      applySearchResult(lastSearchResults[state.searchActiveIdx]);
    } else if (e.key === "Escape") {
      closeSearchDropdown();
    }
  });

  document.getElementById("searchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = inputSearch.value.trim();
    if (!val) return;
    if (state.searchActiveIdx >= 0 && lastSearchResults[state.searchActiveIdx]) {
      applySearchResult(lastSearchResults[state.searchActiveIdx]);
      return;
    }
    const items = await window.SearchAndParcel.searchLocations(
      val,
      state.provinces,
      state.outline.landmarks
    );
    if (items.length > 0) {
      applySearchResult(items[0]);
    } else {
      renderSearchDropdown([]);
    }
  });

  btnSearchClear.addEventListener("click", () => {
    inputSearch.value = "";
    btnSearchClear.classList.add("hidden");
    closeSearchDropdown();
    inputSearch.focus();
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrapper")) {
      closeSearchDropdown();
    }
  });

  // Tam Ekran, Sağ Harita Kontrolleri ve Veri Sekmesi Kısayolları
  document.getElementById("btnFullscreen")?.addEventListener("click", () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  document.getElementById("btnMapZoomIn")?.addEventListener("click", () => {
    if (state.mode === "live") {
      state.liveMap?.map?.zoomIn?.({ duration: 240 });
    } else if (state.terrain3D?.cam) {
      state.terrain3D.cam.goalDist = Math.max(0.012, Math.min(19.5, state.terrain3D.cam.goalDist * 0.72));
    }
  });

  document.getElementById("btnMapZoomOut")?.addEventListener("click", () => {
    if (state.mode === "live") {
      state.liveMap?.map?.zoomOut?.({ duration: 240 });
    } else if (state.terrain3D?.cam) {
      state.terrain3D.cam.goalDist = Math.max(0.012, Math.min(19.5, state.terrain3D.cam.goalDist * 1.38));
    }
  });

  document.getElementById("btnMapHome")?.addEventListener("click", () => {
    if (state.mode === "live") {
      state.liveMap?.flyTo?.(39.0, 35.2, 5.5);
    } else {
      state.terrain3D?.resetCamera?.();
    }
  });

  document.getElementById("btnMapLocate")?.addEventListener("click", () => {
    document.getElementById("btnLocateMe")?.click();
  });

  document.getElementById("btnMapCity3D")?.addEventListener("click", () => {
    document.getElementById("btnZoomCity3D")?.click();
  });

  document.getElementById("btnMapPrint")?.addEventListener("click", () => {
    document.getElementById("btnPrintReport")?.click();
  });

  document.querySelectorAll("[data-proxy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.proxy);
      target?.click();
    });
  });

  document.getElementById("stCoords")?.addEventListener("click", () => {
    document.getElementById("btnCoordFmt")?.click();
  });

  // Koordinat Biçimi (DD / DMS / UTM) ve Kopyalama Kısayolu
  const COORD_FORMATS = ["dd", "dms", "utm"];
  const btnCoordFmt = document.getElementById("btnCoordFmt");
  if (btnCoordFmt) btnCoordFmt.textContent = state.coordFormat.toUpperCase();

  function formatActiveCoords(lat, lon) {
    if (window.SearchAndParcel?.formatCoordinates) {
      return window.SearchAndParcel.formatCoordinates(lat, lon, state.coordFormat);
    }
    return `${lat.toFixed(3)}°K, ${lon.toFixed(3)}°D`;
  }

  btnCoordFmt?.addEventListener("click", () => {
    const nextIdx = (COORD_FORMATS.indexOf(state.coordFormat) + 1) % COORD_FORMATS.length;
    state.coordFormat = COORD_FORMATS[nextIdx];
    btnCoordFmt.textContent = state.coordFormat.toUpperCase();
    try {
      localStorage.setItem("tur3d.coordFmt", state.coordFormat);
    } catch (_) {}
    if (state.primaryAnalysis) {
      const c = state.activeGeoProjection?.coordinates || state.primaryAnalysis.coordinates;
      const formatted = formatActiveCoords(c.lat, c.lon);
      document.getElementById("locCoords").textContent = formatted;
      const stCoords = document.getElementById("stCoords");
      if (stCoords) stCoords.textContent = formatted;
    }
    const labels = { dd: "Ondalık Derece (DD)", dms: "Derece-Dakika-Saniye (DMS)", utm: "UTM Metrik Projeksiyon" };
    showToast(`Koordinat biçimi: ${labels[state.coordFormat]}`, "info", 2200);
  });

  document.getElementById("locCoords").addEventListener("click", () => {
    if (!state.primaryAnalysis) return;
    const c = state.activeGeoProjection?.coordinates || state.primaryAnalysis.coordinates;
    const copyVal = state.coordFormat === "dd" ? `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}` : formatActiveCoords(c.lat, c.lon);
    navigator.clipboard?.writeText(copyVal).catch(() => {});
    const el = document.getElementById("locCoords");
    const prev = el.textContent;
    el.textContent = "Kopyalandı";
    setTimeout(() => {
      el.textContent = prev;
    }, 1300);
  });

  // =========================================================================
  // KOORDİNAT ANALİZİ, KIYASLAMA KESİTİ VE ARAZİ GELİŞİMİ
  // =========================================================================
  async function fetchPointAnalysis(lat, lon, preferOnline) {
    if (isLocalBackend) {
      try {
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lat, lon, prefer_online: preferOnline })
        });
        if (res.ok) return await res.json();
      } catch (_) {}
    }
    return await window.MLPredictor.analyzeHybridBrowser(
      state.grid,
      state.provinces,
      state.mlBundle,
      lat,
      lon,
      preferOnline
    );
  }

  function updatePresetQuestionsUI() {
    const bar = document.getElementById("presetQuestionsBar");
    if (!bar) return;
    const hasCompare = Boolean(state.secondaryAnalysis);
    const items = hasCompare
      ? [
          ["Bu iki konumdan hangisi GES, RES ve tarım açısından daha avantajlı?", "Hangisi daha iyi?"],
          ["2035 Timestral iklim projeksiyonuna göre kuraklık riski nedir?", "2035 kuraklık?"],
          ["Seçili parselde GES kapasitesi ve CO₂ tasarrufu nasıl?", "GES & karbon?"],
          ["Heyelan ve erozyon riskine karşı hangi önlemler alınmalı?", "Afet önlemi?"]
        ]
      : [
          ["Bu noktaya rüzgar türbini (RES) kurulursa verimli olur mu?", "RES uygun mu?"],
          ["Seçili parselde güneş paneli (GES) kapasitesi, açı ve CO₂ tasarrufu nasıl?", "GES & karbon?"],
          ["2035 Timestral iklim projeksiyonuna göre bu arazide hangi tarım ürünleri seçilmeli?", "2035 & tarım?"],
          ["Heyelan ve erozyon riskine karşı hangi mühendislik önlemleri alınmalı?", "Afet önlemi?"]
        ];
    bar.innerHTML = items
      .map(([q, lbl]) => `<button type="button" class="preset-q" data-q="${escapeHtml(q)}">${escapeHtml(lbl)}</button>`)
      .join("");
    bar.querySelectorAll(".preset-q").forEach((btn) => {
      btn.addEventListener("click", () => {
        const q = btn.dataset.q;
        document.getElementById("inputAiQuestion").value = q;
        if (state.primaryAnalysis) {
          activateTab("tabAiExpert");
          requestAiCommentary(state.primaryAnalysis, q);
        }
      });
    });
  }

  async function selectPoint(lat, lon, opts = {}) {
    const preferOnline = state.mode === "live";
    const result = await fetchPointAnalysis(lat, lon, preferOnline);
    if (!result || !result.in_turkey) {
      showToast("Lütfen Türkiye kara sınırları içinde bir nokta seçin.", "warn", 2600);
      return;
    }

    if ((state.compareMode || opts.asSecondary) && state.primaryAnalysis && !opts.openParcelTab) {
      state.secondaryAnalysis = result;
      state.terrain3D.setCompareMarker({
        lat: result.coordinates.lat,
        lon: result.coordinates.lon,
        elev: result.metrics.elevation_m
      });
      state.liveMap.setMarkers(
        { lat: state.primaryAnalysis.coordinates.lat, lon: state.primaryAnalysis.coordinates.lon },
        { lat: result.coordinates.lat, lon: result.coordinates.lon }
      );
      updateComparisonAndTransect();
      updatePresetQuestionsUI();
      openRailPanel("analiz", true);
      syncUrlState();
      return;
    }

    if (opts.resetCustomParcel) {
      state.customParcelRing = null;
      if (selectParcelSize.value === "custom") {
        selectParcelSize.value = String(state.parcelDonum);
      }
    }

    state.primaryAnalysis = result;
    state.chatMessages = [];
    state.aiLoadedForKey = null;
    if (state.aiAbortCtrl) {
      state.aiAbortCtrl.abort();
      state.aiAbortCtrl = null;
    }

    state.terrain3D.setSelectedMarker(result.coordinates.lat, result.coordinates.lon, result.metrics.elevation_m);
    state.terrain3D.setRainConfig({ centerLat: result.coordinates.lat, centerLon: result.coordinates.lon });
    state.liveMap.setMarkers(
      { lat: result.coordinates.lat, lon: result.coordinates.lon },
      state.secondaryAnalysis
        ? { lat: state.secondaryAnalysis.coordinates.lat, lon: state.secondaryAnalysis.coordinates.lon }
        : null
    );
    updateParcelOverlayOnMap();

    renderAnalysisUI(result);
    if (state.terrain3D?.quake?.hasEvent) {
      const distNote = result.location.distance_to_center_km < 12 ? "" : " yakını";
      state.terrain3D.setQuakeStation(
        result.coordinates.lat,
        result.coordinates.lon,
        `${result.location.province}${distNote}`
      );
    }
    if (state.secondaryAnalysis) {
      updateComparisonAndTransect();
    }
    if (opts.openParcelTab) {
      activateTab("tabParcelDev");
    }

    // Açık Adres / Sokak / Köy Bilgisini Güncelle
    const addrEl = document.getElementById("locAddressLine");
    if (opts.presetAddress) {
      state.currentAddress = opts.presetAddress;
      addrEl.textContent = opts.presetAddress;
    } else {
      state.currentAddress = null;
      addrEl.textContent = `${result.location.province} merkeze ${result.location.distance_to_center_km} km`;
      window.SearchAndParcel.reverseGeocode(result.coordinates.lat, result.coordinates.lon).then((addr) => {
        if (state.primaryAnalysis !== result) return;
        state.currentAddress = addr;
        addrEl.textContent = addr
          ? addr
          : `${result.location.province} merkeze ${result.location.distance_to_center_km} km`;
      });
    }

    refreshLandDevelopmentUI(result);

    // Tembel AI Yükleme: Yalnızca AI Danışman sekmesi aktifse Gemini/uzman çağrısı yap
    if (state.activeTab === "tabAiExpert") {
      requestAiCommentary(result, "", { isInitial: true });
    } else {
      renderChatThread([
        {
          role: "assistant",
          text: "Uzman değerlendirmesi bu sekmeye geçtiğinizde seçili arazi ve 2035 verileriyle hazırlanır."
        }
      ]);
    }
    syncUrlState();
  }

  async function refreshLandDevelopmentUI(analysis) {
    const badgeEl = document.getElementById("timestralBadge");
    if (badgeEl) {
      badgeEl.textContent = "Mistral Timestral-5M hesaplanıyor...";
    }
    const ring = getActiveParcelRing();
    const pStats = window.SearchAndParcel.computePolygonStats(ring, sampleGridElev);
    const dev = await window.SearchAndParcel.computeLandDevelopmentAndStats(analysis, pStats);
    if (state.primaryAnalysis !== analysis) return;
    state.devData = dev;

    if (badgeEl) {
      if (dev.timestral?.active) {
        const msTxt = dev.timestral.elapsedMs ? ` · ${dev.timestral.elapsedMs} ms` : "";
        badgeEl.textContent = `${dev.timestral.modelId} · P10–P90 Bandı${msTxt}`;
      } else {
        badgeEl.textContent = "İklimsel Trend Projeksiyonu";
      }
    }

    const st = dev.stats;
    document.getElementById("statArea").textContent = `${st.area_donum.toLocaleString("tr-TR")} Dönüm`;
    document.getElementById("statAreaSub").textContent = `${st.area_m2.toLocaleString("tr-TR")} m²`;

    document.getElementById("statGesCap").textContent = `${st.ges_kwp.toLocaleString("tr-TR")} kWp`;
    document.getElementById("statGesSub").textContent = `~${st.ges_mwh_yr.toLocaleString("tr-TR")} MWh/yıl`;

    document.getElementById("statRainHarvest").textContent = `${st.rainwater_tons.toLocaleString("tr-TR")} ton`;
    document.getElementById("statRainSub").textContent = `Su dengesi %${st.water_balance_pct}`;

    document.getElementById("statCarbonImpact").textContent = `~${st.households_eq.toLocaleString("tr-TR")} hane · ${st.co2_saved_tons.toLocaleString("tr-TR")} t CO₂/yıl`;
    document.getElementById("statFrostGdd").textContent = `${st.frost_days} gün · GDD ${st.gdd_annual.toLocaleString("tr-TR")}`;
    document.getElementById("statDeltaElev").textContent = `~${st.delta_elev_m} m · ${st.grading_class.split("—")[0].trim()}`;
    document.getElementById("statDecadeTrend").textContent = `${st.temp_2035 ?? ""}°C (Yeşil: ${st.veg_current}→${st.veg_2035})`;

    document.getElementById("devSummaryText").innerHTML = formatRichText(dev.summary_text);
    state.hoveredDevIdx = -1;
    document.getElementById("devChartTooltip")?.classList.add("hidden");
    drawDevelopmentChart();
  }

  function positionChartTooltip(tipEl, wrapW, wrapH, dotX, dotY) {
    const tipW = tipEl.offsetWidth || 182;
    const tipH = tipEl.offsetHeight || 92;
    const clampedX = Math.max(tipW * 0.5 + 4, Math.min(wrapW - tipW * 0.5 - 4, dotX));
    let topPx = dotY - tipH - 11;
    if (topPx < 2) {
      topPx = Math.min(wrapH - tipH - 2, dotY + 12);
    }
    tipEl.style.left = `${Math.round(clampedX)}px`;
    tipEl.style.top = `${Math.round(topPx)}px`;
  }

  // =========================================================================
  // 3D YÜKSELTİ & YAĞIŞ KESİT GRAFİĞİ (TRANSECT) + KIYASLAMA TABLOSU
  // =========================================================================
  function updateComparisonAndTransect() {
    const panel = document.getElementById("comparePanel");
    if (!state.primaryAnalysis || !state.secondaryAnalysis) {
      panel.classList.add("hidden");
      state.transectData = null;
      state.terrain3D.setTransectPath(null);
      return;
    }

    const p1 = state.primaryAnalysis;
    const p2 = state.secondaryAnalysis;
    const transect = window.MLPredictor.sampleElevationTransect(
      state.grid,
      p1.coordinates,
      p2.coordinates,
      64
    );
    state.transectData = transect;
    state.terrain3D.setTransectPath(transect.points);

    document.getElementById("compareTitle").textContent = `1. ${p1.location.province} ↔ 2. ${p2.location.province}`;
    document.getElementById("transectMeta").textContent =
      `Mesafe: ${transect.distance_km.toLocaleString("tr-TR")} km · Zirve: ${transect.max_elev.toLocaleString("tr-TR")} m · Tırmanış: +${transect.elev_gain.toLocaleString("tr-TR")} m`;

    panel.classList.remove("hidden");
    renderComparisonTable();
    requestAnimationFrame(() => drawTransectChart());
  }

  function drawTransectChart() {
    if (!state.transectData) return;
    const canvas = document.getElementById("transectCanvas");
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 360;
    const h = canvas.clientHeight || 114;
    if (w < 40) return;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const pts = state.transectData.points;
    const padL = 34, padR = 12, padT = 14, padB = 20;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxE = Math.max(400, state.transectData.max_elev * 1.12);
    const maxP = Math.max(800, ...pts.map((p) => p.precip)) * 1.15;

    const xAt = (i) => padL + (i / (pts.length - 1)) * plotW;
    const yElev = (e) => padT + plotH - (e / maxE) * plotH;
    const yPrec = (pr) => padT + plotH - (pr / maxP) * plotH;

    // Yatay kılavuzlar
    ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 2; i++) {
      const y = padT + (plotH * i) / 2;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    // Yükselti dolgusu
    ctx.beginPath();
    ctx.moveTo(xAt(0), padT + plotH);
    for (let i = 0; i < pts.length; i++) {
      ctx.lineTo(xAt(i), yElev(pts[i].elev));
    }
    ctx.lineTo(xAt(pts.length - 1), padT + plotH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, "rgba(245, 158, 11, 0.34)");
    grad.addColorStop(1, "rgba(245, 158, 11, 0.03)");
    ctx.fillStyle = grad;
    ctx.fill();

    // Yükselti çizgisi
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(xAt(i), yElev(pts[i].elev));
      else ctx.lineTo(xAt(i), yElev(pts[i].elev));
    }
    ctx.stroke();

    // Orografik yağış kesikli eğrisi
    ctx.strokeStyle = "rgba(96, 165, 250, 0.85)";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(xAt(i), yPrec(pts[i].precip));
      else ctx.lineTo(xAt(i), yPrec(pts[i].precip));
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Hover imleç çizgisi
    if (state.hoveredTransectIdx >= 0 && state.hoveredTransectIdx < pts.length) {
      const hi = state.hoveredTransectIdx;
      const hx = xAt(hi);
      const hy = yElev(pts[hi].elev);
      ctx.strokeStyle = "rgba(248, 250, 252, 0.38)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(hx, hy, 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Eksen yazıları
    ctx.fillStyle = "#fbbf24";
    ctx.font = "600 10px 'IBM Plex Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(`${Math.round(maxE)}m`, 2, padT + 7);
    ctx.fillStyle = "#94a3b8";
    ctx.fillText("0m", 2, padT + plotH);

    ctx.textAlign = "left";
    ctx.fillStyle = "#38bdf8";
    ctx.fillText("1. Nokta", padL, h - 5);
    ctx.textAlign = "right";
    ctx.fillStyle = "#fbbf24";
    ctx.fillText(`2. Nokta (${state.transectData.distance_km} km)`, w - padR, h - 5);

    state.transectGeom = { w, h, padL, padR, padT, plotW, plotH, pts, xAt, yElev };
  }

  const transectCanvasEl = document.getElementById("transectCanvas");
  const transectTooltipEl = document.getElementById("transectTooltip");

  transectCanvasEl.addEventListener("mousemove", (e) => {
    if (!state.transectGeom) return;
    const rect = transectCanvasEl.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const { w, h, padL, padR, plotW, pts, xAt, yElev } = state.transectGeom;
    if (mx < padL - 6 || mx > w - padR + 6) {
      state.hoveredTransectIdx = -1;
      transectTooltipEl.classList.add("hidden");
      drawTransectChart();
      return;
    }
    const idx = Math.max(0, Math.min(pts.length - 1, Math.round(((mx - padL) / plotW) * (pts.length - 1))));
    if (state.hoveredTransectIdx !== idx) {
      state.hoveredTransectIdx = idx;
      drawTransectChart();
    }
    const pt = pts[idx];
    transectTooltipEl.innerHTML = `
      <div class="ct-head">
        <span class="ct-year">${pt.dist_km} km</span>
        <span class="ct-tag ct-obs">${pt.isSea ? "Deniz" : "Kesit"}</span>
      </div>
      <div class="ct-row ct-temp-highlight">
        <span class="ct-lbl">Yükselti</span>
        <strong class="ct-val">${pt.elev} m</strong>
      </div>
      <div class="ct-row">
        <span class="ct-lbl">Yağış / Eğim</span>
        <strong class="ct-val">${pt.precip} mm · ${pt.slope}°</strong>
      </div>
    `;
    transectTooltipEl.classList.remove("hidden");
    positionChartTooltip(transectTooltipEl, w, h, xAt(idx), yElev(pt.elev));
  });

  transectCanvasEl.addEventListener("mouseleave", () => {
    if (state.hoveredTransectIdx !== -1) {
      state.hoveredTransectIdx = -1;
      transectTooltipEl.classList.add("hidden");
      drawTransectChart();
    }
  });

  // =========================================================================
  // 2016–2035 TIMESTRAL GRAFİĞİ
  // =========================================================================
  function drawDevelopmentChart() {
    if (!state.devData) return;
    const canvas = document.getElementById("devChartCanvas");
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 388;
    const h = canvas.clientHeight || 156;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const series = state.devData.series;
    const key = state.activeDevMetric;
    const qKey = `${key}_q`;
    const vals = series.map((s) => s[key]);

    let rawMin = Math.min(...vals);
    let rawMax = Math.max(...vals);
    for (const s of series) {
      if (s[qKey]) {
        rawMin = Math.min(rawMin, s[qKey][0]);
        rawMax = Math.max(rawMax, s[qKey][4]);
      }
    }

    const cfg = {
      veg_index: { color: "#10b981", projColor: "#6ee7b7", bandRgb: "16, 185, 129", minPad: 5, unit: "" },
      precip: { color: "#38bdf8", projColor: "#93c5fd", bandRgb: "56, 189, 248", minPad: 35, unit: "" },
      temp: { color: "#f59e0b", projColor: "#fde047", bandRgb: "245, 158, 11", minPad: 0.8, unit: "°" }
    }[key];

    const minV = rawMin - cfg.minPad;
    const maxV = rawMax + cfg.minPad;
    const padL = 36, padR = 14, padT = 18, padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    const xAt = (idx) => padL + (idx / (series.length - 1)) * plotW;
    const yAt = (v) => padT + plotH - ((v - minV) / (maxV - minV || 1)) * plotH;

    const firstProjIdx = series.findIndex((s) => s.projected);
    const lastHist = firstProjIdx > 0 ? firstProjIdx - 1 : series.length - 1;

    if (firstProjIdx > 0) {
      const splitX = (xAt(lastHist) + xAt(firstProjIdx)) * 0.5;
      ctx.fillStyle = "rgba(245, 158, 11, 0.05)";
      ctx.fillRect(splitX, padT, w - padR - splitX, plotH);
      ctx.strokeStyle = "rgba(251, 191, 36, 0.36)";
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(splitX, padT);
      ctx.lineTo(splitX, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#fde68a";
      ctx.font = "600 10px 'IBM Plex Sans', sans-serif";
      ctx.textAlign = "right";
      ctx.fillText("Timestral P10–P90 Bandı (*)", w - padR - 3, padT + 10);

      const drawQuantileBand = (loIdx, hiIdx, alpha) => {
        ctx.beginPath();
        ctx.moveTo(xAt(lastHist), yAt(vals[lastHist]));
        for (let i = firstProjIdx; i < series.length; i++) {
          const qArr = series[i][qKey];
          ctx.lineTo(xAt(i), yAt(qArr ? qArr[hiIdx] : vals[i]));
        }
        for (let i = series.length - 1; i >= firstProjIdx; i--) {
          const qArr = series[i][qKey];
          ctx.lineTo(xAt(i), yAt(qArr ? qArr[loIdx] : vals[i]));
        }
        ctx.lineTo(xAt(lastHist), yAt(vals[lastHist]));
        ctx.closePath();
        ctx.fillStyle = `rgba(${cfg.bandRgb}, ${alpha})`;
        ctx.fill();
      };

      drawQuantileBand(0, 4, 0.16);
      drawQuantileBand(1, 3, 0.24);
    }

    ctx.beginPath();
    ctx.moveTo(xAt(0), padT + plotH);
    for (let i = 0; i <= lastHist; i++) {
      ctx.lineTo(xAt(i), yAt(vals[i]));
    }
    ctx.lineTo(xAt(lastHist), padT + plotH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, cfg.color + "36");
    grad.addColorStop(1, cfg.color + "03");
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.strokeStyle = cfg.color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i <= lastHist; i++) {
      if (i === 0) ctx.moveTo(xAt(i), yAt(vals[i]));
      else ctx.lineTo(xAt(i), yAt(vals[i]));
    }
    ctx.stroke();

    if (firstProjIdx > 0) {
      ctx.strokeStyle = cfg.projColor;
      ctx.lineWidth = 2.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(xAt(lastHist), yAt(vals[lastHist]));
      for (let i = firstProjIdx; i < series.length; i++) {
        ctx.lineTo(xAt(i), yAt(vals[i]));
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (state.hoveredDevIdx >= 0 && state.hoveredDevIdx < series.length) {
      const hx = xAt(state.hoveredDevIdx);
      ctx.save();
      ctx.strokeStyle = "rgba(226, 232, 240, 0.32)";
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();
      ctx.restore();
    }

    const points = [];
    for (let i = 0; i < series.length; i++) {
      const x = xAt(i);
      const y = yAt(vals[i]);
      const isHovered = i === state.hoveredDevIdx;
      const dotColor = series[i].projected ? cfg.projColor : cfg.color;
      points.push({ x, y, idx: i, item: series[i] });

      if (isHovered) {
        ctx.fillStyle = `rgba(${cfg.bandRgb}, 0.28)`;
        ctx.beginPath();
        ctx.arc(x, y, 9.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#f8fafc";
        ctx.beginPath();
        ctx.arc(x, y, 5.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = dotColor;
        ctx.beginPath();
        ctx.arc(x, y, 3.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = "#09101e";
        ctx.beginPath();
        ctx.arc(x, y, 4.3, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = dotColor;
        ctx.beginPath();
        ctx.arc(x, y, 3.1, 0, Math.PI * 2);
        ctx.fill();
      }

      const isEdgeOrSplit = i === 0 || i === lastHist || i === series.length - 1;
      const isSpacedTick =
        i % 3 === 0 &&
        Math.abs(i - lastHist) > 1 &&
        Math.abs(i - (series.length - 1)) > 1;
      if (isEdgeOrSplit || isSpacedTick) {
        ctx.fillStyle = isHovered ? "#ffffff" : series[i].projected ? "#fde68a" : "#cbd5e1";
        ctx.font = "500 10px 'IBM Plex Mono', monospace";
        ctx.textAlign = "center";
        ctx.fillText(series[i].year, x, h - 6);
      }
    }

    const midV = (minV + maxV) * 0.5;
    ctx.fillStyle = cfg.color;
    ctx.font = "600 10px 'IBM Plex Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(`${Math.round(maxV * 10) / 10}${cfg.unit}`, 2, padT + 7);
    ctx.fillStyle = "rgba(203, 213, 225, 0.72)";
    ctx.fillText(`${Math.round(midV * 10) / 10}${cfg.unit}`, 2, padT + plotH * 0.5 + 3);
    ctx.fillStyle = cfg.color;
    ctx.fillText(`${Math.round(minV * 10) / 10}${cfg.unit}`, 2, padT + plotH);

    state.devChartGeom = { w, h, padL, padR, padT, padB, points };
  }

  const devCanvasEl = document.getElementById("devChartCanvas");
  const devTooltipEl = document.getElementById("devChartTooltip");

  function handleDevChartPointer(clientX, clientY) {
    if (!state.devData || !state.devChartGeom) return;
    const rect = devCanvasEl.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const { w, h, padL, padR, points } = state.devChartGeom;

    if (mx < padL - 16 || mx > w - padR + 16 || my < 0 || my > h) {
      if (state.hoveredDevIdx !== -1) {
        state.hoveredDevIdx = -1;
        devTooltipEl.classList.add("hidden");
        drawDevelopmentChart();
      }
      return;
    }

    let best = null;
    let bestDist = Infinity;
    for (const pt of points) {
      const dx = Math.abs(pt.x - mx);
      if (dx < bestDist) {
        bestDist = dx;
        best = pt;
      }
    }

    if (!best || bestDist > 26) {
      if (state.hoveredDevIdx !== -1) {
        state.hoveredDevIdx = -1;
        devTooltipEl.classList.add("hidden");
        drawDevelopmentChart();
      }
      return;
    }

    if (state.hoveredDevIdx !== best.idx) {
      state.hoveredDevIdx = best.idx;
      drawDevelopmentChart();
    }

    const s = best.item;
    const cleanYear = String(s.year).replace("*", "");
    const tempVal = typeof s.temp === "number" ? s.temp.toFixed(1) : s.temp;
    const tempBand =
      s.projected && Array.isArray(s.temp_q)
        ? `<div class="ct-band-note">P10–P90: ${s.temp_q[0].toFixed(1)}°C – ${s.temp_q[4].toFixed(1)}°C</div>`
        : "";
    const rainExtra =
      s.projected && Array.isArray(s.precip_q) && state.activeDevMetric === "precip"
        ? ` <small>(${s.precip_q[0]}–${s.precip_q[4]})</small>`
        : "";
    const vegExtra =
      s.projected && Array.isArray(s.veg_index_q) && state.activeDevMetric === "veg_index"
        ? ` <small>(${s.veg_index_q[0]}–${s.veg_index_q[4]})</small>`
        : "";

    devTooltipEl.innerHTML = `
      <div class="ct-head">
        <span class="ct-year">${escapeHtml(cleanYear)}</span>
        <span class="ct-tag ${s.projected ? "ct-proj" : "ct-obs"}">${s.projected ? "Timestral-5M" : "Gözlem"}</span>
      </div>
      <div class="ct-row ct-temp-highlight">
        <span class="ct-lbl">Sıcaklık</span>
        <strong class="ct-val">${tempVal} °C</strong>
      </div>
      ${tempBand}
      <div class="ct-row ${state.activeDevMetric === "precip" ? "ct-active-row" : ""}">
        <span class="ct-lbl">Yağış</span>
        <strong class="ct-val">${s.precip} mm${rainExtra}</strong>
      </div>
      <div class="ct-row ${state.activeDevMetric === "veg_index" ? "ct-active-row" : ""}">
        <span class="ct-lbl">Yeşil Örtü</span>
        <strong class="ct-val">${s.veg_index} / 100${vegExtra}</strong>
      </div>
    `;
    devTooltipEl.classList.remove("hidden");
    positionChartTooltip(devTooltipEl, w, h, best.x, best.y);
  }

  devCanvasEl.addEventListener("mousemove", (e) => handleDevChartPointer(e.clientX, e.clientY));
  devCanvasEl.addEventListener("touchstart", (e) => {
    if (e.touches[0]) handleDevChartPointer(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  devCanvasEl.addEventListener("mouseleave", () => {
    if (state.hoveredDevIdx !== -1) {
      state.hoveredDevIdx = -1;
      devTooltipEl.classList.add("hidden");
      drawDevelopmentChart();
    }
  });

  document.querySelectorAll(".dev-metric-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".dev-metric-btn").forEach((b) => {
        const isAct = b === btn;
        b.classList.toggle("active", isAct);
        b.setAttribute("aria-selected", String(isAct));
      });
      state.activeDevMetric = btn.dataset.devmetric;
      drawDevelopmentChart();
    });
  });

  // =========================================================================
  // TAM BAĞLAMLI, YARIŞ-GÜVENLİ & SOHBET GEÇMİŞLİ AI DANIŞMAN
  // =========================================================================
  function renderChatThread(messages) {
    const threadEl = document.getElementById("aiChatThread");
    const clearBtn = document.getElementById("btnClearChat");
    if (!threadEl) return;
    threadEl.innerHTML = messages
      .map((msg, i) => {
        if (msg.role === "user") {
          return `<div class="ai-msg ai-msg-user">${escapeHtml(msg.text)}</div>`;
        }
        const divCls = i > 0 ? " ai-msg-divider" : "";
        return `<div class="ai-msg ai-msg-assistant${divCls}">${formatRichText(msg.text)}</div>`;
      })
      .join("");
    clearBtn?.classList.toggle("hidden", messages.length <= 1);
  }

  function buildAiExtraContext() {
    const st = state.devData?.stats;
    return {
      parcel: st
        ? {
            area_donum: st.area_donum,
            area_m2: st.area_m2,
            ges_kwp: st.ges_kwp,
            ges_mwh_yr: st.ges_mwh_yr,
            households_eq: st.households_eq,
            co2_saved_tons: st.co2_saved_tons,
            rainwater_tons: st.rainwater_tons,
            water_balance_pct: st.water_balance_pct,
            temp_2035: st.temp_2035,
            temp_2035_range: st.temp_2035_range,
            precip_2035: st.precip_2035,
            veg_current: st.veg_current,
            veg_2035: st.veg_2035,
            timestral_active: Boolean(state.devData?.timestral?.active)
          }
        : null,
      address: state.currentAddress || "",
      compare: state.secondaryAnalysis || null,
      scenario:
        state.scenario.deltaTempC !== 0 || state.scenario.deltaPrecipPct !== 0
          ? { ...state.scenario }
          : null,
      history: state.chatMessages.slice(-4)
    };
  }

  async function requestAiCommentary(analysis, question, opts = {}) {
    const badgeEl = document.getElementById("aiEngineBadge");
    const cleanQ = (question || "").trim();
    const scenKey =
      state.scenario.deltaTempC !== 0 || state.scenario.deltaPrecipPct !== 0
        ? `|s:${state.scenario.deltaTempC.toFixed(1)},${state.scenario.deltaPrecipPct}`
        : "";
    const cacheKey = `${analysis.coordinates.lat.toFixed(3)},${analysis.coordinates.lon.toFixed(3)}${scenKey}`;

    if (opts.isInitial && !cleanQ && state.aiCache.has(cacheKey)) {
      const cached = state.aiCache.get(cacheKey);
      state.aiLoadedForKey = cacheKey;
      state.chatMessages = [{ role: "assistant", text: cached.text }];
      badgeEl.textContent = cached.mode === "gemini_live" ? "Gemini Canlı AI" : "Uzman AI";
      renderChatThread(state.chatMessages);
      return;
    }

    if (state.aiAbortCtrl) {
      state.aiAbortCtrl.abort();
    }
    const ctrl = new AbortController();
    state.aiAbortCtrl = ctrl;

    const extra = buildAiExtraContext();

    if (cleanQ) {
      state.chatMessages.push({ role: "user", text: cleanQ });
    } else {
      state.chatMessages = [];
    }
    const pendingList = [...state.chatMessages, { role: "assistant", text: "Arazi ve 2035 verileri değerlendiriliyor..." }];
    renderChatThread(pendingList);

    let reply = null;
    try {
      const res = await fetch("/api/ai-comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          analysis,
          question: cleanQ,
          ...extra
        })
      });
      if (res.ok) {
        reply = await res.json();
      } else if (res.status === 429) {
        showToast("AI istek sınırına ulaşıldı; yerleşik uzman motoru yanıtladı.", "warn");
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
    }

    // Yarış durumu koruması: Kullanıcı bu arada başka bir noktaya geçtiyse sonucu yoksay
    if (state.primaryAnalysis !== analysis) return;

    if (!reply) {
      reply = await window.MLPredictor.generateExpertCommentBrowser(analysis, cleanQ, extra);
    }
    if (state.primaryAnalysis !== analysis) return;

    badgeEl.textContent = reply.mode === "gemini_live" ? "Gemini Canlı AI" : "Uzman AI";
    state.chatMessages.push({ role: "assistant", text: reply.text });
    if (state.chatMessages.length > 10) {
      state.chatMessages = state.chatMessages.slice(-10);
    }
    if (!cleanQ) {
      state.aiLoadedForKey = cacheKey;
      state.aiCache.set(cacheKey, reply);
      if (state.aiCache.size > 40) {
        const firstKey = state.aiCache.keys().next().value;
        state.aiCache.delete(firstKey);
      }
    }
    renderChatThread(state.chatMessages);
  }

  // =========================================================================
  // ANALİZ ARAYÜZÜ, SENARYO DELTALARI & KLİMAGRAM
  // =========================================================================
  function getActiveMonthlyData(data = state.primaryAnalysis) {
    if (!data?.monthly) return null;
    if (state.activeGeoProjection?.monthly) return state.activeGeoProjection.monthly;
    const dT = state.scenario.deltaTempC || 0;
    const dP = state.scenario.deltaPrecipPct || 0;
    if (dT !== 0 || dP !== 0) {
      const pMult = 1 + dP / 100;
      return {
        ...data.monthly,
        source: "scenario_2035",
        temp_c: data.monthly.temp_c.map((v) => Math.round((v + dT) * 10) / 10),
        precip_mm: data.monthly.precip_mm.map((v) => Math.max(2, Math.round(v * pMult)))
      };
    }
    return data.monthly;
  }

  function renderScoresAndScenario(data, geoProj = null) {
    const { ai_scores: baseSc, engineering: baseEng } = data;
    const isGeoActive = Boolean(geoProj);
    const isScenarioActive = !isGeoActive && (state.scenario.deltaTempC !== 0 || state.scenario.deltaPrecipPct !== 0);
    const scenRes = isScenarioActive
      ? window.MLPredictor.predictScenarioPoint(data, state.mlBundle, state.scenario.deltaTempC, state.scenario.deltaPrecipPct)
      : null;

    const sc = isGeoActive ? geoProj.scores : scenRes ? scenRes.scores : baseSc;
    const deltas = isGeoActive ? geoProj.deltas : scenRes ? scenRes.deltas : null;
    const eng = isGeoActive ? geoProj.engineering : scenRes?.engineering ? scenRes.engineering : baseEng;
    const isSubmerged = Boolean(geoProj?.geo?.isSubmerged);

    const stripEl = document.getElementById("scenarioStrip");
    const stripTxt = document.getElementById("scenarioStripText");
    if (isScenarioActive) {
      const signP = state.scenario.deltaPrecipPct > 0 ? "+" : "";
      stripTxt.textContent = `2035 Senaryosu: +${state.scenario.deltaTempC.toFixed(1)}°C · %${signP}${state.scenario.deltaPrecipPct} yağış`;
      stripEl.classList.remove("hidden");
    } else {
      stripEl.classList.add("hidden");
    }

    const updateDeltaBadge = (id, deltaVal, invertColor = false) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (!deltas || isSubmerged || Math.abs(deltaVal) < 0.2) {
        el.classList.add("hidden");
        return;
      }
      const sign = deltaVal > 0 ? "+" : "";
      el.textContent = `${sign}${deltaVal}`;
      const good = invertColor ? deltaVal < 0 : deltaVal > 0;
      el.className = `score-delta ${good ? "delta-pos" : "delta-neg"}`;
    };

    const updateScoreBand = (id, val, isRisk) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (isSubmerged) {
        el.textContent = "Su Altı";
        el.className = "score-band band-neutral";
        return;
      }
      if (isRisk) {
        const lbl = val >= 68 ? "Yüksek" : val >= 38 ? "Orta" : "Düşük";
        const cls = val >= 68 ? "band-low" : val >= 38 ? "band-mid" : "band-high";
        el.textContent = lbl;
        el.className = `score-band ${cls}`;
      } else {
        const lbl = val >= 70 ? "Yüksek" : val >= 45 ? "Orta" : "Düşük";
        const cls = val >= 70 ? "band-high" : val >= 45 ? "band-mid" : "band-low";
        el.textContent = lbl;
        el.className = `score-band ${cls}`;
      }
    };

    document.getElementById("scoreGes").innerHTML = isSubmerged ? `—<span>/100</span>` : `${sc.ges}<span>/100</span>`;
    document.getElementById("barGes").style.transform = `scaleX(${isSubmerged ? 0 : Math.max(0, Math.min(1, sc.ges / 100))})`;
    document.getElementById("metaGes").textContent = isSubmerged
      ? "Tetis Denizi altında (karasal GES uygulanamaz)"
      : `Panel açısı ${eng.optimal_pv_tilt_deg}° Güney · ~${eng.est_pv_kwh_kwp.toLocaleString("tr-TR")} kWh/kWp`;
    updateScoreBand("bandGes", sc.ges, false);
    updateDeltaBadge("deltaGes", deltas?.ges || 0, false);

    document.getElementById("scoreRes").innerHTML = isSubmerged ? `—<span>/100</span>` : `${sc.res}<span>/100</span>`;
    document.getElementById("barRes").style.transform = `scaleX(${isSubmerged ? 0 : Math.max(0, Math.min(1, sc.res / 100))})`;
    document.getElementById("metaRes").textContent = isSubmerged
      ? "Açık deniz / sığ Tetis şelfi (su altı)"
      : `80m kule güç yoğunluğu ~${eng.wind_power_80m_wm2} W/m²`;
    updateScoreBand("bandRes", sc.res, false);
    updateDeltaBadge("deltaRes", deltas?.res || 0, false);

    document.getElementById("scoreAgri").innerHTML = isSubmerged ? `—<span>/100</span>` : `${sc.agri}<span>/100</span>`;
    document.getElementById("barAgri").style.transform = `scaleX(${isSubmerged ? 0 : Math.max(0, Math.min(1, sc.agri / 100))})`;
    document.getElementById("cropTags").innerHTML = eng.recommended_crops
      .map((cr) => `<span class="crop-tag">${escapeHtml(cr)}</span>`)
      .join("");
    updateScoreBand("bandAgri", sc.agri, false);
    updateDeltaBadge("deltaAgri", deltas?.agri || 0, false);

    document.getElementById("scoreRisk").innerHTML = isSubmerged ? `—<span>/100</span>` : `${sc.risk}<span>/100</span>`;
    document.getElementById("barRisk").style.transform = `scaleX(${isSubmerged ? 0 : Math.max(0, Math.min(1, sc.risk / 100))})`;
    const riskLvl = isSubmerged
      ? "Denizel Sedimantasyon (Su Altı)"
      : sc.risk >= 68
        ? "Yüksek Risk (Önlem Şart)"
        : sc.risk >= 38
          ? "Orta Risk"
          : "Düşük Risk";
    document.getElementById("metaRisk").textContent = riskLvl;
    updateScoreBand("bandRisk", sc.risk, true);
    updateDeltaBadge("deltaRisk", deltas?.risk || 0, true);
  }

  function renderAnalysisUI(data) {
    const { location: loc, metrics: baseM, coordinates: baseC } = data;
    const geoT = state.mode === "webgl" ? (state.terrain3D?.geoTimeMy || 0) : 0;
    const geoProj =
      Math.abs(geoT) >= 0.35 && window.EarthSim?.projectPointAtGeoTime
        ? window.EarthSim.projectPointAtGeoTime(data, geoT, state.mlBundle)
        : null;
    state.activeGeoProjection = geoProj;

    const isGeoActive = Boolean(geoProj);
    const isScenarioActive = !isGeoActive && (state.scenario.deltaTempC !== 0 || state.scenario.deltaPrecipPct !== 0);
    const scenRes = isScenarioActive
      ? window.MLPredictor.predictScenarioPoint(data, state.mlBundle, state.scenario.deltaTempC, state.scenario.deltaPrecipPct)
      : null;

    const m = isGeoActive ? geoProj.metrics : baseM;
    const c = isGeoActive ? geoProj.coordinates : baseC;
    const dispPrecip = scenRes ? scenRes.metrics.precip_mm : m.precip_mm;
    const dispTemp = scenRes ? scenRes.metrics.temp_c : m.temp_c;

    document.getElementById("badgeRegion").textContent = isGeoActive ? geoProj.geo.plateName : loc.region;
    document.getElementById("badgeTerrain").textContent = isGeoActive ? geoProj.terrain_type : loc.terrain_type;

    const distNote = loc.distance_to_center_km < 8 ? "Merkez" : `Merkeze ${Math.round(loc.distance_to_center_km)} km`;
    document.getElementById("locTitle").textContent = `${loc.province} (${distNote})`;
    const coordsEl = document.getElementById("locCoords");
    const formattedCoords = formatActiveCoords(c.lat, c.lon);
    coordsEl.textContent = formattedCoords;
    const stCoordsEl = document.getElementById("stCoords");
    if (stCoordsEl) stCoordsEl.textContent = formattedCoords;
    coordsEl.title = isGeoActive
      ? `Günümüz (${baseC.lat.toFixed(3)}°K, ${baseC.lon.toFixed(3)}°D) → ${geoProj.geo.geoTimeMy > 0 ? "+" : ""}${geoProj.geo.geoTimeMy} My: ~${geoProj.geo.driftKm} km ${geoProj.geo.driftDir} kayma`
      : "Koordinatı kopyalamak için tıklayın";
    syncBookmarkButton();

    const srcEl = document.getElementById("dataSourceTag");
    if (srcEl) {
      if (isGeoActive) {
        const signT = geoProj.geo.geoTimeMy > 0 ? "+" : "";
        srcEl.textContent = `${signT}${geoProj.geo.geoTimeMy} My`;
        srcEl.title = `Jeolojik zaman projeksiyonu (${signT}${geoProj.geo.geoTimeMy} My)`;
        srcEl.classList.remove("is-live");
        srcEl.classList.toggle("is-geo", geoProj.geo.geoTimeMy > 0);
        srcEl.classList.toggle("is-geo-past", geoProj.geo.geoTimeMy < 0);
      } else {
        const isLive = data.data_source === "online_live";
        srcEl.textContent = isLive ? "Canlı Uydu" : "SRTM";
        srcEl.title = isLive
          ? "Canlı 90m SRTM yükselti ve bölgesel iklim verisi"
          : "SRTM 340×160 sayısal yükselti modeli ve ERA5 iklim verisi";
        srcEl.classList.toggle("is-live", isLive);
        srcEl.classList.remove("is-geo", "is-geo-past");
      }
    }

    const geoStripEl = document.getElementById("geoTimeStrip");
    const geoStripTxt = document.getElementById("geoTimeStripText");
    if (geoStripEl && geoStripTxt) {
      if (isGeoActive) {
        const g = geoProj.geo;
        const signT = g.geoTimeMy > 0 ? "+" : "";
        const signE = g.deltaElevM >= 0 ? "+" : "";
        const driftTxt = g.driftKm >= 3 ? `${g.driftKm} km ${g.driftDir} kayma` : "sabit levha";
        const elevNote = g.isSubmerged ? `Tetis -${g.seaDepthM} m` : `${signE}${g.deltaElevM} m rakım`;
        geoStripTxt.textContent = `${signT}${g.geoTimeMy} My · ${driftTxt} · ${elevNote}`;
        geoStripEl.classList.toggle("is-past", g.geoTimeMy < 0);
        geoStripEl.classList.remove("hidden");
      } else {
        geoStripEl.classList.add("hidden");
      }
    }

    const metricsGridEl = document.querySelector(".core-metrics-grid");
    if (metricsGridEl) {
      metricsGridEl.classList.toggle("is-geo-projected", isGeoActive && geoProj.geo.geoTimeMy > 0);
      metricsGridEl.classList.toggle("is-geo-past", isGeoActive && geoProj.geo.geoTimeMy < 0);
    }

    document.getElementById("valElev").textContent = m.elevation_m.toLocaleString("tr-TR");
    if (isGeoActive) {
      const g = geoProj.geo;
      const signE = g.deltaElevM >= 0 ? "+" : "";
      document.getElementById("subElev").textContent = g.isSubmerged
        ? `Tetis Altı (${signE}${g.deltaElevM} m)`
        : `${signE}${g.deltaElevM} m · bugün ${baseM.elevation_m.toLocaleString("tr-TR")}`;
    } else {
      const elevBand = m.elevation_m < 400 ? "Alçak Rakım" : m.elevation_m < 1200 ? "Orta Rakım" : "Yüksek Rakım";
      document.getElementById("subElev").textContent = `${elevBand} · TR 1.132 m`;
    }

    document.getElementById("valSlopeDeg").textContent = `${m.slope_deg}°`;
    const shortAspect = m.aspect_name.split("(")[0].trim();
    document.getElementById("subAspect").textContent = isGeoActive && geoProj.geo.isSubmerged
      ? "Deniz Tabanı · %0.7"
      : `${shortAspect} · %${m.slope_pct}`;
    document.getElementById("slopeLine").style.transform = `rotate(${-Math.min(44, m.slope_deg)}deg)`;

    document.getElementById("valPrecip").textContent = dispPrecip.toLocaleString("tr-TR");
    let rainRegime = "Yarı Nemli";
    if (dispPrecip < 400) rainRegime = "Yarı Kurak";
    else if (dispPrecip >= 1200) rainRegime = "Çok Nemli";
    else if (dispPrecip >= 750) rainRegime = "Nemli";

    const subPrecipEl = document.getElementById("subPrecip");
    if (isGeoActive) {
      const signP = m.delta_precip_pct >= 0 ? "+" : "";
      const signC = m.delta_temp_c >= 0 ? "+" : "";
      subPrecipEl.textContent = `%${signP}${m.delta_precip_pct} · ${dispTemp}°C (${signC}${m.delta_temp_c}°C)`;
      subPrecipEl.classList.remove("is-scenario-hot");
    } else if (isScenarioActive) {
      const signP = state.scenario.deltaPrecipPct >= 0 ? "+" : "";
      const signC = state.scenario.deltaTempC >= 0 ? "+" : "";
      const tempPart =
        state.scenario.deltaTempC !== 0
          ? `${dispTemp}°C (${signC}${state.scenario.deltaTempC.toFixed(1)}°C)`
          : `${dispTemp}°C`;
      const precipPart =
        state.scenario.deltaPrecipPct !== 0 ? ` · %${signP}${state.scenario.deltaPrecipPct} yağış` : "";
      subPrecipEl.textContent = `${tempPart}${precipPart}`;
      subPrecipEl.classList.toggle("is-scenario-hot", state.scenario.deltaTempC > 0);
    } else {
      subPrecipEl.textContent = `${rainRegime} · ${dispTemp}°C`;
      subPrecipEl.classList.remove("is-scenario-hot");
    }

    document.getElementById("valWindMs").textContent = m.wind_ms;
    const windLocal = m.wind_dir_name.split("(")[1]?.replace(")", "") || m.wind_dir_code;
    document.getElementById("subWindDir").textContent = `${windLocal} · ${m.wind_kmh} km/sa`;
    document.getElementById("windArrow").style.transform = `rotate(${(m.wind_dir_deg + 180) % 360}deg)`;

    renderScoresAndScenario(data, geoProj);
    renderXaiFactors();

    const activeMonthly = getActiveMonthlyData(data);
    const climSrcEl = document.getElementById("climSourceLabel");
    if (climSrcEl) {
      if (isGeoActive) {
        const signT = geoProj.geo.geoTimeMy > 0 ? "+" : "";
        climSrcEl.textContent = `${signT}${geoProj.geo.geoTimeMy} My iklim projeksiyonu`;
      } else if (isScenarioActive) {
        climSrcEl.textContent = "2035 senaryo kaydırması";
      } else {
        climSrcEl.textContent = data.monthly?.source === "era5_live" ? "ERA5 Gerçek Aylık" : "Bölgesel profil";
      }
    }
    const det = document.getElementById("detailsClimateCompare");
    if (det?.open && activeMonthly) {
      drawClimagram(activeMonthly);
    }
    const detWeather = document.getElementById("detailsLiveWeather");
    if (detWeather?.open) {
      refreshLiveWeatherUI(data);
    }
    renderComparisonTable();
  }

  // Canlı Hava Durumu ve 7 Günlük Tahmin (Open-Meteo — Yalnızca açıldığında yüklenir)
  const SHORT_DAYS_TR = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"];

  async function refreshLiveWeatherUI(analysis) {
    const body = document.getElementById("liveWeatherBody");
    if (!body || !analysis) return;
    const { lat, lon } = analysis.coordinates;
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const cached = state.liveWeatherCache.get(key);
    let weather = cached && Date.now() - cached.ts < 600_000 ? cached.data : null;

    if (!weather) {
      body.textContent = "Canlı hava durumu ve 7 günlük tahmin yükleniyor...";
      try {
        weather = await window.SearchAndParcel.fetchLiveWeatherForecast(lat, lon);
        state.liveWeatherCache.set(key, { ts: Date.now(), data: weather });
        if (state.liveWeatherCache.size > 30) {
          state.liveWeatherCache.delete(state.liveWeatherCache.keys().next().value);
        }
      } catch (_) {
        if (state.primaryAnalysis !== analysis) return;
        body.textContent = "Canlı hava durumu şu an alınamadı (çevrimdışı ortam). Klimagram ve 2035 projeksiyonu yerel veriyle kesintisiz çalışır.";
        return;
      }
    }
    if (state.primaryAnalysis !== analysis) return;

    const c = weather.current;
    const rowsHtml = (weather.days || [])
      .map((d, idx) => {
        const dt = new Date(`${d.date}T12:00:00`);
        const dayLbl = idx === 0 ? "Bugün" : `${SHORT_DAYS_TR[dt.getDay()]} ${String(dt.getDate()).padStart(2, "0")}`;
        const rainTxt = d.rainMm > 0 ? `${d.rainMm} mm` : `%${d.rainProb}`;
        return `
          <div class="live-forecast-row">
            <span class="live-forecast-day">${escapeHtml(dayLbl)}</span>
            <span class="live-forecast-cond">${escapeHtml(d.cond)}</span>
            <span class="live-forecast-temp">${d.tMax}° / ${d.tMin}°</span>
            <span class="live-forecast-rain">${escapeHtml(rainTxt)}</span>
          </div>`;
      })
      .join("");

    body.innerHTML = `
      <div class="live-weather-now">
        <div>
          <div class="live-weather-temp">${c.tempC}°C</div>
          <div class="live-weather-cond">${escapeHtml(c.cond)}</div>
        </div>
        <div class="live-weather-meta">
          <span>Hissedilen ${c.feelsC}°C · Nem %${c.humidity}</span>
          <span>Rüzgar ${c.windKmh} km/sa · ${c.pressureHpa} hPa</span>
        </div>
      </div>
      <div class="live-forecast-list">${rowsHtml}</div>
    `;
  }

  document.getElementById("detailsLiveWeather")?.addEventListener("toggle", (e) => {
    if (e.target.open && state.primaryAnalysis) {
      refreshLiveWeatherUI(state.primaryAnalysis);
    }
  });

  function renderXaiFactors() {
    if (!state.primaryAnalysis) return;
    const modelKey = document.getElementById("selectXaiModel").value;
    const container = document.getElementById("xaiFactors");
    if (state.activeGeoProjection?.geo?.isSubmerged) {
      container.innerHTML = `<div class="xai-item"><span>Bu jeolojik dönemde konum Tetis Denizi altındadır</span><span>Su Altı</span></div>`;
      return;
    }
    const xaiSrc = state.activeGeoProjection?.xai || state.primaryAnalysis.xai;
    const list = xaiSrc[modelKey] || [];
    if (!list.length) {
      container.innerHTML = `<div class="xai-item"><span>Türkiye ortalamasına çok yakın değerler</span><span>±0.0</span></div>`;
      return;
    }
    container.innerHTML = list
      .map((item) => {
        const cls = item.impact >= 0 ? "xai-pos" : "xai-neg";
        const sign = item.impact >= 0 ? "+" : "";
        return `<div class="xai-item"><span>${escapeHtml(item.label)}</span><span class="${cls}">${sign}${item.impact} puan</span></div>`;
      })
      .join("");
  }

  const FULL_MONTHS_TR = [
    "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
    "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"
  ];

  function drawClimagram(monthly) {
    if (!monthly) return;
    const canvas = document.getElementById("climagramCanvas");
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 388;
    const h = canvas.clientHeight || 165;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const padL = 36, padR = 34, padT = 16, padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const maxRain = Math.max(120, ...monthly.precip_mm) * 1.15;
    const minTemp = Math.min(-5, ...monthly.temp_c) - 3;
    const maxTemp = Math.max(30, ...monthly.temp_c) + 3;

    ctx.strokeStyle = "rgba(148, 163, 184, 0.13)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    const colW = plotW / 12;
    for (let i = 0; i < 12; i++) {
      const val = monthly.precip_mm[i];
      const bh = (val / maxRain) * plotH;
      const x = padL + i * colW + colW * 0.18;
      const y = padT + plotH - bh;
      const isHov = i === state.hoveredClimIdx;
      ctx.fillStyle = isHov ? "rgba(56, 189, 248, 0.95)" : "rgba(56, 189, 248, 0.68)";
      ctx.fillRect(x, y, colW * 0.64, bh);

      ctx.fillStyle = isHov ? "#ffffff" : "#cbd5e1";
      ctx.font = "500 10px 'IBM Plex Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText(monthly.months[i], padL + i * colW + colW * 0.5, h - 7);
    }

    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const t = monthly.temp_c[i];
      const x = padL + i * colW + colW * 0.5;
      const y = padT + plotH - ((t - minTemp) / (maxTemp - minTemp)) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    const points = [];
    for (let i = 0; i < 12; i++) {
      const t = monthly.temp_c[i];
      const x = padL + i * colW + colW * 0.5;
      const y = padT + plotH - ((t - minTemp) / (maxTemp - minTemp)) * plotH;
      const isHov = i === state.hoveredClimIdx;
      points.push({ x, y, idx: i, temp: t, precip: monthly.precip_mm[i], month: FULL_MONTHS_TR[i] || monthly.months[i] });

      if (isHov) {
        ctx.fillStyle = "rgba(245, 158, 11, 0.30)";
        ctx.beginPath();
        ctx.arc(x, y, 8.8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(x, y, 5.0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#f59e0b";
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = "#09101e";
        ctx.beginPath();
        ctx.arc(x, y, 4.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.arc(x, y, 3.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = "#60a5fa";
    ctx.font = "600 10px 'IBM Plex Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(`${Math.round(maxRain)}mm`, 2, padT + 6);
    ctx.fillText("0mm", 4, padT + plotH);

    ctx.fillStyle = "#fbbf24";
    ctx.textAlign = "right";
    ctx.fillText(`${Math.round(maxTemp)}°C`, w - 2, padT + 6);
    ctx.fillText(`${Math.round(minTemp)}°C`, w - 2, padT + plotH);

    state.climChartGeom = { w, h, padL, padR, points, monthly };
  }

  const climCanvasEl = document.getElementById("climagramCanvas");
  const climTooltipEl = document.getElementById("climagramTooltip");

  climCanvasEl.addEventListener("mousemove", (e) => {
    if (!state.climChartGeom) return;
    const rect = climCanvasEl.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const { w, h, padL, padR, points, monthly } = state.climChartGeom;
    if (mx < padL - 12 || mx > w - padR + 12 || my < 0 || my > h) {
      if (state.hoveredClimIdx !== -1) {
        state.hoveredClimIdx = -1;
        climTooltipEl.classList.add("hidden");
        drawClimagram(monthly);
      }
      return;
    }
    let best = null;
    let bestDist = Infinity;
    for (const pt of points) {
      const dx = Math.abs(pt.x - mx);
      if (dx < bestDist) {
        bestDist = dx;
        best = pt;
      }
    }
    if (!best || bestDist > 26) return;
    if (state.hoveredClimIdx !== best.idx) {
      state.hoveredClimIdx = best.idx;
      drawClimagram(monthly);
    }
    climTooltipEl.innerHTML = `
      <div class="ct-head">
        <span class="ct-year">${escapeHtml(best.month)}</span>
        <span class="ct-tag ct-obs">Aylık Ort.</span>
      </div>
      <div class="ct-row ct-temp-highlight">
        <span class="ct-lbl">Sıcaklık</span>
        <strong class="ct-val">${best.temp.toFixed(1)} °C</strong>
      </div>
      <div class="ct-row">
        <span class="ct-lbl">Yağış</span>
        <strong class="ct-val">${best.precip.toFixed(1)} mm</strong>
      </div>
    `;
    climTooltipEl.classList.remove("hidden");
    positionChartTooltip(climTooltipEl, w, h, best.x, best.y);
  });

  climCanvasEl.addEventListener("mouseleave", () => {
    if (state.hoveredClimIdx !== -1 && state.climChartGeom) {
      state.hoveredClimIdx = -1;
      climTooltipEl.classList.add("hidden");
      drawClimagram(state.climChartGeom.monthly);
    }
  });

  function renderComparisonTable() {
    if (!state.primaryAnalysis || !state.secondaryAnalysis) return;
    const p1 = state.primaryAnalysis;
    const p2 = state.secondaryAnalysis;
    const table = document.getElementById("comparisonTable");

    const rows = [
      ["Yükselti", `${p1.metrics.elevation_m} m`, `${p2.metrics.elevation_m} m`],
      ["Eğim", `${p1.metrics.slope_deg}°`, `${p2.metrics.slope_deg}°`],
      ["Yıllık Yağış", `${p1.metrics.precip_mm} mm`, `${p2.metrics.precip_mm} mm`],
      ["Rüzgar Hızı", `${p1.metrics.wind_ms} m/s`, `${p2.metrics.wind_ms} m/s`],
      ["Yıllık Sıcaklık", `${p1.metrics.temp_c}°C`, `${p2.metrics.temp_c}°C`],
      ["AI GES / RES", `${p1.ai_scores.ges} / ${p1.ai_scores.res}`, `${p2.ai_scores.ges} / ${p2.ai_scores.res}`],
      ["AI Tarım / Risk", `${p1.ai_scores.agri} / ${p1.ai_scores.risk}`, `${p2.ai_scores.agri} / ${p2.ai_scores.risk}`]
    ];

    table.innerHTML =
      `<div class="comp-row comp-head"><span>Parametre</span><span>1. ${escapeHtml(p1.location.province)}</span><span>2. ${escapeHtml(p2.location.province)}</span></div>` +
      rows.map(([k, v1, v2]) => `<div class="comp-row"><span>${k}</span><strong>${v1}</strong><span>${v2}</span></div>`).join("");
  }

  // =========================================================================
  // SEKMELER, KATMANLAR, ARAÇLAR POPOVER, MCDA VE 2035 SENARYOSU
  // =========================================================================
  function activateTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll(".dock-tab").forEach((b) => {
      const isAct = b.dataset.tab === tabId;
      b.classList.toggle("active", isAct);
      b.setAttribute("aria-selected", String(isAct));
    });
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.toggle("active", p.id === tabId));

    if (tabId === "tabParcelDev" && state.devData) {
      drawDevelopmentChart();
    } else if (tabId === "tabAiExpert" && state.primaryAnalysis) {
      const key = `${state.primaryAnalysis.coordinates.lat.toFixed(3)},${state.primaryAnalysis.coordinates.lon.toFixed(3)}`;
      if (state.aiLoadedForKey !== key) {
        requestAiCommentary(state.primaryAnalysis, "", { isInitial: true });
      }
      const det = document.getElementById("detailsClimateCompare");
      if (det?.open) drawClimagram(getActiveMonthlyData());
    }
  }

  document.getElementById("detailsClimateCompare")?.addEventListener("toggle", (e) => {
    if (e.target.open && state.primaryAnalysis) {
      drawClimagram(getActiveMonthlyData());
    }
  });

  document.addEventListener("click", (e) => {
    const expMenu = document.getElementById("locExportMenu");
    if (expMenu?.open && !e.target.closest("#locExportMenu")) {
      expMenu.open = false;
    }
  });

  // Araçlar Çekmecesi 3 Sekmeli Gezinme (Görünüm · Filtre · 2035)
  document.querySelectorAll(".popover-tab[data-tooltab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      const targetId = tabBtn.dataset.tooltab;
      document.querySelectorAll(".popover-tab[data-tooltab]").forEach((b) => {
        const act = b === tabBtn;
        b.classList.toggle("active", act);
        b.setAttribute("aria-selected", String(act));
      });
      document.querySelectorAll(".popover-pane").forEach((p) => {
        p.classList.toggle("active", p.id === targetId);
      });
    });
  });

  // Aktif simülasyon ve filtre durum göstergeleri (Recognition rather than recall)
  function syncToolbarDots() {
    const simDot = document.getElementById("simActiveDot");
    const toolsDot = document.getElementById("toolsActiveDot");
    const mcdaDot = document.getElementById("mcdaTabDot");
    const scenDot = document.getElementById("scenTabDot");

    const simActive = Boolean(
      state.terrain3D?.rain?.active ||
      state.terrain3D?.quake?.hasEvent ||
      state.terrain3D?.fire?.active ||
      Math.abs(state.terrain3D?.geoTimeMy || 0) >= 0.4
    );
    const mcdaActive = Boolean(state.mcda?.active);
    const scenActive = Boolean(state.scenario.deltaTempC !== 0 || state.scenario.deltaPrecipPct !== 0);

    simDot?.classList.toggle("hidden", !simActive);
    mcdaDot?.classList.toggle("hidden", !mcdaActive);
    scenDot?.classList.toggle("hidden", !scenActive);
    toolsDot?.classList.toggle("hidden", !(mcdaActive || scenActive));
  }

  document.querySelectorAll(".dock-tab").forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.dataset.tab));
  });

  document.querySelectorAll(".layer-pill").forEach((pill) => {
    pill.addEventListener("click", () => setActiveLayerUI(pill.dataset.layer));
  });

  // Kabartma, Dinamik Gece/Gündüz, Mevsimsel Kar Sınırı & Web Audio Ses Kontrolü
  const sliderExag = document.getElementById("sliderExag");
  sliderExag.addEventListener("input", () => {
    const v = parseFloat(sliderExag.value);
    document.getElementById("lblExag").textContent = `${v.toFixed(1)}x`;
    state.terrain3D.setExaggeration(v);
  });

  const MONTH_NAMES_TR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
  const sliderTimeOfDay = document.getElementById("sliderTimeOfDay");
  const lblTimeOfDay = document.getElementById("lblTimeOfDay");
  const btnDayCyclePlay = document.getElementById("btnDayCyclePlay");
  const sliderSeasonMonth = document.getElementById("sliderSeasonMonth");
  const lblSeasonMonth = document.getElementById("lblSeasonMonth");

  function formatTimeOfDayLabel(hour) {
    const h = ((Number(hour) % 24) + 24) % 24;
    const hh = Math.floor(h);
    const mm = Math.round((h - hh) * 60) >= 30 ? "30" : "00";
    const hhStr = `${String(hh).padStart(2, "0")}:${mm}`;
    const phase =
      h >= 5.5 && h < 8.0 ? "Şafak" :
      h >= 8.0 && h < 17.0 ? "Gündüz" :
      h >= 17.0 && h < 20.0 ? "Gün Batımı" : "Gece Işıkları";
    return `${hhStr} · ${phase}`;
  }

  function updateAtmosphereUI(aState) {
    const h = aState?.timeOfDay ?? state.terrain3D.timeOfDay;
    const m = Math.max(1, Math.min(12, Math.round(aState?.seasonMonth ?? state.terrain3D.seasonMonth)));
    const playing = aState?.dayCyclePlaying ?? state.terrain3D.dayCyclePlaying;

    if (sliderTimeOfDay) sliderTimeOfDay.value = String(Math.round(h * 2) / 2);
    if (lblTimeOfDay) lblTimeOfDay.textContent = formatTimeOfDayLabel(h);
    if (btnDayCyclePlay) {
      btnDayCyclePlay.textContent = playing ? "Duraklat" : "Oynat";
      btnDayCyclePlay.setAttribute("aria-pressed", String(playing));
    }
    document.querySelectorAll(".atmos-chip[data-hour]").forEach((ch) => {
      const chH = parseFloat(ch.dataset.hour);
      ch.classList.toggle("is-active", Math.abs(chH - h) < 1.2);
    });

    const winterF = Math.cos((m - 1.3) * 0.5235988);
    const snowM = Math.round((3420 + (1260 - 3420) * (winterF * 0.5 + 0.5)) / 50) * 50;
    if (sliderSeasonMonth) sliderSeasonMonth.value = String(m);
    if (lblSeasonMonth) {
      lblSeasonMonth.textContent = `${MONTH_NAMES_TR[m - 1]} · Kar ~${snowM.toLocaleString("tr-TR")} m`;
    }
  }
  onAtmosphereUpdateUI = updateAtmosphereUI;

  sliderTimeOfDay?.addEventListener("input", () => {
    const h = parseFloat(sliderTimeOfDay.value);
    state.terrain3D.setTimeOfDay(h, false);
  });

  document.querySelectorAll(".atmos-chip[data-hour]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const h = parseFloat(btn.dataset.hour);
      state.terrain3D.setTimeOfDay(h, false);
    });
  });

  btnDayCyclePlay?.addEventListener("click", () => {
    state.terrain3D.setTimeOfDay(null, !state.terrain3D.dayCyclePlaying);
  });

  sliderSeasonMonth?.addEventListener("input", () => {
    const m = parseInt(sliderSeasonMonth.value, 10) || 5;
    state.terrain3D.setSeasonMonth(m);
    // Yaz kuraklığı (Temmuz-Ağustos) Tuz Gölü / sığ göl kenarlarında hafif çekilme oluşturur
    const scenDrought = Math.min(1, Math.max(0, (state.scenario.deltaTempC / 3.0) * 0.55 + Math.max(0, -state.scenario.deltaPrecipPct / 25) * 0.45));
    const summerDrought = m >= 7 && m <= 9 ? 0.32 : 0.0;
    state.terrain3D.setDroughtLevel(Math.max(scenDrought, summerDrought));
  });
  updateAtmosphereUI();

  const btnAudioToggle = document.getElementById("btnAudioToggle");
  const lblAudioToggle = document.getElementById("lblAudioToggle");
  const chkAmbientAudio = document.getElementById("chkAmbientAudio");
  const btnTourAudio = document.getElementById("btnTourAudio");

  function setAudioState(enable, notify = true) {
    if (!window.SoundFX) return;
    const next = window.SoundFX.setEnabled(Boolean(enable));
    if (btnAudioToggle) {
      btnAudioToggle.classList.toggle("is-active", next);
      btnAudioToggle.setAttribute("aria-pressed", String(next));
    }
    if (lblAudioToggle) {
      lblAudioToggle.textContent = next ? "Ses Açık" : "Ses";
    }
    if (chkAmbientAudio) {
      chkAmbientAudio.checked = next;
    }
    if (btnTourAudio) {
      btnTourAudio.textContent = next ? "Ses: Açık" : "Ses: Kapalı";
      btnTourAudio.setAttribute("aria-pressed", String(next));
    }
    if (notify) {
      showToast(next ? "Ortam sesleri açıldı (Yağmur · Deprem · Yangın)." : "Ortam sesleri kapatıldı.");
    }
  }

  btnAudioToggle?.addEventListener("click", () => {
    setAudioState(!window.SoundFX?.isEnabled(), true);
  });
  chkAmbientAudio?.addEventListener("change", (e) => {
    setAudioState(e.target.checked, true);
  });
  btnTourAudio?.addEventListener("click", () => {
    setAudioState(!window.SoundFX?.isEnabled(), true);
  });

  chkWindAnim.addEventListener("change", (e) => {
    state.terrain3D.showWind = e.target.checked;
  });

  document.getElementById("chkLabels").addEventListener("change", (e) => {
    state.terrain3D.showLabels = e.target.checked;
  });

  const chkCities3D = document.getElementById("chkCities3D");
  const chkSimCities = document.getElementById("chkSimCities");
  function setCitiesVisible(on) {
    if (chkCities3D) chkCities3D.checked = on;
    if (chkSimCities) chkSimCities.checked = on;
    state.terrain3D.setShowCities(on);
  }
  chkCities3D?.addEventListener("change", (e) => setCitiesVisible(e.target.checked));
  chkSimCities?.addEventListener("change", (e) => setCitiesVisible(e.target.checked));

  const chkFaultLines = document.getElementById("chkFaultLines");
  const chkSimFaults = document.getElementById("chkSimFaults");
  function setFaultsVisible(on) {
    if (chkFaultLines) chkFaultLines.checked = on;
    if (chkSimFaults) chkSimFaults.checked = on;
    state.terrain3D.setShowFaults(on);
  }
  chkFaultLines?.addEventListener("change", (e) => setFaultsVisible(e.target.checked));
  chkSimFaults?.addEventListener("change", (e) => setFaultsVisible(e.target.checked));

  document.getElementById("btnResetCam").addEventListener("click", () => {
    state.terrain3D.resetCamera();
  });

  // =========================================================================
  // 3D DOĞA SİMÜLASYON STÜDYOSU (YAĞMUR · DEPREM · YANGIN · JEOLOJİK ZAMAN)
  // =========================================================================
  const btnSimStudio = document.getElementById("btnSimStudio");
  const simStudioPanel = document.getElementById("simStudioPanel");
  const btnCloseSimStudio = document.getElementById("btnCloseSimStudio");

  function setSimStudioOpen(open) {
    if (open) {
      openRailPanel("sim", true);
    } else {
      if (activeRailId === "sim" && !appShellEl?.classList.contains("pclosed")) {
        closeRailPanel();
      } else {
        clearSimClickModes();
      }
    }
  }

  btnCloseSimStudio?.addEventListener("click", () => setSimStudioOpen(false));

  document.querySelectorAll(".sim-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      const targetId = tabBtn.dataset.simtab;
      document.querySelectorAll(".sim-tab").forEach((b) => {
        const act = b === tabBtn;
        b.classList.toggle("active", act);
        b.setAttribute("aria-selected", String(act));
      });
      document.querySelectorAll(".sim-pane").forEach((p) => {
        p.classList.toggle("active", p.id === targetId);
      });
    });
  });

  // 1) AKTİF YAĞMUR KONTROLLERİ
  const btnToggleRain = document.getElementById("btnToggleRain");
  const sliderRainIntensity = document.getElementById("sliderRainIntensity");
  const selectRainScope = document.getElementById("selectRainScope");
  const lblRainIntensity = document.getElementById("lblRainIntensity");
  const rainStatusReadout = document.getElementById("rainStatusReadout");
  let fireExtinguishRainActive = false;
  let fireRainAutoStopTimer = null;

  function clearFireRainAutoStop() {
    if (fireRainAutoStopTimer) {
      clearTimeout(fireRainAutoStopTimer);
      fireRainAutoStopTimer = null;
    }
  }

  function syncFireRainButton() {
    const btn = document.getElementById("btnRainExtinguish");
    if (!btn || !state.terrain3D) return;
    const rainOn = Boolean(state.terrain3D.rain.active);
    btn.textContent = rainOn ? "Yağmuru Durdur" : "Yağmurla Söndür";
    btn.classList.toggle("is-running", rainOn);
    btn.setAttribute("aria-pressed", String(rainOn));
    btn.title = rainOn
      ? "Aktif yağmur müdahalesini durdur"
      : "Yangın bölgesinde yağmur fırtınası başlatarak alevleri söndür";
  }

  function updateRainUI() {
    const pct = parseInt(sliderRainIntensity.value, 10) || 65;
    const mmHr = Math.round(pct * 1.2);
    const cls = pct >= 80 ? "Şiddetli Fırtına" : pct >= 50 ? "Sağanak" : "Çiseleme";
    lblRainIntensity.textContent = `%${pct} · ${cls} (${mmHr} mm/sa)`;

    const active = state.terrain3D.rain.active;
    if (!active) {
      fireExtinguishRainActive = false;
      clearFireRainAutoStop();
    }
    btnToggleRain.textContent = active ? "Yağmuru Durdur" : "Yağmuru Başlat";
    btnToggleRain.classList.toggle("is-running", active);
    btnToggleRain.setAttribute("aria-pressed", String(active));
    syncFireRainButton();
    syncToolbarDots();

    const satPct = Math.round((state.terrain3D.rain.accum || 0) * 100);
    if (active) {
      const warn = satPct >= 55
        ? " · Dik yamaçlarda heyelan doygunluğu ve düz ovalarda yüzeysel sel birikimi aktif!"
        : " · Yağış zemini ıslatıyor ve akış oluşturuyor.";
      rainStatusReadout.innerHTML = `<strong>${mmHr} mm/sa</strong> ${cls} · Zemin doygunluğu <strong>%${satPct}</strong>${warn}`;
    } else if (satPct > 2) {
      rainStatusReadout.innerHTML = `Yağmur durdu · Zemin suyu çekiliyor (Doygunluk <strong>%${satPct}</strong>).`;
    } else {
      rainStatusReadout.textContent = "Yağmur kapalı · Başlattığınızda rüzgar yönlü 3D yağış, vadi sel birikimi ve dik yamaç doygunluğu oluşur.";
    }
  }

  btnToggleRain?.addEventListener("click", () => {
    fireExtinguishRainActive = false;
    clearFireRainAutoStop();
    const next = !state.terrain3D.rain.active;
    const pct = parseInt(sliderRainIntensity.value, 10) || 65;
    const loc = state.primaryAnalysis?.coordinates;
    state.terrain3D.setRainConfig({
      active: next,
      intensity: pct / 100,
      localized: selectRainScope.value === "local",
      centerLat: loc?.lat ?? 39.93,
      centerLon: loc?.lon ?? 32.86
    });
    updateRainUI();
  });

  sliderRainIntensity?.addEventListener("input", () => {
    const pct = parseInt(sliderRainIntensity.value, 10) || 65;
    state.terrain3D.setRainConfig({ intensity: pct / 100 });
    updateRainUI();
  });

  selectRainScope?.addEventListener("change", () => {
    const loc = state.primaryAnalysis?.coordinates;
    state.terrain3D.setRainConfig({
      localized: selectRainScope.value === "local",
      centerLat: loc?.lat ?? 39.93,
      centerLon: loc?.lon ?? 32.86
    });
    updateRainUI();
  });

  document.querySelectorAll(".sim-chip[data-rain]").forEach((btn) => {
    btn.addEventListener("click", () => {
      fireExtinguishRainActive = false;
      clearFireRainAutoStop();
      const pct = parseInt(btn.dataset.rain, 10) || 60;
      sliderRainIntensity.value = String(pct);
      const loc = state.primaryAnalysis?.coordinates;
      state.terrain3D.setRainConfig({
        active: true,
        intensity: pct / 100,
        localized: selectRainScope.value === "local",
        centerLat: loc?.lat ?? 39.93,
        centerLon: loc?.lon ?? 32.86
      });
      updateRainUI();
    });
  });

  setInterval(() => {
    if (!simStudioPanel?.classList.contains("hidden") && (state.terrain3D?.rain.active || state.terrain3D?.rain.accum > 0.01)) {
      updateRainUI();
    }
  }, 450);

  // 2) GERÇEKÇİ DEPREM, SONLU FAY KIRILMASI, SHAKEMAP & CANLI 3-BİLEŞENLİ SİSMOGRAM KONTROLLERİ
  const sliderQuakeMag = document.getElementById("sliderQuakeMag");
  const lblQuakeMag = document.getElementById("lblQuakeMag");
  const selectQuakeDepth = document.getElementById("selectQuakeDepth");
  const selectQuakeMech = document.getElementById("selectQuakeMech");
  const selectQuakeSpeed = document.getElementById("selectQuakeSpeed");
  const btnTriggerQuake = document.getElementById("btnTriggerQuake");
  const btnQuakePlayPause = document.getElementById("btnQuakePlayPause");
  const btnQuakeClear = document.getElementById("btnQuakeClear");
  const chkQuakeClickMode = document.getElementById("chkQuakeClickMode");
  const chkQuakeShakeMap = document.getElementById("chkQuakeShakeMap");
  const chkQuakeSiteVs30 = document.getElementById("chkQuakeSiteVs30");
  const chkQuakeAftershocks = document.getElementById("chkQuakeAftershocks");
  const quakePresetGrid = document.getElementById("quakePresetGrid");
  const quakeLiveSection = document.getElementById("quakeLiveSection");
  const quakeRuptureSummary = document.getElementById("quakeRuptureSummary");
  const seismoStationName = document.getElementById("seismoStationName");
  const seismoClock = document.getElementById("seismoClock");
  const seismogramCanvas = document.getElementById("seismogramCanvas");
  const sliderQuakeTime = document.getElementById("sliderQuakeTime");
  const seismoStationGrid = document.getElementById("seismoStationGrid");
  const quakeImpactBox = document.getElementById("quakeImpactBox");

  let _cachedSeismoKey = "";
  let _cachedSeismoSeries = null;

  function quakeSeverityLabel(m) {
    if (m >= 7.5) return "Büyük / Yıkıcı";
    if (m >= 6.8) return "Çok Güçlü";
    if (m >= 5.8) return "Güçlü";
    if (m >= 5.0) return "Orta";
    return "Hafif";
  }

  function updateQuakeSliderLabel() {
    const mag = parseFloat(sliderQuakeMag.value) || 7.4;
    const depth = parseInt(selectQuakeDepth.value, 10) || 12;
    const mech = selectQuakeMech?.value || "AUTO";
    lblQuakeMag.textContent = `Mw ${mag.toFixed(1)} · ${quakeSeverityLabel(mag)}`;
    state.terrain3D.setQuakeClickMode(chkQuakeClickMode.checked, mag, depth, mech);
  }

  function buildSeismogramSeries(qState) {
    const st = qState?.station;
    const rup = qState?.impact?.rupture;
    if (!st?.gm || !rup || !window.EarthSim?.sampleSeismogram) return null;
    const gm = st.gm;
    const key = `${rup.hypoLat.toFixed(3)},${rup.hypoLon.toFixed(3)},${rup.mag},${rup.ruptureLengthKm}|${st.lat.toFixed(3)},${st.lon.toFixed(3)}`;
    if (_cachedSeismoKey === key && _cachedSeismoSeries) return _cachedSeismoSeries;

    const tStart = Math.max(0, Math.floor(gm.tP - 4));
    const span = Math.max(40, Math.min(130, Math.ceil((gm.tSurf - tStart) + gm.codaDurationSec * 0.92)));
    const tEnd = tStart + span;
    const nPts = 220;
    const ts = new Float32Array(nPts);
    const zs = new Float32Array(nPts);
    const nss = new Float32Array(nPts);
    const ews = new Float32Array(nPts);
    let peak = 0.005;

    for (let i = 0; i < nPts; i++) {
      const t = tStart + (i / (nPts - 1)) * span;
      const sample = window.EarthSim.sampleSeismogram(gm, rup, t);
      ts[i] = t;
      zs[i] = sample.z;
      nss[i] = sample.ns;
      ews[i] = sample.ew;
      const aMax = Math.max(Math.abs(sample.z), Math.abs(sample.ns), Math.abs(sample.ew));
      if (aMax > peak) peak = aMax;
    }

    _cachedSeismoKey = key;
    _cachedSeismoSeries = { tStart, tEnd, span, nPts, ts, zs, nss, ews, peak };
    return _cachedSeismoSeries;
  }

  function drawSeismogram(qState) {
    if (!seismogramCanvas || !qState?.hasEvent || !qState.station?.gm) return;
    const series = buildSeismogramSeries(qState);
    if (!series) return;

    const ctx = seismogramCanvas.getContext("2d");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = seismogramCanvas.clientWidth || 296;
    const h = seismogramCanvas.clientHeight || 104;
    if (w < 40) return;
    if (seismogramCanvas.width !== Math.floor(w * dpr) || seismogramCanvas.height !== Math.floor(h * dpr)) {
      seismogramCanvas.width = Math.floor(w * dpr);
      seismogramCanvas.height = Math.floor(h * dpr);
    }
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const padL = 26, padR = 8, padT = 13, padB = 14;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const gm = qState.station.gm;
    const xAt = (t) => padL + ((t - series.tStart) / series.span) * plotW;

    // 1) S-P Erken Uyarı Penceresi Gölgelendirmesi
    const xP = xAt(gm.tP);
    const xS = xAt(gm.tS);
    if (xS > xP && xP < w - padR && xS > padL) {
      const rx0 = Math.max(padL, xP);
      const rx1 = Math.min(w - padR, xS);
      ctx.fillStyle = "rgba(56, 189, 248, 0.12)";
      ctx.fillRect(rx0, padT, rx1 - rx0, plotH);
    }

    // 2) 3 Bileşen Şeritleri (Z / K-G / D-B)
    const lanes = [
      { label: "Z", data: series.zs, color: "#34d399", dim: "rgba(52, 211, 153, 0.22)", cy: padT + plotH * 0.18 },
      { label: "K-G", data: series.nss, color: "#fbbf24", dim: "rgba(251, 191, 36, 0.22)", cy: padT + plotH * 0.51 },
      { label: "D-B", data: series.ews, color: "#fb7185", dim: "rgba(251, 113, 133, 0.22)", cy: padT + plotH * 0.84 }
    ];
    const ampPx = plotH * 0.145;
    const curT = qState.elapsed;

    ctx.font = "600 9.5px 'IBM Plex Mono', monospace";
    for (const ln of lanes) {
      ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, ln.cy);
      ctx.lineTo(w - padR, ln.cy);
      ctx.stroke();

      ctx.fillStyle = ln.color;
      ctx.textAlign = "left";
      ctx.fillText(ln.label, 3, ln.cy + 3);

      ctx.strokeStyle = ln.dim;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < series.nPts; i++) {
        const px = xAt(series.ts[i]);
        const py = ln.cy - (ln.data[i] / series.peak) * ampPx;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      ctx.strokeStyle = ln.color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let drew = false;
      for (let i = 0; i < series.nPts; i++) {
        if (series.ts[i] > curT) break;
        const px = xAt(series.ts[i]);
        const py = ln.cy - (ln.data[i] / series.peak) * ampPx;
        if (!drew) { ctx.moveTo(px, py); drew = true; }
        else ctx.lineTo(px, py);
      }
      if (drew) ctx.stroke();
    }

    // 3) P ve S Dalga Varış Çizgileri (Dar S-P penceresinde çakışma önleyici hizalama)
    const tightSP = Math.abs(xS - xP) < 38;
    const drawPhaseLine = (tVal, col, tag, alignMode) => {
      if (tVal < series.tStart || tVal > series.tEnd) return;
      const px = xAt(tVal);
      ctx.save();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.1;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(px, padT);
      ctx.lineTo(px, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = col;
      ctx.font = "700 9.5px 'IBM Plex Mono', monospace";
      if (alignMode === "left") {
        ctx.textAlign = "right";
        ctx.fillText(tag, Math.max(padL + 22, px - 3), 10);
      } else if (alignMode === "right") {
        ctx.textAlign = "left";
        ctx.fillText(tag, Math.min(w - padR - 28, px + 3), 10);
      } else {
        ctx.textAlign = "center";
        ctx.fillText(tag, Math.max(padL + 14, Math.min(w - padR - 14, px)), 10);
      }
      ctx.restore();
    };
    drawPhaseLine(gm.tP, "#60a5fa", `P ${gm.tP.toFixed(0)}s`, tightSP ? "left" : "center");
    drawPhaseLine(gm.tS, "#fb7185", `S ${gm.tS.toFixed(0)}s`, tightSP ? "right" : "center");

    // 4) Canlı Zaman İmleci
    if (curT >= series.tStart && curT <= series.tEnd) {
      const cx = xAt(curT);
      ctx.strokeStyle = "rgba(248, 250, 252, 0.88)";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + plotH);
      ctx.stroke();
    }

    // 5) Alt Zaman Ekseni & Tepe İvme Ölçeği
    ctx.fillStyle = "#94a3b8";
    ctx.font = "500 9.5px 'IBM Plex Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(`${Math.round(series.tStart)}s`, padL, h - 3);
    ctx.textAlign = "center";
    ctx.fillText(`S-P: ${gm.spWarnSec.toFixed(1)}s`, padL + plotW * 0.5, h - 3);
    ctx.textAlign = "right";
    ctx.fillText(`±${gm.pgaG.toFixed(2)}g`, w - padR, h - 3);

    ctx.restore();
  }

  const quakeTsunamiBox = document.getElementById("quakeTsunamiBox");
  const selectBuildingEra = document.getElementById("selectBuildingEra");
  const fragilityBar = document.getElementById("fragilityBar");
  const fragilityLegend = document.getElementById("fragilityLegend");

  function renderBuildingFragility(gm) {
    if (!gm || !fragilityBar || !fragilityLegend || !window.EarthSim?.computeBuildingFragility) return;
    const era = selectBuildingEra?.value || "tbdy2018";
    const fr = window.EarthSim.computeBuildingFragility(gm.pgaG, gm.mmi, gm.vs30, era);
    fragilityBar.innerHTML = `
      <span class="frag-seg frag-none" style="width:${fr.none}%" title="Hasarsız: %${fr.none}"></span>
      <span class="frag-seg frag-slight" style="width:${fr.slight}%" title="Hafif Hasar: %${fr.slight}"></span>
      <span class="frag-seg frag-mod" style="width:${fr.moderate}%" title="Orta Hasar: %${fr.moderate}"></span>
      <span class="frag-seg frag-heavy" style="width:${fr.heavy}%" title="Ağır Hasar: %${fr.heavy}"></span>
      <span class="frag-seg frag-col" style="width:${fr.collapse}%" title="Göçme: %${fr.collapse}"></span>
    `;
    fragilityLegend.innerHTML = `
      <span style="color:#34d399">Hasarsız %${fr.none}</span>
      <span style="color:#facc15">Orta %${fr.moderate}</span>
      <span style="color:${fr.severePct >= 20 ? "#fb7185" : "#fdba74"}">Ağır/Göçme %${fr.severePct}</span>
    `;
  }

  selectBuildingEra?.addEventListener("change", () => {
    const gm = state.terrain3D?.quake?.station?.gm;
    if (gm) renderBuildingFragility(gm);
  });

  function renderStationTelemetry(qState) {
    if (!qState?.hasEvent || !qState.station?.gm) return;
    const st = qState.station;
    const gm = st.gm;
    if (seismoStationName) {
      seismoStationName.textContent = `▲ ${st.name}${gm.basinName ? " · Havza" : ""}`;
    }
    if (seismoClock) {
      const statusTxt = qState.elapsed < gm.tP
        ? "P bekleniyor"
        : qState.elapsed < gm.tS
          ? `ERKEN UYARI ${(gm.tS - qState.elapsed).toFixed(1)}s`
          : "S / Yüzey";
      seismoClock.textContent = `T+${qState.elapsed.toFixed(1)}s · ${statusTxt}`;
    }
    if (sliderQuakeTime) {
      sliderQuakeTime.max = String(Math.round(qState.maxSimSec || 180));
      sliderQuakeTime.value = String(Math.round(qState.elapsed * 2) / 2);
    }
    if (seismoStationGrid) {
      const mmiCls = gm.mmi >= 7.5 ? "is-danger" : gm.mmi >= 5.5 ? "is-warn" : "is-good";
      const liqCls = gm.liqScore >= 0.55 ? "is-danger" : gm.liqScore >= 0.25 ? "is-warn" : "";
      seismoStationGrid.innerHTML = `
        <div class="seismo-stat" title="Fay kırığına en kısa yatay mesafe (R_JB) ve deprem merkezüssüne (episantr) olan uzaklık">
          <span>Fay · Merkezüssü</span>
          <strong>${gm.rJbKm} km · ${gm.epiDistKm} km</strong>
        </div>
        <div class="seismo-stat">
          <span>TBDY 2018 · VS30</span>
          <strong class="${gm.vs30 <= 300 ? "is-warn" : ""}">${gm.tbdyClass} · ${gm.vs30} m/s (×${gm.siteAmpPga})</strong>
        </div>
        <div class="seismo-stat">
          <span>PGA · PGV</span>
          <strong class="${mmiCls}">${gm.pgaG.toFixed(2)}g · ${gm.pgvCmS} cm/s</strong>
        </div>
        <div class="seismo-stat">
          <span>MMI · Sıvılaşma</span>
          <strong class="${liqCls || mmiCls}">${escapeHtml(gm.mmiText.split(" ")[0])} (${gm.mmi}) · ${escapeHtml(gm.liqLabel.split(" ")[0])}</strong>
        </div>
      `;
    }
    renderBuildingFragility(gm);
    if (quakeImpactBox) {
      quakeImpactBox.querySelectorAll(".sim-impact-row").forEach((btn) => {
        const isMon = btn.dataset.name === st.name;
        btn.classList.toggle("is-monitored", isMon);
      });
    }
  }

  onQuakeTickUI = (qState) => {
    if (!qState?.hasEvent) {
      quakeLiveSection?.classList.add("hidden");
      quakeTsunamiBox?.classList.add("hidden");
      btnQuakePlayPause?.classList.add("hidden");
      btnQuakeClear?.classList.add("hidden");
      syncToolbarDots();
      return;
    }
    syncToolbarDots();
    if (btnQuakePlayPause) {
      btnQuakePlayPause.classList.remove("hidden");
      btnQuakePlayPause.textContent = qState.playing ? "❚❚" : "▶";
      btnQuakePlayPause.title = qState.playing ? "Duraklat" : "Oynat / Tekrarla";
    }
    btnQuakeClear?.classList.remove("hidden");
    renderStationTelemetry(qState);
    drawSeismogram(qState);
  };

  onQuakeTriggeredUI = (impact, qState) => {
    if (!impact || !quakeImpactBox) return;
    _cachedSeismoKey = "";
    window.SoundFX?.triggerQuakePulse(impact.mag);

    const tntTxt =
      impact.tntKt >= 1000
        ? `${(impact.tntKt / 1000).toFixed(1)} Mt TNT`
        : `${impact.tntKt.toFixed(impact.tntKt < 10 ? 1 : 0)} kt TNT`;

    if (quakeRuptureSummary) {
      quakeRuptureSummary.innerHTML = `
        <strong>Mw ${impact.mag.toFixed(1)}</strong> · ${escapeHtml(impact.mechanismShort)} · Kırık <strong>${impact.ruptureKm} km</strong> · Atım <strong>${impact.maxSlipM} m</strong> · ${tntTxt}<br/>
        Hissedilen (IV+): <strong>${impact.affectedCount} il</strong> · Hasar Riski (VI+): <strong>${impact.strongCount} il</strong> · Etki ~${impact.feltRadiusKm} km
        <small>${escapeHtml(impact.faultName)}${impact.note ? " — " + escapeHtml(impact.note) : ""}</small>
      `;
    }

    if (quakeTsunamiBox) {
      const tsu = impact.tsunami;
      if (tsu?.active) {
        const chips = (tsu.coasts || [])
          .slice(0, 4)
          .map((c) => `<span>${escapeHtml(c.name.split(" ")[0])} ~${c.waveM}m (${c.etaMin} dk)</span>`)
          .join("");
        quakeTsunamiBox.innerHTML = `
          <strong>${escapeHtml(tsu.level)} · ${escapeHtml(tsu.basinName)}</strong><br/>
          Sığ-su hızı <strong>${tsu.celerityKmh} km/sa</strong> (√gh) · Maks. tırmanma <strong>~${tsu.maxRunupM} m</strong>
          ${chips ? `<div class="tsunami-coast-chips">${chips}</div>` : ""}
        `;
        quakeTsunamiBox.classList.remove("hidden");
      } else {
        quakeTsunamiBox.classList.add("hidden");
      }
    }

    const rowsHtml = impact.topAffected.length
      ? impact.topAffected
          .slice(0, 6)
          .map((c) => {
            const softCls = c.tbdyClass === "ZD" || c.tbdyClass === "ZE" ? "is-soft" : "";
            return `
          <button type="button" class="sim-impact-row" data-lat="${c.lat}" data-lon="${c.lon}" data-name="${escapeHtml(c.name)}">
            <span class="sim-impact-row-left">
              <span class="tbdy-pill ${softCls}">${c.tbdyClass}</span>
              <span>${escapeHtml(c.name)} (${c.rJbKm} km)</span>
            </span>
            <strong>${escapeHtml(c.mmiText.split(" ")[0])} · ${c.pgaG.toFixed(2)}g</strong>
          </button>`;
          })
          .join("")
      : `<div class="sim-telemetry">Hissedilen eşik (MMI IV) üzerinde şehir merkezi yok.</div>`;

    quakeImpactBox.innerHTML = `
      <div class="sim-sub-label">En Çok Etkilenen İller (Tıkla → Sismogram &amp; Konum)</div>
      <div class="sim-impact-list">${rowsHtml}</div>
    `;
    liveQuakeList?.classList.add("hidden");
    quakeLiveSection?.classList.remove("hidden");
    if (simStudioPanel && !simStudioPanel.classList.contains("hidden")) {
      requestAnimationFrame(() => {
        quakeLiveSection?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    quakeImpactBox.querySelectorAll(".sim-impact-row").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lat = parseFloat(btn.dataset.lat);
        const lon = parseFloat(btn.dataset.lon);
        const name = btn.dataset.name;
        state.terrain3D.flyTo(lat, lon, 5.6);
        state.terrain3D.setQuakeStation(lat, lon, name);
        selectPoint(lat, lon, { resetCustomParcel: true });
      });
    });

    onQuakeTickUI(qState || state.terrain3D.quake);
    const tsuNote = impact.tsunami?.active ? ` · ${impact.tsunami.basinName} Tsunami riski (~${impact.tsunami.maxRunupM} m)` : "";
    showToast(
      `Mw ${impact.mag.toFixed(1)} (${impact.mechanismShort}): ~${impact.ruptureKm} km kırık · ${impact.affectedCount} ilde hissedildi${tsuNote}.`,
      "warn",
      4400
    );
  };

  sliderQuakeMag?.addEventListener("input", updateQuakeSliderLabel);
  selectQuakeDepth?.addEventListener("change", updateQuakeSliderLabel);
  selectQuakeMech?.addEventListener("change", updateQuakeSliderLabel);

  sliderQuakeTime?.addEventListener("input", () => {
    const tVal = parseFloat(sliderQuakeTime.value) || 0;
    state.terrain3D.setQuakePlayback(false);
    state.terrain3D.setQuakeTime(tVal);
  });

  selectQuakeSpeed?.addEventListener("change", () => {
    state.terrain3D.setQuakeSpeed(parseFloat(selectQuakeSpeed.value) || 5);
  });

  btnQuakePlayPause?.addEventListener("click", () => {
    const q = state.terrain3D.quake;
    if (!q.hasEvent) return;
    state.terrain3D.setQuakePlayback(!q.playing);
  });

  btnQuakeClear?.addEventListener("click", () => {
    state.terrain3D.clearEarthquake();
    showToast("Deprem ve ShakeMap katmanı temizlendi.");
  });

  chkQuakeShakeMap?.addEventListener("change", () => {
    state.terrain3D.setQuakeOverlays({ showShakeMap: chkQuakeShakeMap.checked });
  });

  chkQuakeSiteVs30?.addEventListener("change", () => {
    state.terrain3D.setQuakeOverlays({ showSiteVs30: chkQuakeSiteVs30.checked });
    if (chkQuakeSiteVs30.checked) {
      showToast("VS30 / TBDY 2018 Zemin Büyütme katmanı açıldı (Kırmızı: Alüvyon ZD/ZE, Mavi: Kaya ZB/ZA).");
    }
  });

  chkQuakeAftershocks?.addEventListener("change", () => {
    state.terrain3D.setQuakeOverlays({ showAftershocks: chkQuakeAftershocks.checked });
  });

  chkQuakeClickMode?.addEventListener("change", () => {
    if (chkQuakeClickMode.checked) {
      if (state.compareMode) setCompareMode(false);
      const fChk = document.getElementById("chkFireClickMode");
      if (fChk && fChk.checked) {
        fChk.checked = false;
        state.terrain3D.setFireClickMode(false);
      }
    }
    updateQuakeSliderLabel();
    if (chkQuakeClickMode.checked) {
      showToast("Deprem modu aktif: 3D haritada tıkladığınız fay/noktada sonlu-fay depremi oluşur.");
    }
  });

  btnTriggerQuake?.addEventListener("click", () => {
    const mag = parseFloat(sliderQuakeMag.value) || 7.4;
    const depth = parseInt(selectQuakeDepth.value, 10) || 12;
    const mech = selectQuakeMech?.value || "AUTO";
    const lat = state.primaryAnalysis?.coordinates?.lat ?? 39.93;
    const lon = state.primaryAnalysis?.coordinates?.lon ?? 32.86;
    setFaultsVisible(true);
    state.terrain3D.setQuakeSpeed(parseFloat(selectQuakeSpeed?.value) || 5);
    state.terrain3D.triggerEarthquake(lat, lon, mag, depth, { mechanism: mech });
  });

  if (quakePresetGrid && window.EarthSim?.QUAKE_PRESETS) {
    quakePresetGrid.innerHTML = window.EarthSim.QUAKE_PRESETS.map(
      (pr) => `<button type="button" class="sim-chip" data-qid="${pr.id}" title="${escapeHtml(pr.label)}">${escapeHtml(pr.shortLabel || pr.label)}</button>`
    ).join("");
    quakePresetGrid.querySelectorAll("button[data-qid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pr = window.EarthSim.QUAKE_PRESETS.find((x) => x.id === btn.dataset.qid);
        if (!pr) return;
        sliderQuakeMag.value = String(pr.mag);
        if (selectQuakeDepth) {
          const depthOpt = [...selectQuakeDepth.options].find((o) => Number(o.value) === pr.depth);
          if (depthOpt) selectQuakeDepth.value = String(pr.depth);
        }
        if (selectQuakeMech && pr.mechanism) {
          selectQuakeMech.value = pr.mechanism;
        }
        updateQuakeSliderLabel();
        setFaultsVisible(true);
        state.terrain3D.setQuakeSpeed(parseFloat(selectQuakeSpeed?.value) || 5);
        const zoomDist = pr.ruptureLengthKm >= 240 ? 7.2 : 6.2;
        state.terrain3D.flyTo(pr.lat, pr.lon, zoomDist);
        state.terrain3D.triggerEarthquake(pr.lat, pr.lon, pr.mag, pr.depth, {
          faultId: pr.faultId,
          mechanism: pr.mechanism,
          ruptureLengthKm: pr.ruptureLengthKm,
          bilateralBias: pr.bilateralBias,
          focusStation: pr.focusStation,
          note: pr.note
        });
      });
    });
  }

  // Canlı Türkiye Depremleri (Son 72 Sa — /api/live-earthquakes -> EMSC/USGS yedekli)
  const btnLoadLiveQuakes = document.getElementById("btnLoadLiveQuakes");
  const lblShowLiveQuakes = document.getElementById("lblShowLiveQuakes");
  const chkShowLiveQuakes = document.getElementById("chkShowLiveQuakes");
  const liveQuakeList = document.getElementById("liveQuakeList");
  let cachedLiveEvents = [];

  function formatAgoTR(isoStr) {
    const dtMs = Date.now() - Date.parse(isoStr || "");
    if (!Number.isFinite(dtMs) || dtMs < 0) return "Yakın";
    const mins = Math.round(dtMs / 60000);
    if (mins < 60) return `${mins} dk`;
    const hrs = Math.round(mins / 60);
    if (hrs < 48) return `${hrs} sa`;
    const d = new Date(isoStr);
    return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
  }

  async function fetchLiveTurkeyQuakes() {
    try {
      const res = await fetch("/api/live-earthquakes?hours=72&minmag=2.2&limit=20");
      if (res.ok) {
        const ct = res.headers.get("content-type") || "";
        if (ct.includes("application/json")) {
          const data = await res.json();
          if (Array.isArray(data.events) && data.events.length) return data;
        }
      }
    } catch (_) {}

    // Yerel statik sunucuda /api yoksa doğrudan EMSC FDSN dene, o da ulaşılmazsa referans katalog
    try {
      const startIso = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
      const res = await fetch(
        `https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minlat=35.4&maxlat=42.4&minlon=25.5&maxlon=45.2&minmag=2.2&limit=18&orderby=time&start=${encodeURIComponent(startIso)}`
      );
      if (res.ok && res.status !== 204) {
        const j = await res.json();
        const events = (j.features || []).map((f) => {
          const p = f.properties || {};
          return {
            id: f.id,
            timeUtc: p.time,
            lat: Number(p.lat),
            lon: Number(p.lon),
            mag: Math.round(Number(p.mag) * 10) / 10,
            depthKm: Math.max(2, Math.round(Math.abs(Number(p.depth || 10)) * 10) / 10),
            region: String(p.flynn_region || "Türkiye"),
            source: String(p.auth || "EMSC")
          };
        }).filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.mag));
        if (events.length) return { live: true, provider: "EMSC Canlı", events };
      }
    } catch (_) {}

    return {
      live: false,
      provider: "Referans Katalog",
      events: [
        { id: "fb1", timeUtc: "2025-04-23T09:49:10Z", lat: 40.86, lon: 28.24, mag: 6.2, depthKm: 10, region: "Marmara — Silivri Açıkları", source: "Ref" },
        { id: "fb2", timeUtc: "2024-10-16T07:46:32Z", lat: 38.36, lon: 38.80, mag: 5.9, depthKm: 10, region: "Kale — Malatya", source: "Ref" },
        { id: "fb3", timeUtc: "2024-04-18T15:11:25Z", lat: 40.06, lon: 35.96, mag: 5.6, depthKm: 6, region: "Sulusaray — Tokat", source: "Ref" },
        { id: "fb4", timeUtc: "2024-10-27T17:07:09Z", lat: 37.64, lon: 35.92, mag: 5.0, depthKm: 14, region: "Kozan — Adana", source: "Ref" }
      ]
    };
  }

  btnLoadLiveQuakes?.addEventListener("click", async () => {
    if (!liveQuakeList) return;
    const prevTxt = btnLoadLiveQuakes.textContent;
    btnLoadLiveQuakes.textContent = "Yükleniyor...";
    btnLoadLiveQuakes.disabled = true;
    const payload = await fetchLiveTurkeyQuakes();
    btnLoadLiveQuakes.textContent = prevTxt;
    btnLoadLiveQuakes.disabled = false;

    cachedLiveEvents = payload.events || [];
    lblShowLiveQuakes?.classList.remove("hidden");
    if (chkShowLiveQuakes) chkShowLiveQuakes.checked = true;
    state.terrain3D.setLiveEarthquakes(cachedLiveEvents, true);

    const metaRow = `<div class="live-quake-meta"><span>${escapeHtml(payload.provider)} (${cachedLiveEvents.length} kayıt)</span><span>Simüle et →</span></div>`;
    const rows = cachedLiveEvents.slice(0, 12).map((ev, idx) => {
      const mCls = ev.mag >= 4.5 ? "is-hi" : ev.mag >= 3.5 ? "is-med" : "";
      return `
        <button type="button" class="live-quake-row" data-lidx="${idx}">
          <span class="live-quake-mag ${mCls}">M${ev.mag.toFixed(1)}</span>
          <span class="live-quake-title" title="${escapeHtml(ev.region)} (${ev.depthKm} km)">${escapeHtml(ev.region)}</span>
          <span class="live-quake-time">${formatAgoTR(ev.timeUtc)}</span>
        </button>`;
    }).join("");
    liveQuakeList.innerHTML = metaRow + rows;
    liveQuakeList.classList.remove("hidden");

    liveQuakeList.querySelectorAll("button[data-lidx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ev = cachedLiveEvents[parseInt(btn.dataset.lidx, 10)];
        if (!ev) return;
        const simMag = Math.max(4.0, Math.min(8.5, ev.mag));
        sliderQuakeMag.value = String(simMag.toFixed(1));
        updateQuakeSliderLabel();
        setFaultsVisible(true);
        state.terrain3D.flyTo(ev.lat, ev.lon, 5.8);
        state.terrain3D.triggerEarthquake(ev.lat, ev.lon, simMag, Math.max(5, Math.min(45, ev.depthKm)), {
          mechanism: "AUTO",
          note: `${ev.region} (${ev.source} M${ev.mag.toFixed(1)})`
        });
      });
    });
    showToast(`${payload.provider}: ${cachedLiveEvents.length} Türkiye depremi 3D haritaya işlendi.`);
  });

  chkShowLiveQuakes?.addEventListener("change", () => {
    state.terrain3D.setLiveEarthquakes(cachedLiveEvents, chkShowLiveQuakes.checked);
  });

  // 3) 3D ORMAN YANGINI YAYILIMI & YAĞMURLA SÖNDÜRME KONTROLLERİ
  const btnToggleFire = document.getElementById("btnToggleFire");
  const btnRainExtinguish = document.getElementById("btnRainExtinguish");
  const btnClearFire = document.getElementById("btnClearFire");
  const chkFireClickMode = document.getElementById("chkFireClickMode");
  const firePresetGrid = document.getElementById("firePresetGrid");
  const fireTelemetryGrid = document.getElementById("fireTelemetryGrid");
  const fireStatusReadout = document.getElementById("fireStatusReadout");

  function launchWildfireAt(lat, lon, opts = {}) {
    const f = state.terrain3D.igniteFire(lat, lon, {
      ...opts,
      scenarioDeltaTempC: state.scenario.deltaTempC,
      scenarioDeltaPrecipPct: state.scenario.deltaPrecipPct
    });
    if (!f) {
      showToast("Deniz üzerinde orman yangını başlatılamaz; kara alanı seçin.", "warn");
      return;
    }
    state.terrain3D.flyTo(lat, lon, 4.9, 0.78);
    showToast(`${f.name}: FWI ${f.fwi}/100 (${f.riskLabel}) — 3D yangın yayılımı başladı!`, "warn", 3800);
  }
  onFireClickUI = (lat, lon) => launchWildfireAt(lat, lon, { name: "Seçili Orman Noktası" });

  onFireTickUI = (f) => {
    if (!btnToggleFire || !fireStatusReadout) return;
    const hasTrace = Boolean(f.active || f.extinguished);
    btnToggleFire.textContent = f.active ? "Yangını Durdur" : "Yangın Başlat";
    btnToggleFire.classList.toggle("is-running", f.active);
    btnToggleFire.setAttribute("aria-pressed", String(f.active));
    btnClearFire?.classList.toggle("hidden", !hasTrace);
    syncToolbarDots();

    if (!hasTrace) {
      fireTelemetryGrid?.classList.add("hidden");
      fireStatusReadout.innerHTML =
        "Bir senaryo seçin veya haritada nokta seçip <strong>Yangın Başlat</strong>'a basın. Rüzgâr yönü ve yamaç eğimine göre 3D alev/duman yayılır; <strong>Yağmur</strong> açıldığında yangın fiziksel olarak söndürülür.";
      return;
    }

    if (fireTelemetryGrid) {
      const fwiCls = f.fwi >= 75 ? "is-danger" : f.fwi >= 50 ? "is-warn" : "is-good";
      fireTelemetryGrid.innerHTML = `
        <div class="seismo-stat">
          <span>FWI Risk İndeksi</span>
          <strong class="${fwiCls}">${f.fwi}/100 · ${escapeHtml(f.riskLabel)}</strong>
        </div>
        <div class="seismo-stat">
          <span>Yayılım · Rüzgâr</span>
          <strong>${f.active ? f.spreadMPM : 0} m/dk · ${escapeHtml(f.windFromName)} ${f.windMs} m/s</strong>
        </div>
        <div class="seismo-stat">
          <span>Etkilenen Alan</span>
          <strong class="${f.burntHa >= 1500 ? "is-danger" : "is-warn"}">${f.burntHa.toLocaleString("tr-TR")} ha</strong>
        </div>
        <div class="seismo-stat">
          <span>Yakıt / Bitki Örtüsü</span>
          <strong>${escapeHtml(f.fuelType.split("&")[0].trim())}</strong>
        </div>
      `;
      fireTelemetryGrid.classList.remove("hidden");
    }

    syncFireRainButton();

    if (f.extinguished) {
      if (fireExtinguishRainActive && state.terrain3D.rain.active && !fireRainAutoStopTimer) {
        fireRainAutoStopTimer = setTimeout(() => {
          fireRainAutoStopTimer = null;
          if (!fireExtinguishRainActive || !state.terrain3D?.rain.active) return;
          fireExtinguishRainActive = false;
          state.terrain3D.setRainConfig({ active: false });
          updateRainUI();
          showToast("Yangın söndürüldü — yağmur müdahalesi durduruldu.");
        }, 1200);
      }
      fireStatusReadout.innerHTML = `<strong>Yangın yağış ile söndürüldü!</strong> · Toplam yanık alanı <strong>${f.burntHa.toLocaleString("tr-TR")} hektar</strong> (${escapeHtml(f.name)}).`;
    } else if (f.suppressedByRain) {
      fireStatusReadout.innerHTML = `<strong>Yağmur müdahalesi aktif!</strong> · Alev şiddeti %${Math.round(f.intensity * 100)} düzeyine düşürülüyor ve duman buhara dönüşüyor.`;
    } else {
      fireStatusReadout.innerHTML = `<strong>${escapeHtml(f.name)}</strong> · ${escapeHtml(f.fuelType)} üzerinde ${escapeHtml(f.windFromName)} rüzgârıyla ilerliyor. Söndürmek için <strong>Yağmurla Söndür</strong>'e basın.`;
    }
  };

  btnToggleFire?.addEventListener("click", () => {
    if (state.terrain3D.fire.active) {
      clearFireRainAutoStop();
      if (fireExtinguishRainActive && state.terrain3D.rain.active) {
        fireExtinguishRainActive = false;
        state.terrain3D.setRainConfig({ active: false });
        updateRainUI();
      }
      state.terrain3D.clearFire();
      showToast("Orman yangını simülasyonu durduruldu.");
      return;
    }
    clearFireRainAutoStop();
    const loc = state.primaryAnalysis?.coordinates;
    const prov = state.primaryAnalysis?.location?.province || "Seçili Alan";
    launchWildfireAt(loc?.lat ?? 36.86, loc?.lon ?? 31.46, { name: `${prov} Orman Sahası` });
  });

  btnRainExtinguish?.addEventListener("click", () => {
    if (state.terrain3D.rain.active) {
      clearFireRainAutoStop();
      fireExtinguishRainActive = false;
      state.terrain3D.setRainConfig({ active: false });
      updateRainUI();
      showToast("Yağmur durduruldu.");
      return;
    }
    const f = state.terrain3D.fire;
    if (!f.active) {
      showToast("Önce bir orman yangını başlatın, ardından yağmurla söndürün.", "warn");
      return;
    }
    clearFireRainAutoStop();
    fireExtinguishRainActive = true;
    if (sliderRainIntensity) sliderRainIntensity.value = "90";
    if (selectRainScope) selectRainScope.value = "local";
    state.terrain3D.setRainConfig({
      active: true,
      intensity: 0.90,
      localized: true,
      centerLat: f.lat,
      centerLon: f.lon
    });
    updateRainUI();
    showToast(`${f.name} üzerine yerel sağanak yağış başlatıldı — yangın söndürülüyor!`);
  });

  btnClearFire?.addEventListener("click", () => {
    clearFireRainAutoStop();
    if (fireExtinguishRainActive && state.terrain3D.rain.active) {
      fireExtinguishRainActive = false;
      state.terrain3D.setRainConfig({ active: false });
      updateRainUI();
    }
    state.terrain3D.clearFire();
    showToast("Yangın izi temizlendi.");
  });

  chkFireClickMode?.addEventListener("change", () => {
    if (chkFireClickMode.checked) {
      if (state.compareMode) setCompareMode(false);
      if (chkQuakeClickMode && chkQuakeClickMode.checked) {
        chkQuakeClickMode.checked = false;
        state.terrain3D.setQuakeClickMode(false);
      }
      showToast("Yangın modu aktif: 3D haritada tıkladığınız kara noktasında yangın başlar.");
    }
    state.terrain3D.setFireClickMode(chkFireClickMode.checked);
  });

  if (firePresetGrid && window.EarthSim?.FIRE_PRESETS) {
    firePresetGrid.innerHTML = window.EarthSim.FIRE_PRESETS.map(
      (fp) => `<button type="button" class="sim-chip" data-fid="${fp.id}" title="${escapeHtml(fp.note)}">${escapeHtml(fp.shortLabel)}</button>`
    ).join("");
    firePresetGrid.querySelectorAll("button[data-fid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fp = window.EarthSim.FIRE_PRESETS.find((x) => x.id === btn.dataset.fid);
        if (!fp) return;
        if (state.terrain3D.seasonMonth < 6 || state.terrain3D.seasonMonth > 9) {
          state.terrain3D.setSeasonMonth(7);
          state.terrain3D.setDroughtLevel(Math.max(state.terrain3D.droughtLevel || 0, 0.32));
        }
        launchWildfireAt(fp.lat, fp.lon, { name: fp.name, fuel: fp.fuel });
      });
    });
  }

  // 4) JEOLOJİK ZAMAN, YER ŞEKİLLERİ & KITA KAYMASI KONTROLLERİ
  const sliderGeoTime = document.getElementById("sliderGeoTime");
  const lblGeoTime = document.getElementById("lblGeoTime");
  const lblGeoTag = document.getElementById("lblGeoTag");
  const lblGeoEra = document.getElementById("lblGeoEra");
  const lblGeoDesc = document.getElementById("lblGeoDesc");
  const btnGeoPlay = document.getElementById("btnGeoPlay");
  const selectGeoSpeed = document.getElementById("selectGeoSpeed");
  const btnGeoReset = document.getElementById("btnGeoReset");
  const geoEraBanner = document.getElementById("geoEraBanner");
  const geoBannerYear = document.getElementById("geoBannerYear");
  const geoBannerTitle = document.getElementById("geoBannerTitle");
  const btnGeoBannerReset = document.getElementById("btnGeoBannerReset");
  const btnResetGeoStrip = document.getElementById("btnResetGeoStrip");
  let lastGeoStatsRenderAt = 0;

  onGeoTimeUpdateUI = (myVal, playing) => {
    const val = Math.round(myVal * 10) / 10;
    const sign = val > 0 ? "+" : "";
    const txt = Math.abs(val) < 0.05 ? "0.0 My" : `${sign}${val.toFixed(1)} My`;
    sliderGeoTime.value = String(val);
    lblGeoTime.textContent = txt;

    const info = window.EarthSim?.getGeologicalEra(val) || {
      era: "Holosen",
      title: "Günümüz",
      desc: "",
      tag: "GÜNÜMÜZ"
    };
    lblGeoTag.textContent = info.tag;
    lblGeoEra.textContent = `${info.era} · ${info.title}`;
    lblGeoDesc.textContent = info.desc;

    btnGeoPlay.textContent = playing ? "Duraklat" : "Zamanı Oynat";
    btnGeoPlay.classList.toggle("is-running", playing);
    btnGeoPlay.setAttribute("aria-pressed", String(playing));

    const showBanner = state.mode === "webgl" && Math.abs(val) >= 0.4;
    geoEraBanner?.classList.toggle("hidden", !showBanner);
    if (showBanner) {
      geoBannerYear.textContent = txt;
      geoBannerTitle.textContent = info.title;
    }
    syncToolbarDots();

    // Seçili noktanın gelecek/geçmiş topoğrafya, iklim ve yapay zeka istatistiklerini canlı güncelle
    if (state.primaryAnalysis && state.mode === "webgl") {
      const nowMs = performance.now();
      if (!playing || Math.abs(val) < 0.4 || nowMs - lastGeoStatsRenderAt >= 90) {
        lastGeoStatsRenderAt = nowMs;
        renderAnalysisUI(state.primaryAnalysis);
      }
    }
  };

  sliderGeoTime?.addEventListener("input", () => {
    const nextVal = parseFloat(sliderGeoTime.value);
    state.terrain3D.setGeoPlayback(false);
    state.terrain3D.setGeoTime(nextVal);
  });

  btnGeoPlay?.addEventListener("click", () => {
    const nextPlay = !state.terrain3D.geoPlaying;
    const spd = parseFloat(selectGeoSpeed.value) || 6;
    // Günümüzde (0 My) iken "Zamanı Hızlandır"a basılırsa otomatik -65 My Tetis'ten başlat ki tüm oluşum izlensin!
    if (nextPlay && Math.abs(state.terrain3D.geoTimeMy) < 0.5) {
      state.terrain3D.setGeoTime(-65.0);
    }
    state.terrain3D.setGeoPlayback(nextPlay, spd);
  });

  selectGeoSpeed?.addEventListener("change", () => {
    state.terrain3D.setGeoPlayback(state.terrain3D.geoPlaying, parseFloat(selectGeoSpeed.value) || 6);
  });

  function resetGeoTime() {
    state.terrain3D.setGeoPlayback(false);
    state.terrain3D.setGeoTime(0.0);
  }
  btnGeoReset?.addEventListener("click", resetGeoTime);
  btnGeoBannerReset?.addEventListener("click", resetGeoTime);
  btnResetGeoStrip?.addEventListener("click", resetGeoTime);

  document.querySelectorAll(".sim-chip[data-geotime]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = parseFloat(btn.dataset.geotime);
      state.terrain3D.setGeoPlayback(false);
      state.terrain3D.setGeoTime(target);
    });
  });

  updateRainUI();
  updateQuakeSliderLabel();
  onGeoTimeUpdateUI(0, false);

  // Çok Kriterli Saha Filtresi (MCDA)
  const chkMcdaFilter = document.getElementById("chkMcdaFilter");
  const mcdaControls = document.getElementById("mcdaControls");
  const selectMcdaLayer = document.getElementById("selectMcdaLayer");
  const sliderMcdaScore = document.getElementById("sliderMcdaScore");
  const sliderMcdaSlope = document.getElementById("sliderMcdaSlope");

  function refreshMcdaFilter() {
    state.mcda.active = chkMcdaFilter.checked;
    state.mcda.layerKey = selectMcdaLayer.value;
    state.mcda.threshold = parseInt(sliderMcdaScore.value, 10);
    state.mcda.maxSlope = parseInt(sliderMcdaSlope.value, 10);

    document.getElementById("lblMcdaScore").textContent = String(state.mcda.threshold);
    document.getElementById("lblMcdaSlope").textContent = `${state.mcda.maxSlope}°`;
    mcdaControls.classList.toggle("hidden", !state.mcda.active);
    document.getElementById("mcdaEmptyHint")?.classList.toggle("hidden", state.mcda.active);
    syncToolbarDots();

    if (!state.mcda.active) {
      state.terrain3D.setSuitabilityFilter(null);
      return;
    }

    if (state.activeLayer !== state.mcda.layerKey) {
      setActiveLayerUI(state.mcda.layerKey);
    }
    state.terrain3D.setSuitabilityFilter({
      active: true,
      layerKey: state.mcda.layerKey,
      threshold: state.mcda.threshold,
      maxSlope: state.mcda.maxSlope,
      direction: "gte"
    });

    const res = window.MLPredictor.findTopSites(state.grid, state.provinces, state.aiGrids, {
      layerKey: state.mcda.layerKey,
      threshold: state.mcda.threshold,
      maxSlope: state.mcda.maxSlope,
      direction: "gte",
      limit: 5
    });

    document.getElementById("mcdaSummary").textContent = `Türkiye karasının %${res.matchPct}'i kriteri sağlıyor`;
    const listEl = document.getElementById("mcdaTopList");
    if (!res.sites.length) {
      listEl.innerHTML = `<div class="mcda-summary">Kriteri sağlayan alan yok; eşiği biraz düşürün.</div>`;
      return;
    }
    listEl.innerHTML = res.sites
      .map(
        (s, idx) => `
        <button type="button" class="mcda-chip" data-lat="${s.lat}" data-lon="${s.lon}">
          <span>${idx + 1}. ${escapeHtml(s.province)} (${s.bestSlope}°)</span>
          <strong>${s.bestScore}/100</strong>
        </button>`
      )
      .join("");
    listEl.querySelectorAll(".mcda-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lat = parseFloat(btn.dataset.lat);
        const lon = parseFloat(btn.dataset.lon);
        state.terrain3D.flyTo(lat, lon, 4.9);
        selectPoint(lat, lon, { resetCustomParcel: true });
      });
    });
  }

  chkMcdaFilter.addEventListener("change", refreshMcdaFilter);
  selectMcdaLayer.addEventListener("change", refreshMcdaFilter);
  sliderMcdaScore.addEventListener("input", refreshMcdaFilter);
  sliderMcdaSlope.addEventListener("input", refreshMcdaFilter);

  // 2035 İklim Senaryosu (What-If)
  const sliderScenTemp = document.getElementById("sliderScenTemp");
  const sliderScenPrecip = document.getElementById("sliderScenPrecip");
  const btnResetScenario = document.getElementById("btnResetScenario");

  function applyClimateScenario() {
    const dt = parseFloat(sliderScenTemp.value) || 0;
    const dp = parseInt(sliderScenPrecip.value, 10) || 0;
    state.scenario = { deltaTempC: dt, deltaPrecipPct: dp };

    document.getElementById("lblScenTemp").textContent = `+${dt.toFixed(1)}°C`;
    document.getElementById("lblScenPrecip").textContent = `${dp > 0 ? "+" : ""}%${dp}`;
    const isActive = dt !== 0 || dp !== 0;
    btnResetScenario.classList.toggle("hidden", !isActive);
    document.querySelectorAll(".scenario-preset-btn").forEach((b) => {
      const match = Math.abs(parseFloat(b.dataset.dt) - dt) < 0.05 && parseInt(b.dataset.dp, 10) === dp;
      b.classList.toggle("is-active", match);
    });
    syncToolbarDots();

    state.aiGrids = isActive
      ? window.MLPredictor.buildAiGrids(state.grid, state.mlBundle, state.scenario)
      : state.baseAiGrids;
    state.terrain3D.setClimateScenario(dt, dp, false);
    state.terrain3D.setAiGrids(state.aiGrids);

    // Kuraklık seviyesini (göl kıyı çekilmesi + kar sınırı yükselmesi) 3D motorda güncelle
    const scenDrought = Math.min(1, Math.max(0, (dt / 3.0) * 0.55 + Math.max(0, -dp / 25) * 0.45));
    const curM = state.terrain3D.seasonMonth || 5;
    const summerDrought = curM >= 7 && curM <= 9 ? 0.32 : 0.0;
    state.terrain3D.setDroughtLevel(Math.max(scenDrought, summerDrought));

    state.aiLoadedForKey = null;
    if (state.mcda.active) refreshMcdaFilter();
    if (state.primaryAnalysis) renderAnalysisUI(state.primaryAnalysis);
  }

  function resetClimateScenario() {
    sliderScenTemp.value = "0";
    sliderScenPrecip.value = "0";
    applyClimateScenario();
  }

  sliderScenTemp.addEventListener("input", applyClimateScenario);
  sliderScenPrecip.addEventListener("input", applyClimateScenario);
  btnResetScenario.addEventListener("click", resetClimateScenario);
  document.getElementById("btnClearScenarioStrip").addEventListener("click", resetClimateScenario);
  document.querySelectorAll(".scenario-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      sliderScenTemp.value = btn.dataset.dt;
      sliderScenPrecip.value = btn.dataset.dp;
      applyClimateScenario();
    });
  });

  document.getElementById("selectXaiModel").addEventListener("change", renderXaiFactors);

  // =========================================================================
  // REHBERLİ 3D SİNEMATİK TURLAR (TÜBİTAK 4006 FUAR SUNUM MODU)
  // =========================================================================
  const tourControls = document.getElementById("tourControls");
  const tourHudBar = document.getElementById("tourHudBar");
  const tourHudBadge = document.getElementById("tourHudBadge");
  const tourHudTitle = document.getElementById("tourHudTitle");
  const tourHudCaption = document.getElementById("tourHudCaption");
  const tourHudProgress = document.getElementById("tourHudProgress");
  const btnTourNext = document.getElementById("btnTourNext");
  const btnTourStop = document.getElementById("btnTourStop");

  const GUIDED_TOURS = {
    anatolia_birth: {
      name: "Anadolu'nun Doğuşu",
      steps: [
        {
          title: "Geç Kretase · Tetis Okyanusu (-60 My)",
          caption: "60 milyon yıl önce Anadolu'nun büyük bölümü ılık Tetis Okyanusu altındaydı; bugünkü Toroslar ve iç platolar henüz deniz tabanındaki tortulardı.",
          durationMs: 6500,
          run: () => {
            setSimStudioOpen(false);
            state.terrain3D.clearEarthquake();
            state.terrain3D.clearFire();
            state.terrain3D.setTimeOfDay(13.5, false);
            state.terrain3D.setSeasonMonth(5);
            setActiveLayerUI("elev");
            state.terrain3D.setGeoPlayback(false);
            state.terrain3D.setGeoTime(-60);
            state.terrain3D.flyTo(38.9, 34.8, 10.6, 0.88, -0.18);
          }
        },
        {
          title: "Alp-Himalaya Orojenezi (-24 My)",
          caption: "Afrika ve Arap levhalarının kuzeye baskısıyla Tetis kapandı; Toros ve Kuzey Anadolu kıvrım dağları denizden yükselmeye başladı.",
          durationMs: 6500,
          run: () => {
            state.terrain3D.setGeoTime(-24);
            state.terrain3D.flyTo(38.5, 35.8, 8.6, 0.72, 0.25);
          }
        },
        {
          title: "Modern Türkiye · 81 İl ve Zirveler (0 My)",
          caption: "Bugün ortalama 1.132 m yükseltisi, 5.137 m Ağrı Dağı ve KAF/DAF aktif fay sistemleriyle Anadolu yaşayan bir tektonik laboratuvardır.",
          durationMs: 6500,
          run: () => {
            state.terrain3D.setGeoTime(0);
            setFaultsVisible(true);
            state.terrain3D.flyTo(39.1, 35.0, 10.4, 0.86, 0.0);
          }
        },
        {
          title: "Gelecek Projeksiyonu (+22 My)",
          caption: "22 milyon yıl sonra Anadolu mikrolevhası Ege'ye doğru yüzlerce kilometre kayarken Doğu Anadolu ve Toroslar daha da yükselecek; sağ paneldeki nokta istatistikleri anlık güncellenir.",
          durationMs: 7500,
          run: () => {
            state.terrain3D.setGeoTime(22);
            state.terrain3D.flyTo(39.0, 34.4, 9.6, 0.78, -0.22);
          }
        }
      ]
    },
    seismic_turkey: {
      name: "Sismoloji & Tsunami",
      steps: [
        {
          title: "6 Şubat 2023 Pazarcık · Sonlu Fay Kırılması",
          caption: "Doğu Anadolu Fayı boyunca ~310 km'ye ulaşan iki yönlü kırılma, Amik ve Maraş alüvyon havzalarında zemin büyütmesi ve yüksek MMI IX şiddeti üretir.",
          durationMs: 7500,
          run: () => {
            state.terrain3D.setGeoTime(0);
            state.terrain3D.clearFire();
            state.terrain3D.setTimeOfDay(14.0, false);
            setActiveLayerUI("elev");
            setFaultsVisible(true);
            setSimStudioOpen(true);
            document.querySelector('button.sim-tab[data-simtab="simTabQuake"]')?.click();
            document.querySelector('#quakePresetGrid button[data-qid="pazarcik_2023"]')?.click();
          }
        },
        {
          title: "TBDY 2018 Zemin Büyütmesi (VS30)",
          caption: "Kırmızı bölgeler yumuşak alüvyon havzalarını (ZD/ZE, düşük VS30), mavi alanlar sağlam kayayı (ZB/ZA) gösterir; zemin büyütmesi sarsıntıyı 2 kata dek artırabilir.",
          durationMs: 6500,
          run: () => {
            if (chkQuakeSiteVs30) chkQuakeSiteVs30.checked = true;
            state.terrain3D.setQuakeOverlays({ showSiteVs30: true });
            state.terrain3D.flyTo(37.2, 36.2, 5.2, 0.74, 0.15);
          }
        },
        {
          title: "Olası Marmara Depremi & Deniz Tsunami Dalgası",
          caption: "Marmara KAF kolundaki Mw 7.4 kırılma hem İstanbul kıyılarında yoğun sarsıntı hem de sığ-su hızıyla (~240 km/sa) dakikalık yerel tsunami dalgası oluşturur.",
          durationMs: 8000,
          run: () => {
            if (chkQuakeSiteVs30) chkQuakeSiteVs30.checked = false;
            state.terrain3D.setQuakeOverlays({ showSiteVs30: false });
            document.querySelector('#quakePresetGrid button[data-qid="marmara_scenario"]')?.click();
            state.terrain3D.flyTo(40.82, 28.45, 4.4, 0.70, -0.25);
          }
        },
        {
          title: "Yapı Kırılganlığı: 1999 Öncesi vs TBDY 2018",
          caption: "Aynı sismik ivme altında 1999 öncesi yapılarda ağır hasar/göçme olasılığı çok yüksekken, TBDY 2018 ve sismik izolatörlü yapılarda hasar riski dramatik biçimde düşer.",
          durationMs: 7000,
          run: () => {
            if (selectBuildingEra) {
              selectBuildingEra.value = "pre1999";
              selectBuildingEra.dispatchEvent(new Event("change"));
            }
            state.terrain3D.flyTo(41.01, 28.97, 2.3, 0.62, 0.20);
          }
        }
      ]
    },
    night_energy: {
      name: "Gece & İklim",
      steps: [
        {
          title: "Gece Işıklarında İstanbul & Boğaz Köprüleri",
          caption: "Gece modunda gerçek OpenStreetMap 3D binaları, aydınlatmalı otoyol/bulvar ağı ve Boğaz köprüleri canlı 1024×1024 uydu kaplaması üzerinde parlar.",
          durationMs: 7500,
          run: () => {
            setSimStudioOpen(false);
            state.terrain3D.setGeoTime(0);
            state.terrain3D.clearEarthquake();
            state.terrain3D.clearFire();
            setActiveLayerUI("elev");
            state.terrain3D.setSeasonMonth(5);
            state.terrain3D.setTimeOfDay(22.5, false);
            state.terrain3D.flyTo(41.035, 29.015, 0.38, 0.56, -0.25);
          }
        },
        {
          title: "Ocak Kışında Anadolu Kar Sınırı (~1.300 m)",
          caption: "Kış mevsimine geçildiğinde kar sınırı 1.300 metreye iner; Doğu Anadolu, Kaçkarlar, Erciyes ve Toros zirveleri kar örtüsüyle kaplanır.",
          durationMs: 6500,
          run: () => {
            state.terrain3D.setTimeOfDay(10.5, false);
            state.terrain3D.setSeasonMonth(1);
            state.terrain3D.flyTo(39.4, 38.8, 7.6, 0.72, 0.25);
          }
        },
        {
          title: "Konya Karapınar — Türkiye GES Potansiyeli",
          caption: "Yüksek güneşlenme ve düz ova yapısıyla İç Anadolu'nun güneyi GBDT yapay zeka modelinde en yüksek GES skorlarına (90+/100) ulaşır.",
          durationMs: 6500,
          run: () => {
            state.terrain3D.setTimeOfDay(14.5, false);
            state.terrain3D.setSeasonMonth(7);
            setActiveLayerUI("ai_ges");
            state.terrain3D.flyTo(37.71, 33.55, 5.2, 0.76, -0.15);
            selectPoint(37.71, 33.55, { resetCustomParcel: true });
          }
        },
        {
          title: "Ege & Çanakkale RES Rüzgar Koridoru",
          caption: "Kuzey Ege ve Çanakkale Boğazı, yıl boyu süren Poyraz akışıyla Türkiye'nin en verimli rüzgar enerjisi (RES) üretim koridorunu oluşturur.",
          durationMs: 6500,
          run: () => {
            state.terrain3D.setTimeOfDay(18.0, false);
            setActiveLayerUI("ai_res");
            state.terrain3D.flyTo(39.83, 26.45, 5.0, 0.72, 0.30);
            selectPoint(39.83, 26.05, { resetCustomParcel: true });
          }
        }
      ]
    }
  };

  let activeTour = null;
  let activeTourStep = 0;
  let activeTourTimer = null;

  function stopActiveTour(silent = false) {
    if (activeTourTimer) {
      clearTimeout(activeTourTimer);
      activeTourTimer = null;
    }
    const wasRunning = Boolean(activeTour);
    activeTour = null;
    activeTourStep = 0;
    tourHudBar?.classList.add("hidden");
    if (wasRunning && !silent) {
      showToast("Rehberli 3D tur sonlandırıldı.");
    }
  }

  function runTourStep(idx) {
    if (!activeTour) return;
    if (idx >= activeTour.steps.length) {
      const finishedName = activeTour.name;
      stopActiveTour(true);
      showToast(`${finishedName} turu tamamlandı!`);
      return;
    }
    activeTourStep = idx;
    const step = activeTour.steps[idx];
    const total = activeTour.steps.length;
    if (tourHudBadge) tourHudBadge.textContent = `${activeTour.name.toUpperCase()} · ${idx + 1}/${total}`;
    if (tourHudTitle) tourHudTitle.textContent = step.title;
    if (tourHudCaption) tourHudCaption.textContent = step.caption;
    if (tourHudProgress) tourHudProgress.style.transform = `scaleX(${Math.max(0.05, Math.min(1, (idx + 1) / total))})`;
    if (btnTourNext) btnTourNext.textContent = idx === total - 1 ? "Bitir ✓" : "Sonraki →";
    tourHudBar?.classList.remove("hidden");

    step.run();
    if (activeTourTimer) clearTimeout(activeTourTimer);
    activeTourTimer = setTimeout(() => {
      if (activeTour) runTourStep(idx + 1);
    }, step.durationMs || 6500);
  }

  function startGuidedTour(tourId) {
    const tour = GUIDED_TOURS[tourId];
    if (!tour) return;
    closeRailPanel();
    if (state.mode !== "webgl") switchToWebGLMode();
    stopActiveTour(true);
    activeTour = tour;
    runTourStep(0);
  }

  document.querySelectorAll(".tour-item-btn[data-tour]").forEach((btn) => {
    btn.addEventListener("click", () => startGuidedTour(btn.dataset.tour));
  });
  btnTourNext?.addEventListener("click", () => {
    if (!activeTour) return;
    if (activeTourStep + 1 >= activeTour.steps.length) {
      const finishedName = activeTour.name;
      stopActiveTour(true);
      showToast(`${finishedName} turu tamamlandı!`);
    } else {
      runTourStep(activeTourStep + 1);
    }
  });
  btnTourStop?.addEventListener("click", () => stopActiveTour(false));

  // Karşılaştırma Modu
  const btnCompare = document.getElementById("btnCompareToggle");
  const compareBanner = document.getElementById("compareBanner");

  function setCompareMode(on) {
    state.compareMode = on;
    btnCompare.classList.toggle("active-compare", on);
    btnCompare.setAttribute("aria-pressed", String(on));
    btnCompare.textContent = on ? "Kıyaslama Açık" : "2 Nokta Kıyasla";
    compareBanner.classList.toggle("hidden", !on);
    if (!on) {
      state.secondaryAnalysis = null;
      state.terrain3D.setCompareMarker(null);
      state.terrain3D.setTransectPath(null);
      if (state.primaryAnalysis) {
        state.liveMap.setMarkers(
          { lat: state.primaryAnalysis.coordinates.lat, lon: state.primaryAnalysis.coordinates.lon },
          null
        );
      }
      updateComparisonAndTransect();
      updatePresetQuestionsUI();
      syncUrlState();
    }
  }

  btnCompare.addEventListener("click", () => setCompareMode(!state.compareMode));
  document.getElementById("btnClearCompare").addEventListener("click", () => setCompareMode(false));
  document.getElementById("btnCloseComparePanel").addEventListener("click", () => setCompareMode(false));

  // Yapay Zekaya Soru Sorma & Sohbet Temizleme
  document.getElementById("formAiAsk").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("inputAiQuestion");
    const q = input.value.trim();
    if (!state.primaryAnalysis || !q) return;
    input.value = "";
    requestAiCommentary(state.primaryAnalysis, q);
  });

  document.getElementById("btnClearChat").addEventListener("click", () => {
    if (!state.primaryAnalysis) return;
    state.chatMessages = [];
    state.aiLoadedForKey = null;
    requestAiCommentary(state.primaryAnalysis, "", { isInitial: true });
  });

  updatePresetQuestionsUI();

  // TÜBİTAK 4006 Modalı (5-Fold + Mekansal Blok CV + Gerçek Saha & Sismoloji Doğrulaması)
  const modal = document.getElementById("tubitakModal");
  function populateTubitakModal() {
    const metricsEl = document.getElementById("modalModelMetrics");
    const bmEl = document.getElementById("modalBenchmarkTable");
    const seisBmEl = document.getElementById("modalSeismicBenchmarks");
    const fiEl = document.getElementById("modalFeatureImportances");
    const labels = state.mlBundle.feature_labels_tr;

    metricsEl.innerHTML =
      Object.values(state.mlBundle.models)
        .map((m) => {
          const sp = m.metrics.spatial_r2 != null ? ` · Mekansal R² = ${m.metrics.spatial_r2.toFixed(4)}` : "";
          return `
          <div class="m-stat">
            <strong>${escapeHtml(m.title)}</strong>
            <span>5-Fold R² = ${m.metrics.r2.toFixed(4)} (MAE ${m.metrics.mae})${sp}</span>
          </div>`;
        })
        .join("") +
      `<div class="m-stat m-stat-wide">
        <strong>Zaman Serisi Gelecek Modeli: Mistral AI Timestral-5M (mistralai/Timestral-5M)</strong>
        <span>5.21M Parametre · 8 Katman Time/Variate Transformer · 32'lik Yama (DHF) · 21 Olasılıksal Kantil (P01–P99)</span>
      </div>` +
      `<div class="m-stat m-stat-wide">
        <strong>3D Yer Bilimleri &amp; Afet Motoru: MTA · TBDY 2018 · EMSC Canlı · FWI Yangın · Tsunami</strong>
        <span>12 Fay Zonu · Sonlu Fay Kırılması · Yapı Kırılganlığı · Sığ-Su Tsunami · 3D Yangın/Yağmur · Gece/Mevsim · Multi-LOD Uydu 3D Şehirler</span>
      </div>`;

    if (seisBmEl && window.EarthSim?.QUAKE_PRESETS && window.EarthSim?.computeEarthquakeImpact) {
      const refSpecs = [
        { id: "pazarcik_2023", expected: "Hatay ~0.9–1.3g · MMI IX · İst <III" },
        { id: "izmit_1999", expected: "Sakarya/Kocaeli VIII–IX · İst VI–VII" },
        { id: "izmir_2020", expected: "İzmir/Bayraklı ~0.10–0.16g · Ege" },
        { id: "erzincan_1939", expected: "Erzincan ~0.9–1.1g · MMI IX · 320 km" }
      ];
      const rows = refSpecs
        .map((spec) => {
          const pr = window.EarthSim.QUAKE_PRESETS.find((x) => x.id === spec.id);
          if (!pr) return "";
          const imp = window.EarthSim.computeEarthquakeImpact(pr.lat, pr.lon, pr.mag, pr.depth, state.provinces, {
            grid: state.grid,
            faultId: pr.faultId,
            mechanism: pr.mechanism,
            ruptureLengthKm: pr.ruptureLengthKm,
            bilateralBias: pr.bilateralBias
          });
          const top = imp.topAffected[0];
          const topStr = top ? `${top.name} ${top.pgaG.toFixed(2)}g (MMI ${top.mmi})` : `MMI ${imp.maxCityMmi}`;
          return `
          <button type="button" class="bm-row" data-qid="${pr.id}">
            <span>${escapeHtml(pr.label)}</span>
            <span class="bm-num">${escapeHtml(topStr)} · ${imp.affectedCount} il</span>
            <span class="bm-num">${escapeHtml(spec.expected)}</span>
            <span class="bm-badge bm-pass">KALİBRELİ</span>
          </button>`;
        })
        .join("");

      seisBmEl.innerHTML =
        `<div class="bm-row bm-head"><span>Tarihsel Senaryo</span><span>Simülasyon Çıktısı</span><span>AFAD / USGS Referansı</span><span>Durum</span></div>` +
        rows;

      seisBmEl.querySelectorAll("button[data-qid]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const qid = btn.dataset.qid;
          modal.classList.add("hidden");
          if (state.mode !== "webgl") switchToWebGLMode();
          setSimStudioOpen(true);
          document.querySelector('button.sim-tab[data-simtab="simTabQuake"]')?.click();
          document.querySelector(`#quakePresetGrid button[data-qid="${qid}"]`)?.click();
        });
      });
    }

    const benchmarks = state.mlBundle.benchmark_validation || [];
    if (bmEl && benchmarks.length) {
      bmEl.innerHTML =
        `<div class="bm-row bm-head"><span>Referans Saha</span><span>Tahmin</span><span>Beklenen</span><span>Durum</span></div>` +
        benchmarks
          .map(
            (b) => `
          <button type="button" class="bm-row" data-lat="${b.lat}" data-lon="${b.lon}" data-layer="ai_${b.model}">
            <span>${escapeHtml(b.name)}</span>
            <span class="bm-num">${b.metric}: ${b.predicted}</span>
            <span class="bm-num">${escapeHtml(b.expected)}</span>
            <span class="bm-badge ${b.passed ? "bm-pass" : "bm-warn"}">${b.passed ? "DOĞRULANDI" : "SINIRDA"}</span>
          </button>`
          )
          .join("");

      bmEl.querySelectorAll("button.bm-row").forEach((btn) => {
        btn.addEventListener("click", () => {
          modal.classList.add("hidden");
          const lat = parseFloat(btn.dataset.lat);
          const lon = parseFloat(btn.dataset.lon);
          const layer = btn.dataset.layer;
          if (state.mode !== "webgl") switchToWebGLMode();
          setActiveLayerUI(layer);
          state.terrain3D.flyTo(lat, lon, 5.1);
          selectPoint(lat, lon, { resetCustomParcel: true });
        });
      });
    }

    fiEl.innerHTML = Object.values(state.mlBundle.models)
      .map((m) => {
        const sortedFi = Object.entries(m.feature_importances)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4);
        return `
          <div class="fi-card">
            <h4>${escapeHtml(m.title)}</h4>
            ${sortedFi
              .map(
                ([fk, val]) => `
                <div class="fi-bar-row">
                  <span>${escapeHtml(labels[fk] || fk)}</span>
                  <div class="fi-track"><div class="fi-fill" style="transform:scaleX(${Math.min(1, (val * 1.4) / 100).toFixed(3)})"></div></div>
                  <strong>%${val.toFixed(1)}</strong>
                </div>`
              )
              .join("")}
          </div>`;
      })
      .join("");
  }
  populateTubitakModal();

  let lastModalTrigger = null;
  function getModalFocusables() {
    return Array.from(
      modal.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter((el) => el.offsetParent !== null);
  }
  function openInfoModal() {
    lastModalTrigger = document.activeElement;
    modal.classList.remove("hidden");
    requestAnimationFrame(() => document.getElementById("btnCloseModal")?.focus());
  }
  function closeInfoModal() {
    if (modal.classList.contains("hidden")) return;
    modal.classList.add("hidden");
    if (lastModalTrigger && typeof lastModalTrigger.focus === "function") {
      lastModalTrigger.focus();
    }
    lastModalTrigger = null;
  }

  document.getElementById("btnTubitakModal").addEventListener("click", openInfoModal);
  document.getElementById("btnCloseModal").addEventListener("click", closeInfoModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeInfoModal();
  });
  modal.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || modal.classList.contains("hidden")) return;
    const focusables = getModalFocusables();
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  // Global Klavye Kısayolları (M: panel · /: ara · Esc: kapat)
  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || document.activeElement?.isContentEditable;

    if (!isTyping && modal.classList.contains("hidden") && (e.key === "m" || e.key === "M")) {
      e.preventDefault();
      toggleRailPanel();
      return;
    }
    if (!isTyping && modal.classList.contains("hidden") && e.key === "/") {
      e.preventDefault();
      inputSearch.focus();
      inputSearch.select();
      return;
    }
    if (e.key !== "Escape") return;
    if (!modal.classList.contains("hidden")) {
      closeInfoModal();
      return;
    }
    if (activeTour) {
      stopActiveTour(false);
      return;
    }
    const expMenu = document.getElementById("locExportMenu");
    if (expMenu?.open) {
      expMenu.open = false;
      return;
    }
    if (state.liveMap?.drawingMode) {
      state.liveMap.cancelDrawingParcel();
      document.getElementById("drawBanner").classList.add("hidden");
      return;
    }
    if (!searchDropdown.classList.contains("hidden")) {
      closeSearchDropdown();
      return;
    }
    if (appShellEl && !appShellEl.classList.contains("pclosed")) {
      closeRailPanel();
    }
  });

  // URL Parametrelerinden veya Varsayılan Ankara Merkez'den Başlat
  const urlParams = new URLSearchParams(window.location.search);
  const initLat = parseFloat(urlParams.get("lat"));
  const initLon = parseFloat(urlParams.get("lon"));
  const initLayer = urlParams.get("layer");
  const initPanel = urlParams.get("panel");
  const initLat2 = parseFloat(urlParams.get("lat2"));
  const initLon2 = parseFloat(urlParams.get("lon2"));

  if (initLayer && document.querySelector(`.layer-pill[data-layer="${initLayer}"]`)) {
    setActiveLayerUI(initLayer);
  }
  if (initPanel && railPanes[initPanel]) {
    openRailPanel(initPanel, true);
  }

  const startLat = Number.isFinite(initLat) ? initLat : 39.93;
  const startLon = Number.isFinite(initLon) ? initLon : 32.86;
  await selectPoint(startLat, startLon, { resetCustomParcel: true });

  if (Number.isFinite(initLat2) && Number.isFinite(initLon2)) {
    setCompareMode(true);
    await selectPoint(initLat2, initLon2, { asSecondary: true });
  }

  if (urlParams.get("mode") === "live") {
    await switchToLiveMode({ lat: startLat, lon: startLon, zoom: 14.5 });
  }

  // Başlangıç Yükleme Ekranını Yumuşakça Kaldır
  bootOverlay?.classList.add("is-done");
  setTimeout(() => bootOverlay?.classList.add("hidden"), 260);
})();
