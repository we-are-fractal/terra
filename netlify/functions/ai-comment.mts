import type { Config, Context } from "@netlify/functions";
import { GoogleGenAI } from "@google/genai";

const MAX_QUESTION_LEN = 400;

interface AnalysisPayload {
  in_turkey?: boolean;
  coordinates: { lat: number; lon: number };
  location: { province: string; region: string; terrain_type: string };
  metrics: {
    elevation_m: number;
    slope_deg: number;
    slope_pct: number;
    aspect_name: string;
    precip_mm: number;
    wind_ms: number;
    wind_dir_name: string;
    temp_c: number;
    sunshine_h: number;
  };
  ai_scores: { res: number; ges: number; agri: number; risk: number };
  xai?: Record<string, { label: string; impact: number }[]>;
  engineering: {
    optimal_pv_tilt_deg: number;
    est_pv_kwh_kwp: number;
    wind_power_80m_wm2: number;
    recommended_crops: string[];
  };
}

interface ExtraContext {
  parcel?: {
    area_donum?: number;
    area_m2?: number;
    ges_kwp?: number;
    ges_mwh_yr?: number;
    households_eq?: number;
    co2_saved_tons?: number;
    rainwater_tons?: number;
    water_balance_pct?: number;
    temp_2035?: number;
    temp_2035_range?: [number, number];
    precip_2035?: number;
    veg_current?: number;
    veg_2035?: number;
  } | null;
  address?: string;
  compare?: AnalysisPayload | null;
  history?: { role?: string; text?: string }[];
}

function buildFallbackExpertReport(analysis: AnalysisPayload, question: string, extra: ExtraContext = {}, note = ""): string {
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
    if (["heyelan", "afet", "erozyon", "sel", "risk"].some((w) => q.includes(w))) {
      const riskLvl = sc.risk >= 65 ? "YÜKSEK" : sc.risk >= 38 ? "ORTA" : "DÜŞÜK";
      return (
        `${note}**Doğal Afet (Heyelan & Erozyon) Değerlendirmesi:** Yapay zeka modelimiz bu noktada **${sc.risk}/100 (${riskLvl})** risk skoru hesaplamıştır. ` +
        `**${m.slope_deg}°** eğim ile **${m.precip_mm} mm/yıl** yağışın birlikte etkisi ${sc.risk >= 55 ? "yamaç doygunluğunu artırarak heyelan tehlikesi oluşturmaktadır; drenaj ve teraslama önerilir." : "kontrol edilebilir düzeydedir."}`
      );
    }
  }

  const sectors: [string, number][] = [
    ["Güneş Enerjisi (GES)", sc.ges],
    ["Rüzgar Enerjisi (RES)", sc.res],
    ["Tarımsal Üretim", sc.agri],
  ];
  sectors.sort((a, b) => b[1] - a[1]);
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
    `• **Yapay Zeka Yatırım & Üretim Önerisi:** GBDT modellerimize göre sahanın en güçlü potansiyeli **${best[0]} (${best[1]}/100)** alanındadır. GES kurulumunda **${eng.optimal_pv_tilt_deg}°** açıyla ~**${eng.est_pv_kwh_kwp} kWh/kWp**, tarımda ise **${eng.recommended_crops.slice(0, 3).join(", ")}** öne çıkmaktadır.\n` +
    `• **Mühendislik ve Afet Riski Notu:** ${riskNote}`
  );
}

function buildGeminiPrompt(analysis: AnalysisPayload, question: string, extra: ExtraContext): string {
  const loc = analysis.location;
  const m = analysis.metrics;
  const sc = analysis.ai_scores;
  const eng = analysis.engineering;
  const lines = [
    "Sen TÜBİTAK 4006 Bilim Fuarı projesinde çalışan Coğrafi ve İklimsel Yapay Zeka Uzmanısın.",
    `Konum: ${loc.province} (${loc.region})${extra.address ? ` · Adres: ${extra.address}` : ""}, Koordinat: ${analysis.coordinates.lat}K, ${analysis.coordinates.lon}D, Arazi: ${loc.terrain_type}.`,
    `Ölçümler: Yükselti ${m.elevation_m} m, Eğim ${m.slope_deg}° (%${m.slope_pct}, Bakı: ${m.aspect_name}), Yıllık Yağış ${m.precip_mm} mm, Rüzgar ${m.wind_ms} m/s (${m.wind_dir_name}), Sıcaklık ${m.temp_c}°C, Güneşlenme ${m.sunshine_h} sa/gün.`,
    `GBDT Uygunluk Skorları: RES=${sc.res}/100, GES=${sc.ges}/100 (Optimum açı ${eng.optimal_pv_tilt_deg}°, ~${eng.est_pv_kwh_kwp} kWh/kWp), Tarım=${sc.agri}/100 (Önerilen: ${eng.recommended_crops.slice(0, 4).join(", ")}), Heyelan/Erozyon Riski=${sc.risk}/100.`
  ];

  if (analysis.xai && analysis.xai.ges) {
    const topXai = (k: string) =>
      (analysis.xai?.[k] || []).slice(0, 2).map((f) => `${f.label} ${f.impact >= 0 ? "+" : ""}${f.impact}`).join(", ");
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

export default async (req: Request, _context: Context) => {
  const body = await req.json().catch(() => null);
  if (!body || !body.analysis || !body.analysis.in_turkey) {
    return Response.json({ error: "Geçerli arazi analiz verisi gerekli." }, { status: 400 });
  }

  const analysis = body.analysis as AnalysisPayload;
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (question.length > MAX_QUESTION_LEN) {
    return Response.json({ error: `Soru en fazla ${MAX_QUESTION_LEN} karakter olabilir.` }, { status: 400 });
  }

  const extra: ExtraContext = {
    parcel: body.parcel && typeof body.parcel === "object" ? body.parcel : null,
    address: typeof body.address === "string" ? body.address.slice(0, 180) : "",
    compare: body.compare && typeof body.compare === "object" ? (body.compare as AnalysisPayload) : null,
    history: Array.isArray(body.history) ? body.history.slice(-4) : []
  };

  const geminiApiKey = Netlify.env.get("GEMINI_API_KEY");
  const gatewayBaseUrl = Netlify.env.get("GOOGLE_GEMINI_BASE_URL");
  const preferredModel = Netlify.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite";
  const candidateModels = Array.from(
    new Set([preferredModel, "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-flash-lite-latest"])
  );

  if (geminiApiKey || gatewayBaseUrl) {
    const prompt = buildGeminiPrompt(analysis, question, extra);
    const genAI = geminiApiKey ? new GoogleGenAI({ apiKey: geminiApiKey }) : new GoogleGenAI({});
    for (const mdl of candidateModels) {
      try {
        const result = await genAI.models.generateContent({
          model: mdl,
          contents: prompt,
        });
        const text = result.text?.trim();
        if (text) {
          return Response.json({
            mode: "gemini_live",
            model: mdl,
            env_configured: Boolean(geminiApiKey),
            text,
          });
        }
      } catch (err) {
        console.warn(`Gemini model (${mdl}) yanıt vermedi, sıradaki model deneniyor:`, err);
      }
    }
  }

  return Response.json({
    mode: "hybrid_expert",
    env_configured: Boolean(geminiApiKey),
    text: buildFallbackExpertReport(analysis, question, extra),
  });
};

export const config: Config = {
  path: "/api/ai-comment",
  method: "POST",
  rateLimit: {
    windowLimit: 30,
    windowSize: 60,
    aggregateBy: ["ip", "domain"],
  },
};
