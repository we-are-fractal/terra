/**
 * TÜR-3D İKLİM AI — Tarayıcı İçi GBDT Makine Öğrenmesi Çıkarım, Canlı Open-Meteo ve Uzman AI Motoru
 * Hem yerel Python sunucusuyla hem de Netlify gibi %100 statik bulut ortamlarında tam kapasite çalışır.
 */
(function () {
  const COMPASS_TR = [
    ["K", "Kuzey (Yıldız)"],
    ["KD", "Kuzeydoğu (Poyraz)"],
    ["D", "Doğu (Gündoğusu)"],
    ["GD", "Güneydoğu (Keşişleme)"],
    ["G", "Güney (Kıble)"],
    ["GB", "Güneybatı (Lodos)"],
    ["B", "Batı (Günbatısı)"],
    ["KB", "Kuzeybatı (Karayel)"]
  ];

  const BASELINE_TR = [1132.0, 11.4, 595.0, 3.3, 13.1, 6.9, 0.0, 39.0];

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function degToCompass(deg) {
    const idx = Math.floor((((deg % 360) + 360) % 360 + 22.5) / 45) % 8;
    return COMPASS_TR[idx];
  }

  function evalTree(tree, x) {
    let node = tree;
    while (node.v === undefined) {
      node = x[node.f] <= node.t ? node.l : node.r;
    }
    return node.v;
  }

  function predictGBDT(model, x) {
    let pred = model.base;
    const lr = model.lr;
    const trees = model.trees;
    for (let i = 0; i < trees.length; i++) {
      pred += lr * evalTree(trees[i], x);
    }
    return Math.round(clamp(pred, 0, 100) * 10) / 10;
  }

  function explainGBDT(mlBundle, modelKey, x) {
    const model = mlBundle.models[modelKey];
    const full = predictGBDT(model, x);
    const names = mlBundle.feature_names;
    const labels = mlBundle.feature_labels_tr;
    const out = [];
    for (let i = 0; i < names.length; i++) {
      const copy = x.slice();
      copy[i] = BASELINE_TR[i];
      const without = predictGBDT(model, copy);
      const diff = Math.round((full - without) * 10) / 10;
      if (Math.abs(diff) >= 0.4) {
        out.push({ feature: names[i], label: labels[names[i]], impact: diff });
      }
    }
    out.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
    return out.slice(0, 5);
  }

  function bilinearSample(grid2d, rf, cf, rows, cols) {
    const r0 = clamp(Math.floor(rf), 0, rows - 1);
    const c0 = clamp(Math.floor(cf), 0, cols - 1);
    const r1 = Math.min(rows - 1, r0 + 1);
    const c1 = Math.min(cols - 1, c0 + 1);
    const dr = rf - r0;
    const dc = cf - c0;
    const v00 = grid2d[r0][c0];
    const v01 = grid2d[r0][c1];
    const v10 = grid2d[r1][c0];
    const v11 = grid2d[r1][c1];
    return (1 - dr) * ((1 - dc) * v00 + dc * v01) + dr * ((1 - dc) * v10 + dc * v11);
  }

  function buildAiGrids(grid, mlBundle) {
    const rows = grid.rows;
    const cols = grid.cols;
    const gesGrid = Array.from({ length: rows }, () => new Float32Array(cols));
    const resGrid = Array.from({ length: rows }, () => new Float32Array(cols));
    const riskGrid = Array.from({ length: rows }, () => new Float32Array(cols));

    for (let r = 0; r < rows; r++) {
      const lat = grid.lats[r];
      for (let c = 0; c < cols; c++) {
        if (grid.mask[r][c] === 0) continue;
        const aspRad = (grid.aspect[r][c] * Math.PI) / 180;
        const southAsp = -Math.cos(aspRad);
        const x = [
          grid.elev[r][c],
          grid.slope[r][c],
          grid.precip[r][c],
          grid.wind[r][c],
          grid.temp[r][c],
          grid.sun[r][c],
          southAsp,
          lat
        ];
        gesGrid[r][c] = predictGBDT(mlBundle.models.ges, x);
        resGrid[r][c] = predictGBDT(mlBundle.models.res, x);
        riskGrid[r][c] = predictGBDT(mlBundle.models.risk, x);
      }
    }
    return { ai_ges: gesGrid, ai_res: resGrid, ai_risk: riskGrid };
  }

  function quickHoverSample(grid, provinces, lat, lon) {
    const { bbox, rows, cols } = grid;
    if (lat < bbox.lat_min || lat > bbox.lat_max || lon < bbox.lon_min || lon > bbox.lon_max) {
      return null;
    }
    const rf = ((lat - bbox.lat_min) / (bbox.lat_max - bbox.lat_min)) * (rows - 1);
    const cf = ((lon - bbox.lon_min) / (bbox.lon_max - bbox.lon_min)) * (cols - 1);
    const rn = Math.round(rf);
    const cn = Math.round(cf);
    if (grid.mask[rn]?.[cn] === 0) return null;

    const elev = Math.round(Math.max(0, bilinearSample(grid.elev, rf, cf, rows, cols)));
    const slope = Math.round(bilinearSample(grid.slope, rf, cf, rows, cols) * 10) / 10;
    const precip = Math.round(bilinearSample(grid.precip, rf, cf, rows, cols));
    const cosLat = Math.cos((lat * Math.PI) / 180);
    let bestProv = provinces[0];
    let bestD = 1e9;
    for (let i = 0; i < provinces.length; i++) {
      const p = provinces[i];
      const d = Math.hypot(lat - p.lat, (lon - p.lon) * cosLat);
      if (d < bestD) {
        bestD = d;
        bestProv = p;
      }
    }
    return { elev, slope, precip, province: bestProv.name, isLake: grid.mask[rn][cn] === 2 };
  }

  function recommendCropsLocal(elev, slope, precip, temp, region) {
    if (elev > 2350 || temp < 3.5) {
      return ["Alpin Çayır & Mera", "Arıcılık (Yayla Balı)", "Ekoturizm / Kış Sporları", "Su Havzası Koruma"];
    }
    if (slope > 24.0) {
      if (precip > 1000 && temp > 10.5) {
        return ["Çay (Teraslı Yamaç)", "Fındık Bahçesi", "Kestane / Ihlamur Ormanı", "Arıcılık"];
      }
      return ["Ağaçlandırma (Çam/Meşe)", "Teraslı Bağcılık", "Mera & Arıcılık", "Erozyon Koruma Kuşağı"];
    }
    if (region === "Karadeniz" && precip > 900 && temp > 11.5) {
      return precip > 1450
        ? ["Çay", "Fındık", "Kivi", "Mısır"]
        : ["Fındık", "Mısır", "Çeltik / Soya", "Elma & Ceviz"];
    }
    if (temp >= 16.5 && elev < 600) {
      if (precip >= 580) {
        return region === "Akdeniz"
          ? ["Narenciye (Portakal/Limon)", "Zeytin", "Mısır & Pamuk", "Örtüaltı Seracılık"]
          : ["Zeytin", "İncir & Üzüm", "Pamuk", "Sebze & Meyvecilik"];
      }
      return ["Pamuk (Sulamalı)", "Antep Fıstığı", "Kırmızı Mercimek", "Durum Buğdayı"];
    }
    if (temp >= 11.5 && temp < 16.5 && slope < 12.0) {
      return precip >= 520
        ? ["Ayçiçeği & Kanola", "Buğday", "Meyvecilik (Elma/Şeftali/Kiraz)", "Mısır"]
        : ["Buğday & Arpa", "Şekerpancarı (Sulamalı)", "Nohut & Mercimek", "Üzüm / Kayısı"];
    }
    if (elev >= 1350) {
      return ["Arpa & Çavdar", "Yem Bitkileri (Yonca/Korunga)", "Kayısı / Ceviz (Vadi İçi)", "Mera Hayvancılığı"];
    }
    return ["Buğday & Arpa", "Baklagiller (Nohut/Fasulye)", "Elma & Ceviz", "Ayçiçeği"];
  }

  async function fetchLiveOpenMeteoBrowser(lat, lon) {
    const dLat = 250.0 / 110574.0;
    const dLon = 250.0 / (111320.0 * Math.cos((lat * Math.PI) / 180));
    const ptsLat = `${lat.toFixed(5)},${(lat + dLat).toFixed(5)},${(lat - dLat).toFixed(5)},${lat.toFixed(5)},${lat.toFixed(5)}`;
    const ptsLon = `${lon.toFixed(5)},${lon.toFixed(5)},${lon.toFixed(5)},${(lon + dLon).toFixed(5)},${(lon - dLon).toFixed(5)}`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3200);

    try {
      const [elevResp, archResp] = await Promise.all([
        fetch(`https://api.open-meteo.com/v1/elevation?latitude=${ptsLat}&longitude=${ptsLon}`, { signal: ctrl.signal }),
        fetch(
          `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
            `&start_date=2021-01-01&end_date=2023-12-31` +
            `&daily=temperature_2m_mean,precipitation_sum,wind_speed_10m_mean,wind_direction_10m_dominant,sunshine_duration&timezone=auto`,
          { signal: ctrl.signal }
        )
      ]);
      clearTimeout(timer);
      if (!elevResp.ok || !archResp.ok) throw new Error("Open-Meteo HTTP hatası");

      const elevJson = await elevResp.json();
      const archJson = await archResp.json();
      const el = elevJson.elevation || [];
      if (el.length < 5) throw new Error("Eksik SRTM verisi");

      const [zC, zN, zS, zE, zW] = el;
      const dzDy = (zN - zS) / 500.0;
      const dzDx = (zE - zW) / 500.0;
      const slopeDeg = Math.round((Math.atan(Math.hypot(dzDx, dzDy)) * 180) / Math.PI * 10) / 10;
      const aspectDeg = Math.round((((Math.atan2(-dzDx, -dzDy) * 180) / Math.PI) + 360) % 360) % 360;

      const d = archJson.daily || {};
      const pr = (d.precipitation_sum || []).filter((v) => v !== null);
      const tp = (d.temperature_2m_mean || []).filter((v) => v !== null);
      const ws = (d.wind_speed_10m_mean || []).filter((v) => v !== null);
      const wd = (d.wind_direction_10m_dominant || []).filter((v) => v !== null);
      const sn = (d.sunshine_duration || []).filter((v) => v !== null);
      if (!pr.length || !ws.length) throw new Error("Eksik ERA5 verisi");

      const years = Math.max(1, pr.length / 365.25);
      const precipAnn = Math.round(pr.reduce((a, b) => a + b, 0) / years);
      const tempAnn = Math.round((tp.reduce((a, b) => a + b, 0) / tp.length) * 10) / 10;
      const wsAvg = ws.reduce((a, b) => a + b, 0) / ws.length;
      const isKmh = ((archJson.daily_units || {}).wind_speed_10m_mean || "km/h").includes("km/h");
      const windMs = Math.round((isKmh ? wsAvg / 3.6 : wsAvg) * 100) / 100;
      const sunH = sn.length ? Math.round((sn.reduce((a, b) => a + b, 0) / sn.length / 3600) * 100) / 100 : null;

      let sx = 0, sy = 0;
      for (const ang of wd) {
        sx += Math.sin((ang * Math.PI) / 180);
        sy += Math.cos((ang * Math.PI) / 180);
      }
      const wDeg = wd.length ? Math.round((((Math.atan2(sx, sy) * 180) / Math.PI) + 360) % 360) % 360 : 0;

      return {
        elev_m: Math.round(Math.max(0, zC)),
        slope_deg: slopeDeg,
        aspect_deg: aspectDeg,
        precip_mm: precipAnn,
        temp_c: tempAnn,
        wind_ms: windMs,
        wind_dir_deg: wDeg,
        sun_h: sunH
      };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  async function analyzeHybridBrowser(grid, provinces, mlBundle, lat, lon, preferOnline = false) {
    const { bbox, rows, cols } = grid;
    lat = clamp(lat, bbox.lat_min, bbox.lat_max);
    lon = clamp(lon, bbox.lon_min, bbox.lon_max);
    let rf = ((lat - bbox.lat_min) / (bbox.lat_max - bbox.lat_min)) * (rows - 1);
    let cf = ((lon - bbox.lon_min) / (bbox.lon_max - bbox.lon_min)) * (cols - 1);
    let rn = Math.round(rf);
    let cn = Math.round(cf);

    if (grid.mask[rn][cn] === 0) {
      let found = null;
      let minD = 999;
      for (let dr = -3; dr <= 3; dr++) {
        for (let dc = -3; dc <= 3; dc++) {
          const rr = rn + dr;
          const cc = cn + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols && grid.mask[rr][cc] > 0) {
            const d = dr * dr + dc * dc;
            if (d < minD) {
              minD = d;
              found = [rr, cc];
            }
          }
        }
      }
      if (!found) return { in_turkey: false };
      rn = found[0];
      cn = found[1];
      rf = rn;
      cf = cn;
    }

    const maskVal = grid.mask[rn][cn];
    const cosLat = Math.cos((lat * Math.PI) / 180);
    let nearestProv = provinces[0];
    let minKm = 1e9;
    for (const p of provinces) {
      const km = Math.hypot((lat - p.lat) * 110.57, (lon - p.lon) * 111.32 * cosLat);
      if (km < minKm) {
        minKm = km;
        nearestProv = p;
      }
    }

    let elev = Math.round(Math.max(1, bilinearSample(grid.elev, rf, cf, rows, cols)));
    let slopeDeg = Math.round(Math.max(0.1, bilinearSample(grid.slope, rf, cf, rows, cols)) * 10) / 10;
    let aspectDeg = grid.aspect[rn][cn];
    let precip = Math.round(bilinearSample(grid.precip, rf, cf, rows, cols));
    let windMs = Math.round(bilinearSample(grid.wind, rf, cf, rows, cols) * 100) / 100;
    let windDirDeg = grid.wind_dir[rn][cn];
    let tempC = Math.round(bilinearSample(grid.temp, rf, cf, rows, cols) * 10) / 10;
    let sunH = Math.round(bilinearSample(grid.sun, rf, cf, rows, cols) * 100) / 100;
    let dataSource = "offline_grid";

    if (preferOnline && maskVal === 1) {
      try {
        const live = await fetchLiveOpenMeteoBrowser(lat, lon);
        elev = live.elev_m;
        slopeDeg = live.slope_deg;
        aspectDeg = live.aspect_deg;
        precip = live.precip_mm;
        windMs = live.wind_ms;
        windDirDeg = live.wind_dir_deg;
        tempC = live.temp_c;
        if (live.sun_h !== null) sunH = live.sun_h;
        dataSource = "online_live";
      } catch (_) {
        dataSource = "offline_fallback";
      }
    }

    const slopePct = Math.round(Math.tan((slopeDeg * Math.PI) / 180) * 1000) / 10;
    const [aspectCode, aspectName] = degToCompass(aspectDeg);
    const [windCode, windName] = degToCompass(windDirDeg);
    const southAsp = Math.round(-Math.cos((aspectDeg * Math.PI) / 180) * 1000) / 1000;

    const x = [elev, slopeDeg, precip, windMs, tempC, sunH, southAsp, lat];
    const scores = {
      res: predictGBDT(mlBundle.models.res, x),
      ges: predictGBDT(mlBundle.models.ges, x),
      agri: predictGBDT(mlBundle.models.agri, x),
      risk: predictGBDT(mlBundle.models.risk, x)
    };
    const xai = {
      res: explainGBDT(mlBundle, "res", x),
      ges: explainGBDT(mlBundle, "ges", x),
      agri: explainGBDT(mlBundle, "agri", x),
      risk: explainGBDT(mlBundle, "risk", x)
    };

    const rho = Math.round(1.225 * Math.exp(-elev / 8500) * 1000) / 1000;
    const regimes = {
      "Karadeniz": [0.095, 0.08, 0.075, 0.065, 0.06, 0.068, 0.062, 0.072, 0.092, 0.125, 0.108, 0.098],
      "Akdeniz": [0.185, 0.145, 0.105, 0.065, 0.042, 0.015, 0.006, 0.008, 0.022, 0.078, 0.134, 0.195],
      "Ege": [0.175, 0.14, 0.105, 0.075, 0.052, 0.02, 0.01, 0.01, 0.028, 0.075, 0.135, 0.175],
      "Marmara": [0.125, 0.102, 0.092, 0.078, 0.062, 0.052, 0.035, 0.038, 0.065, 0.105, 0.116, 0.13],
      "İç Anadolu": [0.105, 0.092, 0.102, 0.128, 0.142, 0.078, 0.03, 0.026, 0.038, 0.072, 0.085, 0.102],
      "Doğu Anadolu": [0.085, 0.088, 0.108, 0.142, 0.155, 0.085, 0.038, 0.03, 0.038, 0.078, 0.078, 0.075],
      "Güneydoğu Anadolu": [0.168, 0.152, 0.138, 0.112, 0.068, 0.014, 0.004, 0.004, 0.012, 0.065, 0.113, 0.15]
    };
    const rw = regimes[nearestProv.region] || regimes["İç Anadolu"];
    const phase = [-0.95, -0.82, -0.42, 0.08, 0.52, 0.88, 1.0, 0.96, 0.62, 0.12, -0.42, -0.82];
    const cont = (["Doğu Anadolu", "İç Anadolu", "Güneydoğu Anadolu"].includes(nearestProv.region) ? 12.5 : 8.8) + (elev > 1400 ? 2.2 : 0);

    let terrainType = "Dik Dağlık / Vadi Yamacı";
    if (maskVal === 2) terrainType = "İç Göl Havzası";
    else if (slopeDeg < 3 && elev < 250) terrainType = "Alüvyal Kıyı / Delta Ovası";
    else if (slopeDeg < 4.5) terrainType = "Düz Ova / Taban Arazi";
    else if (slopeDeg < 11 && elev >= 800) terrainType = "Dalgalı Yüksek Plato";
    else if (slopeDeg < 18) terrainType = "Eğimli Yamaç Arazisi";
    else if (elev > 2200) terrainType = "Sarp Yüksek Dağ Kuşağı";

    return {
      in_turkey: true,
      data_source: dataSource,
      coordinates: { lat: Math.round(lat * 10000) / 10000, lon: Math.round(lon * 10000) / 10000 },
      location: {
        province: nearestProv.name,
        plate: nearestProv.id,
        region: nearestProv.region,
        distance_to_center_km: Math.round(minKm * 10) / 10,
        terrain_type: terrainType,
        is_lake: maskVal === 2
      },
      metrics: {
        elevation_m: elev,
        slope_deg: slopeDeg,
        slope_pct: slopePct,
        aspect_deg: aspectDeg,
        aspect_code: aspectCode,
        aspect_name: aspectName,
        precip_mm: precip,
        wind_ms: windMs,
        wind_kmh: Math.round(windMs * 36) / 10,
        wind_dir_deg: windDirDeg,
        wind_dir_code: windCode,
        wind_dir_name: windName,
        temp_c: tempC,
        sunshine_h: sunH,
        air_density: rho
      },
      ai_scores: scores,
      xai,
      engineering: {
        optimal_pv_tilt_deg: Math.round((lat * 0.76 + 3.1) * 10) / 10,
        est_pv_kwh_kwp: Math.round(sunH * 365 * 0.76 * (1 + 0.04 * southAsp)),
        wind_power_80m_wm2: Math.round(0.5 * rho * Math.pow(windMs * 1.32, 3)),
        recommended_crops: recommendCropsLocal(elev, slopeDeg, precip, tempC, nearestProv.region)
      },
      monthly: {
        months: ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"],
        precip_mm: rw.map((w) => Math.round(precip * w * 10) / 10),
        temp_c: phase.map((p) => Math.round((tempC + cont * p) * 10) / 10)
      },
      turkey_averages: {
        elevation_m: 1132,
        slope_deg: 11.4,
        precip_mm: 574,
        wind_ms: 3.3,
        temp_c: 13.1,
        sunshine_h: 6.9
      }
    };
  }

  async function generateExpertCommentBrowser(analysis, question = "", geminiKey = "") {
    const loc = analysis.location;
    const m = analysis.metrics;
    const sc = analysis.ai_scores;
    const eng = analysis.engineering;
    let fallbackNote = "";

    if (geminiKey && geminiKey.trim()) {
      let prompt =
        `Sen TÜBİTAK 4006 Bilim Fuarı projesinde çalışan Coğrafi ve İklimsel Yapay Zeka Uzmanısın.\n` +
        `Konum: ${loc.province} (${loc.region}), Koordinat: ${analysis.coordinates.lat}K, ${analysis.coordinates.lon}D, Arazi: ${loc.terrain_type}.\n` +
        `Ölçümler: Yükselti ${m.elevation_m} m, Eğim ${m.slope_deg}° (%${m.slope_pct}, Bakı: ${m.aspect_name}), ` +
        `Yıllık Yağış ${m.precip_mm} mm, Rüzgar ${m.wind_ms} m/s (${m.wind_dir_name}), Sıcaklık ${m.temp_c}°C, Güneşlenme ${m.sunshine_h} sa/gün.\n` +
        `Makine Öğrenmesi (GBDT) Skorları: RES=${sc.res}/100, GES=${sc.ges}/100, Tarım=${sc.agri}/100, Heyelan/Erozyon Riski=${sc.risk}/100.\n`;
      if (question.trim()) {
        prompt += `\nKullanıcı Sorusu: ${question.trim()}\nLütfen bilimsel, anlaşılır ve Türkçe olarak 4-6 cümlede yanıtla.`;
      } else {
        prompt += `\nBu noktanın iklim/topoğrafya karakterini, en uygun yatırım/kullanım alanını ve dikkat edilmesi gereken riskleri Türkçe 3 kısa maddede özetle.`;
      }

      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey.trim())}`;
        const resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const json = await resp.json();
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return { mode: "gemini_live", text };
      } catch (_) {
        fallbackNote = "(Not: Gemini API bağlantısı kurulamadı, yerleşik Hibrit Uzman AI yanıtladı.)\n\n";
      }
    }

    const q = (question || "").toLowerCase().trim();
    if (q) {
      if (["rüzgar", "res", "türbin"].some((w) => q.includes(w))) {
        const verdict =
          sc.res >= 65
            ? "yüksek verimli ticari RES yatırımı için uygundur"
            : sc.res >= 42
            ? "orta ölçekli/hibrit rüzgar türbinleri için değerlendirilebilir"
            : "düşük rüzgar hızı veya topoğrafik kısıtlar nedeniyle büyük RES için önerilmez";
        return {
          mode: "hybrid_expert",
          text:
            `${fallbackNote}**Rüzgar Enerjisi Analizi (${loc.province}):** Bu noktada 10m yıllık ortalama rüzgar hızı **${m.wind_ms} m/s** (${m.wind_dir_name}) ` +
            `ve 80m kule yüksekliğinde tahmini güç yoğunluğu **${eng.wind_power_80m_wm2} W/m²** düzeyindedir. ` +
            `GBDT modelimiz **${sc.res}/100** skor üretmiştir; saha ${verdict}. ` +
            `Arazi eğiminin **${m.slope_deg}°** olması ${m.slope_deg < 14 ? "inşaat ve türbin nakliyesini kolaylaştırır." : "yol ve vinç platformu maliyetini artıracağından mikro-konumlama gerektirir."}`
        };
      }
      if (["güneş", "ges", "panel", "solar"].some((w) => q.includes(w))) {
        return {
          mode: "hybrid_expert",
          text:
            `${fallbackNote}**Güneş Enerjisi (GES) Analizi (${loc.province}):** Günlük ortalama **${m.sunshine_h} saat** güneşlenme ve yıllık **${m.precip_mm} mm** yağış rejimiyle ` +
            `GES uygunluk skoru **${sc.ges}/100** olarak hesaplanmıştır. Paneller **${eng.optimal_pv_tilt_deg}°** sabit güney eğimle yerleştirildiğinde ` +
            `yıllık tahmini **${eng.est_pv_kwh_kwp} kWh/kWp** elektrik üretimi beklenir. Yamaç bakısının **${m.aspect_name}** ve eğimin **${m.slope_deg}°** olması ` +
            `${m.slope_deg < 10 ? "panel yerleşimi için idealdir." : "tesviye ve kazık çakma maliyeti doğurabilir."}`
        };
      }
      if (["tarım", "ürün", "ekim", "bitki", "toprak", "ağaç"].some((w) => q.includes(w))) {
        return {
          mode: "hybrid_expert",
          text:
            `${fallbackNote}**Tarımsal Uygunluk Analizi (${loc.province}):** **${m.elevation_m} m** rakım, **${m.temp_c}°C** ortalama sıcaklık ve **${m.precip_mm} mm** yağış ` +
            `koşullarında tarımsal uygunluk skoru **${sc.agri}/100** olarak tahmin edilmiştir. Bu mikro-iklim için önerilen başlıca ürünler: **${eng.recommended_crops.join(", ")}**. ` +
            `${m.slope_deg >= 10 ? "Eğim yüksek olduğu için eğime dik sürüm veya teraslama şarttır." : "Düşük eğim makineli tarım ve damla sulama için elverişlidir."}`
        };
      }
      if (["heyelan", "afet", "erozyon", "sel", "risk"].some((w) => q.includes(w))) {
        const riskLvl = sc.risk >= 65 ? "YÜKSEK" : sc.risk >= 38 ? "ORTA" : "DÜŞÜK";
        return {
          mode: "hybrid_expert",
          text:
            `${fallbackNote}**Doğal Afet (Heyelan & Erozyon) Değerlendirmesi:** Yapay zeka modelimiz bu noktada **${sc.risk}/100 (${riskLvl})** risk skoru hesaplamıştır. ` +
            `**${m.slope_deg}°** eğim ile **${m.precip_mm} mm/yıl** yağışın birlikte etkisi ` +
            `${sc.risk >= 55 ? "yamaç doygunluğunu artırarak kütle hareketi/heyelan tehlikesi oluşturmaktadır; drenaj kanalları ve derin köklü ağaçlandırma önerilir." : "kütle hareketi açısından sınırlı bir tehlike göstermektedir; mevsimsel sağanaklarda yüzeysel akış kontrolü yeterlidir."}`
        };
      }
    }

    const sectors = [
      ["Güneş Enerjisi (GES)", sc.ges],
      ["Rüzgar Enerjisi (RES)", sc.res],
      ["Tarımsal Üretim", sc.agri]
    ].sort((a, b) => b[1] - a[1]);
    const best = sectors[0];
    const riskNote =
      sc.risk >= 58
        ? `Yüksek eğim (${m.slope_deg}°) ve yağış (${m.precip_mm} mm) birleşimi nedeniyle **heyelan/erozyon riski yüksektir (${sc.risk}/100)**; yamaç drenajı ve teraslama uygulanmalıdır.`
        : `Heyelan ve şiddetli erozyon riski **${sc.risk}/100** ile kontrol edilebilir düzeydedir.`;

    return {
      mode: "hybrid_expert",
      text:
        `${fallbackNote}• **Topoğrafik ve İklimsel Karakter:** ${loc.province} (${loc.region}) sınırlarındaki bu nokta **${m.elevation_m} m** rakımda, **${loc.terrain_type}** karakterindedir. ` +
        `Türkiye ortalamasına (1132 m, 574 mm) kıyasla **${m.elevation_m > 1132 ? "daha yüksek" : "daha alçak"}** rakımlı ve **${m.precip_mm > 574 ? "daha yağışlı" : "daha az yağışlı"}** (${m.precip_mm} mm/yıl) bir yapı gösterir.\n` +
        `• **Yapay Zeka Yatırım & Üretim Önerisi:** GBDT modellerimize göre sahanın en güçlü potansiyeli **${best[0]} (${best[1]}/100)** alanındadır. ` +
        `GES kurulumunda **${eng.optimal_pv_tilt_deg}°** panel açısıyla ~**${eng.est_pv_kwh_kwp} kWh/kWp**, tarımda ise **${eng.recommended_crops.slice(0, 3).join(", ")}** öne çıkmaktadır.\n` +
        `• **Mühendislik ve Afet Riski Notu:** ${riskNote}`
    };
  }

  window.MLPredictor = {
    buildAiGrids,
    quickHoverSample,
    analyzeLocalFallback: analyzeHybridBrowser,
    analyzeHybridBrowser,
    generateExpertCommentBrowser
  };
})();
