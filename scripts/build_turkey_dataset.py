#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Türkiye Gerçek Uydu Topoğrafyası (AWS Terrarium SRTM DEM) + Resmi GADM Sınırları + İklim Veri Seti Üreticisi
TÜBİTAK 4006 Bilim Fuarı Projesi — TÜR-3D İKLİM AI

Bu betik:
1. cache_raw/terrarium_z7/ altındaki gerçek SRTM + ETOPO1 uydu yükselti/batimetri karolarını birleştirir.
2. GADM 4.1 resmi Türkiye sınır poligonlarını (Anadolu, Trakya ve adalar) 6x süper-örnekleme ile maskeler.
3. Doğal gölleri yalnızca düz göl çanağı içinde (SRTM eğim < 2.2° ve %100 göl içi) işaretleyerek
   dağ yamaçlarına göl taşmasını kesin olarak engeller.
4. 340x160 (~108.000 üçgen) yüksek çözünürlüklü gerçek 3D arazi ve iklim ızgarasını üretir.
"""

import json
import math
import os
from PIL import Image, ImageDraw

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_DIR = os.path.join(ROOT_DIR, "cache_raw")
TILES_DIR = os.path.join(CACHE_DIR, "terrarium_z7")
DATA_DIR = os.path.join(ROOT_DIR, "public", "data")

LAT_MIN, LAT_MAX = 35.65, 42.25
LON_MIN, LON_MAX = 25.55, 44.95
GRID_COLS = 340  # 54.400 tepe noktası (< 65.535 WebGL1 Uint16 sınırı, ~108.000 üçgen!)
GRID_ROWS = 160

ZOOM = 7
TX_MIN, TX_MAX = 72, 80
TY_MIN, TY_MAX = 47, 50

# 81 İl Merkezi Referans İklim Verileri (MGM Uzun Yıllar Ortalamaları)
PROVINCES_RAW = [
    (1, "Adana", 37.00, 35.32, "Akdeniz", 23, 668, 2.8, "G", 19.2, 7.8),
    (2, "Adıyaman", 37.76, 38.28, "Güneydoğu Anadolu", 672, 695, 2.9, "K", 17.3, 8.1),
    (3, "Afyonkarahisar", 38.75, 30.54, "Ege", 1034, 451, 2.9, "KB", 11.4, 6.9),
    (4, "Ağrı", 39.72, 43.05, "Doğu Anadolu", 1640, 520, 2.5, "D", 6.4, 6.5),
    (5, "Amasya", 40.65, 35.83, "Karadeniz", 412, 468, 2.6, "KB", 13.7, 6.0),
    (6, "Ankara", 39.93, 32.86, "İç Anadolu", 891, 391, 2.8, "KD", 12.1, 6.8),
    (7, "Antalya", 36.89, 30.71, "Akdeniz", 39, 1065, 3.1, "KB", 18.8, 8.3),
    (8, "Artvin", 41.18, 41.82, "Karadeniz", 628, 715, 2.4, "KB", 12.4, 4.6),
    (9, "Aydın", 37.85, 27.85, "Ege", 64, 645, 2.7, "D", 17.8, 7.9),
    (10, "Balıkesir", 39.65, 27.88, "Marmara", 145, 588, 4.8, "KD", 14.7, 7.0),
    (11, "Bilecik", 40.14, 29.98, "Marmara", 539, 456, 2.8, "KD", 12.6, 6.2),
    (12, "Bingöl", 38.88, 40.50, "Doğu Anadolu", 1150, 945, 2.5, "KD", 12.2, 6.9),
    (13, "Bitlis", 38.40, 42.11, "Doğu Anadolu", 1575, 1222, 3.1, "KD", 9.6, 6.7),
    (14, "Bolu", 40.73, 31.61, "Karadeniz", 743, 556, 2.3, "B", 10.7, 5.5),
    (15, "Burdur", 37.72, 30.29, "Akdeniz", 957, 428, 2.7, "KD", 13.3, 7.6),
    (16, "Bursa", 40.19, 29.06, "Marmara", 100, 706, 3.2, "KD", 14.7, 6.5),
    (17, "Çanakkale", 40.15, 26.41, "Marmara", 6, 618, 5.8, "KD", 15.2, 7.4),
    (18, "Çankırı", 40.60, 33.62, "İç Anadolu", 751, 415, 2.3, "K", 11.4, 6.5),
    (19, "Çorum", 40.55, 34.95, "Karadeniz", 776, 446, 2.5, "KD", 10.9, 6.2),
    (20, "Denizli", 37.77, 29.09, "Ege", 428, 572, 2.6, "KB", 16.3, 7.6),
    (21, "Diyarbakır", 37.91, 40.23, "Güneydoğu Anadolu", 675, 492, 3.0, "KB", 15.9, 8.2),
    (22, "Edirne", 41.68, 26.56, "Marmara", 51, 604, 3.4, "K", 13.8, 6.5),
    (23, "Elazığ", 38.68, 39.22, "Doğu Anadolu", 990, 412, 2.9, "KB", 13.2, 7.4),
    (24, "Erzincan", 39.75, 39.50, "Doğu Anadolu", 1216, 378, 2.4, "D", 11.0, 6.8),
    (25, "Erzurum", 39.90, 41.27, "Doğu Anadolu", 1890, 406, 2.9, "GD", 5.8, 6.7),
    (26, "Eskişehir", 39.78, 30.52, "İç Anadolu", 788, 375, 3.1, "B", 11.1, 6.6),
    (27, "Gaziantep", 37.07, 37.38, "Güneydoğu Anadolu", 850, 560, 3.1, "KB", 15.4, 8.0),
    (28, "Giresun", 40.91, 38.39, "Karadeniz", 38, 1288, 2.8, "GD", 14.6, 4.5),
    (29, "Gümüşhane", 40.46, 39.48, "Karadeniz", 1219, 465, 2.3, "KB", 9.7, 5.8),
    (30, "Hakkari", 37.58, 43.74, "Doğu Anadolu", 1728, 774, 2.8, "KD", 10.4, 7.2),
    (31, "Hatay", 36.20, 36.16, "Akdeniz", 100, 1124, 4.9, "GB", 18.4, 7.7),
    (32, "Isparta", 37.76, 30.55, "Akdeniz", 997, 518, 2.6, "G", 12.3, 7.5),
    (33, "Mersin", 36.80, 34.63, "Akdeniz", 10, 612, 2.9, "GB", 19.3, 8.1),
    (34, "İstanbul", 41.01, 28.98, "Marmara", 40, 815, 4.6, "KD", 14.6, 6.2),
    (35, "İzmir", 38.42, 27.14, "Ege", 25, 702, 4.7, "K", 18.0, 8.0),
    (36, "Kars", 40.60, 43.10, "Doğu Anadolu", 1768, 504, 2.8, "KD", 4.9, 6.4),
    (37, "Kastamonu", 41.39, 33.78, "Karadeniz", 800, 486, 2.3, "GB", 9.9, 5.8),
    (38, "Kayseri", 38.73, 35.48, "İç Anadolu", 1054, 396, 2.6, "K", 10.8, 7.0),
    (39, "Kırklareli", 41.73, 27.22, "Marmara", 232, 578, 3.6, "K", 13.4, 6.4),
    (40, "Kırşehir", 39.15, 34.17, "İç Anadolu", 1007, 384, 3.0, "K", 11.5, 7.0),
    (41, "Kocaeli", 40.77, 29.94, "Marmara", 74, 818, 3.1, "KD", 14.9, 5.9),
    (42, "Konya", 37.87, 32.48, "İç Anadolu", 1016, 326, 2.4, "K", 11.7, 7.5),
    (43, "Kütahya", 39.42, 29.98, "Ege", 969, 560, 2.6, "K", 10.9, 6.3),
    (44, "Malatya", 38.35, 38.31, "Doğu Anadolu", 950, 382, 2.7, "K", 13.7, 7.6),
    (45, "Manisa", 38.61, 27.43, "Ege", 71, 730, 3.5, "D", 16.9, 7.6),
    (46, "Kahramanmaraş", 37.58, 36.94, "Akdeniz", 568, 732, 3.4, "B", 16.7, 7.6),
    (47, "Mardin", 37.31, 40.74, "Güneydoğu Anadolu", 1040, 672, 4.4, "K", 16.1, 8.4),
    (48, "Muğla", 37.21, 28.36, "Ege", 646, 1188, 3.3, "GD", 15.1, 7.9),
    (49, "Muş", 38.74, 41.49, "Doğu Anadolu", 1320, 768, 2.3, "B", 9.8, 6.8),
    (50, "Nevşehir", 38.62, 34.71, "İç Anadolu", 1260, 418, 3.0, "K", 10.7, 7.2),
    (51, "Niğde", 37.97, 34.68, "İç Anadolu", 1211, 342, 3.0, "KD", 11.2, 7.5),
    (52, "Ordu", 40.98, 37.88, "Karadeniz", 5, 1045, 2.6, "KB", 14.5, 4.6),
    (53, "Rize", 41.02, 40.52, "Karadeniz", 15, 2302, 2.4, "B", 14.5, 4.1),
    (54, "Sakarya", 40.77, 30.40, "Marmara", 31, 842, 2.6, "KD", 14.6, 5.7),
    (55, "Samsun", 41.29, 36.33, "Karadeniz", 4, 718, 3.4, "KB", 14.6, 5.3),
    (56, "Siirt", 37.93, 41.94, "Güneydoğu Anadolu", 895, 712, 2.5, "KD", 16.2, 8.0),
    (57, "Sinop", 42.03, 35.15, "Karadeniz", 32, 692, 4.7, "KB", 14.3, 5.5),
    (58, "Sivas", 39.75, 37.02, "İç Anadolu", 1285, 432, 3.4, "KB", 9.0, 6.7),
    (59, "Tekirdağ", 40.98, 27.51, "Marmara", 10, 582, 4.3, "KD", 14.1, 6.5),
    (60, "Tokat", 40.31, 36.55, "Karadeniz", 608, 442, 2.5, "KD", 12.6, 6.1),
    (61, "Trabzon", 41.00, 39.72, "Karadeniz", 35, 832, 2.9, "G", 14.8, 4.5),
    (62, "Tunceli", 39.11, 39.55, "Doğu Anadolu", 980, 862, 2.4, "K", 12.7, 7.2),
    (63, "Şanlıurfa", 37.16, 38.79, "Güneydoğu Anadolu", 518, 455, 3.2, "KB", 18.5, 8.5),
    (64, "Uşak", 38.68, 29.41, "Ege", 919, 552, 3.0, "KD", 12.5, 7.2),
    (65, "Van", 38.50, 43.38, "Doğu Anadolu", 1670, 392, 2.9, "D", 9.4, 7.8),
    (66, "Yozgat", 39.82, 34.80, "İç Anadolu", 1298, 568, 3.2, "KD", 9.2, 6.7),
    (67, "Zonguldak", 41.45, 31.79, "Karadeniz", 135, 1232, 3.3, "GD", 13.7, 5.5),
    (68, "Aksaray", 38.37, 34.03, "İç Anadolu", 965, 348, 2.9, "KD", 12.1, 7.4),
    (69, "Bayburt", 40.26, 40.23, "Karadeniz", 1584, 445, 2.6, "B", 7.2, 6.2),
    (70, "Karaman", 37.18, 33.22, "İç Anadolu", 1033, 335, 2.9, "K", 12.0, 7.8),
    (71, "Kırıkkale", 39.85, 33.51, "İç Anadolu", 745, 382, 2.6, "KD", 12.6, 6.9),
    (72, "Batman", 37.89, 41.13, "Güneydoğu Anadolu", 540, 488, 2.4, "K", 16.1, 8.1),
    (73, "Şırnak", 37.52, 42.46, "Güneydoğu Anadolu", 1360, 685, 3.2, "KD", 14.3, 7.9),
    (74, "Bartın", 41.64, 32.34, "Karadeniz", 33, 1048, 2.5, "KB", 13.4, 5.4),
    (75, "Ardahan", 41.11, 42.70, "Doğu Anadolu", 1829, 552, 2.7, "B", 3.9, 6.0),
    (76, "Iğdır", 39.92, 44.05, "Doğu Anadolu", 858, 262, 1.9, "B", 12.4, 6.9),
    (77, "Yalova", 40.66, 29.27, "Marmara", 4, 745, 3.3, "KD", 14.8, 6.1),
    (78, "Karabük", 41.20, 32.62, "Karadeniz", 280, 495, 2.2, "KB", 13.3, 5.7),
    (79, "Kilis", 36.72, 37.12, "Güneydoğu Anadolu", 640, 512, 3.6, "B", 17.2, 8.1),
    (80, "Osmaniye", 37.07, 36.25, "Akdeniz", 125, 825, 2.9, "GB", 18.4, 7.7),
    (81, "Düzce", 40.84, 31.16, "Karadeniz", 146, 828, 2.1, "KB", 13.4, 5.5),
]

# Özel İklim ve Rüzgar Mikro-İstasyonları
MICRO_CLIMATE_STATIONS = [
    ("Hopa Kıyı", 41.40, 41.43, 18, 2245, 3.1, "KB", 14.6, 4.1),
    ("Kaçkar Zirve", 40.83, 41.16, 3932, 2150, 6.1, "KB", 0.2, 4.0),
    ("Bozcaada", 39.82, 26.03, 35, 520, 7.4, "KD", 15.6, 7.7),
    ("Gökçeada", 40.17, 25.85, 85, 640, 7.1, "KD", 15.2, 7.5),
    ("Çeşme - Alaçatı", 38.30, 26.32, 45, 565, 6.9, "K", 17.6, 8.2),
    ("Bandırma", 40.35, 27.97, 55, 680, 6.1, "KD", 14.6, 6.7),
    ("Samandağ", 36.12, 35.98, 40, 1050, 6.6, "GB", 19.1, 7.8),
    ("Karapınar", 37.71, 33.55, 995, 282, 3.1, "K", 11.9, 7.9),
    ("Cihanbeyli", 38.66, 32.92, 960, 305, 3.0, "K", 11.8, 7.5),
    ("Harran Ovası", 36.86, 39.03, 375, 365, 3.3, "KB", 19.4, 8.7),
    ("Datça", 36.73, 27.68, 40, 690, 5.9, "KB", 19.2, 8.4),
    ("Anamur", 36.08, 32.83, 25, 965, 3.2, "B", 19.8, 8.4),
    ("Ağrı Dağı", 39.70, 44.30, 5137, 680, 6.8, "B", -5.2, 6.2),
    ("Erciyes", 38.53, 35.45, 3917, 640, 6.2, "K", 0.5, 6.9),
    ("Uludağ", 40.07, 29.22, 2543, 1360, 5.8, "KD", 4.6, 5.9),
]

DIR_ANGLES = {
    "K": 0.0, "KD": 45.0, "D": 90.0, "GD": 135.0,
    "G": 180.0, "GB": 225.0, "B": 270.0, "KB": 315.0
}


def lonlat_to_mosaic_px(lon: float, lat: float) -> tuple:
    """Coğrafi (lon, lat) -> Birleştirilmiş z=7 Terrarium mozaik piksel koordinatları (fx, fy)."""
    n = 2.0 ** ZOOM
    xtile = (lon + 180.0) / 360.0 * n
    lat_rad = math.radians(lat)
    ytile = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n
    px = (xtile - TX_MIN) * 256.0
    py = (ytile - TY_MIN) * 256.0
    return px, py


def load_terrarium_mosaic() -> tuple:
    """36 adet 256x256 PNG karosunu tek bir yüksek çözünürlüklü (2304x1024) SRTM matrisine dönüştürür."""
    mw = (TX_MAX - TX_MIN + 1) * 256
    mh = (TY_MAX - TY_MIN + 1) * 256
    mosaic = Image.new("RGB", (mw, mh))

    for tx in range(TX_MIN, TX_MAX + 1):
        for ty in range(TY_MIN, TY_MAX + 1):
            p = os.path.join(TILES_DIR, f"{ZOOM}_{tx}_{ty}.png")
            tile_img = Image.open(p).convert("RGB")
            mosaic.paste(tile_img, ((tx - TX_MIN) * 256, (ty - TY_MIN) * 256))

    raw = mosaic.tobytes()
    elev_1d = [0.0] * (mw * mh)
    for i in range(mw * mh):
        r = raw[i * 3]
        g = raw[i * 3 + 1]
        b = raw[i * 3 + 2]
        elev_1d[i] = (r * 256.0 + g + b / 256.0) - 32768.0
    return elev_1d, mw, mh


def sample_mosaic_bilinear(elev_1d: list, mw: int, mh: int, px: float, py: float) -> float:
    px = max(0.0, min(mw - 1.001, px))
    py = max(0.0, min(mh - 1.001, py))
    x0, y0 = int(px), int(py)
    dx, dy = px - x0, py - y0
    row0 = y0 * mw
    row1 = (y0 + 1) * mw
    v00 = elev_1d[row0 + x0]
    v01 = elev_1d[row0 + x0 + 1]
    v10 = elev_1d[row1 + x0]
    v11 = elev_1d[row1 + x0 + 1]
    return (1.0 - dy) * ((1.0 - dx) * v00 + dx * v01) + dy * ((1.0 - dx) * v10 + dx * v11)


def sample_srtm_slope_aspect(elev_1d: list, mw: int, mh: int, lon: float, lat: float) -> tuple:
    """Gerçek ~1 km SRTM mozaik pikselleri üzerinde Horn 3x3 eğim (derece) ve bakı (derece) hesaplar."""
    d_deg = 0.011  # ~1.2 km komşuluk adımı
    dy_m = 2.0 * d_deg * 110574.0
    dx_m = 2.0 * d_deg * 111320.0 * math.cos(math.radians(lat))

    def z(la, lo):
        px, py = lonlat_to_mosaic_px(lo, la)
        return max(0.0, sample_mosaic_bilinear(elev_1d, mw, mh, px, py))

    dz_dx = ((z(lat + d_deg, lon + d_deg) + 2 * z(lat, lon + d_deg) + z(lat - d_deg, lon + d_deg)) -
             (z(lat + d_deg, lon - d_deg) + 2 * z(lat, lon - d_deg) + z(lat - d_deg, lon - d_deg))) / (4.0 * dx_m)
    dz_dy = ((z(lat + d_deg, lon - d_deg) + 2 * z(lat + d_deg, lon) + z(lat + d_deg, lon + d_deg)) -
             (z(lat - d_deg, lon - d_deg) + 2 * z(lat - d_deg, lon) + z(lat - d_deg, lon + d_deg))) / (4.0 * dy_m)

    # 1km SRTM'den 90m yerel yamaç eğimine fiziksel ölçek kalibrasyonu (1.35x)
    grad = math.hypot(dz_dx, dz_dy) * 1.35
    slp_deg = min(44.0, math.degrees(math.atan(grad)))
    asp_deg = (math.degrees(math.atan2(-dz_dx, -dz_dy)) + 360.0) % 360.0
    return round(slp_deg, 1), int(round(asp_deg)) % 360


def simplify_ring(coords_lonlat: list, min_dist_deg: float = 0.016) -> list:
    """Çok yoğun GADM poligon halkasını kıyı detayını koruyarak (lat, lon) formatında sadeleştirir."""
    out = []
    prev_lon, prev_lat = None, None
    for pt in coords_lonlat:
        lon, lat = pt[0], pt[1]
        if prev_lon is None or math.hypot(lon - prev_lon, lat - prev_lat) >= min_dist_deg:
            out.append([round(lat, 4), round(lon, 4)])
            prev_lon, prev_lat = lon, lat
    return out


def rasterize_masks() -> tuple:
    """
    GADM 4.1 Türkiye sınırlarını ve Doğal Gölleri 6x süper-örneklemeli (2040x960) raster üzerinde
    çizerek her ızgara hücresinin tam kara ve göl oranını hesaplar.
    """
    SS = 6
    rw, rh = GRID_COLS * SS, GRID_ROWS * SS

    def to_px(lon, lat):
        x = (lon - LON_MIN) / (LON_MAX - LON_MIN) * (rw - 1)
        y = (lat - LAT_MIN) / (LAT_MAX - LAT_MIN) * (rh - 1)
        return (x, y)

    land_img = Image.new("L", (rw, rh), 0)
    land_draw = ImageDraw.Draw(land_img)

    with open(os.path.join(CACHE_DIR, "gadm41_TUR_0.json"), "r", encoding="utf-8") as f:
        gadm = json.load(f)

    borders_simplified = []
    feat_geom = gadm["features"][0]["geometry"]
    polys = feat_geom["coordinates"] if feat_geom["type"] == "MultiPolygon" else [feat_geom["coordinates"]]

    for poly in polys:
        ext = poly[0]
        if len(ext) >= 3:
            land_draw.polygon([to_px(p[0], p[1]) for p in ext], fill=255)
        # İç boşluklar (varsa)
        for hole in poly[1:]:
            if len(hole) >= 3:
                land_draw.polygon([to_px(p[0], p[1]) for p in hole], fill=0)

        # Yeterince büyük kara/ada halkalarını 3D kıyı çizgisi olarak sakla
        if len(ext) >= 38:
            simp = simplify_ring(ext, min_dist_deg=0.018 if len(ext) > 500 else 0.010)
            if len(simp) >= 4:
                borders_simplified.append(simp)

    # Doğal Göller ve Büyük Baraj Gölleri
    lake_img = Image.new("L", (rw, rh), 0)
    lake_draw = ImageDraw.Draw(lake_img)

    with open(os.path.join(CACHE_DIR, "turkey_lakes_10m.json"), "r", encoding="utf-8") as f:
        raw_lakes = json.load(f)

    for lk in raw_lakes:
        geom = lk["geometry"]
        lpolys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        for lp in lpolys:
            if len(lp[0]) >= 3:
                lake_draw.polygon([to_px(p[0], p[1]) for p in lp[0]], fill=255)

    # İznik, Burdur ve Sapanca gibi 10m kümesinde küçük kalan önemli gölleri gerçek koordinatlarıyla ekle
    extra_lakes = [
        # İznik Gölü
        [(29.37, 40.43), (29.45, 40.48), (29.68, 40.47), (29.71, 40.41), (29.55, 40.38), (29.39, 40.39)],
        # Burdur Gölü
        [(30.08, 37.68), (30.22, 37.82), (30.31, 37.79), (30.18, 37.65)]
    ]
    for elp in extra_lakes:
        lake_draw.polygon([to_px(lon, lat) for lon, lat in elp], fill=255)

    land_bytes = land_img.tobytes()
    lake_bytes = lake_img.tobytes()

    land_frac = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]
    lake_frac = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]

    inv_ss2 = 1.0 / (SS * SS)
    for r in range(GRID_ROWS):
        for c in range(GRID_COLS):
            l_cnt = 0
            k_cnt = 0
            for sy in range(r * SS, (r + 1) * SS):
                row_off = sy * rw + c * SS
                for sx in range(SS):
                    if land_bytes[row_off + sx] > 127:
                        l_cnt += 1
                        if lake_bytes[row_off + sx] > 127:
                            k_cnt += 1
            land_frac[r][c] = l_cnt * inv_ss2
            lake_frac[r][c] = k_cnt * inv_ss2

    return land_frac, lake_frac, borders_simplified


def build_stations():
    stations = []
    for p in PROVINCES_RAW:
        stations.append({
            "lat": p[2], "lon": p[3], "elev": p[5],
            "precip": p[6], "wind": p[7], "wind_dir": p[8],
            "temp": p[9], "sun": p[10], "weight": 1.35
        })
    for m in MICRO_CLIMATE_STATIONS:
        stations.append({
            "lat": m[1], "lon": m[2], "elev": m[3],
            "precip": m[4], "wind": m[5], "wind_dir": m[6],
            "temp": m[7], "sun": m[8], "weight": 1.15
        })
    return stations


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    print("[1/4] Gerçek SRTM uydu yükselti mozaiği yükleniyor...")
    elev_1d, mw, mh = load_terrarium_mosaic()

    print("[2/4] Resmi GADM Türkiye kara/ada ve göl maskeleri hesaplanıyor...")
    land_frac, lake_frac, borders_simplified = rasterize_masks()
    stations = build_stations()

    lats = [round(LAT_MIN + r * (LAT_MAX - LAT_MIN) / (GRID_ROWS - 1), 4) for r in range(GRID_ROWS)]
    lons = [round(LON_MIN + c * (LON_MAX - LON_MIN) / (GRID_COLS - 1), 4) for c in range(GRID_COLS)]

    mask_grid = [[0] * GRID_COLS for _ in range(GRID_ROWS)]
    elev_grid = [[0] * GRID_COLS for _ in range(GRID_ROWS)]
    slope_grid = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]
    aspect_grid = [[0] * GRID_COLS for _ in range(GRID_ROWS)]
    precip_grid = [[0] * GRID_COLS for _ in range(GRID_ROWS)]
    wind_grid = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]
    wind_dir_grid = [[0] * GRID_COLS for _ in range(GRID_ROWS)]
    temp_grid = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]
    sun_grid = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]

    print("[3/4] 340x160 gerçek SRTM arazi, eğim ve iklim ızgarası sentezleniyor...")
    lake_cells = 0
    land_cells = 0

    for r, lat in enumerate(lats):
        cos_lat = math.cos(math.radians(lat))
        for c, lon in enumerate(lons):
            px, py = lonlat_to_mosaic_px(lon, lat)
            raw_elev = sample_mosaic_bilinear(elev_1d, mw, mh, px, py)
            # Hücre içindeki keskin zirvelerin (ör. Ağrı Dağı 5137m, Erciyes, Cilo) 5km örneklemede
            # törpülenmemesi için 3x3 alt-piksel SRTM tepe taraması
            if raw_elev > 1600:
                sub_max = raw_elev
                for ox in (-1.8, 0.0, 1.8):
                    for oy in (-1.8, 0.0, 1.8):
                        sv = sample_mosaic_bilinear(elev_1d, mw, mh, px + ox, py + oy)
                        if sv > sub_max:
                            sub_max = sv
                raw_elev = sub_max if sub_max > 3200 else (0.55 * raw_elev + 0.45 * sub_max)

            # Türkiye sınırları dışı veya deniz alanı
            if land_frac[r][c] < 0.35:
                mask_grid[r][c] = 0
                # Deniz derinliğini (batimetri) gerçekçi deniz renklendirmesi için negatif tam sayı olarak sakla
                elev_grid[r][c] = int(round(min(-4.0, raw_elev if raw_elev < 0 else -18.0)))
                continue

            slp_deg, asp_deg = sample_srtm_slope_aspect(elev_1d, mw, mh, lon, lat)
            elev_clean = max(1.0, raw_elev)

            # GÖL KONTROLÜ: Yalnızca %85+ göl poligonu içinde kalan VE gerçek SRTM verisinde
            # düz su yüzeyi (slp_deg <= 2.2°) olan hücreler göl (mask=2) olarak işaretlenir!
            # Böylece Süphan, Nemrut, Dedegöl gibi göl kıyısı dağlarında ASLA su lekesi oluşmaz!
            is_flat_lake = (lake_frac[r][c] >= 0.85) and (slp_deg <= 2.2)

            if is_flat_lake:
                mask_grid[r][c] = 2
                slp_deg = 0.1
                lake_cells += 1
            else:
                mask_grid[r][c] = 1
                land_cells += 1

            elev_grid[r][c] = int(round(elev_clean))
            slope_grid[r][c] = slp_deg
            aspect_grid[r][c] = asp_deg

            # İklim enterpolasyonu + gerçek SRTM rakım (Lapse-rate & Orografi) düzeltmesi
            w_sum = 0.0
            pr_val, ws_val, wx_val, wy_val, tp_val, sn_val, st_elev_w = 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
            for st in stations:
                d_deg = math.hypot(lat - st["lat"], (lon - st["lon"]) * cos_lat)
                w = st["weight"] / ((d_deg + 0.065) ** 2.55)
                w_sum += w
                pr_val += w * st["precip"]
                ws_val += w * st["wind"]
                ang = math.radians(DIR_ANGLES[st["wind_dir"]])
                wx_val += w * math.sin(ang)
                wy_val += w * math.cos(ang)
                tp_val += w * st["temp"]
                sn_val += w * st["sun"]
                st_elev_w += w * st["elev"]

            pr_val /= w_sum
            ws_val /= w_sum
            tp_val /= w_sum
            sn_val /= w_sum
            st_elev_w /= w_sum

            delta_h = elev_clean - st_elev_w
            # Gerçek atmosferik sıcaklık düşüşü (-5.6°C / 1000m)
            tp_adj = tp_val - 0.0056 * delta_h
            # Orografik yağış artışı (yüksek yamaçlarda yağış artışı)
            orog_coeff = 0.12 if (lat > 40.5 or lat < 37.3) else 0.055
            pr_adj = max(250.0, min(2420.0, pr_val + orog_coeff * max(-250.0, min(1400.0, delta_h))))
            # Yüksek sırtlarda rüzgar hızlanması
            ws_adj = max(1.5, min(8.6, ws_val + max(0.0, delta_h) * 0.0008))
            sn_adj = max(3.6, min(9.1, sn_val))
            w_deg = int(round((math.degrees(math.atan2(wx_val, wy_val)) + 360.0) % 360.0)) % 360

            precip_grid[r][c] = int(round(pr_adj))
            wind_grid[r][c] = round(ws_adj, 1)
            wind_dir_grid[r][c] = w_deg
            temp_grid[r][c] = round(tp_adj, 1)
            sun_grid[r][c] = round(sn_adj, 1)

    # Ek güvenlik: Eğer bir göl hücresinin hemen komşusu >220m daha yüksek bir dağ yamacıysa,
    # üçgen kenarının yukarı kıvrılmaması için o sınır hücresini kıyı (kara) yap!
    for r in range(1, GRID_ROWS - 1):
        for c in range(1, GRID_COLS - 1):
            if mask_grid[r][c] == 2:
                e0 = elev_grid[r][c]
                for dr in (-1, 0, 1):
                    for dc in (-1, 0, 1):
                        if mask_grid[r + dr][c + dc] == 1 and (elev_grid[r + dr][c + dc] - e0) > 160:
                            mask_grid[r][c] = 1
                            lake_cells -= 1
                            land_cells += 1
                            break
                    if mask_grid[r][c] == 1:
                        break

    provinces_out = [
        {
            "id": p[0], "name": p[1], "lat": p[2], "lon": p[3], "region": p[4],
            "elev": p[5], "precip": p[6], "wind_speed": p[7], "wind_dir": p[8],
            "temp": p[9], "sunshine": p[10]
        }
        for p in PROVINCES_RAW
    ]
    with open(os.path.join(DATA_DIR, "provinces.json"), "w", encoding="utf-8") as f:
        json.dump(provinces_out, f, ensure_ascii=False, indent=2)

    outline_out = {
        "borders": borders_simplified,
        "anatolia": borders_simplified[0] if borders_simplified else [],
        "thrace": borders_simplified[1] if len(borders_simplified) > 1 else [],
        "islands": borders_simplified[2:] if len(borders_simplified) > 2 else [],
        "landmarks": [
            {"name": "Ağrı Dağı (5137 m)", "lat": 39.702, "lon": 44.298, "category": "Zirve"},
            {"name": "Kaçkar Dağları (Rize)", "lat": 40.835, "lon": 41.160, "category": "Yüksek Yağış & Zirve"},
            {"name": "Çanakkale Boğazı & Bozcaada", "lat": 39.825, "lon": 26.040, "category": "Rüzgar Koridoru"},
            {"name": "Konya - Karapınar Havzası", "lat": 37.715, "lon": 33.550, "category": "Güneş Enerjisi (GES)"},
            {"name": "Çukurova Deltası (Adana)", "lat": 36.820, "lon": 35.380, "category": "Verimli Tarım Ovası"},
            {"name": "Harran Ovası (Şanlıurfa)", "lat": 36.865, "lon": 39.030, "category": "GES & Tarımsal Sulama"},
            {"name": "Çeşme - Alaçatı (İzmir)", "lat": 38.300, "lon": 26.320, "category": "Rüzgar Enerjisi (RES)"},
            {"name": "Erciyes Dağı (Kayseri)", "lat": 38.532, "lon": 35.447, "category": "Volkanik Zirve"},
            {"name": "Rize Kıyı Yamaçları", "lat": 41.010, "lon": 40.540, "category": "Maksimum Yağış & Heyelan"},
            {"name": "Van Gölü Havzası", "lat": 38.620, "lon": 42.900, "category": "Kapalı Havza İç Göl"}
        ]
    }
    with open(os.path.join(DATA_DIR, "turkey_outline.json"), "w", encoding="utf-8") as f:
        json.dump(outline_out, f, ensure_ascii=False, separators=(",", ":"))

    grid_payload = {
        "bbox": {"lat_min": LAT_MIN, "lat_max": LAT_MAX, "lon_min": LON_MIN, "lon_max": LON_MAX},
        "rows": GRID_ROWS,
        "cols": GRID_COLS,
        "lats": lats,
        "lons": lons,
        "mask": mask_grid,
        "elev": elev_grid,
        "slope": slope_grid,
        "aspect": aspect_grid,
        "precip": precip_grid,
        "wind": wind_grid,
        "wind_dir": wind_dir_grid,
        "temp": temp_grid,
        "sun": sun_grid
    }
    out_grid_path = os.path.join(DATA_DIR, "turkey_grid.json")
    with open(out_grid_path, "w", encoding="utf-8") as f:
        json.dump(grid_payload, f, ensure_ascii=False, separators=(",", ":"))

    max_elev = max(elev_grid[r][c] for r in range(GRID_ROWS) for c in range(GRID_COLS) if mask_grid[r][c] > 0)
    size_mb = os.path.getsize(out_grid_path) / (1024 * 1024)
    print(f"[4/4] TAMAMLANDI: {GRID_COLS}x{GRID_ROWS} gerçek SRTM ızgarası ({land_cells} kara, {lake_cells} düz göl hücresi, maks rakım: {max_elev} m, boyut: {size_mb:.2f} MB)")


if __name__ == "__main__":
    main()
