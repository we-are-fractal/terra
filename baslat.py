#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
TÜR-3D İKLİM AI — Ana Sunucu ve Hibrit Yapay Zeka API'si
TÜBİTAK 4006 Bilim Fuarı Projesi

Çalıştırmak için:
    python3 baslat.py
Ardından tarayıcıda http://localhost:8080 adresini açın.
"""

import json
import math
import mimetypes
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(ROOT_DIR, "public")
DATA_DIR = os.path.join(PUBLIC_DIR, "data")
AI_CONFIG_PATH = os.path.join(ROOT_DIR, "config", "ai-config.json")


def load_ai_config() -> dict:
    defaults = {
        "defaultModel": "gemini-3.5-flash-lite",
        "fallbackModels": ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-flash-lite-latest"],
        "maxQuestionLen": 400,
        "maxBodyBytes": 16384,
        "geminiTimeoutMs": 7500,
    }
    try:
        with open(AI_CONFIG_PATH, "r", encoding="utf-8") as f:
            loaded = json.load(f)
            if isinstance(loaded, dict):
                defaults.update(loaded)
    except Exception:
        pass
    return defaults


AI_CONFIG = load_ai_config()

# Veri setlerini belleğe yükle
GRID_DATA = None
PROVINCES = None
OUTLINE = None
ML_BUNDLE = None


def load_dotenv():
    """Proje kökündeki .env dosyasından ortam değişkenlerini (örn. GEMINI_API_KEY) yükler."""
    env_path = os.path.join(ROOT_DIR, ".env")
    if not os.path.exists(env_path):
        return
    with open(env_path, "r", encoding="utf-8") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val


def load_datasets():
    global GRID_DATA, PROVINCES, OUTLINE, ML_BUNDLE
    with open(os.path.join(DATA_DIR, "turkey_grid.json"), "r", encoding="utf-8") as f:
        GRID_DATA = json.load(f)
    with open(os.path.join(DATA_DIR, "provinces.json"), "r", encoding="utf-8") as f:
        PROVINCES = json.load(f)
    with open(os.path.join(DATA_DIR, "turkey_outline.json"), "r", encoding="utf-8") as f:
        OUTLINE = json.load(f)
    with open(os.path.join(DATA_DIR, "ml_models.json"), "r", encoding="utf-8") as f:
        ML_BUNDLE = json.load(f)


ANGLE_DIRS_TR = [
    ("K", "Kuzey (Yıldız)"),
    ("KD", "Kuzeydoğu (Poyraz)"),
    ("D", "Doğu (Gündoğusu)"),
    ("GD", "Güneydoğu (Keşişleme)"),
    ("G", "Güney (Kıble)"),
    ("GB", "Güneybatı (Lodos)"),
    ("B", "Batı (Günbatısı)"),
    ("KB", "Kuzeybatı (Karayel)")
]


def deg_to_compass(deg: float) -> tuple:
    idx = int(((deg % 360.0) + 22.5) // 45.0) % 8
    return ANGLE_DIRS_TR[idx]


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def predict_tree(tree: dict, x: list) -> float:
    node = tree
    while "v" not in node:
        if x[node["f"]] <= node["t"]:
            node = node["l"]
        else:
            node = node["r"]
    return node["v"]


def predict_gbdt(model: dict, x: list) -> float:
    pred = model["base"]
    lr = model["lr"]
    for tree in model["trees"]:
        pred += lr * predict_tree(tree, x)
    return round(clamp(pred, 0.0, 100.0), 1)


def explain_prediction(model: dict, x: list, baseline_x: list) -> list:
    """
    Açıklanabilir Yapay Zeka (XAI): Her bir özelliğin Türkiye ortalamasına göre
    model skoruna yaptığı yerel katkıyı hesaplar.
    """
    full_score = predict_gbdt(model, x)
    labels = ML_BUNDLE["feature_labels_tr"]
    names = ML_BUNDLE["feature_names"]
    contribs = []
    for i, fname in enumerate(names):
        perturbed = list(x)
        perturbed[i] = baseline_x[i]
        without_i = predict_gbdt(model, perturbed)
        diff = round(full_score - without_i, 1)
        if abs(diff) >= 0.4:
            contribs.append({
                "feature": fname,
                "label": labels[fname],
                "impact": diff
            })
    contribs.sort(key=lambda item: abs(item["impact"]), reverse=True)
    return contribs[:5]


def bilinear_sample(grid2d: list, r_f: float, c_f: float, rows: int, cols: int) -> float:
    r0 = int(clamp(math.floor(r_f), 0, rows - 1))
    c0 = int(clamp(math.floor(c_f), 0, cols - 1))
    r1 = min(rows - 1, r0 + 1)
    c1 = min(cols - 1, c0 + 1)
    dr = r_f - r0
    dc = c_f - c0
    v00 = grid2d[r0][c0]
    v01 = grid2d[r0][c1]
    v10 = grid2d[r1][c0]
    v11 = grid2d[r1][c1]
    return (1 - dr) * ((1 - dc) * v00 + dc * v01) + dr * ((1 - dc) * v10 + dc * v11)


def generate_monthly_climate(precip_annual: float, temp_annual: float, region: str, elev: float) -> dict:
    """Bölgesel yağış rejimine (Karadeniz, Akdeniz, Karasal) göre 12 aylık iklim profili üretir."""
    regimes = {
        "Karadeniz": [0.095, 0.080, 0.075, 0.065, 0.060, 0.068, 0.062, 0.072, 0.092, 0.125, 0.108, 0.098],
        "Akdeniz":   [0.185, 0.145, 0.105, 0.065, 0.042, 0.015, 0.006, 0.008, 0.022, 0.078, 0.134, 0.195],
        "Ege":       [0.175, 0.140, 0.105, 0.075, 0.052, 0.020, 0.010, 0.010, 0.028, 0.075, 0.135, 0.175],
        "Marmara":   [0.125, 0.102, 0.092, 0.078, 0.062, 0.052, 0.035, 0.038, 0.065, 0.105, 0.116, 0.130],
        "İç Anadolu":[0.105, 0.092, 0.102, 0.128, 0.142, 0.078, 0.030, 0.026, 0.038, 0.072, 0.085, 0.102],
        "Doğu Anadolu":[0.085, 0.088, 0.108, 0.142, 0.155, 0.085, 0.038, 0.030, 0.038, 0.078, 0.078, 0.075],
        "Güneydoğu Anadolu":[0.168, 0.152, 0.138, 0.112, 0.068, 0.014, 0.004, 0.004, 0.012, 0.065, 0.113, 0.150],
    }
    weights = regimes.get(region, regimes["İç Anadolu"])
    monthly_rain = [round(precip_annual * w, 1) for w in weights]

    # Sıcaklık genliği: kıyıda düşük (~16°C fark), iç/yüksek kesimde yüksek (~26°C fark)
    continentality = 12.5 if region in ("Doğu Anadolu", "İç Anadolu", "Güneydoğu Anadolu") else 8.8
    if elev > 1400:
        continentality += 2.2
    phase = [-0.95, -0.82, -0.42, 0.08, 0.52, 0.88, 1.00, 0.96, 0.62, 0.12, -0.42, -0.82]
    monthly_temp = [round(temp_annual + continentality * p, 1) for p in phase]

    return {
        "months": ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"],
        "precip_mm": monthly_rain,
        "temp_c": monthly_temp,
        "source": "regional_model"
    }


def recommend_crops(elev: float, slope: float, precip: float, temp: float, region: str) -> list:
    """İklim ve topoğrafya kısıtlarına göre bilimsel ürün/arazi kullanım önerisi döndürür."""
    if elev > 2350 or temp < 3.5:
        return ["Alpin Çayır & Mera", "Arıcılık (Yayla Balı)", "Ekoturizm / Kış Sporları", "Su Havzası Koruma"]
    if slope > 24.0:
        if precip > 1000 and temp > 10.5:
            return ["Çay (Teraslı Yamaç)", "Fındık Bahçesi", "Kestane / Ihlamur Ormanı", "Arıcılık"]
        return ["Ağaçlandırma (Çam/Meşe)", "Teraslı Bağcılık", "Mera & Arıcılık", "Erozyon Koruma Kuşağı"]

    if region == "Karadeniz" and precip > 900 and temp > 11.5:
        if precip > 1450:
            return ["Çay", "Fındık", "Kivi", "Mısır"]
        return ["Fındık", "Mısır", "Çeltik / Soya", "Elma & Ceviz"]

    if temp >= 16.5 and elev < 600:
        if precip >= 580:
            if region == "Akdeniz":
                return ["Narenciye (Portakal/Limon)", "Zeytin", "Mısır & Pamuk", "Örtüaltı Seracılık"]
            return ["Zeytin", "İncir & Üzüm", "Pamuk", "Sebze & Meyvecilik"]
        return ["Pamuk (Sulamalı)", "Antep Fıstığı", "Kırmızı Mercimek", "Durum Buğdayı"]

    if 11.5 <= temp < 16.5 and slope < 12.0:
        if precip >= 520:
            return ["Ayçiçeği & Kanola", "Buğday", "Meyvecilik (Elma/Şeftali/Kiraz)", "Mısır"]
        return ["Buğday & Arpa", "Şekerpancarı (Sulamalı)", "Nohut & Mercimek", "Üzüm / Kayısı"]

    if elev >= 1350:
        return ["Arpa & Çavdar", "Yem Bitkileri (Yonca/Korunga)", "Kayısı / Ceviz (Vadi İçi)", "Büyükbaş Mera Hayvancılığı"]

    return ["Buğday & Arpa", "Baklagiller (Nohut/Fasulye)", "Elma & Ceviz", "Ayçiçeği"]


def fetch_live_open_meteo(lat: float, lon: float) -> dict:
    """
    İnternet bağlantısı varsa Open-Meteo Elevation (90m SRTM) ve ERA5 İklim Arşivinden
    canlı yükselti, 4-komşu gerçek eğim ve iklim verisi çeker. (2.4 sn zaman aşımı).
    """
    # 250m kuzey-güney-doğu-batı komşu koordinatları ile gerçek 90m DEM eğimi hesapla
    d_lat = 250.0 / 110574.0
    d_lon = 250.0 / (111320.0 * math.cos(math.radians(lat)))
    pts_lat = f"{lat:.5f},{lat + d_lat:.5f},{lat - d_lat:.5f},{lat:.5f},{lat:.5f}"
    pts_lon = f"{lon:.5f},{lon:.5f},{lon:.5f},{lon + d_lon:.5f},{lon - d_lon:.5f}"

    elev_url = f"https://api.open-meteo.com/v1/elevation?latitude={pts_lat}&longitude={pts_lon}"
    req = urllib.request.Request(elev_url, headers={"User-Agent": "Turkiye3DIklim-TUBITAK4006/1.0"})
    with urllib.request.urlopen(req, timeout=2.2) as resp:
        elev_json = json.loads(resp.read().decode("utf-8"))

    el = elev_json.get("elevation", [])
    if len(el) < 5:
        raise ValueError("Eksik yükselti yanıtı")

    z_c, z_n, z_s, z_e, z_w = [float(v) for v in el[:5]]
    dz_dy = (z_n - z_s) / 500.0
    dz_dx = (z_e - z_w) / 500.0
    slope_deg = round(math.degrees(math.atan(math.hypot(dz_dx, dz_dy))), 1)
    aspect_deg = int(round((math.degrees(math.atan2(-dz_dx, -dz_dy)) + 360.0) % 360.0)) % 360

    # Son tam 3 yılın (ERA5 Reanaliz) günlük toplam yağış, rüzgar ve sıcaklık ortalamaları
    arch_url = (
        f"https://archive-api.open-meteo.com/v1/archive?"
        f"latitude={lat:.4f}&longitude={lon:.4f}"
        f"&start_date=2021-01-01&end_date=2023-12-31"
        f"&daily=temperature_2m_mean,precipitation_sum,wind_speed_10m_mean,wind_direction_10m_dominant,sunshine_duration"
        f"&timezone=auto"
    )
    req2 = urllib.request.Request(arch_url, headers={"User-Agent": "Turkiye3DIklim-TUBITAK4006/1.0"})
    with urllib.request.urlopen(req2, timeout=2.8) as resp2:
        arch_json = json.loads(resp2.read().decode("utf-8"))

    daily = arch_json.get("daily", {})
    times = daily.get("time", [])
    pr_raw = daily.get("precipitation_sum", [])
    tp_raw = daily.get("temperature_2m_mean", [])
    ws_raw_list = daily.get("wind_speed_10m_mean", [])
    wd_raw_list = daily.get("wind_direction_10m_dominant", [])
    sn_raw_list = daily.get("sunshine_duration", [])

    pr_list = [x for x in pr_raw if x is not None]
    tp_list = [x for x in tp_raw if x is not None]
    ws_list = [x for x in ws_raw_list if x is not None]
    wd_list = [x for x in wd_raw_list if x is not None]
    sn_list = [x for x in sn_raw_list if x is not None]

    if not pr_list or not ws_list:
        raise ValueError("Eksik ERA5 iklim verisi")

    years = max(1.0, len(pr_list) / 365.25)
    precip_ann = round(sum(pr_list) / years, 0)
    temp_ann = round(sum(tp_list) / len(tp_list), 1)
    # Open-Meteo arşiv varsayılan rüzgar birimi km/sa -> m/s dönüşümü (/ 3.6)
    units = arch_json.get("daily_units", {})
    ws_raw = sum(ws_list) / len(ws_list)
    wind_ms = round(ws_raw / 3.6 if "km/h" in units.get("wind_speed_10m_mean", "km/h") else ws_raw, 2)
    sun_h = round((sum(sn_list) / len(sn_list)) / 3600.0, 2) if sn_list else None

    sx = sum(math.sin(math.radians(d)) for d in wd_list) if wd_list else 0.0
    sy = sum(math.cos(math.radians(d)) for d in wd_list) if wd_list else 1.0
    w_deg = int(round((math.degrees(math.atan2(sx, sy)) + 360.0) % 360.0)) % 360

    # Gerçek 12 aylık ERA5 yağış & sıcaklık ortalamaları
    m_pr_sum = [0.0] * 12
    m_pr_yrs = [set() for _ in range(12)]
    m_tp_sum = [0.0] * 12
    m_tp_cnt = [0] * 12
    for idx_d, ds in enumerate(times):
        if len(ds) < 7:
            continue
        mo_i = int(ds[5:7]) - 1
        yr_s = ds[:4]
        if idx_d < len(pr_raw) and pr_raw[idx_d] is not None:
            m_pr_sum[mo_i] += pr_raw[idx_d]
            m_pr_yrs[mo_i].add(yr_s)
        if idx_d < len(tp_raw) and tp_raw[idx_d] is not None:
            m_tp_sum[mo_i] += tp_raw[idx_d]
            m_tp_cnt[mo_i] += 1

    monthly_live = None
    if all(len(s) > 0 for s in m_pr_yrs) and all(c > 0 for c in m_tp_cnt):
        monthly_live = {
            "months": ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"],
            "precip_mm": [round(m_pr_sum[i] / len(m_pr_yrs[i]), 1) for i in range(12)],
            "temp_c": [round(m_tp_sum[i] / m_tp_cnt[i], 1) for i in range(12)],
            "source": "era5_live"
        }

    return {
        "elev_m": round(max(0.0, z_c), 0),
        "slope_deg": slope_deg,
        "aspect_deg": aspect_deg,
        "precip_mm": precip_ann,
        "temp_c": temp_ann,
        "wind_ms": wind_ms,
        "wind_dir_deg": w_deg,
        "sun_h": sun_h,
        "monthly_live": monthly_live
    }


def analyze_coordinate(lat: float, lon: float, prefer_online: bool = False) -> dict:
    bbox = GRID_DATA["bbox"]
    rows, cols = GRID_DATA["rows"], GRID_DATA["cols"]
    lat = clamp(float(lat), bbox["lat_min"], bbox["lat_max"])
    lon = clamp(float(lon), bbox["lon_min"], bbox["lon_max"])

    r_f = (lat - bbox["lat_min"]) / (bbox["lat_max"] - bbox["lat_min"]) * (rows - 1)
    c_f = (lon - bbox["lon_min"]) / (bbox["lon_max"] - bbox["lon_min"]) * (cols - 1)
    r_near = int(round(r_f))
    c_near = int(round(c_f))

    # Eğer tam kıyı çizgisinde denize denk geldiyse en yakın kara hücresini bul (maks 3 hücre komşuluk)
    mask_val = GRID_DATA["mask"][r_near][c_near]
    if mask_val == 0:
        best_d = 999
        best_rc = None
        for dr in range(-3, 4):
            for dc in range(-3, 4):
                rr, cc = r_near + dr, c_near + dc
                if 0 <= rr < rows and 0 <= cc < cols and GRID_DATA["mask"][rr][cc] > 0:
                    d = dr * dr + dc * dc
                    if d < best_d:
                        best_d = d
                        best_rc = (rr, cc)
        if best_rc is None:
            return {"in_turkey": False, "message": "Seçilen nokta Türkiye kara sınırları dışındadır (Deniz/Komşu alan)."}
        r_near, c_near = best_rc
        r_f, c_f = float(r_near), float(c_near)
        mask_val = GRID_DATA["mask"][r_near][c_near]

    # En yakın ili bul
    cos_lat = math.cos(math.radians(lat))
    nearest_prov = min(
        PROVINCES,
        key=lambda p: math.hypot((lat - p["lat"]) * 110.57, (lon - p["lon"]) * 111.32 * cos_lat)
    )
    prov_dist_km = round(math.hypot((lat - nearest_prov["lat"]) * 110.57, (lon - nearest_prov["lon"]) * 111.32 * cos_lat), 1)

    elev_m = round(max(1.0, bilinear_sample(GRID_DATA["elev"], r_f, c_f, rows, cols)), 0)
    slope_deg = round(max(0.1, bilinear_sample(GRID_DATA["slope"], r_f, c_f, rows, cols)), 1)
    aspect_deg = int(GRID_DATA["aspect"][r_near][c_near])
    precip_mm = round(bilinear_sample(GRID_DATA["precip"], r_f, c_f, rows, cols), 0)
    wind_ms = round(bilinear_sample(GRID_DATA["wind"], r_f, c_f, rows, cols), 2)
    wind_dir_deg = int(GRID_DATA["wind_dir"][r_near][c_near])
    temp_c = round(bilinear_sample(GRID_DATA["temp"], r_f, c_f, rows, cols), 1)
    sun_h = round(bilinear_sample(GRID_DATA["sun"], r_f, c_f, rows, cols), 2)

    data_source = "offline_grid"
    monthly_live = None
    if prefer_online and mask_val == 1:
        try:
            live = fetch_live_open_meteo(lat, lon)
            elev_m = live["elev_m"]
            slope_deg = live["slope_deg"]
            aspect_deg = live["aspect_deg"]
            precip_mm = live["precip_mm"]
            wind_ms = live["wind_ms"]
            wind_dir_deg = live["wind_dir_deg"]
            temp_c = live["temp_c"]
            if live.get("sun_h") is not None:
                sun_h = live["sun_h"]
            monthly_live = live.get("monthly_live")
            data_source = "online_live"
        except Exception:
            data_source = "offline_fallback"

    slope_pct = round(math.tan(math.radians(slope_deg)) * 100.0, 1)
    aspect_code, aspect_name = deg_to_compass(aspect_deg)
    wind_code, wind_name = deg_to_compass(wind_dir_deg)
    south_asp = round(-math.cos(math.radians(aspect_deg)), 3)

    # Eğitilmiş GBDT Makine Öğrenmesi Çıkarımı
    x_vec = [elev_m, slope_deg, precip_mm, wind_ms, temp_c, sun_h, south_asp, lat]
    baseline_tr = [1132.0, 11.4, 574.0, 3.3, 13.1, 6.9, 0.0, 39.0]  # Türkiye ortalaması referans vektörü

    models = ML_BUNDLE["models"]
    scores = {k: predict_gbdt(models[k], x_vec) for k in ("res", "ges", "agri", "risk")}
    xai = {k: explain_prediction(models[k], x_vec, baseline_tr) for k in ("res", "ges", "agri", "risk")}

    # Mühendislik türev göstergeleri
    optimal_pv_tilt = round(lat * 0.76 + 3.1, 1)
    est_pv_yield_kwh = int(round(sun_h * 365.0 * 0.76 * (1.0 + 0.04 * south_asp)))
    rho_air = round(1.225 * math.exp(-elev_m / 8500.0), 3)
    wind_power_wm2 = int(round(0.5 * rho_air * ((wind_ms * 1.32) ** 3)))  # 80m türbin kulesi projeksiyonu

    # Arazi sınıfı etiketi
    if mask_val == 2:
        terrain_type = "İç Göl Havzası"
    elif slope_deg < 3.0 and elev_m < 250:
        terrain_type = "Alüvyal Kıyı / Delta Ovası"
    elif slope_deg < 4.5:
        terrain_type = "Düz Ova / Taban Arazi"
    elif slope_deg < 11.0 and elev_m >= 800:
        terrain_type = "Dalgalı Yüksek Plato"
    elif slope_deg < 18.0:
        terrain_type = "Eğimli Yamaç Arazisi"
    elif elev_m > 2200:
        terrain_type = "Sarp Yüksek Dağ Kuşağı"
    else:
        terrain_type = "Dik Dağlık / Vadi Yamacı"

    crops = recommend_crops(elev_m, slope_deg, precip_mm, temp_c, nearest_prov["region"])
    monthly = monthly_live or generate_monthly_climate(precip_mm, temp_c, nearest_prov["region"], elev_m)

    return {
        "in_turkey": True,
        "data_source": data_source,
        "coordinates": {"lat": round(lat, 4), "lon": round(lon, 4)},
        "location": {
            "province": nearest_prov["name"],
            "plate": nearest_prov["id"],
            "region": nearest_prov["region"],
            "distance_to_center_km": prov_dist_km,
            "terrain_type": terrain_type,
            "is_lake": mask_val == 2
        },
        "metrics": {
            "elevation_m": int(elev_m),
            "slope_deg": slope_deg,
            "slope_pct": slope_pct,
            "aspect_deg": aspect_deg,
            "aspect_code": aspect_code,
            "aspect_name": aspect_name,
            "precip_mm": int(precip_mm),
            "wind_ms": wind_ms,
            "wind_kmh": round(wind_ms * 3.6, 1),
            "wind_dir_deg": wind_dir_deg,
            "wind_dir_code": wind_code,
            "wind_dir_name": wind_name,
            "temp_c": temp_c,
            "sunshine_h": sun_h,
            "air_density": rho_air
        },
        "ai_scores": scores,
        "xai": xai,
        "engineering": {
            "optimal_pv_tilt_deg": optimal_pv_tilt,
            "est_pv_kwh_kwp": est_pv_yield_kwh,
            "wind_power_80m_wm2": wind_power_wm2,
            "recommended_crops": crops
        },
        "monthly": monthly,
        "turkey_averages": {
            "elevation_m": 1132,
            "slope_deg": 11.4,
            "precip_mm": 574,
            "wind_ms": 3.3,
            "temp_c": 13.1,
            "sunshine_h": 6.9
        }
    }


def generate_expert_commentary(analysis: dict, question: str = "", gemini_key: str = "", extra: dict = None) -> dict:
    """
    Hibrit AI Yorum Motoru:
    - Eğer Gemini API anahtarı girilmişse Google Gemini üzerinden tam bağlamlı canlı uzman analizi üretir.
    - Anahtar yoksa veya çevrimdışıysa yerleşik Bilimsel Karar Destek Uzman Motoru ile detaylı rapor üretir.
    """
    extra = extra or {}
    loc = analysis["location"]
    m = analysis["metrics"]
    sc = analysis["ai_scores"]
    eng = analysis["engineering"]
    parcel = extra.get("parcel") if isinstance(extra.get("parcel"), dict) else None
    address = str(extra.get("address") or "")[:180]
    compare = extra.get("compare") if isinstance(extra.get("compare"), dict) and extra["compare"].get("in_turkey") else None
    history = extra.get("history") if isinstance(extra.get("history"), list) else []

    if gemini_key.strip():
        addr_part = f" · Adres: {address}" if address else ""
        lines = [
            "Sen TÜBİTAK 4006 Bilim Fuarı projesinde çalışan Coğrafi ve İklimsel Yapay Zeka Uzmanısın.",
            f"Konum: {loc['province']} ({loc['region']}){addr_part}, Koordinat: {analysis['coordinates']['lat']}K, {analysis['coordinates']['lon']}D, Arazi: {loc['terrain_type']}.",
            f"Ölçümler: Yükselti {m['elevation_m']} m, Eğim {m['slope_deg']}° (%{m['slope_pct']}, Bakı: {m['aspect_name']}), Yıllık Yağış {m['precip_mm']} mm, Rüzgar {m['wind_ms']} m/s ({m['wind_dir_name']}), Sıcaklık {m['temp_c']}°C, Güneşlenme {m['sunshine_h']} sa/gün.",
            f"Makine Öğrenmesi (GBDT) Skorları: RES={sc['res']}/100, GES={sc['ges']}/100, Tarım={sc['agri']}/100, Heyelan/Erozyon Riski={sc['risk']}/100."
        ]
        if isinstance(analysis.get("xai"), dict):
            xai_parts = []
            for k, lbl in (("ges", "GES"), ("res", "RES"), ("risk", "Risk")):
                items = analysis["xai"].get(k) or []
                if items:
                    txt_i = ", ".join(f"{it['label']} {'+' if it['impact'] >= 0 else ''}{it['impact']}" for it in items[:2])
                    xai_parts.append(f"{lbl}[{txt_i}]")
            if xai_parts:
                lines.append("XAI Başlıca Etkenler: " + " | ".join(xai_parts))
        if parcel:
            lines.append(
                f"Parsel & 2035 Timestral-5M Özeti: Alan {parcel.get('area_donum')} dönüm, GES {parcel.get('ges_kwp')} kWp (~{parcel.get('ges_mwh_yr')} MWh/yıl, {parcel.get('households_eq')} hane, {parcel.get('co2_saved_tons')} ton CO2/yıl), "
                f"Yağmur suyu hasadı {parcel.get('rainwater_tons')} ton/yıl, 2035 medyan sıcaklık {parcel.get('temp_2035')}°C, 2035 yağış {parcel.get('precip_2035')} mm."
            )
        if compare:
            cl, cm, csc = compare["location"], compare["metrics"], compare["ai_scores"]
            lines.append(
                f"Kıyaslanan 2. Nokta: {cl['province']} ({cl['region']}, {cm['elevation_m']} m, eğim {cm['slope_deg']}°, yağış {cm['precip_mm']} mm, rüzgar {cm['wind_ms']} m/s) · GES={csc['ges']}, RES={csc['res']}, Tarım={csc['agri']}, Risk={csc['risk']}."
            )
        scenario = extra.get("scenario") if isinstance(extra.get("scenario"), dict) else None
        if scenario and (scenario.get("deltaTempC") or scenario.get("deltaPrecipPct")):
            dt_v = float(scenario.get("deltaTempC") or 0)
            dp_v = float(scenario.get("deltaPrecipPct") or 0)
            lines.append(
                f"Aktif 2035 İklim Senaryosu: Sıcaklık farkı {'+' if dt_v >= 0 else ''}{dt_v:.1f}°C, Yağış değişimi %{'+' if dp_v >= 0 else ''}{int(round(dp_v))}. Yanıtta bu iklim kaymasının etkilerini özellikle değerlendir."
            )
        if history:
            recent = "\n".join(
                f"{'Kullanıcı' if h.get('role') == 'user' else 'Uzman'}: {str(h.get('text', ''))[:220]}"
                for h in history[-4:]
            )
            lines.append(f"Önceki Sohbet Bağlamı:\n{recent}")

        if question.strip():
            lines.append(f"\nKullanıcı Sorusu: {question.strip()}\nLütfen verilen gerçek ölçümlere, parsel ve 2035 verilerine dayanarak bilimsel, somut ve Türkçe 4-6 cümlede yanıtla.")
        else:
            lines.append("\nBu noktanın iklim/topoğrafya karakterini, en uygun yatırım/kullanım alanını (varsa 2035 etkisini) ve dikkat edilmesi gereken riskleri Türkçe 3 kısa maddede (• ile başlayarak) özetle.")
        prompt = "\n".join(lines)

        default_mdl = str(AI_CONFIG.get("defaultModel", "gemini-3.5-flash-lite")).strip()
        fallback_mdls = list(AI_CONFIG.get("fallbackModels") or [default_mdl])
        pref_model = os.environ.get("GEMINI_MODEL", default_mdl).strip() or default_mdl
        candidate_models = list(dict.fromkeys([pref_model] + fallback_mdls))
        timeout_sec = max(3.0, float(AI_CONFIG.get("geminiTimeoutMs", 7500)) / 1000.0)
        last_exc = None
        for mdl in candidate_models:
            try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{mdl}:generateContent?key={urllib.parse.quote(gemini_key.strip())}"
                payload = json.dumps({"contents": [{"parts": [{"text": prompt}]}]}).encode("utf-8")
                req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                    res_json = json.loads(resp.read().decode("utf-8"))
                text = res_json["candidates"][0]["content"]["parts"][0]["text"]
                return {"mode": "gemini_live", "model": mdl, "text": text}
            except Exception as exc:
                last_exc = exc
        fallback_note = f"(Not: Gemini API geçici olarak yoğun [{last_exc.__class__.__name__}], yerleşik uzman motoru yanıtladı.)\n\n"
    else:
        fallback_note = ""

    # Yerleşik Akıllı Bilimsel Yorum Motoru (100% Çevrimdışı Çalışır)
    best_sector = max(
        [("Güneş Enerjisi (GES)", sc["ges"]), ("Rüzgar Enerjisi (RES)", sc["res"]), ("Tarımsal Üretim", sc["agri"])],
        key=lambda x: x[1]
    )

    q_lower = question.lower().strip()
    if q_lower:
        if compare and any(w in q_lower for w in ["kıyas", "karşılaş", "hangisi", "fark", "iki"]):
            cl, csc = compare["location"], compare["ai_scores"]
            ges_w = f"{loc['province']} ({sc['ges']})" if sc["ges"] >= csc["ges"] else f"{cl['province']} ({csc['ges']})"
            res_w = f"{loc['province']} ({sc['res']})" if sc["res"] >= csc["res"] else f"{cl['province']} ({csc['res']})"
            agr_w = f"{loc['province']} ({sc['agri']})" if sc["agri"] >= csc["agri"] else f"{cl['province']} ({csc['agri']})"
            saf_w = f"{loc['province']} ({sc['risk']})" if sc["risk"] <= csc["risk"] else f"{cl['province']} ({csc['risk']})"
            txt = (
                f"{fallback_note}**Konum Kıyaslama Özeti ({loc['province']} vs {cl['province']}):**\n"
                f"• **Güneş Enerjisi (GES):** **{ges_w}** öne çıkıyor ({loc['province']}: {sc['ges']}/100 · {cl['province']}: {csc['ges']}/100).\n"
                f"• **Rüzgar (RES) & Tarım:** RES tarafında **{res_w}**, tarımsal uygunlukta **{agr_w}** daha avantajlı.\n"
                f"• **Afet Güvenliği:** Daha düşük heyelan/erozyon riskiyle **{saf_w}** daha güvenli zemine sahiptir."
            )
            return {"mode": "hybrid_expert", "text": txt}

        if parcel and any(w in q_lower for w in ["2035", "gelecek", "kuraklık", "iklim değiş", "timestral", "projeksiyon"]):
            t_rng = parcel.get("temp_2035_range")
            rng_txt = f" (P10–P90: {t_rng[0]}°C – {t_rng[1]}°C)" if isinstance(t_rng, list) and len(t_rng) == 2 else ""
            txt = (
                f"{fallback_note}**2035 İklim Projeksiyonu ({loc['province']}):** Mistral AI **Timestral-5M** modeline göre 2035 medyan sıcaklığı **{parcel.get('temp_2035')}°C**{rng_txt}, "
                f"yıllık medyan yağış **{parcel.get('precip_2035')} mm** ve yeşil örtü indeksi **{parcel.get('veg_current')} → {parcel.get('veg_2035')}** yönünde öngörülmektedir. "
                f"Bu parselde yılda ~**{parcel.get('rainwater_tons')} ton** yağmur suyu hasadı ve damla sulama planlaması uzun vadeli kuraklık dayanımını güçlendirir."
            )
            return {"mode": "hybrid_expert", "text": txt}

        if any(w in q_lower for w in ["rüzgar", "res", "türbin"]):
            verdict = "yüksek verimli ticari RES yatırımı için uygundur" if sc["res"] >= 65 else (
                "orta ölçekli/hibrit rüzgar türbinleri için değerlendirilebilir" if sc["res"] >= 42 else "düşük rüzgar hızı veya topoğrafik kısıtlar nedeniyle büyük RES için önerilmez"
            )
            txt = (
                f"{fallback_note}**Rüzgar Enerjisi Analizi ({loc['province']}):** Bu noktada 10m yıllık ortalama rüzgar hızı **{m['wind_ms']} m/s** ({m['wind_dir_name']}) "
                f"ve 80m kule yüksekliğinde tahmini güç yoğunluğu **{eng['wind_power_80m_wm2']} W/m²** düzeyindedir. "
                f"GBDT modelimiz **{sc['res']}/100** skor üretmiştir; saha {verdict}. "
                f"Arazi eğiminin **{m['slope_deg']}°** olması {'inşaat ve türbin nakliyesini kolaylaştırır.' if m['slope_deg'] < 14 else 'yol ve vinç platformu maliyetini artıracağından mikro-konumlama gerektirir.'}"
            )
            return {"mode": "hybrid_expert", "text": txt}

        if any(w in q_lower for w in ["güneş", "ges", "panel", "solar", "kapasite", "karbon"]):
            parcel_note = (
                f" Seçili **{parcel.get('area_donum')} dönüm** parselde yaklaşık **{parcel.get('ges_kwp')} kWp** kurulu güç (~**{parcel.get('ges_mwh_yr')} MWh/yıl**, **{parcel.get('households_eq')} hane** eşdeğeri ve yılda **{parcel.get('co2_saved_tons')} ton CO₂** tasarrufu) öngörülür."
                if parcel else ""
            )
            txt = (
                f"{fallback_note}**Güneş Enerjisi (GES) Analizi ({loc['province']}):** Günlük ortalama **{m['sunshine_h']} saat** güneşlenme ve yıllık **{m['precip_mm']} mm** yağış rejimiyle "
                f"GES uygunluk skoru **{sc['ges']}/100** olarak hesaplanmıştır. Paneller **{eng['optimal_pv_tilt_deg']}°** sabit güney eğimle yerleştirildiğinde "
                f"yıllık tahmini **{eng['est_pv_kwh_kwp']} kWh/kWp** elektrik üretimi beklenir. Yamaç bakısının **{m['aspect_name']}** ve eğimin **{m['slope_deg']}°** olması "
                f"{'panel yerleşimi için idealdir.' if m['slope_deg'] < 10 else 'tesviye ve kazık çakma maliyeti doğurabilir.'}{parcel_note}"
            )
            return {"mode": "hybrid_expert", "text": txt}

        if any(w in q_lower for w in ["tarım", "ürün", "ekim", "bitki", "toprak", "ağaç", "su"]):
            crops_str = ", ".join(eng["recommended_crops"])
            rain_note = (
                f" **{parcel.get('area_donum')} dönüm** alanda yıllık ~**{parcel.get('rainwater_tons')} ton** yağmur suyu hasadı (su dengesi %{parcel.get('water_balance_pct')}) mümkündür."
                if parcel else ""
            )
            txt = (
                f"{fallback_note}**Tarımsal Uygunluk Analizi ({loc['province']}):** **{m['elevation_m']} m** rakım, **{m['temp_c']}°C** ortalama sıcaklık ve **{m['precip_mm']} mm** yağış "
                f"koşullarında tarımsal uygunluk skoru **{sc['agri']}/100** olarak tahmin edilmiştir. Bu mikro-iklim için önerilen başlıca ürünler: **{crops_str}**. "
                f"{'Eğim yüksek olduğu için eğime dik sürüm veya teraslama şarttır.' if m['slope_deg'] >= 10 else 'Düşük eğim makineli tarım ve damla sulama için elverişlidir.'}{rain_note}"
            )
            return {"mode": "hybrid_expert", "text": txt}

        if any(w in q_lower for w in ["heyelan", "afet", "erozyon", "sel", "risk", "deprem"]):
            risk_lvl = "YÜKSEK" if sc["risk"] >= 65 else ("ORTA" if sc["risk"] >= 38 else "DÜŞÜK")
            txt = (
                f"{fallback_note}**Doğal Afet (Heyelan & Erozyon) Değerlendirmesi:** Yapay zeka modelimiz bu noktada **{sc['risk']}/100 ({risk_lvl})** risk skoru hesaplamıştır. "
                f"**{m['slope_deg']}°** eğim ile **{m['precip_mm']} mm/yıl** yağışın birlikte etkisi "
                f"{'yamaç doygunluğunu artırarak kütle hareketi/heyelan tehlikesi oluşturmaktadır; drenaj kanalları ve derin köklü ağaçlandırma önerilir.' if sc['risk'] >= 55 else 'kütle hareketi açısından sınırlı bir tehlike göstermektedir; ancak mevsimsel sağanaklarda yüzeysel akış kontrolü sağlanmalıdır.'}"
            )
            return {"mode": "hybrid_expert", "text": txt}

    # Genel Kapsamlı Rapor
    risk_note = (
        f"Yüksek eğim ({m['slope_deg']}°) ve yağış ({m['precip_mm']} mm) birleşimi nedeniyle **heyelan/erozyon riski yüksektir ({sc['risk']}/100)**; yamaç drenajı ve teraslama uygulanmalıdır."
        if sc["risk"] >= 58 else
        f"Heyelan ve şiddetli erozyon riski **{sc['risk']}/100** ile kontrol edilebilir düzeydedir."
    )
    proj_note = (
        f" Timestral-5M 2035 medyanı **{parcel.get('temp_2035')}°C** ve **{parcel.get('precip_2035')} mm** düzeyindedir."
        if parcel and parcel.get("temp_2035") is not None else ""
    )
    summary = (
        f"{fallback_note}• **Topoğrafik ve İklimsel Karakter:** {loc['province']} ({loc['region']}) sınırlarındaki bu nokta **{m['elevation_m']} m** rakımda, "
        f"**{loc['terrain_type']}** karakterindedir. Türkiye ortalamasına (1132 m, 574 mm) kıyasla "
        f"**{'daha yüksek' if m['elevation_m'] > 1132 else 'daha alçak'}** rakımlı ve **{'daha yağışlı' if m['precip_mm'] > 574 else 'daha kurak/az yağışlı'}** ({m['precip_mm']} mm/yıl) bir yapı gösterir.{proj_note}\n"
        f"• **Yapay Zeka Yatırım & Üretim Önerisi:** GBDT modellerimize göre sahanın en güçlü potansiyeli **{best_sector[0]} ({best_sector[1]}/100)** alanındadır. "
        f"GES kurulumunda **{eng['optimal_pv_tilt_deg']}°** panel açısıyla ~**{eng['est_pv_kwh_kwp']} kWh/kWp**, tarımda ise **{', '.join(eng['recommended_crops'][:3])}** öne çıkmaktadır.\n"
        f"• **Mühendislik ve Afet Riski Notu:** {risk_note}"
    )
    return {"mode": "hybrid_expert", "text": summary}


class AppRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=PUBLIC_DIR, **kwargs)

    def log_message(self, fmt, *args):
        # Temiz konsol çıktısı
        sys.stdout.write(f"[HTTP] {self.address_string()} - {fmt % args}\n")

    def _send_json(self, status: int, data: dict):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            self._send_json(200, {
                "status": "ok",
                "project": "TÜR-3D İKLİM AI (TÜBİTAK 4006)",
                "grid_shape": [GRID_DATA["rows"], GRID_DATA["cols"]],
                "provinces_count": len(PROVINCES),
                "ml_algorithm": ML_BUNDLE["algorithm"]
            })
            return
        if parsed.path == "/api/model-metrics":
            summary = {
                "algorithm": ML_BUNDLE["algorithm"],
                "dataset_size": ML_BUNDLE["dataset_size"],
                "feature_labels_tr": ML_BUNDLE["feature_labels_tr"],
                "benchmark_validation": ML_BUNDLE.get("benchmark_validation", []),
                "models": {
                    k: {
                        "title": v["title"],
                        "description": v["description"],
                        "metrics": v["metrics"],
                        "feature_importances": v["feature_importances"],
                        "n_trees": len(v["trees"])
                    }
                    for k, v in ML_BUNDLE["models"].items()
                }
            }
            self._send_json(200, summary)
            return
        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        length = int(self.headers.get("Content-Length", "0"))
        max_bytes = int(AI_CONFIG.get("maxBodyBytes", 16384))
        if length > max_bytes:
            self._send_json(413, {"error": "İstek boyutu güvenlik sınırını aşıyor."})
            return
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "Geçersiz JSON gövdesi"})
            return

        if parsed.path == "/api/analyze":
            lat = body.get("lat", 39.93)
            lon = body.get("lon", 32.86)
            prefer_online = bool(body.get("prefer_online", False))
            result = analyze_coordinate(lat, lon, prefer_online=prefer_online)
            self._send_json(200, result)
            return

        if parsed.path == "/api/ai-comment":
            analysis = body.get("analysis")
            if not analysis or not analysis.get("in_turkey"):
                self._send_json(400, {"error": "Geçerli analiz verisi gerekli"})
                return
            question = str(body.get("question", "") or "").strip()
            max_q = int(AI_CONFIG.get("maxQuestionLen", 400))
            if len(question) > max_q:
                self._send_json(400, {"error": f"Soru en fazla {max_q} karakter olabilir."})
                return
            extra = {
                "parcel": body.get("parcel"),
                "address": body.get("address"),
                "compare": body.get("compare"),
                "scenario": body.get("scenario"),
                "history": body.get("history")
            }
            gemini_key = os.environ.get("GEMINI_API_KEY", "")
            reply = generate_expert_commentary(analysis, question=question, gemini_key=gemini_key, extra=extra)
            self._send_json(200, reply)
            return

        self._send_json(404, {"error": "Bilinmeyen API uç noktası"})


def main():
    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("application/json", ".json")
    load_dotenv()
    load_datasets()

    port = int(os.environ.get("PORT", "8080"))
    server = None
    for candidate in range(port, port + 15):
        try:
            server = ThreadingHTTPServer(("0.0.0.0", candidate), AppRequestHandler)
            port = candidate
            break
        except OSError:
            continue

    if server is None:
        print("[HATA] Uygun port bulunamadı.")
        sys.exit(1)

    print("=" * 68)
    print("  TÜR-3D İKLİM AI — TÜBİTAK 4006 Bilim Fuarı Projesi Hazır!")
    print(f"  Tarayıcıdan açın: http://localhost:{port}")
    print("  Çıkmak için Ctrl+C tuşlarına basın.")
    print("=" * 68)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[BİLGİ] Sunucu kapatıldı.")
        server.server_close()


if __name__ == "__main__":
    main()
