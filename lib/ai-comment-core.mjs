import fs from "node:fs";
import { GoogleGenAI } from "@google/genai";

const AI_CONFIG = JSON.parse(
  fs.readFileSync(new URL("../config/ai-config.json", import.meta.url), "utf8")
);

export const DEFAULT_GEMINI_MODEL = AI_CONFIG.defaultModel;
export const FALLBACK_GEMINI_MODELS = AI_CONFIG.fallbackModels;
export const MAX_QUESTION_LEN = AI_CONFIG.maxQuestionLen || 400;
export const MAX_BODY_BYTES = AI_CONFIG.maxBodyBytes || 16_384;
export const GEMINI_TIMEOUT_MS = AI_CONFIG.geminiTimeoutMs || 7500;

const BURST_WINDOW_MS = 10_000;
const BURST_MAX_REQ = 6;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQ = 24;
const MAX_TRACKED_IPS = 2_000;
const rateBuckets = new Map();

function getClientIp(req) {
  const real =
    req.headers.get("x-vercel-forwarded-for") ||
    req.headers.get("x-nf-client-connection-ip") ||
    req.headers.get("x-forwarded-for") ||
    req.headers.get("x-real-ip") ||
    "unknown";
  return real.split(",")[0].trim().slice(0, 64) || "unknown";
}

export function checkRateLimit(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  let bucket = rateBuckets.get(ip);

  if (!bucket) {
    if (rateBuckets.size >= MAX_TRACKED_IPS) {
      for (const [k, v] of rateBuckets) {
        if (now - v.winStart > RATE_WINDOW_MS) rateBuckets.delete(k);
        if (rateBuckets.size < MAX_TRACKED_IPS * 0.85) break;
      }
      if (rateBuckets.size >= MAX_TRACKED_IPS) {
        const oldestKey = rateBuckets.keys().next().value;
        if (oldestKey) rateBuckets.delete(oldestKey);
      }
    }
    bucket = { winStart: now, winCount: 0, burstStart: now, burstCount: 0 };
  }

  if (now - bucket.winStart > RATE_WINDOW_MS) {
    bucket.winStart = now;
    bucket.winCount = 0;
  }
  if (now - bucket.burstStart > BURST_WINDOW_MS) {
    bucket.burstStart = now;
    bucket.burstCount = 0;
  }

  bucket.winCount += 1;
  bucket.burstCount += 1;
  rateBuckets.set(ip, bucket);

  if (bucket.burstCount > BURST_MAX_REQ) {
    const retrySec = Math.max(1, Math.ceil((BURST_WINDOW_MS - (now - bucket.burstStart)) / 1000));
    return { allowed: false, retrySec, remaining: 0, limit: RATE_MAX_REQ };
  }
  if (bucket.winCount > RATE_MAX_REQ) {
    const retrySec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - bucket.winStart)) / 1000));
    return { allowed: false, retrySec, remaining: 0, limit: RATE_MAX_REQ };
  }

  return {
    allowed: true,
    retrySec: 0,
    remaining: Math.max(0, RATE_MAX_REQ - bucket.winCount),
    limit: RATE_MAX_REQ,
  };
}

export function isAllowedOrigin(req) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const u = new URL(origin);
    const reqHost = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(":")[0].toLowerCase();
    const h = u.hostname.toLowerCase();
    if (reqHost && h === reqHost) return true;
    if (h === "localhost" || h === "127.0.0.1") return true;
    if (h === "terra-tr.vercel.app" || h === "turkiye-3d-iklim-ai.vercel.app" || h.endsWith(".vercel.app") || h.endsWith(".netlify.app")) return true;
    return false;
  } catch {
    return false;
  }
}

async function readBoundedJson(req, maxBytes) {
  const declaredLen = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    return { tooLarge: true, body: null };
  }
  const raw = await req.text().catch(() => null);
  if (raw === null) return { tooLarge: false, body: null };
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    return { tooLarge: true, body: null };
  }
  try {
    return { tooLarge: false, body: JSON.parse(raw) };
  } catch {
    return { tooLarge: false, body: null };
  }
}

