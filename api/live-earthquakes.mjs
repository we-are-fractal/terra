/**
 * TÜR·3D İKLİM AI — Canlı Türkiye Depremleri Sunucu Uç Noktası
 * EMSC SeismicPortal (AFAD/KOERI birleşik) + USGS FDSN yedekli son 72 saat M >= 2.2 verisi.
 * Vercel Edge önbelleği (s-maxage=120) ve çevrimdışı/fuar fallback kataloğu içerir.
 */

const TURKEY_BBOX = {
  minLat: 35.4,
  maxLat: 42.4,
  minLon: 25.5,
  maxLon: 45.2
};

// İnternet/API erişimi geçici kesilirse gösterilecek yakın dönem referans kataloğu
const FALLBACK_QUAKES = [
  {
    id: "ref-marmara-silivri",
    timeUtc: "2025-04-23T09:49:10Z",
    lat: 40.86,
    lon: 28.24,
    mag: 6.2,
    depthKm: 10.0,
    region: "Marmara Denizi — Silivri Açıkları (Referans)",
    source: "Katalog"
  },
  {
    id: "ref-malatya-kale",
    timeUtc: "2024-10-16T07:46:32Z",
    lat: 38.36,
    lon: 38.80,
    mag: 5.9,
    depthKm: 10.5,
    region: "Kale — Malatya (Referans)",
    source: "Katalog"
  },
  {
    id: "ref-tokat-sulusaray",
    timeUtc: "2024-04-18T15:11:25Z",
    lat: 40.06,
    lon: 35.96,
    mag: 5.6,
    depthKm: 6.0,
    region: "Sulusaray — Tokat (Referans)",
    source: "Katalog"
  },
  {
    id: "ref-ege-sisam",
    timeUtc: "2025-02-05T19:09:38Z",
    lat: 36.68,
    lon: 25.62,
    mag: 5.2,
    depthKm: 12.0,
    region: "Ege Denizi — Güney Ege Yayı (Referans)",
    source: "Katalog"
  },
  {
    id: "ref-bingol-karliova",
    timeUtc: "2024-11-15T12:18:04Z",
    lat: 39.28,
    lon: 40.82,
    mag: 4.5,
    depthKm: 9.0,
    region: "Karlıova — Bingöl (Referans)",
    source: "Katalog"
  },
  {
    id: "ref-adana-kozan",
    timeUtc: "2024-10-27T17:07:09Z",
    lat: 37.64,
    lon: 35.92,
    mag: 5.0,
    depthKm: 14.0,
    region: "Kozan — Adana (Referans)",
    source: "Katalog"
  }
];

function cleanRegionName(raw) {
  if (!raw) return "Türkiye";
  return String(raw)
    .replace(/\bWESTERN TURKEY\b/gi, "Batı Türkiye")
    .replace(/\bCENTRAL TURKEY\b/gi, "İç Anadolu, Türkiye")
    .replace(/\bEASTERN TURKEY\b/gi, "Doğu Anadolu, Türkiye")
    .replace(/\bNORTHERN TURKEY\b/gi, "Kuzey Anadolu, Türkiye")
    .replace(/\bSOUTHERN TURKEY\b/gi, "Güney Türkiye")
    .replace(/\bTURKEY\b/gi, "Türkiye")
    .replace(/\bAEGEAN SEA\b/gi, "Ege Denizi")
    .replace(/\bBLACK SEA\b/gi, "Karadeniz")
    .replace(/\bEASTERN MEDITERRANEAN SEA\b/gi, "Doğu Akdeniz")
    .replace(/\bSEA OF MARMARA\b/gi, "Marmara Denizi")
    .trim();
}

