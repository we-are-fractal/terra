<div align="center">
  <br />
  <img src="public/img/logo-horizontal.svg" alt="terra." width="340" />
  <br /><br />
  <p>
    Türkiye geneli için gerçek SRTM topoğrafyası, Overture Maps 3D bina geometrileri,<br />
    iklim projeksiyonları ve yer bilimleri simülasyonlarını birleştiren tarayıcı içi 3D atlas.
  </p>
  <p>
    <a href="https://terra-tr.vercel.app"><strong>Canlı Atlası Aç (terra-tr.vercel.app) →</strong></a>
    &nbsp;·&nbsp;
    <a href="#ozellikler">Özellikler</a>
    &nbsp;·&nbsp;
    <a href="#veri-ve-mimari">Mimari</a>
    &nbsp;·&nbsp;
    <a href="#yerel-kurulum">Kurulum</a>
  </p>
  <br />
  <img src="public/img/og-preview.png" alt="terra. önizleme" width="760" />
</div>

<br />

<a id="ozellikler"></a>

## Özellikler

- **3D Topoğrafya ve Gerçek Bina Şekilleri:** Özel WebGL kabartma motoru, `340×160` çözünürlüklü gerçek SRTM Sayısal Yükselti Modeli (DEM) üzerinde 9 etkileşimli katman (*Fiziki, Eğim, Sıcaklık, Yağış, Rüzgâr, GES, RES, Tarım, Afet*) çizer. Yakınlaşıldığında **Overture Maps Global Buildings PMTiles v3** (`building` + 3D `building_part`) ve **OpenFreeMap MVT** karoları saf JavaScript ile akıtılır; köşe koruyucu Visvalingam–Whyatt / RDP sadeleştirmesi, Türk kırma çatısı (`hip`), 3 kademeli yarım küre Osmanlı kubbesi (`dome`), minare külahı (`pyramid`) ve haritalanmamış yapılar için BFS + Minimum-Alan OBB uydu çatı konturu ile gerçek poligonlar üretilir.
- **Uydu, Parsel ve CBS Araçları:** MapLibre GL tabanlı uydu/parsel görünümünde çokgen arazi çizimi, RainViewer canlı yağış radarı, sürükle-bırak `GeoJSON / KML / GPX / CSV` içe aktarma, `DD / DMS / UTM` koordinat dönüşümü, kayıtlı konumlar, GPS konum bulma (`Konumum`), 7 günlük Open-Meteo hava tahmini ile GeoJSON, CSV ve yazdırılabilir PDF rapor dışa aktarımı.
- **3D Yer Bilimleri Simülasyon Stüdyosu:**
  - **Sismoloji & Tsunami:** 12 MTA diri fay zonunda Wells & Coppersmith (1994) sonlu fay kırılması, Akkar vd. (2014) Anadolu GMPE, Wald & Allen (2007) $V_{S30}$ zemin büyütmesi, canlı EMSC/USGS Türkiye depremleri, HAZUS/TBDY 2018 yapı kırılganlığı ve sığ-su tsunami dalgası.
  - **Atmosfer & Doğa:** Rüzgâr yönlü 3D yağış, vadi sel birikimi, Canadian FWI tabanlı 3D orman yangını, 24 saat gece/gündüz şehir ışıkları, mevsimsel kar sınırı ve jeolojik zaman (−65 My → +25 My) levha hareketi.
- **Açıklanabilir Makine Öğrenmesi & 2035 Projeksiyonu:** Tarayıcıda sıfır gecikmeyle çalışan 4 ayrı *Gradient Boosted Decision Trees* (GBDT) uygunluk modeli (XAI faktör katkılarıyla), Web Worker üzerinde quantize edilmiş Mistral `Timestral-5M` 2025–2035 olasılıksal iklim projeksiyonu (`P10–P90`) ve isteğe bağlı Gemini bağlamsal analiz danışmanı.

---

## Model Doğrulama Metrikleri

Tüm GBDT uygunluk modelleri hem 5-Katlı Çapraz Doğrulama (5-Fold CV) hem de mekansal sızıntıyı önleyen Mekansal Blok CV (Spatial Block CV) ile doğrulanmıştır:

| Model | 5-Fold CV $R^2$ | Mekansal Blok CV $R^2$ | Çıktı |
| :--- | :---: | :---: | :--- |
| **Güneş Enerjisi (GES)** | `0.9767` | `0.9594` | Uygunluk skoru, optimum panel eğimi, kWh/kWp |
| **Rüzgâr Enerjisi (RES)** | `0.9798` | `0.9573` | Uygunluk skoru, 80 m güç yoğunluğu (W/m²) |
| **Tarımsal Üretim** | `0.9901` | `0.9870` | Uygunluk skoru, iklim-rakım uyumlu ürün önerisi |
| **Heyelan & Erozyon Riski** | `0.9865` | `0.9695` | Eğim-yağış-bakı birleşik afet risk indeksi |