export function buildFallbackExpertReport(analysis, question, extra = {}, note = "") {
  const loc = analysis.location;
  const m = analysis.metrics;
  const sc = analysis.ai_scores;
  const eng = analysis.engineering;
  const parcel = extra.parcel || null;
  const compare = extra.compare && extra.compare.in_turkey ? extra.compare : null;
  const q = (question || "").toLowerCase().trim();

  if (q) {
    if (compare && ["kıyas", "karşılaş", "hangisi", "fark", "iki"].some((w) => q.includes(w))) {
      const cLoc = compare.location;
      const cSc = compare.ai_scores;
      const gesWin = sc.ges >= cSc.ges ? `${loc.province} (${sc.ges})` : `${cLoc.province} (${cSc.ges})`;
      const resWin = sc.res >= cSc.res ? `${loc.province} (${sc.res})` : `${cLoc.province} (${cSc.res})`;
      const agriWin = sc.agri >= cSc.agri ? `${loc.province} (${sc.agri})` : `${cLoc.province} (${cSc.agri})`;
      const safeWin = sc.risk <= cSc.risk ? `${loc.province} (${sc.risk})` : `${cLoc.province} (${cSc.risk})`;
      return (
        `${note}**Konum Kıyaslama Özeti (${loc.province} vs ${cLoc.province}):**\n` +
        `• **Güneş Enerjisi (GES):** **${gesWin}** öne çıkıyor (${loc.province}: ${sc.ges}/100 · ${cLoc.province}: ${cSc.ges}/100).\n` +
        `• **Rüzgar (RES) & Tarım:** RES tarafında **${resWin}**, tarımsal uygunlukta **${agriWin}** daha avantajlı.\n` +
        `• **Afet Güvenliği:** Daha düşük heyelan/erozyon riskiyle **${safeWin}** daha güvenli zemine sahiptir.`
      );
    }

    if (parcel && ["2035", "gelecek", "kuraklık", "iklim değiş", "timestral", "projeksiyon"].some((w) => q.includes(w))) {
      const tRange = Array.isArray(parcel.temp_2035_range)
        ? ` (P10–P90: ${parcel.temp_2035_range[0]}°C – ${parcel.temp_2035_range[1]}°C)`
        : "";
      return (
        `${note}**2035 İklim Projeksiyonu (${loc.province}):** Mistral AI **Timestral-5M** modeline göre 2035 medyan sıcaklığı **${parcel.temp_2035}°C**${tRange}, ` +
        `yıllık medyan yağış **${parcel.precip_2035} mm** ve yeşil örtü indeksi **${parcel.veg_current} → ${parcel.veg_2035}** yönünde öngörülmektedir. ` +
        `Bu parselde yılda ~**${Number(parcel.rainwater_tons || 0).toLocaleString("tr-TR")} ton** yağmur suyu hasadı ve damla sulama planlaması uzun vadeli kuraklık dayanımını güçlendirir.`
      );
    }

    if (["rüzgar", "res", "türbin"].some((w) => q.includes(w))) {
      const verdict =
        sc.res >= 65
          ? "yüksek verimli ticari RES yatırımı için uygundur"
          : sc.res >= 42
          ? "orta ölçekli/hibrit rüzgar türbinleri için değerlendirilebilir"
          : "düşük rüzgar hızı veya topoğrafik kısıtlar nedeniyle büyük RES için önerilmez";
      return (
        `${note}**Rüzgar Enerjisi Analizi (${loc.province}):** Bu noktada 10m yıllık ortalama rüzgar hızı **${m.wind_ms} m/s** (${m.wind_dir_name}) ` +
        `ve 80m kule yüksekliğinde tahmini güç yoğunluğu **${eng.wind_power_80m_wm2} W/m²** düzeyindedir. ` +
        `GBDT modelimiz **${sc.res}/100** skor üretmiştir; saha ${verdict}. ` +
        `Arazi eğiminin **${m.slope_deg}°** olması ${m.slope_deg < 14 ? "inşaat ve türbin nakliyesini kolaylaştırır." : "yol ve vinç platformu maliyetini artıracağından mikro-konumlama gerektirir."}`
      );
    }
    if (["güneş", "ges", "panel", "solar", "kapasite", "karbon"].some((w) => q.includes(w))) {
      const parcelNote = parcel
        ? ` Seçili **${parcel.area_donum} dönüm** parselde yaklaşık **${parcel.ges_kwp} kWp** kurulu güç (~**${parcel.ges_mwh_yr} MWh/yıl**, **${parcel.households_eq} hane** eşdeğeri ve yılda **${parcel.co2_saved_tons} ton CO₂** tasarrufu) öngörülür.`
        : "";
      return (
        `${note}**Güneş Enerjisi (GES) Analizi (${loc.province}):** Günlük ortalama **${m.sunshine_h} saat** güneşlenme ve yıllık **${m.precip_mm} mm** yağış rejimiyle ` +
        `GES uygunluk skoru **${sc.ges}/100** olarak hesaplanmıştır. Paneller **${eng.optimal_pv_tilt_deg}°** sabit güney eğimle yerleştirildiğinde ` +
        `yıllık tahmini **${eng.est_pv_kwh_kwp} kWh/kWp** elektrik üretimi beklenir.${parcelNote}`
      );
    }
    if (["tarım", "ürün", "ekim", "bitki", "toprak", "ağaç", "su"].some((w) => q.includes(w))) {
      const rainNote = parcel
        ? ` **${parcel.area_donum} dönüm** alanda yıllık ~**${Number(parcel.rainwater_tons || 0).toLocaleString("tr-TR")} ton** yağmur suyu hasadı (su dengesi %${parcel.water_balance_pct}) mümkündür.`
        : "";
      return (
        `${note}**Tarımsal Uygunluk Analizi (${loc.province}):** **${m.elevation_m} m** rakım, **${m.temp_c}°C** ortalama sıcaklık ve **${m.precip_mm} mm** yağış ` +
        `koşullarında tarımsal uygunluk skoru **${sc.agri}/100** olarak tahmin edilmiştir. Önerilen başlıca ürünler: **${eng.recommended_crops.join(", ")}**.${rainNote}`
      );
    }
    if (["heyelan", "afet", "erozyon", "sel", "risk", "deprem"].some((w) => q.includes(w))) {
      const riskLvl = sc.risk >= 65 ? "YÜKSEK" : sc.risk >= 38 ? "ORTA" : "DÜŞÜK";
      return (
        `${note}**Doğal Afet (Heyelan ve Erozyon) Değerlendirmesi:** Yapay zeka modelimiz bu noktada **${sc.risk}/100 (${riskLvl})** risk skoru hesaplamıştır. ` +
        `**${m.slope_deg}°** eğim ile **${m.precip_mm} mm/yıl** yağışın birlikte etkisi ${sc.risk >= 55 ? "yamaç doygunluğunu artırarak heyelan tehlikesi oluşturmaktadır; drenaj ve teraslama önerilir." : "kontrol edilebilir düzeydedir."}`
      );
    }
  }

  const sectors = [
    ["Güneş Enerjisi (GES)", sc.ges],
    ["Rüzgar Enerjisi (RES)", sc.res],
    ["Tarımsal Üretim", sc.agri],
  ].sort((a, b) => b[1] - a[1]);
  const best = sectors[0];
  const riskNote =
    sc.risk >= 58
      ? `Yüksek eğim (${m.slope_deg}°) ve yağış (${m.precip_mm} mm) birleşimi nedeniyle **heyelan/erozyon riski yüksektir (${sc.risk}/100)**; yamaç drenajı ve teraslama uygulanmalıdır.`
      : `Heyelan ve şiddetli erozyon riski **${sc.risk}/100** ile kontrol edilebilir düzeydedir.`;
  const projNote = parcel && parcel.temp_2035 != null
    ? ` Timestral-5M 2035 medyanı **${parcel.temp_2035}°C** ve **${parcel.precip_2035} mm** düzeyindedir.`
    : "";

  return (
    `${note}• **Topoğrafik ve İklimsel Karakter:** ${loc.province} (${loc.region}) sınırlarındaki bu arazi **${m.elevation_m} m** rakımda, **${loc.terrain_type}** karakterindedir (${m.precip_mm} mm/yıl yağış, ${m.wind_ms} m/s rüzgar).${projNote}\n` +
    `• **Yapay Zeka Yatırım ve Üretim Önerisi:** GBDT modellerimize göre sahanın en güçlü potansiyeli **${best[0]} (${best[1]}/100)** alanındadır. GES kurulumunda **${eng.optimal_pv_tilt_deg}°** açıyla ~**${eng.est_pv_kwh_kwp} kWh/kWp**, tarımda ise **${eng.recommended_crops.slice(0, 3).join(", ")}** öne çıkmaktadır.\n` +
    `• **Mühendislik ve Afet Riski Notu:** ${riskNote}`
  );
}

