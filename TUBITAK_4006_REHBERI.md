# TÜBİTAK 4006 / 2204-A Fizik Proje Rehberi ve Başvuru Metni

## 1. Proje Kimliği (Fizik Alanı Konumlandırması)

- **Önerilen Proje Adı:** *TÜR·3D İKLİM AI: Türkiye Topoğrafyası Üzerinde Çok-Fizikli (Dalga, Akışkan, Termodinamik ve Enerji) 3B Hesaplamalı Fizik Laboratuvarı ve Açıklanabilir Yapay Zeka Modeli*
- **Ana Bilim Alanı:** **Fizik** *(Hesaplamalı Fizik · Jeofizik ve Dalga Mekaniği · Akışkanlar ve Enerji Fiziği · Atmosfer Termodinamiği)*
- **Tematik Alan:** Yenilenebilir Enerji · Doğal Afetler ve Afet Yönetimi · İklim Değişikliği ve Sürdürülebilirlik · Yapay Zeka Destekli Bilimsel Modelleme
- **Proje Türü:** Araştırma / Tasarım Projesi
- **Canlı Uygulama:** https://turkiye-3d-iklim-ai.vercel.app

---

## 2. Amaç ve Problem Tanımı

Türkiye, kısa mesafelerde yükselti (`0 m – 5.137 m`), yamaç eğimi, yerel zemin dalga hızı ($V_{S30}$) ve atmosferik yoğunluk gibi fiziksel büyüklüklerin keskin biçimde değiştiği bir coğrafyadır. Bu fiziksel sistemleri (deprem dalga yayılımı, sığ-su tsunami, rüzgâr sınır tabakası güç yoğunluğu, güneş ışınım geometrisi, adiyabatik sıcaklık düşümü, yamaç stabilitesi ve yangın–yağış ısı transferi) okul laboratuvarında gerçek ölçekle kurmak mümkün değildir.

**Amaç:** Gerçek NASA SRTM sayısal yükselti verisi (`340×160 DEM`, ~54.400 düğüm), Copernicus ERA5 iklim verisi ve MTA Türkiye Diri Fay geometrisi üzerinde temel fizik denklemlerini gerçek zamanlı çözen; ayrıca fiziksel özniteliklerden beslenen **Açıklanabilir Makine Öğrenmesi (GBDT + XAI)** ve **Mistral Timestral-5M** zaman serisi modeliyle 2035 projeksiyonu üreten etkileşimli bir **3B Hesaplamalı Fizik Laboratuvarı** geliştirmektir.

---

## 3. Uygulamada Aktif Çalışan Temel Fizik Yasaları ve Modeller

### A) Dalga Fiziği, Elastik Ortam Mekaniği ve Sismoloji (`public/js/earth_sim.js`)
- **Cisim ve Yüzey Dalgaları Hız Ayrımı:** Yerkabuğunda boyuna (sıkışma) dalgası $V_P = 6.10\text{ km/s}$, enine (makaslama) dalgası $V_S = 3.50\text{ km/s}$ ve yüzey dalgaları (Love/Rayleigh) $V_{\text{surf}} = 2.95\text{ km/s}$ ile yayılır. Canlı 3 bileşenli sismogramda **S–P varış süresi farkı** erken uyarı penceresi olarak doğrudan ölçülür.
- **Sismik Moment ve Enerji Ölçeklemesi:** Moment büyüklüğü $M_w$ ile açığa çıkan mekanik moment ve elastik dalga enerjisi logaritmik ölçeklenir:
  $$M_0 = 10^{1.5 M_w + 9.1}\text{ N}\cdot\text{m}, \qquad E = 10^{1.5 M_w + 4.8}\text{ J}$$
- **Sonlu Fay Kırılması ve İleri Yönlülük:** Wells & Coppersmith (1994) ilişkileriyle iki yönlü kırılma ($V_r \approx 2.85\text{ km/s}$), kırık ilerleme doğrultusunda Doppler benzeri **ileri yönlülük (forward directivity)** ve Akkar vd. (2014) Anadolu geometrik + anelastik sönümleme denklemleri çözülür.
- **Empedans Kontrastı ve Zemin Büyütmesi ($V_{S30}$):** Wald & Allen (2007) yamaç eğiminden yerel kayma dalgası hızı $V_{S30}$ ve TBDY 2018 zemin sınıfları (`ZA`–`ZE`) türetilir; yumuşak alüvyon havzalarda doğrusal olmayan zemin büyütmesi ve sıvılaşma olasılığı hesaplanır.
- **Sığ-Su Dalga Fiziği (Tsunami):** Denizaltı/kıyı depremlerinde batimetri derinliği $h$ üzerinden sığ-su dalga yayılım hızı ve kıyı tırmanma (*run-up*) yüksekliği hesaplanır:
  $$v = \sqrt{g \cdot h}$$