async function fetchFromEMSC(startIso, minMag, limit) {
  const url =
    `https://www.seismicportal.eu/fdsnws/event/1/query?format=json` +
    `&minlat=${TURKEY_BBOX.minLat}&maxlat=${TURKEY_BBOX.maxLat}` +
    `&minlon=${TURKEY_BBOX.minLon}&maxlon=${TURKEY_BBOX.maxLon}` +
    `&minmag=${minMag}&limit=${limit}&orderby=time&start=${encodeURIComponent(startIso)}`;

  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "TUR3D-Iklim-AI/1.0" },
    signal: AbortSignal.timeout(4200)
  });
  if (!res.ok) throw new Error(`EMSC HTTP ${res.status}`);
  if (res.status === 204) return [];
  const data = await res.json();
  const feats = Array.isArray(data?.features) ? data.features : [];
  return feats
    .map((f) => {
      const p = f.properties || {};
      const coords = Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates : [];
      const lon = Number(p.lon ?? coords[0]);
      const lat = Number(p.lat ?? coords[1]);
      const depthRaw = Number(p.depth ?? coords[2] ?? 10);
      const mag = Number(p.mag);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(mag)) return null;
      return {
        id: String(f.id || p.source_id || `emsc-${lat.toFixed(2)}-${lon.toFixed(2)}-${p.time}`),
        timeUtc: p.time || new Date().toISOString(),
        lat: Math.round(lat * 1000) / 1000,
        lon: Math.round(lon * 1000) / 1000,
        mag: Math.round(mag * 10) / 10,
        depthKm: Math.round(Math.max(2, Math.min(120, Math.abs(depthRaw))) * 10) / 10,
        region: cleanRegionName(p.flynn_region || "Türkiye"),
        source: String(p.auth || "EMSC").toUpperCase()
      };
    })
    .filter(Boolean);
}

async function fetchFromUSGS(startIso, minMag, limit) {
  const url =
    `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson` +
    `&minlatitude=${TURKEY_BBOX.minLat}&maxlatitude=${TURKEY_BBOX.maxLat}` +
    `&minlongitude=${TURKEY_BBOX.minLon}&maxlongitude=${TURKEY_BBOX.maxLon}` +
    `&minmagnitude=${minMag}&limit=${limit}&orderby=time&starttime=${encodeURIComponent(startIso)}`;

  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "TUR3D-Iklim-AI/1.0" },
    signal: AbortSignal.timeout(4200)
  });
  if (!res.ok) throw new Error(`USGS HTTP ${res.status}`);
  const data = await res.json();
  const feats = Array.isArray(data?.features) ? data.features : [];
  return feats
    .map((f) => {
      const p = f.properties || {};
      const coords = Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates : [];
      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      const depthRaw = Number(coords[2] ?? 10);
      const mag = Number(p.mag);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(mag)) return null;
      return {
        id: String(f.id || `usgs-${lat.toFixed(2)}-${lon.toFixed(2)}-${p.time}`),
        timeUtc: p.time ? new Date(p.time).toISOString() : new Date().toISOString(),
        lat: Math.round(lat * 1000) / 1000,
        lon: Math.round(lon * 1000) / 1000,
        mag: Math.round(mag * 10) / 10,
        depthKm: Math.round(Math.max(2, Math.min(120, Math.abs(depthRaw))) * 10) / 10,
        region: cleanRegionName(p.place || "Türkiye"),
        source: "USGS"
      };
    })
    .filter(Boolean);
}

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQ = 45;
const MAX_TRACKED_IPS = 2_000;
const WARM_CACHE_TTL_MS = 90_000;
const rateBuckets = new Map();
const responseCache = new Map();
const inflightFetches = new Map();

function checkQuakeRateLimit(req) {
  const raw = req.headers.get("x-vercel-forwarded-for") || req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "unknown";
  const ip = raw.split(",")[0].trim().slice(0, 64) || "unknown";
  const now = Date.now();
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start > RATE_WINDOW_MS) {
    if (!bucket && rateBuckets.size >= MAX_TRACKED_IPS) {
      for (const [k, v] of rateBuckets) {
        if (now - v.start > RATE_WINDOW_MS) rateBuckets.delete(k);
        if (rateBuckets.size < MAX_TRACKED_IPS * 0.85) break;
      }
      if (rateBuckets.size >= MAX_TRACKED_IPS) {
        const oldestKey = rateBuckets.keys().next().value;
        if (oldestKey) rateBuckets.delete(oldestKey);
      }
    }
    bucket = { start: now, count: 1 };
    rateBuckets.set(ip, bucket);
    return { allowed: true, retrySec: 0, remaining: RATE_MAX_REQ - 1 };
  }
  bucket.count += 1;
  if (bucket.count > RATE_MAX_REQ) {
    const retrySec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - bucket.start)) / 1000));
    return { allowed: false, retrySec, remaining: 0 };
  }
  return { allowed: true, retrySec: 0, remaining: Math.max(0, RATE_MAX_REQ - bucket.count) };
}