export function buildGeminiPrompt(analysis, question, extra = {}) {
  const loc = analysis.location;
  const m = analysis.metrics;
  const sc = analysis.ai_scores;
  const eng = analysis.engineering;
  const lines = [
    "Sen TÜBİTAK 4006 Bilim Fuarı projesinde çalışan Fizik, Jeofizik ve İklimsel Yapay Zeka Uzmanısın.",
    `Konum: ${loc.province} (${loc.region})${extra.address ? ` · Adres: ${extra.address}` : ""}, Koordinat: ${analysis.coordinates.lat}K, ${analysis.coordinates.lon}D, Arazi: ${loc.terrain_type}.`,
    `Ölçümler: Yükselti ${m.elevation_m} m, Eğim ${m.slope_deg}° (%${m.slope_pct}, Bakı: ${m.aspect_name}), Yıllık Yağış ${m.precip_mm} mm, Rüzgar ${m.wind_ms} m/s (${m.wind_dir_name}), Sıcaklık ${m.temp_c}°C, Güneşlenme ${m.sunshine_h} sa/gün.`,
    `GBDT Uygunluk Skorları: RES=${sc.res}/100, GES=${sc.ges}/100 (Optimum açı ${eng.optimal_pv_tilt_deg}°, ~${eng.est_pv_kwh_kwp} kWh/kWp), Tarım=${sc.agri}/100 (Önerilen: ${eng.recommended_crops.slice(0, 4).join(", ")}), Heyelan/Erozyon Riski=${sc.risk}/100.`
  ];

  if (analysis.xai && analysis.xai.ges) {
    const topXai = (k) => (analysis.xai[k] || []).slice(0, 2).map((f) => `${f.label} ${f.impact >= 0 ? "+" : ""}${f.impact}`).join(", ");
    lines.push(`XAI Başlıca Etkenler: GES[${topXai("ges")}] | RES[${topXai("res")}] | Risk[${topXai("risk")}].`);
  }

  if (extra.parcel) {
    const p = extra.parcel;
    lines.push(
      `Parsel & 2035 Timestral-5M Özeti: Alan ${p.area_donum} dönüm (${p.area_m2} m²), GES kapasitesi ${p.ges_kwp} kWp (~${p.ges_mwh_yr} MWh/yıl, ~${p.households_eq} hane, ${p.co2_saved_tons} ton CO2/yıl), Yağmur suyu hasadı ${p.rainwater_tons} ton/yıl, 2035 medyan sıcaklık ${p.temp_2035}°C, 2035 yağış ${p.precip_2035} mm, Yeşil örtü ${p.veg_current}->${p.veg_2035}.`
    );
  }

  if (extra.compare && extra.compare.in_turkey) {
    const c = extra.compare;
    lines.push(
      `Kıyaslanan 2. Nokta: ${c.location.province} (${c.location.region}, ${c.metrics.elevation_m} m, eğim ${c.metrics.slope_deg}°, yağış ${c.metrics.precip_mm} mm, rüzgar ${c.metrics.wind_ms} m/s) · Skorlar: GES=${c.ai_scores.ges}, RES=${c.ai_scores.res}, Tarım=${c.ai_scores.agri}, Risk=${c.ai_scores.risk}.`
    );
  }

  if (extra.scenario && (extra.scenario.deltaTempC || extra.scenario.deltaPrecipPct)) {
    const s = extra.scenario;
    const dT = Number(s.deltaTempC || 0);
    const dP = Number(s.deltaPrecipPct || 0);
    lines.push(
      `Aktif 2035 İklim Senaryosu: Sıcaklık farkı ${dT >= 0 ? "+" : ""}${dT.toFixed(1)}°C, Yağış değişimi %${dP >= 0 ? "+" : ""}${dP}. Yanıtta bu iklim kaymasının etkilerini özellikle değerlendir.`
    );
  }

  if (Array.isArray(extra.history) && extra.history.length > 0) {
    const recent = extra.history
      .slice(-4)
      .map((h) => `${h.role === "user" ? "Kullanıcı" : "Uzman"}: ${String(h.text || "").slice(0, 220)}`)
      .join("\n");
    lines.push(`Önceki Sohbet Bağlamı:\n${recent}`);
  }

  if (question) {
    lines.push(`\nKullanıcı Sorusu: ${question}\nLütfen verilen gerçek ölçümlere, parsel ve 2035 verilerine dayanarak bilimsel, somut ve Türkçe 4-6 cümlede yanıtla. Gereksiz başlık veya selamlama kullanma.`);
  } else {
    lines.push("\nBu arazinin iklim/topoğrafya karakterini, en uygun yatırım/kullanım alanını (varsa 2035 etkisini) ve dikkat edilmesi gereken riskleri Türkçe 3 kısa maddede (• ile başlayarak) özetle.");
  }
  return lines.join("\n");
}