- **Yapı Dinamiği ve Sismik İzolasyon:** Aynı tepe yer ivmesi ($\text{PGA}$) altında *1999 Öncesi*, *2007 DBYBHY*, *TBDY 2018* ve *Sismik İzolatörlü* yapıların HAZUS/TBDY kırılganlık dağılımları karşılaştırılır.

### B) Akışkanlar Mekaniği ve Rüzgâr Enerjisi Fiziği (`public/js/ml_predictor.js`, `public/js/webgl_terrain.js`)
- **Atmosferik Barometrik Yoğunluk:** Rakım $h$ arttıkça hava yoğunluğu üstel olarak azalır:
  $$\rho(h) = \rho_0\, e^{-h / H} \qquad (\rho_0 = 1.225\text{ kg/m}^3,\; H = 8500\text{ m})$$
- **Sınır Tabakası Hız Profili ve Kinetik Güç Yoğunluğu:** 10 m yüzey rüzgârından 80 m türbin kule yüksekliğine güç yasasıyla geçiş ve birim süpürme alanına düşen rüzgâr güç yoğunluğu:
  $$v_{80} = v_{10}\left(\frac{80}{10}\right)^{0.16}, \qquad \frac{P}{A} = \frac{1}{2}\,\rho(h)\,v_{80}^3$$
- **Sayısal Diferansiyel Denklem Çözümü (RK2):** 3B rüzgâr akış çizgileri, $(u, v)$ vektör alanı üzerinde **2. mertebe Runge-Kutta (RK2)** orta nokta integrasyonuyla zaman adımından bağımsız olarak hesaplanır.

### C) Termodinamik, Atmosfer Fiziği ve Isı Transferi (`public/js/earth_sim.js`, `public/js/webgl_terrain.js`)
- **Adiyabatik Sıcaklık Düşüm Oranı (Lapse Rate):** Yükselti değişimine bağlı termodinamik soğuma ($\Delta T = -0.0065\,\Delta h$, yani $6.5^\circ\text{C/km}$).
- **Mevsimsel Faz Geçişi (Kar Sınırı):** Ocak (~1.300 m) – Temmuz (~3.400 m) arası kar çizgisi ve 2035 ısınma senaryosunda ($\Delta T$, $\Delta\text{Yağış}$) kar çizgisi yükselmesi ile sığ göl buharlaşması.
- **Konveksiyon ve Yanma/Sönme Fiziği:** 3B orman yangını motorunda (Canadian FWI) rüzgâr hızı ve yamaç eğiminin alev cephesini hızlandırması; yağış başlatıldığında suyun gizli buharlaşma ısısı etkisiyle alev şiddetinin düşüp fiziksel olarak sönmesi.

### D) Optik, Güneş Geometrisi ve Mekanik (`public/js/ml_predictor.js`)
- **Güneş Işınım Geometrisi:** Enleme ve yamaç bakısının güney bileşenine ($-\cos(\text{bakı})$) göre optimum sabit fotovoltaik panel eğim açısı ($\beta_{\text{opt}}$) ve yıllık enerji verimi ($\text{kWh/kWp}$); ayrıca 24 saatlik güneş yükseklik açısına göre gerçek zamanlı yüzey aydınlatması.
- **Yamaç Mekaniği (Heyelan Fiziği):** Horn (3×3 komşuluk kısmi türevi) algoritmasıyla yerel eğim $\theta = \arctan\!\sqrt{(\partial z/\partial x)^2 + (\partial z/\partial y)^2}$ hesaplanır; $mg\sin\theta$ kayma bileşeni ve yağış doygunluğu birlikte heyelan riskini belirler.

---

## 4. Bilimsel Deney Tasarımı: Değişkenler Tablosu

