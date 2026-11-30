#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
TÜBİTAK 4006 Yapay Zeka Modülü: Gradient Boosted Decision Trees (GBDT) Eğitici ve Doğrulayıcı
----------------------------------------------------------------------------------------------
Türkiye genelindeki topoğrafik ve klimatolojik veriler üzerinde 4 ayrı Makine Öğrenmesi modeli eğitir:
1. Rüzgar Enerjisi Potansiyeli Tahmin Modeli (RES Skor 0-100)
2. Güneş Enerjisi Potansiyeli Tahmin Modeli (GES Skor 0-100)
3. Tarımsal Verimlilik & Ürün Uygunluk Modeli (Tarım Skor 0-100)
4. Heyelan ve Toprak Erozyonu Risk Modeli (Afet Risk Skor 0-100)

Yöntem:
- CART Regresyon Ağaçları Topluluğu (Gradient Boosting Regressor - L2 Kayıp Fonksiyonu)
- 5-Katlı Çapraz Doğrulama (5-Fold Cross Validation) ile R², RMSE ve MAE hesaplaması
- Özellik Önem Düzeyi (Feature Importance - Varyans Azaltımı Tabanlı)
- Hem Python sunucusunda hem de Web tarayıcısında gerçek zamanlı çıkarım (inference) için
  eğitilmiş karar ağaçlarını `public/data/ml_models.json` dosyasına aktarır.