async function generateWithTimeout(genAI, model, contents, timeoutMs = GEMINI_TIMEOUT_MS) {
  let timer;
  try {
    return await Promise.race([
      genAI.models.generateContent({ model, contents }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Gemini timeout (${timeoutMs}ms)`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function handleAiCommentRequest(req, env = {}) {
  const {
    apiKey = "",
    gatewayBaseUrl = "",
    preferredModel = DEFAULT_GEMINI_MODEL,
    enforceOrigin = true,
    enforceRateLimit = true,
  } = env;

  if (enforceOrigin && !isAllowedOrigin(req)) {
    return Response.json(
      { error: "Yetkisiz kaynak (Origin) reddedildi." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rl = enforceRateLimit
    ? checkRateLimit(req)
    : { allowed: true, retrySec: 0, remaining: RATE_MAX_REQ, limit: RATE_MAX_REQ };

  const baseHeaders = {
    "Cache-Control": "no-store",
    "X-RateLimit-Limit": String(rl.limit),
    "X-RateLimit-Remaining": String(rl.remaining),
  };

  if (!rl.allowed) {
    return Response.json(
      { error: "Çok fazla istek gönderildi. Lütfen kısa süre sonra tekrar deneyin." },
      {
        status: 429,
        headers: { ...baseHeaders, "Retry-After": String(rl.retrySec) },
      }
    );
  }

  const { tooLarge, body } = await readBoundedJson(req, MAX_BODY_BYTES);
  if (tooLarge) {
    return Response.json(
      { error: "İstek boyutu güvenlik sınırını aşıyor." },
      { status: 413, headers: baseHeaders }
    );
  }
  if (!body || !body.analysis || !body.analysis.in_turkey) {
    return Response.json({ error: "Geçerli arazi analiz verisi gerekli." }, { status: 400, headers: baseHeaders });
  }

  const analysis = body.analysis;
  const rawQuestion = typeof body.question === "string" ? body.question.trim() : "";
  if (rawQuestion.length > MAX_QUESTION_LEN) {
    return Response.json(
      { error: `Soru en fazla ${MAX_QUESTION_LEN} karakter olabilir.` },
      { status: 400, headers: baseHeaders }
    );
  }

  const extra = {
    parcel: body.parcel && typeof body.parcel === "object" ? body.parcel : null,
    address: typeof body.address === "string" ? body.address.slice(0, 180) : "",
    compare: body.compare && typeof body.compare === "object" ? body.compare : null,
    scenario: body.scenario && typeof body.scenario === "object" ? body.scenario : null,
    history: Array.isArray(body.history) ? body.history.slice(-4) : [],
  };

  const cleanKey = String(apiKey || "").trim();
  const cleanPref = String(preferredModel || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const candidateModels = Array.from(new Set([cleanPref, ...FALLBACK_GEMINI_MODELS]));

  if (cleanKey || gatewayBaseUrl) {
    const prompt = buildGeminiPrompt(analysis, rawQuestion, extra);
    const genAI = cleanKey ? new GoogleGenAI({ apiKey: cleanKey }) : new GoogleGenAI({});
    for (const mdl of candidateModels) {
      try {
        const result = await generateWithTimeout(genAI, mdl, prompt, GEMINI_TIMEOUT_MS);
        const text = result.text?.trim();
        if (text) {
          return Response.json(
            {
              mode: "gemini_live",
              model: mdl,
              env_configured: Boolean(cleanKey),
              text,
            },
            { headers: baseHeaders }
          );
        }
      } catch (err) {
        console.error(`Gemini model (${mdl}) error, trying fallback:`, err?.message || err);
      }
    }
  }

  return Response.json(
    {
      mode: "hybrid_expert",
      env_configured: Boolean(cleanKey),
      text: buildFallbackExpertReport(analysis, rawQuestion, extra),
    },
    { headers: baseHeaders }
  );
}