| Kontrollü Sanal Deney | Bağımsız Değişken(ler) | Bağımlı Değişken(ler) | Kontrol Değişkenleri |
| :--- | :--- | :--- | :--- |
| **1. Zemin Büyütmesi & Dalga Yayılımı** | Zemin hızı $V_{S30}$ (`ZA` kaya vs `ZD` alüvyon), episantr uzaklığı $R_{\text{JB}}$ | Tepe yer ivmesi ($\text{PGA}$), $\text{PGV}$, S–P erken uyarı süresi, sıvılaşma | Aynı deprem ($M_w$, odak derinliği, fay mekanizması) |
| **2. Yapı Dinamiği & Sismik İzolasyon** | Yapı yönetmeliği / sismik izolatör (`1999 Öncesi` → `İzolatörlü`) | Hasarsız / Orta / Ağır-Göçme olasılıkları (%) | Aynı istasyon ve aynı $\text{PGA}$ / $V_{S30}$ |
| **3. Rüzgâr Güç Yoğunluğu Kübik Yasası** | Konumun rüzgâr hızı $v_{10}$ ve rakımı $h$ | 80 m güç yoğunluğu $P/A$ ($\text{W/m}^2$), RES skoru | Aynı türbin yüksekliği (80 m) ve pürüzlülük üssü (0.16) |
| **4. 2035 Termodinamik Isınma Senaryosu** | $\Delta T$ (`0` → `+3.0°C`), $\Delta\text{Yağış}$ (`-%25` → `+%15`) | Kar çizgisi rakımı, sıcaklık/yağış haritası, GES/Tarım/Risk skor değişimi ($\Delta$) | Aynı koordinat ve topoğrafya |
| **5. Yangın–Yağış Etkileşimi** | Rüzgâr hızı, yamaç eğimi, yerel yağış şiddeti ($\text{mm/sa}$) | Yayılım hızı ($\text{m/dk}$), yanık alan (ha), alev sönme süresi | Aynı başlangıç konumu ve yakıt sınıfı |

---

## 5. Model Doğrulama, Kalibrasyon ve Fiziksel Tutarlılık

Fiziksel modellerin geçerliliği üç ayrı aşamada doğrulanmıştır:

### 5.1. Çapraz Doğrulama (5-Katlı ve Mekansal Blok CV — 2.400 Örneklem)
Komşu piksellerden veri sızıntısını önlemek için standart 5-Katlı CV yanında **5-Blok Mekansal Çapraz Doğrulama** uygulanmıştır:

| Model | 5-Fold $R^2$ | 5-Fold MAE | Mekansal Blok $R^2$ | Mekansal Blok MAE | En Baskın Fiziksel Öznitelik (XAI) |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **RES Potansiyel Modeli** | `0.9798` | `1.40` | `0.9573` | `1.90` | Rüzgâr hızı (%81.0) · Rakım/$\rho(h)$ (%8.5) |
| **GES Potansiyel Modeli** | `0.9767` | `2.03` | `0.9594` | `2.52` | Güneşlenme (%56.8) · Eğim (%17.7) · Yağış (%7.9) |
| **Akıllı Tarım Modeli** | `0.9901` | `1.87` | `0.9870` | `2.21` | Rakım (%48.8) · Sıcaklık (%26.3) · Eğim (%22.6) |
| **Heyelan / Afet Riski** | `0.9865` | `1.45` | `0.9695` | `1.78` | Eğim/$\sin\theta$ (%86.0) · Yağış doygunluğu (%11.3) |

> **Fiziksel Tutarlılık Kanıtı:** XAI öznitelik önem sıralamaları tamamen temel fizik yasalarıyla örtüşmektedir — rüzgâr enerjisinde $v^3$ nedeniyle rüzgâr hızı (%81) ve barometrik yoğunluk (%8.5), heyelanda $mg\sin\theta$ nedeniyle eğim (%86) ve yağış (%11.3) belirleyicidir.

