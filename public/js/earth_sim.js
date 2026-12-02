/**
 * TÜR·3D İKLİM AI — 3D Doğa Simülasyon Motoru & 81 İl Mimari Blok Üreticisi
 * - Gerçek Türkiye aktif fay hatları (KAF, DAF, Batı Anadolu Grabenleri, Helenik-Kıbrıs Yayı)
 * - Levha tektoniği ağırlık alanı ve Jeolojik Zaman (-65 My Tetis -> 0 My Günümüz -> +25 My Gelecek)
 * - Sismoloji (P/S dalgası, Mercalli MMI, PGA, etkilenen iller) hesaplayıcısı
 * - 81 il merkezi için bölgeye ve şehrin simgesel kimliğine özgü 3D WebGL şehir blokları
 */
(function () {
  // Gerçek Türkiye Başlıca Aktif Fay Hatları ([lat, lon])
  const FAULT_LINES = [
    {
      id: "kaf",
      name: "Kuzey Anadolu Fay Hattı (KAF)",
      color: [0.98, 0.36, 0.24, 0.92],
      points: [
        [40.62, 26.25], [40.76, 27.35], [40.82, 28.45], [40.73, 29.45],
        [40.74, 30.40], [40.78, 31.35], [40.88, 32.50], [41.05, 33.85],
        [40.98, 35.10], [40.76, 36.45], [40.42, 37.65], [40.10, 38.75],
        [39.75, 39.55], [39.32, 40.85]
      ]
    },
    {
      id: "daf",
      name: "Doğu Anadolu Fay Hattı (DAF)",
      color: [0.98, 0.56, 0.18, 0.90],
      points: [
        [39.32, 40.85], [38.92, 40.30], [38.52, 39.42], [38.18, 38.55],
        [37.76, 37.62], [37.38, 36.92], [36.85, 36.45], [36.22, 36.12]
      ]
    },
    {
      id: "bags_gediz",
      name: "Batı Anadolu — Gediz Grabeni",
      color: [0.96, 0.72, 0.22, 0.80],
      points: [
        [38.68, 27.05], [38.55, 27.68], [38.44, 28.32], [38.28, 28.95]
      ]
    },
    {
      id: "bags_menderes",
      name: "Batı Anadolu — Büyük Menderes Grabeni",
      color: [0.96, 0.72, 0.22, 0.80],
      points: [
        [37.72, 27.20], [37.84, 27.85], [37.86, 28.50], [37.80, 29.15]
      ]
    },
    {
      id: "hellenic_cyprus",
      name: "Helenik & Kıbrıs Dalma-Batma Yayı",
      color: [0.38, 0.70, 0.98, 0.72],
      points: [
        [36.35, 26.80], [36.15, 28.20], [36.22, 29.75], [36.15, 31.30],
        [35.95, 32.90], [35.98, 34.45], [36.25, 35.85]
      ]
    }
  ];

  // Hızlı Gerçekçi Deprem Senaryoları
  const QUAKE_PRESETS = [
    { id: "marmara", label: "KAF · Marmara (Mw 7.4)", lat: 40.76, lon: 28.82, mag: 7.4, depth: 12 },
    { id: "maras", label: "DAF · Kahramanmaraş (Mw 7.7)", lat: 37.28, lon: 37.04, mag: 7.7, depth: 10 },
    { id: "izmir", label: "Ege · İzmir / Sisam (Mw 7.0)", lat: 37.95, lon: 26.85, mag: 7.0, depth: 14 },
    { id: "erzincan", label: "KAF · Erzincan (Mw 7.8)", lat: 39.75, lon: 39.50, mag: 7.8, depth: 11 }
  ];

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // KAF enlemini boylama göre yaklaşık eğriyle verir (Karadeniz / Avrasya sınırı)
  function kafLatAtLon(lon) {
    if (lon < 29.5) return 40.68 + (lon - 26.0) * 0.04;
    if (lon < 34.2) return 40.75 + Math.sin(((lon - 29.5) / 4.7) * Math.PI * 0.85) * 0.30;
    return 41.02 - (lon - 34.2) * 0.245;
  }

  // DAF enlemini boylama göre yaklaşık eğriyle verir (Arap Levhası sınırı)
  function dafLatAtLon(lon) {
    if (lon < 35.8) return 35.75;
    if (lon <= 41.2) return 36.15 + ((lon - 36.0) / 5.0) * 3.18;
    // Bitlis-Zagros kenet kuşağı doğu devamı
    return 39.32 - (lon - 41.2) * 0.48;
  }

  /**
   * Bir (lat, lon, elevM) noktasının levha tektoniği üyelik ağırlıklarını ve orojenez faktörünü hesaplar.
   * Dönen vec4: [wAnatolia, wArabia, wEurasia, orogenyWeight]
   */
  function computeTectonicWeights(lat, lon, elevM) {
    const kafLat = kafLatAtLon(lon);
    const dafLat = dafLatAtLon(lon);

    // KAF'ın kuzeyi -> Avrasya Levhası (sabit referans)
    const northOfKaf = smoothstep(kafLat - 0.38, kafLat + 0.38, lat);
    // DAF / Bitlis-Zagros'un güneydoğusu -> Arap Levhası (kuzeye iten levha)
    const southEastOfDaf =
      lon > 35.6
        ? smoothstep(dafLat + 0.42, dafLat - 0.42, lat) * smoothstep(35.5, 36.7, lon)
        : 0.0;

    let wEurasia = northOfKaf;
    let wArabia = (1.0 - wEurasia) * southEastOfDaf;
    let wAnatolia = Math.max(0.0, 1.0 - wEurasia - wArabia);

    // Normalizasyon (toplam = 1.0)
    const sum = wEurasia + wArabia + wAnatolia || 1.0;
    wEurasia /= sum;
    wArabia /= sum;
    wAnatolia /= sum;

    // Orojenez / volkanik genç yükselme ağırlığı:
    // Yüksek Toroslar, Kaçkarlar, Doğu Anadolu Platosu ve genç volkanlar (>2200m) geç Miyosen-Pliyosen'de hızla yükselir;
    // Eski Menderes / Kırşehir / Istranca masifleri Tetis döneminde dahi adacık çekirdeği oluşturur.
    const elevNorm = clamp(Math.max(0, elevM) / 3600.0, 0, 1);
    const eastUplift = smoothstep(35.0, 42.5, lon) * 0.38;
    const youngVolcano = smoothstep(2300, 3800, elevM) * 0.35;
    const orogenyWeight = clamp(0.28 + elevNorm * 0.52 + eastUplift + youngVolcano, 0.15, 1.0);

    return [wAnatolia, wArabia, wEurasia, orogenyWeight];
  }

  /**
   * Verilen jeolojik zamandaki (-65..+25 My) levha kayması ve deniz seviyesi/orojenez parametreleri.
   * Shader'daki hesaplarla birebir eşleşir (CPU-tarafı pik/etiket/şehir pozisyonu için).
   */
  function evaluateGeoDisplacement(geoTimeMy, wAnatolia, wArabia, wEurasia) {
    // 0 My = günümüz (sıfır kayma)
    // Geçmişte (t < 0): Arap levhası daha güneyde (dz > 0), Anadolu henüz batıya kaçmamış (dx > 0)
    // Gelecekte (t > 0): Arap daha kuzeye iter (dz < 0), Anadolu batı-güneybatıya kaçar (dx < 0, dz > 0)
    const tNorm = clamp(geoTimeMy, -65, 25);

    // Anadolu'nun batıya kaçışı özellikle -15 My sonrasında hızlanır (~2.4 cm/yıl)
    let anatoliaEscape = 0;
    if (tNorm >= 0) {
      anatoliaEscape = tNorm * 0.048; // +25 My -> ~1.20 birim batıya
    } else {
      const pre15 = Math.max(-15, tNorm);
      const older = Math.min(0, tNorm + 15);
      anatoliaEscape = pre15 * 0.042 + older * 0.012;
    }

    // Arap levhası -65 My'dan günümüze sürekli kuzeye yaklaşır
    const arabiaNorth = tNorm * 0.036;

    // Avrasya referans levhası (hafif sıkışma)
    const eurasiaShiftZ = tNorm * 0.004;

    const dx = -wAnatolia * anatoliaEscape + wArabia * (tNorm * 0.005);
    const dz =
      wAnatolia * (anatoliaEscape * 0.24) -
      wArabia * arabiaNorth +
      wEurasia * eurasiaShiftZ;

    return { dx, dz };
  }

  function getGeologicalEra(geoTimeMy) {
    const t = Number(geoTimeMy) || 0;
    if (t <= -42) {
      return {
        era: "Geç Kretase – Eosen",
        title: "Tetis Okyanusu & Ada Yayları",
        desc: "Anadolu'nun büyük bölümü sığ Tetis Denizi altında; yalnızca eski masif çekirdekler adacık halinde yüzeye çıkar.",
        tag: "TETİS"
      };
    }
    if (t <= -22) {
      return {
        era: "Oligosen – Erken Miyosen",
        title: "Alp-Himalaya Orojenezi Başlıyor",
        desc: "Arap ve Afrika levhalarının kuzeye yaklaşmasıyla Toroslar ve Kuzey Anadolu Dağları denizden kıvrılarak yükselir.",
        tag: "OROJENEZ"
      };
    }
    if (t <= -8) {
      return {
        era: "Orta – Geç Miyosen",
        title: "Arap Levhası Çarpışması & Plato Yükselimi",
        desc: "Bitlis-Zagros kuşağında kıtasal çarpışma gerçekleşir; Neotetis kapanır, Doğu Anadolu Platosu hızla yükselir.",
        tag: "ÇARPIŞMA"
      };
    }
    if (t < -0.6) {
      return {
        era: "Pliyosen – Pleyistosen",
        title: "KAF & DAF Kırılması · Batıya Kaçış",
        desc: "Kuzey ve Doğu Anadolu Fayları oluşur; Anadolu Mikrolevhası yılda ~2.4 cm hızla Ege'ye doğru kayar, genç volkanlar şekillenir.",
        tag: "KAÇIŞ"
      };
    }
    if (t <= 0.6) {
      return {
        era: "Holosen — Günümüz (0 My)",
        title: "Modern Türkiye Topoğrafyası",
        desc: "Gerçek SRTM uydu kabartması, güncel kıyılar, aktif fay kuşakları ve 81 il merkezi.",
        tag: "GÜNÜMÜZ"
      };
    }
    return {
      era: `Gelecek Projeksiyonu (+${t.toFixed(1)} My)`,
      title: "Anadolu'nun Batıya Kayışı & Akdeniz'in Daralması",
      desc: "Anadolu levhası Ege'ye doğru ilerlemeye devam eder; Arap sıkışması Doğu Anadolu ve Torosları daha da yükseltir.",
      tag: "GELECEK"
    };
  }

  // Sismoloji: Mesafe (km) hesaplayıcı
  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371.0;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat * 0.5) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon * 0.5) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  const MMI_ROMAN = ["I", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

  function mmiLabel(mmi) {
    const idx = clamp(Math.round(mmi), 1, 12);
    const roman = MMI_ROMAN[idx];
    if (idx >= 9) return `${roman} (Yıkıcı)`;
    if (idx >= 7) return `${roman} (Çok Güçlü)`;
    if (idx >= 5) return `${roman} (Orta-Güçlü)`;
    if (idx >= 4) return `${roman} (Hafif)`;
    return `${roman} (Zayıf)`;
  }

  /**
   * Depremin fiziksel büyüklüklerini ve 81 ildeki tahmini Mercalli şiddeti / PGA değerlerini hesaplar.
   */
  function computeEarthquakeImpact(epiLat, epiLon, mag, depthKm, provinces) {
    const M = clamp(Number(mag) || 6.5, 4.0, 8.5);
    const depth = clamp(Number(depthKm) || 12, 5, 60);
    // Gutenberg-Richter sismik enerji: log10(E_joule) = 1.5*M + 4.8
    const energyJ = Math.pow(10, 1.5 * M + 4.8);
    // 1 kiloton TNT = 4.184e12 Joule
    const tntKt = energyJ / 4.184e12;
    // Yaklaşık fay kırık uzunluğu (Wells & Coppersmith)
    const ruptureKm = Math.max(1.2, Math.round(Math.pow(10, -2.44 + 0.59 * M) * 10) / 10);
    // Hissedilme yarıçapı (km)
    const feltRadiusKm = Math.round(Math.min(1250, Math.pow(10, 0.42 * M - 0.35)));

    const perCity = new Map();
    const affected = [];

    for (const pv of provinces || []) {
      const distKm = haversineKm(epiLat, epiLon, pv.lat, pv.lon);
      const hypoKm = Math.hypot(distKm, depth);
      // Basitleştirilmiş azalım bağıntısı (MMI)
      const mmiRaw = 1.52 * M - 2.95 * Math.log10(Math.max(8, hypoKm)) + 2.85;
      const mmi = clamp(Math.round(mmiRaw * 10) / 10, 1.0, 11.5);
      // USGS Worden/Wald uyumlu PGA tahmini (g): MMI ≈ 3.66*log10(PGA_g) + 9.29
      const pgaG = clamp(Math.round(Math.pow(10, (mmi - 9.29) / 3.66) * 100) / 100, 0.01, 1.35);
      // Normalleştirilmiş sarsıntı şiddeti [0..1] (3D şehir bloğu animasyonu için)
      const shakeNorm = clamp((mmi - 3.2) / 6.2, 0, 1);

      const entry = {
        id: pv.id,
        name: pv.name,
        lat: pv.lat,
        lon: pv.lon,
        distKm: Math.round(distKm),
        mmi,
        mmiText: mmiLabel(mmi),
        pgaG,
        shakeNorm
      };
      perCity.set(pv.id, entry);
      if (mmi >= 4.0) affected.push(entry);
    }

    affected.sort((a, b) => b.mmi - a.mmi || a.distKm - b.distKm);

    return {
      lat: epiLat,
      lon: epiLon,
      mag: M,
      depthKm: depth,
      energyJ,
      tntKt,
      ruptureKm,
      feltRadiusKm,
      perCity,
      topAffected: affected.slice(0, 6),
      affectedCount: affected.length
    };
  }

  // =========================================================================
  // 81 İL MERKEZİ İÇİN SİMGESEL 3D MİMARİ ŞEHİR BLOKLARI ÜRETİCİSİ
  // =========================================================================

  // Büyük ve ikonik şehirler için özel mimari profiller
  const CITY_SIGNATURES = {
    34: { style: "istanbul", scale: 1.58, accent: [0.96, 0.76, 0.32], base: [0.68, 0.77, 0.86] }, // İstanbul: Boğaziçi gökdelen + Galata kulesi
    6:  { style: "ankara",   scale: 1.46, accent: [0.94, 0.82, 0.56], base: [0.80, 0.74, 0.64] }, // Ankara: Anıtkabir anıtsal sütunlu blok
    35: { style: "izmir",    scale: 1.38, accent: [0.32, 0.84, 0.78], base: [0.78, 0.82, 0.86] }, // İzmir: Saat Kulesi + kıyı kuleleri
    42: { style: "konya",    scale: 1.24, accent: [0.12, 0.78, 0.58], base: [0.82, 0.75, 0.60] }, // Konya: Yeşil Kubbe / Selçuklu kümbeti
    7:  { style: "coastal",  scale: 1.26, accent: [0.96, 0.68, 0.24], base: [0.84, 0.80, 0.72] }, // Antalya: Kıyı kale & teras blok
    1:  { style: "metropolis", scale: 1.25, accent: [0.95, 0.64, 0.25], base: [0.80, 0.74, 0.66] }, // Adana
    16: { style: "ottoman",  scale: 1.28, accent: [0.16, 0.76, 0.54], base: [0.74, 0.80, 0.78] }, // Bursa: Yeşil kubbeli külliye silueti
    27: { style: "citadel",  scale: 1.22, accent: [0.88, 0.62, 0.34], base: [0.80, 0.70, 0.56] }, // Gaziantep: Taş kale & çarşı
    63: { style: "citadel",  scale: 1.18, accent: [0.90, 0.68, 0.36], base: [0.84, 0.74, 0.58] }, // Şanlıurfa
    21: { style: "citadel",  scale: 1.20, accent: [0.76, 0.56, 0.42], base: [0.46, 0.50, 0.56] }, // Diyarbakır: Bazalt sur bloğu
    47: { style: "terrace",  scale: 1.10, accent: [0.92, 0.74, 0.46], base: [0.84, 0.72, 0.54] }, // Mardin: Kademeli taş evler
    61: { style: "blacksea", scale: 1.16, accent: [0.22, 0.82, 0.56], base: [0.64, 0.74, 0.76] }, // Trabzon
    53: { style: "blacksea", scale: 1.08, accent: [0.16, 0.84, 0.50], base: [0.58, 0.72, 0.66] }, // Rize: Çay teraslı blok
    55: { style: "coastal",  scale: 1.18, accent: [0.34, 0.76, 0.88], base: [0.70, 0.78, 0.84] }, // Samsun
    25: { style: "highland", scale: 1.18, accent: [0.56, 0.78, 0.94], base: [0.72, 0.76, 0.82] }, // Erzurum: Çifte Minareli yüksek blok
    65: { style: "highland", scale: 1.14, accent: [0.44, 0.80, 0.92], base: [0.74, 0.76, 0.78] }, // Van: Kale bloğu
    38: { style: "seljuk",   scale: 1.20, accent: [0.92, 0.70, 0.34], base: [0.76, 0.72, 0.66] }, // Kayseri
    50: { style: "cappadocia", scale: 1.08, accent: [0.94, 0.76, 0.48], base: [0.86, 0.76, 0.62] }, // Nevşehir: Peri bacası kümeli bloklar
    17: { style: "monument", scale: 1.12, accent: [0.94, 0.78, 0.42], base: [0.78, 0.80, 0.84] }, // Çanakkale: Şehitler Abidesi silueti
    22: { style: "ottoman",  scale: 1.12, accent: [0.28, 0.82, 0.66], base: [0.80, 0.78, 0.74] }, // Edirne: Selimiye silueti
    41: { style: "metropolis", scale: 1.20, accent: [0.46, 0.78, 0.92], base: [0.66, 0.74, 0.82] }, // Kocaeli
    26: { style: "metropolis", scale: 1.16, accent: [0.36, 0.82, 0.72], base: [0.76, 0.78, 0.82] }, // Eskişehir
    33: { style: "coastal",  scale: 1.18, accent: [0.96, 0.72, 0.28], base: [0.80, 0.78, 0.72] }, // Mersin
    48: { style: "coastal",  scale: 1.12, accent: [0.28, 0.82, 0.84], base: [0.88, 0.86, 0.82] }, // Muğla: Beyaz Ege küpleri
    31: { style: "citadel",  scale: 1.14, accent: [0.92, 0.64, 0.32], base: [0.80, 0.74, 0.64] }, // Hatay
    58: { style: "seljuk",   scale: 1.12, accent: [0.86, 0.72, 0.44], base: [0.76, 0.74, 0.70] }, // Sivas
    44: { style: "seljuk",   scale: 1.12, accent: [0.96, 0.68, 0.26], base: [0.80, 0.74, 0.64] }  // Malatya
  };

  const REGION_STYLES = {
    "Marmara":           { style: "urban",    accent: [0.44, 0.80, 0.94], base: [0.72, 0.78, 0.84] },
    "Ege":               { style: "coastal",  accent: [0.32, 0.84, 0.78], base: [0.84, 0.84, 0.82] },
    "Akdeniz":           { style: "coastal",  accent: [0.96, 0.70, 0.26], base: [0.84, 0.79, 0.70] },
    "İç Anadolu":        { style: "seljuk",   accent: [0.92, 0.74, 0.36], base: [0.80, 0.75, 0.64] },
    "Karadeniz":         { style: "blacksea", accent: [0.18, 0.82, 0.56], base: [0.64, 0.74, 0.72] },
    "Doğu Anadolu":      { style: "highland", accent: [0.58, 0.80, 0.94], base: [0.74, 0.77, 0.82] },
    "Güneydoğu Anadolu": { style: "citadel",  accent: [0.92, 0.64, 0.32], base: [0.82, 0.72, 0.58] }
  };

  /**
   * 81 ilin tamamı için tek bir optimize edilmiş WebGL üçgen tamponu üretir.
   * Her şehir merkezine şehri temsil eden çok bloklu 3D mimari küme + taç/kule yerleştirir.
   */
  function buildCityBlocksMesh(provinces, sampleBaseElevNorm, lonToX, latToZ) {
    const localPos = [];
    const centers = [];
    const normals = [];
    const colors = [];
    const tectonics = [];
    const cityInfos = [];

    function pushBox(ctx, ox, oy, oz, sx, sy, sz, rgb, isLandmark) {
      const hx = sx * 0.5;
      const hz = sz * 0.5;
      const y0 = oy;
      const y1 = oy + sy;
      const x0 = ox - hx, x1 = ox + hx;
      const z0 = oz - hz, z1 = oz + hz;
      const hNorm = clamp((y1 + 0.01) / 0.24, 0.1, 1.5);

      const faces = [
        // +Y üst yüzey (en parlak)
        { n: [0, 1, 0], shade: 1.08, v: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]] },
        // +Z ön yüzey
        { n: [0, 0, 1], shade: 0.96, v: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
        // -Z arka yüzey
        { n: [0, 0, -1], shade: 0.84, v: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] },
        // +X sağ yüzey
        { n: [1, 0, 0], shade: 0.92, v: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] },
        // -X sol yüzey
        { n: [-1, 0, 0], shade: 0.86, v: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]] }
      ];

      const tris = [0, 1, 2, 0, 2, 3];
      for (const f of faces) {
        const cr = clamp(rgb[0] * f.shade, 0, 1);
        const cg = clamp(rgb[1] * f.shade, 0, 1);
        const cb = clamp(rgb[2] * f.shade, 0, 1);
        for (let k = 0; k < 6; k++) {
          const p = f.v[tris[k]];
          const vh = p[1] > oy + 0.001 ? hNorm : 0.0; // Temel sabit, üst kısım depremde daha çok salınır
          localPos.push(p[0], p[1], p[2]);
          centers.push(ctx.cx, ctx.cy, ctx.cz);
          normals.push(f.n[0], f.n[1], f.n[2]);
          colors.push(cr, cg, cb);
          tectonics.push(ctx.tec[0], ctx.tec[1], ctx.tec[2], ctx.tec[3]);
          cityInfos.push(ctx.lat, ctx.lon, vh, isLandmark ? 1.0 : 0.0);
        }
      }
    }

    function pushPyramidCap(ctx, ox, oy, oz, sx, sy, sz, rgb) {
      const hx = sx * 0.5;
      const hz = sz * 0.5;
      const apex = [ox, oy + sy, oz];
      const c0 = [ox - hx, oy, oz + hz];
      const c1 = [ox + hx, oy, oz + hz];
      const c2 = [ox + hx, oy, oz - hz];
      const c3 = [ox - hx, oy, oz - hz];
      const hTop = clamp((oy + sy) / 0.24, 0.2, 1.6);
      const hBot = clamp(oy / 0.24, 0.1, 1.3);

      const sides = [
        [c0, c1, apex, [0, 0.55, 0.83]],
        [c1, c2, apex, [0.83, 0.55, 0]],
        [c2, c3, apex, [0, 0.55, -0.83]],
        [c3, c0, apex, [-0.83, 0.55, 0]]
      ];
      for (const [a, b, tip, n] of sides) {
        const pts = [
          [a, hBot],
          [b, hBot],
          [tip, hTop]
        ];
        for (const [p, vh] of pts) {
          localPos.push(p[0], p[1], p[2]);
          centers.push(ctx.cx, ctx.cy, ctx.cz);
          normals.push(n[0], n[1], n[2]);
          colors.push(rgb[0], rgb[1], rgb[2]);
          tectonics.push(ctx.tec[0], ctx.tec[1], ctx.tec[2], ctx.tec[3]);
          cityInfos.push(ctx.lat, ctx.lon, vh, 1.0);
        }
      }
    }

    for (const pv of provinces || []) {
      const cx = lonToX(pv.lon);
      const cz = latToZ(pv.lat);
      const cy = Math.max(0.002, sampleBaseElevNorm(pv.lat, pv.lon));
      const tec = computeTectonicWeights(pv.lat, pv.lon, pv.elev || 500);

      const sig = CITY_SIGNATURES[pv.id];
      const reg = REGION_STYLES[pv.region] || REGION_STYLES["İç Anadolu"];
      const style = sig ? sig.style : reg.style;
      const s = (sig ? sig.scale : 0.92 + ((pv.id * 17) % 10) * 0.020) * 1.30;
      const baseCol = sig ? sig.base : reg.base;
      const accentCol = sig ? sig.accent : reg.accent;
      const darkBase = [baseCol[0] * 0.62, baseCol[1] * 0.64, baseCol[2] * 0.68];

      const ctx = { cx, cy, cz, tec, lat: pv.lat, lon: pv.lon };
      // Eğimli arazide bloğun havada kalmaması için sağlam temel eteği
      const baseDip = -0.022;
      const plinthH = 0.014 * s;
      pushBox(ctx, 0, baseDip, 0, 0.088 * s, plinthH - baseDip, 0.088 * s, darkBase, false);

      if (style === "istanbul") {
        // Galata kulesi + finans kuleleri + Boğaziçi çoklu silueti
        pushBox(ctx, -0.022 * s, plinthH, -0.010 * s, 0.024 * s, 0.145 * s, 0.024 * s, baseCol, true);
        pushBox(ctx, 0.022 * s, plinthH, 0.008 * s, 0.026 * s, 0.118 * s, 0.026 * s, baseCol, true);
        pushBox(ctx, 0.000, plinthH, -0.022 * s, 0.020 * s, 0.095 * s, 0.020 * s, accentCol, true);
        pushPyramidCap(ctx, 0.000, plinthH + 0.095 * s, -0.022 * s, 0.022 * s, 0.036 * s, 0.022 * s, accentCol);
        pushBox(ctx, -0.024 * s, plinthH, 0.022 * s, 0.022 * s, 0.068 * s, 0.022 * s, baseCol, false);
        pushBox(ctx, 0.026 * s, plinthH, -0.020 * s, 0.020 * s, 0.074 * s, 0.020 * s, baseCol, false);
      } else if (style === "ankara") {
        // Anıtkabir esintili geniş traverten kaide + üst anıt blok + çevre bakanlık kütleleri
        pushBox(ctx, 0, plinthH, 0, 0.064 * s, 0.044 * s, 0.044 * s, baseCol, true);
        pushBox(ctx, 0, plinthH + 0.044 * s, 0, 0.052 * s, 0.034 * s, 0.032 * s, accentCol, true);
        pushBox(ctx, 0, plinthH + 0.078 * s, 0, 0.058 * s, 0.012 * s, 0.036 * s, [0.98, 0.92, 0.76], true);
        pushBox(ctx, -0.030 * s, plinthH, 0.024 * s, 0.020 * s, 0.064 * s, 0.018 * s, baseCol, false);
        pushBox(ctx, 0.030 * s, plinthH, -0.024 * s, 0.020 * s, 0.076 * s, 0.018 * s, baseCol, false);
      } else if (style === "izmir") {
        // Saat Kulesi ince kule + kıyı blokları
        pushBox(ctx, 0, plinthH, 0, 0.020 * s, 0.112 * s, 0.020 * s, accentCol, true);
        pushPyramidCap(ctx, 0, plinthH + 0.112 * s, 0, 0.022 * s, 0.030 * s, 0.022 * s, [0.96, 0.98, 1.0]);
        pushBox(ctx, -0.026 * s, plinthH, 0.012 * s, 0.024 * s, 0.068 * s, 0.022 * s, baseCol, false);
        pushBox(ctx, 0.026 * s, plinthH, -0.012 * s, 0.022 * s, 0.082 * s, 0.022 * s, baseCol, false);
      } else if (style === "konya" || style === "ottoman") {
        // Kubbeli / konik külahlı Selçuklu-Osmanlı külliye bloğu + köşe kulecikler
        pushBox(ctx, 0, plinthH, 0, 0.052 * s, 0.054 * s, 0.052 * s, baseCol, true);
        pushPyramidCap(ctx, 0, plinthH + 0.054 * s, 0, 0.044 * s, 0.052 * s, 0.044 * s, accentCol);
        pushBox(ctx, -0.028 * s, plinthH, -0.024 * s, 0.012 * s, 0.098 * s, 0.012 * s, baseCol, true);
        pushBox(ctx, 0.028 * s, plinthH, 0.024 * s, 0.012 * s, 0.086 * s, 0.012 * s, baseCol, false);
      } else if (style === "monument") {
        // Çanakkale Şehitler Abidesi 4 ayak + üst tabla
        const leg = 0.012 * s;
        const lh = 0.086 * s;
        pushBox(ctx, -0.018 * s, plinthH, -0.018 * s, leg, lh, leg, baseCol, true);
        pushBox(ctx,  0.018 * s, plinthH, -0.018 * s, leg, lh, leg, baseCol, true);
        pushBox(ctx, -0.018 * s, plinthH,  0.018 * s, leg, lh, leg, baseCol, true);
        pushBox(ctx,  0.018 * s, plinthH,  0.018 * s, leg, lh, leg, baseCol, true);
        pushBox(ctx, 0, plinthH + lh, 0, 0.052 * s, 0.016 * s, 0.052 * s, accentCol, true);
      } else if (style === "cappadocia") {
        // Peri bacaları üçlü konik kule grubu
        pushBox(ctx, 0, plinthH, 0, 0.022 * s, 0.072 * s, 0.022 * s, baseCol, true);
        pushPyramidCap(ctx, 0, plinthH + 0.072 * s, 0, 0.028 * s, 0.036 * s, 0.028 * s, accentCol);
        pushBox(ctx, -0.024 * s, plinthH, 0.016 * s, 0.018 * s, 0.052 * s, 0.018 * s, baseCol, false);
        pushPyramidCap(ctx, -0.024 * s, plinthH + 0.052 * s, 0.016 * s, 0.022 * s, 0.026 * s, 0.022 * s, accentCol);
        pushBox(ctx, 0.022 * s, plinthH, -0.014 * s, 0.016 * s, 0.044 * s, 0.016 * s, baseCol, false);
      } else if (style === "citadel" || style === "terrace") {
        // Kademeli taş kale / Mezopotamya teras bloğu
        pushBox(ctx, 0, plinthH, 0, 0.062 * s, 0.036 * s, 0.058 * s, baseCol, true);
        pushBox(ctx, -0.006 * s, plinthH + 0.036 * s, -0.004 * s, 0.042 * s, 0.034 * s, 0.040 * s, accentCol, true);
        pushBox(ctx, 0.022 * s, plinthH + 0.036 * s, 0.018 * s, 0.018 * s, 0.056 * s, 0.018 * s, baseCol, false);
      } else if (style === "blacksea") {
        // Karadeniz kademeli yamaç blokları + dik üçgen çatı
        pushBox(ctx, -0.014 * s, plinthH, -0.010 * s, 0.034 * s, 0.068 * s, 0.032 * s, baseCol, true);
        pushPyramidCap(ctx, -0.014 * s, plinthH + 0.068 * s, -0.010 * s, 0.036 * s, 0.028 * s, 0.034 * s, accentCol);
        pushBox(ctx, 0.022 * s, plinthH, 0.016 * s, 0.028 * s, 0.048 * s, 0.026 * s, baseCol, false);
      } else if (style === "highland") {
        // Doğu Anadolu yüksek kale & ikiz kule bloğu
        pushBox(ctx, 0, plinthH, 0, 0.052 * s, 0.048 * s, 0.044 * s, baseCol, true);
        pushBox(ctx, -0.016 * s, plinthH + 0.048 * s, 0, 0.015 * s, 0.046 * s, 0.015 * s, accentCol, true);
        pushBox(ctx,  0.016 * s, plinthH + 0.048 * s, 0, 0.015 * s, 0.046 * s, 0.015 * s, accentCol, true);
      } else if (style === "coastal") {
        // Ege / Akdeniz güneşli teraslı kıyı blokları
        pushBox(ctx, -0.014 * s, plinthH, 0, 0.034 * s, 0.066 * s, 0.034 * s, baseCol, true);
        pushBox(ctx, -0.014 * s, plinthH + 0.066 * s, 0, 0.026 * s, 0.014 * s, 0.026 * s, accentCol, true);
        pushBox(ctx, 0.022 * s, plinthH, 0.014 * s, 0.026 * s, 0.048 * s, 0.026 * s, baseCol, false);
        pushBox(ctx, 0.016 * s, plinthH, -0.020 * s, 0.022 * s, 0.038 * s, 0.022 * s, baseCol, false);
      } else if (style === "metropolis") {
        // Modern şehir kule kümesi
        pushBox(ctx, -0.014 * s, plinthH, -0.010 * s, 0.026 * s, 0.104 * s, 0.026 * s, baseCol, true);
        pushBox(ctx, -0.014 * s, plinthH + 0.104 * s, -0.010 * s, 0.020 * s, 0.012 * s, 0.020 * s, accentCol, true);
        pushBox(ctx, 0.020 * s, plinthH, 0.012 * s, 0.026 * s, 0.076 * s, 0.026 * s, baseCol, false);
        pushBox(ctx, 0.018 * s, plinthH, -0.020 * s, 0.022 * s, 0.058 * s, 0.022 * s, baseCol, false);
      } else {
        // Standart Anadolu il merkezi kümesi (Selçuklu / kentsel varyasyon)
        const hMain = (0.064 + ((pv.id * 11) % 7) * 0.005) * s;
        pushBox(ctx, -0.008 * s, plinthH, -0.006 * s, 0.036 * s, hMain, 0.036 * s, baseCol, true);
        pushPyramidCap(ctx, -0.008 * s, plinthH + hMain, -0.006 * s, 0.034 * s, 0.024 * s, 0.034 * s, accentCol);
        pushBox(ctx, 0.022 * s, plinthH, 0.018 * s, 0.026 * s, hMain * 0.64, 0.024 * s, baseCol, false);
      }
    }

    return {
      localPos: new Float32Array(localPos),
      centers: new Float32Array(centers),
      normals: new Float32Array(normals),
      colors: new Float32Array(colors),
      tectonics: new Float32Array(tectonics),
      cityInfos: new Float32Array(cityInfos),
      vertexCount: localPos.length / 3
    };
  }

  window.EarthSim = {
    FAULT_LINES,
    QUAKE_PRESETS,
    computeTectonicWeights,
    evaluateGeoDisplacement,
    getGeologicalEra,
    computeEarthquakeImpact,
    buildCityBlocksMesh
  };
})();
