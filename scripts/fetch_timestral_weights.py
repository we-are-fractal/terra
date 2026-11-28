#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mistral AI Timestral-5M resmi kaynak kodunu (github.com/mistralai/timestral) ve
açık ağırlıklarını (huggingface.co/mistralai/Timestral-5M) cache_raw/timestral/ dizinine indirir.
"""

import os
import urllib.request

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEST_DIR = os.path.join(ROOT_DIR, "cache_raw", "timestral")
SRC_DIR = os.path.join(DEST_DIR, "src")

HEADERS = {"User-Agent": "Turkiye3DIklim-TUBITAK4006/2.0"}


def download(url: str, path: str):
    if os.path.exists(path) and os.path.getsize(path) > 100:
        print(f"  [MEVCUT] {os.path.basename(path)} ({os.path.getsize(path)} B)")
        return
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = resp.read()
    with open(path, "wb") as f:
        f.write(data)
    print(f"  [İNDİRİLDİ] {os.path.basename(path)} ({len(data)} B)")


def main():
    os.makedirs(SRC_DIR, exist_ok=True)
    gh_files = [
        "config.py",
        "covariate_encoding.py",
        "forecaster.py",
        "layers.py",
        "loading.py",
        "masks.py",
        "model.py",
        "scaler.py",
    ]
    print("[1/2] Resmi mistralai/timestral kaynak dosyaları indiriliyor...")
    for fn in gh_files:
        download(
            f"https://raw.githubusercontent.com/mistralai/timestral/main/src/timestral/{fn}",
            os.path.join(SRC_DIR, fn),
        )

    print("[2/2] Resmi mistralai/Timestral-5M config.json ve model.safetensors indiriliyor...")
    for hf_fn in ["config.json", "model.safetensors"]:
        download(
            f"https://huggingface.co/mistralai/Timestral-5M/resolve/main/{hf_fn}",
            os.path.join(DEST_DIR, hf_fn),
        )
    print("[OK] Timestral-5M tüm dosyaları hazır!")


if __name__ == "__main__":
    main()
