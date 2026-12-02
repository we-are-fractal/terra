/**
 * TÜR-3D İKLİM AI — Tarayıcı İçi GBDT Makine Öğrenmesi Çıkarım, Senaryo, MCDA, Kesit,
 * Canlı Open-Meteo ve Uzman AI Motoru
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

  // Türkiye ortalaması referans vektörü (turkey_averages ve baslat.py ile birebir tutarlı)
  const BASELINE_TR = [1132.0, 11.4, 574.0, 3.3, 13.1, 6.9, 0.0, 39.0];

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function degToCompass(deg) {
    const idx = Math.floor((((deg % 360) + 360) % 360 + 22.5) / 45) % 8;
    return COMPASS_TR[idx];
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371.0;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat * 0.5) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon * 0.5) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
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

  /**
   * Karar ağaçlarının eğitim aralığı dışındaki aşırı ısınmalarda (+1..+3°C) doyuma ulaşmasını
   * önleyen fiziksel iklim stres düzeltmesi:
   * - GES: Silikon PV hücre sıcaklık kaybı (~%0.42/°C) vs azalan bulutluluk dengesi
   * - Tarım: Sıcak/kurak ovalarda artan evapotranspirasyon (PET ~%6/°C) ve ısı stresi;
   *   soğuk yüksek platolarda (<8.5°C) ise uzayan vejetasyon dönemi katkısı
   * - Afet: Isınan atmosferde aşırı yağış / kurak toprak çatlaması kaynaklı erozyon artışı
   */
  function applyScenarioPhysicsAdjustments(scores, baseTempC, tempVal, precipVal, slopeDeg, dTemp, dPrecipPct) {
    if (dTemp === 0 && dPrecipPct === 0) return scores;

    let { ges, res, agri, risk } = scores;

    if (dTemp > 0) {
      // 1) GES: Sıcak bölgelerde PV modül sıcaklık verim kaybı
      const heatZone = clamp((tempVal - 11.0) / 10.0, 0.25, 1.35);
      ges -= dTemp * 0.85 * heatZone;

      // 2) Tarım: Sıcak bölgelerde PET & ısı stresi; çok soğuk yaylalarda ise ılımanlaşma
      if (baseTempC >= 10.5) {
        const hotStress = clamp((tempVal - 10.5) / 8.5, 0.4, 1.85);
        const dryMult = precipVal < 520 ? 1.35 : precipVal < 750 ? 1.05 : 0.80;
        agri -= dTemp * 2.6 * hotStress * dryMult;
      } else if (baseTempC <= 8.5) {
        // Doğu Anadolu gibi soğuk yüksek platolarda büyüme sezonu uzaması
        agri += dTemp * 1.15;
      }

      // 3) Afet Riski: Artan ısı dalgası + konvektif sağanak / erozyon hassasiyeti
      const slopeF = clamp(0.45 + slopeDeg / 22.0, 0.45, 1.55);
      risk += dTemp * 0.95 * slopeF;
    }

    if (dPrecipPct !== 0) {
      const dryFrac = -dPrecipPct / 25.0; // -%25 yağış -> +1.0 kuraklık
      ges += dryFrac * 2.2;
      agri -= dryFrac * (precipVal < 650 ? 5.8 : 2.6);
      risk -= dryFrac * clamp(slopeDeg / 16.0, 0.3, 1.4) * 2.4;
    }

    return {
      ges: Math.round(clamp(ges, 0, 100) * 10) / 10,
      res: Math.round(clamp(res, 0, 100) * 10) / 10,
      agri: Math.round(clamp(agri, 0, 100) * 10) / 10,
      risk: Math.round(clamp(risk, 0, 100) * 10) / 10
    };
  }

  function buildAiGrids(grid, mlBundle, scenario = null) {
    const rows = grid.rows;
    const cols = grid.cols;
    const gesGrid = Array.from({ length: rows }, () => new Float32Array(cols));
    const resGrid = Array.from({ length: rows }, () => new Float32Array(cols));
    const agriGrid = Array.from({ length: rows }, () => new Float32Array(cols));
    const riskGrid = Array.from({ length: rows }, () => new Float32Array(cols));

    const dTemp = scenario ? Number(scenario.deltaTempC || 0) : 0;
    const dPrecipPct = scenario ? Number(scenario.deltaPrecipPct || 0) : 0;
    const precipMult = 1 + dPrecipPct / 100;
    const sunShift = clamp(-dPrecipPct * 0.012, -0.45, 0.45);
    const hasScenario = dTemp !== 0 || dPrecipPct !== 0;

    const mGes = mlBundle.models.ges;
    const mRes = mlBundle.models.res;
    const mAgri = mlBundle.models.agri;
    const mRisk = mlBundle.models.risk;

    for (let r = 0; r < rows; r++) {
      const lat = grid.lats[r];
      const maskRow = grid.mask[r];
      const elevRow = grid.elev[r];
      const slopeRow = grid.slope[r];
      const precipRow = grid.precip[r];
      const windRow = grid.wind[r];
      const tempRow = grid.temp[r];
      const sunRow = grid.sun[r];
      const aspRow = grid.aspect[r];

      for (let c = 0; c < cols; c++) {
        if (maskRow[c] === 0) continue;
        const southAsp = -Math.cos((aspRow[c] * Math.PI) / 180);
        const precipVal = Math.max(80, precipRow[c] * precipMult);
        const tempVal = tempRow[c] + dTemp;
        const sunVal = clamp(sunRow[c] + sunShift, 3.2, 9.2);
        const x = [elevRow[c], slopeRow[c], precipVal, windRow[c], tempVal, sunVal, southAsp, lat];
        let sc = {
          ges: predictGBDT(mGes, x),
          res: predictGBDT(mRes, x),
          agri: predictGBDT(mAgri, x),
          risk: predictGBDT(mRisk, x)
        };
        if (hasScenario) {
          sc = applyScenarioPhysicsAdjustments(sc, tempRow[c], tempVal, precipVal, slopeRow[c], dTemp, dPrecipPct);
        }
        gesGrid[r][c] = sc.ges;
        resGrid[r][c] = sc.res;
        agriGrid[r][c] = sc.agri;
        riskGrid[r][c] = sc.risk;
      }
    }
    return { ai_ges: gesGrid, ai_res: resGrid, ai_agri: agriGrid, ai_risk: riskGrid };
  }

  function predictScenarioPoint(analysis, mlBundle, deltaTempC = 0, deltaPrecipPct = 0) {
    if (!analysis || !analysis.in_turkey || !mlBundle) return null;
    const m = analysis.metrics;
    const lat = analysis.coordinates.lat;
    const southAsp = Math.round(-Math.cos((m.aspect_deg * Math.PI) / 180) * 1000) / 1000;
    const precipVal = Math.max(80, Math.round(m.precip_mm * (1 + deltaPrecipPct / 100)));
    const tempVal = Math.round((m.temp_c + deltaTempC) * 10) / 10;
    const sunVal = clamp(m.sunshine_h + clamp(-deltaPrecipPct * 0.012, -0.45, 0.45), 3.2, 9.2);
    const x = [m.elevation_m, m.slope_deg, precipVal, m.wind_ms, tempVal, sunVal, southAsp, lat];
    const rawScores = {
      ges: predictGBDT(mlBundle.models.ges, x),
      res: predictGBDT(mlBundle.models.res, x),
      agri: predictGBDT(mlBundle.models.agri, x),
      risk: predictGBDT(mlBundle.models.risk, x)
    };
    const nextScores = applyScenarioPhysicsAdjustments(
      rawScores,
      m.temp_c,
      tempVal,
      precipVal,
      m.slope_deg,
      deltaTempC,
      deltaPrecipPct
    );
    const base = analysis.ai_scores;
    const baseEng = analysis.engineering || {};
    // PV termal verim kaybı (~%0.42/°C) + bulutluluk değişimi
    const pvThermalFactor = clamp(1 - deltaTempC * 0.0042 - deltaPrecipPct * 0.0014, 0.90, 1.06);
    const estPv = Math.round((baseEng.est_pv_kwh_kwp || 1550) * pvThermalFactor);
    const nextCrops = recommendCropsLocal(
      m.elevation_m,
      m.slope_deg,
      precipVal,
      tempVal,
      analysis.location?.region || ""
    );

    return {
      metrics: { temp_c: tempVal, precip_mm: precipVal, sunshine_h: Math.round(sunVal * 10) / 10 },
      scores: nextScores,
      engineering: {
        ...baseEng,
        est_pv_kwh_kwp: estPv,
        recommended_crops: nextCrops
      },
      deltas: {
        ges: Math.round((nextScores.ges - base.ges) * 10) / 10,
        res: Math.round((nextScores.res - base.res) * 10) / 10,
        agri: Math.round((nextScores.agri - base.agri) * 10) / 10,
        risk: Math.round((nextScores.risk - base.risk) * 10) / 10
      }
    };
  }

  function findTopSites(grid, provinces, aiGrids, opts = {}) {
    const layerKey = opts.layerKey || "ai_ges";
    const threshold = opts.threshold != null ? Number(opts.threshold) : 75;
    const maxSlope = opts.maxSlope != null ? Number(opts.maxSlope) : 14;
    const direction = opts.direction || "gte"; // "gte" | "lte"
    const limit = opts.limit || 5;

    const src = aiGrids[layerKey] || aiGrids.ai_ges;
    const { rows, cols, mask, slope, lats, lons } = grid;
    let totalLand = 0;
    let matchCount = 0;
    const byProv = new Map();

    for (let r = 0; r < rows; r++) {
      const lat = lats[r];
      const cosLat = Math.cos((lat * Math.PI) / 180);
      for (let c = 0; c < cols; c++) {
        if (mask[r][c] !== 1) continue;
        totalLand++;
        const sc = src[r][c];
        const sl = slope[r][c];
        const okScore = direction === "lte" ? sc <= threshold : sc >= threshold;
        if (!okScore || sl > maxSlope) continue;
        matchCount++;

        const lon = lons[c];
        let bestProv = provinces[0];
        let bestD = 1e9;
        for (let i = 0; i < provinces.length; i++) {
          const p = provinces[i];
          const d = (lat - p.lat) ** 2 + ((lon - p.lon) * cosLat) ** 2;
          if (d < bestD) {
            bestD = d;
            bestProv = p;
          }
        }
        const cur = byProv.get(bestProv.id);
        const better = !cur || (direction === "lte" ? sc < cur.bestScore : sc > cur.bestScore);
        if (!cur) {
          byProv.set(bestProv.id, {
            id: bestProv.id,
            province: bestProv.name,
            region: bestProv.region,
            bestScore: Math.round(sc * 10) / 10,
            bestSlope: Math.round(sl * 10) / 10,
            lat: Math.round(lat * 1000) / 1000,
            lon: Math.round(lon * 1000) / 1000,
            cells: 1,
            sumScore: sc
          });
        } else {
          cur.cells++;
          cur.sumScore += sc;
          if (better) {
            cur.bestScore = Math.round(sc * 10) / 10;
            cur.bestSlope = Math.round(sl * 10) / 10;
            cur.lat = Math.round(lat * 1000) / 1000;
            cur.lon = Math.round(lon * 1000) / 1000;
          }
        }
      }
    }

    const ranked = [...byProv.values()]
      .map((item) => ({
        ...item,
        avgScore: Math.round((item.sumScore / item.cells) * 10) / 10
      }))
      .sort((a, b) =>
        direction === "lte"
          ? a.bestScore - b.bestScore || b.cells - a.cells
          : b.bestScore - a.bestScore || b.cells - a.cells
      )
      .slice(0, limit);

    return {
      matchCount,
      totalLand,
      matchPct: totalLand ? Math.round((matchCount / totalLand) * 1000) / 10 : 0,
      sites: ranked
    };
  }

  function sampleElevationTransect(grid, p1, p2, samples = 64) {
    const { bbox, rows, cols } = grid;
    const distKm = Math.round(haversineKm(p1.lat, p1.lon, p2.lat, p2.lon) * 10) / 10;
    const pts = [];
    let maxElev = -Infinity;
    let minElev = Infinity;
    let elevGain = 0;
    let prevElev = null;

    for (let i = 0; i < samples; i++) {
      const t = i / (samples - 1);
      const lat = p1.lat + (p2.lat - p1.lat) * t;
      const lon = p1.lon + (p2.lon - p1.lon) * t;
      const rf = clamp(((lat - bbox.lat_min) / (bbox.lat_max - bbox.lat_min)) * (rows - 1), 0, rows - 1);
      const cf = clamp(((lon - bbox.lon_min) / (bbox.lon_max - bbox.lon_min)) * (cols - 1), 0, cols - 1);
      const rn = Math.round(rf);
      const cn = Math.round(cf);
      const isSea = grid.mask[rn][cn] === 0;
      const elev = isSea ? 0 : Math.round(Math.max(0, bilinearSample(grid.elev, rf, cf, rows, cols)));
      const precip = isSea ? 0 : Math.round(bilinearSample(grid.precip, rf, cf, rows, cols));
      const slope = isSea ? 0 : Math.round(bilinearSample(grid.slope, rf, cf, rows, cols) * 10) / 10;

      if (elev > maxElev) maxElev = elev;
      if (elev < minElev) minElev = elev;
      if (prevElev !== null && elev > prevElev) elevGain += elev - prevElev;
      prevElev = elev;

      pts.push({
        t,
        dist_km: Math.round(distKm * t * 10) / 10,
        lat,
        lon,
        elev,
        precip,
        slope,
        isSea
      });
    }

    return {
      distance_km: distKm,
      max_elev: Number.isFinite(maxElev) ? maxElev : 0,
      min_elev: Number.isFinite(minElev) ? minElev : 0,
      elev_gain: Math.round(elevGain),
      points: pts
    };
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
    const temp = Math.round(bilinearSample(grid.temp, rf, cf, rows, cols) * 10) / 10;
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
    return { elev, slope, precip, temp, province: bestProv.name, isLake: grid.mask[rn][cn] === 2 };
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
      return ["Arpa & Çavdar", "Yem Bitkileri (Yonca/Korunga)", "Kayısı / Ceviz (Vadi İçi)", "Büyükbaş Mera Hayvancılığı"];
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
      const times = d.time || [];
      const prRaw = d.precipitation_sum || [];
      const tpRaw = d.temperature_2m_mean || [];
      const pr = prRaw.filter((v) => v !== null);
      const tp = tpRaw.filter((v) => v !== null);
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

      // Gerçek 12 aylık ERA5 ortalamaları
      const mPrSum = new Float64Array(12);
      const mPrYrs = Array.from({ length: 12 }, () => new Set());
      const mTpSum = new Float64Array(12);
      const mTpCnt = new Int32Array(12);
      for (let i = 0; i < times.length; i++) {
        const ds = times[i];
        if (!ds || ds.length < 7) continue;
        const mo = parseInt(ds.slice(5, 7), 10) - 1;
        const yr = ds.slice(0, 4);
        if (prRaw[i] != null) {
          mPrSum[mo] += prRaw[i];
          mPrYrs[mo].add(yr);
        }
        if (tpRaw[i] != null) {
          mTpSum[mo] += tpRaw[i];
          mTpCnt[mo]++;
        }
      }
      let monthlyLive = null;
      if (mPrYrs.every((s) => s.size > 0) && Array.from(mTpCnt).every((c) => c > 0)) {
        monthlyLive = {
          months: ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"],
          precip_mm: Array.from({ length: 12 }, (_, i) => Math.round((mPrSum[i] / mPrYrs[i].size) * 10) / 10),
          temp_c: Array.from({ length: 12 }, (_, i) => Math.round((mTpSum[i] / mTpCnt[i]) * 10) / 10),
          source: "era5_live"
        };
      }

      return {
        elev_m: Math.round(Math.max(0, zC)),
        slope_deg: slopeDeg,
        aspect_deg: aspectDeg,
        precip_mm: precipAnn,
        temp_c: tempAnn,
        wind_ms: windMs,
        wind_dir_deg: wDeg,
        sun_h: sunH,
        monthly_live: monthlyLive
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
    let monthlyLive = null;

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
        monthlyLive = live.monthly_live;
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

    const monthly = monthlyLive || {
      months: ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"],
      precip_mm: rw.map((w) => Math.round(precip * w * 10) / 10),
      temp_c: phase.map((p) => Math.round((tempC + cont * p) * 10) / 10),
      source: "regional_model"
    };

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
      monthly,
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

  async function generateExpertCommentBrowser(analysis, question = "", extra = {}) {
    const loc = analysis.location;
    const m = analysis.metrics;
    const sc = analysis.ai_scores;
    const eng = analysis.engineering;
    const parcel = extra?.parcel || null;
    const compare = extra?.compare && extra.compare.in_turkey ? extra.compare : null;
    const q = (question || "").toLowerCase().trim();

    if (q) {
      if (compare && ["kıyas", "karşılaş", "hangisi", "fark", "iki"].some((w) => q.includes(w))) {
        const cLoc = compare.location;
        const cSc = compare.ai_scores;
        const gesWin = sc.ges >= cSc.ges ? `${loc.province} (${sc.ges})` : `${cLoc.province} (${cSc.ges})`;
        const resWin = sc.res >= cSc.res ? `${loc.province} (${sc.res})` : `${cLoc.province} (${cSc.res})`;
        const agriWin = sc.agri >= cSc.agri ? `${loc.province} (${sc.agri})` : `${cLoc.province} (${cSc.agri})`;
        const safeWin = sc.risk <= cSc.risk ? `${loc.province} (${sc.risk})` : `${cLoc.province} (${cSc.risk})`;
        return {
          mode: "hybrid_expert",
          text:
            `**Konum Kıyaslama Özeti (${loc.province} vs ${cLoc.province}):**\n` +
            `• **Güneş Enerjisi (GES):** **${gesWin}** öne çıkıyor (${loc.province}: ${sc.ges}/100 · ${cLoc.province}: ${cSc.ges}/100).\n` +
            `• **Rüzgar (RES) & Tarım:** RES tarafında **${resWin}**, tarımsal uygunlukta **${agriWin}** daha avantajlı.\n` +
            `• **Afet Güvenliği:** Daha düşük heyelan/erozyon riskiyle **${safeWin}** daha güvenli zemine sahiptir.`
        };
      }

      if (parcel && ["2035", "gelecek", "kuraklık", "iklim değiş", "timestral", "projeksiyon"].some((w) => q.includes(w))) {
        const tRange = Array.isArray(parcel.temp_2035_range)
          ? ` (P10–P90: ${parcel.temp_2035_range[0]}°C – ${parcel.temp_2035_range[1]}°C)`
          : "";
        return {
          mode: "hybrid_expert",
          text:
            `**2035 İklim Projeksiyonu (${loc.province}):** Mistral AI **Timestral-5M** modeline göre 2035 medyan sıcaklığı **${parcel.temp_2035}°C**${tRange}, ` +
            `yıllık medyan yağış **${parcel.precip_2035} mm** ve yeşil örtü indeksi **${parcel.veg_current} → ${parcel.veg_2035}** yönünde öngörülmektedir. ` +
            `Bu parselde yılda ~**${Number(parcel.rainwater_tons || 0).toLocaleString("tr-TR")} ton** yağmur suyu hasadı ve damla sulama planlaması uzun vadeli kuraklık dayanımını güçlendirir.`
        };
      }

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
            `**Rüzgar Enerjisi Analizi (${loc.province}):** Bu noktada 10m yıllık ortalama rüzgar hızı **${m.wind_ms} m/s** (${m.wind_dir_name}) ` +
            `ve 80m kule yüksekliğinde tahmini güç yoğunluğu **${eng.wind_power_80m_wm2} W/m²** düzeyindedir. ` +
            `GBDT modelimiz **${sc.res}/100** skor üretmiştir; saha ${verdict}. ` +
            `Arazi eğiminin **${m.slope_deg}°** olması ${m.slope_deg < 14 ? "inşaat ve türbin nakliyesini kolaylaştırır." : "yol ve vinç platformu maliyetini artıracağından mikro-konumlama gerektirir."}`
        };
      }
      if (["güneş", "ges", "panel", "solar", "kapasite", "karbon"].some((w) => q.includes(w))) {
        const parcelNote = parcel
          ? ` Seçili **${parcel.area_donum} dönüm** parselde yaklaşık **${parcel.ges_kwp} kWp** kurulu güç (~**${parcel.ges_mwh_yr} MWh/yıl**, **${parcel.households_eq} hane** eşdeğeri ve yılda **${parcel.co2_saved_tons} ton CO₂** tasarrufu) öngörülür.`
          : "";
        return {
          mode: "hybrid_expert",
          text:
            `**Güneş Enerjisi (GES) Analizi (${loc.province}):** Günlük ortalama **${m.sunshine_h} saat** güneşlenme ve yıllık **${m.precip_mm} mm** yağış rejimiyle ` +
            `GES uygunluk skoru **${sc.ges}/100** olarak hesaplanmıştır. Paneller **${eng.optimal_pv_tilt_deg}°** sabit güney eğimle yerleştirildiğinde ` +
            `yıllık tahmini **${eng.est_pv_kwh_kwp} kWh/kWp** elektrik üretimi beklenir. Yamaç bakısının **${m.aspect_name}** ve eğimin **${m.slope_deg}°** olması ` +
            `${m.slope_deg < 10 ? "panel yerleşimi için idealdir." : "tesviye ve kazık çakma maliyeti doğurabilir."}${parcelNote}`
        };
      }
      if (["tarım", "ürün", "ekim", "bitki", "toprak", "ağaç", "su"].some((w) => q.includes(w))) {
        const rainNote = parcel
          ? ` **${parcel.area_donum} dönüm** alanda yıllık ~**${Number(parcel.rainwater_tons || 0).toLocaleString("tr-TR")} ton** yağmur suyu hasadı (su dengesi %${parcel.water_balance_pct}) mümkündür.`
          : "";
        return {
          mode: "hybrid_expert",
          text:
            `**Tarımsal Uygunluk Analizi (${loc.province}):** **${m.elevation_m} m** rakım, **${m.temp_c}°C** ortalama sıcaklık ve **${m.precip_mm} mm** yağış ` +
            `koşullarında tarımsal uygunluk skoru **${sc.agri}/100** olarak tahmin edilmiştir. Bu mikro-iklim için önerilen başlıca ürünler: **${eng.recommended_crops.join(", ")}**. ` +
            `${m.slope_deg >= 10 ? "Eğim yüksek olduğu için eğime dik sürüm veya teraslama şarttır." : "Düşük eğim makineli tarım ve damla sulama için elverişlidir."}${rainNote}`
        };
      }
      if (["heyelan", "afet", "erozyon", "sel", "risk"].some((w) => q.includes(w))) {
        const riskLvl = sc.risk >= 65 ? "YÜKSEK" : sc.risk >= 38 ? "ORTA" : "DÜŞÜK";
        return {
          mode: "hybrid_expert",
          text:
            `**Doğal Afet (Heyelan & Erozyon) Değerlendirmesi:** Yapay zeka modelimiz bu noktada **${sc.risk}/100 (${riskLvl})** risk skoru hesaplamıştır. ` +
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
    const projNote = parcel && parcel.temp_2035 != null
      ? ` Timestral-5M 2035 medyanı **${parcel.temp_2035}°C** ve **${parcel.precip_2035} mm** düzeyindedir.`
      : "";

    return {
      mode: "hybrid_expert",
      text:
        `• **Topoğrafik ve İklimsel Karakter:** ${loc.province} (${loc.region}) sınırlarındaki bu nokta **${m.elevation_m} m** rakımda, **${loc.terrain_type}** karakterindedir. ` +
        `Türkiye ortalamasına (1132 m, 574 mm) kıyasla **${m.elevation_m > 1132 ? "daha yüksek" : "daha alçak"}** rakımlı ve **${m.precip_mm > 574 ? "daha yağışlı" : "daha az yağışlı"}** (${m.precip_mm} mm/yıl) bir yapı gösterir.${projNote}\n` +
        `• **Yapay Zeka Yatırım & Üretim Önerisi:** GBDT modellerimize göre sahanın en güçlü potansiyeli **${best[0]} (${best[1]}/100)** alanındadır. ` +
        `GES kurulumunda **${eng.optimal_pv_tilt_deg}°** panel açısıyla ~**${eng.est_pv_kwh_kwp} kWh/kWp**, tarımda ise **${eng.recommended_crops.slice(0, 3).join(", ")}** öne çıkmaktadır.\n` +
        `• **Mühendislik ve Afet Riski Notu:** ${riskNote}`
    };
  }

  window.MLPredictor = {
    predictGBDT,
    explainGBDT,
    recommendCropsLocal,
    buildAiGrids,
    predictScenarioPoint,
    findTopSites,
    sampleElevationTransect,
    quickHoverSample,
    analyzeLocalFallback: analyzeHybridBrowser,
    analyzeHybridBrowser,
    generateExpertCommentBrowser
  };
})();
