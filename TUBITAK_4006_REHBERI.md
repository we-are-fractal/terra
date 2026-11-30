# 🎓 TÜBİTAK 4006 Bilim Fuarı Proje Rehberi ve Başvuru Metni

## 1. Proje Bilgileri Önerisi
- **Önerilen Proje Adı:** *TÜR-3D İKLİM AI: Türkiye'nin 3 Boyutlu Topoğrafya ve İklim Verileri Üzerinden Yapay Zeka Destekli Çok Amaçlı Karar Destek Sistemi*
- **Tematik Alan:** Yapay Zeka / Yenilenebilir Enerji / Ekoloji ve Akıllı Tarım / Doğal Afetler ve Afet Yönetimi
- **Proje Türü:** Tasarım / Araştırma-Geliştirme Projesi (Bilişim & Coğrafya Disiplinlerarası)

---

## 2. Başvuru Formu İçin Hazır Bilimsel Bölümler

### 🎯 Amaç
Türkiye, kısa mesafelerde yükselti (0 m – 5.137 m), eğim ve bakı özelliklerinin çok keskin değiştiği dağlık ve engebeli bir coğrafyaya sahiptir. Bu nedenle Güneş Enerjisi Santrali (GES), Rüzgar Enerjisi Santrali (RES), tarımsal ürün seçimi ve heyelan/erozyon risk analizi gibi kritik kararlar yalnızca il merkezi ortalamalarına bakılarak verilemez. Bu projenin amacı; Türkiye'nin 3 boyutlu sayısal arazi modeli üzerinde tıklanan **herhangi bir koordinatın** yükselti, eğim, bakı, yıllık ortalama yağış ve rüzgar verilerini anlık hesaplayan ve **Makine Öğrenmesi (Gradient Boosted Decision Trees - GBDT)** modelleriyle 4 farklı alanda uygunluk/risk tahmini üreten etkileşimli bir karar destek yazılımı geliştirmektir.

### 🔬 Yöntem
1. **Coğrafi ve Klimatolojik Veri Modelleme:** AWS Terrarium SRTM (`z=7`) gerçek uydu yükselti verisi, GADM 4.1 resmi Türkiye sınırları ve 81 il meteoroloji/ERA5 iklim verileri birleştirilerek **340×160** çözünürlüklü (~54.400 düğüm, ~108.000 üçgen) Sayısal Yükselti Modeli (DEM) ve orografik düzeltmeli iklim ızgarası üretilmiştir.
2. **Eğim ve Bakı Algoritması:** Coğrafi Bilgi Sistemlerinde (CBS/GIS) standart kabul edilen **Horn (3×3 komşuluk türevi)** yöntemiyle her noktanın derece (`°`) ve yüzde (`%`) cinsinden eğimi ile yamaç bakısı hesaplanmıştır.
3. **Yapay Zeka (Makine Öğrenmesi) Eğitimi:** 2.400 coğrafi örneklem üzerinde Python kullanılarak **Gradient Boosted Decision Trees (GBDT - Gradyan Artırımlı Karar Ağaçları)** algoritmasıyla 4 ayrı regresyon modeli eğitilmiş; hem **5-Katlı Rastgele Çapraz Doğrulama (5-Fold CV)** hem de komşu piksel sızıntısını önleyen **Mekansal Blok Çapraz Doğrulama (Spatial Block CV)** ve **5 Gerçek Referans Saha Doğrulaması** ile test edilmiştir:
   - **RES Potansiyel Modeli:** 5-Fold $R^2 = 0.9798$ ($\text{MAE} = 1.40$) · Mekansal Blok $R^2 = 0.9573$
   - **GES Potansiyel Modeli:** 5-Fold $R^2 = 0.9767$ ($\text{MAE} = 2.03$) · Mekansal Blok $R^2 = 0.9594$
   - **Akıllı Tarım Uygunluk Modeli:** 5-Fold $R^2 = 0.9901$ ($\text{MAE} = 1.87$) · Mekansal Blok $R^2 = 0.9870$
   - **Heyelan ve Erozyon Afet Risk Modeli:** 5-Fold $R^2 = 0.9865$ ($\text{MAE} = 1.45$) · Mekansal Blok $R^2 = 0.9695$
