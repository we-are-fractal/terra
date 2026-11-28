/**
 * TÜR-3D İKLİM AI — Ana Uygulama Denetleyicisi
 * TÜBİTAK 4006 Bilim Fuarı Projesi
 * (3D Kabartma + 3D Uydu/Sokak Hibrit + Adres/Bina/Koordinat Arama + Arazi Gelişimi & Yapay Zeka)
 */
(async function () {
  const state = {
    mode: "webgl", // "webgl" | "live"
    compareMode: false,
    primaryAnalysis: null,
    secondaryAnalysis: null,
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
    aiGrids: null,
    terrain3D: null,
    liveMap: null
  };

  const isLocalBackend = ["localhost", "127.0.0.1"].includes(window.location.hostname);

  // Veri Setlerini Yükle
  let gridRes, provRes, outRes, mlRes;
  try {
    [gridRes, provRes, outRes, mlRes] = await Promise.all([
      fetch("data/turkey_grid.json"),
      fetch("data/provinces.json"),
      fetch("data/turkey_outline.json"),
      fetch("data/ml_models.json")
    ]);
  } catch (_) {
    return;
  }

  state.grid = await gridRes.json();
  state.provinces = await provRes.json();
  state.outline = await outRes.json();
  state.mlBundle = await mlRes.json();
  state.aiGrids = window.MLPredictor.buildAiGrids(state.grid, state.mlBundle);

  function sampleGridElev(lat, lon) {
    const s = window.MLPredictor.quickHoverSample(state.grid, state.provinces, lat, lon);
    return s ? s.elev : 0;
  }

  // Lejant Güncelleyici
  function updateLegendUI(pal) {
    document.getElementById("legendTitle").textContent = pal.title;
    document.getElementById("legendGradient").style.background = pal.css;
    const ticksEl = document.getElementById("legendTicks");
    ticksEl.innerHTML = pal.ticks.map((t) => `<span>${t}</span>`).join("");
  }

  // Hover İmleç Bilgisi (Yalnızca Türkiye Karası Üzerindeyken Sakin Gösterim)
  function handleHover(lat, lon) {
    const wrap = document.getElementById("hoverHud");
    const hud = document.getElementById("hoverCoords");
    const sample = window.MLPredictor.quickHoverSample(state.grid, state.provinces, lat, lon);
    if (!sample) {
      wrap.classList.add("is-idle");
      return;
    }
    wrap.classList.remove("is-idle");
    const kind = sample.isLake ? "İç Göl" : `${sample.elev} m · %${Math.round(Math.tan((sample.slope * Math.PI) / 180) * 100)} eğim`;
    hud.textContent = `${sample.province} · ${kind}`;
  }

  // 3D WebGL Motorunu Başlat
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
      onClick: (lat, lon) => selectPoint(lat, lon, { resetCustomParcel: true })
    }
  );

  // Canlı 3D Uydu & Sokak/Parsel Haritasını Hazırla
  state.liveMap = new window.LiveTerrainMap("liveMapContainer", state.outline, {
    onHover: handleHover,
    onClick: (lat, lon) => selectPoint(lat, lon, { resetCustomParcel: true }),
    onDrawProgress: (count) => {
      document.getElementById("drawStatusText").innerHTML =
        `<strong>Arazi Çiziliyor:</strong> ${count} köşe işaretlendi ${count >= 3 ? "· Tamamla butonuna basabilirsiniz" : "(en az 3 köşe seçin)"}`;
    }
  });

  // Hızlı Konum Seçiciyi Doldur
  function populateLocationDropdown() {
    const sel = document.getElementById("selectLocation");
    const grpLandmarks = document.createElement("optgroup");
    grpLandmarks.label = "Önemli Coğrafi Noktalar";
    for (const lm of state.outline.landmarks) {
      const opt = document.createElement("option");
      opt.value = `${lm.lat},${lm.lon}`;
      opt.textContent = `${lm.name}`;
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

    sel.addEventListener("change", () => {
      if (!sel.value) return;
      const [latS, lonS] = sel.value.split(",");
      const lat = parseFloat(latS);
      const lon = parseFloat(lonS);
      if (state.mode === "webgl") state.terrain3D.flyTo(lat, lon, 5.8);
      else state.liveMap.flyTo(lat, lon, 11.5);
      selectPoint(lat, lon, { resetCustomParcel: true });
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

  function switchToWebGLMode() {
    state.mode = "webgl";
    state.liveMap.cancelDrawingParcel();
    document.getElementById("drawBanner").classList.add("hidden");
    parcelToolbar.classList.add("hidden");
    btnWebGL.classList.add("active");
    btnLive.classList.remove("active");
    liveContainer.classList.add("hidden");
    terrainCanvasEl.classList.remove("hidden");
    overlayCanvasEl.classList.remove("hidden");
    document.getElementById("webglControls").classList.remove("hidden");
    floatingLayersBar.classList.remove("hidden");
    legendBox.classList.remove("hidden");
    state.terrain3D.paused = false;
    state.terrain3D.resize();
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
        alert(
          "Canlı 3D uydu sunucusuna şu an ulaşılamıyor (Çevrimdışı ortam).\n" +
          "3D Harita üzerinde koordinat ve arazi analiziniz kesintisiz devam ediyor!"
        );
        return false;
      }

      state.mode = "live";
      state.terrain3D.paused = true;
      terrainCanvasEl.classList.add("hidden");
      overlayCanvasEl.classList.add("hidden");
      document.getElementById("webglControls").classList.add("hidden");
      floatingLayersBar.classList.add("hidden");
      legendBox.classList.add("hidden");
      parcelToolbar.classList.remove("hidden");
      lblStreetToggle.classList.remove("hidden");

      liveContainer.style.visibility = "visible";
      btnLive.classList.add("active");
      btnWebGL.classList.remove("active");
      state.liveMap.resize();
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

  // Sokak İsimleri Göster/Gizle
  document.getElementById("chkStreetLabels").addEventListener("change", (e) => {
    state.liveMap.setStreetLabelsVisible(e.target.checked);
  });

  // "Araziye Yakınlaş (Sokak/Uydu)" Butonu
  document.getElementById("btnInspectParcel").addEventListener("click", async () => {
    if (!state.primaryAnalysis) return;
    const { lat, lon } = state.primaryAnalysis.coordinates;
    const ok = await switchToLiveMode({ lat, lon, zoom: 16.4 });
    if (ok) {
      activateTab("tabParcelDev");
    }
  });

  // Parsel Büyüklüğü Seçici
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

  // Özel Arazi Sınırı Çizme Aracı
  document.getElementById("btnDrawParcel").addEventListener("click", async () => {
    const focus = state.primaryAnalysis
      ? { lat: state.primaryAnalysis.coordinates.lat, lon: state.primaryAnalysis.coordinates.lon, zoom: 16.2 }
      : null;
    const ok = await switchToLiveMode(focus);
    if (!ok) return;
    document.getElementById("drawBanner").classList.remove("hidden");
    document.getElementById("drawStatusText").innerHTML =
      "<strong>Arazi Çizimi:</strong> Haritada arazinin köşelerine sırayla tıklayın (en az 3 köşe).";
    state.liveMap.startDrawingParcel();
  });

  document.getElementById("btnCancelDraw").addEventListener("click", () => {
    state.liveMap.cancelDrawingParcel();
    document.getElementById("drawBanner").classList.add("hidden");
  });

  document.getElementById("btnFinishDraw").addEventListener("click", async () => {
    const ring = state.liveMap.finishDrawingParcel();
    document.getElementById("drawBanner").classList.add("hidden");
    if (!ring) {
      alert("Arazi oluşturmak için haritada en az 3 köşe noktasına tıklamalısınız.");
      return;
    }
    state.customParcelRing = ring;
    selectParcelSize.value = "custom";
    const pStats = window.SearchAndParcel.computePolygonStats(ring, sampleGridElev);
    await selectPoint(pStats.center_lat, pStats.center_lon, {
      resetCustomParcel: false,
      openParcelTab: true
    });
  });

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

  // =========================================================================
  // AKILLI ARAMA ÇUBUĞU (ADRES, SOKAK, BİNA, KÖY, KOORDİNAT)
  // =========================================================================
  const inputSearch = document.getElementById("inputSearch");
  const btnSearchClear = document.getElementById("btnSearchClear");
  const searchDropdown = document.getElementById("searchDropdown");
  let searchDebounce = null;
  let lastSearchResults = [];

  function renderSearchDropdown(items) {
    lastSearchResults = items;
    if (!items.length) {
      searchDropdown.innerHTML = `<div class="search-item"><span class="search-item-sub">Sonuç bulunamadı. Sokak/ilçe adı veya '39.92, 32.85' gibi koordinat deneyin.</span></div>`;
      searchDropdown.classList.remove("hidden");
      return;
    }

    searchDropdown.innerHTML = items
      .map(
        (it, idx) => `
        <div class="search-item" data-idx="${idx}" role="option">
          <div class="search-item-top">
            <span class="search-item-title">${escapeHtml(it.title)}</span>
            <span class="search-item-badge">${escapeHtml(it.badge)}</span>
          </div>
          <div class="search-item-sub">${escapeHtml(it.subtitle || `${it.lat.toFixed(4)}°K, ${it.lon.toFixed(4)}°D`)}</div>
        </div>`
      )
      .join("");
    searchDropdown.classList.remove("hidden");

    searchDropdown.querySelectorAll(".search-item[data-idx]").forEach((el) => {
      el.addEventListener("click", () => {
        const chosen = lastSearchResults[parseInt(el.dataset.idx, 10)];
        if (chosen) applySearchResult(chosen);
      });
    });
  }

  async function applySearchResult(item) {
    searchDropdown.classList.add("hidden");
    inputSearch.value = item.title;
    btnSearchClear.classList.remove("hidden");

    if (item.polygonRing) {
      state.customParcelRing = item.polygonRing;
      selectParcelSize.value = "custom";
    } else {
      state.customParcelRing = null;
      if (selectParcelSize.value === "custom") selectParcelSize.value = "10";
    }

    // Eğer sokak, bina, parsel veya doğrudan koordinat arandıysa otomatik olarak 3D Uydu & Arazi sokak görünümüne yakınlaş!
    if (item.isParcelLevel) {
      const switched = await switchToLiveMode({ lat: item.lat, lon: item.lon, zoom: item.zoom || 16.4 });
      if (!switched) {
        state.terrain3D.flyTo(item.lat, item.lon, 4.2);
      }
      await selectPoint(item.lat, item.lon, {
        resetCustomParcel: !item.polygonRing,
        presetAddress: [item.title, item.subtitle].filter(Boolean).join(" — "),
        openParcelTab: true
      });
    } else {
      if (state.mode === "webgl") state.terrain3D.flyTo(item.lat, item.lon, 5.2);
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
      searchDropdown.classList.add("hidden");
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

  document.getElementById("searchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = inputSearch.value.trim();
    if (!val) return;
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
    searchDropdown.classList.add("hidden");
    inputSearch.focus();
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrapper")) {
      searchDropdown.classList.add("hidden");
    }
  });

  // Koordinat Kopyalama Kısayolu
  document.getElementById("locCoords").addEventListener("click", () => {
    if (!state.primaryAnalysis) return;
    const { lat, lon } = state.primaryAnalysis.coordinates;
    navigator.clipboard?.writeText(`${lat}, ${lon}`);
    const el = document.getElementById("locCoords");
    const prev = el.textContent;
    el.textContent = "Kopyalandı";
    setTimeout(() => {
      el.textContent = prev;
    }, 1300);
  });

  // =========================================================================
  // KOORDİNAT ANALİZİ, TERS ADRESLEME VE ARAZİ GELİŞİM GRAFİĞİ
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

  async function selectPoint(lat, lon, opts = {}) {
    const preferOnline = state.mode === "live";
    const result = await fetchPointAnalysis(lat, lon, preferOnline);
    if (!result || !result.in_turkey) {
      const wrap = document.getElementById("hoverHud");
      wrap.classList.remove("is-idle");
      document.getElementById("hoverCoords").textContent = "Türkiye kara sınırları içinde bir nokta seçin";
      return;
    }

    if (state.compareMode && state.primaryAnalysis && !opts.openParcelTab) {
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
      renderComparisonTable();
      activateTab("tabAiExpert");
      const det = document.getElementById("detailsClimateCompare");
      if (det) {
        det.open = true;
        drawClimagram(state.primaryAnalysis.monthly);
      }
      return;
    }

    if (opts.resetCustomParcel) {
      state.customParcelRing = null;
      if (selectParcelSize.value === "custom") {
        selectParcelSize.value = String(state.parcelDonum);
      }
    }

    state.primaryAnalysis = result;
    state.terrain3D.setSelectedMarker(result.coordinates.lat, result.coordinates.lon, result.metrics.elevation_m);
    state.liveMap.setMarkers(
      { lat: result.coordinates.lat, lon: result.coordinates.lon },
      state.secondaryAnalysis
        ? { lat: state.secondaryAnalysis.coordinates.lat, lon: state.secondaryAnalysis.coordinates.lon }
        : null
    );
    updateParcelOverlayOnMap();

    renderAnalysisUI(result);
    if (opts.openParcelTab) {
      activateTab("tabParcelDev");
    }

    // Açık Adres / Sokak / Köy Bilgisini Güncelle
    const addrEl = document.getElementById("locAddressLine");
    if (opts.presetAddress) {
      state.currentAddress = opts.presetAddress;
      addrEl.textContent = opts.presetAddress;
    } else {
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
    requestAiCommentary(result, "");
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
        badgeEl.textContent = `${dev.timestral.modelId} · P10–P90 Olasılıksal Bant`;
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

    document.getElementById("statFrostGdd").textContent = `${st.frost_days} gün · GDD ${st.gdd_annual.toLocaleString("tr-TR")}`;
    document.getElementById("statDeltaElev").textContent = `~${st.delta_elev_m} m · ${st.grading_class.split("—")[0].trim()}`;
    document.getElementById("statDecadeTrend").textContent = `${st.temp_2035 ?? ""} °C (Yeşil: ${st.veg_current}→${st.veg_2035})`;

    document.getElementById("devSummaryText").innerHTML = formatMarkdownBold(dev.summary_text);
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

      if (i === 0 || i === lastHist || i === series.length - 1 || i % 3 === 0) {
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

  // Gelişim Grafiği Yuvarlakları (Noktalar) Üzerinde Sıcaklık & Veri İpucu (Hover Tooltip)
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
      document.querySelectorAll(".dev-metric-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.activeDevMetric = btn.dataset.devmetric;
      drawDevelopmentChart();
    });
  });

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatMarkdownBold(text) {
    return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  }

  async function requestAiCommentary(analysis, question) {
    const bodyEl = document.getElementById("aiReportBody");
    const badgeEl = document.getElementById("aiEngineBadge");
    bodyEl.textContent = "Arazi verileri değerlendiriliyor...";

    try {
      const res = await fetch("/api/ai-comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ analysis, question })
      });
      if (res.ok) {
        const data = await res.json();
        badgeEl.textContent = data.mode === "gemini_live" ? "Gemini Canlı AI" : "Uzman AI";
        bodyEl.innerHTML = formatMarkdownBold(data.text);
        return;
      }
    } catch (_) {
      // Çevrimdışıysa tarayıcı içi uzman motoruna geç
    }

    const data = await window.MLPredictor.generateExpertCommentBrowser(analysis, question);
    badgeEl.textContent = "Uzman AI";
    bodyEl.innerHTML = formatMarkdownBold(data.text);
  }

  function renderAnalysisUI(data) {
    const { location: loc, metrics: m, ai_scores: sc, engineering: eng, coordinates: c } = data;

    document.getElementById("badgeRegion").textContent = loc.region;
    document.getElementById("badgeTerrain").textContent = loc.terrain_type;

    const distNote = loc.distance_to_center_km < 8 ? "Merkez" : `Merkeze ${Math.round(loc.distance_to_center_km)} km`;
    document.getElementById("locTitle").textContent = `${loc.province} (${distNote})`;
    document.getElementById("locCoords").textContent = `${c.lat.toFixed(3)}°K, ${c.lon.toFixed(3)}°D`;

    document.getElementById("valElev").textContent = m.elevation_m.toLocaleString("tr-TR");
    const elevBand = m.elevation_m < 400 ? "Alçak Rakım" : m.elevation_m < 1200 ? "Orta Rakım" : "Yüksek Rakım";
    document.getElementById("subElev").textContent = `${elevBand} · TR ort. 1.132 m`;

    document.getElementById("valSlopeDeg").textContent = `${m.slope_deg}°`;
    const shortAspect = m.aspect_name.split("(")[0].trim();
    document.getElementById("subAspect").textContent = `${shortAspect} · %${m.slope_pct}`;
    document.getElementById("slopeLine").style.transform = `rotate(${-Math.min(44, m.slope_deg)}deg)`;

    document.getElementById("valPrecip").textContent = m.precip_mm.toLocaleString("tr-TR");
    let rainRegime = "Yarı Nemli";
    if (m.precip_mm < 400) rainRegime = "Yarı Kurak";
    else if (m.precip_mm >= 1200) rainRegime = "Çok Nemli";
    else if (m.precip_mm >= 750) rainRegime = "Nemli";
    document.getElementById("subPrecip").textContent = `${rainRegime} · ${m.temp_c}°C`;

    document.getElementById("valWindMs").textContent = m.wind_ms;
    const windLocal = m.wind_dir_name.split("(")[1]?.replace(")", "") || m.wind_dir_code;
    document.getElementById("subWindDir").textContent = `${windLocal} · ${m.wind_kmh} km/sa`;
    document.getElementById("windArrow").style.transform = `rotate(${(m.wind_dir_deg + 180) % 360}deg)`;

    document.getElementById("scoreGes").innerHTML = `${sc.ges}<span>/100</span>`;
    document.getElementById("barGes").style.transform = `scaleX(${Math.max(0, Math.min(1, sc.ges / 100))})`;
    document.getElementById("metaGes").textContent = `Panel açısı ${eng.optimal_pv_tilt_deg}° Güney · ~${eng.est_pv_kwh_kwp.toLocaleString("tr-TR")} kWh/kWp`;

    document.getElementById("scoreRes").innerHTML = `${sc.res}<span>/100</span>`;
    document.getElementById("barRes").style.transform = `scaleX(${Math.max(0, Math.min(1, sc.res / 100))})`;
    document.getElementById("metaRes").textContent = `80m kule güç yoğunluğu ~${eng.wind_power_80m_wm2} W/m²`;

    document.getElementById("scoreAgri").innerHTML = `${sc.agri}<span>/100</span>`;
    document.getElementById("barAgri").style.transform = `scaleX(${Math.max(0, Math.min(1, sc.agri / 100))})`;
    document.getElementById("cropTags").innerHTML = eng.recommended_crops
      .map((cr) => `<span class="crop-tag">${cr}</span>`)
      .join("");

    document.getElementById("scoreRisk").innerHTML = `${sc.risk}<span>/100</span>`;
    document.getElementById("barRisk").style.transform = `scaleX(${Math.max(0, Math.min(1, sc.risk / 100))})`;
    const riskLvl = sc.risk >= 68 ? "Yüksek Risk (Önlem Şart)" : sc.risk >= 38 ? "Orta Risk" : "Düşük Risk";
    document.getElementById("metaRisk").textContent = riskLvl;

    renderXaiFactors();
    const det = document.getElementById("detailsClimateCompare");
    if (det?.open) {
      drawClimagram(data.monthly);
    }
    renderComparisonTable();
  }

  function renderXaiFactors() {
    if (!state.primaryAnalysis) return;
    const modelKey = document.getElementById("selectXaiModel").value;
    const list = state.primaryAnalysis.xai[modelKey] || [];
    const container = document.getElementById("xaiFactors");
    if (!list.length) {
      container.innerHTML = `<div class="xai-item"><span>Türkiye ortalamasına çok yakın değerler</span><span>±0.0</span></div>`;
      return;
    }
    container.innerHTML = list
      .map((item) => {
        const cls = item.impact >= 0 ? "xai-pos" : "xai-neg";
        const sign = item.impact >= 0 ? "+" : "";
        return `<div class="xai-item"><span>${item.label}</span><span class="${cls}">${sign}${item.impact} puan</span></div>`;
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
    if (!state.primaryAnalysis) return;
    const p1 = state.primaryAnalysis;
    const p2 = state.secondaryAnalysis;
    const table = document.getElementById("comparisonTable");

    const col1Title = `1. ${p1.location.province}`;
    const col2Title = p2 ? `2. ${p2.location.province}` : "Türkiye Ort.";

    const rows = [
      ["Yükselti", `${p1.metrics.elevation_m} m`, p2 ? `${p2.metrics.elevation_m} m` : `${p1.turkey_averages.elevation_m} m`],
      ["Eğim", `${p1.metrics.slope_deg}°`, p2 ? `${p2.metrics.slope_deg}°` : `${p1.turkey_averages.slope_deg}°`],
      ["Yıllık Yağış", `${p1.metrics.precip_mm} mm`, p2 ? `${p2.metrics.precip_mm} mm` : `${p1.turkey_averages.precip_mm} mm`],
      ["Rüzgar Hızı", `${p1.metrics.wind_ms} m/s`, p2 ? `${p2.metrics.wind_ms} m/s` : `${p1.turkey_averages.wind_ms} m/s`],
      ["Yıllık Sıcaklık", `${p1.metrics.temp_c}°C`, p2 ? `${p2.metrics.temp_c}°C` : `${p1.turkey_averages.temp_c}°C`],
      ["AI GES / RES", `${p1.ai_scores.ges} / ${p1.ai_scores.res}`, p2 ? `${p2.ai_scores.ges} / ${p2.ai_scores.res}` : "64 / 42"],
      ["AI Tarım / Risk", `${p1.ai_scores.agri} / ${p2 ? p2.ai_scores.risk : p1.ai_scores.risk}`, p2 ? `${p2.ai_scores.agri} / ${p2.ai_scores.risk}` : "58 / 36"]
    ];
    rows[6] = ["AI Tarım / Risk", `${p1.ai_scores.agri} / ${p1.ai_scores.risk}`, p2 ? `${p2.ai_scores.agri} / ${p2.ai_scores.risk}` : "58 / 36"];

    table.innerHTML =
      `<div class="comp-row comp-head"><span>Parametre</span><span>${col1Title}</span><span>${col2Title}</span></div>` +
      rows.map(([k, v1, v2]) => `<div class="comp-row"><span>${k}</span><strong>${v1}</strong><span>${v2}</span></div>`).join("");
  }

  function activateTab(tabId) {
    document.querySelectorAll(".dock-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.toggle("active", p.id === tabId));
    if (tabId === "tabParcelDev" && state.devData) {
      drawDevelopmentChart();
    } else if (tabId === "tabAiExpert" && state.primaryAnalysis) {
      const det = document.getElementById("detailsClimateCompare");
      if (det?.open) drawClimagram(state.primaryAnalysis.monthly);
    }
  }

  document.getElementById("detailsClimateCompare")?.addEventListener("toggle", (e) => {
    if (e.target.open && state.primaryAnalysis) {
      drawClimagram(state.primaryAnalysis.monthly);
    }
  });

  document.addEventListener("click", (e) => {
    const pop = document.getElementById("webglControls");
    if (pop?.open && !e.target.closest("#webglControls")) {
      pop.open = false;
    }
  });

  document.querySelectorAll(".dock-tab").forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.dataset.tab));
  });

  document.querySelectorAll(".layer-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll(".layer-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      state.terrain3D.setLayer(pill.dataset.layer);
    });
  });

  const sliderExag = document.getElementById("sliderExag");
  sliderExag.addEventListener("input", () => {
    const v = parseFloat(sliderExag.value);
    document.getElementById("lblExag").textContent = `${v.toFixed(1)}x`;
    state.terrain3D.setExaggeration(v);
  });

  document.getElementById("chkWindAnim").addEventListener("change", (e) => {
    state.terrain3D.showWind = e.target.checked;
  });

  document.getElementById("chkLabels").addEventListener("change", (e) => {
    state.terrain3D.showLabels = e.target.checked;
  });

  document.getElementById("btnResetCam").addEventListener("click", () => {
    state.terrain3D.resetCamera();
  });

  document.getElementById("selectXaiModel").addEventListener("change", renderXaiFactors);

  // Karşılaştırma Modu
  const btnCompare = document.getElementById("btnCompareToggle");
  const compareBanner = document.getElementById("compareBanner");

  function setCompareMode(on) {
    state.compareMode = on;
    btnCompare.classList.toggle("active-compare", on);
    btnCompare.textContent = on ? "Kıyaslamayı Kapat" : "2. Nokta Seç";
    compareBanner.classList.toggle("hidden", !on);
    if (!on) {
      state.secondaryAnalysis = null;
      state.terrain3D.setCompareMarker(null);
      if (state.primaryAnalysis) {
        state.liveMap.setMarkers(
          { lat: state.primaryAnalysis.coordinates.lat, lon: state.primaryAnalysis.coordinates.lon },
          null
        );
      }
      renderComparisonTable();
    }
  }

  btnCompare.addEventListener("click", () => setCompareMode(!state.compareMode));
  document.getElementById("btnClearCompare").addEventListener("click", () => setCompareMode(false));

  // Yapay Zekaya Soru Sorma
  document.getElementById("formAiAsk").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("inputAiQuestion");
    if (!state.primaryAnalysis || !input.value.trim()) return;
    requestAiCommentary(state.primaryAnalysis, input.value.trim());
  });

  document.querySelectorAll(".preset-q").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = btn.dataset.q;
      document.getElementById("inputAiQuestion").value = q;
      if (state.primaryAnalysis) requestAiCommentary(state.primaryAnalysis, q);
    });
  });

  // TÜBİTAK 4006 Modalı
  function populateTubitakModal() {
    const metricsEl = document.getElementById("modalModelMetrics");
    const fiEl = document.getElementById("modalFeatureImportances");
    const labels = state.mlBundle.feature_labels_tr;

    metricsEl.innerHTML =
      Object.values(state.mlBundle.models)
        .map(
          (m) => `
          <div class="m-stat">
            <strong>${m.title}</strong>
            <span>R² = ${m.metrics.r2.toFixed(4)} · MAE = ${m.metrics.mae} · RMSE = ${m.metrics.rmse}</span>
          </div>`
        )
        .join("") +
      `<div class="m-stat m-stat-wide">
        <strong>⏳ Zaman Serisi Gelecek Modeli: Mistral AI Timestral-5M (mistralai/Timestral-5M)</strong>
        <span>5.21M Parametre · 8 Katman Time/Variate Transformer · 32'lik Yama (DHF) · 21 Olasılıksal Kantil (P01–P99)</span>
      </div>`;

    fiEl.innerHTML = Object.values(state.mlBundle.models)
      .map((m) => {
        const sortedFi = Object.entries(m.feature_importances)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4);
        return `
          <div class="fi-card">
            <h4>${m.title}</h4>
            ${sortedFi
              .map(
                ([fk, val]) => `
                <div class="fi-bar-row">
                  <span>${labels[fk] || fk}</span>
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

  const modal = document.getElementById("tubitakModal");
  document.getElementById("btnTubitakModal").addEventListener("click", () => modal.classList.remove("hidden"));
  document.getElementById("btnCloseModal").addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });

  // İlk Açılışta Örnek Başlangıç Noktası (Ankara Merkez) Analizini Göster
  await selectPoint(39.93, 32.86, { resetCustomParcel: true });
})();
