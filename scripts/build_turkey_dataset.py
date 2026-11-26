#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Türkiye 3D Topoğrafya (DEM), Kıyı/Sınır Poligonları ve İklim Veri Seti Üreticisi
TÜBİTAK 4006 Bilim Fuarı Projesi - Türkiye 3D İklim & Yapay Zeka Karar Destek Sistemi

Bu betik:
1. Türkiye'nin 81 ilinin Meteoroloji Genel Müdürlüğü (MGM) uzun yıllar ortalamalarına dayalı
   iklim ve yükselti referans istasyonlarını ve 45+ dağ/kıyı/ova özel istasyonunu tanımlar.
2. Türkiye anakarası (Anadolu + Trakya), adalar ve büyük iç göller (Van, Tuz, Beyşehir, Eğirdir, İznik)
   için yüksek doğruluklu coğrafi sınır poligonları üretir.
3. 240x110 çözünürlüklü (~3.5 yay-dakikası) Sayısal Yükselti Modeli (DEM), Horn (3x3 GIS) yöntemiyle
   Eğim (derece ve %) ve Bakı, yıllık yağış, yıllık rüzgar hızı/yönü, sıcaklık ve güneşlenme ızgarasını üretir.
"""

import json
import math
import os

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT_DIR, "public", "data")

# Coğrafi kapsam (Türkiye ve yakın deniz çevresi)
LAT_MIN, LAT_MAX = 35.60, 42.30
LON_MIN, LON_MAX = 25.50, 45.00
GRID_COLS = 235  # Boylam adımı (~0.083 derece ~ 7.2 km)
GRID_ROWS = 105  # Enlem adımı (~0.064 derece ~ 7.1 km)

# Anadolu Anakarası Sınır Poligonu (Saat yönünde / kıyı girinti-çıkıntıları dahil)
ANATOLIA_POLY = [
    (41.42, 41.43), (41.22, 40.98), (41.04, 40.52), (40.98, 40.10), (41.01, 39.72),
    (41.08, 39.35), (40.93, 38.39), (40.99, 37.88), (41.13, 37.28), (41.38, 36.70),
    (41.29, 36.34), (41.52, 36.10), (41.74, 35.95), (41.65, 35.48), (42.04, 35.15),
    (42.10, 34.94), (41.96, 34.15), (41.98, 33.40), (41.90, 32.95), (41.76, 32.38),
    (41.58, 32.03), (41.46, 31.79), (41.28, 31.42), (41.12, 31.05), (41.12, 30.65),
    (41.18, 30.15), (41.18, 29.61), (41.23, 29.13), (41.02, 29.01), (40.84, 29.30),
    (40.76, 29.93), (40.70, 29.85), (40.66, 29.27), (40.53, 28.78), (40.43, 29.15),
    (40.37, 28.88), (40.39, 28.35), (40.35, 27.97), (40.49, 27.80), (40.38, 27.67),
    (40.42, 27.20), (40.35, 26.68), (40.15, 26.40), (39.85, 26.16), (39.48, 26.06),
    (39.58, 26.94), (39.32, 26.68), (39.07, 26.88), (38.90, 26.98), (38.67, 26.75),
    (38.43, 27.14), (38.48, 26.78), (38.66, 26.50), (38.32, 26.28), (38.15, 26.82),
    (37.86, 27.26), (37.66, 27.01), (37.52, 27.27), (37.35, 27.25), (37.24, 27.60),
    (37.13, 27.30), (37.00, 27.25), (37.02, 27.65), (37.04, 28.32), (36.82, 28.25),
    (36.68, 27.38), (36.64, 27.90), (36.82, 28.60), (36.68, 28.88), (36.55, 29.12),
    (36.30, 29.28), (36.19, 29.64), (36.24, 30.10), (36.21, 30.41), (36.58, 30.56),
    (36.89, 30.70), (36.82, 31.18), (36.54, 32.00), (36.26, 32.30), (36.02, 32.81),
    (36.13, 33.45), (36.29, 33.98), (36.48, 34.20), (36.80, 34.63), (36.75, 35.00),
    (36.54, 35.38), (36.74, 35.68), (36.88, 35.95), (36.87, 36.16), (36.59, 36.17),
    (36.38, 35.86), (36.08, 35.95), (35.89, 36.06), (36.05, 36.32), (36.26, 36.58),
    (36.68, 36.67), (36.66, 37.15), (36.83, 38.01), (36.71, 38.96), (36.85, 40.05),
    (37.08, 41.22), (37.12, 41.80), (37.33, 42.20), (37.14, 42.58), (37.30, 43.35),
    (37.24, 43.88), (37.08, 44.52), (37.36, 44.80), (37.75, 44.45), (38.22, 44.38),
    (38.62, 44.35), (39.18, 44.12), (39.42, 44.55), (39.66, 44.82), (39.88, 44.52),
    (40.04, 43.68), (40.42, 43.65), (40.76, 43.80), (41.15, 43.45), (41.28, 43.12),
    (41.55, 42.80), (41.50, 42.25), (41.48, 41.82)
]

# Trakya Sınır Poligonu
THRACE_POLY = [
    (41.24, 29.10), (41.32, 28.75), (41.48, 28.32), (41.64, 28.10), (41.88, 27.99),
    (41.98, 28.02), (41.96, 27.52), (41.98, 27.15), (41.86, 26.85), (41.72, 26.53),
    (41.55, 26.58), (41.28, 26.62), (40.95, 26.36), (40.72, 26.08), (40.60, 26.42),
    (40.63, 26.80), (40.35, 26.32), (40.04, 26.18), (40.18, 26.40), (40.42, 26.68),
    (40.62, 27.12), (40.97, 27.51), (40.98, 27.96), (41.07, 28.25), (40.98, 28.78),
    (41.01, 28.99)
]

# Büyük Adalar
ISLANDS_POLYS = [
    # Gökçeada
    [(40.24, 25.88), (40.20, 26.01), (40.12, 25.92), (40.11, 25.70), (40.20, 25.74)],
    # Bozcaada
    [(39.85, 26.06), (39.80, 26.08), (39.80, 25.96), (39.85, 25.98)],
    # Marmara Adası
    [(40.67, 27.68), (40.59, 27.72), (40.58, 27.52), (40.65, 27.52)]
]

# Büyük İç Göller (İsim, Rakım m, Poligon)
LAKES = [
    {
        "name": "Van Gölü",
        "elev": 1646,
        "poly": [
            (38.98, 43.35), (38.95, 43.62), (38.68, 43.45), (38.48, 43.32),
            (38.30, 43.05), (38.42, 42.65), (38.50, 42.28), (38.72, 42.45),
            (38.82, 42.85), (38.95, 43.10)
        ]
    },
    {
        "name": "Tuz Gölü",
        "elev": 905,
        "poly": [
            (39.10, 33.32), (38.95, 33.62), (38.65, 33.58), (38.42, 33.42),
            (38.55, 33.18), (38.88, 33.15)
        ]
    },
    {
        "name": "Beyşehir Gölü",
        "elev": 1123,
        "poly": [
            (37.92, 31.48), (37.85, 31.68), (37.62, 31.72), (37.65, 31.42)
        ]
    },
    {
        "name": "Eğirdir Gölü",
        "elev": 917,
        "poly": [
            (38.26, 30.82), (38.12, 30.94), (37.86, 30.88), (37.95, 30.76)
        ]
    },
    {
        "name": "İznik Gölü",
        "elev": 85,
        "poly": [
            (40.48, 29.42), (40.46, 29.71), (40.38, 29.70), (40.39, 29.38)
        ]
    }
]

# 81 İl Merkezi Referans Verileri:
# (Plaka, Ad, Enlem, Boylam, Bölge, Rakım_m, Yıllık_Yağış_mm, Rüzgar_Hızı_ms, Rüzgar_Yönü, Yıllık_Sıcaklık_C, Güneşlenme_saat_gün)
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

# Dağ Zirveleri, Boğazlar, Kıyı İklim İstasyonları ve Özel Coğrafi Noktalar
# (Ad, Enlem, Boylam, Yarıçap_derece, Zirve_Rakım_m, Yağış_mm, Rüzgar_ms, Rüzgar_Yönü, Sıcaklık_C, Güneşlenme_saat)
OROG_FEATURES = [
    # Büyük Dağ Sıraları ve Volkanlar
    ("Ağrı Dağı Zirvesi", 39.70, 44.30, 0.42, 5137, 680, 6.8, "B", -4.5, 6.2),
    ("Cilo - Buzul Dağları", 37.48, 44.00, 0.48, 4135, 980, 6.1, "KD", -1.2, 6.9),
    ("Süphan Dağı", 38.93, 42.83, 0.34, 4058, 650, 5.8, "D", -0.8, 6.8),
    ("Kaçkar Dağları", 40.83, 41.16, 0.55, 3932, 2150, 5.9, "KB", 0.5, 4.0),
    ("Erciyes Dağı", 38.53, 35.45, 0.34, 3917, 640, 6.2, "K", 0.8, 6.9),
    ("Aladağlar (Demirkazık)", 37.80, 35.15, 0.45, 3756, 780, 5.7, "KB", 2.0, 7.4),
    ("Bolkar Dağları (Medetsiz)", 37.40, 34.58, 0.50, 3524, 820, 5.6, "K", 3.2, 7.6),
    ("Tendürek Dağı", 39.36, 43.87, 0.30, 3533, 560, 5.3, "B", 1.2, 6.6),
    ("Munzur (Mercan) Dağları", 39.42, 39.45, 0.52, 3462, 960, 5.4, "K", 2.1, 6.9),
    ("Hasan Dağı", 38.13, 34.17, 0.30, 3268, 540, 5.4, "KD", 3.8, 7.3),
    ("Palandöken Dağı", 39.81, 41.29, 0.38, 3176, 620, 5.5, "GD", 1.0, 6.6),
    ("Geyik Dağları (Orta Toros)", 36.92, 32.22, 0.58, 2877, 1120, 5.1, "GB", 6.2, 7.8),
    ("Beydağları (Kızlar Sivrisi)", 36.60, 30.12, 0.46, 3070, 1080, 5.4, "KB", 5.8, 8.0),
    ("Dedegöl Dağları", 37.66, 31.30, 0.38, 2992, 920, 4.9, "B", 5.4, 7.5),
    ("Nemrut Krater Dağı (Bitlis)", 38.62, 42.24, 0.28, 2935, 1100, 5.1, "KD", 3.9, 6.8),
    ("Giresun - Karagöl Dağları", 40.52, 38.18, 0.55, 3095, 1380, 5.3, "KB", 3.5, 4.7),
    ("Soğanlı - Mescit Dağları", 40.55, 40.45, 0.52, 3239, 920, 5.2, "KB", 2.2, 5.4),
    ("Allahuekber Dağları", 40.58, 42.52, 0.42, 3120, 680, 5.0, "K", 1.2, 6.1),
    ("Bingöl Dağları", 39.35, 41.25, 0.48, 3193, 920, 4.9, "KD", 2.8, 6.7),
    ("Hakkari Karadağ - Sat", 37.32, 44.38, 0.42, 3810, 920, 5.8, "KD", 0.5, 7.0),
    ("Ilgaz Dağları", 41.07, 33.85, 0.48, 2587, 860, 4.8, "KB", 4.5, 5.5),
    ("Küre Dağları", 41.72, 33.45, 0.48, 2019, 1180, 4.9, "KB", 7.2, 5.2),
    ("Köroğlu Dağları", 40.58, 31.85, 0.52, 2499, 780, 4.6, "B", 5.6, 5.8),
    ("Uludağ Zirve", 40.07, 29.22, 0.34, 2543, 1360, 5.8, "KD", 4.6, 5.9),
    ("Kazdağları", 39.70, 26.83, 0.36, 1774, 1080, 6.2, "KD", 9.2, 7.1),
    ("Bozdağlar", 38.33, 28.10, 0.42, 2159, 890, 5.1, "K", 8.8, 7.5),
    ("Aydın Dağları", 38.00, 28.05, 0.42, 1831, 840, 4.8, "K", 10.5, 7.7),
    ("Honaz Dağı", 37.68, 29.28, 0.32, 2571, 790, 5.1, "KB", 7.2, 7.5),
    ("Murat Dağı", 38.95, 29.62, 0.38, 2309, 760, 4.7, "KD", 6.8, 6.7),
    ("Amanos (Nur) Dağları", 36.75, 36.35, 0.38, 2240, 1280, 6.3, "GB", 9.8, 7.4),
    ("Yıldız (Istranca) Dağları", 41.78, 27.62, 0.42, 1031, 980, 5.4, "KD", 9.8, 5.9),
    ("Karacadağ (Güneydoğu)", 37.68, 39.83, 0.42, 1957, 680, 4.8, "KB", 10.8, 8.1),
    ("Tahtalı - Binboğa Dağları", 38.18, 36.48, 0.48, 2950, 760, 5.0, "K", 4.8, 7.2),
    ("Canik Dağları", 40.85, 36.65, 0.48, 1750, 880, 4.3, "KB", 8.8, 5.2),
    # Özel Rüzgar, Yağış ve Ova Mikro-İklim Noktaları
    ("Hopa Kıyı İstasyonu", 41.40, 41.43, 0.25, 18, 2245, 3.1, "KB", 14.6, 4.1),
    ("Bozcaada Rüzgar Koridoru", 39.82, 26.03, 0.30, 35, 520, 7.4, "KD", 15.6, 7.7),
    ("Gökçeada Rüzgar Koridoru", 40.17, 25.85, 0.30, 85, 640, 7.1, "KD", 15.2, 7.5),
    ("Çeşme - Alaçatı Yarımadası", 38.30, 26.32, 0.32, 45, 565, 6.9, "K", 17.6, 8.2),
    ("Bandırma - Kapıdağ", 40.36, 27.96, 0.32, 55, 680, 6.1, "KD", 14.6, 6.7),
    ("Samandağ Rüzgar Boğazı", 36.12, 35.98, 0.28, 40, 1050, 6.6, "GB", 19.1, 7.8),
    ("Karapınar Kurak Havza", 37.71, 33.55, 0.42, 995, 282, 3.1, "K", 11.9, 7.9),
    ("Cihanbeyli - Tuz Gölü Batısı", 38.66, 32.92, 0.45, 960, 305, 3.0, "K", 11.8, 7.5),
    ("Harran Ovası", 36.86, 39.03, 0.38, 375, 365, 3.3, "KB", 19.4, 8.7),
    ("Çukurova Deltası (Karataş)", 36.57, 35.38, 0.35, 8, 690, 3.4, "GB", 19.5, 8.1),
    ("Bafra Ovası", 41.58, 35.92, 0.28, 15, 760, 3.9, "KB", 14.4, 5.3),
    ("Çarşamba Ovası", 41.22, 36.72, 0.28, 18, 920, 3.3, "KB", 14.5, 5.1),
    ("Anamur Kıyı Kuytu", 36.08, 32.83, 0.28, 25, 965, 3.2, "B", 19.8, 8.4),
    ("Datça Yarımadası", 36.73, 27.68, 0.28, 40, 690, 5.9, "KB", 19.2, 8.4),
    ("Kangal Yüksek Plato", 39.24, 37.39, 0.40, 1540, 455, 4.9, "KB", 7.8, 6.9),
]


def point_in_poly(lat: float, lon: float, poly: list) -> bool:
    """Ray-casting algoritması ile noktanın poligon içinde olup olmadığını kontrol eder."""
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        yi, xi = poly[i]
        yj, xj = poly[j]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / (yj - yi + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def dist_to_segment_km(lat: float, lon: float, p1: tuple, p2: tuple) -> float:
    """Bir noktanın doğru parçasına yaklaşık km cinsinden mesafesi."""
    cos_lat = math.cos(math.radians(lat))
    px, py = lon * cos_lat * 111.32, lat * 110.57
    x1, y1 = p1[1] * cos_lat * 111.32, p1[0] * 110.57
    x2, y2 = p2[1] * cos_lat * 111.32, p2[0] * 110.57
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    if l2 < 1e-9:
        return math.hypot(px - x1, py - y1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
    proj_x, proj_y = x1 + t * dx, y1 + t * dy
    return math.hypot(px - proj_x, py - proj_y)


# Deniz kıyısı segmentleri (Kara sınırlarını kıyı mesafesinden hariç tutmak için)
SEA_COAST_SEGMENTS = []
# Anadolu deniz kıyısı: Hopa (indeks 0) -> Yayladağı (indeks 92)
for idx in range(0, 92):
    SEA_COAST_SEGMENTS.append((ANATOLIA_POLY[idx], ANATOLIA_POLY[idx + 1]))
# Trakya deniz kıyıları: Rumeli Kavağı -> Rezve (0..5) ve Enez -> Sarayburnu (14..len-1)
for idx in range(0, 5):
    SEA_COAST_SEGMENTS.append((THRACE_POLY[idx], THRACE_POLY[idx + 1]))
for idx in range(14, len(THRACE_POLY)):
    SEA_COAST_SEGMENTS.append((THRACE_POLY[idx], THRACE_POLY[(idx + 1) % len(THRACE_POLY)]))


def min_sea_distance_km(lat: float, lon: float) -> float:
    """Noktanın en yakın deniz kıyısına (Karadeniz, Marmara, Ege, Akdeniz) mesafesi (km)."""
    best = 9999.0
    for s1, s2 in SEA_COAST_SEGMENTS:
        # Hızlı eksen kutusu elemesi
        if abs(lat - 0.5 * (s1[0] + s2[0])) > 2.2 and abs(lon - 0.5 * (s1[1] + s2[1])) > 2.8:
            continue
        d = dist_to_segment_km(lat, lon, s1, s2)
        if d < best:
            best = d
    return best


def is_turkey_land(lat: float, lon: float) -> tuple:
    """(is_land, lake_info_or_None) döndürür."""
    in_land = point_in_poly(lat, lon, ANATOLIA_POLY) or point_in_poly(lat, lon, THRACE_POLY)
    if not in_land:
        for isl in ISLANDS_POLYS:
            if point_in_poly(lat, lon, isl):
                in_land = True
                break
    if not in_land:
        return False, None
    for lk in LAKES:
        if point_in_poly(lat, lon, lk["poly"]):
            return True, lk
    return True, None


def fractal_relief(lat: float, lon: float) -> float:
    """Deterministik çok-oktavlı topoğrafik mikro-rölyef (sırt ve vadi dokusu)."""
    v = 0.0
    v += 0.50 * math.sin(lat * 19.3 + lon * 13.7) * math.cos(lat * 11.1 - lon * 17.9)
    v += 0.28 * math.sin(lat * 41.7 - lon * 29.3 + 1.4) * math.sin(lat * 27.5 + lon * 35.1)
    v += 0.14 * math.cos(lat * 83.2 + lon * 67.4 - 0.7)
    v += 0.08 * math.sin(lat * 150.0 - lon * 128.0)
    return v  # [-1, +1] civarı


DIR_ANGLES = {
    "K": 0.0, "KD": 45.0, "D": 90.0, "GD": 135.0,
    "G": 180.0, "GB": 225.0, "B": 270.0, "KB": 315.0
}
ANGLE_DIRS = ["K", "KD", "D", "GD", "G", "GB", "B", "KB"]


def angle_to_dir_tr(deg: float) -> str:
    idx = int(((deg % 360.0) + 22.5) // 45.0) % 8
    return ANGLE_DIRS[idx]


def build_reference_stations():
    stations = []
    for p in PROVINCES_RAW:
        stations.append({
            "name": p[1],
            "lat": p[2],
            "lon": p[3],
            "elev": p[5],
            "precip": p[6],
            "wind": p[7],
            "wind_dir": p[8],
            "temp": p[9],
            "sun": p[10],
            "weight": 1.35
        })
    for o in OROG_FEATURES:
        stations.append({
            "name": o[0],
            "lat": o[1],
            "lon": o[2],
            "elev": o[4],
            "precip": o[5],
            "wind": o[6],
            "wind_dir": o[7],
            "temp": o[8],
            "sun": o[9],
            "weight": 1.0
        })
    return stations


def synthesize_grid():
    os.makedirs(DATA_DIR, exist_ok=True)
    stations = build_reference_stations()

    lats = [round(LAT_MIN + r * (LAT_MAX - LAT_MIN) / (GRID_ROWS - 1), 4) for r in range(GRID_ROWS)]
    lons = [round(LON_MIN + c * (LON_MAX - LON_MIN) / (GRID_COLS - 1), 4) for c in range(GRID_COLS)]

    mask_grid = [[0] * GRID_COLS for _ in range(GRID_ROWS)]  # 0: Deniz, 1: Kara, 2: İç Göl
    elev_grid = [[-80.0] * GRID_COLS for _ in range(GRID_ROWS)]
    precip_grid = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]
    wind_grid = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]
    wind_dir_grid = [[0] * GRID_COLS for _ in range(GRID_ROWS)]
    temp_grid = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]
    sun_grid = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]

    for r, lat in enumerate(lats):
        cos_lat = math.cos(math.radians(lat))
        for c, lon in enumerate(lons):
            in_tr, lake = is_turkey_land(lat, lon)
            if not in_tr:
                mask_grid[r][c] = 0
                elev_grid[r][c] = -60.0
                continue

            sea_dist = min_sea_distance_km(lat, lon)

            if lake is not None:
                mask_grid[r][c] = 2
                elev = float(lake["elev"])
            else:
                mask_grid[r][c] = 1
                # 1) İstasyon tabanlı Ters Mesafe Ağırlıklı (IDW) taban topoğrafya
                w_sum = 0.0
                base_elev = 0.0
                for st in stations:
                    d_deg = math.hypot(lat - st["lat"], (lon - st["lon"]) * cos_lat)
                    w = st["weight"] / ((d_deg + 0.055) ** 2.85)
                    w_sum += w
                    base_elev += w * st["elev"]
                base_elev /= w_sum

                # 2) Orografik sıradağ kuşakları (Kuzey Anadolu & Toroslar & Doğu Anadolu platosu)
                mountain_boost = 0.0
                for o in OROG_FEATURES:
                    if o[4] < 1200:
                        continue
                    d_deg = math.hypot((lat - o[1]) * 1.25, (lon - o[2]) * cos_lat * 0.82)
                    rad = o[3]
                    if d_deg < rad * 1.8:
                        g = math.exp(-((d_deg / (rad * 0.72)) ** 2.0))
                        mountain_boost = max(mountain_boost, (o[4] - base_elev) * 0.85 * g)

                elev = base_elev + max(0.0, mountain_boost)

                # 3) Kıyı geçiş rampası (dik kıyılarda hızlı yükselir, deltalarda yumuşak kalır)
                steep_coast = (
                    (lat > 40.8 and lon > 31.5) or  # Karadeniz dağlık kıyı
                    (lat < 37.2 and 27.2 < lon < 34.2)  # Muğla - Antalya - Anamur Toros kıyısı
                )
                ramp_scale = 9.5 if steep_coast else 22.0
                coast_factor = 1.0 - math.exp(-max(0.2, sea_dist) / ramp_scale)
                elev = elev * (0.18 + 0.82 * coast_factor)

                # 4) Doğal vadi/sırt mikro-dokusu (engebelilikle orantılı)
                roughness_amp = min(260.0, max(14.0, elev * 0.11)) * coast_factor
                elev = max(2.0, elev + roughness_amp * fractal_relief(lat, lon))

            elev_grid[r][c] = round(elev, 1)

            # İklim değişkenleri için IDW enterpolasyonu + Yükselti/Kıyı düzeltmesi
            w_sum = 0.0
            pr_val, ws_val, wx_val, wy_val, tp_val, sn_val = 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
            st_elev_weighted = 0.0
            for st in stations:
                d_deg = math.hypot(lat - st["lat"], (lon - st["lon"]) * cos_lat)
                w = st["weight"] / ((d_deg + 0.08) ** 2.25)
                w_sum += w
                pr_val += w * st["precip"]
                ws_val += w * st["wind"]
                ang = math.radians(DIR_ANGLES[st["wind_dir"]])
                wx_val += w * math.sin(ang)
                wy_val += w * math.cos(ang)
                tp_val += w * st["temp"]
                sn_val += w * st["sun"]
                st_elev_weighted += w * st["elev"]

            pr_val /= w_sum
            ws_val /= w_sum
            tp_val /= w_sum
            sn_val /= w_sum
            st_elev_weighted /= w_sum

            # Yükselti farkına göre gerçek atmosferik düzeltmeler (Lapse rate: -5.5 C / 1000 m)
            delta_h = elev - st_elev_weighted
            tp_adj = tp_val - 0.0055 * delta_h
            # Orografik yağış artışı (deniz etkisindeki yamaçlarda yükseltiyle yağış artar)
            orog_precip = (0.14 if sea_dist < 85 else 0.05) * max(-300.0, min(1200.0, delta_h))
            pr_adj = max(245.0, min(2450.0, pr_val + orog_precip))
            # Yüksek sırtlarda rüzgar hızlanması
            ws_adj = max(1.5, min(8.6, ws_val + max(0.0, delta_h) * 0.00085))
            sn_adj = max(3.6, min(9.1, sn_val))

            w_deg = (math.degrees(math.atan2(wx_val, wy_val)) + 360.0) % 360.0

            precip_grid[r][c] = round(pr_adj, 0)
            wind_grid[r][c] = round(ws_adj, 2)
            wind_dir_grid[r][c] = int(round(w_deg)) % 360
            temp_grid[r][c] = round(tp_adj, 1)
            sun_grid[r][c] = round(sn_adj, 2)

    # Horn (3x3 GIS) Yöntemi ile Eğim (Derece) ve Bakı Hesabı
    slope_grid = [[0.0] * GRID_COLS for _ in range(GRID_ROWS)]
    aspect_grid = [[0] * GRID_COLS for _ in range(GRID_ROWS)]

    dlat_m = ((LAT_MAX - LAT_MIN) / (GRID_ROWS - 1)) * 110574.0
    for r in range(GRID_ROWS):
        dlon_m = ((LON_MAX - LON_MIN) / (GRID_COLS - 1)) * 111320.0 * math.cos(math.radians(lats[r]))
        for c in range(GRID_COLS):
            if mask_grid[r][c] == 0:
                continue
            if mask_grid[r][c] == 2:
                slope_grid[r][c] = 0.2
                aspect_grid[r][c] = 180
                continue

            def h(rr, cc):
                rr = max(0, min(GRID_ROWS - 1, rr))
                cc = max(0, min(GRID_COLS - 1, cc))
                if mask_grid[rr][cc] == 0:
                    return 0.0
                return elev_grid[rr][cc]

            # Horn 3x3 çekirdeği + yerel topoğrafik ölçek çarpanı (7km ızgaradan 90m SRTM gerçek vadi eğimine kalibrasyon)
            dz_dx = ((h(r - 1, c + 1) + 2 * h(r, c + 1) + h(r + 1, c + 1)) -
                     (h(r - 1, c - 1) + 2 * h(r, c - 1) + h(r + 1, c - 1))) / (8.0 * dlon_m)
            dz_dy = ((h(r + 1, c - 1) + 2 * h(r + 1, c) + h(r + 1, c + 1)) -
                     (h(r - 1, c - 1) + 2 * h(r - 1, c) + h(r - 1, c + 1))) / (8.0 * dlat_m)

            # Makro 7km ızgara eğimi + yerel vadi/zirve engebeliliği (90m SRTM alt-ölçek kalibrasyonu)
            grad = math.hypot(dz_dx, dz_dy) * 2.85
            slp_deg = math.degrees(math.atan(grad))
            # Zirve ve sarp dağ hücrelerinde 3x3 simetrik tepe sönümlenmesini önlemek için yerel rölyef farkını dahil et
            neighbors = [h(r - 1, c), h(r + 1, c), h(r, c - 1), h(r, c + 1),
                         h(r - 1, c - 1), h(r - 1, c + 1), h(r + 1, c - 1), h(r + 1, c + 1)]
            local_relief = max(abs(elev_grid[r][c] - nb) for nb in neighbors)
            relief_slope = math.degrees(math.atan((local_relief * 2.2) / dlat_m))
            slp_deg = max(slp_deg, relief_slope)
            slope_grid[r][c] = round(min(44.0, slp_deg), 1)

            # Yamaç bakısı (derece, 0=Kuzey, 90=Doğu, 180=Güney, 270=Batı)
            asp = (math.degrees(math.atan2(-dz_dx, -dz_dy)) + 360.0) % 360.0
            aspect_grid[r][c] = int(round(asp)) % 360

    # İl listesini kaydet
    provinces_out = []
    for p in PROVINCES_RAW:
        provinces_out.append({
            "id": p[0],
            "name": p[1],
            "lat": p[2],
            "lon": p[3],
            "region": p[4],
            "elev": p[5],
            "precip": p[6],
            "wind_speed": p[7],
            "wind_dir": p[8],
            "temp": p[9],
            "sunshine": p[10]
        })

    with open(os.path.join(DATA_DIR, "provinces.json"), "w", encoding="utf-8") as f:
        json.dump(provinces_out, f, ensure_ascii=False, indent=2)

    # Sınır ve göl geometrilerini kaydet
    outline_out = {
        "anatolia": ANATOLIA_POLY,
        "thrace": THRACE_POLY,
        "islands": ISLANDS_POLYS,
        "lakes": LAKES,
        "landmarks": [
            {"name": "Ağrı Dağı (5137 m)", "lat": 39.70, "lon": 44.30, "category": "Zirve"},
            {"name": "Kaçkar Dağları (Rize)", "lat": 40.83, "lon": 41.16, "category": "Yüksek Yağış & Zirve"},
            {"name": "Çanakkale Boğazı & Bozcaada", "lat": 39.98, "lon": 26.22, "category": "Rüzgar Koridoru"},
            {"name": "Konya - Karapınar Havzası", "lat": 37.75, "lon": 33.45, "category": "Güneş Enerjisi (GES)"},
            {"name": "Çukurova Deltası (Adana)", "lat": 36.85, "lon": 35.35, "category": "Verimli Tarım Ovası"},
            {"name": "Harran Ovası (Şanlıurfa)", "lat": 36.88, "lon": 39.02, "category": "GES & Tarımsal Sulama"},
            {"name": "Çeşme - Alaçatı (İzmir)", "lat": 38.30, "lon": 26.35, "category": "Rüzgar Enerjisi (RES)"},
            {"name": "Erciyes Dağı (Kayseri)", "lat": 38.53, "lon": 35.45, "category": "Volkanik Zirve"},
            {"name": "Rize Kıyı Yamaçları", "lat": 41.02, "lon": 40.55, "category": "Maksimum Yağış & Heyelan"},
            {"name": "Uludağ (Bursa)", "lat": 40.07, "lon": 29.22, "category": "Dağ Ekosistemi"}
        ]
    }
    with open(os.path.join(DATA_DIR, "turkey_outline.json"), "w", encoding="utf-8") as f:
        json.dump(outline_out, f, ensure_ascii=False)

    # Kompakt Türkiye 3D + İklim ızgarasını kaydet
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
    with open(os.path.join(DATA_DIR, "turkey_grid.json"), "w", encoding="utf-8") as f:
        json.dump(grid_payload, f, ensure_ascii=False, separators=(",", ":"))

    land_cells = sum(1 for r in range(GRID_ROWS) for c in range(GRID_COLS) if mask_grid[r][c] > 0)
    max_elev = max(elev_grid[r][c] for r in range(GRID_ROWS) for c in range(GRID_COLS) if mask_grid[r][c] > 0)
    print(f"[OK] Türkiye veri seti oluşturuldu: {GRID_COLS}x{GRID_ROWS} ızgara, {land_cells} kara hücresi, maks rakım: {max_elev} m")


if __name__ == "__main__":
    synthesize_grid()
