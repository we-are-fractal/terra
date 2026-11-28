#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mistral AI Timestral-5M (model.safetensors -> int8 satır-bazlı simetrik kuantizasyon) Dışa Aktarıcı.
Çıktılar:
  - public/data/timestral_5m_q8.bin   (~5.2 MB sıkıştırılmış ikili ağırlıklar)
  - public/data/timestral_5m_meta.json (model hiperparametreleri ve tensör ofset tablosu)
"""

import array
import json
import math
import os
import struct

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TS_DIR = os.path.join(ROOT_DIR, "cache_raw", "timestral")
OUT_DIR = os.path.join(ROOT_DIR, "public", "data")


def load_safetensors(path: str) -> dict:
    with open(path, "rb") as f:
        hlen = struct.unpack("<Q", f.read(8))[0]
        header = json.loads(f.read(hlen).decode("utf-8"))
        blob = f.read()

    tensors = {}
    for name, info in header.items():
        if name == "__metadata__":
            continue
        start, end = info["data_offsets"]
        arr = array.array("f")
        arr.frombytes(blob[start:end])
        tensors[name] = {"shape": info["shape"], "data": arr}
    return tensors


def export_q8():
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(TS_DIR, "config.json"), "r", encoding="utf-8") as f:
        config = json.load(f)

    tensors = load_safetensors(os.path.join(TS_DIR, "model.safetensors"))

    bin_chunks = bytearray()
    manifest = {}

    def align4():
        rem = len(bin_chunks) % 4
        if rem:
            bin_chunks.extend(b"\x00" * (4 - rem))

    total_sq_err = 0.0
    total_sq_ref = 0.0

    for name in sorted(tensors.keys()):
        shape = tensors[name]["shape"]
        data = tensors[name]["data"]
        align4()

        if len(shape) == 2:
            rows, cols = shape
            # Satır bazlı simetrik int8 kuantizasyon: W[r, c] ≈ q[r, c] * scale[r]
            scales = array.array("f", [0.0] * rows)
            q_bytes = array.array("b", [0] * (rows * cols))

            for r in range(rows):
                off = r * cols
                row_slice = data[off : off + cols]
                max_abs = max(abs(v) for v in row_slice)
                sc = max_abs / 127.0 if max_abs > 1e-12 else 1.0
                scales[r] = sc
                inv_sc = 1.0 / sc
                for c in range(cols):
                    v = row_slice[c]
                    q = int(round(v * inv_sc))
                    if q > 127:
                        q = 127
                    elif q < -127:
                        q = -127
                    q_bytes[off + c] = q
                    diff = v - q * sc
                    total_sq_err += diff * diff
                    total_sq_ref += v * v

            scale_offset = len(bin_chunks)
            bin_chunks.extend(scales.tobytes())
            align4()
            q_offset = len(bin_chunks)
            bin_chunks.extend(q_bytes.tobytes())

            manifest[name] = {
                "quant": "q8_row",
                "shape": shape,
                "scale_offset": scale_offset,
                "q_offset": q_offset,
            }
        else:
            # 1B tensörler (RMSNorm scale, bias, forecast_query) tam FP32 olarak saklanır
            f_offset = len(bin_chunks)
            bin_chunks.extend(data.tobytes())
            manifest[name] = {
                "quant": "f32",
                "shape": shape,
                "offset": f_offset,
            }

    bin_path = os.path.join(OUT_DIR, "timestral_5m_q8.bin")
    with open(bin_path, "wb") as f:
        f.write(bin_chunks)

    meta_path = os.path.join(OUT_DIR, "timestral_5m_meta.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "model_id": "mistralai/Timestral-5M",
                "license": "Modified MIT (Mistral AI)",
                "config": config,
                "tensors": manifest,
            },
            f,
            separators=(",", ":"),
        )

    rel_rmse = math.sqrt(total_sq_err / total_sq_ref) * 100.0
    print(f"[OK] timestral_5m_q8.bin boyutu: {len(bin_chunks) / (1024*1024):.2f} MB")
    print(f"[OK] Ağırlık kuantizasyon bağıl RMSE hatası: %{rel_rmse:.4f}")


if __name__ == "__main__":
    export_q8()
