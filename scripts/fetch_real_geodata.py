#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Türkiye Gerçek Uydu Yükselti (AWS Terrarium SRTM z=7) ve Gerçek Sınır/Göl GeoJSON İndirici.
İndirilen ham veriler cache_raw/ dizinine kaydedilir; ardından tüm işleme sandbox içinde yapılır.
"""

import json
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_DIR = os.path.join(ROOT_DIR, "cache_raw")
TILES_DIR = os.path.join(CACHE_DIR, "terrarium_z7")

HEADERS = {"User-Agent": "Turkiye3DIklim-TUBITAK4006/2.0"}


def download_file(url: str, dest: str):
    if os.path.exists(dest) and os.path.getsize(dest) > 200:
        return
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=25) as resp:
        data = resp.read()
    with open(dest, "wb") as f:
        f.write(data)


def main():
    os.makedirs(TILES_DIR, exist_ok=True)

    # 1) z=7 AWS Terrarium DEM karoları: x=72..80, y=47..50 (Türkiye ve çevresi deniz tabanı dahil)
    tasks = []
    for x in range(72, 81):
        for y in range(47, 51):
            url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/7/{x}/{y}.png"
            dest = os.path.join(TILES_DIR, f"7_{x}_{y}.png")
            tasks.append((url, dest))

    print(f"[1/3] {len(tasks)} adet gerçek SRTM uydu yükselti karosu indiriliyor...")
    with ThreadPoolExecutor(max_workers=8) as ex:
        futures = [ex.submit(download_file, u, d) for u, d in tasks]
        for fut in futures:
            fut.result()
    print("[OK] Tüm SRTM yükselti karoları indirildi.")

    # 2) GADM 4.1 Türkiye resmi kara ve kıyı sınırı (gadm41_TUR_0.json)
    tur_dest = os.path.join(CACHE_DIR, "gadm41_TUR_0.json")
    print("[2/3] Türkiye yüksek çözünürlüklü sınır poligonu indiriliyor...")
    try:
        download_file("https://geodata.ucdavis.edu/gadm/gadm4.1/json/gadm41_TUR_0.json", tur_dest)
        print("[OK] GADM 4.1 Türkiye sınırı indirildi.")
    except Exception as exc:
        print(f"[UYARI] GADM indirilemedi ({exc}), alternatif Natural Earth 10m ülke sınırı deneniyor...")
        ne_countries = os.path.join(CACHE_DIR, "ne_10m_countries.geojson")
        download_file(
            "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson",
            ne_countries
        )
        with open(ne_countries, "r", encoding="utf-8") as f:
            fc = json.load(f)
        tur_feats = [ft for ft in fc["features"] if ft.get("properties", {}).get("ADM0_A3") == "TUR"]
        with open(tur_dest, "w", encoding="utf-8") as f:
            json.dump({"type": "FeatureCollection", "features": tur_feats}, f)
        os.remove(ne_countries)
        print("[OK] Natural Earth 10m Türkiye sınırı kaydedildi.")

    # 3) Natural Earth 10m Göller ve Baraj Gölleri (Sadece Türkiye kutusundakileri süzerek sakla)
    lakes_dest = os.path.join(CACHE_DIR, "turkey_lakes_10m.json")
    if not os.path.exists(lakes_dest):
        print("[3/3] Doğal göl ve rezervuar poligonları indiriliyor...")
        lakes_out = []
        for fname in ["ne_10m_lakes.geojson"]:
            tmp_path = os.path.join(CACHE_DIR, fname)
            download_file(
                f"https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/{fname}",
                tmp_path
            )
            with open(tmp_path, "r", encoding="utf-8") as f:
                fc = json.load(f)
            for ft in fc.get("features", []):
                geom = ft.get("geometry") or {}
                coords = geom.get("coordinates", [])
                # Kaba kutu kontrolü (25.5..45.0 D, 35.8..42.2 K)
                raw_str = json.dumps(coords[:1])
                # Koordinat düzleştirme
                pts = []
                if geom.get("type") == "Polygon":
                    pts = coords[0]
                elif geom.get("type") == "MultiPolygon":
                    for poly in coords:
                        pts.extend(poly[0])
                if not pts:
                    continue
                lons = [p[0] for p in pts]
                lats = [p[1] for p in pts]
                if max(lons) < 26.0 or min(lons) > 44.8 or max(lats) < 36.0 or min(lats) > 42.1:
                    continue
                lakes_out.append({
                    "name": ft.get("properties", {}).get("name_tr") or ft.get("properties", {}).get("name") or "Göl",
                    "geometry": geom
                })
            os.remove(tmp_path)
        with open(lakes_dest, "w", encoding="utf-8") as f:
            json.dump(lakes_out, f, ensure_ascii=False, indent=2)
        print(f"[OK] Türkiye çevresinde {len(lakes_out)} göl poligonu kaydedildi.")


if __name__ == "__main__":
    main()