function quantizeParams(url) {
  const rawH = parseInt(url.searchParams.get("hours") || "72", 10) || 72;
  const hours = rawH <= 24 ? 24 : rawH <= 72 ? 72 : 168;

  const rawMag = parseFloat(url.searchParams.get("minmag") || "2.2");
  const minMag = Number.isFinite(rawMag)
    ? (Math.abs(rawMag - 2.2) < 0.08 ? 2.2 : Math.round(Math.max(1.5, Math.min(6.0, rawMag)) * 2) / 2)
    : 2.2;

  const rawLim = parseInt(url.searchParams.get("limit") || "20", 10) || 20;
  const limit = rawLim <= 12 ? 12 : rawLim <= 24 ? 20 : 40;

  return { hours, minMag, limit, key: `${hours}|${minMag}|${limit}` };
}

async function resolveQuakePayload(hours, minMag, limit) {
  const startIso = new Date(Date.now() - hours * 3600 * 1000).toISOString();

  try {
    const events = await fetchFromEMSC(startIso, minMag, limit);
    if (events.length > 0) {
      return {
        live: true,
        provider: "EMSC / AFAD-KOERI",
        fetchedAt: new Date().toISOString(),
        windowHours: hours,
        count: events.length,
        events
      };
    }
  } catch (err) {
    console.warn("EMSC canlı deprem çekimi başarısız, USGS deneniyor:", err?.message || err);
  }

  try {
    const events = await fetchFromUSGS(startIso, minMag, limit);
    if (events.length > 0) {
      return {
        live: true,
        provider: "USGS FDSN",
        fetchedAt: new Date().toISOString(),
        windowHours: hours,
        count: events.length,
        events
      };
    }
  } catch (err) {
    console.warn("USGS canlı deprem çekimi başarısız, referans katalog dönülüyor:", err?.message || err);
  }

  return {
    live: false,
    provider: "Referans Katalog (Çevrimdışı Yedek)",
    fetchedAt: new Date().toISOString(),
    windowHours: hours,
    count: FALLBACK_QUAKES.length,
    events: FALLBACK_QUAKES
  };
}

export async function GET(req) {
  const rl = checkQuakeRateLimit(req);
  if (!rl.allowed) {
    return Response.json(
      { error: "Çok fazla canlı deprem isteği gönderildi. Lütfen kısa süre sonra tekrar deneyin." },
      {
        status: 429,
        headers: {
          "Retry-After": String(rl.retrySec),
          "X-RateLimit-Limit": String(RATE_MAX_REQ),
          "X-RateLimit-Remaining": "0",
          "Cache-Control": "no-store"
        }
      }
    );
  }

  const url = new URL(req.url);
  const { hours, minMag, limit, key } = quantizeParams(url);
  const now = Date.now();
  const cached = responseCache.get(key);

  let payload;
  if (cached && now - cached.ts < WARM_CACHE_TTL_MS) {
    payload = cached.payload;
  } else {
    let p = inflightFetches.get(key);
    if (!p) {
      p = resolveQuakePayload(hours, minMag, limit).finally(() => inflightFetches.delete(key));
      inflightFetches.set(key, p);
    }
    payload = await p;
    responseCache.set(key, { ts: Date.now(), payload });
    if (responseCache.size > 32) {
      const oldestKey = responseCache.keys().next().value;
      if (oldestKey) responseCache.delete(oldestKey);
    }
  }

  const cacheVal = payload.live
    ? "public, max-age=30, s-maxage=120, stale-while-revalidate=300"
    : "public, max-age=15, s-maxage=60";

  return Response.json(payload, {
    headers: {
      "Cache-Control": cacheVal,
      "CDN-Cache-Control": payload.live
        ? "public, s-maxage=120, stale-while-revalidate=300"
        : "public, s-maxage=60",
      "X-RateLimit-Limit": String(RATE_MAX_REQ),
      "X-RateLimit-Remaining": String(rl.remaining)
    }
  });
}
