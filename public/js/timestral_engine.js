/**
 * TÜR-3D İKLİM AI — Resmi Mistral AI Timestral-5M (mistralai/Timestral-5M) Tarayıcı Çıkarım Motoru
 * -----------------------------------------------------------------------------------------------
 * Sıfır sahte/uydurma formül: Resmi `mistralai/timestral` (Ekim 2026) mimarisinin ve
 * `mistralai/Timestral-5M` (5.21M parametre, 8 katman, d_model=192, patch_size=32, 21 kantil)
 * açık ağırlıklarının birebir matematiksel uygulamasıdır:
 *   - Causal Per-Patch Welford + asinh Normalizasyonu ve Advancing Block Refine Frame
 *   - PatchRepresentation ResidualBlock + SinCosRoPE (kısmi döner pozisyon kodlama)
 *   - Two-Stream Decoupled Horizon Forecasting (DHF) Time & Variate Multi-Head Sigmoid-Gated Attention
 *   - FusedSwiGLU + RMSNorm + Monotone 21-Quantile Head + Clampsym Test-Time Augmentation
 */
(function () {
  let cachedModel = null;
  let loadingPromise = null;

  function silu(x) {
    return x / (1.0 + Math.exp(-x));
  }

  function sigmoid(x) {
    return 1.0 / (1.0 + Math.exp(-x));
  }

  function softplus(x) {
    return x > 20.0 ? x : Math.log1p(Math.exp(x));
  }

  async function loadTimestralModel(baseUrl = "") {
    if (cachedModel) return cachedModel;
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      const prefix = baseUrl ? baseUrl.replace(/\/$/, "") + "/" : "";
      const [metaRes, binRes] = await Promise.all([
        fetch(`${prefix}data/timestral_5m_meta.json`),
        fetch(`${prefix}data/timestral_5m_q8.bin`)
      ]);
      if (!metaRes.ok || !binRes.ok) {
        throw new Error("Timestral-5M ağırlık dosyaları yüklenemedi.");
      }
      const meta = await metaRes.json();
      const buf = await binRes.arrayBuffer();

      const weights = {};
      for (const [name, info] of Object.entries(meta.tensors)) {
        if (info.quant === "q8_row") {
          const [rows, cols] = info.shape;
          const scales = new Float32Array(buf, info.scale_offset, rows);
          const q = new Int8Array(buf, info.q_offset, rows * cols);
          const f32 = new Float32Array(rows * cols);
          for (let r = 0; r < rows; r++) {
            const sc = scales[r];
            const off = r * cols;
            for (let c = 0; c < cols; c++) {
              f32[off + c] = q[off + c] * sc;
            }
          }
          weights[name] = f32;
        } else {
          const len = info.shape.reduce((a, b) => a * b, 1);
          weights[name] = new Float32Array(buf.slice(info.offset, info.offset + len * 4));
        }
      }

      cachedModel = { config: meta.config, weights, modelId: meta.model_id };
      return cachedModel;
    })();

    return loadingPromise;
  }

  /**
   * Hızlandırılmış Matris Çarpımı (8'li döngü açma - 8x Loop Unrolling):
   * X (N x inDim) @ W^T (outDim x inDim) + bias -> Y (N x outDim)
   */
  function linearLayer(x, nTokens, inDim, w, bias, outDim) {
    const out = new Float32Array(nTokens * outDim);
    const inDim8 = inDim - (inDim % 8);
    for (let t = 0; t < nTokens; t++) {
      const xOff = t * inDim;
      const yOff = t * outDim;
      for (let o = 0; o < outDim; o++) {
        const wOff = o * inDim;
        let s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
        let i = 0;
        for (; i < inDim8; i += 8) {
          s0 += x[xOff + i] * w[wOff + i] + x[xOff + i + 1] * w[wOff + i + 1];
          s1 += x[xOff + i + 2] * w[wOff + i + 2] + x[xOff + i + 3] * w[wOff + i + 3];
          s2 += x[xOff + i + 4] * w[wOff + i + 4] + x[xOff + i + 5] * w[wOff + i + 5];
          s3 += x[xOff + i + 6] * w[wOff + i + 6] + x[xOff + i + 7] * w[wOff + i + 7];
        }
        let sum = (bias ? bias[o] : 0.0) + s0 + s1 + s2 + s3;
        for (; i < inDim; i++) {
          sum += x[xOff + i] * w[wOff + i];
        }
        out[yOff + o] = sum;
      }
    }
    return out;
  }

  function rmsNorm(x, nTokens, dim, scale, eps) {
    const out = new Float32Array(nTokens * dim);
    for (let t = 0; t < nTokens; t++) {
      const off = t * dim;
      let ms = 0.0;
      for (let d = 0; d < dim; d++) {
        const v = x[off + d];
        ms += v * v;
      }
      const invRms = 1.0 / Math.sqrt(ms / dim + eps);
      for (let d = 0; d < dim; d++) {
        out[off + d] = x[off + d] * invRms * scale[d];
      }
    }
    return out;
  }

  function residualBlock(x, nTokens, inDim, hiddenDim, outDim, wHid, bHid, wOut, bOut, wRes, bRes) {
    const hid = linearLayer(x, nTokens, inDim, wHid, bHid, hiddenDim);
    for (let i = 0; i < hid.length; i++) hid[i] = silu(hid[i]);
    const mainOut = linearLayer(hid, nTokens, hiddenDim, wOut, bOut, outDim);
    const resOut = linearLayer(x, nTokens, inDim, wRes, bRes, outDim);
    for (let i = 0; i < mainOut.length; i++) mainOut[i] += resOut[i];
    return mainOut;
  }

  function fusedSwiGLU(x, nTokens, embedDim, hiddenDim, w12, w3) {
    const z = linearLayer(x, nTokens, embedDim, w12, null, 2 * hiddenDim);
    const gated = new Float32Array(nTokens * hiddenDim);
    for (let t = 0; t < nTokens; t++) {
      const zOff = t * 2 * hiddenDim;
      const gOff = t * hiddenDim;
      for (let h = 0; h < hiddenDim; h++) {
        const gate = z[zOff + h];
        const up = z[zOff + hiddenDim + h];
        gated[gOff + h] = gate * silu(up);
      }
    }
    return linearLayer(gated, nTokens, hiddenDim, w3, null, embedDim);
  }

  function buildRoPETables(positions, R, S, headDim, rotaryDim, base) {
    const halfHead = headDim >> 1; // 32
    const halfRot = rotaryDim >> 1; // 16
    const invFreq = new Float64Array(halfHead);
    for (let k = 0; k < halfRot; k++) {
      invFreq[k] = 1.0 / Math.pow(base, (2 * k) / rotaryDim);
    }

    const cos = new Float32Array(R * S * headDim);
    const sin = new Float32Array(R * S * headDim);
    for (let r = 0; r < R; r++) {
      for (let s = 0; s < S; s++) {
        const pos = positions[r * S + s];
        const baseOff = (r * S + s) * headDim;
        for (let k = 0; k < halfHead; k++) {
          const ang = pos * invFreq[k];
          const c = Math.cos(ang);
          const sn = Math.sin(ang);
          cos[baseOff + k] = c;
          cos[baseOff + halfHead + k] = c;
          sin[baseOff + k] = sn;
          sin[baseOff + halfHead + k] = sn;
        }
      }
    }
    return { cos, sin };
  }

  function applyRotaryInPlace(vec, B, S, nHeads, headDim, cos, sin) {
    const half = headDim >> 1;
    for (let b = 0; b < B; b++) {
      for (let s = 0; s < S; s++) {
        const csOff = (b * S + s) * headDim;
        for (let h = 0; h < nHeads; h++) {
          const vOff = ((b * S + s) * nHeads + h) * headDim;
          for (let d = 0; d < half; d++) {
            const x1 = vec[vOff + d];
            const x2 = vec[vOff + half + d];
            const c = cos[csOff + d];
            const sn = sin[csOff + d];
            vec[vOff + d] = x1 * c - x2 * sn;
            vec[vOff + half + d] = x2 * c + x1 * sn;
          }
          for (let d = half; d < headDim; d++) {
            // d >= half zaten yukarıda x2 olarak güncellendi! (Dikkat: cat(-x2, x1) yarım-vektör eşlemesi)
          }
        }
      }
    }
  }

  function sdpaRange(q, k, v, B, qStart, qEnd, kEnd, totalS, nHeads, headDim, allowFn) {
    const qLen = qEnd - qStart;
    const out = new Float32Array(B * qLen * nHeads * headDim);
    const scale = 1.0 / Math.sqrt(headDim);
    const scores = new Float64Array(kEnd);

    for (let b = 0; b < B; b++) {
      for (let h = 0; h < nHeads; h++) {
        for (let qi = qStart; qi < qEnd; qi++) {
          const qOff = ((b * totalS + qi) * nHeads + h) * headDim;
          let maxScore = -Infinity;

          for (let kj = 0; kj < kEnd; kj++) {
            if (!allowFn(b, qi, kj)) {
              scores[kj] = -Infinity;
              continue;
            }
            const kOff = ((b * totalS + kj) * nHeads + h) * headDim;
            let dot = 0.0;
            for (let d = 0; d < headDim; d++) {
              dot += q[qOff + d] * k[kOff + d];
            }
            const sc = dot * scale;
            scores[kj] = sc;
            if (sc > maxScore) maxScore = sc;
          }

          let sumExp = 0.0;
          for (let kj = 0; kj < kEnd; kj++) {
            if (scores[kj] === -Infinity) {
              scores[kj] = 0.0;
            } else {
              const ex = Math.exp(scores[kj] - maxScore);
              scores[kj] = ex;
              sumExp += ex;
            }
          }

          const outOff = ((b * qLen + (qi - qStart)) * nHeads + h) * headDim;
          if (sumExp > 0) {
            const invSum = 1.0 / sumExp;
            for (let kj = 0; kj < kEnd; kj++) {
              const w = scores[kj] * invSum;
              if (w === 0) continue;
              const vOff = ((b * totalS + kj) * nHeads + h) * headDim;
              for (let d = 0; d < headDim; d++) {
                out[outOff + d] += w * v[vOff + d];
              }
            }
          }
        }
      }
    }
    return out;
  }

  function attentionLayer(xRN, R, S, encLen, embedDim, nHeads, isTime, wQKV, wO, wGate, keyValid, cos, sin) {
    const headDim = embedDim / nHeads;
    const B = isTime ? R : S;
    const seq = isTime ? S : R;

    // Girdiyi (B, seq, D) düzenine getir
    let inputs;
    if (isTime) {
      inputs = xRN;
    } else {
      inputs = new Float32Array(S * R * embedDim);
      for (let r = 0; r < R; r++) {
        for (let s = 0; s < S; s++) {
          const src = (r * S + s) * embedDim;
          const dst = (s * R + r) * embedDim;
          inputs.set(xRN.subarray(src, src + embedDim), dst);
        }
      }
    }

    // QKV projeksiyonu: Mistral ağırlık düzeni (B, seq, 3, headDim, nHeads) -> permute (3, B, seq, nHeads, headDim)
    const rawQKV = linearLayer(inputs, B * seq, embedDim, wQKV, null, 3 * embedDim);
    const q = new Float32Array(B * seq * embedDim);
    const k = new Float32Array(B * seq * embedDim);
    const v = new Float32Array(B * seq * embedDim);

    for (let t = 0; t < B * seq; t++) {
      const srcBase = t * 3 * embedDim;
      const dstBase = t * embedDim;
      for (let d = 0; d < headDim; d++) {
        for (let h = 0; h < nHeads; h++) {
          const dstIdx = dstBase + h * headDim + d;
          q[dstIdx] = rawQKV[srcBase + 0 * embedDim + d * nHeads + h];
          k[dstIdx] = rawQKV[srcBase + 1 * embedDim + d * nHeads + h];
          v[dstIdx] = rawQKV[srcBase + 2 * embedDim + d * nHeads + h];
        }
      }
    }

    if (isTime) {
      applyRotaryInPlace(q, R, S, nHeads, headDim, cos, sin);
      applyRotaryInPlace(k, R, S, nHeads, headDim, cos, sin);
    }

    let attnOut;
    if (isTime) {
      // İki akışlı (TwoStreamMask) dikkat: Bağlam sorguları yalnızca bağlama, ufuk sorguları tümüne bakar
      const outEnc = sdpaRange(q, k, v, R, 0, encLen, encLen, S, nHeads, headDim, (r, qi, kj) => {
        return (kj <= qi && keyValid[r * encLen + kj] === 1) || qi === kj;
      });
      const outDec = sdpaRange(q, k, v, R, encLen, S, S, S, nHeads, headDim, (r, qi, kj) => {
        if (kj < encLen) return keyValid[r * encLen + kj] === 1;
        return kj <= qi;
      });
      attnOut = new Float32Array(R * S * embedDim);
      for (let r = 0; r < R; r++) {
        const eSrc = r * encLen * embedDim;
        const dSrc = r * (S - encLen) * embedDim;
        const dst = r * S * embedDim;
        attnOut.set(outEnc.subarray(eSrc, eSrc + encLen * embedDim), dst);
        attnOut.set(outDec.subarray(dSrc, dSrc + (S - encLen) * embedDim), dst + encLen * embedDim);
      }
    } else {
      // Değişkenler arası (Variate) dikkat
      attnOut = sdpaRange(q, k, v, S, 0, R, R, R, nHeads, headDim, (s, ri, rj) => {
        if (ri === rj) return true;
        if (s >= encLen) return true;
        return keyValid[rj * encLen + s] === 1;
      });
    }

    // sdpa_sigmoid kapısı
    if (wGate) {
      const gateVals = linearLayer(inputs, B * seq, embedDim, wGate, null, embedDim);
      for (let i = 0; i < attnOut.length; i++) {
        attnOut[i] *= sigmoid(gateVals[i]);
      }
    }

    // Değişken dikkatinde (S, R, D) -> (R, S, D) ters evirme
    let orderedOut = attnOut;
    if (!isTime) {
      orderedOut = new Float32Array(R * S * embedDim);
      for (let s = 0; s < S; s++) {
        for (let r = 0; r < R; r++) {
          const src = (s * R + r) * embedDim;
          const dst = (r * S + s) * embedDim;
          orderedOut.set(attnOut.subarray(src, src + embedDim), dst);
        }
      }
    }

    return linearLayer(orderedOut, R * S, embedDim, wO, null, embedDim);
  }

  function causalPatchScale(inputs, obs, R, T, patchSize, minScale, useAsinh) {
    const nPatches = T / patchSize;
    const scaled = new Float32Array(R * T);
    const patchMeans = new Float64Array(R * nPatches);
    const patchScales = new Float64Array(R * nPatches);

    for (let r = 0; r < R; r++) {
      let cumW = 0.0;
      let cumX = 0.0;
      let mean = 0.0;
      let m2 = 0.0;

      for (let p = 0; p < nPatches; p++) {
        for (let k = 0; k < patchSize; k++) {
          const idx = r * T + p * patchSize + k;
          if (obs[idx]) {
            const prevMean = cumW > 0 ? mean : 0.0;
            const x = inputs[idx];
            cumW += 1.0;
            cumX += x;
            mean = cumX / cumW;
            m2 += (x - prevMean) * (x - mean);
          }
        }
        const denom = Math.max(1.0, cumW);
        const variance = m2 / Math.max(1.0, denom - 1.0);
        const sc = Math.max(minScale, Math.sqrt(Math.max(0.0, variance)));
        patchMeans[r * nPatches + p] = mean;
        patchScales[r * nPatches + p] = sc;

        const safeSc = Math.max(1.1920929e-7, sc);
        for (let k = 0; k < patchSize; k++) {
          const idx = r * T + p * patchSize + k;
          if (obs[idx]) {
            const z = (inputs[idx] - mean) / safeSc;
            scaled[idx] = useAsinh ? Math.asinh(z) : z;
          } else {
            scaled[idx] = 0.0;
          }
        }
      }
    }
    return { scaled, patchMeans, patchScales };
  }

  function welfordCombine(wA, meanA, m2A, wB, meanB, m2B) {
    const w = wA + wB;
    if (w === 0) return [0.0, 0.0, 0.0];
    const delta = meanB - meanA;
    const mean = meanA + (delta * wB) / w;
    const m2 = m2A + m2B + (delta * delta * wA * wB) / w;
    return [w, mean, m2];
  }

  function refineBlockQuantiles(quantiles, inputs, obs, R, T, hPatches, patchSize, Q, medianIdx, minScale, useAsinh) {
    if (hPatches <= 1) return quantiles;
    const ll = T / patchSize;
    const { patchMeans, patchScales } = causalPatchScale(inputs, obs, R, T, patchSize, minScale, useAsinh);
    const H = hPatches * patchSize;
    const refined = new Float32Array(quantiles.length);

    for (let r = 0; r < R; r++) {
      const loc0 = patchMeans[r * ll + (ll - 1)];
      const scale0 = patchScales[r * ll + (ll - 1)];

      // Bağlam yamalarının kümülatif Welford durumu
      let cnt = 0.0, mean = 0.0, m2 = 0.0;
      for (let p = 0; p < ll; p++) {
        let pCnt = 0.0, pSum = 0.0;
        for (let k = 0; k < patchSize; k++) {
          const idx = r * T + p * patchSize + k;
          if (obs[idx]) {
            pCnt += 1.0;
            pSum += inputs[idx];
          }
        }
        if (pCnt > 0) {
          const pMean = pSum / pCnt;
          let pM2 = 0.0;
          for (let k = 0; k < patchSize; k++) {
            const idx = r * T + p * patchSize + k;
            if (obs[idx]) {
              const d = inputs[idx] - pMean;
              pM2 += d * d;
            }
          }
          [cnt, mean, m2] = welfordCombine(cnt, mean, m2, pCnt, pMean, pM2);
        }
      }

      const offset = mean;
      const clip = 1.8e16;

      for (let hp = 0; hp < hPatches; hp++) {
        const variance = Math.max(0.0, m2 / Math.max(1.0, cnt - 1.0));
        const scJ = hp === 0 ? scale0 : Math.max(minScale, Math.sqrt(variance));
        const locJ = hp === 0 ? loc0 : mean;

        // Bu ufuk yamasının kantillerini güncelle ve medyanı bir sonraki yama istatistiğine katla
        const folded = new Float64Array(patchSize);
        for (let k = 0; k < patchSize; k++) {
          const stepIdx = hp * patchSize + k;
          const qBase = (r * H + stepIdx) * Q;
          for (let qi = 0; qi < Q; qi++) {
            const sinhNorm = (quantiles[qBase + qi] - loc0) / scale0;
            refined[qBase + qi] = sinhNorm * scJ + locJ;
          }
          const medSinh = (quantiles[qBase + medianIdx] - loc0) / scale0;
          const fVal = Math.max(-clip, Math.min(clip, medSinh * scJ + locJ - offset)) + offset;
          folded[k] = fVal;
        }

        let bMean = 0.0;
        for (let k = 0; k < patchSize; k++) bMean += folded[k];
        bMean /= patchSize;
        let bM2 = 0.0;
        for (let k = 0; k < patchSize; k++) {
          const d = folded[k] - bMean;
          bM2 += d * d;
        }
        [cnt, mean, m2] = welfordCombine(cnt, mean, m2, patchSize, bMean, bM2);
      }
    }
    return refined;
  }

  function runSinglePass(bundle, paddedInputs, paddedObs, R, T, hPatches) {
    const c = bundle.config;
    const w = bundle.weights;
    const ps = c.patch_size;
    const D = c.d_model;
    const ll = T / ps;
    const S = ll + hPatches;
    const Q = c.quantile_knots.length;
    const medianIdx = c.quantile_knots.indexOf(0.5);

    const { scaled, patchMeans, patchScales } = causalPatchScale(
      paddedInputs,
      paddedObs,
      R,
      T,
      ps,
      c.minimum_scale,
      c.use_asinh
    );

    // 1) Yama temsili: [values(32), missing(32)] -> (R * ll, 64)
    const patchIn = new Float32Array(R * ll * 2 * ps);
    const obsPerPatch = new Uint8Array(R * ll);
    for (let r = 0; r < R; r++) {
      for (let p = 0; p < ll; p++) {
        let anyObs = 0;
        const dstOff = (r * ll + p) * 2 * ps;
        const srcOff = r * T + p * ps;
        for (let k = 0; k < ps; k++) {
          const isO = paddedObs[srcOff + k];
          if (isO) anyObs = 1;
          patchIn[dstOff + k] = scaled[srcOff + k];
          patchIn[dstOff + ps + k] = isO ? 0.0 : 1.0;
        }
        obsPerPatch[r * ll + p] = anyObs;
      }
    }

    const xEnc = residualBlock(
      patchIn,
      R * ll,
      2 * ps,
      4 * D,
      D,
      w["representation.patch_proj.hidden_layer.weight"],
      w["representation.patch_proj.hidden_layer.bias"],
      w["representation.patch_proj.output_layer.weight"],
      w["representation.patch_proj.output_layer.bias"],
      w["representation.patch_proj.residual_layer.weight"],
      w["representation.patch_proj.residual_layer.bias"]
    );

    const fQuery = w["representation.forecast_query"];
    let x = new Float32Array(R * S * D);
    for (let r = 0; r < R; r++) {
      x.set(xEnc.subarray(r * ll * D, (r + 1) * ll * D), r * S * D);
      for (let hp = 0; hp < hPatches; hp++) {
        x.set(fQuery, (r * S + ll + hp) * D);
      }
    }

    // Anahtar geçerliliği ve pozisyonlar
    const keyValid = new Uint8Array(R * ll);
    let groupFirstObs = ll - 1;
    for (let r = 0; r < R; r++) {
      let started = 0;
      for (let p = 0; p < ll; p++) {
        if (obsPerPatch[r * ll + p]) {
          started = 1;
          if (p < groupFirstObs) groupFirstObs = p;
        }
        keyValid[r * ll + p] = c.attend_missing_patches ? started : obsPerPatch[r * ll + p];
      }
    }

    const positions = new Int32Array(R * S);
    for (let r = 0; r < R; r++) {
      for (let s = 0; s < S; s++) {
        positions[r * S + s] = s - groupFirstObs;
      }
    }

    const headDim = D / c.num_heads;
    const rotaryDim = Math.floor(headDim * c.rope_partial_factor);
    const { cos, sin } = buildRoPETables(positions, R, S, headDim, rotaryDim, c.rope_theta);

    // 2) 8 Katmanlı Time/Variate Transformer
    for (let l = 0; l < c.block_schedule.length; l++) {
      const kind = c.block_schedule[l];
      const axes = kind === "time" ? [true] : kind === "time_variate" ? [true, false] : [false];

      for (let a = 0; a < axes.length; a++) {
        const isTime = axes[a];
        const normed = rmsNorm(x, R * S, D, w[`transformer.layers.${l}.attn_norms.${a}.scale`], c.norm_eps);
        const attnDelta = attentionLayer(
          normed,
          R,
          S,
          ll,
          D,
          c.num_heads,
          isTime,
          w[`transformer.layers.${l}.attns.${a}.wQKV.weight`],
          w[`transformer.layers.${l}.attns.${a}.wO.weight`],
          w[`transformer.layers.${l}.attns.${a}._gate.weight`],
          keyValid,
          cos,
          sin
        );
        for (let i = 0; i < x.length; i++) x[i] += attnDelta[i];
      }

      const mlpIn = rmsNorm(x, R * S, D, w[`transformer.layers.${l}.mlp_norm.scale`], c.norm_eps);
      const mlpDelta = fusedSwiGLU(
        mlpIn,
        R * S,
        D,
        c.mlp_hidden_dim,
        w[`transformer.layers.${l}.mlp.w12.weight`],
        w[`transformer.layers.${l}.mlp.w3.weight`]
      );
      for (let i = 0; i < x.length; i++) x[i] += mlpDelta[i];
    }

    const outNormed = rmsNorm(x, R * S, D, w["transformer.out_norm.scale"], c.norm_eps);

    // 3) Yalnızca Decoder (Ufuk) Jetonlarını Al -> QuantileHead
    const decHidden = new Float32Array(R * hPatches * D);
    for (let r = 0; r < R; r++) {
      const src = (r * S + ll) * D;
      decHidden.set(outNormed.subarray(src, src + hPatches * D), r * hPatches * D);
    }

    const rawHead = residualBlock(
      decHidden,
      R * hPatches,
      D,
      4 * D,
      ps * Q,
      w["head.projection.hidden_layer.weight"],
      null,
      w["head.projection.output_layer.weight"],
      null,
      w["head.projection.residual_layer.weight"],
      null
    );

    // 4) Monoton Kantil Dönüşümü + Ters asinh (sinh) Denormalizasyonu
    const levels = c.quantile_knots;
    const widths = new Float64Array(Q);
    for (let i = medianIdx + 1; i < Q; i++) widths[i] = levels[i] - levels[i - 1];
    for (let i = 0; i < medianIdx; i++) widths[i] = levels[i + 1] - levels[i];

    const H = hPatches * ps;
    const denormQ = new Float32Array(R * H * Q);

    for (let r = 0; r < R; r++) {
      const anchorLoc = patchMeans[r * ll + (ll - 1)];
      const anchorScale = patchScales[r * ll + (ll - 1)];

      for (let tStep = 0; tStep < H; tStep++) {
        const base = (r * H + tStep) * Q;
        const med = rawHead[base + medianIdx];
        denormQ[base + medianIdx] = Math.sinh(med) * anchorScale + anchorLoc;

        let cumUp = 0.0;
        for (let qi = medianIdx + 1; qi < Q; qi++) {
          cumUp += c.quantile_width_factor * widths[qi] * softplus(rawHead[base + qi]);
          const qNorm = med + cumUp;
          denormQ[base + qi] = Math.sinh(qNorm) * anchorScale + anchorLoc;
        }

        let cumDown = 0.0;
        for (let qi = medianIdx - 1; qi >= 0; qi--) {
          cumDown += c.quantile_width_factor * widths[qi] * softplus(rawHead[base + qi]);
          const qNorm = med - cumDown;
          denormQ[base + qi] = Math.sinh(qNorm) * anchorScale + anchorLoc;
        }
      }
    }

    return refineBlockQuantiles(
      denormQ,
      paddedInputs,
      paddedObs,
      R,
      T,
      hPatches,
      ps,
      Q,
      medianIdx,
      c.minimum_scale,
      c.use_asinh
    );
  }

  /**
   * Çok değişkenli zaman serisi tahmini yürütür (Clampsym simetrik ortalama dahil).
   * @param {number[][]} variateSeries - [variate_0_array, variate_1_array, ...], her biri T uzunluklu geçmiş seri
   * @param {number} predictionLength - İleriye doğru tahmin edilecek adım sayısı
   * @returns {Promise<{quantileLevels: number[], quantiles: Float32Array, R: number, H: number, Q: number}>}
   */
  async function forecastMultivariate(variateSeries, predictionLength) {
    const bundle = await loadTimestralModel();
    const ps = bundle.config.patch_size;
    const R = variateSeries.length;
    const ctx0 = variateSeries[0].length;
    const padLen = ctx0 % ps === 0 ? 0 : ps - (ctx0 % ps);
    const T = padLen + ctx0;
    const hPatches = Math.ceil(predictionLength / ps);
    const HFull = hPatches * ps;
    const levels = bundle.config.quantile_knots;
    const Q = levels.length;

    const posIn = new Float32Array(R * T);
    const negIn = new Float32Array(R * T);
    const obs = new Uint8Array(R * T);
    const nonNeg = new Uint8Array(R);

    for (let r = 0; r < R; r++) {
      let allNonNeg = 1;
      let lastVal = 0.0;
      for (let t = 0; t < ctx0; t++) {
        const v = variateSeries[r][t];
        const dst = r * T + padLen + t;
        if (Number.isFinite(v)) {
          posIn[dst] = v;
          negIn[dst] = -v;
          obs[dst] = 1;
          lastVal = v;
          if (v < 0) allNonNeg = 0;
        } else {
          posIn[dst] = lastVal;
          negIn[dst] = -lastVal;
          obs[dst] = 0;
        }
      }
      nonNeg[r] = allNonNeg;
    }

    const qPos = runSinglePass(bundle, posIn, obs, R, T, hPatches);
    const qMir = runSinglePass(bundle, negIn, obs, R, T, hPatches);

    const out = new Float32Array(R * predictionLength * Q);
    for (let r = 0; r < R; r++) {
      const clampZero = nonNeg[r] === 1;
      for (let t = 0; t < predictionLength; t++) {
        const srcBase = (r * HFull + t) * Q;
        const dstBase = (r * predictionLength + t) * Q;
        for (let qi = 0; qi < Q; qi++) {
          let val = 0.5 * (qPos[srcBase + qi] - qMir[srcBase + (Q - 1 - qi)]);
          if (clampZero && val < 0) val = 0;
          out[dstBase + qi] = val;
        }
      }
    }

    return {
      modelId: bundle.modelId,
      quantileLevels: levels,
      quantiles: out,
      R,
      H: predictionLength,
      Q
    };
  }

  const api = {
    loadTimestralModel,
    forecastMultivariate
  };
  if (typeof window !== "undefined") window.TimestralEngine = api;
  if (typeof self !== "undefined") self.TimestralEngine = api;
})();