### 5.2. Gerçek Türkiye Referans Sahaları Doğrulaması (5/5 Geçti)
| Gerçek Referans Saha | Model | Tahmin | Beklenen Eşik | Durum |
| :--- | :--- | :---: | :---: | :---: |
| Konya Karapınar (Avrupa'nın en büyük GES sahası) | GES | `82.9` | $\ge 80$ | Geçti |
| Çanakkale Bozcaada / Gelibolu (RES koridoru) | RES | `90.4` | $\ge 68$ | Geçti |
| Rize Çamlıhemşin / Kaçkar (Yüksek heyelan kuşağı) | Afet Riski | `82.6` | $\ge 65$ | Geçti |
| Adana Çukurova Ovası (1. sınıf tarım havzası) | Tarım | `98.0` | $\ge 80$ | Geçti |
| Ağrı Dağı Alpin Kuşağı (Tarıma elverişsiz) | Tarım | `0.0` | $\le 25$ | Geçti |

### 5.3. Tarihsel AFAD / USGS Deprem Kalibrasyonu
6 Şubat 2023 Pazarcık ($M_w\ 7.8$, ~290 km iki yönlü DAF kırılması), 2023 Elbistan ($M_w\ 7.6$), 17 Ağustos 1999 İzmit ($M_w\ 7.4$, ~140 km KAF kırılması) ve Olası Marmara ($M_w\ 7.4$) senaryoları, AFAD/USGS ShakeMap gözlemleriyle uyumlu kırık uzunluğu, atım ve alüvyon havza büyütmesi üretecek şekilde kalibre edilmiştir.

---

## 6. Fuar Standında Jüri İçin 3 Dakikalık Canlı Fizik Demosu

1. **Dalga Fiziği & Empedans Deneyi (60 sn):**
   - `Simülasyon → Deprem` sekmesini açın, **2023 Pazarcık · 7.8** veya **Olası Marmara · 7.4** senaryosuna tıklayın.
   - Canlı sismogramda **P (boyuna)** ve **S (enine)** dalgaları arasındaki **S–P erken uyarı penceresini** gösterin.
   - Etkilenen iller listesinden bir kaya zemin ile bir alüvyon ovaya (`ZD`) tıklayıp aynı depremde $V_{S30}$ düştükçe $\text{PGA}$'nın nasıl büyüdüğünü gösterin.
   - *Yapı Kırılganlığı* menüsünü **1999 Öncesi → Sismik İzolatörlü** değiştirip göçme olasılığındaki dramatik düşüşü izletin.
2. **Rüzgâr $v^3$ & Güneş Geometrisi Kıyaslaması (45 sn):**
   - Sağ üstten **Kıyasla**'ya basıp **Çanakkale Bozcaada** ile **Konya Karapınar**'ı seçin.
   - 3B yükselti kesitini ve $P/A = \frac{1}{2}\rho v^3$ nedeniyle rüzgâr hızındaki küçük artışın güç yoğunluğunu nasıl katladığını; ardından **Skor gerekçeleri (Açıklanabilir AI)** bölümünde fiziksel faktör katkılarını gösterin.
3. **Atmosfer Termodinamiği & 2035 Senaryosu (45 sn):**
   - **Araçlar → Görünüm** sekmesinden *Mevsim & Kar Sınırı* kaydırıcısını Ocak'tan Temmuz'a kaydırıp faz geçişi çizgisini gösterin.
   - **Araçlar → 2035** sekmesinden `+2.5°C Kurak` seçeneğine tıklayıp tüm Türkiye haritasının, sıcaklık/yağış verilerinin ve AI skorlarının anlık nasıl kaydığını izletin.
4. **Tek Tık Rehberli Tur (30 sn):**
   - Jüriye özet göstermek için **Turlar** menüsünden *Türkiye Sismoloji & Tsunami Turu* veya *Anadolu'nun 65 My Doğuşu* turunu başlatın.

---

## 7. Fizik Jürisinin Sorabileceği Sorular ve Kısa Yanıtlar

- **"Bu bir yazılım/coğrafya projesi mi yoksa fizik projesi mi?"**
  > Temeli **Hesaplamalı Fizik**tir. Yazılım burada bir laboratuvar aracıdır; tıpkı CERN veya meteoroloji merkezlerinde fizik yasalarının sayısal çözücülerle modellenmesi gibi dalga hızları ($V_P, V_S, \sqrt{gh}$), akışkan kinetik güç yoğunluğu ($\frac{1}{2}\rho v^3$), barometrik yoğunluk ($\rho_0 e^{-h/H}$), adiyabatik soğuma ve yamaç mekaniği gerçek veri üzerinde çözülmektedir.
- **"Simülasyonunuzun uydurma olmadığını nasıl kanıtlıyorsunuz?"**
  > Üç bağımsız doğrulama var: (1) Tarihsel AFAD/USGS deprem kayıtlarıyla kalibrasyon, (2) 5 gerçek Türkiye enerji/tarım/afet sahasında 5/5 eşik doğrulaması, (3) Komşu piksel ezberini engelleyen Mekansal Blok Çapraz Doğrulama ($R^2 = 0.96\text{–}0.99$) ve fiziksel gerekçe gösteren XAI katkıları.
- **"Neden hem fizik formülleri hem yapay zeka kullandınız?"**
  > Fizik denklemleri tekil mekanizmaları (ör. $P/A = \frac{1}{2}\rho v^3$ veya $V_P/V_S$) kesin hesaplar; çok değişkenli doğrusal olmayan etkileşimleri (rakım + eğim + bakı + rüzgâr + yağış + sıcaklık) hızlı karar skoruna dönüştürmek ve 2035 belirsizlik bandını (P10–P90) üretmek için fiziksel özniteliklerle eğitilmiş GBDT ve Timestral-5M kullandık.

---

## 8. Yerel Çalıştırma (Çevrimdışı Fuar Yedeği)

İnternet olmadan fuar standında çalıştırmak için:

```bash
cd turkiye-3d-iklim
python3 baslat.py
```

Ardından tarayıcıda `http://localhost:8080` adresini açın. (Ayrıca çevrimdışı PWA Service Worker önbelleği sayesinde canlı sürüm internet kesilse bile çalışmaya devam eder.)