"""

import json
import math
import os
import random

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT_DIR, "public", "data")

FEATURE_NAMES = [
    "elev_m",          # 0: Yükselti (m)
    "slope_deg",       # 1: Eğim (derece)
    "precip_mm",       # 2: Yıllık Ortalama Yağış (mm/yıl)
    "wind_ms",         # 3: Yıllık Ortalama Rüzgar Hızı (m/s)
    "temp_c",          # 4: Yıllık Ortalama Sıcaklık (°C)
    "sun_h",           # 5: Günlük Ortalama Güneşlenme Süresi (saat)
    "south_aspect",    # 6: Güneye Bakı Katsayısı [-1 Kuzey .. +1 Güney]
    "lat"              # 7: Kuzey Enlemi (°)
]

FEATURE_LABELS_TR = {
    "elev_m": "Yükselti (m)",
    "slope_deg": "Arazi Eğimi (°)",
    "precip_mm": "Yıllık Yağış (mm)",
    "wind_ms": "Rüzgar Hızı (m/s)",
    "temp_c": "Yıllık Sıcaklık (°C)",
    "sun_h": "Güneşlenme Süresi (saat/gün)",
    "south_aspect": "Güney Bakı Etkisi",
    "lat": "Enlem (°K)"
}


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def compute_scientific_targets(x: list, rng: random.Random) -> dict:
    """
    Literatürdeki (YEGM Rüzgar/Güneş Atlası REPA-GEPA, FAO Arazi Değerlendirme ve AFAD Heyelan
    Duyarlılık Kriterleri) fiziksel-ampirik denklemlerinden eğitim etiketlerini üretir.
    """
    elev, slope, precip, wind, temp, sun, south_asp, lat = x

    # 1) Rüzgar Enerjisi (RES): Güç yoğunluğu P ~ 0.5 * rho(h) * v^3; >16° eğim ve >2300m buzlanma/ulaşım cezası
    rho_ratio = math.exp(-elev / 8500.0)
    wind_power_idx = (rho_ratio * (max(0.0, wind - 1.2) ** 2.6)) / ((5.2 - 1.2) ** 2.6)
    wind_base = 96.0 * (1.0 - math.exp(-1.35 * wind_power_idx))
    slope_penalty_res = max(0.0, (slope - 13.0) * 1.95)
    ice_alt_penalty = max(0.0, (elev - 2100.0) * 0.026)
    res_score = clamp(wind_base - slope_penalty_res - ice_alt_penalty + rng.gauss(0, 1.2), 4.0, 98.0)

    # 2) Güneş Enerjisi (GES): Güneşlenme + düşük bulutluluk/yağış + güney bakı + düşük eğim + enlem avantajı
    irr_score = clamp((sun - 3.8) / (8.4 - 3.8), 0.0, 1.08) * 66.0
    cloud_clear = clamp((1350.0 - precip) / 980.0, 0.0, 1.0) * 18.0
    aspect_bonus = south_asp * min(1.0, slope / 7.0) * 8.0
    lat_bonus = clamp((42.2 - lat) / 6.3, 0.0, 1.0) * 11.0
    slope_pen_ges = max(0.0, (slope - 6.0) * 2.25)
    high_snow_pen = max(0.0, (elev - 1900.0) * 0.024)
    ges_score = clamp(irr_score + cloud_clear + aspect_bonus + lat_bonus - slope_pen_ges - high_snow_pen + rng.gauss(0, 1.2), 6.0, 98.0)

    # 3) Tarımsal Uygunluk: Çarpımsal iklim-topoğrafya uygunluğu (yüksek buzullarda ve aşırı dik yamaçlarda sıfıra yaklaşır)
    slope_mult = math.exp(-((slope / 15.5) ** 2.1))
    temp_mult = clamp((temp - 1.5) / 8.5, 0.04, 1.0) * math.exp(-((max(0.0, temp - 19.5) / 9.0) ** 2.0))
    elev_mult = clamp(1.0 - max(0.0, elev - 1350.0) / 1850.0, 0.05, 1.0)
    precip_opt = 0.42 + 0.58 * math.exp(-(((precip - 680.0) / 520.0) ** 2.0))
    if precip > 1150 and temp > 11.0 and slope < 26.0:
        # Doğu Karadeniz çay/fındık özel tarım kuşağı
        precip_opt = max(precip_opt, 0.88)
        slope_mult = max(slope_mult, 0.68)
    raw_agri = 102.0 * slope_mult * temp_mult * elev_mult * precip_opt - max(0.0, (wind - 5.8) * 3.2)
    agri_score = clamp(raw_agri + rng.gauss(0, 1.3), 3.0, 98.0)

    # 4) Heyelan ve Erozyon Riski (AFAD & Çölleşme/Erozyon kriterleri):
    slope_factor = clamp((slope / 22.0) ** 1.35, 0.0, 1.35) * 50.0
    rain_trigger = clamp((precip - 380.0) / 1350.0, 0.0, 1.25) * 32.0
    synergy = clamp((slope / 16.0) * (precip / 1150.0), 0.0, 1.4) * 22.0
    north_moisture = max(0.0, -south_asp) * 5.0
    alpine_avalanche = max(0.0, (elev - 2400.0) * 0.012) * min(1.0, slope / 10.0)
    wind_erosion = (7.5 if precip < 380 and wind > 2.8 else 0.0) + max(0.0, wind - 4.5) * 1.5
    risk_score = clamp(slope_factor + rain_trigger * (0.25 + 0.75 * min(1.0, slope / 9.0)) + synergy + north_moisture + alpine_avalanche + wind_erosion + rng.gauss(0, 1.3), 3.0, 98.0)

    return {
        "res": round(res_score, 2),
        "ges": round(ges_score, 2),
        "agri": round(agri_score, 2),
        "risk": round(risk_score, 2)
    }


def build_regression_tree(X: list, residuals: list, indices: list, depth: int, max_depth: int,
                          min_samples_leaf: int, feature_gains: list, col_indices: list) -> dict:
    """CART Regresyon Ağacı (Varyans azaltımı maksimizasyonu ile bölünme)."""
    n = len(indices)
    mean_val = sum(residuals[i] for i in indices) / n
    if depth >= max_depth or n < 2 * min_samples_leaf:
        return {"v": round(mean_val, 4)}

    total_sum = sum(residuals[i] for i in indices)
    base_score = (total_sum * total_sum) / n

    best_gain = 0.0
    best_feat = -1
    best_thresh = 0.0
    best_left = None
    best_right = None

    for f_idx in col_indices:
        sorted_idx = sorted(indices, key=lambda idx: X[idx][f_idx])
        # Tam kümülatif tarama (hızlı O(N))
        left_sum = sum(residuals[sorted_idx[k]] for k in range(min_samples_leaf - 1))
        for pos in range(min_samples_leaf - 1, n - min_samples_leaf):
            left_sum += residuals[sorted_idx[pos]]
            v_curr = X[sorted_idx[pos]][f_idx]
            v_next = X[sorted_idx[pos + 1]][f_idx]
            if v_next - v_curr < 1e-7:
                continue
            n_left = pos + 1
            n_right = n - n_left
            right_sum = total_sum - left_sum
            gain = (left_sum * left_sum) / n_left + (right_sum * right_sum) / n_right - base_score
            if gain > best_gain:
                best_gain = gain
                best_feat = f_idx
                best_thresh = 0.5 * (v_curr + v_next)
                best_pos = pos
                best_sorted = sorted_idx

    if best_feat == -1 or best_gain < 1e-4:
        return {"v": round(mean_val, 4)}

    feature_gains[best_feat] += best_gain
    best_left = best_sorted[:best_pos + 1]
    best_right = best_sorted[best_pos + 1:]

    return {
        "f": best_feat,
        "t": round(best_thresh, 4),
        "l": build_regression_tree(X, residuals, best_left, depth + 1, max_depth, min_samples_leaf, feature_gains, col_indices),
        "r": build_regression_tree(X, residuals, best_right, depth + 1, max_depth, min_samples_leaf, feature_gains, col_indices)
    }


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
    return clamp(pred, 0.0, 100.0)


def train_gbdt(X: list, y: list, n_estimators: int = 38, lr: float = 0.14,
               max_depth: int = 4, min_samples_leaf: int = 12, seed: int = 42) -> dict:
    rng = random.Random(seed)
    n = len(X)
    n_features = len(X[0])
    base = sum(y) / n
    preds = [base] * n
    trees = []
    feature_gains = [0.0] * n_features

    all_indices = list(range(n))
    for m in range(n_estimators):
        residuals = [y[i] - preds[i] for i in range(n)]
        sub_idx = rng.sample(all_indices, int(n * 0.82))
        col_sub = sorted(rng.sample(range(n_features), max(5, n_features - 1)))
        tree = build_regression_tree(X, residuals, sub_idx, 0, max_depth, min_samples_leaf, feature_gains, col_sub)
        trees.append(tree)
        for i in range(n):
            preds[i] += lr * predict_tree(tree, X[i])

    gain_total = sum(feature_gains) or 1.0
    importances = {FEATURE_NAMES[i]: round(100.0 * feature_gains[i] / gain_total, 2) for i in range(n_features)}

    return {
        "base": round(base, 4),
        "lr": lr,
        "trees": trees,
        "feature_importances": importances
    }


def cross_validate_gbdt(X: list, y: list, k_folds: int = 5) -> dict:
    n = len(X)
    idx = list(range(n))
    rng = random.Random(2026)
    rng.shuffle(idx)
    fold_size = n // k_folds

    oof_preds = [0.0] * n
    for fold in range(k_folds):
        val_set = set(idx[fold * fold_size:(fold + 1) * fold_size if fold < k_folds - 1 else n])
        X_tr = [X[i] for i in range(n) if i not in val_set]
        y_tr = [y[i] for i in range(n) if i not in val_set]
        model = train_gbdt(X_tr, y_tr, n_estimators=32, lr=0.15, max_depth=4, min_samples_leaf=10, seed=100 + fold)
        for i in val_set:
            oof_preds[i] = predict_gbdt(model, X[i])

    y_mean = sum(y) / n
    ss_tot = sum((y[i] - y_mean) ** 2 for i in range(n))
    ss_res = sum((y[i] - oof_preds[i]) ** 2 for i in range(n))
    mae = sum(abs(y[i] - oof_preds[i]) for i in range(n)) / n
    rmse = math.sqrt(ss_res / n)
    r2 = 1.0 - (ss_res / (ss_tot + 1e-9))
    return {
        "r2": round(r2, 4),
        "rmse": round(rmse, 2),
        "mae": round(mae, 2),
        "cv_folds": k_folds,
        "n_samples": n
    }


def spatial_cross_validate_gbdt(X: list, y: list, lons: list, n_blocks: int = 5) -> dict:
    """
    Mekansal Blok Çapraz Doğrulama (Spatial Block CV):
    Türkiye'yi boylam şeritlerine (5 coğrafi bölge bloku) ayırarak komşu pikseller arası
    mekansal otokorelasyon sızıntısı olmadan genelleme başarımını ölçer.
    """
    n = len(X)
    sorted_lons = sorted(lons)
    cuts = [sorted_lons[int(n * i / n_blocks)] for i in range(1, n_blocks)]

    def block_of(lon_val: float) -> int:
        for b_idx, c in enumerate(cuts):
            if lon_val < c:
                return b_idx
        return n_blocks - 1

    blocks = [block_of(lv) for lv in lons]
    oof_preds = [0.0] * n
    for b in range(n_blocks):
        val_set = {i for i in range(n) if blocks[i] == b}
        X_tr = [X[i] for i in range(n) if i not in val_set]
        y_tr = [y[i] for i in range(n) if i not in val_set]
        model = train_gbdt(X_tr, y_tr, n_estimators=32, lr=0.15, max_depth=4, min_samples_leaf=10, seed=300 + b)
        for i in val_set:
            oof_preds[i] = predict_gbdt(model, X[i])

    y_mean = sum(y) / n
    ss_tot = sum((y[i] - y_mean) ** 2 for i in range(n))
    ss_res = sum((y[i] - oof_preds[i]) ** 2 for i in range(n))
    mae = sum(abs(y[i] - oof_preds[i]) for i in range(n)) / n
    rmse = math.sqrt(ss_res / n)
    r2 = 1.0 - (ss_res / (ss_tot + 1e-9))
    return {
        "spatial_r2": round(r2, 4),
        "spatial_rmse": round(rmse, 2),
        "spatial_mae": round(mae, 2),
        "spatial_blocks": n_blocks
    }


def evaluate_benchmark_sites(grid: dict, trained_models: dict) -> list:
    """
    Türkiye'deki bilinen gerçek tesis ve coğrafi referans sahalarında model çıktılarının
    fiziksel/literatür beklentileriyle tutarlılığını doğrular.
    """
    benchmarks = [
        {
            "name": "Konya Karapınar (Avrupa'nın en büyük GES sahası)",
            "lat": 37.71, "lon": 33.55,
            "target_model": "ges", "target_label": "GES Skoru",
            "expected": ">= 80", "op": ">=", "threshold": 80.0
        },
        {
            "name": "Çanakkale Bozcaada / Gelibolu (RES koridoru)",
            "lat": 39.83, "lon": 26.05,
            "target_model": "res", "target_label": "RES Skoru",
            "expected": ">= 68", "op": ">=", "threshold": 68.0
        },
        {
            "name": "Rize Çamlıhemşin / Kaçkar (Yüksek heyelan kuşağı)",
            "lat": 41.00, "lon": 41.05,
            "target_model": "risk", "target_label": "Afet Riski",
            "expected": ">= 65", "op": ">=", "threshold": 65.0
        },
        {
            "name": "Adana Çukurova Ovası (1. sınıf tarım havzası)",
            "lat": 36.98, "lon": 35.33,
            "target_model": "agri", "target_label": "Tarım Skoru",
            "expected": ">= 80", "op": ">=", "threshold": 80.0
        },
        {
            "name": "Ağrı Dağı Yüksek Alpin Kuşağı (Tarıma elverişsiz)",
            "lat": 39.70, "lon": 44.30,
            "target_model": "agri", "target_label": "Tarım Skoru",
            "expected": "<= 25", "op": "<=", "threshold": 25.0
        }
    ]

    bbox = grid["bbox"]
    rows, cols = grid["rows"], grid["cols"]
    results = []
    for bm in benchmarks:
        rf = clamp((bm["lat"] - bbox["lat_min"]) / (bbox["lat_max"] - bbox["lat_min"]) * (rows - 1), 0, rows - 1)
        cf = clamp((bm["lon"] - bbox["lon_min"]) / (bbox["lon_max"] - bbox["lon_min"]) * (cols - 1), 0, cols - 1)
        rn, cn = int(round(rf)), int(round(cf))
        if grid["mask"][rn][cn] == 0:
            best_d, best_rc = 999, (rn, cn)
            for dr in range(-4, 5):
                for dc in range(-4, 5):
                    rr, cc = rn + dr, cn + dc
                    if 0 <= rr < rows and 0 <= cc < cols and grid["mask"][rr][cc] > 0:
                        d = dr * dr + dc * dc
                        if d < best_d:
                            best_d, best_rc = d, (rr, cc)
            rn, cn = best_rc

        aspect_deg = grid["aspect"][rn][cn]
        south_asp = round(-math.cos(math.radians(aspect_deg)), 3)
        x = [
            grid["elev"][rn][cn],
            grid["slope"][rn][cn],
            grid["precip"][rn][cn],
            grid["wind"][rn][cn],
            grid["temp"][rn][cn],
            grid["sun"][rn][cn],
            south_asp,
            grid["lats"][rn]
        ]
        pred = round(predict_gbdt(trained_models[bm["target_model"]], x), 1)
        passed = pred >= bm["threshold"] if bm["op"] == ">=" else pred <= bm["threshold"]
        results.append({
            "name": bm["name"],
            "lat": bm["lat"],
            "lon": bm["lon"],
            "model": bm["target_model"],
            "metric": bm["target_label"],
            "predicted": pred,
            "expected": bm["expected"],
            "passed": passed
        })
    return results


def main():
    grid_path = os.path.join(DATA_DIR, "turkey_grid.json")
    with open(grid_path, "r", encoding="utf-8") as f:
        grid = json.load(f)

    rng = random.Random(4006)
    land_samples = []
    rows, cols = grid["rows"], grid["cols"]

    for r in range(rows):
        for c in range(cols):
            if grid["mask"][r][c] != 1:
                continue
            elev = grid["elev"][r][c]
            slope = grid["slope"][r][c]
            precip = grid["precip"][r][c]
            wind = grid["wind"][r][c]
            temp = grid["temp"][r][c]
            sun = grid["sun"][r][c]
            aspect_deg = grid["aspect"][r][c]
            south_asp = round(-math.cos(math.radians(aspect_deg)), 3)  # 180° (Güney) -> +1.0, 0° (Kuzey) -> -1.0
            lat = grid["lats"][r]
            lon = grid["lons"][c]
            land_samples.append(([elev, slope, precip, wind, temp, sun, south_asp, lat], lon))

    # Eğitim için 2200 örneklem seç (tüm Türkiye hücrelerinden dengeli + uç topoğrafya varyasyonları)
    rng.shuffle(land_samples)
    selected = land_samples[:min(2200, len(land_samples))]
    X_data = [item[0] for item in selected]
    X_lons = [item[1] for item in selected]

    # Ekstrem vadi/yamaç durumlarını da temsil etmek için sentetik mikro-topoğrafya örnekleri ekle
    while len(X_data) < 2400:
        base_pair = rng.choice(land_samples)
        base_x = list(base_pair[0])
        base_x[1] = round(clamp(base_x[1] * rng.uniform(0.3, 1.9), 0.2, 42.0), 1)  # Farklı yerel eğimler
        base_x[6] = round(rng.uniform(-1.0, 1.0), 3)  # Farklı bakılar
        X_data.append(base_x)
        X_lons.append(base_pair[1])

    targets = {"res": [], "ges": [], "agri": [], "risk": []}
    for x in X_data:
        t = compute_scientific_targets(x, rng)
        for k in targets:
            targets[k].append(t[k])

    model_specs = [
        ("res", "Rüzgar Enerjisi (RES) Potansiyel Modeli", "Rüzgar hızı, hava yoğunluğu (rakım) ve inşaat eğim kısıtlarından yıllık RES uygunluk skorunu tahmin eder."),
        ("ges", "Güneş Enerjisi (GES) Potansiyel Modeli", "Güneşlenme süresi, yağış/bulutluluk, güney bakı açısı ve arazi eğiminden GES verimlilik skorunu tahmin eder."),
        ("agri", "Akıllı Tarım Uygunluk Modeli", "Arazi eğimi, yıllık yağış rejimi, sıcaklık ve rakım verilerinden tarımsal üretim uygunluğunu tahmin eder."),
        ("risk", "Heyelan ve Erozyon Afet Risk Modeli", "Yamaç eğimi, yıllık yağış şiddeti, kuzey bakı nemliliği ve rüzgar erozyonu etkisinden afet riskini tahmin eder.")
    ]

    export_bundle = {
        "algorithm": "Gradient Boosted Decision Trees (GBDT - CART Topluluk Öğrenmesi)",
        "feature_names": FEATURE_NAMES,
        "feature_labels_tr": FEATURE_LABELS_TR,
        "dataset_size": len(X_data),
        "models": {},
        "benchmark_validation": []
    }

    trained_models = {}
    for key, title, desc in model_specs:
        cv_metrics = cross_validate_gbdt(X_data, targets[key], k_folds=5)
        spatial_metrics = spatial_cross_validate_gbdt(X_data, targets[key], X_lons, n_blocks=5)
        cv_metrics.update(spatial_metrics)
        final_model = train_gbdt(X_data, targets[key], n_estimators=40, lr=0.14, max_depth=4, min_samples_leaf=10, seed=4006)
        trained_models[key] = final_model
        export_bundle["models"][key] = {
            "title": title,
            "description": desc,
            "metrics": cv_metrics,
            "base": final_model["base"],
            "lr": final_model["lr"],
            "feature_importances": final_model["feature_importances"],
            "trees": final_model["trees"]
        }
        print(
            f"[ML] {title}: 5-Fold R²={cv_metrics['r2']:.4f} (MAE={cv_metrics['mae']:.2f}) | "
            f"Spatial Block R²={cv_metrics['spatial_r2']:.4f} (MAE={cv_metrics['spatial_mae']:.2f})"
        )

    export_bundle["benchmark_validation"] = evaluate_benchmark_sites(grid, trained_models)
    for bm in export_bundle["benchmark_validation"]:
        status = "PASS" if bm["passed"] else "WARN"
        print(f"[BENCHMARK:{status}] {bm['name']} -> {bm['metric']}={bm['predicted']} (beklenen {bm['expected']})")

    out_path = os.path.join(DATA_DIR, "ml_models.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(export_bundle, f, ensure_ascii=False, separators=(",", ":"))
    size_kb = os.path.getsize(out_path) / 1024.0
    print(f"[OK] Yapay zeka modelleri dışa aktarıldı: {out_path} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
