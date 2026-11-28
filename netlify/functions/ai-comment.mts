import type { Config, Context } from "@netlify/functions";
import { GoogleGenAI } from "@google/genai";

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
  engineering: {
    optimal_pv_tilt_deg: number;
    est_pv_kwh_kwp: number;
    wind_power_80m_wm2: number;
    recommended_crops: string[];
  };
}

function buildFallbackExpertReport(analysis: AnalysisPayload, question: string, note = ""): string {
  const loc = analysis.location;
  const m = analysis.metrics;
  const sc = analysis.ai_scores;
  const eng = analysis.engineering;
  const q = (question || "").toLowerCase().trim();

  if (q) {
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
    if (["güneş", "ges", "panel", "solar"].some((w) => q.includes(w))) {
      return (
        `${note}**Güneş Enerjisi (GES) Analizi (${loc.province}):** Günlük ortalama **${m.sunshine_h} saat** güneşlenme ve yıllık **${m.precip_mm} mm** yağış rejimiyle ` +
        `GES uygunluk skoru **${sc.ges}/100** olarak hesaplanmıştır. Paneller **${eng.optimal_pv_tilt_deg}°** sabit güney eğimle yerleştirildiğinde ` +
        `yıllık tahmini **${eng.est_pv_kwh_kwp} kWh/kWp** elektrik üretimi beklenir.`
      );
    }
    if (["tarım", "ürün", "ekim", "bitki", "toprak", "ağaç"].some((w) => q.includes(w))) {
      return (
        `${note}**Tarımsal Uygunluk Analizi (${loc.province}):** **${m.elevation_m} m** rakım, **${m.temp_c}°C** ortalama sıcaklık ve **${m.precip_mm} mm** yağış ` +
        `koşullarında tarımsal uygunluk skoru **${sc.agri}/100** olarak tahmin edilmiştir. Önerilen başlıca ürünler: **${eng.recommended_crops.join(", ")}**.`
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

  return (
    `${note}• **Topoğrafik ve İklimsel Karakter:** ${loc.province} (${loc.region}) sınırlarındaki bu arazi **${m.elevation_m} m** rakımda, **${loc.terrain_type}** karakterindedir (${m.precip_mm} mm/yıl yağış, ${m.wind_ms} m/s rüzgar).\n` +
    `• **Yapay Zeka Yatırım & Üretim Önerisi:** GBDT modellerimize göre sahanın en güçlü potansiyeli **${best[0]} (${best[1]}/100)** alanındadır. GES kurulumunda **${eng.optimal_pv_tilt_deg}°** açıyla ~**${eng.est_pv_kwh_kwp} kWh/kWp**, tarımda ise **${eng.recommended_crops.slice(0, 3).join(", ")}** öne çıkmaktadır.\n` +
    `• **Mühendislik ve Afet Riski Notu:** ${riskNote}`
  );
}

export default async (req: Request, _context: Context) => {
  const body = await req.json().catch(() => null);
  if (!body || !body.analysis || !body.analysis.in_turkey) {
    return Response.json({ error: "Geçerli arazi analiz verisi gerekli." }, { status: 400 });
  }

  const analysis = body.analysis as AnalysisPayload;
  const question = typeof body.question === "string" ? body.question.trim() : "";

  const geminiApiKey = Netlify.env.get("GEMINI_API_KEY");
  const gatewayBaseUrl = Netlify.env.get("GOOGLE_GEMINI_BASE_URL");
  const preferredModel = Netlify.env.get("GEMINI_MODEL") || "gemini-3.8-flash";
  const candidateModels = Array.from(
    new Set([preferredModel, "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.5-flash-lite"])
  );

  // GEMINI_API_KEY ortam değişkeni (veya Netlify AI Gateway) tanımlıysa canlı Gemini çağrısı yap
  if (geminiApiKey || gatewayBaseUrl) {
    const loc = analysis.location;
    const m = analysis.metrics;
    const sc = analysis.ai_scores;

    let prompt =
      `Sen TÜBİTAK 4006 Bilim Fuarı projesinde çalışan Coğrafi ve İklimsel Yapay Zeka Uzmanısın.\n` +
      `Konum: ${loc.province} (${loc.region}), Koordinat: ${analysis.coordinates.lat}K, ${analysis.coordinates.lon}D, Arazi: ${loc.terrain_type}.\n` +
      `Ölçümler: Yükselti ${m.elevation_m} m, Eğim ${m.slope_deg}° (%${m.slope_pct}, Bakı: ${m.aspect_name}), ` +
      `Yıllık Yağış ${m.precip_mm} mm, Rüzgar ${m.wind_ms} m/s (${m.wind_dir_name}), Sıcaklık ${m.temp_c}°C, Güneşlenme ${m.sunshine_h} sa/gün.\n` +
      `Makine Öğrenmesi (GBDT) Skorları: RES=${sc.res}/100, GES=${sc.ges}/100, Tarım=${sc.agri}/100, Heyelan/Erozyon Riski=${sc.risk}/100.\n`;

    if (question) {
      prompt += `\nKullanıcı Sorusu: ${question}\nLütfen bilimsel, anlaşılır ve Türkçe olarak 4-6 cümlede yanıtla.`;
    } else {
      prompt += `\nBu arazinin iklim/topoğrafya karakterini, en uygun yatırım/kullanım alanını ve dikkat edilmesi gereken riskleri Türkçe 3 kısa maddede özetle.`;
    }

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
    text: buildFallbackExpertReport(analysis, question),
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
