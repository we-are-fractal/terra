<p align="center">
  <img src="public/img/logo-horizontal.svg" alt="TÜR·3D İKLİM" width="380" />
</p>

<h1 align="center">TÜR·3D İKLİM — 3D Türkiye Topoğrafya, Arazi ve Yapay Zeka Karar Destek Sistemi</h1>

<p align="center">
  <strong>TÜBİTAK 4006 Bilim Fuarı Projesi</strong><br/>
  Gerçek SRTM Sayısal Yükselti Modeli (DEM), Horn (3×3 GIS) eğim-bakı analizi, GBDT makine öğrenmesi uygunluk modelleri, Mistral AI <code>Timestral-5M</code> 2035 olasılıksal projeksiyonu ve üretken yapay zeka danışmanı.
</p>

<p align="center">
  <a href="https://turkiye-3d-iklim-ai.vercel.app"><strong>Canlı Uygulamayı Aç (turkiye-3d-iklim-ai.vercel.app) →</strong></a>
</p>

---

## Özellikler

- **Hibrit 3D Harita Motoru:**
  - **3D Harita (WebGL):** AWS Terrarium SRTM (`z=7`) gerçek yükselti verisi ve GADM 4.1 resmi Türkiye sınırlarından üretilmiş, çevrimdışı PWA olarak da çalışabilen 340×160 çözünürlüklü (~108.000 üçgen) özel WebGL 3D kabartma harita ve 9 etkileşimli katman (*Fiziki, Eğim, Sıcaklık, Yağış, Rüzgar, GES, RES, Tarım, Afet*), mevsimsel güneş açısı, çok kriterli saha filtresi (MCDA), 2035 iklim senaryosu ve 3D yükselti kesiti.
  - **Uydu ve Parsel Görünümü (MapLibre GL):** Sokak, bina ve parsel düzeyinde 3D uydu yakınlaştırması, dönüm seçimi, geri al (Undo) destekli çokgen arazi sınırı çizimi ve GeoJSON dışa aktarımı.
- **Anlık Nokta ve Arazi Analizi:** Haritada tıklanan veya aranan herhangi bir koordinat/adres için **yükselti (`m`)**, **eğim (`°` ve `%`)**, **yamaç bakısı**, **yıllık ortalama yağış (`mm`)** ve **hakim rüzgar hızı/yönü (`m/s`, `km/sa`)** hesabı.
- **Açıklanabilir Makine Öğrenmesi (GBDT + XAI + Mekansal Doğrulama):** Python ile eğitilmiş, 5-Katlı Çapraz Doğrulama (5-Fold CV), Mekansal Blok CV (Spatial Block CV) ve 5 gerçek Türkiye referans sahasında doğrulanmış 4 ayrı *Gradient Boosted Decision Trees* modeli:
  - **Güneş Enerjisi (GES):** 5-Fold $R^2 = 0.9767$ · Mekansal $R^2 = 0.9594$
  - **Rüzgar Enerjisi (RES):** 5-Fold $R^2 = 0.9798$ · Mekansal $R^2 = 0.9573$
  - **Tarımsal Üretim Uygunluğu:** 5-Fold $R^2 = 0.9901$ · Mekansal $R^2 = 0.9870$
  - **Heyelan ve Erozyon Afet Riski:** 5-Fold $R^2 = 0.9865$ · Mekansal $R^2 = 0.9695$
- **Mistral AI `Timestral-5M` ile 2035 İklim Projeksiyonu:** 192 aylık geçmiş seriyi 32'lik yamalarla analiz ederek 2025–2035 dönemi için 21 olasılıksal kantil (`P10–P90` güven bandı) üreten tarayıcı içi Web Worker çıkarım motoru ve etkileşimli grafik nokta ipuçları.
- **Tam Bağlamlı Üretken Yapay Zeka Danışmanı:** Parsel kapasitesi, 2035 Timestral tahminleri, XAI faktörleri ve kıyaslama bağlamını bilen sohbet geçmişli canlı Gemini uzman değerlendirmesi ve çevrimdışı yedek uzman motoru.

---

## Yerel Kurulum ve Çalıştırma

### 1. Python ile Tek Komutta Başlatma (Ek Paket Gerektirmez)

```bash
git clone <repo-url>
cd turkiye-3d-iklim
cp .env.example .env   # İsteğe bağlı: GEMINI_API_KEY ekleyin
python3 baslat.py
```

Tarayıcınızda **`http://localhost:8080`** adresini açın.

### 2. Ortam Değişkenleri (`.env` / Vercel)

Üretken yapay zeka soru-cevap modülü için sunucu ortamında aşağıdaki değişkenleri tanımlayabilirsiniz (tanımlanmadığında yerleşik **Uzman AI** otomatik devreye girer):

```env
GEMINI_API_KEY=buraya_gemini_api_anahtarinizi_yazin
GEMINI_MODEL=gemini-3.8-flash
```

---

## Proje Yapısı

```text
├── api/ai-comment.mjs          # Vercel Node.js Fluid Compute sunucusuz Gemini AI uç noktası
├── baslat.py                   # Yerel Python sunucusu ve çevrimdışı/hibrit analiz API'si
├── ml/train_models.py          # 4 GBDT uygunluk/risk modelinin eğitim ve 5-Fold CV betiği
├── public/                     # Ön yüz (WebGL 3D motoru, Timestral Worker, veri setleri ve stiller)
├── scripts/                    # Gerçek SRTM/GADM veri işleme ve Timestral Q8 ağırlık aktarım betikleri
├── DESIGN.md                   # Kartografik tasarım sistemi dokümantasyonu
└── TUBITAK_4006_REHBERI.md     # TÜBİTAK 4006 başvuru ve jüri sunum rehberi
```
