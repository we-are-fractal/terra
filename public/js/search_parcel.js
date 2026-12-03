/**
 * TÜR-3D İKLİM AI — Akıllı Adres, Sokak, Bina, Koordinat Arama ve Arazi/Parsel Gelişim Motoru
 * - Ondalık, DMS (Derece-Dakika-Saniye) ve Google Maps koordinat çözücü
 * - OpenStreetMap Nominatim + Photon hibrit Türkiye sokak/bina/mahalle/arazi arama ve ters-adresleme
 * - Parsel poligon alanı (m², Dönüm, Hektar), çevre ve köşe rakım farkı hesaplayıcı
 * - 2015-2024 gerçek ERA5 çok-yıllı arazi gelişimi + 2035 AI trend projeksiyonu ve parsel istatistikleri
 */
(function () {
  const TR_LAT_MIN = 35.5, TR_LAT_MAX = 42.4;
  const TR_LON_MIN = 25.4, TR_LON_MAX = 45.1;

  /**
   * Kullanıcı girdisinden koordinat (ondalık, DMS veya Google Maps URL) çözümler.
   */
  function parseCoordinates(raw) {
    if (!raw) return null;
    const text = raw.trim();

    // 1) Google Maps URL (@39.9255,32.8662 veya ?q=39.9255,32.8662)
    const urlMatch = text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || text.match(/[?&](?:q|ll)=(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (urlMatch) {
      return normalizeTurkeyPair(parseFloat(urlMatch[1]), parseFloat(urlMatch[2]));
    }

    // 2) DMS (Derece Dakika Saniye): örn. 39°55'31.8"N 32°51'58.3"E veya 39°55'31"K 32°51'58"D
    const dmsRegex = /(\d{1,3})\s*[°d]\s*(\d{1,2})\s*['′m]\s*(\d{1,2}(?:\.\d+)?)\s*["″s]?\s*([NSKGEWDB]?)/gi;
    const dmsMatches = [...text.matchAll(dmsRegex)];
    if (dmsMatches.length >= 2) {
      const toDec = (m) => {
        let val = parseFloat(m[1]) + parseFloat(m[2]) / 60 + parseFloat(m[3]) / 3600;
        const dir = (m[4] || "").toUpperCase();
        if (dir === "S" || dir === "G" || dir === "W" || dir === "B") val = -val;
        return val;
      };
      return normalizeTurkeyPair(toDec(dmsMatches[0]), toDec(dmsMatches[1]));
    }

    // 3) Ondalık sayı çifti: "39.9255, 32.8662" | "39.9255 32.8662" | "39.9255°K, 32.8662°D"
    const cleaned = text
      .replace(/[°]/g, " ")
      .replace(/\b(kuzey|doğu|dogu|north|east|lat|lon|lng|enlem|boylam|[kndeb])\b/gi, " ")
      .trim();

    const numMatch = cleaned.match(/^(-?\d{2}(?:\.\d+)?)\s*[,;/\s]\s*(-?\d{2}(?:\.\d+)?)$/);
    if (numMatch) {
      return normalizeTurkeyPair(parseFloat(numMatch[1]), parseFloat(numMatch[2]));
    }

    return null;
  }

  function normalizeTurkeyPair(a, b) {
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    // Standart (Enlem, Boylam)
    if (a >= TR_LAT_MIN && a <= TR_LAT_MAX && b >= TR_LON_MIN && b <= TR_LON_MAX) {
      // Eğer her ikisi de 35.5..42.4 aralığındaysa varsayılan (lat, lon) kabul edilir
      return { lat: round6(a), lon: round6(b) };
    }
    // Ters girilmişse (Boylam, Enlem) -> örn. GeoJSON sırası "32.8662, 39.9255" veya "43.05, 39.72"
    if (b >= TR_LAT_MIN && b <= TR_LAT_MAX && a >= TR_LON_MIN && a <= TR_LON_MAX) {
      return { lat: round6(b), lon: round6(a) };
    }
    return null;
  }

  function round6(v) {
    return Math.round(v * 1000000) / 1000000;
  }

  function classifyPlaceBadge(typeStr, categoryStr) {
    const t = `${typeStr || ""} ${categoryStr || ""}`.toLowerCase();
    if (/house|building|apartments|school|university|hospital|mosque|commercial|industrial|yes|roof/.test(t)) {
      return { badge: "🏠 Bina / Yapı", zoom: 17.2 };
    }
    if (/road|street|highway|residential|primary|secondary|tertiary|avenue|boulevard|footway/.test(t)) {
      return { badge: "🛣️ Sokak / Cadde", zoom: 16.4 };
    }
    if (/farm|farmland|meadow|orchard|vineyard|allotments|landuse|forest|grass|parcel|plot/.test(t)) {
      return { badge: "🌾 Arazi / Parsel", zoom: 16.0 };
    }
    if (/Peak|volcano|mountain/i.test(t)) {
      return { badge: "🏔️ Dağ / Zirve", zoom: 12.2 };
    }
    if (/suburb|neighbourhood|quarter|village|hamlet|town/.test(t)) {
      return { badge: "🏘️ Mahalle / Köy", zoom: 14.8 };
    }
    return { badge: "📍 Konum / İlçe", zoom: 13.5 };
  }

  function extractExteriorRing(geojson) {
    if (!geojson) return null;
    if (geojson.type === "Polygon" && geojson.coordinates?.[0]?.length >= 4) {
      return geojson.coordinates[0];
    }
    if (geojson.type === "MultiPolygon" && geojson.coordinates?.[0]?.[0]?.length >= 4) {
      return geojson.coordinates[0][0];
    }
    return null;
  }

  /**
   * Çok kaynaklı (Koordinat + Yerel 81 İl/Zirve + OpenStreetMap Nominatim + Photon) Türkiye arama motoru
   */
  async function searchLocations(query, provinces, landmarks) {
    const q = (query || "").trim();
    if (!q) return [];

    const results = [];

    // 1) Doğrudan koordinat kontrolü
    const coord = parseCoordinates(q);
    if (coord) {
      results.push({
        type: "coord",
        badge: "🎯 Koordinat",
        title: `${coord.lat.toFixed(5)}°K, ${coord.lon.toFixed(5)}°D`,
        subtitle: "Doğrudan koordinat noktasına ve arazi parseline git",
        lat: coord.lat,
        lon: coord.lon,
        zoom: 16.2,
        isParcelLevel: true,
        polygonRing: null
      });
    }

    // 2) Yerel hızlı eşleşmeler (81 İl + Önemli Zirveler — Çevrimdışı da anında çalışır)
    const qLow = q.toLocaleLowerCase("tr-TR");
    for (const lm of landmarks || []) {
      if (lm.name.toLocaleLowerCase("tr-TR").includes(qLow)) {
        results.push({
          type: "landmark",
          badge: "🌟 Önemli Nokta",
          title: lm.name,
          subtitle: lm.category,
          lat: lm.lat,
          lon: lm.lon,
          zoom: 12.5,
          isParcelLevel: false,
          polygonRing: null
        });
      }
    }
    for (const pv of provinces || []) {
      if (pv.name.toLocaleLowerCase("tr-TR").startsWith(qLow)) {
        results.push({
          type: "province",
          badge: "🏙️ İl Merkezi",
          title: `${pv.name} (${pv.region})`,
          subtitle: `Rakım: ${pv.elev} m · Yıllık Yağış: ${pv.precip} mm`,
          lat: pv.lat,
          lon: pv.lon,
          zoom: 11.5,
          isParcelLevel: false,
          polygonRing: null
        });
      }
    }

    if (q.length < 3 && results.length > 0) {
      return results.slice(0, 8);
    }

    // 3) Çevrimiçi OpenStreetMap Nominatim (Sokak, Bina, Kurum, Köy, Arazi Sınırı dahil!)
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3500);
      const url =
        `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=tr` +
        `&addressdetails=1&polygon_geojson=1&limit=7&accept-language=tr&q=${encodeURIComponent(q)}`;
      const resp = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);

      if (resp.ok) {
        const items = await resp.json();
        for (const it of items) {
          const lat = parseFloat(it.lat);
          const lon = parseFloat(it.lon);
          if (lat < TR_LAT_MIN || lat > TR_LAT_MAX || lon < TR_LON_MIN || lon > TR_LON_MAX) continue;

          const { badge, zoom } = classifyPlaceBadge(it.type, it.category);
          const parts = (it.display_name || "").split(",").map((s) => s.trim());
          const title = parts.slice(0, 2).join(", ") || it.name || q;
          const subtitle = parts.slice(2, 6).join(", ");
          const ring = extractExteriorRing(it.geojson);
          // Çok büyük il/ilçe sınır poligonlarını parsel kutusu olarak çizme (yalnızca bina/arazi/kampüs ölçeği)
          let parcelRing = null;
          if (ring && ring.length <= 160) {
            const st = computePolygonStats(ring);
            if (st.area_m2 >= 40 && st.area_m2 <= 2500000) {
              parcelRing = ring;
            }
          }

          results.push({
            type: it.type || "place",
            badge,
            title,
            subtitle,
            lat,
            lon,
            zoom,
            isParcelLevel: zoom >= 14.5 || Boolean(parcelRing),
            polygonRing: parcelRing
          });
        }
      }
    } catch (_) {
      // Nominatim erişilemezse Photon yedeğini dene
      try {
        const pResp = await fetch(
          `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&bbox=25.5,35.6,45.0,42.3&limit=6`
        );
        if (pResp.ok) {
          const pJson = await pResp.json();
          for (const ft of pJson.features || []) {
            const [lon, lat] = ft.geometry.coordinates;
            const pr = ft.properties || {};
            const { badge, zoom } = classifyPlaceBadge(pr.osm_value, pr.osm_key);
            const title = [pr.name, pr.street, pr.housenumber].filter(Boolean).join(" ") || q;
            const subtitle = [pr.district, pr.city, pr.state].filter(Boolean).join(", ");
            results.push({
              type: pr.osm_value || "place",
              badge,
              title,
              subtitle,
              lat,
              lon,
              zoom,
              isParcelLevel: zoom >= 14.5,
              polygonRing: null
            });
          }
        }
      } catch (__) {
        // Tamamen çevrimdışı mod — yerel sonuçlar döner
      }
    }

    return results.slice(0, 9);
  }

  /**
   * Haritada tıklanan noktanın sokak/mahalle/köy/ilçe açık adresini getirir.
   */
  async function reverseGeocode(lat, lon) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2600);
    try {
      const url =
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2` +
        `&lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&zoom=18&addressdetails=1&accept-language=tr`;
      const resp = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!resp.ok) return null;
      const data = await resp.json();
      const a = data.address || {};
      const line1 = [
        a.road || a.pedestrian || a.path,
        a.house_number ? `No:${a.house_number}` : "",
        data.name && data.name !== a.road ? `(${data.name})` : ""
      ]
        .filter(Boolean)
        .join(" ");
      const line2 = [
        a.neighbourhood || a.suburb || a.quarter || a.village || a.hamlet,
        a.town || a.city_district || a.county,
        a.province || a.state || a.city
      ]
        .filter(Boolean)
        .join(" · ");
      const full = [line1, line2].filter(Boolean).join(" — ");
      return full || data.display_name || null;
    } catch (_) {
      clearTimeout(timer);
      return null;
    }
  }

  /**
   * Merkez koordinat etrafında verilen Dönüm (1 dönüm = 1.000 m²) büyüklüğünde parsel poligonu oluşturur.
   */
  function makeSquareParcelPolygon(lat, lon, donum = 10) {
    const areaM2 = Math.max(250, donum * 1000);
    const halfSideM = Math.sqrt(areaM2) * 0.5;
    const dLat = halfSideM / 110574.0;
    const dLon = halfSideM / (111320.0 * Math.cos((lat * Math.PI) / 180));
    return [
      [lon - dLon, lat - dLat],
      [lon + dLon, lat - dLat],
      [lon + dLon, lat + dLat],
      [lon - dLon, lat + dLat],
      [lon - dLon, lat - dLat]
    ];
  }

  /**
   * Poligonun [[lon, lat], ...] metrik alanını (m², dönüm, hektar) ve çevre uzunluğunu (m) hesaplar.
   */
  function computePolygonStats(ringLonLat, elevSamplerFn = null) {
    if (!ringLonLat || ringLonLat.length < 3) {
      return { area_m2: 0, area_donum: 0, area_ha: 0, perimeter_m: 0, delta_elev_m: 0 };
    }
    const pts = ringLonLat[0][0] === ringLonLat[ringLonLat.length - 1][0] &&
                ringLonLat[0][1] === ringLonLat[ringLonLat.length - 1][1]
      ? ringLonLat.slice(0, -1)
      : ringLonLat.slice();

    const refLat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const refLon = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cosLat = Math.cos((refLat * Math.PI) / 180);

    const xy = pts.map(([lon, lat]) => [
      (lon - refLon) * 111320.0 * cosLat,
      (lat - refLat) * 110574.0
    ]);

    let area2 = 0;
    let perim = 0;
    let minE = Infinity;
    let maxE = -Infinity;

    for (let i = 0; i < xy.length; i++) {
      const [x1, y1] = xy[i];
      const [x2, y2] = xy[(i + 1) % xy.length];
      area2 += x1 * y2 - x2 * y1;
      perim += Math.hypot(x2 - x1, y2 - y1);
      if (elevSamplerFn) {
        const e = elevSamplerFn(pts[i][1], pts[i][0]);
        if (Number.isFinite(e)) {
          minE = Math.min(minE, e);
          maxE = Math.max(maxE, e);
        }
      }
    }

    const areaM2 = Math.abs(area2) * 0.5;
    const deltaE = Number.isFinite(minE) && Number.isFinite(maxE) ? Math.max(0, Math.round(maxE - minE)) : 0;

    return {
      center_lat: refLat,
      center_lon: refLon,
      area_m2: Math.round(areaM2),
      area_donum: Math.round((areaM2 / 1000) * 100) / 100,
      area_ha: Math.round((areaM2 / 10000) * 100) / 100,
      perimeter_m: Math.round(perim),
      delta_elev_m: deltaE
    };
  }

  // Arka Plan Mistral Timestral-5M Web Worker İstemcisi
  let tsWorker = null;
  let tsReqId = 0;
  const tsPending = new Map();

  function runTimestralForecastAsync(variateSeries, predictionLength) {
    if (typeof Worker !== "undefined") {
      try {
        if (!tsWorker) {
          tsWorker = new Worker("js/timestral_worker.js");
          tsWorker.onmessage = (ev) => {
            const msg = ev.data;
            const cb = tsPending.get(msg.id);
            if (!cb) return;
            tsPending.delete(msg.id);
            if (msg.ok) cb.resolve(msg);
            else cb.reject(new Error(msg.error));
          };
          tsWorker.onerror = (err) => {
            for (const [, cb] of tsPending) cb.reject(err);
            tsPending.clear();
          };
        }
        const id = ++tsReqId;
        const baseUrl = window.location.href.replace(/\/[^/]*$/, "/");
        return new Promise((resolve, reject) => {
          tsPending.set(id, { resolve, reject });
          tsWorker.postMessage({ id, baseUrl, variateSeries, predictionLength });
        });
      } catch (_) {
        // Worker açılamazsa ana iş parçacığında TimestralEngine ile çalıştır
      }
    }
    if (window.TimestralEngine) {
      return window.TimestralEngine.forecastMultivariate(variateSeries, predictionLength);
    }
    return Promise.reject(new Error("TimestralEngine bulunamadı"));
  }

  /**
   * Arazi Gelişim Analizi:
   * 16 yıllık aylık seri (2009–2024 = 192 ay = 6x32 yama) üzerinden gerçek Mistral AI Timestral-5M
   * (mistralai/Timestral-5M) modelini koşturarak 2025–2035 (132 ay) için P10, P25, P50 (Medyan), P75, P90
   * olasılıksal kantil projeksiyonlarını ve arazi istatistiklerini üretir.
   */
  async function computeLandDevelopmentAndStats(analysis, parcelStats) {
    const { lat, lon } = analysis.coordinates;
    const m = analysis.metrics;
    const areaM2 = Math.max(500, parcelStats?.area_m2 || 10000);
    const areaDonum = areaM2 / 1000.0;

    let monthlyVeg = [];
    let monthlyRain = [];
    let monthlyTemp = [];
    let yearlyObserved = null;
    let sourceMode = "model_series";

    // Çevrimiçiyse 2009-2024 (16 tam yıl = 192 ay = tam 6 adet 32'lik Timestral yaması!) ERA5 verisini çek
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3800);
      const url =
        `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
        `&start_date=2009-01-01&end_date=2024-12-31` +
        `&daily=temperature_2m_mean,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration&timezone=auto`;
      const resp = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (resp.ok) {
        const js = await resp.json();
        const d = js.daily || {};
        const times = d.time || [];
        const mBuckets = {};
        const yBuckets = {};

        for (let i = 0; i < times.length; i++) {
          const ym = times[i].slice(0, 7);
          const yr = times[i].slice(0, 4);
          if (!mBuckets[ym]) mBuckets[ym] = { pr: 0, tpSum: 0, tpCnt: 0, et0: 0 };
          if (!yBuckets[yr]) yBuckets[yr] = { pr: 0, tpSum: 0, tpCnt: 0, et0: 0, frost: 0, gdd: 0 };

          const mb = mBuckets[ym];
          const yb = yBuckets[yr];
          const pr = d.precipitation_sum?.[i];
          const tp = d.temperature_2m_mean?.[i];
          const tmin = d.temperature_2m_min?.[i];
          const et = d.et0_fao_evapotranspiration?.[i];

          if (pr != null) { mb.pr += pr; yb.pr += pr; }
          if (tp != null) {
            mb.tpSum += tp; mb.tpCnt++;
            yb.tpSum += tp; yb.tpCnt++;
            if (tp > 10) yb.gdd += tp - 10;
          }
          if (tmin != null && tmin < 0) yb.frost++;
          if (et != null) { mb.et0 += et; yb.et0 += et; }
        }

        const ymKeys = Object.keys(mBuckets).sort();
        if (ymKeys.length >= 180) {
          for (const ym of ymKeys.slice(-192)) {
            const mb = mBuckets[ym];
            const tMean = mb.tpCnt ? mb.tpSum / mb.tpCnt : m.temp_c;
            const aridity = mb.pr / Math.max(25, mb.et0 || 75);
            const vIdx = Math.max(10, Math.min(96, 28 + aridity * 44 + (tMean > 5 ? 14 : 3) - Math.max(0, m.slope_deg - 15) * 0.75));
            monthlyVeg.push(vIdx);
            monthlyRain.push(mb.pr);
            monthlyTemp.push(tMean);
          }

          const yrKeys = Object.keys(yBuckets).sort().slice(-9); // 2016..2024 gözlenen yıllar
          yearlyObserved = yrKeys.map((yr) => {
            const yb = yBuckets[yr];
            const tMean = yb.tpCnt ? yb.tpSum / yb.tpCnt : m.temp_c;
            const aridity = yb.pr / Math.max(300, yb.et0 || 950);
            const vegIdx = Math.round(
              Math.max(12, Math.min(96, 30 + aridity * 46 + (tMean > 6 ? 14 : 4) - Math.max(0, m.slope_deg - 15) * 0.8))
            );
            return {
              year: yr,
              projected: false,
              precip: Math.round(yb.pr),
              temp: Math.round(tMean * 10) / 10,
              veg_index: vegIdx,
              frost_days: yb.frost,
              gdd: Math.round(yb.gdd),
              water_balance_pct: Math.round(Math.min(140, aridity * 100))
            };
          });
          sourceMode = "era5_timestral";
        }
      }
    } catch (_) {}

    // Çevrimdışıysa 192 aylık (2009-2024) fiziksel mevsimsel seriyi sentezle
    if (monthlyTemp.length < 192) {
      monthlyVeg = [];
      monthlyRain = [];
      monthlyTemp = [];
      const seed = Math.abs(Math.sin(lat * 17.3 + lon * 31.7));
      const mRainProfile = analysis.monthly?.precip_mm || Array(12).fill(m.precip_mm / 12);
      const mTempProfile = analysis.monthly?.temp_c || Array(12).fill(m.temp_c);

      yearlyObserved = [];
      for (let yIdx = 0; yIdx < 16; yIdx++) {
        const yr = 2009 + yIdx;
        const yrDriftT = (yIdx - 7) * 0.042 + Math.cos(yIdx * 1.6 + seed) * 0.28;
        const yrDriftR = 1 + Math.sin(yIdx * 1.3 + seed * 5.0) * 0.11 - yIdx * 0.003;
        let yRain = 0, yTempSum = 0, yVegSum = 0;

        for (let mo = 0; mo < 12; mo++) {
          const rMo = Math.max(1, mRainProfile[mo] * yrDriftR * (1 + 0.08 * Math.sin(yIdx * 3 + mo)));
          const tMo = mTempProfile[mo] + yrDriftT;
          const etMo = Math.max(20, 32 + Math.max(0, tMo) * 4.2);
          const vMo = Math.max(12, Math.min(95, 28 + (rMo / etMo) * 42 + (tMo > 6 ? 14 : 4) - Math.max(0, m.slope_deg - 15) * 0.8));
          monthlyRain.push(rMo);
          monthlyTemp.push(tMo);
          monthlyVeg.push(vMo);
          yRain += rMo;
          yTempSum += tMo / 12;
          yVegSum += vMo / 12;
        }

        if (yr >= 2016) {
          const etEst = Math.max(520, 600 + yTempSum * 38);
          const aridity = yRain / etEst;
          yearlyObserved.push({
            year: String(yr),
            projected: false,
            precip: Math.round(yRain),
            temp: Math.round(yTempSum * 10) / 10,
            veg_index: Math.round(yVegSum),
            frost_days: Math.round(Math.max(0, (16.5 - yTempSum) * 7.8 + m.elevation_m * 0.022)),
            gdd: Math.round(Math.max(250, (yTempSum - 4.5) * 215)),
            water_balance_pct: Math.round(Math.min(140, aridity * 100))
          });
        }
      }
    }

    // MISTRAL AI TIMESTRAL-5M (21-Kantil Sıfır-Atışlı Olasılıksal Tahmin: 2025..2035 = 132 Ay)
    let projections = [];
    let timestralMeta = { active: false, modelId: "mistralai/Timestral-5M", elapsedMs: 0 };

    try {
      const fc = await runTimestralForecastAsync([monthlyVeg, monthlyRain, monthlyTemp], 132);
      const Q = fc.Q;
      const levels = fc.quantileLevels;
      const i10 = levels.indexOf(0.1);
      const i25 = levels.indexOf(0.25);
      const i50 = levels.indexOf(0.5);
      const i75 = levels.indexOf(0.75);
      const i90 = levels.indexOf(0.9);

      const targetYears = [2025, 2027, 2029, 2031, 2033, 2035];
      for (const futYr of targetYears) {
        const yOff = futYr - 2025;
        let v10 = 0, v25 = 0, v50 = 0, v75 = 0, v90 = 0;
        let r10 = 0, r25 = 0, r50 = 0, r75 = 0, r90 = 0;
        let t10 = 0, t25 = 0, t50 = 0, t75 = 0, t90 = 0;

        for (let mo = 0; mo < 12; mo++) {
          const st = yOff * 12 + mo;
          v10 += fc.quantiles[(0 * 132 + st) * Q + i10] / 12;
          v25 += fc.quantiles[(0 * 132 + st) * Q + i25] / 12;
          v50 += fc.quantiles[(0 * 132 + st) * Q + i50] / 12;
          v75 += fc.quantiles[(0 * 132 + st) * Q + i75] / 12;
          v90 += fc.quantiles[(0 * 132 + st) * Q + i90] / 12;

          r10 += fc.quantiles[(1 * 132 + st) * Q + i10];
          r25 += fc.quantiles[(1 * 132 + st) * Q + i25];
          r50 += fc.quantiles[(1 * 132 + st) * Q + i50];
          r75 += fc.quantiles[(1 * 132 + st) * Q + i75];
          r90 += fc.quantiles[(1 * 132 + st) * Q + i90];

          t10 += fc.quantiles[(2 * 132 + st) * Q + i10] / 12;
          t25 += fc.quantiles[(2 * 132 + st) * Q + i25] / 12;
          t50 += fc.quantiles[(2 * 132 + st) * Q + i50] / 12;
          t75 += fc.quantiles[(2 * 132 + st) * Q + i75] / 12;
          t90 += fc.quantiles[(2 * 132 + st) * Q + i90] / 12;
        }

        projections.push({
          year: `${futYr}*`,
          projected: true,
          veg_index: Math.round(Math.max(8, Math.min(98, v50))),
          veg_index_q: [Math.round(v10), Math.round(v25), Math.round(v50), Math.round(v75), Math.round(v90)],
          precip: Math.round(Math.max(120, r50)),
          precip_q: [Math.round(r10), Math.round(r25), Math.round(r50), Math.round(r75), Math.round(r90)],
          temp: Math.round(t50 * 10) / 10,
          temp_q: [
            Math.round(t10 * 10) / 10,
            Math.round(t25 * 10) / 10,
            Math.round(t50 * 10) / 10,
            Math.round(t75 * 10) / 10,
            Math.round(t90 * 10) / 10
          ]
        });
      }
      timestralMeta = { active: true, modelId: fc.modelId || "mistralai/Timestral-5M", elapsedMs: fc.elapsedMs || 0 };
    } catch (err) {
      console.warn("Timestral yedek mod:", err);
      const last = yearlyObserved[yearlyObserved.length - 1];
      projections = [2026, 2029, 2032, 2035].map((futYr) => {
        const dt = futYr - 2024;
        const pT = Math.round((last.temp + 0.04 * dt) * 10) / 10;
        const pR = Math.round(last.precip * (1 - 0.003 * dt));
        const pV = Math.round(Math.max(10, last.veg_index - 0.25 * dt));
        return {
          year: `${futYr}*`,
          projected: true,
          veg_index: pV,
          veg_index_q: [pV - 4, pV - 2, pV, pV + 2, pV + 4],
          precip: pR,
          precip_q: [Math.round(pR * 0.85), Math.round(pR * 0.92), pR, Math.round(pR * 1.08), Math.round(pR * 1.15)],
          temp: pT,
          temp_q: [pT - 0.7, pT - 0.35, pT, pT + 0.35, pT + 0.7]
        };
      });
    }

    const firstHalf = yearlyObserved.slice(0, 4);
    const secondHalf = yearlyObserved.slice(-4);
    const avg = (arr, k) => arr.reduce((s, x) => s + x[k], 0) / arr.length;

    const tempDeltaDecade = Math.round((avg(secondHalf, "temp") - avg(firstHalf, "temp")) * 1.8 * 100) / 100;
    const rainTrendPct = Math.round(((avg(secondHalf, "precip") - avg(firstHalf, "precip")) / Math.max(1, avg(firstHalf, "precip"))) * 100);
    const recentVeg = avg(secondHalf, "veg_index");
    const frostDays = Math.round(avg(secondHalf, "frost_days"));
    const gddAnnual = Math.round(avg(secondHalf, "gdd"));
    const waterBalancePct = Math.round(avg(secondHalf, "water_balance_pct"));

    const usableSlopeFactor = m.slope_deg < 8 ? 0.85 : m.slope_deg < 16 ? 0.65 : 0.35;
    const gesKwp = Math.round(areaDonum * 72 * usableSlopeFactor);
    const gesMwhYear = Math.round((gesKwp * analysis.engineering.est_pv_kwh_kwp) / 1000 * 10) / 10;
    const householdsEq = Math.max(1, Math.round(gesMwhYear / 3.2));
    // Türkiye elektrik şebekesi ortalama emisyon faktörü (~0.44 ton CO2 / MWh)
    const co2SavedTons = Math.max(1, Math.round(gesMwhYear * 0.44));
    const rainwaterTons = Math.round(areaM2 * (m.precip_mm / 1000.0) * 0.72);

    let gradingClass = "Düz / Minimal Tesviye (Düşük Maliyet)";
    if (m.slope_deg >= 18) gradingClass = "Dik Yamaç — İksa & Teraslama Şart";
    else if (m.slope_deg >= 8) gradingClass = "Orta Eğimli — Kademeli Tesviye";
    else if (m.slope_deg >= 3.5) gradingClass = "Hafif Eğimli — Doğal Drenaj Avantajlı";

    const p2035 = projections[projections.length - 1];
    const fullSeries = [...yearlyObserved, ...projections];

    const summaryText =
      `**Mistral AI Timestral-5M** (21 kantilli olasılıksal zaman serisi modeli) 192 aylık geçmiş seriyi analiz ederek **2035** yılı için medyan sıcaklığı **${p2035.temp}°C** *(P10–P90 güven aralığı: ${p2035.temp_q[0]}°C – ${p2035.temp_q[4]}°C)* ve medyan yağışı **${p2035.precip} mm** *(${p2035.precip_q[0]}–${p2035.precip_q[4]} mm)* olarak öngörmektedir. ` +
      `**${areaDonum.toFixed(1)} dönüm (${areaM2.toLocaleString("tr-TR")} m²)** arazide GES kurulumuyla **${gesKwp.toLocaleString("tr-TR")} kWp** (~**${gesMwhYear.toLocaleString("tr-TR")} MWh/yıl**, **${householdsEq.toLocaleString("tr-TR")} hane** eşdeğeri ve yılda **${co2SavedTons.toLocaleString("tr-TR")} ton CO₂** tasarrufu) veya yılda **${rainwaterTons.toLocaleString("tr-TR")} ton** yağmur suyu hasadı mümkündür.`;

    return {
      source_mode: sourceMode,
      timestral: timestralMeta,
      series: fullSeries,
      stats: {
        area_m2: areaM2,
        area_donum: Math.round(areaDonum * 100) / 100,
        perimeter_m: parcelStats?.perimeter_m || Math.round(4 * Math.sqrt(areaM2)),
        delta_elev_m: parcelStats?.delta_elev_m || Math.round(Math.tan((m.slope_deg * Math.PI) / 180) * Math.sqrt(areaM2)),
        ges_kwp: gesKwp,
        ges_mwh_yr: gesMwhYear,
        households_eq: householdsEq,
        co2_saved_tons: co2SavedTons,
        rainwater_tons: rainwaterTons,
        frost_days: frostDays,
        gdd_annual: gddAnnual,
        water_balance_pct: waterBalancePct,
        temp_delta_decade: tempDeltaDecade,
        rain_trend_pct: rainTrendPct,
        grading_class: gradingClass,
        veg_current: Math.round(recentVeg),
        veg_2035: p2035.veg_index,
        temp_2035: p2035.temp,
        temp_2035_range: [p2035.temp_q[0], p2035.temp_q[4]],
        precip_2035: p2035.precip
      },
      summary_text: summaryText
    };
  }

  function buildParcelGeoJSON(ringLonLat, analysis, devData) {
    if (!ringLonLat || ringLonLat.length < 3) return null;
    const closed =
      ringLonLat[0][0] === ringLonLat[ringLonLat.length - 1][0] &&
      ringLonLat[0][1] === ringLonLat[ringLonLat.length - 1][1]
        ? ringLonLat
        : [...ringLonLat, ringLonLat[0]];
    const st = devData?.stats || computePolygonStats(closed);
    return {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {
            source: "TÜR·3D İKLİM AI (TÜBİTAK 4006)",
            province: analysis?.location?.province || "",
            region: analysis?.location?.region || "",
            terrain_type: analysis?.location?.terrain_type || "",
            area_m2: st.area_m2,
            area_donum: st.area_donum,
            perimeter_m: st.perimeter_m,
            elevation_m: analysis?.metrics?.elevation_m ?? null,
            slope_deg: analysis?.metrics?.slope_deg ?? null,
            precip_mm: analysis?.metrics?.precip_mm ?? null,
            wind_ms: analysis?.metrics?.wind_ms ?? null,
            ai_ges: analysis?.ai_scores?.ges ?? null,
            ai_res: analysis?.ai_scores?.res ?? null,
            ai_agri: analysis?.ai_scores?.agri ?? null,
            ai_risk: analysis?.ai_scores?.risk ?? null,
            ges_kwp: st.ges_kwp ?? null,
            ges_mwh_yr: st.ges_mwh_yr ?? null,
            co2_saved_tons: st.co2_saved_tons ?? null,
            temp_2035: st.temp_2035 ?? null
          },
          geometry: {
            type: "Polygon",
            coordinates: [closed]
          }
        }
      ]
    };
  }

  function toDMS(val, isLat) {
    const hemi = isLat ? (val >= 0 ? "K" : "G") : (val >= 0 ? "D" : "B");
    const abs = Math.abs(val);
    let d = Math.floor(abs);
    let m = Math.floor((abs - d) * 60);
    let s = Math.round(((abs - d) * 60 - m) * 60 * 10) / 10;
    if (s >= 60) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    return `${d}°${String(m).padStart(2, "0")}′${s.toFixed(1).padStart(4, "0")}″${hemi}`;
  }

  function toUTM(lat, lon) {
    const rad = Math.PI / 180;
    const a = 6378137.0;
    const f = 1 / 298.257223563;
    const k0 = 0.9996;
    const e2 = f * (2 - f);
    const ep2 = e2 / (1 - e2);
    const zone = Math.floor((lon + 180) / 6) + 1;
    const lon0 = ((zone - 1) * 6 - 180 + 3) * rad;
    const p = lat * rad;
    const l = lon * rad;
    const sinP = Math.sin(p), cosP = Math.cos(p), tanP = Math.tan(p);
    const N = a / Math.sqrt(1 - e2 * sinP * sinP);
    const T = tanP * tanP;
    const C = ep2 * cosP * cosP;
    const A = cosP * (l - lon0);
    const M = a * (
      (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * p -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * p) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * p) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * p)
    );
    const x = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000;
    let y = k0 * (M + N * tanP * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));
    if (lat < 0) y += 1e7;
    const bands = "CDEFGHJKLMNPQRSTUVWX";
    const band = lat >= -80 && lat <= 84 ? bands[Math.min(19, Math.floor((lat + 80) / 8))] : "";
    return { zone, band, easting: Math.round(x), northing: Math.round(y) };
  }

  function formatCoordinates(lat, lon, mode = "dd") {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return "—";
    if (mode === "dms") return `${toDMS(lat, true)} ${toDMS(lon, false)}`;
    if (mode === "utm") {
      const u = toUTM(lat, lon);
      return `${u.zone}${u.band} ${u.easting}D ${u.northing}K`;
    }
    return `${lat.toFixed(3)}°K, ${lon.toFixed(3)}°D`;
  }

  function parseCSVRows(text) {
    const first = (text.split(/\r?\n/, 1)[0] || "");
    const delim = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = [];
    let row = [], cur = "", inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
        } else cur += ch;
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === delim) {
        row.push(cur); cur = "";
      } else if (ch === "\n") {
        row.push(cur); rows.push(row); row = []; cur = "";
      } else if (ch !== "\r") {
        cur += ch;
      }
    }
    if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
    return rows.filter((r) => r.some((x) => x.trim() !== ""));
  }

  function parseSpatialFile(filename, text) {
    const ext = String(filename || "").split(".").pop().toLowerCase();
    const polygons = [];
    const lines = [];
    const points = [];
    let label = String(filename || "Yüklenen Dosya").replace(/\.[^.]+$/, "");

    const pushLonLat = (arr, lon, lat) => {
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        arr.push([round6(lon), round6(lat)]);
      }
    };

    const collectGeoGeom = (g, props) => {
      if (!g) return;
      if (props && (props.name || props.ad || props.province) && label === String(filename || "").replace(/\.[^.]+$/, "")) {
        label = String(props.name || props.ad || props.province);
      }
      if (g.type === "FeatureCollection") {
        (g.features || []).forEach((f) => collectGeoGeom(f.geometry, f.properties));
      } else if (g.type === "Feature") {
        collectGeoGeom(g.geometry, g.properties);
      } else if (g.type === "GeometryCollection") {
        (g.geometries || []).forEach((gg) => collectGeoGeom(gg, props));
      } else if (g.type === "Polygon" && g.coordinates?.[0]?.length >= 3) {
        polygons.push(g.coordinates[0].map((c) => [round6(Number(c[0])), round6(Number(c[1]))]));
      } else if (g.type === "MultiPolygon" && g.coordinates?.[0]?.[0]?.length >= 3) {
        polygons.push(g.coordinates[0][0].map((c) => [round6(Number(c[0])), round6(Number(c[1]))]));
      } else if (g.type === "LineString" && g.coordinates?.length >= 2) {
        lines.push(g.coordinates.map((c) => [round6(Number(c[0])), round6(Number(c[1]))]));
      } else if (g.type === "MultiLineString" && g.coordinates?.[0]?.length >= 2) {
        lines.push(g.coordinates[0].map((c) => [round6(Number(c[0])), round6(Number(c[1]))]));
      } else if (g.type === "Point" && g.coordinates?.length >= 2) {
        pushLonLat(points, Number(g.coordinates[0]), Number(g.coordinates[1]));
      } else if (g.type === "MultiPoint") {
        (g.coordinates || []).forEach((c) => pushLonLat(points, Number(c[0]), Number(c[1])));
      }
    };

    if (ext === "geojson" || ext === "json") {
      const parsed = JSON.parse(text);
      collectGeoGeom(parsed, null);
    } else if (ext === "kml") {
      const parseCoordStr = (s) =>
        String(s || "")
          .trim()
          .split(/\s+/)
          .map((tok) => tok.split(",").map(Number))
          .filter((a) => a.length >= 2 && Number.isFinite(a[0]) && Number.isFinite(a[1]))
          .map((a) => [round6(a[0]), round6(a[1])]);
      if (typeof DOMParser !== "undefined") {
        const doc = new DOMParser().parseFromString(text, "application/xml");
        const nm = doc.getElementsByTagName("name")[0]?.textContent?.trim();
        if (nm) label = nm;
        for (const el of doc.getElementsByTagName("Polygon")) {
          const c = parseCoordStr(el.getElementsByTagName("coordinates")[0]?.textContent);
          if (c.length >= 3) polygons.push(c);
        }
        for (const el of doc.getElementsByTagName("LineString")) {
          const c = parseCoordStr(el.getElementsByTagName("coordinates")[0]?.textContent);
          if (c.length >= 2) lines.push(c);
        }
        for (const el of doc.getElementsByTagName("Point")) {
          const c = parseCoordStr(el.getElementsByTagName("coordinates")[0]?.textContent);
          if (c[0]) points.push(c[0]);
        }
      } else {
        const nmM = text.match(/<name>([\s\S]*?)<\/name>/i);
        if (nmM) label = nmM[1].trim();
        for (const m of text.matchAll(/<Polygon[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>[\s\S]*?<\/Polygon>/gi)) {
          const c = parseCoordStr(m[1]);
          if (c.length >= 3) polygons.push(c);
        }
        for (const m of text.matchAll(/<LineString[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>[\s\S]*?<\/LineString>/gi)) {
          const c = parseCoordStr(m[1]);
          if (c.length >= 2) lines.push(c);
        }
        for (const m of text.matchAll(/<Point[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>[\s\S]*?<\/Point>/gi)) {
          const c = parseCoordStr(m[1]);
          if (c[0]) points.push(c[0]);
        }
      }
    } else if (ext === "gpx") {
      if (typeof DOMParser !== "undefined") {
        const doc = new DOMParser().parseFromString(text, "application/xml");
        const nm = doc.getElementsByTagName("name")[0]?.textContent?.trim();
        if (nm) label = nm;
        const extractPts = (tag) =>
          Array.from(doc.getElementsByTagName(tag))
            .map((el) => [round6(Number(el.getAttribute("lon"))), round6(Number(el.getAttribute("lat")))])
            .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]));
        const trk = extractPts("trkpt");
        const rte = extractPts("rtept");
        const wpt = extractPts("wpt");
        if (trk.length >= 2) lines.push(trk);
        else if (rte.length >= 2) lines.push(rte);
        wpt.forEach((p) => points.push(p));
      } else {
        const nmM = text.match(/<name>([\s\S]*?)<\/name>/i);
        if (nmM) label = nmM[1].trim();
        const extractRe = (tag) => {
          const out = [];
          const re = new RegExp(`<${tag}\\b([^>]+)>`, "gi");
          for (const m of text.matchAll(re)) {
            const latM = m[1].match(/\blat=["']([^"']+)["']/i);
            const lonM = m[1].match(/\blon=["']([^"']+)["']/i);
            if (latM && lonM) pushLonLat(out, Number(lonM[1]), Number(latM[1]));
          }
          return out;
        };
        const trk = extractRe("trkpt");
        const rte = extractRe("rtept");
        const wpt = extractRe("wpt");
        if (trk.length >= 2) lines.push(trk);
        else if (rte.length >= 2) lines.push(rte);
        wpt.forEach((p) => points.push(p));
      }
    } else if (ext === "csv" || ext === "tsv" || ext === "txt") {
      const rows = parseCSVRows(text);
      if (rows.length < 2) throw new Error("CSV dosyasında yeterli satır yok.");
      const low = rows[0].map((h) => h.trim().toLowerCase());
      const findCol = (names) => low.findIndex((h) => names.includes(h));
      const li = findCol(["lat", "latitude", "enlem", "y"]);
      const oi = findCol(["lon", "lng", "long", "longitude", "boylam", "x"]);
      if (li < 0 || oi < 0) throw new Error("CSV'de enlem/boylam sütunu (lat/lon veya enlem/boylam) bulunamadı.");
      for (let i = 1; i < rows.length; i++) {
        const la = parseFloat(String(rows[i][li] || "").replace(",", "."));
        const lo = parseFloat(String(rows[i][oi] || "").replace(",", "."));
        pushLonLat(points, lo, la);
      }
    } else {
      throw new Error(`Desteklenmeyen dosya türü (.${ext}). GeoJSON, KML, GPX veya CSV kullanın.`);
    }

    if (polygons.length > 0) {
      const ring = polygons[0];
      const lat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      const lon = ring.reduce((s, p) => s + p[0], 0) / ring.length;
      return { kind: "polygon", ring, centroid: { lat: round6(lat), lon: round6(lon) }, count: polygons.length, label };
    }
    if (lines.length > 0) {
      const line = lines[0];
      const start = { lat: line[0][1], lon: line[0][0] };
      const end = { lat: line[line.length - 1][1], lon: line[line.length - 1][0] };
      return { kind: "line", line, start, end, centroid: start, count: lines.length, label };
    }
    if (points.length > 0) {
      const p0 = { lat: points[0][1], lon: points[0][0] };
      return { kind: "points", points, centroid: p0, count: points.length, label };
    }
    throw new Error("Dosyada geçerli coğrafi geometri bulunamadı.");
  }

  function buildAnalysisCSV(analysis, devData, monthlyData, transectData) {
    if (!analysis) return "";
    const loc = analysis.location;
    const m = analysis.metrics;
    const sc = analysis.ai_scores;
    const lines = [
      "\uFEFFBolum;Parametre;Deger;Birim",
      `Konum;Il;${loc.province};`,
      `Konum;Bolge;${loc.region};`,
      `Konum;Koordinat;${analysis.coordinates.lat.toFixed(5)}, ${analysis.coordinates.lon.toFixed(5)};derece`,
      `Fizik;Yukselti;${m.elevation_m};m`,
      `Fizik;Egim;${m.slope_deg};derece`,
      `Fizik;Yillik Yagis;${m.precip_mm};mm/yil`,
      `Fizik;Ruzgar Hizi;${m.wind_ms};m/s`,
      `Fizik;Ortalama Sicaklik;${m.temp_c};C`,
      `GBDT;GES Skoru;${sc.ges};/100`,
      `GBDT;RES Skoru;${sc.res};/100`,
      `GBDT;Tarim Skoru;${sc.agri};/100`,
      `GBDT;Afet Riski;${sc.risk};/100`,
    ];

    if (devData?.series?.length) {
      lines.push("", "Yil;Tur;Yesil_Ortu;Yagis_mm;Sicaklik_C");
      for (const row of devData.series) {
        lines.push(`${row.year};${row.projected || row.is_forecast ? "2035_Tahmin" : "Gozlem"};${row.veg_index};${row.precip};${row.temp}`);
      }
    }

    if (monthlyData?.months?.length) {
      lines.push("", "Ay;Yagis_mm;Sicaklik_C");
      for (let i = 0; i < monthlyData.months.length; i++) {
        lines.push(`${monthlyData.months[i]};${monthlyData.precip_mm[i]};${monthlyData.temp_c[i]}`);
      }
    }

    const tPts = transectData?.points || transectData?.samples;
    if (tPts?.length) {
      lines.push("", "Kesit_Mesafe_km;Yukselti_m;Yagis_mm");
      for (const s of tPts) {
        lines.push(`${Number(s.dist_km).toFixed(2)};${Math.round(s.elev)};${Math.round(s.precip)}`);
      }
    }
    return lines.join("\n");
  }

  const WMO_TR = {
    0: "Açık",
    1: "Çoğunlukla açık",
    2: "Parçalı bulutlu",
    3: "Kapalı",
    45: "Sisli",
    48: "Kırağılı sis",
    51: "Hafif çisenti",
    53: "Çisenti",
    55: "Yoğun çisenti",
    61: "Hafif yağmur",
    63: "Yağmur",
    65: "Şiddetli yağmur",
    71: "Hafif kar",
    73: "Kar yağışlı",
    75: "Yoğun kar",
    80: "Hafif sağanak",
    81: "Sağanak",
    82: "Şiddetli sağanak",
    95: "Gök gürültülü fırtına",
    96: "Dolu",
    99: "Şiddetli dolu",
  };

  async function fetchLiveWeatherForecast(lat, lon) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3800);
    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
        `&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,pressure_msl,wind_speed_10m` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max` +
        `&timezone=auto&forecast_days=7&wind_speed_unit=kmh`;
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const c = data.current || {};
      const d = data.daily || {};
      const days = (d.time || []).map((iso, i) => ({
        date: iso,
        cond: WMO_TR[d.weather_code?.[i]] || "Değişken",
        tMax: Math.round(d.temperature_2m_max?.[i] ?? 0),
        tMin: Math.round(d.temperature_2m_min?.[i] ?? 0),
        rainMm: Math.round((d.precipitation_sum?.[i] ?? 0) * 10) / 10,
        rainProb: Math.round(d.precipitation_probability_max?.[i] ?? 0),
      }));
      return {
        current: {
          tempC: Math.round((c.temperature_2m ?? 0) * 10) / 10,
          feelsC: Math.round(c.apparent_temperature ?? 0),
          humidity: Math.round(c.relative_humidity_2m ?? 0),
          windKmh: Math.round(c.wind_speed_10m ?? 0),
          pressureHpa: Math.round(c.pressure_msl ?? 1013),
          precipMm: Math.round((c.precipitation ?? 0) * 10) / 10,
          cond: WMO_TR[c.weather_code] || "Açık",
        },
        days,
      };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  window.SearchAndParcel = {
    parseCoordinates,
    formatCoordinates,
    parseSpatialFile,
    buildAnalysisCSV,
    fetchLiveWeatherForecast,
    searchLocations,
    reverseGeocode,
    makeSquareParcelPolygon,
    computePolygonStats,
    computeLandDevelopmentAndStats,
    buildParcelGeoJSON
  };
})();
