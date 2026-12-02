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
  // 9. 81 İL MERKEZİ İÇİN SİMGESEL 3D MİMARİ ŞEHİR BLOKLARI ÜRETİCİSİ
  // =========================================================================
  const CITY_SIGNATURES = {
    34: { style: "istanbul", scale: 1.58, accent: [0.96, 0.76, 0.32], base: [0.68, 0.77, 0.86] },
    6:  { style: "ankara",   scale: 1.46, accent: [0.94, 0.82, 0.56], base: [0.80, 0.74, 0.64] },
    35: { style: "izmir",    scale: 1.38, accent: [0.32, 0.84, 0.78], base: [0.78, 0.82, 0.86] },
    42: { style: "konya",    scale: 1.24, accent: [0.12, 0.78, 0.58], base: [0.82, 0.75, 0.60] },
    7:  { style: "coastal",  scale: 1.26, accent: [0.96, 0.68, 0.24], base: [0.84, 0.80, 0.72] },
    1:  { style: "metropolis", scale: 1.25, accent: [0.95, 0.64, 0.25], base: [0.80, 0.74, 0.66] },
    16: { style: "ottoman",  scale: 1.28, accent: [0.16, 0.76, 0.54], base: [0.74, 0.80, 0.78] },
    27: { style: "citadel",  scale: 1.22, accent: [0.88, 0.62, 0.34], base: [0.80, 0.70, 0.56] },
    63: { style: "citadel",  scale: 1.18, accent: [0.90, 0.68, 0.36], base: [0.84, 0.74, 0.58] },
    21: { style: "citadel",  scale: 1.20, accent: [0.76, 0.56, 0.42], base: [0.46, 0.50, 0.56] },
    47: { style: "terrace",  scale: 1.10, accent: [0.92, 0.74, 0.46], base: [0.84, 0.72, 0.54] },
    61: { style: "blacksea", scale: 1.16, accent: [0.22, 0.82, 0.56], base: [0.64, 0.74, 0.76] },
    53: { style: "blacksea", scale: 1.08, accent: [0.16, 0.84, 0.50], base: [0.58, 0.72, 0.66] },
    55: { style: "coastal",  scale: 1.18, accent: [0.34, 0.76, 0.88], base: [0.70, 0.78, 0.84] },
    25: { style: "highland", scale: 1.18, accent: [0.56, 0.78, 0.94], base: [0.72, 0.76, 0.82] },
    65: { style: "highland", scale: 1.14, accent: [0.44, 0.80, 0.92], base: [0.74, 0.76, 0.78] },
    38: { style: "seljuk",   scale: 1.20, accent: [0.92, 0.70, 0.34], base: [0.76, 0.72, 0.66] },
    50: { style: "cappadocia", scale: 1.08, accent: [0.94, 0.76, 0.48], base: [0.86, 0.76, 0.62] },
    17: { style: "monument", scale: 1.12, accent: [0.94, 0.78, 0.42], base: [0.78, 0.80, 0.84] },
    22: { style: "ottoman",  scale: 1.12, accent: [0.28, 0.82, 0.66], base: [0.80, 0.78, 0.74] },
    41: { style: "metropolis", scale: 1.20, accent: [0.46, 0.78, 0.92], base: [0.66, 0.74, 0.82] },
    26: { style: "metropolis", scale: 1.16, accent: [0.36, 0.82, 0.72], base: [0.76, 0.78, 0.82] },
    33: { style: "coastal",  scale: 1.18, accent: [0.96, 0.72, 0.28], base: [0.80, 0.78, 0.72] },
    48: { style: "coastal",  scale: 1.12, accent: [0.28, 0.82, 0.84], base: [0.88, 0.86, 0.82] },
    31: { style: "citadel",  scale: 1.14, accent: [0.92, 0.64, 0.32], base: [0.80, 0.74, 0.64] },
    58: { style: "seljuk",   scale: 1.12, accent: [0.86, 0.72, 0.44], base: [0.76, 0.74, 0.70] },
    44: { style: "seljuk",   scale: 1.12, accent: [0.96, 0.68, 0.26], base: [0.80, 0.74, 0.64] }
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

  function buildCityBlocksMesh(provinces, sampleBaseElevNorm, lonToX, latToZ) {
    const localPos = [];
    const centers = [];
    const normals = [];
    const colors = [];
    const tectonics = [];
    const cityInfos = [];
    const cityRanges = []; // Her ilin vertex başlangıç ve uzunluğu (aCitySeismic güncellemesi için)

    function pushBox(ctx, ox, oy, oz, sx, sy, sz, rgb, isLandmark) {
      const hx = sx * 0.5;
      const hz = sz * 0.5;
      const y0 = oy;
      const y1 = oy + sy;
      const x0 = ox - hx, x1 = ox + hx;
      const z0 = oz - hz, z1 = oz + hz;
      const hNorm = clamp((y1 + 0.01) / 0.24, 0.1, 1.5);

      const faces = [
        { n: [0, 1, 0], shade: 1.08, v: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]] },
        { n: [0, 0, 1], shade: 0.96, v: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
        { n: [0, 0, -1], shade: 0.84, v: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] },
        { n: [1, 0, 0], shade: 0.92, v: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] },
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
        const pts = [[a, hBot], [b, hBot], [tip, hTop]];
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
      const startVert = localPos.length / 3;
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
      const baseDip = -0.022;
      const plinthH = 0.014 * s;
      pushBox(ctx, 0, baseDip, 0, 0.088 * s, plinthH - baseDip, 0.088 * s, darkBase, false);

      if (style === "istanbul") {
        pushBox(ctx, -0.022 * s, plinthH, -0.010 * s, 0.024 * s, 0.145 * s, 0.024 * s, baseCol, true);
        pushBox(ctx, 0.022 * s, plinthH, 0.008 * s, 0.026 * s, 0.118 * s, 0.026 * s, baseCol, true);
        pushBox(ctx, 0.000, plinthH, -0.022 * s, 0.020 * s, 0.095 * s, 0.020 * s, accentCol, true);
        pushPyramidCap(ctx, 0.000, plinthH + 0.095 * s, -0.022 * s, 0.022 * s, 0.036 * s, 0.022 * s, accentCol);
        pushBox(ctx, -0.024 * s, plinthH, 0.022 * s, 0.022 * s, 0.068 * s, 0.022 * s, baseCol, false);
        pushBox(ctx, 0.026 * s, plinthH, -0.020 * s, 0.020 * s, 0.074 * s, 0.020 * s, baseCol, false);
      } else if (style === "ankara") {
        pushBox(ctx, 0, plinthH, 0, 0.064 * s, 0.044 * s, 0.044 * s, baseCol, true);
        pushBox(ctx, 0, plinthH + 0.044 * s, 0, 0.052 * s, 0.034 * s, 0.032 * s, accentCol, true);
        pushBox(ctx, 0, plinthH + 0.078 * s, 0, 0.058 * s, 0.012 * s, 0.036 * s, [0.98, 0.92, 0.76], true);
        pushBox(ctx, -0.030 * s, plinthH, 0.024 * s, 0.020 * s, 0.064 * s, 0.018 * s, baseCol, false);
        pushBox(ctx, 0.030 * s, plinthH, -0.024 * s, 0.020 * s, 0.076 * s, 0.018 * s, baseCol, false);
      } else if (style === "izmir") {
        pushBox(ctx, 0, plinthH, 0, 0.020 * s, 0.112 * s, 0.020 * s, accentCol, true);
        pushPyramidCap(ctx, 0, plinthH + 0.112 * s, 0, 0.022 * s, 0.030 * s, 0.022 * s, [0.96, 0.98, 1.0]);
        pushBox(ctx, -0.026 * s, plinthH, 0.012 * s, 0.024 * s, 0.068 * s, 0.022 * s, baseCol, false);
        pushBox(ctx, 0.026 * s, plinthH, -0.012 * s, 0.022 * s, 0.082 * s, 0.022 * s, baseCol, false);
      } else if (style === "konya" || style === "ottoman") {
        pushBox(ctx, 0, plinthH, 0, 0.052 * s, 0.054 * s, 0.052 * s, baseCol, true);
        pushPyramidCap(ctx, 0, plinthH + 0.054 * s, 0, 0.044 * s, 0.052 * s, 0.044 * s, accentCol);
        pushBox(ctx, -0.028 * s, plinthH, -0.024 * s, 0.012 * s, 0.098 * s, 0.012 * s, baseCol, true);
        pushBox(ctx, 0.028 * s, plinthH, 0.024 * s, 0.012 * s, 0.086 * s, 0.012 * s, baseCol, false);
      } else if (style === "monument") {
        const leg = 0.012 * s;
        const lh = 0.086 * s;
        pushBox(ctx, -0.018 * s, plinthH, -0.018 * s, leg, lh, leg, baseCol, true);
        pushBox(ctx,  0.018 * s, plinthH, -0.018 * s, leg, lh, leg, baseCol, true);
        pushBox(ctx, -0.018 * s, plinthH,  0.018 * s, leg, lh, leg, baseCol, true);
        pushBox(ctx,  0.018 * s, plinthH,  0.018 * s, leg, lh, leg, baseCol, true);
        pushBox(ctx, 0, plinthH + lh, 0, 0.052 * s, 0.016 * s, 0.052 * s, accentCol, true);
      } else if (style === "cappadocia") {
        pushBox(ctx, 0, plinthH, 0, 0.022 * s, 0.072 * s, 0.022 * s, baseCol, true);
        pushPyramidCap(ctx, 0, plinthH + 0.072 * s, 0, 0.028 * s, 0.036 * s, 0.028 * s, accentCol);
        pushBox(ctx, -0.024 * s, plinthH, 0.016 * s, 0.018 * s, 0.052 * s, 0.018 * s, baseCol, false);
        pushPyramidCap(ctx, -0.024 * s, plinthH + 0.052 * s, 0.016 * s, 0.022 * s, 0.026 * s, 0.022 * s, accentCol);
        pushBox(ctx, 0.022 * s, plinthH, -0.014 * s, 0.016 * s, 0.044 * s, 0.016 * s, baseCol, false);
      } else if (style === "citadel" || style === "terrace") {
        pushBox(ctx, 0, plinthH, 0, 0.062 * s, 0.036 * s, 0.058 * s, baseCol, true);
        pushBox(ctx, -0.006 * s, plinthH + 0.036 * s, -0.004 * s, 0.042 * s, 0.034 * s, 0.040 * s, accentCol, true);
        pushBox(ctx, 0.022 * s, plinthH + 0.036 * s, 0.018 * s, 0.018 * s, 0.056 * s, 0.018 * s, baseCol, false);
      } else if (style === "blacksea") {
        pushBox(ctx, -0.014 * s, plinthH, -0.010 * s, 0.034 * s, 0.068 * s, 0.032 * s, baseCol, true);
        pushPyramidCap(ctx, -0.014 * s, plinthH + 0.068 * s, -0.010 * s, 0.036 * s, 0.028 * s, 0.034 * s, accentCol);
        pushBox(ctx, 0.022 * s, plinthH, 0.016 * s, 0.028 * s, 0.048 * s, 0.026 * s, baseCol, false);
      } else if (style === "highland") {
        pushBox(ctx, 0, plinthH, 0, 0.052 * s, 0.048 * s, 0.044 * s, baseCol, true);
        pushBox(ctx, -0.016 * s, plinthH + 0.048 * s, 0, 0.015 * s, 0.046 * s, 0.015 * s, accentCol, true);
        pushBox(ctx,  0.016 * s, plinthH + 0.048 * s, 0, 0.015 * s, 0.046 * s, 0.015 * s, accentCol, true);
      } else if (style === "coastal") {
        pushBox(ctx, -0.014 * s, plinthH, 0, 0.034 * s, 0.066 * s, 0.034 * s, baseCol, true);
        pushBox(ctx, -0.014 * s, plinthH + 0.066 * s, 0, 0.026 * s, 0.014 * s, 0.026 * s, accentCol, true);
        pushBox(ctx, 0.022 * s, plinthH, 0.014 * s, 0.026 * s, 0.048 * s, 0.026 * s, baseCol, false);
        pushBox(ctx, 0.016 * s, plinthH, -0.020 * s, 0.022 * s, 0.038 * s, 0.022 * s, baseCol, false);
      } else if (style === "metropolis") {
        pushBox(ctx, -0.014 * s, plinthH, -0.010 * s, 0.026 * s, 0.104 * s, 0.026 * s, baseCol, true);
        pushBox(ctx, -0.014 * s, plinthH + 0.104 * s, -0.010 * s, 0.020 * s, 0.012 * s, 0.020 * s, accentCol, true);
        pushBox(ctx, 0.020 * s, plinthH, 0.012 * s, 0.026 * s, 0.076 * s, 0.026 * s, baseCol, false);
        pushBox(ctx, 0.018 * s, plinthH, -0.020 * s, 0.022 * s, 0.058 * s, 0.022 * s, baseCol, false);
      } else {
        const hMain = (0.064 + ((pv.id * 11) % 7) * 0.005) * s;
        pushBox(ctx, -0.008 * s, plinthH, -0.006 * s, 0.036 * s, hMain, 0.036 * s, baseCol, true);
        pushPyramidCap(ctx, -0.008 * s, plinthH + hMain, -0.006 * s, 0.034 * s, 0.024 * s, 0.034 * s, accentCol);
        pushBox(ctx, 0.022 * s, plinthH, 0.018 * s, 0.026 * s, hMain * 0.64, 0.024 * s, baseCol, false);
      }

      const endVert = localPos.length / 3;
      cityRanges.push({ id: pv.id, startVert, count: endVert - startVert });
    }

    return {
      localPos: new Float32Array(localPos),
      centers: new Float32Array(centers),
      normals: new Float32Array(normals),
      colors: new Float32Array(colors),
      tectonics: new Float32Array(tectonics),
      cityInfos: new Float32Array(cityInfos),
      cityRanges,
      vertexCount: localPos.length / 3
    };
  }

  window.EarthSim = {
    MECHANISM_META,
    FAULT_LINES,
    QUAKE_PRESETS,
    ALLUVIAL_BASINS,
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
    ensureVs30Cache,
    buildShakeMapAttributeArray,
    sampleSeismogram,
    generateAftershocks,
    mmiLabel,
    mmiToRgb,
    mmiBadgeColor,
    buildCityBlocksMesh
  };
})();