4. **Zaman Serisi Temel Modeli (Mistral AI Timestral-5M):** Arazilerin **2025–2035** yılları arasındaki çok-değişkenli (sıcaklık, yağış, yeşil örtü) gelecek projeksiyonu için Mistral AI'ın Ekim 2026'da yayınladığı **Timestral-5M (`mistralai/Timestral-5M`)** açık ağırlıklı zaman serisi temel modeli (5.21 milyon parametre, 8 katmanlı *Decoupled Horizon Forecasting* yama-tabanlı Transformer) 8-bit satır-bazlı kuantizasyonla doğrudan uygulamaya gömülmüştür. Model, 192 aylık geçmiş seriyi 32'lik yamalar halinde okuyarak tek geçişte **21 ayrı olasılıksal kantil** (medyan P50 ve P10–P90 güven aralığı fanı) üretmektedir.
5. **Açıklanabilir Yapay Zeka (XAI) ve Hibrit Mimari:** Jüri ve kullanıcıların yapay zekanın kararını şeffaf biçimde görebilmesi için her tahminde hangi coğrafi faktörün skoru kaç puan artırdığı veya düşürdüğü hesaplanmaktadır. Ayrıca sistem hem çevrimdışı PWA (WebGL 3D Kabartma Modeli + Service Worker önbelleği) hem de çevrimiçi (MapLibre 3D Uydu + Open-Meteo SRTM/ERA5 API) hibrit yapıda çalışmaktadır.

---

## 3. Projeyi Çalıştırma Adımları

Bilgisayarınızda hiçbir ek paket kurulumuna gerek olmadan doğrudan Python 3 ile başlatabilirsiniz:

```bash
cd turkiye-3d-iklim-ai
python3 baslat.py
```

Ardından tarayıcınızda **`http://localhost:8080`** adresini açın.

### Veri Setini ve Yapay Zeka Modellerini Yeniden Eğitmek İsterseniz:
```bash
python3 scripts/build_turkey_dataset.py
python3 ml/train_models.py
```

---

## 4. Fuar Standında Jüriye Yapılabilecek Etkileyici Demo Senaryosu
1. **3D Katmanları Gösterin:** Üstteki butonlardan sırasıyla *Fiziki Yükselti*, *Eğim*, *Yıllık Yağış*, *Rüzgar Hızı* ve *AI Güneş / AI Afet Riski* katmanlarına tıklayarak tüm Türkiye'nin 3 boyutlu kabartma üzerinde nasıl değiştiğini gösterin.
2. **Karşılaştırma Modunu Açın (`⚖️ Karşılaştır`):**
   - İlk nokta olarak **Rize / Kaçkar yamaçlarına** tıklayın (yüksek yağış ~2200 mm, dik eğim, yüksek heyelan riski, çay/fındık önerisi).
   - İkinci nokta olarak **Konya / Karapınar** veya **Şanlıurfa / Harran Ovası**'na tıklayın (düz eğim, düşük yağış, 90+ puan AI Güneş Enerjisi potansiyeli!).
   - Ardından **Çanakkale Boğazı / Bozcaada**'ya tıklayarak rüzgar hızının ve AI RES skorunun nasıl zirveye çıktığını gösterin.
3. **Açıklanabilir Yapay Zekayı (XAI) Gösterin:** Sağ panelde yapay zekanın neden bu puanı verdiğini gösteren `+ / - puan` faktör katkısını ve `🎓 TÜBİTAK 4006 & AI Modeli` penceresindeki $R^2$ doğruluk oranlarını jüriye sunun.
