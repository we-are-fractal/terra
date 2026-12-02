/**
 * TÜR·3D İKLİM AI — 3D Doğa Simülasyon Motoru, Gerçekçi Sismoloji & 81 İl Mimari Blok Üreticisi
 *
 * Sismoloji Motoru Bilimsel Dayanakları:
 * - MTA Türkiye Diri Fay Haritası tabanlı 12 ana aktif fay zonu (KAF, DAF, Çardak, ÖDFZ, Ege Grabenleri,
 *   Tuz Gölü, Ecemiş, Bitlis-Zagros/Van, Helenik-Kıbrıs Dalma-Batma Yayı)
 * - Sonlu Fay Kırılması (Finite-Fault Rupture): Wells & Coppersmith (1994) kırık uzunluğu/genişliği,
 *   sismik moment (M0), ortalama/maksimum atım (m), iki yönlü (bilateral) kırık ilerlemesi (Vr ≈ 2.85 km/s)
 * - Yerel Zemin Büyütmesi: Wald & Allen (2007) topoğrafik eğim + Türkiye alüvyon havzaları tabanlı
 *   VS30 tahmini ve TBDY 2018 zemin sınıflandırması (ZA, ZB, ZC, ZD, ZE) + doğrusal olmayan zemin büyütmesi
 * - Yer Hareketi Tahmin Denklemi (GMPE): Joyner-Boore fay mesafesi (R_JB), anelastik kabuk sönümlemesi,
 *   fay mekanizması, ileri yönlülük (forward directivity) ve doğrusal olmayan VS30 tepkisi ile PGA (g) & PGV (cm/s)
 * - Worden vd. (2012) ShakeMap GMICE bağıntısı ile Değiştirilmiş Mercalli Şiddeti (MMI I–X+)
 * - Anadolu kabuk hızları (Vp = 6.1 km/s, Vs = 3.5 km/s, Vsurf = 2.95 km/s) ile 3 bileşenli (Z / K-G / D-B)
 *   sentetik sismogram, S-P erken uyarı süresi ve Omori-Utsu / Båth Yasası artçı deprem dizisi
 */
