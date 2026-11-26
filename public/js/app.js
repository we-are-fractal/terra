/**
 * TÜR-3D İKLİM AI — Ana Uygulama Denetleyicisi
 * TÜBİTAK 4006 Bilim Fuarı Projesi
 */
(async function () {
  const state = {
    mode: "webgl", // "webgl" | "live"
    compareMode: false,
    primaryAnalysis: null,
    secondaryAnalysis: null,
    grid: null,
    provinces: null,
    outline: null,
    mlBundle: null,
    aiGrids: null,
    terrain3D: null,
    liveMap: null,
    geminiKey: localStorage.getItem("tur3d_gemini_key") || ""
  };

  // Veri Setlerini Yükle
  const [gridRes, provRes, outRes, mlRes] = await Promise.all([
    fetch("data/turkey_grid.json"),
    fetch("data/provinces.json"),
    fetch("data/turkey_outline.json"),
    fetch("data/ml_models.json")
  ]);

  state.grid = await gridRes.json();
  state.provinces = await provRes.json();
  state.outline = await outRes.json();
  state.mlBundle = await mlRes.json();
  state.aiGrids = window.MLPredictor.buildAiGrids(state.grid, state.mlBundle);

  // Lejant Güncelleyici
  function updateLegendUI(pal) {
    document.getElementById("legendTitle").textContent = pal.title;
    document.getElementById("legendGradient").style.background = pal.css;
    const ticksEl = document.getElementById("legendTicks");
    ticksEl.innerHTML = pal.ticks.map((t) => `<span>${t}</span>`).join("");
  }

  // Hover İmleç Bilgisi
  function handleHover(lat, lon) {
    const hud = document.getElementById("hoverCoords");
    const sample = window.MLPredictor.quickHoverSample(state.grid, state.provinces, lat, lon);
    if (!sample) {
      hud.textContent = `${lat.toFixed(2)}°K · ${lon.toFixed(2)}°D — Deniz Alanı`;
      return;
    }
    const kind = sample.isLake ? "İç Göl" : `${sample.elev} m · Eğim ${sample.slope}° · ${sample.precip} mm`;
    hud.textContent = `📍 ${sample.province} (${lat.toFixed(3)}°K, ${lon.toFixed(3)}°D) — ${kind}`;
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
      onClick: (lat, lon) => selectPoint(lat, lon)
    }
  );

  // Canlı 3D Harita Sarmalayıcısını Hazırla
  state.liveMap = new window.LiveTerrainMap("liveMapContainer", state.outline, {
    onHover: handleHover,
    onClick: (lat, lon) => selectPoint(lat, lon)
  });

  // Hızlı Konum Seçiciyi Doldur (Özel Noktalar + 81 İl)
  function populateLocationDropdown() {
    const sel = document.getElementById("selectLocation");
    const grpLandmarks = document.createElement("optgroup");
    grpLandmarks.label = "🌟 Önemli Coğrafi ve İklim Noktaları";
    for (const lm of state.outline.landmarks) {
      const opt = document.createElement("option");
      opt.value = `${lm.lat},${lm.lon}`;
      opt.textContent = `${lm.name} — [${lm.category}]`;
      grpLandmarks.appendChild(opt);
    }
    sel.appendChild(grpLandmarks);

    const grpProvinces = document.createElement("optgroup");
    grpProvinces.label = "🏙️ 81 İl Merkezi";
    const sorted = [...state.provinces].sort((a, b) => a.name.localeCompare(b.name, "tr"));
    for (const p of sorted) {
      const opt = document.createElement("option");
      opt.value = `${p.lat},${p.lon}`;
      opt.textContent = `${String(p.id).padStart(2, "0")} - ${p.name} (${p.region})`;
      grpProvinces.appendChild(opt);
    }
    sel.appendChild(grpProvinces);

    sel.addEventListener("change", () => {
      if (!sel.value) return;
      const [latS, lonS] = sel.value.split(",");
      const lat = parseFloat(latS);
      const lon = parseFloat(lonS);
      if (state.mode === "webgl") state.terrain3D.flyTo(lat, lon, 6.2);
      else state.liveMap.flyTo(lat, lon);
      selectPoint(lat, lon);
    });
  }
  populateLocationDropdown();

  const isLocalBackend = ["localhost", "127.0.0.1"].includes(window.location.hostname);

  // Koordinat Analizi Çek (Yerel Python Sunucusu veya Doğrudan Tarayıcı GBDT + Open-Meteo Motoru)
  async function fetchPointAnalysis(lat, lon, preferOnline) {
    if (isLocalBackend) {
      try {
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lat, lon, prefer_online: preferOnline })
        });
        if (res.ok) {
          return await res.json();
        }
      } catch (_) {
        // Tarayıcı içi motora geç
      }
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

  async function selectPoint(lat, lon) {
    const preferOnline = state.mode === "live";
    const result = await fetchPointAnalysis(lat, lon, preferOnline);
    if (!result || !result.in_turkey) {
      document.getElementById("hoverCoords").textContent = "⚠️ Lütfen Türkiye kara sınırları içinde bir noktaya tıklayın.";
      return;
    }

    if (state.compareMode && state.primaryAnalysis) {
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
      // Kıyaslama sekmesini otomatik aç
      activateTab("tabClimateChart");
      return;
    }

    state.primaryAnalysis = result;
    state.terrain3D.setSelectedMarker(result.coordinates.lat, result.coordinates.lon, result.metrics.elevation_m);
    state.liveMap.setMarkers(
      { lat: result.coordinates.lat, lon: result.coordinates.lon },
      state.secondaryAnalysis
        ? { lat: state.secondaryAnalysis.coordinates.lat, lon: state.secondaryAnalysis.coordinates.lon }
        : null
    );

    renderAnalysisUI(result);
    requestAiCommentary(result, "");
  }

  function formatMarkdownBold(text) {
    const escaped = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    return escaped.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  }

  async function requestAiCommentary(analysis, question) {
    const bodyEl = document.getElementById("aiReportBody");
    const badgeEl = document.getElementById("aiEngineBadge");
    bodyEl.textContent = "🧠 Yapay zeka verileri değerlendiriyor...";

    if (isLocalBackend) {
      try {
        const res = await fetch("/api/ai-comment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            analysis,
            question,
            gemini_api_key: state.geminiKey
          })
        });
        if (res.ok) {
          const data = await res.json();
          badgeEl.textContent = data.mode === "gemini_live" ? "✨ Gemini Canlı AI" : "🧠 Hibrit Uzman AI";
          bodyEl.innerHTML = formatMarkdownBold(data.text);
          return;
        }
      } catch (_) {
        // Tarayıcı içi uzman motora geç
      }
    }

    const data = await window.MLPredictor.generateExpertCommentBrowser(analysis, question, state.geminiKey);
    badgeEl.textContent = data.mode === "gemini_live" ? "✨ Gemini Canlı AI" : "🧠 Hibrit Uzman AI";
    bodyEl.innerHTML = formatMarkdownBold(data.text);
  }

  function renderAnalysisUI(data) {
    const { location: loc, metrics: m, ai_scores: sc, engineering: eng, coordinates: c } = data;

    document.getElementById("badgeRegion").textContent = loc.region;
    document.getElementById("badgeTerrain").textContent = loc.terrain_type;

    const srcLabels = {
      online_live: "🛰️ Canlı SRTM + ERA5 İklim",
      offline_fallback: "📦 Yerel 3D DEM (Çevrimdışı Yedek)",
      offline_grid: "📦 3D DEM + MGM Veri Seti"
    };
    document.getElementById("badgeSource").textContent = srcLabels[data.data_source] || srcLabels.offline_grid;

    const distNote = loc.distance_to_center_km < 8 ? "Merkez" : `Merkeze ${loc.distance_to_center_km} km`;
    document.getElementById("locTitle").textContent = `${loc.province} (${distNote})`;
    document.getElementById("locCoords").textContent = `${c.lat.toFixed(4)}°K · ${c.lon.toFixed(4)}°D`;

    // 1. Yükselti
    document.getElementById("valElev").textContent = m.elevation_m.toLocaleString("tr-TR");
    const pressBar = (1.013 * Math.exp(-m.elevation_m / 8400)).toFixed(2);
    document.getElementById("subElev").textContent = `TR ort: 1.132 m · Basınç: ~${pressBar} bar`;

    // 2. Eğim & Bakı
    document.getElementById("valSlopeDeg").textContent = `${m.slope_deg}°`;
    document.getElementById("valSlopePct").textContent = m.slope_pct;
    document.getElementById("subAspect").textContent = `Bakı: ${m.aspect_name}`;
    document.getElementById("slopeLine").style.transform = `rotate(${-Math.min(44, m.slope_deg)}deg)`;

    // 3. Yağış
    document.getElementById("valPrecip").textContent = m.precip_mm.toLocaleString("tr-TR");
    let rainRegime = "Yarı Nemli";
    if (m.precip_mm < 400) rainRegime = "Yarı Kurak Step";
    else if (m.precip_mm >= 1200) rainRegime = "Çok Nemli İklim";
    else if (m.precip_mm >= 750) rainRegime = "Nemli İklim";
    document.getElementById("subPrecip").textContent = `${rainRegime} · Ort. Sıcaklık: ${m.temp_c}°C`;

    // 4. Rüzgar
    document.getElementById("valWindMs").textContent = m.wind_ms;
    document.getElementById("valWindKmh").textContent = m.wind_kmh;
    document.getElementById("subWindDir").textContent = `${m.wind_dir_code} (${m.wind_dir_name.split("(")[1]?.replace(")", "") || m.wind_dir_code}) · ☀️ ${m.sunshine_h} sa`;
    // Rüzgar oku akış yönünü gösterir
    document.getElementById("windArrow").style.transform = `rotate(${(m.wind_dir_deg + 180) % 360}deg)`;

    // AI Skor Çubukları
    document.getElementById("scoreGes").innerHTML = `${sc.ges}<span>/100</span>`;
    document.getElementById("barGes").style.width = `${sc.ges}%`;
    document.getElementById("metaGes").textContent = `Optimum Panel Açısı: ${eng.optimal_pv_tilt_deg}° Güney · ~${eng.est_pv_kwh_kwp.toLocaleString("tr-TR")} kWh/kWp`;

    document.getElementById("scoreRes").innerHTML = `${sc.res}<span>/100</span>`;
    document.getElementById("barRes").style.width = `${sc.res}%`;
    document.getElementById("metaRes").textContent = `80m Türbin Kulesi Güç Yoğunluğu: ~${eng.wind_power_80m_wm2} W/m²`;

    document.getElementById("scoreAgri").innerHTML = `${sc.agri}<span>/100</span>`;
    document.getElementById("barAgri").style.width = `${sc.agri}%`;
    document.getElementById("cropTags").innerHTML = eng.recommended_crops
      .map((cr) => `<span class="crop-tag">🌱 ${cr}</span>`)
      .join("");

    document.getElementById("scoreRisk").innerHTML = `${sc.risk}<span>/100</span>`;
    document.getElementById("barRisk").style.width = `${sc.risk}%`;
    const riskLvl = sc.risk >= 68 ? "YÜKSEK (Önlem Şart)" : sc.risk >= 38 ? "ORTA (İzlenmeli)" : "DÜŞÜK (Güvenli)";
    document.getElementById("metaRisk").textContent = `Afet Duyarlılık Sınıfı: ${riskLvl}`;

    renderXaiFactors();
    drawClimagram(data.monthly);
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

  function drawClimagram(monthly) {
    const canvas = document.getElementById("climagramCanvas");
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 380;
    const h = canvas.clientHeight || 165;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const padL = 34, padR = 32, padT = 16, padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const maxRain = Math.max(120, ...monthly.precip_mm) * 1.15;
    const minTemp = Math.min(-5, ...monthly.temp_c) - 3;
    const maxTemp = Math.max(30, ...monthly.temp_c) + 3;

    // Izgara çizgileri
    ctx.strokeStyle = "rgba(148, 163, 184, 0.15)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    const colW = plotW / 12;
    // Yağış sütunları
    for (let i = 0; i < 12; i++) {
      const val = monthly.precip_mm[i];
      const bh = (val / maxRain) * plotH;
      const x = padL + i * colW + colW * 0.18;
      const y = padT + plotH - bh;
      ctx.fillStyle = "rgba(56, 189, 248, 0.72)";
      ctx.fillRect(x, y, colW * 0.64, bh);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "10px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(monthly.months[i], padL + i * colW + colW * 0.5, h - 7);
    }

    // Sıcaklık eğrisi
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

    for (let i = 0; i < 12; i++) {
      const t = monthly.temp_c[i];
      const x = padL + i * colW + colW * 0.5;
      const y = padT + plotH - ((t - minTemp) / (maxTemp - minTemp)) * plotH;
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(x, y, 2.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Eksen etiketleri
    ctx.fillStyle = "#38bdf8";
    ctx.font = "10px Inter, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(`${Math.round(maxRain)}mm`, 2, padT + 6);
    ctx.fillText("0mm", 4, padT + plotH);

    ctx.fillStyle = "#fbbf24";
    ctx.textAlign = "right";
    ctx.fillText(`${Math.round(maxTemp)}°C`, w - 2, padT + 6);
    ctx.fillText(`${Math.round(minTemp)}°C`, w - 2, padT + plotH);
  }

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
      ["AI Tarım / Risk", `${p1.ai_scores.agri} / ${p1.ai_scores.risk}`, p2 ? `${p2.ai_scores.agri} / ${p2.ai_scores.risk}` : "58 / 36"]
    ];

    table.innerHTML =
      `<div class="comp-row comp-head"><span>Parametre</span><span>${col1Title}</span><span>${col2Title}</span></div>` +
      rows.map(([k, v1, v2]) => `<div class="comp-row"><span>${k}</span><strong>${v1}</strong><span>${v2}</span></div>`).join("");
  }

  // Sekme Kontrolü
  function activateTab(tabId) {
    document.querySelectorAll(".dock-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.toggle("active", p.id === tabId));
    if (tabId === "tabClimateChart" && state.primaryAnalysis) {
      drawClimagram(state.primaryAnalysis.monthly);
    }
  }

  document.querySelectorAll(".dock-tab").forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.dataset.tab));
  });

  // Katman Düğmeleri
  document.querySelectorAll(".layer-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll(".layer-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      state.terrain3D.setLayer(pill.dataset.layer);
    });
  });

  // 3D Kontroller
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

  // Harita Modu Geçişi (WebGL Kabartma <-> Canlı 3D Uydu)
  const btnWebGL = document.getElementById("btnModeWebGL");
  const btnLive = document.getElementById("btnModeLive");
  const liveContainer = document.getElementById("liveMapContainer");

  btnWebGL.addEventListener("click", () => {
    state.mode = "webgl";
    btnWebGL.classList.add("active");
    btnLive.classList.remove("active");
    liveContainer.classList.add("hidden");
    document.getElementById("overlayCanvas").classList.remove("hidden");
    document.getElementById("webglControls").classList.remove("hidden");
    document.querySelector(".floating-layers").classList.remove("hidden");
    state.terrain3D.paused = false;
    state.terrain3D.resize();
  });

  btnLive.addEventListener("click", async () => {
    btnLive.textContent = "⏳ Bağlanıyor...";
    const ok = await state.liveMap.activate();
    btnLive.textContent = "🛰️ Canlı 3D Uydu Haritası";
    if (!ok) {
      alert(
        "İnternet bağlantısı veya harita sunucusu şu anda erişilemiyor.\n" +
        "Fuar/Çevrimdışı mod olan '3D Kabartma Model' kesintisiz çalışmaya devam ediyor!"
      );
      return;
    }
    state.mode = "live";
    btnLive.classList.add("active");
    btnWebGL.classList.remove("active");
    liveContainer.classList.remove("hidden");
    document.getElementById("overlayCanvas").classList.add("hidden");
    document.getElementById("webglControls").classList.add("hidden");
    document.querySelector(".floating-layers").classList.add("hidden");
    state.terrain3D.paused = true;
    if (state.primaryAnalysis) {
      state.liveMap.setMarkers(
        { lat: state.primaryAnalysis.coordinates.lat, lon: state.primaryAnalysis.coordinates.lon },
        state.secondaryAnalysis
          ? { lat: state.secondaryAnalysis.coordinates.lat, lon: state.secondaryAnalysis.coordinates.lon }
          : null
      );
    }
  });

  // Karşılaştırma Modu
  const btnCompare = document.getElementById("btnCompareToggle");
  const compareBanner = document.getElementById("compareBanner");

  function setCompareMode(on) {
    state.compareMode = on;
    btnCompare.classList.toggle("active-compare", on);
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

  // TÜBİTAK 4006 Modalı & Model Metrikleri
  function populateTubitakModal() {
    const metricsEl = document.getElementById("modalModelMetrics");
    const fiEl = document.getElementById("modalFeatureImportances");
    const labels = state.mlBundle.feature_labels_tr;

    metricsEl.innerHTML = Object.values(state.mlBundle.models)
      .map(
        (m) => `
        <div class="m-stat">
          <strong>${m.title}</strong>
          <span>R² = ${m.metrics.r2.toFixed(4)} · MAE = ${m.metrics.mae} · RMSE = ${m.metrics.rmse}</span>
        </div>`
      )
      .join("");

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
                  <div class="fi-track"><div class="fi-fill" style="width:${Math.min(100, val * 1.4)}%"></div></div>
                  <strong>%${val.toFixed(1)}</strong>
                </div>`
              )
              .join("")}
          </div>`;
      })
      .join("");

    document.getElementById("inputGeminiKey").value = state.geminiKey;
  }
  populateTubitakModal();

  const modal = document.getElementById("tubitakModal");
  document.getElementById("btnTubitakModal").addEventListener("click", () => modal.classList.remove("hidden"));
  document.getElementById("btnCloseModal").addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });

  document.getElementById("btnSaveApiKey").addEventListener("click", () => {
    state.geminiKey = document.getElementById("inputGeminiKey").value.trim();
    localStorage.setItem("tur3d_gemini_key", state.geminiKey);
    const st = document.getElementById("apiSaveStatus");
    st.textContent = state.geminiKey
      ? "✅ Gemini API anahtarı kaydedildi! Yeni analizlerde canlı LLM kullanılacak."
      : "✅ Anahtar temizlendi; yerleşik çevrimdışı Hibrit Uzman AI aktif.";
    if (state.primaryAnalysis) requestAiCommentary(state.primaryAnalysis, "");
  });

  // İlk Açılışta Örnek Başlangıç Noktası (Ankara Merkez) Analizini Göster
  await selectPoint(39.93, 32.86);
})();
