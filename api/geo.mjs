/**
 * TÜR·3D İKLİM AI — Sıfır Üçüncü Parti Yaklaşık Şehir Konumu Yedeği
 * Yalnızca tarayıcı GPS/Wi-Fi konumu zaman aşımına uğradığında veya alınamadığında
 * Vercel Edge'in yerleşik x-vercel-ip-* başlıklarından yaklaşık il koordinatı döner.
 */

function isSameOrigin(req) {
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").toLowerCase();
  const origin = (req.headers.get("origin") || "").toLowerCase();
  const referer = (req.headers.get("referer") || "").toLowerCase();
  const source = origin || referer;
  if (!source) return true;
  try {
    return new URL(source).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

export async function GET(req) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!isSameOrigin(req)) {
    return Response.json({ ok: false, error: "Yetkisiz kaynak." }, { status: 403, headers });
  }

  const lat = parseFloat(req.headers.get("x-vercel-ip-latitude") || "");
  const lon = parseFloat(req.headers.get("x-vercel-ip-longitude") || "");
  const rawCity = req.headers.get("x-vercel-ip-city") || "";
  const country = (req.headers.get("x-vercel-ip-country") || "").toUpperCase();

  let city = "";
  try {
    city = decodeURIComponent(rawCity).slice(0, 64);
  } catch {
    city = rawCity.slice(0, 64);
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return Response.json({ ok: false, source: "unavailable" }, { status: 200, headers });
  }

  return Response.json(
    {
      ok: true,
      lat: Math.round(lat * 10000) / 10000,
      lon: Math.round(lon * 10000) / 10000,
      city,
      country,
      source: "vercel_ip",
    },
    { status: 200, headers }
  );
}