---

<a id="veri-ve-mimari"></a>

## Veri Kaynakları ve Mimari

| Katman | Veri Kaynağı | İşleme / Motor |
| :--- | :--- | :--- |
| **Yükselti & Sınırlar** | AWS Terrarium SRTM (`z=7`), GADM 4.1 | `public/js/webgl_terrain.js` (WebGL 1.0, ~108k üçgen) |
| **Gerçek 3D Binalar** | Overture Maps `buildings.pmtiles` (OSM + Microsoft ML + Google Open Buildings) | `public/js/osm_city_engine.js` (Saf JS PMTiles v3 + `DecompressionStream`) |
| **Yollar, Su & Yer Adları** | OpenFreeMap Planet MVT, ArcGIS World Imagery | `public/js/osm_city_engine.js` (Saf JS MVT v2 / Protobuf) |
| **İklim & Hava** | ERA5 uzun dönem normalleri, Open-Meteo, RainViewer | `public/js/ml_predictor.js`, `public/js/live_map.js` |
| **2035 Projeksiyonu** | `mistralai/Timestral-5M` (8-bit quantize ağırlıklar) | `public/js/timestral_worker.js` (Arka plan Web Worker) |
| **Canlı Depremler** | EMSC / USGS gerçek zamanlı akış | `api/live-earthquakes.mjs`, `public/js/earth_sim.js` |
| **Danışman API** | Gemini (`gemini-3.5-flash-lite`) + çevrimdışı uzman motor | `lib/ai-comment-core.mjs`, `api/ai-comment.mjs`, `baslat.py` |

---

<a id="yerel-kurulum"></a>

## Yerel Kurulum

Ek Python paketi gerektirmez; proje yerel ağda tek komutla çalışır ve çevrimdışı PWA desteği içerir:

```bash
git clone https://github.com/we-are-fractal/terra.git
cd terra
cp .env.example .env   # İsteğe bağlı: GEMINI_API_KEY ekleyin
python3 baslat.py
```

Ardından tarayıcınızda `http://localhost:8080` adresini açın.

### Ortam Değişkenleri (`.env` / Vercel)

`GEMINI_API_KEY` tanımlı değilse yerleşik çevrimdışı uzman analiz motoru otomatik olarak devreye girer:

```env
GEMINI_API_KEY=buraya_gemini_api_anahtarinizi_yazin
GEMINI_MODEL=gemini-3.5-flash-lite
```

---

## Proje Yapısı

```text
terra/
├── api/
│   ├── ai-comment.mjs          # Vercel Gemini / uzman danışman uç noktası
│   └── live-earthquakes.mjs    # Son 72 saat EMSC/USGS deprem akışı
├── config/
│   └── ai-config.json          # Ortak model ve limit yapılandırması
├── lib/
│   └── ai-comment-core.mjs     # Ortak prompt, hız sınırı ve yedek uzman motoru
├── public/
│   ├── index.html              # Uygulama kabuğu
│   ├── manifest.json           # PWA bildirimi
│   ├── sw.js                   # Çevrimdışı Service Worker
│   ├── css/                    # styles.css, print.css
│   ├── data/                   # SRTM grid, GBDT ağırlıkları, Timestral-5M q8
│   ├── img/                    # logo-mark.svg, logo-horizontal.svg, og-preview.png
│   └── js/
│       ├── webgl_terrain.js    # WebGL 3D Türkiye kabartma ve atmosfer motoru
│       ├── osm_city_engine.js  # Overture PMTiles v3 + OpenFreeMap MVT + CV çatı konturu
│       ├── earth_sim.js        # MTA fayları, GMPE sismoloji, yangın, yağış, jeoloji
│       ├── ml_predictor.js     # GBDT çıkarım, XAI, MCDA, yükselti kesiti
│       ├── timestral_engine.js # Mistral Timestral-5M 2035 projeksiyon yöneticisi
│       ├── live_map.js         # MapLibre GL uydu, parsel çizimi, RainViewer radarı
│       ├── search_parcel.js    # Adres/koordinat arama, CBS içe/dışa aktarım
│       └── app.js              # Uygulama durumu ve arayüz denetleyicisi
├── baslat.py                   # Tek dosyalık yerel HTTP + API sunucusu
└── vercel.json                 # Güvenlik başlıkları, CSP ve Vercel yönlendirmesi
```

---

<p align="center">
  <sub>TÜBİTAK 4006 Bilim Fuarı kapsamında geliştirilmiştir · <a href="https://terra-tr.vercel.app">terra-tr.vercel.app</a></sub>
</p>