(function () {
  // =========================================================================
  // 1. MTA TÜRKİYE DİRİ FAY HARİTASI TABANLI AKTİF FAY ZONLARI
  // =========================================================================
  const MECHANISM_META = {
    SS_RL: {
      code: "SS_RL",
      label: "Sağ Yanal Doğrultu Atımlı",
      shortLabel: "Sağ Yanal",
      dipDeg: 85,
      rakeDeg: 180,
      pgaFactor: 1.0,
      pgvFactor: 1.04
    },
    SS_LL: {
      code: "SS_LL",
      label: "Sol Yanal Doğrultu Atımlı",
      shortLabel: "Sol Yanal",
      dipDeg: 82,
      rakeDeg: 0,
      pgaFactor: 1.0,
      pgvFactor: 1.04
    },
    NORMAL: {
      code: "NORMAL",
      label: "Normal Fay (Graben / Açılma)",
      shortLabel: "Normal Fay",
      dipDeg: 48,
      rakeDeg: -90,
      pgaFactor: 0.89,
      pgvFactor: 0.90
    },
    REVERSE: {
      code: "REVERSE",
      label: "Ters / Bindirme Fayı (Sıkışma)",
      shortLabel: "Ters / Bindirme",
      dipDeg: 38,
      rakeDeg: 90,
      pgaFactor: 1.15,
      pgvFactor: 1.12
    }
  };

  const FAULT_LINES = [
    {
      id: "kaf_marmara",
      group: "kaf",
      name: "Kuzey Anadolu Fayı — Marmara & İzmit Kolu",
      shortName: "KAF · Marmara",
      mechanism: "SS_RL",
      dipDeg: 85,
      slipRateMmYr: 24,
      maxMw: 7.6,
      color: [0.96, 0.34, 0.26, 0.92],
      points: [
        [40.58, 26.20], [40.68, 26.85], [40.76, 27.45], [40.82, 28.05],
        [40.84, 28.60], [40.79, 29.15], [40.72, 29.65], [40.71, 29.98],
        [40.72, 30.35], [40.76, 30.78], [40.78, 31.22], [40.76, 31.65]
      ]
    },
    {
      id: "kaf_anatolia",
      group: "kaf",
      name: "Kuzey Anadolu Fayı — Orta & Doğu Kolu",
      shortName: "KAF · Anadolu",
      mechanism: "SS_RL",
      dipDeg: 85,
      slipRateMmYr: 22,
      maxMw: 7.9,
      color: [0.96, 0.34, 0.26, 0.90],
      points: [
        [40.76, 31.65], [40.82, 32.35], [40.96, 33.15], [41.05, 34.05],
        [41.01, 34.95], [40.88, 35.80], [40.68, 36.60], [40.42, 37.45],
        [40.15, 38.30], [39.88, 39.08], [39.72, 39.65], [39.52, 40.25],
        [39.32, 40.88]
      ]
    },
    {
      id: "daf_main",
      group: "daf",
      name: "Doğu Anadolu Fayı — Ana Kol (Karlıova–Hatay)",
      shortName: "DAF · Ana Kol",
      mechanism: "SS_LL",
      dipDeg: 82,
      slipRateMmYr: 10,
      maxMw: 7.8,
      color: [0.98, 0.56, 0.18, 0.92],
      points: [
        [39.32, 40.88], [38.94, 40.32], [38.68, 39.72], [38.44, 39.20],
        [38.22, 38.70], [38.00, 38.25], [37.78, 37.65], [37.54, 37.24],
        [37.30, 36.96], [37.02, 36.68], [36.66, 36.44], [36.32, 36.22],
        [36.06, 36.06]
      ]
    },
    {
      id: "daf_cardak",
      group: "daf",
      name: "Çardak–Sürgü Fay Zonu (DAF Kuzey Kolu)",
      shortName: "Çardak Fayı",
      mechanism: "SS_LL",
      dipDeg: 80,
      slipRateMmYr: 4,
      maxMw: 7.6,
      color: [0.98, 0.65, 0.24, 0.88],
      points: [
        [38.04, 38.25], [38.05, 37.75], [38.06, 37.28], [38.04, 36.82],
        [37.94, 36.42]
      ]
    },
    {
      id: "dead_sea",
      group: "daf",
      name: "Ölü Deniz Fay Zonu (Kuzey Ucu)",
      shortName: "ÖDFZ",
      mechanism: "SS_LL",
      dipDeg: 85,
      slipRateMmYr: 5,
      maxMw: 7.4,
      color: [0.95, 0.48, 0.30, 0.78],
      points: [
        [37.28, 37.04], [36.92, 36.82], [36.52, 36.58], [36.18, 36.38],
        [35.85, 36.28]
      ]
    },
    {
      id: "gediz_graben",
      group: "ege",
      name: "Batı Anadolu — Gediz Grabeni",
      shortName: "Gediz Grabeni",
      mechanism: "NORMAL",
      dipDeg: 45,
      slipRateMmYr: 8,
      maxMw: 7.0,
      color: [0.95, 0.74, 0.24, 0.82],
      points: [
        [38.64, 27.05], [38.56, 27.55], [38.48, 28.08], [38.36, 28.58],
        [38.24, 29.02]
      ]
    },
    {
      id: "menderes_graben",
      group: "ege",
      name: "Batı Anadolu — Büyük Menderes & Sisam Fayı",
      shortName: "B. Menderes",
      mechanism: "NORMAL",
      dipDeg: 45,
      slipRateMmYr: 9,
      maxMw: 7.1,
      color: [0.95, 0.74, 0.24, 0.82],
      points: [
        [37.88, 26.55], [37.86, 27.05], [37.85, 27.60], [37.87, 28.18],
        [37.84, 28.75], [37.78, 29.18]
      ]
    },
    {
      id: "simav_fz",
      group: "ege",
      name: "Simav–Sındırgı–Afyon Fay Zonu",
      shortName: "Simav Fayı",
      mechanism: "NORMAL",
      dipDeg: 55,
      slipRateMmYr: 4,
      maxMw: 6.9,
      color: [0.92, 0.70, 0.28, 0.75],
      points: [
        [39.28, 27.95], [39.18, 28.52], [39.08, 29.05], [38.94, 29.65],
        [38.76, 30.45]
      ]
    },
    {
      id: "tuzgolu_fz",
      group: "ic",
      name: "Tuz Gölü Fay Zonu",
      shortName: "Tuz Gölü F.",
      mechanism: "NORMAL",
      dipDeg: 65,
      slipRateMmYr: 2,
      maxMw: 6.8,
      color: [0.88, 0.68, 0.34, 0.72],
      points: [
        [39.15, 33.42], [38.78, 33.76], [38.36, 34.08], [38.05, 34.42], [37.88, 34.62]
      ]
    },
    {
      id: "ecemis_fz",
      group: "ic",
      name: "Ecemiş (Orta Anadolu) Fay Zonu",
      shortName: "Ecemiş Fayı",
      mechanism: "SS_LL",
      dipDeg: 82,
      slipRateMmYr: 3,
      maxMw: 7.0,
      color: [0.92, 0.58, 0.32, 0.72],
      points: [
        [38.82, 35.58], [38.34, 35.34], [37.84, 35.06], [37.38, 34.86]
      ]
    },
    {
      id: "bitlis_van",
      group: "dogu",
      name: "Bitlis–Zagros Bindirmesi & Van Fay Zonu",
      shortName: "Bitlis–Van",
      mechanism: "REVERSE",
      dipDeg: 40,
      slipRateMmYr: 12,
      maxMw: 7.4,
      color: [0.86, 0.42, 0.78, 0.78],
      points: [
        [38.45, 40.75], [38.58, 41.55], [38.68, 42.45], [38.76, 43.35],
        [39.06, 43.88], [39.14, 44.32]
      ]
    },
    {
      id: "hellenic_cyprus",
      group: "yay",
      name: "Helenik & Kıbrıs Dalma-Batma Yayı",
      shortName: "Helenik–Kıbrıs Yayı",
      mechanism: "REVERSE",
      dipDeg: 30,
      slipRateMmYr: 28,
      maxMw: 8.0,
      color: [0.38, 0.70, 0.98, 0.72],
      points: [
        [36.35, 26.80], [36.15, 28.20], [36.22, 29.75], [36.15, 31.30],
        [35.95, 32.90], [35.98, 34.45], [36.25, 35.85]
      ]
    }
  ];

  // Gerçek AFAD / KOERİ / USGS verileriyle kalibre edilmiş Türkiye Deprem Senaryoları
  const QUAKE_PRESETS = [
    {
      id: "pazarcik_2023",
      label: "6 Şub 2023 · Pazarcık (Mw 7.8)",
      shortLabel: "2023 Pazarcık · 7.8",
      lat: 37.288,
      lon: 37.043,
      mag: 7.8,
      depth: 10,
      faultId: "daf_main",
      mechanism: "SS_LL",
      ruptureLengthKm: 290,
      bilateralBias: 0.48, // İki yönlü: Hatay (GB) & Adıyaman/Çelikhan (KD)
      focusStation: { name: "Hatay (Antakya)", lat: 36.202, lon: 36.160 },
      note: "DAF Ana Kolu üzerinde ~290 km iki yönlü kırılma; Amik Ovası zemin büyütmesi ve ileri yönlülük."
    },
    {
      id: "elbistan_2023",
      label: "6 Şub 2023 · Elbistan (Mw 7.6)",
      shortLabel: "2023 Elbistan · 7.6",
      lat: 38.089,
      lon: 37.239,
      mag: 7.6,
      depth: 7,
      faultId: "daf_cardak",
      mechanism: "SS_LL",
      ruptureLengthKm: 140,
      bilateralBias: 0.50,
      focusStation: { name: "Kahramanmaraş", lat: 37.575, lon: 36.923 },
      note: "Çardak-Sürgü Fayı üzerinde ~140 km sol yanal kırılma (ilk depremden 9 saat sonra)."
    },
    {
      id: "izmit_1999",
      label: "17 Ağu 1999 · İzmit/Gölcük (Mw 7.4)",
      shortLabel: "1999 İzmit · 7.4",
      lat: 40.702,
      lon: 29.987,
      mag: 7.4,
      depth: 15,
      faultId: "kaf_marmara",
      mechanism: "SS_RL",
      ruptureLengthKm: 140,
      bilateralBias: 0.58, // Ağırlıklı doğuya (Sakarya/Gölyaka) & batıya (Yalova/Hersek)
      focusStation: { name: "Sakarya (Adapazarı)", lat: 40.773, lon: 30.395 },
      note: "KAF üzerinde ~140 km sağ yanal kırılma (~5 m azami atım); Adapazarı havzasında yoğun sıvılaşma."
    },
    {
      id: "marmara_scenario",
      label: "Olası Marmara · Kumburgaz (Mw 7.4)",
      shortLabel: "Olası Marmara · 7.4",
      lat: 40.825,
      lon: 28.580,
      mag: 7.4,
      depth: 12,
      faultId: "kaf_marmara",
      mechanism: "SS_RL",
      ruptureLengthKm: 125,
      bilateralBias: 0.55,
      focusStation: { name: "İstanbul (Avcılar/Merkez)", lat: 41.008, lon: 28.978 },
      note: "Marmara Denizi içi Kumburgaz–Adalar sismik boşluğu; Avrupa yakası güney kıyılarında havza büyütmesi."
    },
    {
      id: "izmir_2020",
      label: "30 Eki 2020 · Sisam/İzmir (Mw 7.0)",
      shortLabel: "2020 İzmir/Sisam · 7.0",
      lat: 37.897,
      lon: 26.795,
      mag: 7.0,
      depth: 14,
      faultId: "menderes_graben",
      mechanism: "NORMAL",
      ruptureLengthKm: 46,
      bilateralBias: 0.52,
      focusStation: { name: "İzmir (Bayraklı Havzası)", lat: 38.423, lon: 27.143 },
      note: "Sisam kuzeyi normal fay kırılması; ~65 km uzaktaki Bayraklı derin alüvyon havzasında belirgin büyütme."
    },
    {
      id: "erzincan_1939",
      label: "27 Ara 1939 · Erzincan (Mw 7.8)",
      shortLabel: "1939 Erzincan · 7.8",
      lat: 39.770,
      lon: 39.530,
      mag: 7.8,
      depth: 12,
      faultId: "kaf_anatolia",
      mechanism: "SS_RL",
      ruptureLengthKm: 320,
      bilateralBias: 0.22, // Ağırlıklı batıya (Niksar/Erbaa/Amasya yönünde)
      focusStation: { name: "Erzincan", lat: 39.750, lon: 39.491 },
      note: "Cumhuriyet tarihinin en büyük depremi; KAF boyunca Erzincan'dan Amasya'ya ~320 km kırılma."
    }
  ];

  // Bilinen Türkiye Derin Alüvyon / Kuvaterner Havzaları (düşük VS30 & sıvılaşma hassas zonlar)
  // 3.5 km kaba DEM eğimini gerçek jeoteknik havza zemin sınıflarıyla düzeltir
  const ALLUVIAL_BASINS = [
    { name: "Amik / Antakya Havzası", lat: 36.28, lon: 36.22, radiusKm: 34, targetVs30: 205 },
    { name: "İskenderun Kıyı Alüvyonu", lat: 36.58, lon: 36.17, radiusKm: 18, targetVs30: 185 },
    { name: "Çukurova Deltası", lat: 36.94, lon: 35.34, radiusKm: 44, targetVs30: 215 },
    { name: "Adapazarı / Sakarya Havzası", lat: 40.77, lon: 30.40, radiusKm: 24, targetVs30: 195 },
    { name: "Düzce Ovası", lat: 40.84, lon: 31.16, radiusKm: 18, targetVs30: 210 },
    { name: "İzmit Körfezi / Gölcük Kıyı", lat: 40.73, lon: 29.88, radiusKm: 18, targetVs30: 230 },
    { name: "Avcılar / Küçükçekmece (İstanbul)", lat: 40.98, lon: 28.70, radiusKm: 13, targetVs30: 225 },
    { name: "İzmir Bayraklı / Gediz Deltası", lat: 38.45, lon: 27.14, radiusKm: 24, targetVs30: 200 },
    { name: "Büyük Menderes Ovası (Aydın)", lat: 37.84, lon: 27.84, radiusKm: 32, targetVs30: 235 },
    { name: "Erzincan Ovası", lat: 39.74, lon: 39.50, radiusKm: 22, targetVs30: 225 },
    { name: "Gölbaşı / Adıyaman Havzası", lat: 37.78, lon: 37.64, radiusKm: 20, targetVs30: 220 },
    { name: "Malatya Ovası", lat: 38.35, lon: 38.31, radiusKm: 22, targetVs30: 265 },
    { name: "Bursa / İnegöl Ovası", lat: 40.21, lon: 29.06, radiusKm: 22, targetVs30: 255 },
    { name: "Kahramanmaraş / Türkoğlu Ovası", lat: 37.45, lon: 36.88, radiusKm: 22, targetVs30: 250 }
  ];

  // Anadolu Kabuk Sismik Dalga Hızları (km/sn)
  const CRUST_VP = 6.10;   // P-dalgası (Boyuna / Sıkışma)
  const CRUST_VS = 3.50;   // S-dalgası (Enine / Makaslama)
  const CRUST_VSURF = 2.95;// Yüzey dalgaları (Love & Rayleigh)
  const CRUST_VR = 2.85;   // Fay kırılma ilerleme hızı (~0.81 * Vs)

  const DEG_TO_RAD = Math.PI / 180;
  const KM_PER_DEG_LAT = 111.195;

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // Hızlı düzlemsel mesafe (Türkiye ölçeğinde <0.3% hata, 54.400 hücrelik ShakeMap için 10x hızlı!)
  function fastDistKm(lat1, lon1, lat2, lon2) {
    const midCos = Math.cos(((lat1 + lat2) * 0.5) * DEG_TO_RAD);
    const dy = (lat2 - lat1) * KM_PER_DEG_LAT;
    const dx = (lon2 - lon1) * KM_PER_DEG_LAT * midCos;
    return Math.hypot(dx, dy);
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371.0;
    const dLat = (lat2 - lat1) * DEG_TO_RAD;
    const dLon = (lon2 - lon1) * DEG_TO_RAD;
    const a =
      Math.sin(dLat * 0.5) ** 2 +
      Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLon * 0.5) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // =========================================================================
  // 2. LEVHA TEKTONİĞİ & JEOLOJİK ZAMAN (MEVCUT KITA KAYMASI MOTORU KORUNUR)
  // =========================================================================
  function kafLatAtLon(lon) {
    if (lon < 29.5) return 40.68 + (lon - 26.0) * 0.04;
    if (lon < 34.2) return 40.75 + Math.sin(((lon - 29.5) / 4.7) * Math.PI * 0.85) * 0.30;
    return 41.02 - (lon - 34.2) * 0.245;
  }

  function dafLatAtLon(lon) {
    if (lon < 35.8) return 35.75;
    if (lon <= 41.2) return 36.15 + ((lon - 36.0) / 5.0) * 3.18;
    return 39.32 - (lon - 41.2) * 0.48;
  }

  function computeTectonicWeights(lat, lon, elevM) {
    const kafLat = kafLatAtLon(lon);
    const dafLat = dafLatAtLon(lon);

    const northOfKaf = smoothstep(kafLat - 0.38, kafLat + 0.38, lat);
    const southEastOfDaf =
      lon > 35.6
        ? smoothstep(dafLat + 0.42, dafLat - 0.42, lat) * smoothstep(35.5, 36.7, lon)
        : 0.0;

    let wEurasia = northOfKaf;
    let wArabia = (1.0 - wEurasia) * southEastOfDaf;
    let wAnatolia = Math.max(0.0, 1.0 - wEurasia - wArabia);

    const sum = wEurasia + wArabia + wAnatolia || 1.0;
    wEurasia /= sum;
    wArabia /= sum;
    wAnatolia /= sum;

    const elevNorm = clamp(Math.max(0, elevM) / 3600.0, 0, 1);
    const eastUplift = smoothstep(35.0, 42.5, lon) * 0.38;
    const youngVolcano = smoothstep(2300, 3800, elevM) * 0.35;
    const orogenyWeight = clamp(0.28 + elevNorm * 0.52 + eastUplift + youngVolcano, 0.15, 1.0);

    return [wAnatolia, wArabia, wEurasia, orogenyWeight];
  }

  function evaluateGeoDisplacement(geoTimeMy, wAnatolia, wArabia, wEurasia) {
    const tNorm = clamp(geoTimeMy, -65, 25);
    let anatoliaEscape = 0;
    if (tNorm >= 0) {
      anatoliaEscape = tNorm * 0.048;
    } else {
      const pre15 = Math.max(-15, tNorm);
      const older = Math.min(0, tNorm + 15);
      anatoliaEscape = pre15 * 0.042 + older * 0.012;
    }
    const arabiaNorth = tNorm * 0.036;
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

  const GEO_COS_CENTER = Math.cos(38.95 * DEG_TO_RAD);
  const DRIFT_DIR_TR = ["K", "KD", "D", "GD", "G", "GB", "B", "KB"];

  /**
   * WebGL vertex shader'ı (VERT_SRC) ile birebir aynı tektonik kayma, orojenez ve Tetis seviyesi hesabı.
   * Hover HUD, raycast ve sağ analiz paneli için tek doğru kaynak.
   */
  function evaluateGeoStateAt(lat, lon, baseElevM, baseSlopeDeg, geoTimeMy) {
    const t = clamp(Number(geoTimeMy) || 0, -65, 25);
    const elev0 = Number(baseElevM) || 0;
    const slope0 = Math.max(0, Number(baseSlopeDeg) || 0);
    const [wAnatolia, wArabia, wEurasia, orogenyWeight] = computeTectonicWeights(lat, lon, elev0);
    const { dx, dz } = evaluateGeoDisplacement(t, wAnatolia, wArabia, wEurasia);

    const pastNorm = clamp(-t / 65.0, 0, 1);
    const futureNorm = clamp(t / 25.0, 0, 1);
    const pastTarget = 0.14 + 0.20 * (1.0 - orogenyWeight);
    let upliftScale = 1.0 + (pastTarget - 1.0) * Math.pow(pastNorm, 0.72);
    upliftScale += futureNorm * (0.28 * orogenyWeight + 0.22 * wArabia);

    const tethysDropM = smoothstep(8.0, 58.0, -t) * (860.0 * (0.52 + 0.48 * orogenyWeight));
    const paleoElevM = Math.round(elev0 * upliftScale - tethysDropM);
    const deltaElevM = paleoElevM - Math.round(elev0);
    const isSubmerged = paleoElevM <= 0;

    const projSlopeDeg = isSubmerged
      ? 0.4
      : Math.round(clamp(Math.atan(Math.tan(slope0 * DEG_TO_RAD) * upliftScale) / DEG_TO_RAD, 0, 62) * 10) / 10;
    const projSlopePct = Math.round(Math.tan(projSlopeDeg * DEG_TO_RAD) * 1000) / 10;

    const projLon = Math.round((lon + dx / GEO_COS_CENTER) * 1000) / 1000;
    const projLat = Math.round((lat - dz) * 1000) / 1000;
    const driftEastKm = dx * KM_PER_DEG_LAT;
    const driftNorthKm = -dz * KM_PER_DEG_LAT;
    const driftKm = Math.round(Math.hypot(driftEastKm, driftNorthKm));
    const driftAzDeg = (Math.atan2(driftEastKm, driftNorthKm) / DEG_TO_RAD + 360) % 360;
    const driftDir = driftKm >= 2 ? DRIFT_DIR_TR[Math.floor(((driftAzDeg + 22.5) % 360) / 45)] : "Sabit";

    let plateName = "Anadolu Mikrolevhası";
    if (wArabia >= wAnatolia && wArabia >= wEurasia) plateName = "Arap Levhası";
    else if (wEurasia > wAnatolia && wEurasia > wArabia) plateName = "Avrasya Levhası";

    return {
      geoTimeMy: Math.round(t * 10) / 10,
      dx,
      dz,
      projLat,
      projLon,
      driftKm,
      driftDir,
      plateName,
      wAnatolia,
      wArabia,
      wEurasia,
      orogenyWeight,
      upliftScale: Math.round(upliftScale * 1000) / 1000,
      tethysDropM: Math.round(tethysDropM),
      elevM: paleoElevM,
      deltaElevM,
      isSubmerged,
      seaDepthM: isSubmerged ? Math.abs(paleoElevM) : 0,
      slopeDeg: projSlopeDeg,
      slopePct: projSlopePct,
      era: getGeologicalEra(t)
    };
  }

  /**
   * Seçili konumun geçmiş/gelecek jeolojik zamandaki (-65 My .. +25 My) topoğrafik, iklimsel
   * ve GBDT yapay zeka uygunluk istatistiklerini hesaplar.
   */
  function projectPointAtGeoTime(baseAnalysis, geoTimeMy, mlBundle) {
    const t = Number(geoTimeMy) || 0;
    if (!baseAnalysis || !baseAnalysis.in_turkey || Math.abs(t) < 0.35) return null;

    const c = baseAnalysis.coordinates;
    const m = baseAnalysis.metrics;
    const g = evaluateGeoStateAt(c.lat, c.lon, m.elevation_m, m.slope_deg, t);

    // 1) Sıcaklık: Adyabatik düşüş (-6.5°C / 1000m yükselim) + çağ iklim rejimi + enlem kayması
    const lapseC = -0.0065 * g.deltaElevM;
    const latShiftC = -0.52 * (g.projLat - c.lat);
    let epochBaseC = 0;
    if (t < 0) {
      // Kretase-Eosen sera iklimi (+6.5°C @ -65 My) -> Miyosen (+2.2°C @ -15 My) -> Holosen (0°C)
      const pNorm = clamp(-t / 65.0, 0, 1);
      epochBaseC = 6.5 * Math.pow(pNorm, 0.78);
    } else {
      // Gelecek Akdeniz subtropikal kuşağının kuzeye kayışı (+2.5°C @ +25 My)
      const fNorm = clamp(t / 25.0, 0, 1);
      epochBaseC = 2.5 * Math.pow(fNorm, 0.75);
    }
    const projTempC = Math.round(clamp(m.temp_c + lapseC + latShiftC + epochBaseC, -8.0, 32.0) * 10) / 10;
    const deltaTempC = Math.round((projTempC - m.temp_c) * 10) / 10;

    // 2) Yağış: Tetis denizel nemliliği (geçmiş) vs yükselen sıradağ orografik yağış / iç havza yağış gölgesi (gelecek)
    let precipMult = 1.0;
    if (t < 0) {
      const pNorm = clamp(-t / 65.0, 0, 1);
      precipMult = 1.0 + pNorm * (g.isSubmerged ? 0.35 : 0.28);
    } else {
      const fNorm = clamp(t / 25.0, 0, 1);
      const isHumidWindward = m.precip_mm >= 720 || (g.orogenyWeight > 0.65 && m.precip_mm >= 560);
      if (isHumidWindward) {
        // Yükselen Toros / Karadeniz / Doğu Anadolu rüzgâr üstü yamaçlarında orografik yağış artışı
        precipMult = 1.0 + fNorm * (0.10 + 0.12 * g.orogenyWeight);
      } else {
        // İç ve güney havzalarda artan yağış gölgesi ve subtropikal kuraklaşma
        const aridBias = clamp((620 - m.precip_mm) / 380, 0.25, 1.0);
        precipMult = 1.0 - fNorm * (0.14 + 0.14 * aridBias);
      }
    }
    const projPrecipMm = Math.round(clamp(m.precip_mm * precipMult, 110, 2950));
    const deltaPrecipPct = m.precip_mm > 0 ? Math.round(((projPrecipMm - m.precip_mm) / m.precip_mm) * 100) : 0;

    // 3) Rüzgar ve güneşlenme
    const windMult = g.isSubmerged
      ? 1.18
      : clamp(1.0 + (g.upliftScale - 1.0) * 0.28 + (t > 0 ? 0.04 * (t / 25.0) : -0.05 * (-t / 65.0)), 0.72, 1.38);
    const projWindMs = Math.round(clamp(m.wind_ms * windMult, 1.1, 11.8) * 100) / 100;
    const projWindKmh = Math.round(projWindMs * 3.6 * 10) / 10;
    const projSunH = Math.round(clamp(m.sunshine_h - 0.85 * (precipMult - 1.0) + (t > 0 ? 0.18 * (t / 25.0) : -0.25 * (-t / 65.0)), 3.2, 9.4) * 10) / 10;

    // 4) Arazi sınıfı ve GBDT yapay zeka yeniden değerlendirmesi
    let terrainType = baseAnalysis.location.terrain_type;
    if (g.isSubmerged) {
      terrainType = `Tetis Denizi Tabanı (-${g.seaDepthM} m)`;
    } else if (g.elevM >= 2200 && g.slopeDeg >= 14) {
      terrainType = t > 0 ? "Yükselen Genç Kıvrım Dağı" : "Yüksek Dağlık Masif";
    } else if (g.elevM >= 1400 && g.slopeDeg < 9) {
      terrainType = t > 0 ? "Yükselmiş Yüksek Plato" : "Yüksek Plato";
    } else if (g.slopeDeg >= 18) {
      terrainType = "Sarp Tektonik Yamaç";
    } else if (g.elevM < 350 && g.slopeDeg < 5) {
      terrainType = t < -15 ? "Kıyı / Ada Ovası" : "Alçak Kıyı / Ova";
    }

    const southAsp = Math.round(-Math.cos(((m.aspect_deg || 180) * Math.PI) / 180) * 1000) / 1000;
    const baseSc = baseAnalysis.ai_scores;
    let scores = { ges: 0, res: 0, agri: 0, risk: 0 };
    let xai = { ges: [], res: [], agri: [], risk: [] };
    let engineering = {
      optimal_pv_tilt_deg: Math.round(clamp(g.projLat - 5.2, 24, 41) * 10) / 10,
      est_pv_kwh_kwp: 0,
      wind_power_80m_wm2: 0,
      recommended_crops: []
    };

    const ML = window.MLPredictor;
    if (!g.isSubmerged && mlBundle?.models && ML?.predictGBDT) {
      const x = [g.elevM, g.slopeDeg, projPrecipMm, projWindMs, projTempC, projSunH, southAsp, g.projLat];
      scores = {
        ges: ML.predictGBDT(mlBundle.models.ges, x),
        res: ML.predictGBDT(mlBundle.models.res, x),
        agri: ML.predictGBDT(mlBundle.models.agri, x),
        risk: ML.predictGBDT(mlBundle.models.risk, x)
      };
      if (ML.explainGBDT) {
        xai = {
          ges: ML.explainGBDT(mlBundle, "ges", x),
          res: ML.explainGBDT(mlBundle, "res", x),
          agri: ML.explainGBDT(mlBundle, "agri", x),
          risk: ML.explainGBDT(mlBundle, "risk", x)
        };
      }
      const v80 = projWindMs * Math.pow(80 / 10, 0.16);
      const airRho = 1.225 * Math.exp(-g.elevM / 8500);
      const crops = ML.recommendCropsLocal
        ? ML.recommendCropsLocal(g.elevM, g.slopeDeg, projPrecipMm, projTempC, baseAnalysis.location.region)
        : baseAnalysis.engineering.recommended_crops;

      engineering = {
        optimal_pv_tilt_deg: Math.round(clamp(g.projLat - 5.2, 24, 41) * 10) / 10,
        est_pv_kwh_kwp: Math.round(projSunH * 365 * 0.76 * (1 + 0.04 * southAsp)),
        wind_power_80m_wm2: Math.round(0.5 * airRho * v80 * v80 * v80),
        recommended_crops: crops
      };
    } else if (g.isSubmerged) {
      engineering.recommended_crops = ["Denizel Çökelme Havzası (Su Altı)"];
    }

    const deltas = {
      ges: Math.round((scores.ges - baseSc.ges) * 10) / 10,
      res: Math.round((scores.res - baseSc.res) * 10) / 10,
      agri: Math.round((scores.agri - baseSc.agri) * 10) / 10,
      risk: Math.round((scores.risk - baseSc.risk) * 10) / 10
    };

    // 5) Aylık klimagram kaydırması
    let monthly = baseAnalysis.monthly;
    if (baseAnalysis.monthly?.temp_c && baseAnalysis.monthly?.precip_mm) {
      const signT = t > 0 ? "+" : "";
      monthly = {
        ...baseAnalysis.monthly,
        source: `geo_${signT}${g.geoTimeMy}My`,
        temp_c: baseAnalysis.monthly.temp_c.map((v) => Math.round((v + deltaTempC) * 10) / 10),
        precip_mm: baseAnalysis.monthly.precip_mm.map((v) => Math.max(2, Math.round(v * precipMult)))
      };
    }

    return {
      geo: g,
      coordinates: { lat: g.projLat, lon: g.projLon },
      terrain_type: terrainType,
      metrics: {
        ...m,
        elevation_m: g.elevM,
        delta_elev_m: g.deltaElevM,
        slope_deg: g.slopeDeg,
        slope_pct: g.slopePct,
        precip_mm: projPrecipMm,
        delta_precip_pct: deltaPrecipPct,
        temp_c: projTempC,
        delta_temp_c: deltaTempC,
        wind_ms: projWindMs,
        wind_kmh: projWindKmh,
        sunshine_h: projSunH
      },
      scores,
      deltas,
      engineering,
      xai,
      monthly
    };
  }

  // =========================================================================
  // 3. YEREL ZEMİN (WALD & ALLEN 2007 VS30) VE TBDY 2018 SINIFLANDIRMASI
  // =========================================================================
  function classifyTBDY2018(vs30) {
    if (vs30 > 1500) return { code: "ZA", label: "Sağlam Sert Kaya", shortLabel: "Sert Kaya" };
    if (vs30 > 760) return { code: "ZB", label: "Az Ayrışmış Kaya", shortLabel: "Kaya" };
    if (vs30 > 360) return { code: "ZC", label: "Sıkı Zemin / Ayrışmış Kaya", shortLabel: "Sıkı Zemin" };
    if (vs30 >= 180) return { code: "ZD", label: "Orta-Sıkı Alüvyon Ova", shortLabel: "Alüvyon Ova" };
    return { code: "ZE", label: "Gevşek Alüvyon / Yumuşak Kil", shortLabel: "Gevşek Alüvyon" };
  }

  /**
   * SRTM eğimi (derece), rakım (m) ve bilinen Türkiye alüvyon havza konumundan
   * yerel VS30 (m/s) ve TBDY 2018 sınıfını tahmin eder.
   */
  function estimateSiteVs30(lat, lon, slopeDeg, elevM) {
    const sl = Math.max(0, Number(slopeDeg) || 0);
    const el = Math.max(0, Number(elevM) || 0);

    // Wald & Allen (2007) aktif tektonik bölge eğim -> VS30 dönüşümü (3.5 km DEM ölçeğine kalibre)
    // Düz ova/kıyı (havza dışı): ~290-360 m/s (ZD/ZC), tepe (5°): ~510 m/s (ZC), dağ (18°+): 820-1550 m/s (ZB/ZA)
    const grad = Math.tan(sl * DEG_TO_RAD) * 1.25;
    const logGrad = Math.log10(Math.max(0.006, grad));
    let vs30 = Math.pow(10, 3.04 + 0.255 * logGrad);

    // Rakım ve sarp kayaç bağlamı: yüksek platolar konsolide kayaç, sarp sırtlar sağlam anakaya
    if (el < 80 && sl < 0.7) {
      vs30 -= (1 - sl / 0.7) * (1 - el / 80) * 35;
    } else if (el > 900) {
      vs30 += Math.min(200, ((el - 900) / 1800) * 160);
    }
    if (sl > 16.0) {
      vs30 += Math.min(480, (sl - 16.0) * 26.0);
    }

    // Bilinen derin alüvyon havzaları (Amik, Adapazarı, Bayraklı, Çukurova, Erzincan, Avcılar vb.)
    // 3.5 km DEM hücresi kenardaki dağ eteğini kesse dahi vadi tabanındaki havza etkisini korur
    let basinWeight = 0;
    let basinName = null;
    for (let i = 0; i < ALLUVIAL_BASINS.length; i++) {
      const b = ALLUVIAL_BASINS[i];
      if (Math.abs(lat - b.lat) > 0.78 || Math.abs(lon - b.lon) > 0.98) continue;
      const d = fastDistKm(lat, lon, b.lat, b.lon);
      if (d < b.radiusKm * 1.65) {
        const w = Math.exp(-0.5 * (d / (b.radiusKm * 0.75)) ** 2) * (1 - smoothstep(8.5, 19.0, sl));
        if (w > 0.08) {
          vs30 = vs30 * (1 - w * 0.84) + b.targetVs30 * (w * 0.84);
          if (w > basinWeight) {
            basinWeight = w;
            basinName = b.name;
          }
        }
      }
    }

    vs30 = Math.round(clamp(vs30, 150, 1650));
    const tbdy = classifyTBDY2018(vs30);
    return {
      vs30,
      tbdyClass: tbdy.code,
      tbdyLabel: tbdy.label,
      tbdyShort: tbdy.shortLabel,
      basinName: basinWeight > 0.28 ? basinName : null,
      basinWeight
    };
  }

  /**
   * Grid'den (lat, lon) için rakım, eğim ve VS30 örnekler.
   */
  function sampleTerrainSite(grid, lat, lon) {
    if (!grid || !grid.bbox) {
      return { elev: 450, slope: 3.0, isSea: false, ...estimateSiteVs30(lat, lon, 3.0, 450) };
    }
    const { bbox, rows, cols, elev, slope, mask } = grid;
    const r = clamp(Math.round(((lat - bbox.lat_min) / (bbox.lat_max - bbox.lat_min)) * (rows - 1)), 0, rows - 1);
    const c = clamp(Math.round(((lon - bbox.lon_min) / (bbox.lon_max - bbox.lon_min)) * (cols - 1)), 0, cols - 1);
    const isSea = mask[r][c] === 0;
    const el = Math.max(0, elev[r][c] || 0);
    const sl = Math.max(0, slope[r][c] || 0);
    const site = estimateSiteVs30(lat, lon, sl, el);
    return { elev: el, slope: sl, isSea, ...site };
  }

  // =========================================================================
  // 4. SONLU FAY KIRILMASI (FINITE-FAULT RUPTURE) VE GEOMETRİ MOTORU
  // =========================================================================
  function projectPointToSegment(pLat, pLon, aLat, aLon, bLat, bLon) {
    const midCos = Math.cos(((aLat + bLat) * 0.5) * DEG_TO_RAD);
    const ax = aLon * KM_PER_DEG_LAT * midCos;
    const ay = aLat * KM_PER_DEG_LAT;
    const bx = bLon * KM_PER_DEG_LAT * midCos;
    const by = bLat * KM_PER_DEG_LAT;
    const px = pLon * KM_PER_DEG_LAT * midCos;
    const py = pLat * KM_PER_DEG_LAT;
    const vx = bx - ax;
    const vy = by - ay;
    const len2 = vx * vx + vy * vy || 1e-9;
    const t = clamp(((px - ax) * vx + (py - ay) * vy) / len2, 0, 1);
    const cx = ax + vx * t;
    const cy = ay + vy * t;
    const distKm = Math.hypot(px - cx, py - cy);
    return {
      distKm,
      t,
      lat: aLat + (bLat - aLat) * t,
      lon: aLon + (bLon - aLon) * t,
      segLenKm: Math.sqrt(len2)
    };
  }

  function findNearestFault(lat, lon, preferredFaultId = null) {
    let best = null;
    const list = preferredFaultId
      ? FAULT_LINES.filter((f) => f.id === preferredFaultId)
      : FAULT_LINES;
    const pool = list.length ? list : FAULT_LINES;

    for (const fl of pool) {
      const pts = fl.points;
      let cumKm = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const pr = projectPointToSegment(lat, lon, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        if (!best || pr.distKm < best.distKm) {
          best = {
            fault: fl,
            distKm: pr.distKm,
            segIdx: i,
            segT: pr.t,
            projLat: pr.lat,
            projLon: pr.lon,
            alongKm: cumKm + pr.t * pr.segLenKm
          };
        }
        cumKm += pr.segLenKm;
      }
    }
    return best;
  }

  function samplePolylineAtKm(pts, targetKm) {
    let cum = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const d = fastDistKm(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      if (targetKm <= cum + d || i === pts.length - 2) {
        const t = d > 1e-6 ? clamp((targetKm - cum) / d, 0, 1) : 0;
        const lat = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t;
        const lon = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t;
        const midCos = Math.cos(lat * DEG_TO_RAD);
        const dx = (pts[i + 1][1] - pts[i][1]) * midCos;
        const dy = pts[i + 1][0] - pts[i][0];
        const strikeRad = Math.atan2(dx, dy);
        return { lat, lon, strikeRad };
      }
      cum += d;
    }
    const last = pts[pts.length - 1];
    return { lat: last[0], lon: last[1], strikeRad: Math.PI * 0.5 };
  }

  function polylineTotalKm(pts) {
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      total += fastDistKm(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    }
    return total;
  }

  /**
   * Wells & Coppersmith (1994) ölçekleme yasaları ve MTA fay geometrisiyle
   * gerçek sonlu fay kırılmasını (sub-fault segmentleri + ateşlenme zamanları) üretir.
   */
  function buildFiniteRupture(epiLat, epiLon, mag, depthKm, opts = {}) {
    const M = clamp(Number(mag) || 7.2, 4.0, 8.5);
    const depth = clamp(Number(depthKm) || 12, 5, 55);

    const nearest = findNearestFault(epiLat, epiLon, opts.faultId || null);
    const snapToFault = Boolean(nearest && (opts.faultId || nearest.distKm <= 16));
    const useRegionalFaultStyle = Boolean(nearest && !snapToFault && nearest.distKm <= 58);

    let mechanismCode = opts.mechanism && opts.mechanism !== "AUTO"
      ? opts.mechanism
      : (snapToFault || useRegionalFaultStyle)
        ? nearest.fault.mechanism
        : epiLat < 38.9 && epiLon < 30.8
          ? "NORMAL"
          : epiLon > 40.5
            ? "REVERSE"
            : "SS_RL";
    if (!MECHANISM_META[mechanismCode]) mechanismCode = "SS_RL";
    const mech = MECHANISM_META[mechanismCode];

    let rldLog, rwLog;
    if (mechanismCode === "NORMAL") {
      rldLog = -1.88 + 0.50 * M;
      rwLog = -1.14 + 0.35 * M;
    } else if (mechanismCode === "REVERSE") {
      rldLog = -2.42 + 0.58 * M;
      rwLog = -1.61 + 0.41 * M;
    } else {
      rldLog = -2.57 + 0.62 * M;
      rwLog = -0.76 + 0.27 * M;
    }
    const rldEmpirical = Math.pow(10, rldLog);
    const ruptureLengthKm = clamp(
      opts.ruptureLengthKm ? Number(opts.ruptureLengthKm) : rldEmpirical,
      1.5,
      360
    );
    const ruptureWidthKm = clamp(Math.pow(10, rwLog), 2.5, 30.0);

    const momentNm = Math.pow(10, 1.5 * M + 9.1);
    const energyJ = Math.pow(10, 1.5 * M + 4.8);
    const tntKt = energyJ / 4.184e12;
    const shearModulus = 3.2e10;
    const areaM2 = (ruptureLengthKm * 1000) * (ruptureWidthKm * 1000);
    const avgSlipM = clamp(momentNm / (shearModulus * areaM2), 0.02, 9.5);
    const maxSlipM = clamp(avgSlipM * 2.05, 0.04, 15.0);

    const bias = opts.bilateralBias != null ? clamp(opts.bilateralBias, 0.15, 0.85) : 0.50;
    const lenPos = ruptureLengthKm * bias;
    const lenNeg = ruptureLengthKm * (1 - bias);

    const nSegs = clamp(Math.round(ruptureLengthKm / 12) * 2 + 1, 7, 31);
    const nodes = [];

    let hypoLat = epiLat;
    let hypoLon = epiLon;
    let faultName = "Yerel Kabuk Fayı (Bölgesel Gerilme)";
    let faultId = null;

    if (snapToFault) {
      const fl = nearest.fault;
      faultName = fl.name;
      faultId = fl.id;
      const totalKm = polylineTotalKm(fl.points);
      const centerKm = clamp(nearest.alongKm, 0, totalKm);
      const sMin = Math.max(0, centerKm - lenNeg);
      const sMax = Math.min(totalKm, centerKm + lenPos);
      let startKm = sMin;
      let endKm = sMax;
      const deficit = ruptureLengthKm - (endKm - startKm);
      if (deficit > 1) {
        if (startKm <= 0.5) endKm = Math.min(totalKm, endKm + deficit);
        else if (endKm >= totalKm - 0.5) startKm = Math.max(0, startKm - deficit);
      }

      const hypoSample = samplePolylineAtKm(fl.points, centerKm);
      hypoLat = opts.faultId ? epiLat : hypoSample.lat;
      hypoLon = opts.faultId ? epiLon : hypoSample.lon;

      for (let i = 0; i < nSegs; i++) {
        const u = i / (nSegs - 1);
        const sKm = startKm + u * (endKm - startKm);
        const sp = samplePolylineAtKm(fl.points, sKm);
        const distFromHypoKm = Math.abs(sKm - centerKm);
        const dirSign = sKm >= centerKm ? 1 : -1;
        const propAzimuthRad = dirSign >= 0 ? sp.strikeRad : sp.strikeRad + Math.PI;
        const edgeEnv = Math.sin(Math.PI * clamp(u, 0.02, 0.98));
        const asperity = 0.78 + 0.22 * Math.cos((u - 0.35) * Math.PI * 3.0);
        nodes.push({
          lat: sp.lat,
          lon: sp.lon,
          u,
          sKm: sKm - centerKm,
          distFromHypoKm,
          igniteSec: distFromHypoKm / CRUST_VR,
          strikeRad: sp.strikeRad,
          propAzimuthRad,
          slipM: maxSlipM * edgeEnv * asperity,
          slipNorm: clamp(edgeEnv * asperity, 0.08, 1.0)
        });
      }
    } else {
      let strikeRad = (mechanismCode === "NORMAL" ? 95 : mechanismCode === "REVERSE" ? 72 : 80) * DEG_TO_RAD;
      if (useRegionalFaultStyle && nearest?.fault) {
        const refSp = samplePolylineAtKm(nearest.fault.points, nearest.alongKm);
        strikeRad = refSp.strikeRad;
        faultName = `${nearest.fault.name} (Yakın Segment)`;
        faultId = nearest.fault.id;
      }
      const cosLat = Math.cos(epiLat * DEG_TO_RAD);
      for (let i = 0; i < nSegs; i++) {
        const u = i / (nSegs - 1);
        const along = -lenNeg + u * ruptureLengthKm;
        const dLat = (Math.cos(strikeRad) * along) / KM_PER_DEG_LAT;
        const dLon = (Math.sin(strikeRad) * along) / (KM_PER_DEG_LAT * cosLat);
        const distFromHypoKm = Math.abs(along);
        const edgeEnv = Math.sin(Math.PI * clamp(u, 0.02, 0.98));
        nodes.push({
          lat: epiLat + dLat,
          lon: epiLon + dLon,
          u,
          sKm: along,
          distFromHypoKm,
          igniteSec: distFromHypoKm / CRUST_VR,
          strikeRad,
          propAzimuthRad: along >= 0 ? strikeRad : strikeRad + Math.PI,
          slipM: maxSlipM * edgeEnv,
          slipNorm: clamp(edgeEnv, 0.1, 1.0)
        });
      }
    }

    const actualLengthKm = Math.max(
      1.5,
      Math.round(polylineTotalKm(nodes.map((n) => [n.lat, n.lon])) * 10) / 10
    );
    const maxIgniteSec = nodes.reduce((acc, n) => Math.max(acc, n.igniteSec), 0);
    const riseTimeSec = clamp(0.8 + (M - 4.0) * 1.15, 0.8, 6.5);
    const ruptureDurationSec = Math.round((maxIgniteSec + riseTimeSec) * 10) / 10;

    return {
      epiLat,
      epiLon,
      hypoLat,
      hypoLon,
      mag: M,
      depthKm: depth,
      faultId,
      faultName,
      snappedToFault: snapToFault,
      mechanism: mechanismCode,
      mechanismLabel: mech.label,
      mechanismShort: mech.shortLabel,
      dipDeg: mech.dipDeg,
      ruptureLengthKm: actualLengthKm,
      ruptureWidthKm: Math.round(ruptureWidthKm * 10) / 10,
      avgSlipM: Math.round(avgSlipM * 100) / 100,
      maxSlipM: Math.round(maxSlipM * 100) / 100,
      momentNm,
      energyJ,
      tntKt,
      ruptureVelocityKmS: CRUST_VR,
      ruptureDurationSec,
      riseTimeSec,
      nodes
    };
  }

  // =========================================================================
  // 5. KALİBRE TÜRKİYE/AVRUPA GMPE (PGA/PGV) + WORDEN (2012) GMICE (MMI)
  // =========================================================================
  function evaluateFaultGeometryAtSite(rupture, lat, lon) {
    const nodes = rupture.nodes;
    const epiDistKm = fastDistKm(rupture.hypoLat, rupture.hypoLon, lat, lon);
    const hypoDistKm = Math.hypot(epiDistKm, rupture.depthKm);

    let rJb = Infinity;
    let closestNode = nodes[0];
    let earliestS = hypoDistKm / CRUST_VS;
    let earliestSurf = hypoDistKm / CRUST_VSURF;
    let directivitySum = 0;
    let directivityW = 0;

    const cosSite = Math.cos(lat * DEG_TO_RAD);

    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i];
      const dx = (lon - nd.lon) * KM_PER_DEG_LAT * cosSite;
      const dy = (lat - nd.lat) * KM_PER_DEG_LAT;
      const dNode = Math.hypot(dx, dy);

      if (dNode < rJb) {
        rJb = dNode;
        closestNode = nd;
      }

      if (i < nodes.length - 1) {
        const nd2 = nodes[i + 1];
        const pr = projectPointToSegment(lat, lon, nd.lat, nd.lon, nd2.lat, nd2.lon);
        if (pr.distKm < rJb) {
          rJb = pr.distKm;
          closestNode = pr.t < 0.5 ? nd : nd2;
        }
      }

      const d3d = Math.hypot(dNode, rupture.depthKm * 0.72);
      const tSNode = nd.igniteSec + d3d / CRUST_VS;
      if (tSNode < earliestS) earliestS = tSNode;
      const tSurfNode = nd.igniteSec + d3d / CRUST_VSURF;
      if (tSurfNode < earliestSurf) earliestSurf = tSurfNode;

      if (dNode > 1.0 && nd.distFromHypoKm > 2.0) {
        const siteAz = Math.atan2(dx, dy);
        const align = Math.cos(siteAz - nd.propAzimuthRad);
        const w = nd.slipNorm / (dNode + 18.0);
        directivitySum += align * w;
        directivityW += w;
      }
    }

    const dirScore = directivityW > 0 ? clamp(directivitySum / directivityW, -1, 1) : 0;
    const dirScale = smoothstep(6.2, 7.6, rupture.mag) * (1 - smoothstep(45, 165, rJb));
    const dirFactorPga = 1.0 + dirScore * 0.14 * dirScale;
    const dirFactorPgv = 1.0 + dirScore * 0.28 * dirScale;

    const tP = hypoDistKm / CRUST_VP;
    const tS = Math.max(tP + 0.35, earliestS);
    const tSurf = Math.max(tS + 0.5, earliestSurf);

    return {
      rJb,
      epiDistKm,
      hypoDistKm,
      tP,
      tS,
      tSurf,
      spWarnSec: Math.max(0, tS - tP),
      dirScore,
      dirFactorPga,
      dirFactorPgv,
      closestNode
    };
  }

  /**
   * Worden vd. (2012) USGS ShakeMap GMICE denklemi (log10 uzayında doğrudan çalışır;
   * ampirik kalibrasyon üst sınırı olan 260 km üzerinde logR doygunlaşır).
   */
  function computeWordenMMIFromLogs(logPgaCmS2, logPgvCmS, logR, M) {
    const logRCap = logR > 2.415 ? 2.415 : logR;
    const mmiPga =
      logPgaCmS2 <= 1.57
        ? 1.78 + 1.55 * logPgaCmS2 - 0.91 + 1.02 * logRCap - 0.17 * M
        : -1.60 + 3.70 * logPgaCmS2 - 0.91 + 1.02 * logRCap - 0.17 * M;

    const mmiPgv =
      logPgvCmS <= 0.53
        ? 3.78 + 1.47 * logPgvCmS + 0.90 - 0.18 * M
        : 2.89 + 3.16 * logPgvCmS + 0.90 - 0.18 * M;

    return clamp(0.44 * mmiPga + 0.56 * mmiPgv, 1.0, 10.6);
  }

  /**
   * Akkar, Sandıkkaya & Bommer (2014) + Boore vd. (2014) Türkiye aktif kabuk GMPE:
   * 2023 Pazarcık/Elbistan, 1999 İzmit, 2020 İzmir/Sisam ve 1939 Erzincan AFAD kayıtlarına kalibre.
   */
  function computeGroundMotionAtSite(rupture, lat, lon, site) {
    const geom = evaluateFaultGeometryAtSite(rupture, lat, lon);
    const M = rupture.mag;
    const mech = MECHANISM_META[rupture.mechanism] || MECHANISM_META.SS_RL;

    const zTor = Math.max(0.5, rupture.depthKm - 0.45 * rupture.ruptureWidthKm * Math.sin(rupture.dipDeg * DEG_TO_RAD));
    const nearSat = 3.6 + 1.25 * Math.max(0, M - 5.0);
    const hEff = Math.hypot(zTor, nearSat);
    const rEff = Math.hypot(geom.rJb, hEff);
    const logR = Math.log10(Math.max(5.0, rEff));

    // Kırılma noktalı büyüklük ölçeklemesi (M_h = 6.75)
    const mDiff = M - 6.75;
    const fMagPga = mDiff <= 0
      ? 0.30 * mDiff - 0.032 * mDiff * mDiff
      : 0.19 * mDiff;
    const fMagPgv = mDiff <= 0
      ? 0.52 * mDiff - 0.028 * mDiff * mDiff
      : 0.38 * mDiff;

    // Büyüklüğe bağlı geometrik yayılım + Anadolu anelastik Q-sönümlemesi (150 km+ uzak saha Lg sönümü dahil)
    const geoSlopePga = -1.08 + 0.135 * clamp(M - 5.5, -1.5, 2.0);
    const geoSlopePgv = -0.96 + 0.125 * clamp(M - 5.5, -1.5, 2.0);
    const farExcess = Math.max(0, rEff - 150.0);
    const anelPgaTerm = 0.00215 * rEff + 0.00085 * farExcess;
    const anelPgvTerm = 0.00165 * rEff + 0.00065 * farExcess;

    const log10PgaRockCmS2 =
      3.40 + fMagPga + geoSlopePga * logR - anelPgaTerm + Math.log10(mech.pgaFactor * geom.dirFactorPga);
    const log10PgvRockCmS =
      2.20 + fMagPgv + geoSlopePgv * logR - anelPgvTerm + Math.log10(mech.pgvFactor * geom.dirFactorPgv);

    const pgaRockG = Math.exp(log10PgaRockCmS2 * Math.LN10) / 980.665;

    // Doğrusal Olmayan VS30 Zemin Büyütmesi (Sandıkkaya, Akkar & Bard 2013)
    const vs30 = clamp(site.vs30 || 480, 150, 1650);
    const vsRef = 760.0;
    const vsRatio = clamp(vs30 / vsRef, 0.197, 2.15);

    const linAmpPga = Math.pow(vsRatio, -0.45);
    const linAmpPgv = Math.pow(vsRatio, -0.64);
    const softFactor = clamp((vsRef - vs30) / (vsRef - 180), 0, 1);
    const nlPga = 1.0 / (1.0 + softFactor * 0.48 * Math.max(0, pgaRockG - 0.18));
    const nlPgv = 1.0 / (1.0 + softFactor * 0.16 * Math.max(0, pgaRockG - 0.28));

    const basinBoostPga = 1.0 + (site.basinWeight || 0) * 0.22;
    const basinBoostPgv = 1.0 + (site.basinWeight || 0) * 0.36;

    const siteAmpPga = clamp(linAmpPga * nlPga * basinBoostPga, 0.62, 2.55);
    const siteAmpPgv = clamp(linAmpPgv * nlPgv * basinBoostPgv, 0.58, 3.25);

    const log10PgaCmS2 = log10PgaRockCmS2 + Math.log10(siteAmpPga);
    const log10PgvCmS = log10PgvRockCmS + Math.log10(siteAmpPgv);

    const pgaCmS2 = clamp(Math.exp(log10PgaCmS2 * Math.LN10), 0.02, 1815);
    const pgaG = pgaCmS2 / 980.665;
    const pgvCmS = clamp(Math.exp(log10PgvCmS * Math.LN10), 0.004, 240.0);

    const mmi = computeWordenMMIFromLogs(Math.log10(pgaCmS2), Math.log10(pgvCmS), logR, M);

    // Sıvılaşma Potansiyeli (Gevşek doygun alüvyon VS30 <= 310 m/s, düşük eğim/havza, PGA >= 0.14g)
    const soilLiqSuscept =
      smoothstep(325, 195, vs30) *
      Math.max(1.0 - smoothstep(2.2, 6.2, site.slope || 0), (site.basinWeight || 0) * 0.92) *
      (1.0 - smoothstep(720, 1400, site.elev || 0) * 0.50);
    const shakingLiqDrive =
      smoothstep(0.13, 0.38, pgaG) * smoothstep(5.5, 7.0, M);
    const liqScore = clamp(soilLiqSuscept * shakingLiqDrive * 1.18, 0, 1);
    let liqLabel = "Yok / Kaya";
    if (liqScore >= 0.58) liqLabel = "Yüksek (Sıvılaşma)";
    else if (liqScore >= 0.28) liqLabel = "Orta";
    else if (liqScore >= 0.10 || soilLiqSuscept >= 0.38) liqLabel = "Düşük";

    const codaDurationSec = clamp(
      rupture.ruptureDurationSec * 0.72 +
        Math.sqrt(Math.max(4, geom.rJb)) * 0.55 +
        (1 - clamp((vs30 - 180) / 580, 0, 1)) * 18.0,
      6.0,
      95.0
    );

    return {
      rJbKm: Math.round(geom.rJb * 10) / 10,
      epiDistKm: Math.round(geom.epiDistKm),
      hypoDistKm: Math.round(geom.hypoDistKm),
      tP: Math.round(geom.tP * 10) / 10,
      tS: Math.round(geom.tS * 10) / 10,
      tSurf: Math.round(geom.tSurf * 10) / 10,
      spWarnSec: Math.round(geom.spWarnSec * 10) / 10,
      codaDurationSec: Math.round(codaDurationSec * 10) / 10,
      vs30: site.vs30,
      tbdyClass: site.tbdyClass,
      tbdyLabel: site.tbdyLabel,
      tbdyShort: site.tbdyShort,
      basinName: site.basinName || null,
      siteAmpPga: Math.round(siteAmpPga * 100) / 100,
      siteAmpPgv: Math.round(siteAmpPgv * 100) / 100,
      dirScore: Math.round(geom.dirScore * 100) / 100,
      pgaG: Math.round(pgaG * 1000) / 1000,
      pgaGal: Math.round(pgaCmS2),
      pgvCmS: Math.round(pgvCmS * 10) / 10,
      mmi: Math.round(mmi * 10) / 10,
      mmiText: mmiLabel(mmi),
      liqScore: Math.round(liqScore * 100) / 100,
      liqLabel,
      shakeNorm: clamp((mmi - 3.6) / 6.0, 0, 1)
    };
  }

  const MMI_ROMAN = ["I", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

  function mmiLabel(mmi) {
    const idx = clamp(Math.round(mmi), 1, 10);
    const roman = MMI_ROMAN[idx];
    if (idx >= 10) return `${roman} (Olağanüstü Yıkıcı)`;
    if (idx === 9) return `${roman} (Çok Şiddetli)`;
    if (idx === 8) return `${roman} (Şiddetli)`;
    if (idx === 7) return `${roman} (Çok Güçlü)`;
    if (idx === 6) return `${roman} (Güçlü)`;
    if (idx === 5) return `${roman} (Orta)`;
    if (idx === 4) return `${roman} (Hafif)`;
    if (idx >= 2) return `${roman} (Zayıf)`;
    return `${roman} (Hissedilmez)`;
  }

  function mmiToRgb(mmi) {
    const stops = [
      [2.5, [0.68, 0.85, 0.96]],
      [4.0, [0.46, 0.84, 0.88]],
      [5.0, [0.45, 0.88, 0.58]],
      [6.0, [0.96, 0.90, 0.28]],
      [7.0, [0.98, 0.66, 0.14]],
      [8.0, [0.95, 0.34, 0.14]],
      [9.0, [0.82, 0.10, 0.14]],
      [10.0, [0.54, 0.04, 0.12]]
    ];
    if (mmi <= stops[0][0]) return stops[0][1];
    for (let i = 0; i < stops.length - 1; i++) {
      const [v0, c0] = stops[i];
      const [v1, c1] = stops[i + 1];
      if (mmi <= v1) {
        const t = (mmi - v0) / (v1 - v0);
        return [
          c0[0] + (c1[0] - c0[0]) * t,
          c0[1] + (c1[1] - c0[1]) * t,
          c0[2] + (c1[2] - c0[2]) * t
        ];
      }
    }
    return stops[stops.length - 1][1];
  }

  function mmiBadgeColor(mmi) {
    if (mmi >= 8.5) return "#ef4444";
    if (mmi >= 7.0) return "#f97316";
    if (mmi >= 5.5) return "#f59e0b";
    if (mmi >= 4.0) return "#38bdf8";
    return "#94a3b8";
  }

  // =========================================================================
  // 6. OMORİ-UTSU & BÅTH YASASI ARTÇI DEPREM DİZİSİ ÜRETİCİSİ
  // =========================================================================
  function generateAftershocks(rupture) {
    if (rupture.mag < 5.0) return [];
    const list = [];
    const count = clamp(Math.round((rupture.mag - 4.6) * 7.5), 5, 24);
    const maxAfterMag = clamp(rupture.mag - 1.05, 3.6, 6.7);
    const nodes = rupture.nodes;

    let seed = Math.round(Math.abs(rupture.epiLat * 1000 + rupture.epiLon * 100 + rupture.mag * 97)) % 233280;
    const rand = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    for (let i = 0; i < count; i++) {
      const pickTip = rand() < 0.34;
      const idx = pickTip
        ? (rand() < 0.5 ? Math.min(nodes.length - 1, Math.floor(rand() * 3)) : Math.max(0, nodes.length - 1 - Math.floor(rand() * 3)))
        : Math.floor(rand() * nodes.length);
      const base = nodes[idx];

      const perpAngle = base.strikeRad + Math.PI * 0.5;
      const offsetKm = (rand() - 0.5) * (8 + rupture.ruptureWidthKm * 1.1);
      const alongJitterKm = (rand() - 0.5) * 14;
      const cosLat = Math.cos(base.lat * DEG_TO_RAD);

      const lat = base.lat + (Math.cos(perpAngle) * offsetKm + Math.cos(base.strikeRad) * alongJitterKm) / KM_PER_DEG_LAT;
      const lon = base.lon + (Math.sin(perpAngle) * offsetKm + Math.sin(base.strikeRad) * alongJitterKm) / (KM_PER_DEG_LAT * cosLat);

      const uMag = rand();
      const mag = i === 0
        ? Math.round(maxAfterMag * 10) / 10
        : Math.round(clamp(maxAfterMag - Math.pow(uMag, 0.58) * (maxAfterMag - 3.6), 3.6, maxAfterMag) * 10) / 10;

      const triggerSec = Math.round((rupture.ruptureDurationSec * 0.85 + 6.0 + Math.pow(i / count, 1.35) * 95.0) * 10) / 10;
      const depthKm = Math.round(clamp(rupture.depthKm + (rand() - 0.5) * 8, 5, 26));

      list.push({ id: i + 1, lat, lon, mag, depthKm, triggerSec });
    }
    list.sort((a, b) => a.triggerSec - b.triggerSec);
    return list;
  }

  // =========================================================================
  // 7. TAM DEPREM ETKİ ANALİZİ & 340x160 GPU SHAKEMAP VERİ ÜRETİCİSİ
  // =========================================================================
  function computeEarthquakeImpact(epiLat, epiLon, mag, depthKm, provinces, opts = {}) {
    const grid = opts.grid || null;
    const rupture = buildFiniteRupture(epiLat, epiLon, mag, depthKm, opts);

    const perCity = new Map();
    const affected = [];

    for (const pv of provinces || []) {
      const site = grid
        ? sampleTerrainSite(grid, pv.lat, pv.lon)
        : estimateSiteVs30(pv.lat, pv.lon, 2.2, pv.elev || 450);
      const gm = computeGroundMotionAtSite(rupture, pv.lat, pv.lon, site);

      const entry = {
        id: pv.id,
        name: pv.name,
        lat: pv.lat,
        lon: pv.lon,
        distKm: Math.round(gm.rJbKm),
        rJbKm: gm.rJbKm,
        epiDistKm: gm.epiDistKm,
        tP: gm.tP,
        tS: gm.tS,
        tSurf: gm.tSurf,
        spWarnSec: gm.spWarnSec,
        codaDurationSec: gm.codaDurationSec,
        vs30: gm.vs30,
        tbdyClass: gm.tbdyClass,
        tbdyLabel: gm.tbdyLabel,
        tbdyShort: gm.tbdyShort,
        basinName: gm.basinName,
        siteAmpPga: gm.siteAmpPga,
        siteAmpPgv: gm.siteAmpPgv,
        pgaG: gm.pgaG,
        pgaGal: gm.pgaGal,
        pgvCmS: gm.pgvCmS,
        mmi: gm.mmi,
        mmiText: gm.mmiText,
        liqScore: gm.liqScore,
        liqLabel: gm.liqLabel,
        shakeNorm: gm.shakeNorm
      };
      perCity.set(pv.id, entry);
      if (gm.mmi >= 4.0) affected.push(entry);
    }

    affected.sort((a, b) => b.mmi - a.mmi || b.pgaG - a.pgaG || a.rJbKm - b.rJbKm);
    const strongCount = affected.filter((c) => c.mmi >= 6.0).length;
    const aftershocks = generateAftershocks(rupture);

    // ZC zemininde MMI ~3.8 (hissedilme sınırı) mesafesini fay doğrultusuna dik olarak GMPE ile bul
    const refSite = { vs30: 420, slope: 2.0, elev: 500, basinWeight: 0, tbdyClass: "ZC", tbdyLabel: "Sıkı Zemin", tbdyShort: "Sıkı Zemin" };
    const midNd = rupture.nodes[rupture.nodes.length >> 1] || { lat: rupture.hypoLat, lon: rupture.hypoLon, strikeRad: Math.PI * 0.5 };
    const perpRad = midNd.strikeRad + Math.PI * 0.5;
    const cosMid = Math.cos(midNd.lat * DEG_TO_RAD);
    let feltRadiusKm = 45;
    for (let dKm = 25; dKm <= 380; dKm += 15) {
      const sLat = midNd.lat + (Math.cos(perpRad) * dKm) / KM_PER_DEG_LAT;
      const sLon = midNd.lon + (Math.sin(perpRad) * dKm) / (KM_PER_DEG_LAT * cosMid);
      const sample = computeGroundMotionAtSite(rupture, sLat, sLon, refSite);
      if (sample.mmi >= 3.85) feltRadiusKm = dKm + 15;
      else break;
    }
    feltRadiusKm = Math.round(clamp(feltRadiusKm, 40, 360));

    const maxCityMmi = affected.length ? affected[0].mmi : 3.0;
    const maxCityPga = affected.length ? affected[0].pgaG : 0.01;
    const tsunami = computeTsunamiModel(rupture, grid);

    return {
      lat: rupture.epiLat,
      lon: rupture.epiLon,
      hypoLat: rupture.hypoLat,
      hypoLon: rupture.hypoLon,
      mag: rupture.mag,
      depthKm: rupture.depthKm,
      energyJ: rupture.energyJ,
      tntKt: rupture.tntKt,
      ruptureKm: rupture.ruptureLengthKm,
      ruptureWidthKm: rupture.ruptureWidthKm,
      avgSlipM: rupture.avgSlipM,
      maxSlipM: rupture.maxSlipM,
      ruptureDurationSec: rupture.ruptureDurationSec,
      faultId: rupture.faultId,
      faultName: rupture.faultName,
      mechanism: rupture.mechanism,
      mechanismLabel: rupture.mechanismLabel,
      mechanismShort: rupture.mechanismShort,
      rupture,
      aftershocks,
      tsunami,
      feltRadiusKm,
      maxCityMmi,
      maxCityPga,
      strongCount,
      perCity,
      topAffected: affected.slice(0, 8),
      affectedCount: affected.length,
      focusStation: opts.focusStation || (affected[0] ? { name: affected[0].name, lat: affected[0].lat, lon: affected[0].lon } : null),
      note: opts.note || null
    };
  }

  /**
   * 340x160 grid için tek seferlik VS30 + zemin büyütme ön-hesaplama önbelleği (sıfır obje tahsisi, <15 ms).
   */
  function ensureVs30Cache(grid) {
    if (grid._siteCache && grid._siteCache.vs30.length === grid.rows * grid.cols) {
      return grid._siteCache;
    }
    const { rows, cols, lats, lons, elev, slope, mask } = grid;
    const n = rows * cols;
    const vs30 = new Float32Array(n);
    const vsNorm = new Float32Array(n);
    const linPga = new Float32Array(n);
    const linPgv = new Float32Array(n);
    const softF = new Float32Array(n);
    const soilLiq = new Float32Array(n);
    const invLn10 = 1.0 / Math.LN10;
    const nBasins = ALLUVIAL_BASINS.length;

    for (let r = 0; r < rows; r++) {
      const lat = lats[r];
      const cosLat = Math.cos(lat * DEG_TO_RAD);
      const kmPerLon = KM_PER_DEG_LAT * cosLat;
      const maskRow = mask[r];
      const slopeRow = slope[r];
      const elevRow = elev[r];

      // Bu satıra etki edebilecek havzaları ön-filtrele
      const activeBasins = [];
      for (let b = 0; b < nBasins; b++) {
        if (Math.abs(lat - ALLUVIAL_BASINS[b].lat) <= 0.78) activeBasins.push(ALLUVIAL_BASINS[b]);
      }

      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (maskRow[c] === 0) {
          vs30[idx] = 760;
          vsNorm[idx] = 0.55;
          linPga[idx] = 1.0;
          linPgv[idx] = 1.0;
          softF[idx] = 0.0;
          soilLiq[idx] = 0.0;
          continue;
        }
        const lon = lons[c];
        const sl = slopeRow[c] > 0 ? slopeRow[c] : 0;
        const el = elevRow[c] > 0 ? elevRow[c] : 0;
        const grad = Math.tan(sl * DEG_TO_RAD) * 1.25;
        const logGrad = Math.log(grad > 0.006 ? grad : 0.006) * invLn10;
        let v = Math.exp((3.04 + 0.255 * logGrad) * Math.LN10);

        if (el < 80 && sl < 0.7) {
          v -= (1 - sl / 0.7) * (1 - el / 80) * 35;
        } else if (el > 900) {
          const addE = ((el - 900) / 1800) * 160;
          v += addE < 200 ? addE : 200;
        }
        if (sl > 16.0) {
          const addS = (sl - 16.0) * 26.0;
          v += addS < 480 ? addS : 480;
        }

        let bw = 0;
        for (let k = 0; k < activeBasins.length; k++) {
          const b = activeBasins[k];
          if (Math.abs(lon - b.lon) > 0.98) continue;
          const dx = (lon - b.lon) * kmPerLon;
          const dy = (lat - b.lat) * KM_PER_DEG_LAT;
          const d2 = dx * dx + dy * dy;
          const maxR = b.radiusKm * 1.65;
          if (d2 < maxR * maxR) {
            const sig = b.radiusKm * 0.75;
            const w = Math.exp(-0.5 * d2 / (sig * sig)) * (1 - smoothstep(8.5, 19.0, sl));
            if (w > 0.08) {
              v = v * (1 - w * 0.84) + b.targetVs30 * (w * 0.84);
              if (w > bw) bw = w;
            }
          }
        }

        v = clamp(v, 150, 1650);
        const vr = clamp(v / 760.0, 0.197, 2.15);
        vs30[idx] = v;
        vsNorm[idx] = clamp((v - 150) / 1350, 0, 1);
        linPga[idx] = Math.pow(vr, -0.45) * (1.0 + bw * 0.22);
        linPgv[idx] = Math.pow(vr, -0.64) * (1.0 + bw * 0.36);
        softF[idx] = clamp((760.0 - v) / 580.0, 0, 1);
        const slFade = 1.0 - smoothstep(2.2, 6.2, sl);
        const bwLiq = bw * 0.92;
        soilLiq[idx] =
          smoothstep(325, 195, v) *
          (slFade > bwLiq ? slFade : bwLiq) *
          (1.0 - smoothstep(720, 1400, el) * 0.50);
      }
    }
    grid._siteCache = { vs30, vsNorm, linPga, linPgv, softF, soilLiq };
    return grid._siteCache;
  }

  /**
   * 340x160 GPU WebGL vertex attribute (vec4 aSeismic) tamponunu hızla (<25 ms) doldurur:
   *  x: mmi (0..10.6)
   *  y: tS_arrival_sec (S-dalgası varış saniyesi)
   *  z: vs30_norm (0=yumuşak alüvyon, 1=sert kaya)
   *  w: liqScore (0..1 sıvılaşma riski)
   */
  function buildShakeMapAttributeArray(grid, rupture, outArr) {
    const { rows, cols, lats, lons, mask } = grid;
    const n = rows * cols;
    const arr = outArr && outArr.length === n * 4 ? outArr : new Float32Array(n * 4);
    const sc = ensureVs30Cache(grid);

    const nodes = rupture.nodes;
    const step = nodes.length > 13 ? 2 : 1;
    const subIdx = [];
    for (let k = 0; k < nodes.length; k += step) subIdx.push(k);
    if (subIdx[subIdx.length - 1] !== nodes.length - 1) subIdx.push(nodes.length - 1);
    const mNodes = subIdx.length;

    const nLat = new Float64Array(mNodes);
    const nLon = new Float64Array(mNodes);
    const nIgn = new Float64Array(mNodes);
    const nSlip = new Float64Array(mNodes);
    const nAzCos = new Float64Array(mNodes);
    const nAzSin = new Float64Array(mNodes);

    let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
    for (let j = 0; j < mNodes; j++) {
      const nd = nodes[subIdx[j]];
      nLat[j] = nd.lat;
      nLon[j] = nd.lon;
      nIgn[j] = nd.igniteSec;
      nSlip[j] = nd.slipNorm;
      nAzCos[j] = Math.cos(nd.propAzimuthRad);
      nAzSin[j] = Math.sin(nd.propAzimuthRad);
      if (nd.lat < minLat) minLat = nd.lat;
      if (nd.lat > maxLat) maxLat = nd.lat;
      if (nd.lon < minLon) minLon = nd.lon;
      if (nd.lon > maxLon) maxLon = nd.lon;
    }

    const M = rupture.mag;
    const mech = MECHANISM_META[rupture.mechanism] || MECHANISM_META.SS_RL;
    const logMechPga = Math.log10(mech.pgaFactor);
    const logMechPgv = Math.log10(mech.pgvFactor);
    const zTor = Math.max(0.5, rupture.depthKm - 0.45 * rupture.ruptureWidthKm * Math.sin(rupture.dipDeg * DEG_TO_RAD));
    const nearSat = 3.6 + 1.25 * Math.max(0, M - 5.0);
    const hEff2 = zTor * zTor + nearSat * nearSat;
    const depthScale2 = (rupture.depthKm * 0.72) ** 2;
    const invVs = 1.0 / CRUST_VS;
    const invLn10 = 1.0 / Math.LN10;

    const mDiff = M - 6.75;
    const basePga = 3.40 + (mDiff <= 0 ? 0.30 * mDiff - 0.032 * mDiff * mDiff : 0.19 * mDiff) + logMechPga;
    const basePgv = 2.20 + (mDiff <= 0 ? 0.52 * mDiff - 0.028 * mDiff * mDiff : 0.38 * mDiff) + logMechPgv;
    const geoSlopePga = -1.08 + 0.135 * clamp(M - 5.5, -1.5, 2.0);
    const geoSlopePgv = -0.96 + 0.125 * clamp(M - 5.5, -1.5, 2.0);
    const dirMagScale = smoothstep(6.2, 7.6, M);
    const liqMagDrive = smoothstep(5.5, 7.0, M);
    const midNode = mNodes >> 1;
    const lastNode = mNodes - 1;
    const hypoLat = rupture.hypoLat;
    const hypoLon = rupture.hypoLon;
    const depth2 = rupture.depthKm * rupture.depthKm;

    // 1. Aşama: 2x2 seyreltilmiş ızgarada (170x80) fay mesafesi, kaya yer hareketi ve S varışı (4x hızlı!)
    const cRows = ((rows - 1) >> 1) + 2;
    const cCols = ((cols - 1) >> 1) + 2;
    const cSize = cRows * cCols;
    const cLogPgaRock = new Float32Array(cSize);
    const cLogPgvRock = new Float32Array(cSize);
    const cLogR = new Float32Array(cSize);
    const cTS = new Float32Array(cSize);

    for (let cr = 0; cr < cRows; cr++) {
      const r = cr * 2 < rows ? cr * 2 : rows - 1;
      const lat = lats[r];
      const kmPerLon = KM_PER_DEG_LAT * Math.cos(lat * DEG_TO_RAD);
      const isFarLat = lat < minLat - 4.2 || lat > maxLat + 4.2;

      for (let cc = 0; cc < cCols; cc++) {
        const c = cc * 2 < cols ? cc * 2 : cols - 1;
        const lon = lons[c];
        const ci = cr * cCols + cc;

        let rJb2 = 1e12;
        let earliestS = 1e9;
        let dirSum = 0;
        let dirW = 0;

        if (isFarLat || lon < minLon - 4.8 || lon > maxLon + 4.8) {
          for (let s = 0; s < 3; s++) {
            const j = s === 0 ? 0 : s === 1 ? midNode : lastNode;
            const dx = (lon - nLon[j]) * kmPerLon;
            const dy = (lat - nLat[j]) * KM_PER_DEG_LAT;
            const d2 = dx * dx + dy * dy;
            if (d2 < rJb2) rJb2 = d2;
            const ts = nIgn[j] + Math.sqrt(d2 + depthScale2) * invVs;
            if (ts < earliestS) earliestS = ts;
          }
        } else {
          for (let j = 0; j < mNodes; j++) {
            const dx = (lon - nLon[j]) * kmPerLon;
            const dy = (lat - nLat[j]) * KM_PER_DEG_LAT;
            const d2 = dx * dx + dy * dy;
            if (d2 < rJb2) rJb2 = d2;
            const ts = nIgn[j] + Math.sqrt(d2 + depthScale2) * invVs;
            if (ts < earliestS) earliestS = ts;
            if (dirMagScale > 0.01 && d2 > 1.0) {
              const d = Math.sqrt(d2);
              const align = (dy * nAzCos[j] + dx * nAzSin[j]) / d;
              const w = nSlip[j] / (d + 18.0);
              dirSum += align * w;
              dirW += w;
            }
          }
        }

        const rJb = Math.sqrt(rJb2);
        const rEff = Math.sqrt(rJb2 + hEff2);
        const logR = Math.log(rEff > 5.0 ? rEff : 5.0) * invLn10;
        let logDirPga = 0;
        let logDirPgv = 0;
        if (dirW > 0) {
          const dirScore = clamp(dirSum / dirW, -1, 1);
          const dirScale = dirMagScale * (1 - smoothstep(45, 165, rJb));
          logDirPga = Math.log(1.0 + dirScore * 0.14 * dirScale) * invLn10;
          logDirPgv = Math.log(1.0 + dirScore * 0.28 * dirScale) * invLn10;
        }
        const farExcess = rEff > 150.0 ? rEff - 150.0 : 0.0;
        cLogPgaRock[ci] = basePga + geoSlopePga * logR - (0.00215 * rEff + 0.00085 * farExcess) + logDirPga;
        cLogPgvRock[ci] = basePgv + geoSlopePgv * logR - (0.00165 * rEff + 0.00065 * farExcess) + logDirPgv;
        cLogR[ci] = logR;
        cTS[ci] = earliestS;
      }
    }

    // 2. Aşama: Tam 340x160 çözünürlükte her hücrenin kendi VS30 / havza büyütmesi ve sıvılaşmasıyla MMI hesabı
    for (let r = 0; r < rows; r++) {
      const cr0 = r >> 1;
      const cr1 = cr0 + 1 < cRows ? cr0 + 1 : cr0;
      const fr = (r & 1) * 0.5;
      const rowOff0 = cr0 * cCols;
      const rowOff1 = cr1 * cCols;
      const maskRow = mask[r];
      const lat = lats[r];
      const kmPerLon = KM_PER_DEG_LAT * Math.cos(lat * DEG_TO_RAD);

      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const p4 = idx * 4;

        if (maskRow[c] === 0) {
          const dxS = (lons[c] - hypoLon) * kmPerLon;
          const dyS = (lat - hypoLat) * KM_PER_DEG_LAT;
          arr[p4 + 0] = 0.0;
          arr[p4 + 1] = Math.sqrt(dxS * dxS + dyS * dyS + depth2) * invVs;
          arr[p4 + 2] = 0.55;
          arr[p4 + 3] = 0.0;
          continue;
        }

        const cc0 = c >> 1;
        const cc1 = cc0 + 1 < cCols ? cc0 + 1 : cc0;
        const fc = (c & 1) * 0.5;

        const i00 = rowOff0 + cc0;
        const i01 = rowOff0 + cc1;
        const i10 = rowOff1 + cc0;
        const i11 = rowOff1 + cc1;

        const w00 = (1 - fr) * (1 - fc);
        const w01 = (1 - fr) * fc;
        const w10 = fr * (1 - fc);
        const w11 = fr * fc;

        const logPgaRock = cLogPgaRock[i00] * w00 + cLogPgaRock[i01] * w01 + cLogPgaRock[i10] * w10 + cLogPgaRock[i11] * w11;
        const logPgvRock = cLogPgvRock[i00] * w00 + cLogPgvRock[i01] * w01 + cLogPgvRock[i10] * w10 + cLogPgvRock[i11] * w11;
        const logR = cLogR[i00] * w00 + cLogR[i01] * w01 + cLogR[i10] * w10 + cLogR[i11] * w11;
        const earliestS = cTS[i00] * w00 + cTS[i01] * w01 + cTS[i10] * w10 + cTS[i11] * w11;

        const pgaRockG = Math.exp(logPgaRock * Math.LN10) * 0.0010197;
        const sf = sc.softF[idx];
        const nlPga = pgaRockG > 0.18 ? 1.0 / (1.0 + sf * 0.48 * (pgaRockG - 0.18)) : 1.0;
        const nlPgv = pgaRockG > 0.28 ? 1.0 / (1.0 + sf * 0.16 * (pgaRockG - 0.28)) : 1.0;
        const ampPga = clamp(sc.linPga[idx] * nlPga, 0.62, 2.55);
        const ampPgv = clamp(sc.linPgv[idx] * nlPgv, 0.58, 3.25);

        const logPga = clamp(logPgaRock + Math.log(ampPga) * invLn10, -1.70, 3.26);
        const logPgv = clamp(logPgvRock + Math.log(ampPgv) * invLn10, -2.40, 2.38);
        const mmi = computeWordenMMIFromLogs(logPga, logPgv, logR, M);

        let liqScore = 0;
        const slq = sc.soilLiq[idx];
        if (slq > 0.02 && liqMagDrive > 0.01 && logPga > 2.08) {
          const pgaG = Math.exp(logPga * Math.LN10) * 0.0010197;
          liqScore = clamp(slq * smoothstep(0.13, 0.38, pgaG) * liqMagDrive * 1.18, 0, 1);
        }

        arr[p4 + 0] = mmi;
        arr[p4 + 1] = earliestS;
        arr[p4 + 2] = sc.vsNorm[idx];
        arr[p4 + 3] = liqScore;
      }
    }
    return arr;
  }

  // =========================================================================
  // 8. 3 BİLEŞENLİ (Z / K-G / D-B) SENTETİK SİSMOGRAM ÜRETİCİSİ
  // =========================================================================
  /**
   * Verilen istasyon yer hareketi bilgisi (gm) ve zaman t (sn) için
   * gerçekçi 3 bileşenli ivme (g) değerlerini hesaplar:
   * - Z (Düşey): P-dalgasında belirgin yüksek frekanslı ilk vuruş, S-dalgasında yatayın ~0.62'si
   * - K-G (NS) & D-B (EW): P-dalgasında düşük, S-dalgasında en yüksek makaslama pikleri,
   *   ardından yumuşak havzalarda uzun süren Love/Rayleigh yüzey dalgası kodası
   */
  function sampleSeismogram(gm, rupture, tSec) {
    if (!gm || !rupture || tSec < 0) return { z: 0, ns: 0, ew: 0 };

    const tP = gm.tP;
    const tS = gm.tS;
    const tSurf = gm.tSurf;
    const pga = gm.pgaG;
    const coda = Math.max(8, gm.codaDurationSec || 22);
    const soft = clamp((760 - (gm.vs30 || 450)) / 580, 0, 1);
    const durR = Math.max(2.5, rupture.ruptureDurationSec * 0.55);

    // Çok hafif arka plan mikrosismik gürültü
    const bg = 0.004 * pga;
    let z = bg * Math.sin(tSec * 19.3) * Math.cos(tSec * 7.1);
    let ns = bg * Math.sin(tSec * 14.7 + 1.1);
    let ew = bg * Math.cos(tSec * 16.2 + 2.3);

    // 1) P-dalgası paketi (yüksek frekans, düşeyde daha baskın)
    if (tSec >= tP) {
      const dtP = tSec - tP;
      const pEnv = Math.min(1, dtP / 0.6) * Math.exp(-dtP / (3.2 + durR * 0.35));
      const pAmp = pga * (0.24 + 0.08 * (1 - soft));
      const pOscZ = Math.sin(dtP * 28.0) * 0.65 + Math.sin(dtP * 43.0 + 0.7) * 0.35;
      const pOscH = Math.sin(dtP * 24.0 + 1.3) * 0.6 + Math.cos(dtP * 37.0) * 0.4;
      z += pAmp * pEnv * pOscZ;
      ns += pAmp * 0.48 * pEnv * pOscH;
      ew += pAmp * 0.45 * pEnv * Math.sin(dtP * 26.0 + 2.4);
    }

    // 2) S-dalgası paketi (ana makaslama enerjisi, çoklu kırık paketleri + ileri yönlülük darbesi)
    if (tSec >= tS) {
      const dtS = tSec - tS;
      const rise = Math.min(1, dtS / Math.max(0.7, 1.2 + durR * 0.12));
      const plateau = Math.exp(-Math.max(0, dtS - durR * 0.42) / (3.8 + durR * 0.38));
      // Büyük kırılmalarda ikinci/üçüncü asperite darbesi (Pazarcık/İzmit gibi)
      const multiPulse = rupture.mag >= 7.0
        ? 0.72 + 0.34 * Math.exp(-Math.pow((dtS - durR * 0.48) / (durR * 0.22), 2))
        : 1.0;
      const sEnv = rise * plateau * multiPulse;

      const f1 = 14.5 - soft * 4.8; // Yumuşak zeminde daha düşük baskın frekans
      const f2 = 23.0 - soft * 6.5;
      const wNS = Math.sin(dtS * f1) * 0.58 + Math.sin(dtS * f2 + 0.9) * 0.28 + Math.cos(dtS * (f1 * 0.52)) * 0.18;
      const wEW = Math.cos(dtS * (f1 * 1.06) + 0.6) * 0.56 + Math.sin(dtS * (f2 * 0.94) + 2.1) * 0.30 + Math.sin(dtS * (f1 * 0.48) + 1.2) * 0.18;
      const wZ = Math.sin(dtS * (f2 * 1.15) + 0.4) * 0.62 + Math.cos(dtS * (f1 * 1.45)) * 0.38;

      ns += pga * 0.96 * sEnv * wNS;
      ew += pga * 0.92 * sEnv * wEW;
      z += pga * 0.56 * sEnv * wZ;
    }

    // 3) Yüzey dalgaları (Love & Rayleigh) ve havza kodası (düşük frekans, uzun sönüm)
    if (tSec >= tSurf) {
      const dtL = tSec - tSurf;
      const lEnv = Math.min(1, dtL / 2.2) * Math.exp(-dtL / (coda * 0.42));
      const lAmp = pga * (0.28 + soft * 0.32);
      const lf = 5.4 - soft * 1.8;
      ns += lAmp * lEnv * (Math.sin(dtL * lf + 0.3) * 0.72 + Math.sin(dtL * (lf * 1.65) + 1.8) * 0.28);
      ew += lAmp * lEnv * (Math.cos(dtL * (lf * 0.93) + 1.1) * 0.72 + Math.sin(dtL * (lf * 1.52)) * 0.28);
      z += lAmp * 0.45 * lEnv * Math.sin(dtL * (lf * 1.12) + 2.2);
    }

    return { z, ns, ew };
  }

  // =========================================================================
  // 9. GERÇEK COĞRAFİ ÇOK-MAHALLELİ, ÇOK-DETAYLI (MULTI-LOD) 3D ŞEHİR MOTORU
  //    + CANLI ARCGIS UYDU GÖRÜNTÜSÜNDEN PİKSEL TABANLI 3D BİNA ÇIKARICI
  // =========================================================================
  const CITY_SIGNATURES = {
    34: { style: "istanbul",   scale: 1.48, accent: [0.96, 0.76, 0.34], base: [0.68, 0.77, 0.86], roof: [0.76, 0.38, 0.26] },
    6:  { style: "ankara",     scale: 1.38, accent: [0.94, 0.82, 0.56], base: [0.80, 0.75, 0.66], roof: [0.72, 0.36, 0.25] },
    35: { style: "izmir",      scale: 1.32, accent: [0.32, 0.84, 0.78], base: [0.80, 0.84, 0.88], roof: [0.78, 0.40, 0.26] },
    42: { style: "konya",      scale: 1.20, accent: [0.12, 0.78, 0.58], base: [0.84, 0.78, 0.66], roof: [0.70, 0.42, 0.28] },
    7:  { style: "coastal",    scale: 1.22, accent: [0.96, 0.68, 0.24], base: [0.88, 0.84, 0.76], roof: [0.80, 0.40, 0.26] },
    1:  { style: "adana",      scale: 1.22, accent: [0.95, 0.66, 0.28], base: [0.82, 0.76, 0.68], roof: [0.76, 0.42, 0.28] },
    16: { style: "ottoman",    scale: 1.24, accent: [0.16, 0.76, 0.54], base: [0.76, 0.80, 0.78], roof: [0.74, 0.37, 0.25] },
    27: { style: "citadel",    scale: 1.18, accent: [0.88, 0.64, 0.36], base: [0.84, 0.76, 0.64], roof: [0.72, 0.44, 0.30] },
    63: { style: "citadel",    scale: 1.14, accent: [0.90, 0.70, 0.40], base: [0.86, 0.78, 0.64], roof: [0.76, 0.56, 0.38] },
    21: { style: "diyarbakir", scale: 1.16, accent: [0.76, 0.56, 0.42], base: [0.54, 0.56, 0.60], roof: [0.64, 0.46, 0.34] },
    47: { style: "terrace",    scale: 1.08, accent: [0.92, 0.74, 0.46], base: [0.86, 0.76, 0.60], roof: [0.82, 0.68, 0.48] },
    61: { style: "blacksea",   scale: 1.14, accent: [0.22, 0.82, 0.56], base: [0.70, 0.78, 0.80], roof: [0.68, 0.34, 0.24] },
    53: { style: "blacksea",   scale: 1.06, accent: [0.16, 0.84, 0.50], base: [0.66, 0.76, 0.72], roof: [0.66, 0.34, 0.24] },
    55: { style: "coastal",    scale: 1.16, accent: [0.34, 0.76, 0.88], base: [0.74, 0.80, 0.86], roof: [0.72, 0.36, 0.26] },
    25: { style: "highland",   scale: 1.16, accent: [0.56, 0.78, 0.94], base: [0.76, 0.78, 0.84], roof: [0.62, 0.36, 0.28] },
    65: { style: "highland",   scale: 1.12, accent: [0.44, 0.80, 0.92], base: [0.78, 0.80, 0.82], roof: [0.66, 0.38, 0.28] },
    38: { style: "seljuk",     scale: 1.18, accent: [0.92, 0.70, 0.34], base: [0.80, 0.76, 0.70], roof: [0.72, 0.38, 0.26] },
    50: { style: "cappadocia", scale: 1.06, accent: [0.94, 0.76, 0.48], base: [0.88, 0.78, 0.64], roof: [0.82, 0.64, 0.44] },
    17: { style: "canakkale",  scale: 1.12, accent: [0.94, 0.78, 0.42], base: [0.80, 0.82, 0.86], roof: [0.76, 0.38, 0.26] },
    22: { style: "ottoman",    scale: 1.10, accent: [0.28, 0.82, 0.66], base: [0.84, 0.80, 0.74], roof: [0.74, 0.38, 0.26] },
    41: { style: "metropolis", scale: 1.18, accent: [0.46, 0.78, 0.92], base: [0.70, 0.78, 0.86], roof: [0.70, 0.36, 0.26] },
    26: { style: "metropolis", scale: 1.14, accent: [0.36, 0.82, 0.72], base: [0.80, 0.82, 0.84], roof: [0.74, 0.38, 0.26] },
    33: { style: "coastal",    scale: 1.16, accent: [0.96, 0.72, 0.28], base: [0.84, 0.82, 0.76], roof: [0.78, 0.42, 0.28] },
    48: { style: "coastal",    scale: 1.10, accent: [0.28, 0.82, 0.84], base: [0.92, 0.90, 0.86], roof: [0.82, 0.42, 0.28] },
    31: { style: "citadel",    scale: 1.12, accent: [0.92, 0.64, 0.32], base: [0.84, 0.78, 0.68], roof: [0.76, 0.40, 0.26] },
    58: { style: "seljuk",     scale: 1.10, accent: [0.86, 0.72, 0.44], base: [0.80, 0.76, 0.72], roof: [0.70, 0.38, 0.26] },
    44: { style: "seljuk",     scale: 1.10, accent: [0.96, 0.68, 0.26], base: [0.82, 0.76, 0.68], roof: [0.72, 0.38, 0.26] }
  };

  const REGION_STYLES = {
    "Marmara":           { style: "urban",    accent: [0.44, 0.80, 0.94], base: [0.74, 0.80, 0.86], roof: [0.74, 0.38, 0.26] },
    "Ege":               { style: "coastal",  accent: [0.32, 0.84, 0.78], base: [0.88, 0.86, 0.82], roof: [0.80, 0.42, 0.26] },
    "Akdeniz":           { style: "coastal",  accent: [0.96, 0.70, 0.26], base: [0.88, 0.83, 0.74], roof: [0.80, 0.42, 0.26] },
    "İç Anadolu":        { style: "seljuk",   accent: [0.92, 0.74, 0.36], base: [0.82, 0.77, 0.68], roof: [0.72, 0.40, 0.28] },
    "Karadeniz":         { style: "blacksea", accent: [0.18, 0.82, 0.56], base: [0.68, 0.76, 0.76], roof: [0.68, 0.34, 0.24] },
    "Doğu Anadolu":      { style: "highland", accent: [0.58, 0.80, 0.94], base: [0.76, 0.79, 0.84], roof: [0.64, 0.36, 0.28] },
    "Güneydoğu Anadolu": { style: "citadel",  accent: [0.92, 0.64, 0.32], base: [0.86, 0.76, 0.62], roof: [0.76, 0.54, 0.36] }
  };

  // Gerçek uydu görüntüsü ve kentsel yayılım haritalarına göre Türkiye büyükşehir ilçe kümeleri:
  // [lat, lon, kind ("cbd"|"historic"|"mid"|"suburb"), radiusDeg, count, maxH]
  const CITY_DISTRICTS = {
    34: [ // İstanbul: Boğaz iki yaka, Tarihi Yarımada, Levent/Maslak, Ataşehir/Kadıköy, Batı & Doğu koridorları
      [41.008, 28.976, "historic", 0.032, 16, 0.036], // Sultanahmet / Fatih
      [41.028, 28.974, "historic", 0.026, 12, 0.042], // Beyoğlu / Galata
      [41.080, 29.012, "cbd",      0.034, 18, 0.095], // Levent / Maslak Gökdelenler
      [40.992, 29.095, "cbd",      0.036, 16, 0.082], // Ataşehir / Kadıköy Finans
      [41.032, 29.026, "mid",      0.028, 12, 0.044], // Üsküdar / Beşiktaş
      [40.988, 28.868, "mid",      0.042, 15, 0.048], // Bakırköy / Bahçelievler
      [41.046, 28.768, "mid",      0.046, 14, 0.050], // Başakşehir / Küçükçekmece
      [40.926, 29.155, "mid",      0.038, 12, 0.045], // Maltepe / Kartal
      [40.884, 29.245, "suburb",   0.035, 10, 0.036]  // Pendik / Tuzla
    ],
    6: [ // Ankara: Kızılay/Ulus, Anıtkabir, Çankaya/Atakule, Söğütözü CBD, Keçiören, Batıkent, Çayyolu, Mamak
      [39.936, 32.854, "historic", 0.030, 14, 0.044], // Ulus / Kızılay
      [39.910, 32.806, "cbd",      0.030, 15, 0.078], // Söğütözü / Çukurambar
      [39.888, 32.858, "cbd",      0.030, 13, 0.064], // Çankaya / Atakule
      [39.982, 32.860, "mid",      0.036, 12, 0.044], // Keçiören
      [39.966, 32.732, "mid",      0.040, 12, 0.046], // Yenimahalle / Batıkent
      [39.888, 32.692, "mid",      0.036, 11, 0.048], // Çayyolu / Ümitköy
      [39.928, 32.922, "suburb",   0.032,  9, 0.036]  // Mamak
    ],
    35: [ // İzmir: Gerçek Körfez atnalı yayılımı (Bayraklı CBD, Konak/Alsancak, Karşıyaka, Bornova, Buca, Narlıdere)
      [38.454, 27.176, "cbd",      0.024, 14, 0.078], // Bayraklı Gökdelenler
      [38.424, 27.136, "historic", 0.026, 13, 0.042], // Konak / Alsancak
      [38.462, 27.106, "mid",      0.030, 13, 0.046], // Karşıyaka / Bostanlı
      [38.462, 27.220, "mid",      0.030, 11, 0.044], // Bornova
      [38.384, 27.176, "mid",      0.032, 11, 0.042], // Buca
      [38.356, 27.135, "suburb",   0.028,  9, 0.036]  // Karabağlar / Gaziemir
    ],
    16: [ // Bursa: Uludağ kuzey etekleri boyunca doğu-batı şeridi
      [40.186, 29.062, "historic", 0.028, 13, 0.042], // Osmangazi / Ulu Cami
      [40.214, 28.948, "cbd",      0.036, 14, 0.056], // Nilüfer
      [40.186, 29.126, "mid",      0.028, 11, 0.040], // Yıldırım
      [40.228, 28.868, "suburb",   0.026,  8, 0.034]  // Görükle / Özlüce
    ],
    7: [ // Antalya: Akdeniz falez hilali (Kaleiçi, Konyaaltı, Lara, Kepez)
      [36.886, 30.706, "historic", 0.024, 12, 0.040], // Kaleiçi / Muratpaşa
      [36.882, 30.638, "mid",      0.028, 12, 0.048], // Konyaaltı
      [36.858, 30.788, "mid",      0.030, 12, 0.048], // Lara
      [36.932, 30.714, "suburb",   0.034, 10, 0.036]  // Kepez
    ],
    1: [ // Adana: Seyhan & Çukurova
      [36.994, 35.324, "historic", 0.026, 12, 0.044],
      [37.042, 35.292, "cbd",      0.034, 13, 0.060], // Çukurova / Baraj Gölü güneyi
      [36.998, 35.374, "mid",      0.030, 10, 0.040]  // Yüreğir
    ],
    42: [ // Konya: Düz ova üzerinde ışınsal Selçuklu-Meram-Karatay yayılımı
      [37.872, 32.494, "historic", 0.028, 12, 0.040], // Mevlana / Karatay
      [37.926, 32.492, "cbd",      0.040, 14, 0.058], // Selçuklu
      [37.848, 32.438, "mid",      0.032, 10, 0.038]  // Meram
    ],
    27: [ // Gaziantep
      [37.066, 37.382, "historic", 0.026, 12, 0.042], // Kale / Şahinbey
      [37.092, 37.362, "cbd",      0.032, 12, 0.056], // Şehitkamil / İbrahimli
      [37.038, 37.368, "mid",      0.028,  9, 0.038]
    ],
    38: [ // Kayseri: Erciyes'in kuzey ovası
      [38.724, 35.486, "historic", 0.028, 12, 0.044], // Melikgazi
      [38.752, 35.442, "mid",      0.032, 11, 0.048], // Kocasinan
      [38.692, 35.556, "mid",      0.024,  9, 0.046]  // Talas
    ],
    33: [ // Mersin: Akdeniz kıyı koridoru
      [36.800, 34.632, "cbd",      0.024, 12, 0.062], // Yenişehir / Mertim
      [36.764, 34.558, "mid",      0.028, 11, 0.048], // Mezitli
      [36.826, 34.678, "mid",      0.026,  9, 0.040]  // Akdeniz / Toroslar
    ],
    26: [ // Eskişehir: Porsuk vadisi
      [39.776, 30.520, "historic", 0.024, 11, 0.042], // Odunpazarı
      [39.792, 30.486, "mid",      0.030, 12, 0.048]  // Tepebaşı
    ],
    55: [ // Samsun: Kıyı hilali
      [41.286, 36.332, "historic", 0.022, 10, 0.042], // İlkadım
      [41.334, 36.272, "mid",      0.026, 11, 0.048], // Atakum
      [41.268, 36.368, "suburb",   0.022,  8, 0.036]  // Canik
    ],
    61: [ // Trabzon: Dar Karadeniz kıyı şeridi
      [41.004, 39.724, "historic", 0.020, 11, 0.042], // Ortahisar
      [41.018, 39.616, "mid",      0.022,  8, 0.038], // Akçaabat
      [40.972, 39.832, "suburb",   0.020,  8, 0.038]  // Yomra
    ],
    21: [ // Diyarbakır: Suriçi + Kayapınar
      [37.912, 40.236, "historic", 0.022, 11, 0.038], // Sur
      [37.934, 40.172, "cbd",      0.030, 12, 0.052]  // Kayapınar
    ],
    63: [ // Şanlıurfa
      [37.158, 38.792, "historic", 0.026, 11, 0.040],
      [37.196, 38.806, "mid",      0.028, 10, 0.044]  // Karaköprü
    ],
    25: [ // Erzurum
      [39.904, 41.272, "historic", 0.026, 11, 0.042], // Yakutiye
      [39.882, 41.248, "mid",      0.026, 10, 0.046]  // Palandöken
    ],
    65: [ // Van: Van Gölü doğu kıyısı
      [38.498, 43.382, "historic", 0.026, 11, 0.040], // İpekyolu
      [38.442, 43.306, "suburb",   0.024,  8, 0.036]  // Edremit
    ],
    41: [ // Kocaeli / İzmit Körfezi
      [40.768, 29.936, "cbd",      0.028, 12, 0.052], // İzmit
      [40.798, 29.436, "mid",      0.030, 11, 0.048], // Gebze
      [40.722, 29.908, "suburb",   0.022,  8, 0.036]  // Gölcük / Başiskele
    ],
    54: [ // Sakarya
      [40.774, 30.400, "mid",      0.028, 11, 0.040], // Adapazarı
      [40.764, 30.348, "mid",      0.024,  9, 0.042]  // Serdivan
    ],
    31: [ // Hatay: Antakya + İskenderun
      [36.204, 36.160, "historic", 0.024, 11, 0.040], // Antakya
      [36.586, 36.170, "mid",      0.024,  9, 0.044]  // İskenderun
    ],
    20: [ // Denizli
      [37.776, 29.088, "mid",      0.030, 12, 0.046],
      [37.762, 29.044, "suburb",   0.024,  9, 0.040]
    ],
    44: [ // Malatya
      [38.354, 38.308, "mid",      0.030, 11, 0.044],
      [38.328, 38.258, "suburb",   0.024,  8, 0.038]
    ],
    46: [ // Kahramanmaraş
      [37.580, 36.936, "mid",      0.028, 11, 0.044],
      [37.594, 36.876, "suburb",   0.024,  8, 0.038]
    ],
    17: [ // Çanakkale
      [40.152, 26.412, "historic", 0.022, 10, 0.040],
      [40.118, 26.404, "suburb",   0.020,  7, 0.034]
    ],
    22: [ // Edirne
      [41.676, 26.558, "historic", 0.024, 11, 0.040],
      [41.662, 26.594, "suburb",   0.020,  7, 0.034]
    ]
  };

  function mulberry32(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createCityMeshCollector() {
    const localPos = [];
    const centers = [];
    const normals = [];
    const colors = [];
    const tectonics = [];
    const cityInfos = [];

    function pushBox(ctx, ox, oy, oz, sx, sy, sz, rgb, tierCode) {
      const hx = sx * 0.5;
      const hz = sz * 0.5;
      const y0 = oy;
      const y1 = oy + sy;
      const x0 = ox - hx, x1 = ox + hx;
      const z0 = oz - hz, z1 = oz + hz;
      const hNorm = clamp((y1 + 0.01) / 0.16, 0.08, 1.5);

      const faces = [
        { n: [0, 1, 0],  shade: 1.06, v: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]] },
        { n: [0, 0, 1],  shade: 0.96, v: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
        { n: [0, 0, -1], shade: 0.84, v: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] },
        { n: [1, 0, 0],  shade: 0.92, v: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] },
        { n: [-1, 0, 0], shade: 0.86, v: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]] }
      ];
      const tris = [0, 1, 2, 0, 2, 3];
      for (const f of faces) {
        const cr = clamp(rgb[0] * f.shade, 0, 1);
        const cg = clamp(rgb[1] * f.shade, 0, 1);
        const cb = clamp(rgb[2] * f.shade, 0, 1);
        for (let k = 0; k < 6; k++) {
          const p = f.v[tris[k]];
          const vh = p[1] > oy + 0.001 ? hNorm : 0.0;
          localPos.push(p[0], p[1], p[2]);
          centers.push(ctx.cx, ctx.cy, ctx.cz);
          normals.push(f.n[0], f.n[1], f.n[2]);
          colors.push(cr, cg, cb);
          tectonics.push(ctx.tec[0], ctx.tec[1], ctx.tec[2], ctx.tec[3]);
          cityInfos.push(ctx.lat, ctx.lon, vh, tierCode);
        }
      }
    }

    function pushPyramidCap(ctx, ox, oy, oz, sx, sy, sz, rgb, tierCode) {
      const hx = sx * 0.5;
      const hz = sz * 0.5;
      const apex = [ox, oy + sy, oz];
      const c0 = [ox - hx, oy, oz + hz];
      const c1 = [ox + hx, oy, oz + hz];
      const c2 = [ox + hx, oy, oz - hz];
      const c3 = [ox - hx, oy, oz - hz];
      const hTop = clamp((oy + sy) / 0.16, 0.18, 1.6);
      const hBot = clamp(oy / 0.16, 0.08, 1.3);
      const sides = [
        [c0, c1, apex, [0, 0.58, 0.81]],
        [c1, c2, apex, [0.81, 0.58, 0]],
        [c2, c3, apex, [0, 0.58, -0.81]],
        [c3, c0, apex, [-0.81, 0.58, 0]]
      ];
      for (const [a, b, tip, n] of sides) {
        const pts = [[a, hBot], [b, hBot], [tip, hTop]];
        for (const [p, vh] of pts) {
          localPos.push(p[0], p[1], p[2]);
          centers.push(ctx.cx, ctx.cy, ctx.cz);
          normals.push(n[0], n[1], n[2]);
          colors.push(rgb[0], rgb[1], rgb[2]);
          tectonics.push(ctx.tec[0], ctx.tec[1], ctx.tec[2], ctx.tec[3]);
          cityInfos.push(ctx.lat, ctx.lon, vh, tierCode);
        }
      }
    }

    // Kubbeli Osmanlı/Selçuklu camii + ince minareler (Ayasofya, Sultanahmet, Selimiye, Mevlana, Ulu Cami)
    function pushMosqueLandmark(ctx, ox, oz, sc, wallCol, domeCol, minarets = 4) {
      const dip = -0.014;
      const bodyH = 0.026 * sc;
      pushBox(ctx, ox, dip, oz, 0.036 * sc, bodyH - dip, 0.036 * sc, wallCol, 0.55);
      pushBox(ctx, ox, bodyH, oz, 0.024 * sc, 0.011 * sc, 0.024 * sc, domeCol, 0.55);
      pushPyramidCap(ctx, ox, bodyH + 0.011 * sc, oz, 0.024 * sc, 0.015 * sc, 0.024 * sc, domeCol, 0.55);
      const mOff = 0.020 * sc;
      const mPos = minarets === 4
        ? [[-mOff, -mOff], [mOff, -mOff], [-mOff, mOff], [mOff, mOff]]
        : [[-mOff, -mOff * 0.5], [mOff, mOff * 0.5]];
      for (const [mx, mz] of mPos) {
        pushBox(ctx, ox + mx, dip, oz + mz, 0.0045 * sc, 0.068 * sc - dip, 0.0045 * sc, wallCol, 0.55);
        pushPyramidCap(ctx, ox + mx, 0.068 * sc, oz + mz, 0.0055 * sc, 0.014 * sc, 0.0055 * sc, domeCol, 0.55);
      }
    }

    // Asma Köprü (15 Temmuz Boğaziçi Köprüsü & 1915 Çanakkale Köprüsü)
    function pushSuspensionBridge(ctx, spanW, deckH, pylonH, pylonCol, deckCol, alongX = true) {
      const dip = -0.016;
      const halfSpan = spanW * 0.5;
      const pOff = halfSpan * 0.54;
      if (alongX) {
        pushBox(ctx, 0, deckH, 0, spanW, 0.0045, 0.0085, deckCol, 0.55);
        for (const sx of [-pOff, pOff]) {
          pushBox(ctx, sx, dip, -0.005, 0.0045, pylonH - dip, 0.004, pylonCol, 0.55);
          pushBox(ctx, sx, dip,  0.005, 0.0045, pylonH - dip, 0.004, pylonCol, 0.55);
          pushBox(ctx, sx, pylonH * 0.86, 0, 0.0045, 0.0035, 0.013, pylonCol, 0.55);
        }
        // Parabolik ana taşıyıcı kablo segmentleri
        for (let i = -3; i <= 3; i++) {
          const u = i / 3.5;
          const cx = u * pOff;
          const cy = deckH + 0.006 + (pylonH - deckH - 0.008) * (u * u);
          pushBox(ctx, cx, cy, 0, (pOff * 2) / 6.5, 0.0022, 0.0095, [0.92, 0.94, 0.98], 0.55);
        }
      } else {
        pushBox(ctx, 0, deckH, 0, 0.0085, 0.0045, spanW, deckCol, 0.55);
        for (const sz of [-pOff, pOff]) {
          pushBox(ctx, -0.005, dip, sz, 0.004, pylonH - dip, 0.0045, pylonCol, 0.55);
          pushBox(ctx,  0.005, dip, sz, 0.004, pylonH - dip, 0.0045, pylonCol, 0.55);
          pushBox(ctx, 0, pylonH * 0.86, sz, 0.013, 0.0035, 0.0045, pylonCol, 0.55);
        }
      }
    }

    return {
      localPos, centers, normals, colors, tectonics, cityInfos,
      pushBox, pushPyramidCap, pushMosqueLandmark, pushSuspensionBridge,
      vertexCount: () => localPos.length / 3
    };
  }

  function isGridLandBuildable(grid, lat, lon, maxSlopeDeg = 15.0) {
    if (!grid || !grid.mask) return true;
    const dLat = grid.lats[1] - grid.lats[0];
    const dLon = grid.lons[1] - grid.lons[0];
    const r = Math.round((lat - grid.lats[0]) / dLat);
    const c = Math.round((lon - grid.lons[0]) / dLon);
    if (r < 0 || r >= grid.rows || c < 0 || c >= grid.cols) return false;
    if (grid.mask[r][c] !== 1) return false;
    if (grid.lake && grid.lake[r] && grid.lake[r][c] === 1) return false;
    if (grid.slope && grid.slope[r] && grid.slope[r][c] > maxSlopeDeg) return false;
    return true;
  }

  function buildCityBlocksMesh(provinces, sampleBaseElevNorm, lonToX, latToZ, grid = null) {
    const col = createCityMeshCollector();
    const cityRanges = [];

    function makeCtx(lat, lon, elevFallback) {
      const cx = lonToX(lon);
      const cz = latToZ(lat);
      const cy = Math.max(0.001, sampleBaseElevNorm(lat, lon));
      const elevM = elevFallback != null ? elevFallback : (cy / 0.088) * 1000.0;
      const tec = computeTectonicWeights(lat, lon, elevM);
      return { cx, cy, cz, tec, lat, lon };
    }

    for (const pv of provinces || []) {
      const startVert = col.vertexCount();
      const sig = CITY_SIGNATURES[pv.id];
      const reg = REGION_STYLES[pv.region] || REGION_STYLES["İç Anadolu"];
      const style = sig ? sig.style : reg.style;
      const s = (sig ? sig.scale : 0.88 + ((pv.id * 17) % 10) * 0.018) * 1.05;
      const baseCol = sig ? sig.base : reg.base;
      const accentCol = sig ? sig.accent : reg.accent;
      const roofCol = sig?.roof || reg.roof || [0.74, 0.38, 0.26];
      const glassCol = [0.46, 0.68, 0.84];
      const darkBase = [baseCol[0] * 0.64, baseCol[1] * 0.66, baseCol[2] * 0.70];
      const rand = mulberry32(pv.id * 7919 + 1337);

      // 1) LOD-0 UZAK GÖRÜNÜM KÜME İŞARETİ (Yakınlaşınca yumuşakça geri çekilir, yerini gerçek binalara bırakır)
      const c0 = makeCtx(pv.lat, pv.lon, pv.elev || 500);
      const macroDip = -0.016;
      const plinthH = 0.008 * s;
      col.pushBox(c0, 0, macroDip, 0, 0.056 * s, plinthH - macroDip, 0.056 * s, darkBase, 0.15);
      col.pushBox(c0, -0.011 * s, plinthH, -0.006 * s, 0.018 * s, 0.052 * s, 0.018 * s, baseCol, 0.15);
      col.pushBox(c0,  0.013 * s, plinthH,  0.008 * s, 0.016 * s, 0.036 * s, 0.016 * s, accentCol, 0.15);

      // 2) SİMGESEL GERÇEK MİMARİ ANITLAR (Hem uzaktan hem yakından net görünür — tier = 0.55)
      if (style === "istanbul") {
        // Sultanahmet / Ayasofya kubbe & 4 minare
        col.pushMosqueLandmark(makeCtx(41.008, 28.978, 35), 0, 0, 1.05, [0.90, 0.84, 0.72], [0.68, 0.74, 0.80], 4);
        // Galata Kulesi (Beyoğlu)
        const galCtx = makeCtx(41.026, 28.974, 55);
        col.pushBox(galCtx, 0, -0.014, 0, 0.011, 0.064, 0.011, [0.84, 0.78, 0.66], 0.55);
        col.pushPyramidCap(galCtx, 0, 0.050, 0, 0.013, 0.022, 0.013, [0.46, 0.50, 0.56], 0.55);
        // 15 Temmuz Şehitler Köprüsü (Boğaziçi Asma Köprüsü)
        const brCtx = makeCtx(41.045, 29.034, 8);
        col.pushSuspensionBridge(brCtx, 0.068, 0.016, 0.048, [0.92, 0.94, 0.98], [0.46, 0.52, 0.60], true);
      } else if (style === "ankara") {
        // Anıtkabir (Rasattepe)
        const anitCtx = makeCtx(39.925, 32.837, 905);
        col.pushBox(anitCtx, 0, -0.016, 0, 0.044, 0.026, 0.030, [0.86, 0.80, 0.66], 0.55);
        col.pushBox(anitCtx, 0, 0.010, 0, 0.034, 0.020, 0.020, [0.94, 0.86, 0.68], 0.55);
        col.pushBox(anitCtx, 0, 0.030, 0, 0.038, 0.007, 0.024, [0.98, 0.94, 0.80], 0.55);
        // Atakule (Çankaya)
        const ataCtx = makeCtx(39.886, 32.856, 1040);
        col.pushBox(ataCtx, 0, -0.014, 0, 0.008, 0.082, 0.008, [0.88, 0.88, 0.90], 0.55);
        col.pushBox(ataCtx, 0, 0.060, 0, 0.018, 0.010, 0.018, [0.36, 0.78, 0.88], 0.55);
        col.pushPyramidCap(ataCtx, 0, 0.070, 0, 0.012, 0.018, 0.012, [0.96, 0.78, 0.32], 0.55);
      } else if (style === "izmir") {
        // Konak Saat Kulesi
        const konCtx = makeCtx(38.419, 27.129, 10);
        col.pushBox(konCtx, 0, -0.012, 0, 0.010, 0.056, 0.010, [0.92, 0.86, 0.74], 0.55);
        col.pushPyramidCap(konCtx, 0, 0.044, 0, 0.012, 0.016, 0.012, accentCol, 0.55);
        // Bayraklı Folkart İkiz Kuleler
        const bayCtx = makeCtx(38.455, 27.176, 15);
        col.pushBox(bayCtx, -0.011, -0.012, 0, 0.013, 0.096, 0.013, glassCol, 0.55);
        col.pushBox(bayCtx,  0.011, -0.012, 0.004, 0.013, 0.096, 0.013, glassCol, 0.55);
      } else if (style === "konya") {
        // Mevlana Türbesi (Kubbe-i Hadra turkuaz kubbe)
        col.pushMosqueLandmark(makeCtx(37.871, 32.505, 1020), 0, 0, 1.0, [0.88, 0.82, 0.70], [0.10, 0.76, 0.62], 2);
      } else if (style === "ottoman") {
        col.pushMosqueLandmark(c0, 0, 0, 0.96, [0.88, 0.84, 0.76], accentCol, pv.id === 22 ? 4 : 2);
      } else if (style === "adana") {
        col.pushMosqueLandmark(makeCtx(36.991, 35.334, 24), 0, 0, 0.98, [0.92, 0.86, 0.74], [0.76, 0.80, 0.84], 4);
      } else if (style === "canakkale") {
        // 1915 Çanakkale Asma Köprüsü (Lapseki - Gelibolu)
        const ckBr = makeCtx(40.340, 26.638, 6);
        col.pushSuspensionBridge(ckBr, 0.072, 0.018, 0.056, [0.88, 0.24, 0.24], [0.54, 0.58, 0.64], true);
        // Şehitler Abidesi (Gelibolu)
        const abCtx = makeCtx(40.050, 26.218, 45);
        for (const [lx, lz] of [[-0.009, -0.009], [0.009, -0.009], [-0.009, 0.009], [0.009, 0.009]]) {
          col.pushBox(abCtx, lx, -0.012, lz, 0.006, 0.056, 0.006, [0.86, 0.84, 0.80], 0.55);
        }
        col.pushBox(abCtx, 0, 0.044, 0, 0.028, 0.009, 0.028, accentCol, 0.55);
      } else if (style === "diyarbakir") {
        // Bazalt Sur Kalesi
        col.pushBox(c0, 0, -0.014, 0, 0.044, 0.022, 0.040, [0.36, 0.38, 0.42], 0.55);
        col.pushBox(c0, 0, 0.008, 0, 0.024, 0.024, 0.022, accentCol, 0.55);
      } else if (style === "highland") {
        // Çifte Minareli Medrese silueti
        col.pushBox(c0, 0, -0.014, 0, 0.032, 0.028, 0.026, baseCol, 0.55);
        col.pushBox(c0, -0.010, 0.014, 0, 0.007, 0.038, 0.007, accentCol, 0.55);
        col.pushBox(c0,  0.010, 0.014, 0, 0.007, 0.038, 0.007, accentCol, 0.55);
      } else if (style === "cappadocia") {
        // Peri Bacaları & Kaya Kalesi
        col.pushBox(c0, 0, -0.014, 0, 0.015, 0.050, 0.015, baseCol, 0.55);
        col.pushPyramidCap(c0, 0, 0.036, 0, 0.020, 0.024, 0.020, accentCol, 0.55);
        col.pushBox(c0, -0.018, -0.014, 0.012, 0.012, 0.036, 0.012, baseCol, 0.55);
        col.pushPyramidCap(c0, -0.018, 0.022, 0.012, 0.016, 0.018, 0.016, accentCol, 0.55);
      } else {
        // Şehir merkezi simgesel kule/kubbe
        col.pushBox(c0, 0, -0.014, 0, 0.022 * s, 0.038 * s, 0.022 * s, baseCol, 0.55);
        col.pushPyramidCap(c0, 0, 0.024 * s, 0, 0.022 * s, 0.016 * s, 0.022 * s, accentCol, 0.55);
      }

      // 3) LOD-1 GERÇEK COĞRAFİ MAHALLE & İLÇE YAYILIMI (Yakınlaştıkça topoğrafyadan yükselir!)
      const districts = CITY_DISTRICTS[pv.id];
      const clusterList = districts || [
        [pv.lat, pv.lon, "historic", 0.022, 8, 0.034],
        [pv.lat + 0.012, pv.lon + 0.016, "mid", 0.026, 7, 0.030],
        [pv.lat - 0.010, pv.lon - 0.016, "suburb", 0.026, 6, 0.024]
      ];

      for (const [dLat, dLon, kind, radDeg, count, maxH] of clusterList) {
        let placed = 0;
        let tries = 0;
        while (placed < count && tries < count * 4) {
          tries++;
          const ang = rand() * Math.PI * 2;
          const rFrac = Math.pow(rand(), 0.68);
          const bLat = dLat + Math.sin(ang) * radDeg * rFrac * 0.85;
          const bLon = dLon + Math.cos(ang) * radDeg * rFrac * 1.15;
          if (grid && !isGridLandBuildable(grid, bLat, bLon, 15.0)) continue;

          const bCtx = makeCtx(bLat, bLon, null);
          const coreFactor = 1.0 - rFrac * 0.55;
          const h = maxH * (0.38 + rand() * 0.62) * coreFactor;
          const w = (kind === "cbd" ? 0.0085 : kind === "suburb" ? 0.0125 : 0.0105) * (0.72 + rand() * 0.65);
          const d = w * (0.70 + rand() * 0.60);
          const dip = -0.012;
          const shade = 0.86 + rand() * 0.24;

          if (kind === "cbd") {
            const cRgb = [clamp(glassCol[0] * shade, 0, 1), clamp(glassCol[1] * shade, 0, 1), clamp(glassCol[2] * shade, 0, 1)];
            col.pushBox(bCtx, 0, dip, 0, w, h - dip, d, cRgb, 1.2);
            // Modern kademeli gökdelen üst çekirdeği
            if (h > 0.048 && rand() > 0.35) {
              col.pushBox(bCtx, 0, h, 0, w * 0.64, h * 0.24, d * 0.64, [clamp(cRgb[0] * 1.12, 0, 1), clamp(cRgb[1] * 1.12, 0, 1), clamp(cRgb[2] * 1.14, 0, 1)], 1.2);
            }
          } else if (kind === "historic") {
            const wRgb = [clamp(baseCol[0] * shade, 0, 1), clamp(baseCol[1] * shade, 0, 1), clamp(baseCol[2] * shade, 0, 1)];
            col.pushBox(bCtx, 0, dip, 0, w, h - dip, d, wRgb, 3.2);
            if (rand() > 0.25) {
              const rRgb = [clamp(roofCol[0] * shade, 0, 1), clamp(roofCol[1] * shade, 0, 1), clamp(roofCol[2] * shade, 0, 1)];
              col.pushPyramidCap(bCtx, 0, h, 0, w * 1.04, Math.min(0.011, w * 0.55), d * 1.04, rRgb, 3.2);
            }
          } else {
            const wRgb = [clamp(baseCol[0] * shade * 1.02, 0, 1), clamp(baseCol[1] * shade * 1.02, 0, 1), clamp(baseCol[2] * shade * 1.02, 0, 1)];
            col.pushBox(bCtx, 0, dip, 0, w, h - dip, d, wRgb, 2.2);
            if (rand() > 0.30) {
              const rRgb = [clamp(roofCol[0] * shade, 0, 1), clamp(roofCol[1] * shade, 0, 1), clamp(roofCol[2] * shade, 0, 1)];
              col.pushPyramidCap(bCtx, 0, h, 0, w * 1.02, Math.min(0.009, w * 0.48), d * 1.02, rRgb, 2.2);
            }
          }
          placed++;
        }
      }

      const endVert = col.vertexCount();
      cityRanges.push({ id: pv.id, startVert, count: endVert - startVert });
    }

    return {
      localPos: new Float32Array(col.localPos),
      centers: new Float32Array(col.centers),
      normals: new Float32Array(col.normals),
      colors: new Float32Array(col.colors),
      tectonics: new Float32Array(col.tectonics),
      cityInfos: new Float32Array(col.cityInfos),
      cityRanges,
      vertexCount: col.vertexCount()
    };
  }

  /**
   * Canlı ArcGIS World Imagery uydu görüntüsünü (512x512 canvas) piksel düzeyinde analiz ederek
   * deniz, göl, orman ve çıplak dağları ayıklar; yalnızca gerçek yapılaşmış kentsel dokunun
   * üzerine yüzlerce detaylı LOD-2 3D bina yerleştirir.
   */
  function buildSatelliteCityMesh(canvas, bounds, grid, sampleBaseElevNorm, lonToX, latToZ, centerProv) {
    const [lonW, lonE, latS, latN] = bounds;
    const w = canvas.width;
    const h = canvas.height;
    let imgData;
    try {
      const ctx2d = canvas.getContext("2d", { willReadFrequently: true });
      imgData = ctx2d.getImageData(0, 0, w, h).data;
    } catch (_) {
      return null;
    }

    const col = createCityMeshCollector();
    const gridN = 46;
    const pad = 0.10; // Dış yumuşatma çerçevesinden uzak dur
    const candidates = [];

    for (let gy = 0; gy < gridN; gy++) {
      const v = pad + (gy / (gridN - 1)) * (1 - 2 * pad);
      const lat = latN - v * (latN - latS);
      const py0 = Math.floor(v * h);
      for (let gx = 0; gx < gridN; gx++) {
        const u = pad + (gx / (gridN - 1)) * (1 - 2 * pad);
        const lon = lonW + u * (lonE - lonW);
        const px0 = Math.floor(u * w);

        // Yumuşak dairesel uydu yaması içinde kal
        const ru = (u - 0.5) * 2.0;
        const rv = (v - 0.5) * 2.0;
        const rDist = Math.hypot(ru, rv);
        if (rDist > 0.84) continue;

        if (grid && !isGridLandBuildable(grid, lat, lon, 16.0)) continue;

        // 7x7 uydu penceresinden ortalama RGB, bitki indeksi (ExG), su maskesi ve çatı/sokak kontrastı (texVar)
        let sumR = 0, sumG = 0, sumB = 0, sumL = 0, sumL2 = 0, nPx = 0;
        let warmRoofPx = 0, brightPx = 0;
        for (let dy = -3; dy <= 3; dy++) {
          const py = clamp(py0 + dy, 0, h - 1);
          for (let dx = -3; dx <= 3; dx++) {
            const px = clamp(px0 + dx, 0, w - 1);
            const idx = (py * w + px) * 4;
            const r = imgData[idx];
            const g = imgData[idx + 1];
            const b = imgData[idx + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            sumR += r; sumG += g; sumB += b;
            sumL += lum; sumL2 += lum * lum;
            if (r > g + 10 && r > b + 16 && lum > 68 && lum < 210) warmRoofPx++;
            if (lum > 145 && Math.abs(r - b) < 28) brightPx++;
            nPx++;
          }
        }
        const mR = sumR / nPx;
        const mG = sumG / nPx;
        const mB = sumB / nPx;
        const mL = sumL / nPx;
        const lStd = Math.sqrt(Math.max(0, sumL2 / nPx - mL * mL));

        // 1) Su reddi (Boğaz, Körfez, deniz, göl, nehir)
        if (mL < 62 && mB >= mR - 6) continue;
        if (mB > mR + 12 && mB > mG + 6 && mL < 130) continue;

        // 2) Bitki örtüsü / orman / tarım parseli reddi (ExG)
        const exG = mG - 0.5 * (mR + mB);
        if (exG > 6.5) continue;
        if (mG > mR + 5 && mG > mB + 6) continue;

        // 3) Kentsel çatı/sokak dokusu skoru (yüksek yerel kontrast + yapısal yansıma)
        const roofFrac = warmRoofPx / nPx;
        const brightFrac = brightPx / nPx;
        const urbanScore = lStd * 0.82 + roofFrac * 42.0 + brightFrac * 26.0 + (mL > 85 && mL < 225 ? 8.0 : 0.0) - Math.max(0, exG) * 3.0;
        const minStd = roofFrac >= 0.16 ? 9.5 : 13.5;
        if (urbanScore < 24.0 || lStd < minStd) continue;

        candidates.push({
          lat, lon, u, v, rDist,
          mR, mG, mB, mL, lStd, roofFrac, brightFrac, urbanScore
        });
      }
    }

    // En yüksek kentsel güven skoruna sahip ilk 720 gerçek yapı hücresini seç
    candidates.sort((a, b) => b.urbanScore - a.urbanScore);
    const selected = candidates.slice(0, 720);
    const seedBase = (centerProv?.id || 34) * 9973 + Math.round(lonW * 100);
    const rand = mulberry32(seedBase);
    const cellW = ((lonE - lonW) * (1 - 2 * pad)) / gridN;

    for (let i = 0; i < selected.length; i++) {
      const it = selected[i];
      const jitterLat = (rand() - 0.5) * cellW * 0.45;
      const jitterLon = (rand() - 0.5) * cellW * 0.45;
      const bLat = it.lat + jitterLat;
      const bLon = it.lon + jitterLon;
      const cx = lonToX(bLon);
      const cz = latToZ(bLat);
      const cy = Math.max(0.001, sampleBaseElevNorm(bLat, bLon));
      const elevM = (cy / 0.088) * 1000.0;
      const tec = computeTectonicWeights(bLat, bLon, elevM);
      const bCtx = { cx, cy, cz, tec, lat: bLat, lon: bLon };

      const densityNorm = clamp((it.urbanScore - 24) / 42, 0, 1);
      const centerBoost = 1.0 - it.rDist * 0.45;
      const isGlassCbd = it.brightFrac > 0.28 && it.roofFrac < 0.14 && densityNorm > 0.45 && it.rDist < 0.55;
      const isTerracotta = it.roofFrac >= 0.14 || (it.mR > it.mG + 7 && it.mR > it.mB + 10);

      const bw = clamp(cellW * 0.56 * (0.72 + rand() * 0.58), 0.0042, 0.0115);
      const bd = bw * (0.68 + rand() * 0.62);
      const dip = -0.010;

      if (isGlassCbd) {
        const bh = (0.022 + densityNorm * 0.048 * centerBoost) * (0.75 + rand() * 0.55);
        const tint = 0.85 + rand() * 0.25;
        const gCol = [clamp(0.46 * tint, 0, 1), clamp(0.68 * tint, 0, 1), clamp(0.84 * tint, 0, 1)];
        col.pushBox(bCtx, 0, dip, 0, bw * 0.88, bh - dip, bd * 0.88, gCol, 4.2);
        if (bh > 0.042 && rand() > 0.4) {
          col.pushBox(bCtx, 0, bh, 0, bw * 0.56, bh * 0.22, bd * 0.56, [clamp(gCol[0] * 1.12, 0, 1), clamp(gCol[1] * 1.12, 0, 1), clamp(gCol[2] * 1.15, 0, 1)], 4.2);
        }
      } else if (isTerracotta) {
        const bh = (0.011 + densityNorm * 0.022 * centerBoost) * (0.72 + rand() * 0.56);
        const wallR = clamp((it.mR / 255) * 0.35 + 0.58, 0.62, 0.90);
        const wallG = clamp((it.mG / 255) * 0.35 + 0.54, 0.58, 0.86);
        const wallB = clamp((it.mB / 255) * 0.35 + 0.48, 0.50, 0.80);
        col.pushBox(bCtx, 0, dip, 0, bw, bh - dip, bd, [wallR, wallG, wallB], 5.2);
        const rR = clamp((it.mR / 255) * 0.45 + 0.46, 0.64, 0.88);
        const rG = clamp((it.mG / 255) * 0.35 + 0.20, 0.30, 0.48);
        const rB = clamp((it.mB / 255) * 0.30 + 0.14, 0.20, 0.34);
        col.pushPyramidCap(bCtx, 0, bh, 0, bw * 1.03, Math.min(0.0065, bw * 0.45), bd * 1.03, [rR, rG, rB], 5.2);
      } else {
        const bh = (0.012 + densityNorm * 0.028 * centerBoost) * (0.70 + rand() * 0.55);
        const lMix = clamp((it.mL / 255) * 0.42 + 0.46, 0.56, 0.90);
        col.pushBox(bCtx, 0, dip, 0, bw * 1.05, bh - dip, bd * 1.05, [lMix, lMix * 0.99, lMix * 0.97], 6.2);
      }
    }

    return {
      localPos: new Float32Array(col.localPos),
      centers: new Float32Array(col.centers),
      normals: new Float32Array(col.normals),
      colors: new Float32Array(col.colors),
      tectonics: new Float32Array(col.tectonics),
      cityInfos: new Float32Array(col.cityInfos),
      vertexCount: col.vertexCount(),
      buildingCount: selected.length
    };
  }

  // =========================================================================
  // 10. TBDY 2018 / HAZUS LOGNORMAL YAPI KIRILGANLIK (FRAGILITY) EĞRİLERİ
  // =========================================================================
  const BUILDING_ERAS = {
    pre1999: {
      id: "pre1999",
      label: "1999 Öncesi Betonarme",
      shortLabel: "1999 Öncesi",
      medians: [0.10, 0.19, 0.34, 0.56], // Hafif, Orta, Ağır, Göçme (g)
      beta: 0.62
    },
    code2007: {
      id: "code2007",
      label: "2007 DBYBHY Yönetmeliği",
      shortLabel: "2007 DBYBHY",
      medians: [0.16, 0.30, 0.52, 0.84],
      beta: 0.60
    },
    tbdy2018: {
      id: "tbdy2018",
      label: "TBDY 2018 Modern Sünek",
      shortLabel: "TBDY 2018",
      medians: [0.24, 0.44, 0.76, 1.22],
      beta: 0.58
    },
    isolated: {
      id: "isolated",
      label: "Sismik İzolatörlü Yapı",
      shortLabel: "Sismik İzolatörlü",
      medians: [0.48, 0.85, 1.45, 2.25],
      beta: 0.55
    }
  };

  function erfApprox(x) {
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    const t = 1.0 / (1.0 + 0.3275911 * ax);
    const y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
    return sign * y;
  }

  function normalCdf(z) {
    return 0.5 * (1.0 + erfApprox(z / Math.SQRT2));
  }

  /**
   * İstasyon PGA (g) ve yerel VS30 zemin sınıfına göre yapı yönetmeliği çağlarına özel
   * HAZUS/TBDY 2018 lognormal hasar olasılık dağılımı (toplamı %100).
   */
  function computeBuildingFragility(pgaG, mmi = 5.0, vs30 = 420, codeEra = "tbdy2018") {
    const era = BUILDING_ERAS[codeEra] || BUILDING_ERAS.tbdy2018;
    const rawPga = Math.max(0.001, Number(pgaG) || 0.001);
    // Yumuşak alüvyon havzalarda uzun periyot rezonans talebi yapıya ek yük bindirir
    const soilBoost = 1.0 + clamp((420 - (Number(vs30) || 420)) / 1450, 0, 0.24);
    const effPga = rawPga * soilBoost;

    const exceed = era.medians.map((med) =>
      normalCdf(Math.log(effPga / med) / era.beta)
    );

    const rawProbs = [
      Math.max(0, 1 - exceed[0]),              // Hasarsız
      Math.max(0, exceed[0] - exceed[1]),      // Hafif
      Math.max(0, exceed[1] - exceed[2]),      // Orta
      Math.max(0, exceed[2] - exceed[3]),      // Ağır
      Math.max(0, exceed[3])                   // Göçme
    ];

    const sum = rawProbs.reduce((a, b) => a + b, 0) || 1;
    const pct = rawProbs.map((v) => Math.round((v / sum) * 100));
    const diff = 100 - pct.reduce((a, b) => a + b, 0);
    if (diff !== 0) {
      let maxIdx = 0;
      for (let i = 1; i < pct.length; i++) if (pct[i] > pct[maxIdx]) maxIdx = i;
      pct[maxIdx] = Math.max(0, pct[maxIdx] + diff);
    }

    const severePct = pct[3] + pct[4];
    let verdict = "Güvenli / Hasarsız Beklenti";
    if (severePct >= 40) verdict = "Kritik Ağır Hasar / Göçme Riski";
    else if (severePct >= 18) verdict = "Yüksek Yapısal Hasar Riski";
    else if (pct[2] + severePct >= 28) verdict = "Orta Düzey Yapısal Hasar Olasılığı";
    else if (pct[1] + pct[2] >= 25) verdict = "Hafif / Yapısal Olmayan Hasar Olasılığı";

    return {
      eraId: era.id,
      eraLabel: era.label,
      eraShort: era.shortLabel,
      none: pct[0],
      slight: pct[1],
      moderate: pct[2],
      heavy: pct[3],
      collapse: pct[4],
      severePct,
      verdict
    };
  }

  // =========================================================================
  // 11. KIYI & DENİZALTI DEPREMLERİ İÇİN TSUNAMİ YAYILIM MODELİ (v = sqrt(g·h))
  // =========================================================================
  const COASTAL_TSUNAMI_STATIONS = [
    { name: "İstanbul (Bakırköy/Yenikapı)", lat: 40.98, lon: 28.88, sea: "marmara" },
    { name: "Tekirdağ Kıyısı",              lat: 40.97, lon: 27.52, sea: "marmara" },
    { name: "Yalova · Çınarcık",            lat: 40.66, lon: 29.26, sea: "marmara" },
    { name: "İzmit Körfezi (Gölcük)",       lat: 40.73, lon: 29.82, sea: "marmara" },
    { name: "Mudanya · Gemlik",             lat: 40.38, lon: 28.88, sea: "marmara" },
    { name: "Bandırma",                     lat: 40.36, lon: 27.97, sea: "marmara" },
    { name: "Çanakkale Boğazı",             lat: 40.15, lon: 26.40, sea: "aegean" },
    { name: "İzmir · Seferihisar",          lat: 38.18, lon: 26.78, sea: "aegean" },
    { name: "Kuşadası · Söke",              lat: 37.86, lon: 27.25, sea: "aegean" },
    { name: "Bodrum · Datça",               lat: 37.02, lon: 27.43, sea: "aegean" },
    { name: "Marmaris · Fethiye",           lat: 36.75, lon: 28.65, sea: "med" },
    { name: "Antalya Körfezi",              lat: 36.84, lon: 30.72, sea: "med" },
    { name: "Alanya · Anamur",              lat: 36.42, lon: 32.25, sea: "med" },
    { name: "Mersin Limanı",                lat: 36.78, lon: 34.64, sea: "med" },
    { name: "İskenderun · Samandağ",        lat: 36.45, lon: 36.02, sea: "med" },
    { name: "Samsun · Sinop",               lat: 41.35, lon: 36.32, sea: "blacksea" },
    { name: "Trabzon · Rize",               lat: 41.02, lon: 39.75, sea: "blacksea" }
  ];

  function detectSeaBasin(lat, lon) {
    if (lat >= 40.25 && lat <= 41.22 && lon >= 26.55 && lon <= 30.05) {
      return { id: "marmara", name: "Marmara Denizi", depthM: 460 };
    }
    if (lat >= 41.0 && lon >= 28.0) {
      return { id: "blacksea", name: "Karadeniz", depthM: 980 };
    }
    if (lon <= 28.35 && lat <= 40.6) {
      return { id: "aegean", name: "Ege Denizi", depthM: 760 };
    }
    return { id: "med", name: "Doğu Akdeniz", depthM: 1180 };
  }

  function isGridNearSea(grid, lat, lon) {
    if (!grid?.mask || !grid.lats?.length || !grid.lons?.length) return false;
    const r0 = Math.round(((lat - grid.lats[0]) / (grid.lats[grid.rows - 1] - grid.lats[0])) * (grid.rows - 1));
    const c0 = Math.round(((lon - grid.lons[0]) / (grid.lons[grid.cols - 1] - grid.lons[0])) * (grid.cols - 1));
    for (let dr = -2; dr <= 2; dr++) {
      const r = r0 + dr;
      if (r < 0 || r >= grid.rows) continue;
      for (let dc = -2; dc <= 2; dc++) {
        const c = c0 + dc;
        if (c < 0 || c >= grid.cols) continue;
        if (grid.mask[r][c] === 0) return true;
      }
    }
    return false;
  }

  /**
   * Denizaltı veya kıyı şeridi boyunca kırılan Mw >= 6.4 depremler için
   * sığ su dalga hızı (v = sqrt(g·h)), kıyı varış süresi (dk) ve yerel tırmanma (run-up) yüksekliği hesabı.
   */
  function computeTsunamiModel(rupture, grid) {
    if (!rupture || rupture.mag < 6.4) return { active: false };

    const nodes = rupture.nodes || [{ lat: rupture.hypoLat, lon: rupture.hypoLon }];
    const marineNodes = [];
    for (const nd of nodes) {
      if (isGridNearSea(grid, nd.lat, nd.lon)) {
        marineNodes.push(nd);
      }
    }
    const marineRatio = marineNodes.length / Math.max(1, nodes.length);
    if (marineNodes.length === 0 || (marineRatio < 0.20 && rupture.mag < 7.0)) {
      return { active: false };
    }

    let sumLat = 0, sumLon = 0;
    for (const mn of marineNodes) { sumLat += mn.lat; sumLon += mn.lon; }
    const srcLat = sumLat / marineNodes.length;
    const srcLon = sumLon / marineNodes.length;
    const basin = detectSeaBasin(srcLat, srcLon);

    // Sığ su tsunami dalga hızı: v = sqrt(g * h)
    const celerityMs = Math.sqrt(9.81 * basin.depthM);
    const celerityKmh = Math.round(celerityMs * 3.6);

    // Fay mekanizmasına göre düşey deniz tabanı yer değiştirmesi + Marmara/Ege denizaltı heyelan katkısı
    let mechEff = 0.85;
    if (rupture.mechanism === "REVERSE") mechEff = 1.15;
    else if (rupture.mechanism === "NORMAL") mechEff = 0.96; // 2020 Sisam Mw 7.0 -> Seferihisar ~1.8-1.9 m gözlemi
    else if (basin.id === "marmara") mechEff = 0.82;         // İBB/ODTÜ Marmara Tsunami modeli (~2.0-2.4 m yerel tırmanma)
    else mechEff = 0.48;

    const magDrive = Math.pow(10, 0.50 * (rupture.mag - 6.5));
    const maxRunupM = Math.round(clamp(0.92 * magDrive * mechEff * (0.72 + 0.38 * marineRatio), 0.3, 6.8) * 10) / 10;
    if (maxRunupM < 0.4) return { active: false };

    const cosRef = Math.cos(srcLat * DEG_TO_RAD);
    const coasts = [];
    for (const st of COASTAL_TSUNAMI_STATIONS) {
      const sameCorridor =
        st.sea === basin.id ||
        (basin.id === "aegean" && st.sea === "med" && st.lon < 30.0) ||
        (basin.id === "med" && st.sea === "aegean" && st.lat < 37.5);
      if (!sameCorridor) continue;
      const dKm = Math.hypot((st.lat - srcLat) * KM_PER_DEG_LAT, (st.lon - srcLon) * KM_PER_DEG_LAT * cosRef);
      if (dKm > 290) continue;
      const effDistKm = Math.max(8, dKm);
      const etaMin = Math.max(2, Math.round((effDistKm * 1000) / (celerityMs * 0.72) / 60));
      const atten = 1.0 / Math.pow(1 + effDistKm / 78, 0.54);
      const waveM = Math.round(clamp(maxRunupM * atten, 0.2, maxRunupM) * 10) / 10;
      if (waveM >= 0.3) {
        coasts.push({
          name: st.name,
          lat: st.lat,
          lon: st.lon,
          distKm: Math.round(dKm),
          etaMin,
          waveM
        });
      }
    }
    coasts.sort((a, b) => a.etaMin - b.etaMin || b.waveM - a.waveM);

    const level = maxRunupM >= 2.0 ? "YÜKSEK TSUNAMİ UYARISI" : maxRunupM >= 1.0 ? "KIYI TSUNAMİ RİSKİ" : "YEREL DALGA GÖZLEMİ";
    return {
      active: true,
      seaSourceLat: Math.round(srcLat * 1000) / 1000,
      seaSourceLon: Math.round(srcLon * 1000) / 1000,
      basinId: basin.id,
      basinName: basin.name,
      avgDepthM: basin.depthM,
      celerityMs: Math.round(celerityMs),
      celerityKmh,
      maxRunupM,
      level,
      coasts: coasts.slice(0, 5)
    };
  }

  // =========================================================================
  // 12. 3D ORMAN YANGINI RİSKİ (FWI) & RÜZGAR/EĞİM TABANLI YAYILIM MODELİ
  // =========================================================================
  const FIRE_PRESETS = [
    {
      id: "manavgat",
      name: "Manavgat · Antalya",
      shortLabel: "Manavgat",
      lat: 36.86,
      lon: 31.46,
      fuel: "Kızılçam & Akdeniz Makisi",
      note: "Sıcak Föhn/Poyraz rüzgârı ve kuru kızılçam örtüsüyle yüksek yayılım"
    },
    {
      id: "marmaris",
      name: "Marmaris · Muğla",
      shortLabel: "Marmaris",
      lat: 36.85,
      lon: 28.22,
      fuel: "Kıyı Kızılçam Ormanı",
      note: "Sarp kıyı yamaçlarında yokuş yukarı hızlı baca etkisi"
    },
    {
      id: "canakkale",
      name: "Çanakkale · Kazdağları",
      shortLabel: "Çanakkale",
      lat: 40.06,
      lon: 26.58,
      fuel: "Kızılçam / Karaçam Koridoru",
      note: "Kuvvetli Boğaz Poyrazı ile uzun eliptik yangın cephesi"
    },
    {
      id: "seferihisar",
      name: "Seferihisar · İzmir",
      shortLabel: "Seferihisar",
      lat: 38.22,
      lon: 26.86,
      fuel: "Ege Makisi & Kızılçam",
      note: "Kuru Ege yazı ve kıyı rüzgârlarıyla hızlı yayılım riski"
    }
  ];

  function computeFireHazardAt(grid, lat, lon, opts = {}) {
    const month = clamp(Math.round(opts.seasonMonth || 7), 1, 12);
    const deltaTempC = Number(opts.scenarioDeltaTempC) || 0;
    const deltaPrecipPct = Number(opts.scenarioDeltaPrecipPct) || 0;

    // Izgara iklim ve topoğrafya örneklemesi
    let tempC = 17.5, precipMm = 680, windMs = 3.8, windDirDeg = 42, slopeDeg = 8.0, elevM = 350, isSea = false;
    if (grid?.lats?.length && grid.lons?.length) {
      const r = clamp(Math.round(((lat - grid.lats[0]) / (grid.lats[grid.rows - 1] - grid.lats[0])) * (grid.rows - 1)), 0, grid.rows - 1);
      const c = clamp(Math.round(((lon - grid.lons[0]) / (grid.lons[grid.cols - 1] - grid.lons[0])) * (grid.cols - 1)), 0, grid.cols - 1);
      isSea = grid.mask?.[r]?.[c] === 0;
      tempC = grid.temp?.[r]?.[c] ?? tempC;
      precipMm = grid.precip?.[r]?.[c] ?? precipMm;
      windMs = grid.wind?.[r]?.[c] ?? windMs;
      windDirDeg = grid.wind_dir?.[r]?.[c] ?? windDirDeg;
      slopeDeg = grid.slope?.[r]?.[c] ?? slopeDeg;
      elevM = grid.elev?.[r]?.[c] ?? elevM;
    }

    // Mevsimsel sıcaklık & Akdeniz yaz kuraklığı (Akdeniz/Ege'de kış yağışı yaz kuraklığını gizlemez; Doğu Karadeniz yazın da nemlidir)
    const seasonWave = Math.cos(((month - 7.5) / 12) * Math.PI * 2); // -1 kış .. +1 yaz
    const summerTempC = tempC + seasonWave * 11.2 + deltaTempC;
    const isBlackSeaHumid = lat > 40.55 && lon > 33.0 && precipMm > 820;
    const effPrecip = Math.max(120, precipMm * (1 + deltaPrecipPct / 100));
    const moistureDamp = isBlackSeaHumid
      ? clamp(1.05 - effPrecip / 2400, 0.25, 0.75)
      : seasonWave > 0.15
        ? clamp(1.06 - (effPrecip / 4200) * (1 - seasonWave * 0.55), 0.72, 1.08)
        : clamp(0.88 - effPrecip / 2200, 0.28, 0.82);

    const tempDrive = clamp((summerTempC - 7.5) / 23.0, 0, 1.25);
    const dryness = tempDrive * moistureDamp;
    const windDrive = clamp(windMs / 5.4, 0.25, 1.35);
    const slopeDrive = 1.0 + clamp(slopeDeg / 26, 0, 0.78);
    const elevPenalty = clamp(1.0 - Math.max(0, elevM - 1650) / 1700, 0.18, 1.0);

    // Canadian FWI benzeri 0-100 indeks
    const fwi = Math.round(clamp((dryness * 56 + windDrive * 24 + (slopeDrive - 1) * 18) * elevPenalty, 4, 99));

    let riskLabel = "Düşük";
    let riskClass = "low";
    if (fwi >= 80) { riskLabel = "Aşırı Tehlike"; riskClass = "extreme"; }
    else if (fwi >= 64) { riskLabel = "Çok Yüksek"; riskClass = "very-high"; }
    else if (fwi >= 46) { riskLabel = "Yüksek"; riskClass = "high"; }
    else if (fwi >= 28) { riskLabel = "Orta"; riskClass = "moderate"; }

    let fuelType = opts.fuel || "Karışık Orman / Çalılık";
    if (!opts.fuel) {
      if (lat < 38.6 && elevM < 1100 && lon < 36.5) fuelType = "Kızılçam & Akdeniz Makisi";
      else if (lat > 40.4 && precipMm > 900) fuelType = "Karadeniz Nemli Ormanı";
      else if (elevM > 1750) fuelType = "Alpin Çayır / Seyrek Bitki";
      else if (precipMm < 460) fuelType = "Step & Kurak Otlak";
      else fuelType = "Karaçam & Meşe Ormanı";
    }

    // Rothermel esinli rüzgar + yamaç yayılım hızı (m/dk)
    const spreadMPM = Math.round(clamp((3.5 + (fwi / 100) * 26.0) * (0.65 + windDrive * 0.65) * slopeDrive, 2.0, 58.0) * 10) / 10;

    // Rüzgârın ESTİĞİ yön (meteorolojik geliş açısı + 180°)
    const blowToRad = ((windDirDeg + 180) % 360) * DEG_TO_RAD;
    const dirs = ["K", "KD", "D", "GD", "G", "GB", "B", "KB"];
    const windFromName = dirs[Math.floor((((windDirDeg % 360) + 360 + 22.5) % 360) / 45)];

    return {
      lat,
      lon,
      isSea,
      fwi,
      riskLabel,
      riskClass,
      fuelType,
      spreadMPM,
      windMs: Math.round(windMs * 10) / 10,
      windDirDeg: Math.round(windDirDeg),
      windFromName,
      blowToRad,
      slopeDeg: Math.round(slopeDeg * 10) / 10,
      elevM: Math.round(elevM),
      effTempC: Math.round(summerTempC * 10) / 10
    };
  }

  window.EarthSim = {
    MECHANISM_META,
    FAULT_LINES,
    QUAKE_PRESETS,
    ALLUVIAL_BASINS,
    BUILDING_ERAS,
    FIRE_PRESETS,
    CRUST_VP,
    CRUST_VS,
    CRUST_VSURF,
    CRUST_VR,
    computeTectonicWeights,
    evaluateGeoDisplacement,
    getGeologicalEra,
    evaluateGeoStateAt,
    projectPointAtGeoTime,
    classifyTBDY2018,
    estimateSiteVs30,
    sampleTerrainSite,
    buildFiniteRupture,
    computeGroundMotionAtSite,
    computeEarthquakeImpact,
    computeBuildingFragility,
    computeTsunamiModel,
    computeFireHazardAt,
    ensureVs30Cache,
    buildShakeMapAttributeArray,
    sampleSeismogram,
    generateAftershocks,
    mmiLabel,
    mmiToRgb,
    mmiBadgeColor,
    buildCityBlocksMesh,
    buildSatelliteCityMesh
  };
})();
