/**
 * TÜR-3D İKLİM AI — Gerçek Uydu Topoğrafyası (SRTM DEM) Tabanlı Fotogerçekçi WebGL 3D Kabartma Motoru
 * - Doğal İsviçre/Atlas tarzı çok yönlü rölyef ışıklandırma, sarp kayalık dokusu ve yüksek zirve kar sınırı
 * - Gerçek deniz batimetrisi (sığ kıyı turkuaz şelfi -> derin deniz laciverti)
 * - Göl yüzeylerinin dağ yamaçlarına taşmasını %100 engelleyen ayrı su maskesi + eğim kilidi (vIsLake > 0.82 && vSlope < 3.5°)
 */
(function () {
  const LAT_CENTER = 38.95;
  const LON_CENTER = 35.25;
  const COS_CENTER = Math.cos((LAT_CENTER * Math.PI) / 180);
  const HEIGHT_UNIT = 0.088; // 1000m rakım başına dünya birimi

  function lonToX(lon) {
    return (lon - LON_CENTER) * COS_CENTER;
  }

  function xToLon(x) {
    return x / COS_CENTER + LON_CENTER;
  }

  function latToZ(lat) {
    return -(lat - LAT_CENTER);
  }

  function zToLat(z) {
    return LAT_CENTER - z;
  }

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad / 2);
    const nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0
    ]);
  }

  function mat4LookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;

    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;

    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
      1
    ]);
  }

  function mat4Mul(a, b) {
    const out = new Float32Array(16);
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 4; row++) {
        out[col * 4 + row] =
          a[0 * 4 + row] * b[col * 4 + 0] +
          a[1 * 4 + row] * b[col * 4 + 1] +
          a[2 * 4 + row] * b[col * 4 + 2] +
          a[3 * 4 + row] * b[col * 4 + 3];
      }
    }
    return out;
  }

  function mat4Invert(m) {
    const inv = new Float32Array(16);
    inv[0] = m[5]*m[10]*m[15] - m[5]*m[11]*m[14] - m[9]*m[6]*m[15] + m[9]*m[7]*m[14] + m[13]*m[6]*m[11] - m[13]*m[7]*m[10];
    inv[4] = -m[4]*m[10]*m[15] + m[4]*m[11]*m[14] + m[8]*m[6]*m[15] - m[8]*m[7]*m[14] - m[12]*m[6]*m[11] + m[12]*m[7]*m[10];
    inv[8] = m[4]*m[9]*m[15] - m[4]*m[11]*m[13] - m[8]*m[5]*m[15] + m[8]*m[7]*m[13] + m[12]*m[5]*m[11] - m[12]*m[7]*m[9];
    inv[12] = -m[4]*m[9]*m[14] + m[4]*m[10]*m[13] + m[8]*m[5]*m[14] - m[8]*m[6]*m[13] - m[12]*m[5]*m[10] + m[12]*m[6]*m[9];
    inv[1] = -m[1]*m[10]*m[15] + m[1]*m[11]*m[14] + m[9]*m[2]*m[15] - m[9]*m[3]*m[14] - m[13]*m[2]*m[11] + m[13]*m[3]*m[10];
    inv[5] = m[0]*m[10]*m[15] - m[0]*m[11]*m[14] - m[8]*m[2]*m[15] + m[8]*m[3]*m[14] + m[12]*m[2]*m[11] - m[12]*m[3]*m[10];
    inv[9] = -m[0]*m[9]*m[15] + m[0]*m[11]*m[13] + m[8]*m[1]*m[15] - m[8]*m[3]*m[13] - m[12]*m[1]*m[11] + m[12]*m[3]*m[9];
    inv[13] = m[0]*m[9]*m[14] - m[0]*m[10]*m[13] - m[8]*m[1]*m[14] + m[8]*m[2]*m[13] + m[12]*m[1]*m[10] - m[12]*m[2]*m[9];
    inv[2] = m[1]*m[6]*m[15] - m[1]*m[7]*m[14] - m[5]*m[2]*m[15] + m[5]*m[3]*m[14] + m[13]*m[2]*m[7] - m[13]*m[3]*m[6];
    inv[6] = -m[0]*m[6]*m[15] + m[0]*m[7]*m[14] + m[4]*m[2]*m[15] - m[4]*m[3]*m[14] - m[12]*m[2]*m[7] + m[12]*m[3]*m[6];
    inv[10] = m[0]*m[5]*m[15] - m[0]*m[7]*m[13] - m[4]*m[1]*m[15] + m[4]*m[3]*m[13] + m[12]*m[1]*m[7] - m[12]*m[3]*m[5];
    inv[14] = -m[0]*m[5]*m[14] + m[0]*m[6]*m[13] + m[4]*m[1]*m[14] - m[4]*m[2]*m[13] - m[12]*m[1]*m[6] + m[12]*m[2]*m[5];
    inv[3] = -m[1]*m[6]*m[11] + m[1]*m[7]*m[10] + m[5]*m[2]*m[11] - m[5]*m[3]*m[10] - m[9]*m[2]*m[7] + m[9]*m[3]*m[6];
    inv[7] = m[0]*m[6]*m[11] - m[0]*m[7]*m[10] - m[4]*m[2]*m[11] + m[4]*m[3]*m[10] + m[8]*m[2]*m[7] - m[8]*m[3]*m[6];
    inv[11] = -m[0]*m[5]*m[11] + m[0]*m[7]*m[9] + m[4]*m[1]*m[11] - m[4]*m[3]*m[9] - m[8]*m[1]*m[7] + m[8]*m[3]*m[5];
    inv[15] = m[0]*m[5]*m[10] - m[0]*m[6]*m[9] - m[4]*m[1]*m[10] + m[4]*m[2]*m[9] + m[8]*m[1]*m[6] - m[8]*m[2]*m[5];
    let det = m[0]*inv[0] + m[1]*inv[4] + m[2]*inv[8] + m[3]*inv[12];
    if (Math.abs(det) < 1e-10) return null;
    det = 1.0 / det;
    for (let i = 0; i < 16; i++) inv[i] *= det;
    return inv;
  }

  function unproject(ndcX, ndcY, ndcZ, invVP) {
    const x = invVP[0] * ndcX + invVP[4] * ndcY + invVP[8] * ndcZ + invVP[12];
    const y = invVP[1] * ndcX + invVP[5] * ndcY + invVP[9] * ndcZ + invVP[13];
    const z = invVP[2] * ndcX + invVP[6] * ndcY + invVP[10] * ndcZ + invVP[14];
    const w = invVP[3] * ndcX + invVP[7] * ndcY + invVP[11] * ndcZ + invVP[15] || 1e-7;
    return [x / w, y / w, z / w];
  }

  function projectToScreen(wx, wy, wz, vp, width, height) {
    const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
    const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
    const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
    if (cw <= 0.05) return null;
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    return {
      x: (ndcX * 0.5 + 0.5) * width,
      y: (1.0 - (ndcY * 0.5 + 0.5)) * height,
      depth: cw
    };
  }

  function lerpColor(stops, val) {
    if (val <= stops[0][0]) return stops[0][1];
    const last = stops[stops.length - 1];
    if (val >= last[0]) return last[1];
    for (let i = 0; i < stops.length - 1; i++) {
      const [v0, c0] = stops[i];
      const [v1, c1] = stops[i + 1];
      if (val >= v0 && val <= v1) {
        const t = (val - v0) / (v1 - v0 || 1);
        return [
          c0[0] + (c1[0] - c0[0]) * t,
          c0[1] + (c1[1] - c0[1]) * t,
          c0[2] + (c1[2] - c0[2]) * t
        ];
      }
    }
    return last[1];
  }

  const LAYER_PALETTES = {
    elev: {
      title: "Doğal Fiziki Topoğrafya (Rakım - m)",
      css: "linear-gradient(90deg, #3b7d4f, #7fa65a, #c8ba78, #b88b58, #8c6645, #d6d3d1, #ffffff)",
      ticks: ["0 m", "400 m", "1000 m", "1800 m", "3200+ m"],
      stops: [
        [0, [0.22, 0.49, 0.30]],
        [180, [0.40, 0.62, 0.34]],
        [500, [0.68, 0.72, 0.44]],
        [950, [0.79, 0.71, 0.48]],
        [1450, [0.71, 0.54, 0.36]],
        [2100, [0.55, 0.41, 0.29]],
        [2850, [0.58, 0.56, 0.55]],
        [3700, [0.95, 0.97, 0.99]]
      ]
    },
    slope: {
      title: "Arazi Eğimi (Derece °)",
      css: "linear-gradient(90deg, #10b981, #a3e635, #facc15, #f97316, #ef4444, #a855f7)",
      ticks: ["0°", "5°", "12°", "20°", "30°+"],
      stops: [
        [0, [0.07, 0.72, 0.50]],
        [4, [0.55, 0.86, 0.25]],
        [10, [0.97, 0.78, 0.12]],
        [18, [0.97, 0.43, 0.10]],
        [26, [0.92, 0.18, 0.24]],
        [36, [0.66, 0.28, 0.94]]
      ]
    },
    precip: {
      title: "Yıllık Ortalama Yağış (mm/yıl)",
      css: "linear-gradient(90deg, #f59e0b, #fde047, #34d399, #0ea5e9, #2563eb, #4338ca)",
      ticks: ["250", "500", "850", "1400", "2200+"],
      stops: [
        [260, [0.93, 0.58, 0.12]],
        [400, [0.96, 0.84, 0.28]],
        [620, [0.24, 0.80, 0.58]],
        [950, [0.08, 0.62, 0.91]],
        [1450, [0.16, 0.36, 0.92]],
        [2200, [0.32, 0.18, 0.82]]
      ]
    },
    wind: {
      title: "Yıllık Ortalama Rüzgar Hızı (m/s)",
      css: "linear-gradient(90deg, #1e3a8a, #0284c7, #06b6d4, #10b981, #facc15, #f43f5e)",
      ticks: ["1.8", "3.0", "4.5", "6.0", "7.5+"],
      stops: [
        [1.8, [0.14, 0.26, 0.56]],
        [2.8, [0.05, 0.52, 0.78]],
        [3.8, [0.08, 0.74, 0.76]],
        [5.0, [0.16, 0.82, 0.48]],
        [6.2, [0.98, 0.80, 0.14]],
        [7.4, [0.96, 0.24, 0.38]]
      ]
    },
    ai_ges: {
      title: "AI Güneş Enerjisi (GES · 0–100)",
      css: "linear-gradient(90deg, #1e293b, #3b82f6, #10b981, #facc15, #f97316, #ef4444)",
      ticks: ["20", "45", "65", "80", "95+"],
      stops: [
        [20, [0.18, 0.28, 0.48]],
        [45, [0.14, 0.58, 0.78]],
        [62, [0.16, 0.78, 0.48]],
        [75, [0.96, 0.82, 0.16]],
        [86, [0.98, 0.46, 0.10]],
        [95, [0.94, 0.20, 0.22]]
      ]
    },
    ai_res: {
      title: "AI Rüzgar Enerjisi (RES · 0–100)",
      css: "linear-gradient(90deg, #1e293b, #2563eb, #06b6d4, #34d399, #fde047, #ec4899)",
      ticks: ["15", "35", "55", "75", "92+"],
      stops: [
        [12, [0.15, 0.22, 0.38]],
        [32, [0.15, 0.42, 0.82]],
        [52, [0.06, 0.72, 0.84]],
        [70, [0.22, 0.86, 0.56]],
        [84, [0.98, 0.86, 0.22]],
        [94, [0.94, 0.26, 0.62]]
      ]
    },
    temp: {
      title: "Yıllık Ortalama Sıcaklık (°C)",
      css: "linear-gradient(90deg, #1d4ed8, #0ea5e9, #10b981, #eab308, #f97316, #dc2626)",
      ticks: ["2°", "7°", "12°", "16°", "20°+"],
      stops: [
        [2, [0.16, 0.36, 0.82]],
        [6.5, [0.09, 0.62, 0.88]],
        [10.5, [0.16, 0.72, 0.56]],
        [14.0, [0.92, 0.76, 0.16]],
        [17.5, [0.96, 0.48, 0.12]],
        [20.5, [0.86, 0.18, 0.18]]
      ]
    },
    ai_agri: {
      title: "AI Tarımsal Uygunluk (0–100)",
      css: "linear-gradient(90deg, #334155, #92400e, #ca8a04, #65a30d, #10b981, #34d399)",
      ticks: ["15", "38", "60", "80", "95+"],
      stops: [
        [12, [0.22, 0.27, 0.34]],
        [32, [0.58, 0.34, 0.14]],
        [52, [0.80, 0.62, 0.12]],
        [70, [0.44, 0.68, 0.16]],
        [84, [0.08, 0.72, 0.50]],
        [95, [0.24, 0.86, 0.62]]
      ]
    },
    ai_risk: {
      title: "AI Heyelan & Erozyon Riski (0–100)",
      css: "linear-gradient(90deg, #059669, #84cc16, #eab308, #f97316, #dc2626, #7f1d1d)",
      ticks: ["10", "30", "50", "70", "90+"],
      stops: [
        [8, [0.06, 0.62, 0.42]],
        [25, [0.52, 0.80, 0.18]],
        [45, [0.92, 0.74, 0.10]],
        [65, [0.96, 0.42, 0.10]],
        [82, [0.88, 0.14, 0.16]],
        [95, [0.55, 0.06, 0.18]]
      ]
    }
  };

  // Vertex Shader: Deniz, Göl, Eğim, Rakım + Levha Tektoniği (Kıta Kayması/Orojenez) + 3D Sismik Dalga
  const VERT_SRC = `
    attribute vec3 aPos;
    attribute vec3 aNormal;
    attribute vec3 aColor;
    attribute vec4 aMeta;     // x: isSea (0/1), y: isLake (0/1), z: elev_m, w: slope_deg
    attribute vec4 aTectonic; // x: wAnatolia, y: wArabia, z: wEurasia, w: orogenyWeight

    uniform mat4 uVP;
    uniform float uExag;
    uniform float uGeoTime;     // -65.0 .. +25.0 Milyon Yıl (0 = Günümüz)
    uniform vec4 uQuake;        // xy: epiXZ, z: mag, w: elapsedSec
    uniform float uQuakeActive; // 0.0 veya 1.0

    varying vec3 vNormal;
    varying vec3 vColor;
    varying vec4 vMeta;
    varying vec3 vWorldPos;
    varying float vPaleoElev;

    void main() {
      float isSea = aMeta.x;
      float t = clamp(uGeoTime, -65.0, 25.0);

      // 1) Kıta & Levha Kayması (Yatay XZ yer değiştirme)
      float anatoliaEscape = t >= 0.0
        ? t * 0.048
        : max(-15.0, t) * 0.042 + min(0.0, t + 15.0) * 0.012;
      float arabiaNorth = t * 0.036;
      float eurasiaShiftZ = t * 0.004;

      float landMask = 1.0 - smoothstep(0.45, 0.55, isSea);
      float driftFactor = mix(0.25, 1.0, landMask);
      float dx = (-aTectonic.x * anatoliaEscape + aTectonic.y * (t * 0.005)) * driftFactor;
      float dz = (aTectonic.x * (anatoliaEscape * 0.24) - aTectonic.y * arabiaNorth + aTectonic.z * eurasiaShiftZ) * driftFactor;

      // 2) Yer Şekilleri Oluşumu (Orojenez, Kıvrılma ve Tetis Denizi Seviyesi)
      float pastNorm = clamp(-t / 65.0, 0.0, 1.0);
      float futureNorm = clamp(t / 25.0, 0.0, 1.0);
      float upliftScale = mix(1.0, 0.14 + 0.20 * (1.0 - aTectonic.w), pow(pastNorm, 0.72));
      upliftScale += futureNorm * (0.28 * aTectonic.w + 0.22 * aTectonic.y);

      float tethysDropM = smoothstep(8.0, 58.0, -t) * (860.0 * (0.52 + 0.48 * aTectonic.w));
      float paleoElevM = isSea > 0.5 ? aMeta.z : (aMeta.z * upliftScale - tethysDropM);

      float y = -0.008;
      if (isSea <= 0.5 && paleoElevM > 0.0) {
        y = (paleoElevM / 1000.0) * 0.088 * uExag;
      }

      vec3 wp = vec3(aPos.x + dx, y, aPos.z + dz);

      // 3) Gerçek Zamanlı 3D Sismik S-Dalgası Yüzey Dalgalanması
      if (uQuakeActive > 0.5) {
        float dist = length(wp.xz - uQuake.xy);
        float sFront = uQuake.w * 0.92;
        float magNorm = clamp((uQuake.z - 4.0) / 4.5, 0.05, 1.0);
        float sRing = exp(-pow((dist - sFront) / 0.30, 2.0)) * exp(-dist * (0.34 - 0.18 * magNorm)) * exp(-uQuake.w * 0.15);
        float ripple = sin((dist - sFront) * 26.0) * sRing * (0.014 + 0.082 * magNorm * magNorm);
        wp.y += ripple * (isSea > 0.5 ? 0.32 : 1.0);
      }

      float normScale = uExag * max(0.25, upliftScale);
      vec3 n = normalize(vec3(aNormal.x * normScale, aNormal.y, aNormal.z * normScale));
      vNormal = n;
      vColor = aColor;
      vMeta = aMeta;
      vWorldPos = wp;
      vPaleoElev = paleoElevM;
      gl_Position = uVP * vec4(wp, 1.0);
    }
  `;

  const FRAG_SRC = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif
    varying vec3 vNormal;
    varying vec3 vColor;
    varying vec4 vMeta;
    varying vec3 vWorldPos;
    varying float vPaleoElev;

    uniform vec3 uEye;
    uniform vec3 uSunDir;
    uniform float uTime;
    uniform float uIsNaturalElev;
    uniform float uGeoTime;
    uniform vec4 uRain;         // x: intensity(0..1), y: accum(0..1), zw: stormCenterXZ
    uniform float uRainRadius;  // >50 = tüm Türkiye, aksi halde yerel fırtına yarıçapı
    uniform float uLightning;   // 0..1 şimşek parlaması
    uniform vec4 uQuake;        // xy: epiXZ, z: mag, w: elapsedSec
    uniform float uQuakeActive;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    vec3 applySeismicRings(vec3 col) {
      if (uQuakeActive < 0.5) return col;
      float dist = length(vWorldPos.xz - uQuake.xy);
      float magNorm = clamp((uQuake.z - 4.0) / 4.5, 0.05, 1.0);
      float pFront = uQuake.w * 1.65;
      float sFront = uQuake.w * 0.92;

      float pRing = exp(-pow((dist - pFront) / 0.13, 2.0)) * exp(-dist * 0.16) * exp(-uQuake.w * 0.22);
      float sRing = exp(-pow((dist - sFront) / 0.28, 2.0)) * exp(-dist * (0.30 - 0.16 * magNorm)) * exp(-uQuake.w * 0.14);
      float epiGlow = exp(-pow(dist / (0.20 + 0.18 * magNorm), 2.0)) * exp(-uQuake.w * 0.42);

      col += vec3(0.32, 0.78, 1.0) * pRing * (0.35 + 0.35 * magNorm);
      vec3 sCol = mix(vec3(0.98, 0.62, 0.14), vec3(0.98, 0.20, 0.24), magNorm);
      col = mix(col, sCol, clamp(sRing * (0.58 + 0.36 * magNorm), 0.0, 0.85));
      col += vec3(1.0, 0.34, 0.22) * epiGlow * 0.65;
      return col;
    }

    void main() {
      float isSea = vMeta.x;
      float isLake = vMeta.y;
      float elevM = abs(uGeoTime) > 0.05 ? vPaleoElev : vMeta.z;
      float slopeDeg = vMeta.w;

      vec3 sunDir = normalize(uSunDir);
      vec3 fillDir = normalize(vec3(-uSunDir.x * 0.7, 0.55, -uSunDir.z * 0.6 + 0.35));
      vec3 viewDir = normalize(uEye - vWorldPos);

      // Yağmur maskesi (tüm Türkiye veya yerel fırtına hücresi)
      float rainMask = 0.0;
      if (uRain.x > 0.005) {
        rainMask = uRainRadius > 40.0
          ? 1.0
          : (1.0 - smoothstep(uRainRadius * 0.52, uRainRadius, length(vWorldPos.xz - uRain.zw)));
      }
      float localRain = uRain.x * rainMask;
      float localAccum = uRain.y * rainMask;

      // 1) DENİZ / TETİS OKYANUSU YÜZEYİ
      if (isSea > 0.52 || (abs(uGeoTime) > 0.2 && vPaleoElev <= 0.0)) {
        float depthVal = isSea > 0.52 ? -vMeta.z : clamp(-vPaleoElev * 1.4, 15.0, 1200.0);
        float depthFactor = clamp(depthVal / 1400.0, 0.0, 1.0);
        vec3 shallowCol = abs(uGeoTime) > 8.0 ? vec3(0.10, 0.42, 0.56) : vec3(0.08, 0.34, 0.52);
        vec3 deepCol = vec3(0.035, 0.115, 0.235);
        vec3 seaBase = mix(shallowCol, deepCol, pow(depthFactor, 0.65));

        float shoreGlow = isSea > 0.52
          ? smoothstep(0.85, 0.52, isSea) * 0.09
          : smoothstep(-160.0, 0.0, vPaleoElev) * 0.11;
        float wave = sin(vWorldPos.x * 14.0 + uTime * 1.1) * cos(vWorldPos.z * 16.0 - uTime * 0.9) * (0.01 + localRain * 0.018);
        vec3 seaN = normalize(vec3(wave, 1.0, wave));
        vec3 halfV = normalize(sunDir + viewDir);
        float spec = pow(max(dot(seaN, halfV), 0.0), 64.0) * (0.22 + localRain * 0.14);

        float vignette = clamp(1.05 - length(vWorldPos.xz) * 0.04, 0.62, 1.0);
        float stormDim = 1.0 - localRain * 0.22 + uLightning * rainMask * 0.45;
        vec3 finalSea = ((seaBase + shoreGlow) * vignette * stormDim) + vec3(spec);
        finalSea = applySeismicRings(finalSea);
        gl_FragColor = vec4(finalSea, 1.0);
        return;
      }

      // 2) İÇ GÖLLER (Sadece günümüze yakın dönemde sabit göl çanakları)
      if (isLake > 0.80 && slopeDeg < 3.8 && abs(uGeoTime) < 6.0) {
        vec3 halfV = normalize(sunDir + viewDir);
        float spec = pow(max(dot(vec3(0.0, 1.0, 0.0), halfV), 0.0), 52.0) * 0.28;
        float rim = smoothstep(0.80, 0.98, isLake);
        vec3 shoreTint = vec3(0.22, 0.48, 0.62);
        vec3 lakeDeep = vec3(0.09, 0.39, 0.66);
        vec3 lakeCol = (mix(shoreTint, lakeDeep, rim) * (1.0 - localRain * 0.18 + uLightning * rainMask * 0.4)) + vec3(spec);
        lakeCol = applySeismicRings(lakeCol);
        gl_FragColor = vec4(lakeCol, 1.0);
        return;
      }

      // 3) KARA TOPOĞRAFYASI
      vec3 baseCol = vColor;
      if (uIsNaturalElev > 0.5) {
        float rockBlend = smoothstep(14.0, 30.0, slopeDeg) * 0.58;
        vec3 rockCol = mix(vec3(0.50, 0.46, 0.42), vec3(0.64, 0.62, 0.60), clamp(elevM / 3200.0, 0.0, 1.0));
        baseCol = mix(baseCol, rockCol, rockBlend);

        float snowMask = smoothstep(3050.0, 3850.0, elevM) * (1.0 - 0.55 * smoothstep(26.0, 40.0, slopeDeg));
        baseCol = mix(baseCol, vec3(0.95, 0.97, 1.0), snowMask);

        float grain = (hash21(vWorldPos.xz * 42.0) - 0.5) * 0.03;
        baseCol += vec3(grain);
      }

      // Aktif yağmurda yüzey ıslaklığı, vadi/ova sel birikimi ve dik yamaç doygunluk uyarısı
      if (localRain > 0.01 || localAccum > 0.01) {
        baseCol = mix(baseCol, baseCol * vec3(0.76, 0.82, 0.90), clamp(localRain * 0.52 + localAccum * 0.22, 0.0, 0.65));
        // Düz ova ve vadi tabanlarında yüzeysel sel / su birikimi parlaklığı
        float valleyMask = (1.0 - smoothstep(1.8, 6.2, slopeDeg)) * smoothstep(0.18, 0.95, localAccum);
        float runoffRip = 0.5 + 0.5 * sin(vWorldPos.x * 26.0 + uTime * 3.0) * cos(vWorldPos.z * 26.0 - uTime * 2.4);
        baseCol = mix(baseCol, vec3(0.10, 0.44, 0.68) + vec3(0.05 * runoffRip), valleyMask * 0.58);
        // Dik eğimli yamaçlarda heyelan/çamur akması doygunluk uyarısı
        float slideMask = smoothstep(16.0, 28.0, slopeDeg) * smoothstep(0.32, 0.98, localAccum);
        float pulse = 0.65 + 0.35 * sin(uTime * 4.5);
        baseCol = mix(baseCol, vec3(0.88, 0.30, 0.24), slideMask * 0.42 * pulse);
      }

      vec3 n = normalize(vNormal);
      float sunDiff = max(dot(n, sunDir), 0.0);
      float skyFill = max(dot(n, fillDir), 0.0) * 0.26;
      float ao = 1.0 - smoothstep(8.0, 34.0, slopeDeg) * 0.14;
      float lighting = clamp((0.36 + sunDiff * 0.68 + skyFill) * ao, 0.24, 1.22);
      lighting *= (1.0 - localRain * 0.26);
      lighting += uLightning * rainMask * 0.52;

      vec3 halfV = normalize(sunDir + viewDir);
      float specPow = mix(32.0, 68.0, clamp(localRain + localAccum * 0.5, 0.0, 1.0));
      float specStr = 0.05 + localRain * 0.16 + localAccum * 0.12;
      float spec = pow(max(dot(n, halfV), 0.0), specPow) * specStr;

      vec3 litCol = baseCol * lighting + vec3(spec);
      litCol = applySeismicRings(litCol);

      float camDist = length(uEye - vWorldPos);
      float haze = smoothstep(11.0, 24.0, camDist) * (0.22 + localRain * 0.16);
      vec3 fogCol = mix(vec3(0.08, 0.16, 0.28), vec3(0.07, 0.11, 0.17), localRain);
      litCol = mix(litCol, fogCol, haze);

      gl_FragColor = vec4(litCol, 1.0);
    }
  `;

  // 81 İl Merkezi 3D Temsili Şehir Blokları Shader'ı (Zeminle birlikte kayar, depremde salınır ve MMI rengi alır)
  const CITY_VERT = `
    attribute vec3 aLocalPos;
    attribute vec3 aCenter;
    attribute vec3 aNormal;
    attribute vec3 aColor;
    attribute vec4 aTectonic;
    attribute vec4 aCityInfo; // x: lat, y: lon, z: heightNorm, w: isLandmark

    uniform mat4 uVP;
    uniform float uExag;
    uniform float uTime;
    uniform float uGeoTime;
    uniform vec4 uQuake;
    uniform float uQuakeActive;

    varying vec3 vNormal;
    varying vec3 vColor;
    varying vec3 vWorldPos;
    varying float vStress;
    varying float vLandmark;

    void main() {
      float t = clamp(uGeoTime, -65.0, 25.0);
      float anatoliaEscape = t >= 0.0
        ? t * 0.048
        : max(-15.0, t) * 0.042 + min(0.0, t + 15.0) * 0.012;
      float arabiaNorth = t * 0.036;
      float eurasiaShiftZ = t * 0.004;

      float dx = -aTectonic.x * anatoliaEscape + aTectonic.y * (t * 0.005);
      float dz = aTectonic.x * (anatoliaEscape * 0.24) - aTectonic.y * arabiaNorth + aTectonic.z * eurasiaShiftZ;

      float pastNorm = clamp(-t / 65.0, 0.0, 1.0);
      float futureNorm = clamp(t / 25.0, 0.0, 1.0);
      float upliftScale = mix(1.0, 0.14 + 0.20 * (1.0 - aTectonic.w), pow(pastNorm, 0.72));
      upliftScale += futureNorm * (0.28 * aTectonic.w + 0.22 * aTectonic.y);

      float baseElevM = (aCenter.y / 0.088) * 1000.0;
      float tethysDropM = smoothstep(8.0, 58.0, -t) * (860.0 * (0.52 + 0.48 * aTectonic.w));
      float paleoElevM = baseElevM * upliftScale - tethysDropM;

      // Derin jeolojik geçmişte (-4 My öncesi) veya deniz altında bloklar pürüzsüzce küçülerek gizlenir
      float modernMask = 1.0 - smoothstep(1.5, 6.5, abs(t));
      float aboveSea = step(0.0, paleoElevM);
      float visScale = modernMask * aboveSea;

      float groundY = max(0.0, (paleoElevM / 1000.0) * 0.088) * uExag;
      vec3 worldCenter = vec3(aCenter.x + dx, groundY, aCenter.z + dz);

      vec3 local = aLocalPos * visScale;
      float stress = 0.0;
      if (uQuakeActive > 0.5 && visScale > 0.05) {
        float dist = length(worldCenter.xz - uQuake.xy);
        float sFront = uQuake.w * 0.92;
        float magNorm = clamp((uQuake.z - 4.0) / 4.5, 0.05, 1.0);
        float sRing = exp(-pow((dist - sFront) / 0.34, 2.0)) * exp(-dist * (0.30 - 0.16 * magNorm)) * exp(-uQuake.w * 0.14);
        float ripple = sin((dist - sFront) * 26.0) * sRing * (0.014 + 0.082 * magNorm * magNorm);
        worldCenter.y += ripple;

        // Yüksek binaların üst katları S-dalgasında yatay olarak daha fazla salınır
        float swayAmp = sRing * (0.016 + 0.072 * magNorm * magNorm) * aCityInfo.z;
        local.x += sin(uTime * 30.0 + aCityInfo.x * 17.0) * swayAmp;
        local.z += cos(uTime * 27.0 + aCityInfo.y * 19.0) * swayAmp;
        stress = clamp(sRing * (0.85 + 0.65 * magNorm), 0.0, 1.0);
      }

      vec3 wp = worldCenter + local;
      vNormal = aNormal;
      vColor = aColor;
      vWorldPos = wp;
      vStress = stress;
      vLandmark = aCityInfo.w;
      gl_Position = uVP * vec4(wp, 1.0);
    }
  `;

  const CITY_FRAG = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif
    varying vec3 vNormal;
    varying vec3 vColor;
    varying vec3 vWorldPos;
    varying float vStress;
    varying float vLandmark;

    uniform vec3 uEye;
    uniform vec3 uSunDir;
    uniform vec4 uRain;
    uniform float uRainRadius;
    uniform float uLightning;

    void main() {
      vec3 sunDir = normalize(uSunDir);
      vec3 fillDir = normalize(vec3(-uSunDir.x * 0.6, 0.65, -uSunDir.z * 0.6 + 0.3));
      vec3 viewDir = normalize(uEye - vWorldPos);
      vec3 n = normalize(vNormal);

      float rainMask = 0.0;
      if (uRain.x > 0.005) {
        rainMask = uRainRadius > 40.0
          ? 1.0
          : (1.0 - smoothstep(uRainRadius * 0.52, uRainRadius, length(vWorldPos.xz - uRain.zw)));
      }
      float localRain = uRain.x * rainMask;

      float diff = max(dot(n, sunDir), 0.0);
      float fill = max(dot(n, fillDir), 0.0) * 0.34;
      float light = clamp(0.42 + diff * 0.64 + fill, 0.32, 1.24);
      light *= (1.0 - localRain * 0.22);
      light += uLightning * rainMask * 0.45;

      vec3 halfV = normalize(sunDir + viewDir);
      float spec = pow(max(dot(n, halfV), 0.0), 36.0) * (0.10 + localRain * 0.24 + vLandmark * 0.08);

      vec3 col = vColor * light + vec3(spec);
      // Deprem dalgası şehre ulaştığında yapısal gerilme uyarısı (kehribar -> kırmızı)
      if (vStress > 0.02) {
        vec3 quakeTint = mix(vec3(0.98, 0.72, 0.18), vec3(0.96, 0.22, 0.28), vStress);
        col = mix(col, quakeTint, clamp(vStress * 0.85, 0.0, 0.88));
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const LINE_VERT = `
    attribute vec3 aLinePos;
    uniform mat4 uVP;
    uniform float uExag;
    void main() {
      vec3 p = vec3(aLinePos.x, aLinePos.y * uExag + 0.005, aLinePos.z);
      gl_Position = uVP * vec4(p, 1.0);
    }
  `;

  const LINE_FRAG = `
    precision mediump float;
    uniform vec4 uLineColor;
    void main() {
      gl_FragColor = uLineColor;
    }
  `;

  class TurkeyTerrain3D {
    constructor(canvas, overlayCanvas, grid, outline, provinces, aiGrids, callbacks) {
      this.canvas = canvas;
      this.overlay = overlayCanvas;
      this.ctx2d = overlayCanvas.getContext("2d");
      this.grid = grid;
      this.outline = outline;
      this.provinces = provinces;
      this.aiGrids = aiGrids;
      this.callbacks = callbacks || {};

      this.activeLayer = "elev";
      this.exag = 1.9;
      const prefersReduced =
        typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.prefersReduced = prefersReduced;
      this.showWind = !prefersReduced;
      this.showLabels = true;
      this.showCities = true;
      this.showFaults = false;
      this.paused = false;
      this.tabHidden = document.hidden;
      this.sunSeason = 0; // -1: 21 Aralık Kış · 0: Klasik Ekinoks · +1: 21 Haziran Yaz
      this.sunDir = new Float32Array([-0.56, 0.68, -0.47]);
      this.suitabilityFilter = null;
      this.bufTransect = null;
      this.transectCount = 0;

      // Aktif Doğa Simülasyonu Durumları (Yağmur · Deprem · Jeolojik Zaman)
      this.rain = {
        active: false,
        intensity: 0.65,  // 0..1
        accum: 0.0,       // 0..1 zemin doygunluğu / sel birikimi
        localized: false, // false = Tüm Türkiye, true = Seçili bölge fırtınası
        centerLat: 39.93,
        centerLon: 32.86,
        radiusWorld: 99.0
      };
      this.lightningFlash = 0;
      this.lightningBolt = null;
      this._nextLightningCooldown = 2.5;
      this.rainDrops = [];
      this.rainSplashes = [];

      this.quake = {
        active: false,
        lat: 40.76,
        lon: 28.82,
        epiX: 0,
        epiZ: 0,
        mag: 7.2,
        depthKm: 12,
        elapsed: 0,
        duration: 13.0,
        impact: null
      };
      this.quakeClickMode = false;
      this.quakeMag = 7.2;
      this.quakeDepthKm = 12;

      this.geoTimeMy = 0.0;       // -65 .. +25 Milyon Yıl
      this.geoPlaying = false;
      this.geoSpeedMyPerSec = 5.0; // Hızlandırılmış jeolojik zaman hızı

      this.cam = {
        target: [0.0, 0.10, 0.06],
        yaw: 0.0,
        pitch: 0.92,
        dist: 11.2,
        goalTarget: [0.0, 0.10, 0.06],
        goalYaw: 0.0,
        goalPitch: 0.92,
        goalDist: 11.2
      };

      this.selectedMarker = null;
      this.compareMarker = null;
      this.vpMatrix = null;
      this.invVPMatrix = null;

      this._initGL();
      if (!this.gl) return;
      this._buildTerrainMesh();
      this._buildCityBlocks();
      this._buildBorderLines();
      this._buildFaultLines();
      this._initWindParticles();
      this._initRainParticles();
      this._bindEvents();
      this.resize();
      this.setLayer("elev");

      if (window.ResizeObserver && this.canvas.parentElement) {
        this._ro = new ResizeObserver(() => {
          if (!this.paused) this.resize();
        });
        this._ro.observe(this.canvas.parentElement);
      }

      document.addEventListener("visibilitychange", () => {
        this.tabHidden = document.hidden;
        if (!document.hidden) {
          this._lastFrameTime = performance.now();
        }
      });

      this._startTime = performance.now();
      this._lastFrameTime = this._startTime;
      this._animate = this._animate.bind(this);
      requestAnimationFrame(this._animate);
    }

    _compileShader(type, src) {
      const gl = this.gl;
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error("WebGL Shader Hatası:", gl.getShaderInfoLog(sh));
      }
      return sh;
    }

    _createProgram(vsSrc, fsSrc) {
      const gl = this.gl;
      const prog = gl.createProgram();
      gl.attachShader(prog, this._compileShader(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(prog, this._compileShader(gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.error("WebGL Program Link Hatası:", gl.getProgramInfoLog(prog));
      }
      return prog;
    }

    _initGL() {
      const gl = this.canvas.getContext("webgl", { antialias: true, alpha: false });
      if (!gl) {
        if (this.callbacks.onError) {
          this.callbacks.onError("Tarayıcınızda WebGL desteği bulunamadı; Uydu görünümünü kullanabilirsiniz.");
        }
        return;
      }
      this.gl = gl;
      this.hasUint32Idx = Boolean(gl.getExtension("OES_element_index_uint"));
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      this.progTerrain = this._createProgram(VERT_SRC, FRAG_SRC);
      this.progCity = this._createProgram(CITY_VERT, CITY_FRAG);
      this.progLine = this._createProgram(LINE_VERT, LINE_FRAG);

      this.locTerrain = {
        uVP: gl.getUniformLocation(this.progTerrain, "uVP"),
        uExag: gl.getUniformLocation(this.progTerrain, "uExag"),
        uEye: gl.getUniformLocation(this.progTerrain, "uEye"),
        uSunDir: gl.getUniformLocation(this.progTerrain, "uSunDir"),
        uTime: gl.getUniformLocation(this.progTerrain, "uTime"),
        uIsNaturalElev: gl.getUniformLocation(this.progTerrain, "uIsNaturalElev"),
        uGeoTime: gl.getUniformLocation(this.progTerrain, "uGeoTime"),
        uRain: gl.getUniformLocation(this.progTerrain, "uRain"),
        uRainRadius: gl.getUniformLocation(this.progTerrain, "uRainRadius"),
        uLightning: gl.getUniformLocation(this.progTerrain, "uLightning"),
        uQuake: gl.getUniformLocation(this.progTerrain, "uQuake"),
        uQuakeActive: gl.getUniformLocation(this.progTerrain, "uQuakeActive"),
        aPos: gl.getAttribLocation(this.progTerrain, "aPos"),
        aNormal: gl.getAttribLocation(this.progTerrain, "aNormal"),
        aColor: gl.getAttribLocation(this.progTerrain, "aColor"),
        aMeta: gl.getAttribLocation(this.progTerrain, "aMeta"),
        aTectonic: gl.getAttribLocation(this.progTerrain, "aTectonic")
      };
      this.locCity = {
        uVP: gl.getUniformLocation(this.progCity, "uVP"),
        uExag: gl.getUniformLocation(this.progCity, "uExag"),
        uEye: gl.getUniformLocation(this.progCity, "uEye"),
        uSunDir: gl.getUniformLocation(this.progCity, "uSunDir"),
        uTime: gl.getUniformLocation(this.progCity, "uTime"),
        uGeoTime: gl.getUniformLocation(this.progCity, "uGeoTime"),
        uRain: gl.getUniformLocation(this.progCity, "uRain"),
        uRainRadius: gl.getUniformLocation(this.progCity, "uRainRadius"),
        uLightning: gl.getUniformLocation(this.progCity, "uLightning"),
        uQuake: gl.getUniformLocation(this.progCity, "uQuake"),
        uQuakeActive: gl.getUniformLocation(this.progCity, "uQuakeActive"),
        aLocalPos: gl.getAttribLocation(this.progCity, "aLocalPos"),
        aCenter: gl.getAttribLocation(this.progCity, "aCenter"),
        aNormal: gl.getAttribLocation(this.progCity, "aNormal"),
        aColor: gl.getAttribLocation(this.progCity, "aColor"),
        aTectonic: gl.getAttribLocation(this.progCity, "aTectonic"),
        aCityInfo: gl.getAttribLocation(this.progCity, "aCityInfo")
      };
      this.locLine = {
        uVP: gl.getUniformLocation(this.progLine, "uVP"),
        uExag: gl.getUniformLocation(this.progLine, "uExag"),
        uLineColor: gl.getUniformLocation(this.progLine, "uLineColor"),
        aLinePos: gl.getAttribLocation(this.progLine, "aLinePos")
      };
    }

    _sampleBaseElevNorm(lat, lon) {
      const { bbox, rows, cols } = this.grid;
      const rf = Math.max(0, Math.min(rows - 1, ((lat - bbox.lat_min) / (bbox.lat_max - bbox.lat_min)) * (rows - 1)));
      const cf = Math.max(0, Math.min(cols - 1, ((lon - bbox.lon_min) / (bbox.lon_max - bbox.lon_min)) * (cols - 1)));
      const rn = Math.round(rf);
      const cn = Math.round(cf);
      if (this.grid.mask[rn][cn] === 0) return -0.008;
      const r0 = Math.floor(rf), c0 = Math.floor(cf);
      const r1 = Math.min(rows - 1, r0 + 1), c1 = Math.min(cols - 1, c0 + 1);
      const dr = rf - r0, dc = cf - c0;
      const e00 = Math.max(0, this.grid.elev[r0][c0]);
      const e01 = Math.max(0, this.grid.elev[r0][c1]);
      const e10 = Math.max(0, this.grid.elev[r1][c0]);
      const e11 = Math.max(0, this.grid.elev[r1][c1]);
      const e = (1 - dr) * ((1 - dc) * e00 + dc * e01) + dr * ((1 - dc) * e10 + dc * e11);
      return (e / 1000.0) * HEIGHT_UNIT;
    }

    _buildTerrainMesh() {
      const gl = this.gl;
      const { rows, cols, lats, lons, elev, slope, mask } = this.grid;
      const nVerts = rows * cols;

      const posArr = new Float32Array(nVerts * 3);
      const normArr = new Float32Array(nVerts * 3);
      const metaArr = new Float32Array(nVerts * 4);
      const tecArr = new Float32Array(nVerts * 4);
      this.colorArr = new Float32Array(nVerts * 3);

      const baseYGrid = Array.from({ length: rows }, () => new Float32Array(cols));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          baseYGrid[r][c] = mask[r][c] > 0 ? (Math.max(0, elev[r][c]) / 1000.0) * HEIGHT_UNIT : -0.008;
        }
      }

      const computeTec = window.EarthSim?.computeTectonicWeights;
      for (let r = 0; r < rows; r++) {
        const lat = lats[r];
        const z = latToZ(lat);
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const lon = lons[c];
          const x = lonToX(lon);
          const m = mask[r][c];
          posArr[idx * 3 + 0] = x;
          posArr[idx * 3 + 1] = baseYGrid[r][c];
          posArr[idx * 3 + 2] = z;

          metaArr[idx * 4 + 0] = m === 0 ? 1.0 : 0.0; // isSea
          metaArr[idx * 4 + 1] = m === 2 ? 1.0 : 0.0; // isLake
          metaArr[idx * 4 + 2] = elev[r][c];          // elev_m (denizde negatif batimetri!)
          metaArr[idx * 4 + 3] = slope[r][c];         // slope_deg

          const tw = computeTec ? computeTec(lat, lon, elev[r][c]) : [1.0, 0.0, 0.0, 0.5];
          tecArr[idx * 4 + 0] = tw[0];
          tecArr[idx * 4 + 1] = tw[1];
          tecArr[idx * 4 + 2] = tw[2];
          tecArr[idx * 4 + 3] = tw[3];
        }
      }

      const dx = lonToX(lons[1]) - lonToX(lons[0]);
      const dz = Math.abs(latToZ(lats[1]) - latToZ(lats[0]));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (mask[r][c] === 2 || mask[r][c] === 0) {
            normArr[idx * 3 + 0] = 0.0;
            normArr[idx * 3 + 1] = 1.0;
            normArr[idx * 3 + 2] = 0.0;
            continue;
          }
          const ym1x = baseYGrid[r][Math.max(0, c - 1)];
          const yp1x = baseYGrid[r][Math.min(cols - 1, c + 1)];
          const ym1z = baseYGrid[Math.max(0, r - 1)][c];
          const yp1z = baseYGrid[Math.min(rows - 1, r + 1)][c];

          const dydx = (yp1x - ym1x) / (2 * dx);
          const dydz = (ym1z - yp1z) / (2 * dz);
          let nx = -dydx, ny = 1.0, nz = -dydz;
          const l = Math.hypot(nx, ny, nz) || 1;
          normArr[idx * 3 + 0] = nx / l;
          normArr[idx * 3 + 1] = ny / l;
          normArr[idx * 3 + 2] = nz / l;
        }
      }

      const numQuads = (rows - 1) * (cols - 1);
      const use32 = nVerts > 65535 && this.hasUint32Idx;
      const indices = use32 ? new Uint32Array(numQuads * 6) : new Uint16Array(numQuads * 6);
      this.indexType = use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      let ptr = 0;
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const i00 = r * cols + c;
          const i10 = (r + 1) * cols + c;
          const i01 = r * cols + (c + 1);
          const i11 = (r + 1) * cols + (c + 1);
          indices[ptr++] = i00;
          indices[ptr++] = i01;
          indices[ptr++] = i10;
          indices[ptr++] = i01;
          indices[ptr++] = i11;
          indices[ptr++] = i10;
        }
      }
      this.indexCount = indices.length;

      this.bufPos = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos);
      gl.bufferData(gl.ARRAY_BUFFER, posArr, gl.STATIC_DRAW);

      this.bufNorm = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufNorm);
      gl.bufferData(gl.ARRAY_BUFFER, normArr, gl.STATIC_DRAW);

      this.bufMeta = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufMeta);
      gl.bufferData(gl.ARRAY_BUFFER, metaArr, gl.STATIC_DRAW);

      this.bufTectonic = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufTectonic);
      gl.bufferData(gl.ARRAY_BUFFER, tecArr, gl.STATIC_DRAW);

      this.bufColor = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufColor);
      gl.bufferData(gl.ARRAY_BUFFER, this.colorArr, gl.DYNAMIC_DRAW);

      this.bufIdx = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufIdx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    }

    _buildCityBlocks() {
      const gl = this.gl;
      this.cityVertexCount = 0;
      if (!window.EarthSim?.buildCityBlocksMesh || !this.provinces?.length) return;

      const mesh = window.EarthSim.buildCityBlocksMesh(
        this.provinces,
        (lat, lon) => this._sampleBaseElevNorm(lat, lon),
        lonToX,
        latToZ
      );
      this.cityVertexCount = mesh.vertexCount;

      const makeBuf = (arr) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
        return b;
      };
      this.bufCityLocalPos = makeBuf(mesh.localPos);
      this.bufCityCenters = makeBuf(mesh.centers);
      this.bufCityNormals = makeBuf(mesh.normals);
      this.bufCityColors = makeBuf(mesh.colors);
      this.bufCityTectonics = makeBuf(mesh.tectonics);
      this.bufCityInfos = makeBuf(mesh.cityInfos);
    }

    _buildBorderLines() {
      const gl = this.gl;
      this.borderStrips = [];
      const allRings = this.outline.borders || [
        this.outline.anatolia,
        this.outline.thrace,
        ...(this.outline.islands || [])
      ];

      for (const ring of allRings) {
        if (!ring || ring.length < 3) continue;
        const verts = [];
        for (let i = 0; i <= ring.length; i++) {
          const [lat, lon] = ring[i % ring.length];
          const x = lonToX(lon);
          const z = latToZ(lat);
          const y = Math.max(0.001, this._sampleBaseElevNorm(lat, lon));
          verts.push(x, y, z);
        }
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
        this.borderStrips.push({ buf, count: verts.length / 3 });
      }
    }

    _buildFaultLines() {
      const gl = this.gl;
      this.faultStrips = [];
      const faults = window.EarthSim?.FAULT_LINES || [];
      for (const fl of faults) {
        if (!fl.points || fl.points.length < 2) continue;
        const verts = [];
        for (let i = 0; i < fl.points.length - 1; i++) {
          const [lat1, lon1] = fl.points[i];
          const [lat2, lon2] = fl.points[i + 1];
          const segs = 6;
          for (let s = 0; s < segs; s++) {
            const t = s / segs;
            const lat = lat1 + (lat2 - lat1) * t;
            const lon = lon1 + (lon2 - lon1) * t;
            verts.push(lonToX(lon), Math.max(0.004, this._sampleBaseElevNorm(lat, lon)) + 0.006, latToZ(lat));
          }
        }
        const [latE, lonE] = fl.points[fl.points.length - 1];
        verts.push(lonToX(lonE), Math.max(0.004, this._sampleBaseElevNorm(latE, lonE)) + 0.006, latToZ(latE));

        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
        this.faultStrips.push({ buf, count: verts.length / 3, color: fl.color, name: fl.name });
      }
    }

    _respawnRainDrop(d, randomY = false) {
      const { bbox } = this.grid;
      if (this.rain.localized) {
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * 2.15;
        d.lat = this.rain.centerLat + Math.sin(ang) * rad * 0.85;
        d.lon = this.rain.centerLon + Math.cos(ang) * rad * 1.1;
      } else {
        d.lat = bbox.lat_min + Math.random() * (bbox.lat_max - bbox.lat_min);
        d.lon = bbox.lon_min + Math.random() * (bbox.lon_max - bbox.lon_min);
      }
      const surf = Math.max(0, this._sampleBaseElevNorm(d.lat, d.lon)) * this.exag;
      const top = surf + 1.05 + Math.random() * 0.95;
      d.y = randomY ? surf + Math.random() * (top - surf) : top;
      d.speed = 2.1 + Math.random() * 1.4;
      d.len = 0.09 + Math.random() * 0.08;
    }

    _initRainParticles() {
      this.rainDrops = [];
      this.rainSplashes = [];
      const count = 960;
      for (let i = 0; i < count; i++) {
        const d = {};
        this._respawnRainDrop(d, true);
        this.rainDrops.push(d);
      }
    }

    _buildWindFlowField() {
      const { bbox, rows, cols, mask, wind, wind_dir } = this.grid;
      const total = rows * cols;
      const u = new Float32Array(total);
      const v = new Float32Array(total);
      const dom = new Uint8Array(total);

      // 1. Kara ve göl hücrelerinden (u, v) rüzgar vektörlerini doldur
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (mask[r][c] > 0) {
            const ws = Math.max(0.5, wind[r][c]);
            const flowRad = (((wind_dir[r][c] + 180) % 360) * Math.PI) / 180;
            u[idx] = Math.sin(flowRad) * ws;
            v[idx] = Math.cos(flowRad) * ws;
            dom[idx] = 2; // 2 = kara/iç göl
          }
        }
      }

      // 2. Kıyı şeridinden denize doğru ~10 hücre yumuşak vektör yayılımı (rüzgar kıyıda aniden kesilmez)
      const uTmp = new Float32Array(total);
      const vTmp = new Float32Array(total);
      const dTmp = new Uint8Array(total);
      for (let pass = 0; pass < 10; pass++) {
        uTmp.set(u);
        vTmp.set(v);
        dTmp.set(dom);
        for (let r = 1; r < rows - 1; r++) {
          for (let c = 1; c < cols - 1; c++) {
            const idx = r * cols + c;
            if (dom[idx] > 0) continue;
            let su = 0, sv = 0, cnt = 0;
            const n1 = idx - cols, n2 = idx + cols, n3 = idx - 1, n4 = idx + 1;
            if (dom[n1] > 0) { su += u[n1]; sv += v[n1]; cnt++; }
            if (dom[n2] > 0) { su += u[n2]; sv += v[n2]; cnt++; }
            if (dom[n3] > 0) { su += u[n3]; sv += v[n3]; cnt++; }
            if (dom[n4] > 0) { su += u[n4]; sv += v[n4]; cnt++; }
            if (cnt > 0) {
              uTmp[idx] = (su / cnt) * 0.96;
              vTmp[idx] = (sv / cnt) * 0.96;
              dTmp[idx] = 1; // 1 = kıyı deniz koridoru
            }
          }
        }
        u.set(uTmp);
        v.set(vTmp);
        dom.set(dTmp);
      }

      // 3. Organik, keskin kırılmasız akış çizgileri için 3 geçişli yumuşatma
      for (let pass = 0; pass < 3; pass++) {
        uTmp.set(u);
        vTmp.set(v);
        for (let r = 1; r < rows - 1; r++) {
          for (let c = 1; c < cols - 1; c++) {
            const idx = r * cols + c;
            if (dom[idx] === 0) continue;
            let su = u[idx] * 2.0, sv = v[idx] * 2.0, wSum = 2.0;
            const nbrs = [idx - cols, idx + cols, idx - 1, idx + 1];
            for (let k = 0; k < 4; k++) {
              const ni = nbrs[k];
              if (dom[ni] > 0) {
                su += u[ni];
                sv += v[ni];
                wSum += 1.0;
              }
            }
            uTmp[idx] = su / wSum;
            vTmp[idx] = sv / wSum;
          }
        }
        u.set(uTmp);
        v.set(vTmp);
      }

      this.windU = u;
      this.windV = v;
      this.windDomain = dom;

      // 4. Türkiye karası ve kıyı koridoru için ağırlıklı başlangıç havuzu
      const spawns = [];
      const dLat = (bbox.lat_max - bbox.lat_min) / (rows - 1);
      const dLon = (bbox.lon_max - bbox.lon_min) / (cols - 1);
      for (let r = 2; r < rows - 2; r += 2) {
        for (let c = 2; c < cols - 2; c += 2) {
          const idx = r * cols + c;
          if (dom[idx] === 0) continue;
          const lat = bbox.lat_min + r * dLat;
          const lon = bbox.lon_min + c * dLon;
          const spd = Math.hypot(u[idx], v[idx]);
          const copies = dom[idx] === 2 ? (spd > 4.2 ? 3 : 2) : 1;
          for (let k = 0; k < copies; k++) {
            spawns.push(lat, lon);
          }
        }
      }
      this.windSpawnCoords = new Float32Array(spawns);
    }

    _sampleWindUV(lat, lon) {
      const { bbox, rows, cols } = this.grid;
      const rf = ((lat - bbox.lat_min) / (bbox.lat_max - bbox.lat_min)) * (rows - 1);
      const cf = ((lon - bbox.lon_min) / (bbox.lon_max - bbox.lon_min)) * (cols - 1);
      if (rf < 1 || rf >= rows - 2 || cf < 1 || cf >= cols - 2) {
        return { u: 0, v: 0, speed: 0, inDomain: false };
      }
      const r0 = Math.floor(rf), c0 = Math.floor(cf);
      const dr = rf - r0, dc = cf - c0;
      const i00 = r0 * cols + c0;
      const i01 = i00 + 1;
      const i10 = i00 + cols;
      const i11 = i10 + 1;

      if (this.windDomain[i00] === 0 && this.windDomain[i11] === 0) {
        return { u: 0, v: 0, speed: 0, inDomain: false };
      }
      const u =
        (1 - dr) * ((1 - dc) * this.windU[i00] + dc * this.windU[i01]) +
        dr * ((1 - dc) * this.windU[i10] + dc * this.windU[i11]);
      const v =
        (1 - dr) * ((1 - dc) * this.windV[i00] + dc * this.windV[i01]) +
        dr * ((1 - dc) * this.windV[i10] + dc * this.windV[i11]);
      return { u, v, speed: Math.hypot(u, v), inDomain: true };
    }

    _respawnWindParticle(p, prewarmRatio = 0) {
      const sc = this.windSpawnCoords;
      const pairCount = sc.length >> 1;
      const pick = Math.floor(Math.random() * pairCount) * 2;
      p.lat = sc[pick] + (Math.random() - 0.5) * 0.14;
      p.lon = sc[pick + 1] + (Math.random() - 0.5) * 0.18;
      p.smoothH = Math.max(0, this._sampleBaseElevNorm(p.lat, p.lon));
      p.age = 0;
      p.maxAge = 2.6 + Math.random() * 2.4;
      p.sampleAccum = 0;
      p.dying = false;
      const s0 = this._sampleWindUV(p.lat, p.lon);
      p.speed = s0.speed || 2.5;
      p.pts = [{ lat: p.lat, lon: p.lon, h: p.smoothH }];

      if (prewarmRatio > 0) {
        const steps = Math.floor(prewarmRatio * 36);
        for (let k = 0; k < steps; k++) {
          this._advanceWindParticle(p, 0.045, true);
          if (p.dying) break;
        }
      }
    }

    _advanceWindParticle(p, dt, isPrewarm = false) {
      p.age += dt;
      if (p.age >= p.maxAge) {
        if (!isPrewarm) this._respawnWindParticle(p, 0);
        return;
      }

      if (!p.dying) {
        const s1 = this._sampleWindUV(p.lat, p.lon);
        if (!s1.inDomain || s1.speed < 0.12) {
          p.dying = true;
        } else {
          // RK2 Orta Nokta İntegrasyonu — dağ sıraları ve kıyı eğrilerinde pürüzsüz bükülme
          const rate = 0.078 * (0.48 + Math.pow(s1.speed, 0.85) * 0.28);
          const dirU1 = s1.u / s1.speed;
          const dirV1 = s1.v / s1.speed;
          const midLat = p.lat + dirV1 * rate * dt * 0.5;
          const midLon = p.lon + (dirU1 * rate * dt * 0.5) / COS_CENTER;
          const s2 = this._sampleWindUV(midLat, midLon);
          const sp = s2.inDomain && s2.speed > 0.1 ? s2.speed : s1.speed;
          const dirU = s2.inDomain && s2.speed > 0.1 ? s2.u / s2.speed : dirU1;
          const dirV = s2.inDomain && s2.speed > 0.1 ? s2.v / s2.speed : dirV1;
          const rate2 = 0.078 * (0.48 + Math.pow(sp, 0.85) * 0.28);

          p.lat += dirV * rate2 * dt;
          p.lon += (dirU * rate2 * dt) / COS_CENTER;
          p.speed += (sp - p.speed) * 0.22;

          const rawH = Math.max(0, this._sampleBaseElevNorm(p.lat, p.lon));
          p.smoothH += (rawH - p.smoothH) * 0.28;

          p.sampleAccum += dt;
          if (p.sampleAccum >= 0.032) {
            p.sampleAccum = 0;
            p.pts.push({ lat: p.lat, lon: p.lon, h: p.smoothH });
            if (p.pts.length > 20) p.pts.shift();
          }
        }
      } else if (p.pts.length > 1) {
        p.sampleAccum += dt;
        if (p.sampleAccum >= 0.032) {
          p.sampleAccum = 0;
          p.pts.shift();
        }
      } else if (!isPrewarm) {
        this._respawnWindParticle(p, 0);
      }
    }

    _initWindParticles() {
      this._buildWindFlowField();
      this.particles = [];
      const totalParticles = 400;
      for (let i = 0; i < totalParticles; i++) {
        const p = {};
        this._respawnWindParticle(p, Math.random() * 0.85);
        this.particles.push(p);
      }
    }

    setLayer(layerKey) {
      if (!LAYER_PALETTES[layerKey] || !this.gl) return;
      this.activeLayer = layerKey;
      const pal = LAYER_PALETTES[layerKey];
      const { rows, cols, mask, precip, temp, slope } = this.grid;

      let source2D = this.grid.elev;
      if (layerKey === "slope") source2D = this.grid.slope;
      else if (layerKey === "temp") source2D = this.grid.temp;
      else if (layerKey === "precip") source2D = this.grid.precip;
      else if (layerKey === "wind") source2D = this.grid.wind;
      else if (layerKey === "ai_ges") source2D = this.aiGrids.ai_ges;
      else if (layerKey === "ai_res") source2D = this.aiGrids.ai_res;
      else if (layerKey === "ai_agri") source2D = this.aiGrids.ai_agri;
      else if (layerKey === "ai_risk") source2D = this.aiGrids.ai_risk;

      const flt = this.suitabilityFilter && this.suitabilityFilter.active ? this.suitabilityFilter : null;
      const fltGrid = flt ? this.aiGrids[flt.layerKey] || this.aiGrids.ai_ges : null;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (mask[r][c] === 0) {
            this.colorArr[idx * 3 + 0] = 0.05;
            this.colorArr[idx * 3 + 1] = 0.14;
            this.colorArr[idx * 3 + 2] = 0.26;
          } else {
            let rgb = lerpColor(pal.stops, source2D[r][c]);
            // Fiziki topoğrafya katmanında nemli orman kuşaklarına doğal yeşil, kurak havzalara step beji harmanla
            if (layerKey === "elev" && source2D[r][c] < 2100) {
              const lush = Math.max(0, Math.min(1, (precip[r][c] - 580) / 1100));
              const arid = Math.max(0, Math.min(1, (430 - precip[r][c]) / 180)) * (temp[r][c] > 9 ? 1 : 0.4);
              const forestTint = [0.16, 0.44, 0.24];
              const steppeTint = [0.80, 0.71, 0.50];
              rgb = [
                rgb[0] * (1 - lush * 0.38) + forestTint[0] * (lush * 0.38),
                rgb[1] * (1 - lush * 0.38) + forestTint[1] * (lush * 0.38),
                rgb[2] * (1 - lush * 0.38) + forestTint[2] * (lush * 0.38)
              ];
              rgb = [
                rgb[0] * (1 - arid * 0.32) + steppeTint[0] * (arid * 0.32),
                rgb[1] * (1 - arid * 0.32) + steppeTint[1] * (arid * 0.32),
                rgb[2] * (1 - arid * 0.32) + steppeTint[2] * (arid * 0.32)
              ];
            }

            // Çok kriterli saha filtresi (MCDA) aktifse koşulu sağlamayan hücreleri bazalt tonuna kıs
            if (flt && mask[r][c] === 1 && fltGrid) {
              const sc = fltGrid[r][c];
              const okScore = flt.direction === "lte" ? sc <= flt.threshold : sc >= flt.threshold;
              const okSlope = slope[r][c] <= flt.maxSlope;
              if (!okScore || !okSlope) {
                rgb = [
                  rgb[0] * 0.22 + 0.08,
                  rgb[1] * 0.22 + 0.10,
                  rgb[2] * 0.22 + 0.13
                ];
              }
            }

            this.colorArr[idx * 3 + 0] = rgb[0];
            this.colorArr[idx * 3 + 1] = rgb[1];
            this.colorArr[idx * 3 + 2] = rgb[2];
          }
        }
      }
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufColor);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.colorArr);

      if (this.callbacks.onLegendChange) {
        this.callbacks.onLegendChange(pal);
      }
    }

    setAiGrids(nextAiGrids) {
      this.aiGrids = nextAiGrids;
      this.setLayer(this.activeLayer);
    }

    setSuitabilityFilter(filterOrNull) {
      this.suitabilityFilter = filterOrNull && filterOrNull.active ? { ...filterOrNull } : null;
      this.setLayer(this.activeLayer);
    }

    setSunSeason(seasonNorm) {
      // -1: 21 Aralık Kış (alçak güney güneşi) · 0: Klasik kartografik · +1: 21 Haziran Yaz (yüksek güneş)
      this.sunSeason = Math.max(-1, Math.min(1, Number(seasonNorm) || 0));
      if (Math.abs(this.sunSeason) < 0.05) {
        this.sunDir[0] = -0.56;
        this.sunDir[1] = 0.68;
        this.sunDir[2] = -0.47;
        return;
      }
      const elevRad = ((46 + this.sunSeason * 24) * Math.PI) / 180; // 22° (Kış) .. 70° (Yaz)
      const azRad = ((-125 + this.sunSeason * 35) * Math.PI) / 180;
      const cosE = Math.cos(elevRad);
      this.sunDir[0] = Math.cos(azRad) * cosE;
      this.sunDir[1] = Math.sin(elevRad);
      this.sunDir[2] = Math.sin(azRad) * cosE;
    }

    setTransectPath(pointsOrNull) {
      if (!this.gl) return;
      const gl = this.gl;
      if (this.bufTransect) {
        gl.deleteBuffer(this.bufTransect);
        this.bufTransect = null;
        this.transectCount = 0;
      }
      if (!pointsOrNull || pointsOrNull.length < 2) return;
      const verts = new Float32Array(pointsOrNull.length * 3);
      for (let i = 0; i < pointsOrNull.length; i++) {
        const pt = pointsOrNull[i];
        verts[i * 3 + 0] = lonToX(pt.lon);
        verts[i * 3 + 1] = Math.max(0.008, this._sampleBaseElevNorm(pt.lat, pt.lon)) + 0.012;
        verts[i * 3 + 2] = latToZ(pt.lat);
      }
      this.bufTransect = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufTransect);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
      this.transectCount = pointsOrNull.length;
    }

    setExaggeration(val) {
      this.exag = val;
    }

    resetCamera() {
      this.cam.goalTarget = [0.0, 0.10, 0.06];
      this.cam.goalYaw = 0.0;
      this.cam.goalPitch = 0.92;
      this.cam.goalDist = 11.2;
    }

    flyTo(lat, lon, zoomDist = 5.5) {
      const x = lonToX(lon);
      const z = latToZ(lat);
      const y = Math.max(0, this._sampleBaseElevNorm(lat, lon)) * this.exag;
      this.cam.goalTarget = [x, y * 0.5, z];
      this.cam.goalDist = zoomDist;
      this.cam.goalPitch = 0.80;
    }

    setSelectedMarker(lat, lon, elev) {
      this.selectedMarker = { lat, lon, elev };
    }

    setCompareMarker(markerOrNull) {
      this.compareMarker = markerOrNull;
    }

    setShowCities(visible) {
      this.showCities = Boolean(visible);
    }

    setShowFaults(visible) {
      this.showFaults = Boolean(visible);
    }

    setRainConfig(opts = {}) {
      if (opts.active !== undefined) this.rain.active = Boolean(opts.active);
      if (opts.intensity !== undefined) this.rain.intensity = Math.max(0, Math.min(1, Number(opts.intensity)));
      if (opts.localized !== undefined) {
        this.rain.localized = Boolean(opts.localized);
        this.rain.radiusWorld = this.rain.localized ? 2.25 : 99.0;
      }
      if (opts.centerLat !== undefined && opts.centerLon !== undefined) {
        this.rain.centerLat = opts.centerLat;
        this.rain.centerLon = opts.centerLon;
      }
      if (this.rain.active) {
        for (let i = 0; i < Math.min(260, this.rainDrops.length); i++) {
          this._respawnRainDrop(this.rainDrops[i], true);
        }
      }
    }

    setQuakeClickMode(on, mag = null, depthKm = null) {
      this.quakeClickMode = Boolean(on);
      if (mag !== null) this.quakeMag = Math.max(4.0, Math.min(8.5, Number(mag)));
      if (depthKm !== null) this.quakeDepthKm = Math.max(5, Math.min(60, Number(depthKm)));
      this.canvas.style.cursor = this.quakeClickMode ? "crosshair" : "";
    }

    triggerEarthquake(lat, lon, mag = 7.2, depthKm = 12) {
      const m = Math.max(4.0, Math.min(8.5, Number(mag) || 7.2));
      const d = Math.max(5, Math.min(60, Number(depthKm) || 12));
      this.quakeMag = m;
      this.quakeDepthKm = d;
      const impact = window.EarthSim?.computeEarthquakeImpact
        ? window.EarthSim.computeEarthquakeImpact(lat, lon, m, d, this.provinces)
        : null;
      this.quake = {
        active: true,
        lat,
        lon,
        epiX: lonToX(lon),
        epiZ: latToZ(lat),
        mag: m,
        depthKm: d,
        elapsed: 0.0,
        duration: 10.5 + (m - 4.0) * 1.4,
        impact
      };
      if (this.callbacks.onQuakeTriggered) {
        this.callbacks.onQuakeTriggered(impact);
      }
      return impact;
    }

    stopEarthquake() {
      this.quake.active = false;
      this.quake.elapsed = 0;
    }

    setGeoTime(myVal) {
      this.geoTimeMy = Math.max(-65.0, Math.min(25.0, Number(myVal) || 0));
      if (this.callbacks.onGeoTimeUpdate) {
        this.callbacks.onGeoTimeUpdate(this.geoTimeMy, this.geoPlaying);
      }
    }

    setGeoPlayback(playing, speedMyPerSec = null) {
      this.geoPlaying = Boolean(playing);
      if (speedMyPerSec !== null) {
        this.geoSpeedMyPerSec = Math.max(0.5, Math.min(40, Number(speedMyPerSec) || 5.0));
      }
      if (this.geoPlaying && this.geoTimeMy >= 24.8) {
        this.geoTimeMy = -65.0;
      }
      if (this.callbacks.onGeoTimeUpdate) {
        this.callbacks.onGeoTimeUpdate(this.geoTimeMy, this.geoPlaying);
      }
    }

    resize() {
      const parent = this.canvas.parentElement;
      const w = (parent ? parent.clientWidth : this.canvas.clientWidth) || 800;
      const h = (parent ? parent.clientHeight : this.canvas.clientHeight) || 600;
      if (w < 10 || h < 10) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.overlay.width = Math.floor(w * dpr);
      this.overlay.height = Math.floor(h * dpr);
      this.dpr = dpr;
      this.cssWidth = w;
      this.cssHeight = h;
      if (this.gl) {
        this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      }
    }

    _raycastScreen(clientX, clientY) {
      if (!this.invVPMatrix) return null;
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return null;
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = 1 - ((clientY - rect.top) / rect.height) * 2;

      const pNear = unproject(nx, ny, -1, this.invVPMatrix);
      const pFar = unproject(nx, ny, 1, this.invVPMatrix);
      let dx = pFar[0] - pNear[0];
      let dy = pFar[1] - pNear[1];
      let dz = pFar[2] - pNear[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len; dy /= len; dz /= len;

      const maxH = 0.62 * this.exag;
      const minH = -0.04;
      if (Math.abs(dy) < 1e-5) return null;

      let tTop = (maxH - pNear[1]) / dy;
      let tBot = (minH - pNear[1]) / dy;
      let tStart = Math.max(0.1, Math.min(tTop, tBot));
      let tEnd = Math.min(45.0, Math.max(tTop, tBot));
      if (tEnd <= tStart) return null;

      const steps = 44;
      const dt = (tEnd - tStart) / steps;
      let prevT = tStart;
      for (let s = 1; s <= steps; s++) {
        const t = tStart + s * dt;
        const wx = pNear[0] + dx * t;
        const wy = pNear[1] + dy * t;
        const wz = pNear[2] + dz * t;
        const lat = zToLat(wz);
        const lon = xToLon(wx);
        const surfY = this._sampleBaseElevNorm(lat, lon) * this.exag;
        if (wy <= surfY) {
          let lo = prevT, hi = t;
          for (let b = 0; b < 8; b++) {
            const mid = 0.5 * (lo + hi);
            const my = pNear[1] + dy * mid;
            const mLat = zToLat(pNear[2] + dz * mid);
            const mLon = xToLon(pNear[0] + dx * mid);
            if (my <= this._sampleBaseElevNorm(mLat, mLon) * this.exag) hi = mid;
            else lo = mid;
          }
          const hitT = 0.5 * (lo + hi);
          return {
            lat: zToLat(pNear[2] + dz * hitT),
            lon: xToLon(pNear[0] + dx * hitT)
          };
        }
        prevT = t;
      }
      return null;
    }

    _bindEvents() {
      const pointers = new Map();
      let dragMode = "orbit";
      let movedDist = 0;
      let prevPinchDist = null;
      let prevPinchMid = null;
      let wasMultiTouch = false;

      this.canvas.style.touchAction = "none";
      this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

      this.canvas.addEventListener("pointerdown", (e) => {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button });
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch (_) {}

        if (pointers.size === 1) {
          movedDist = 0;
          wasMultiTouch = false;
          dragMode = e.button === 2 || e.shiftKey ? "pan" : "orbit";
        } else if (pointers.size === 2) {
          wasMultiTouch = true;
          const pts = [...pointers.values()];
          prevPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
          prevPinchMid = [(pts[0].x + pts[1].x) * 0.5, (pts[0].y + pts[1].y) * 0.5];
        }
      });

      this.canvas.addEventListener("pointermove", (e) => {
        if (pointers.has(e.pointerId)) {
          const prev = pointers.get(e.pointerId);
          const dx = e.clientX - prev.x;
          const dy = e.clientY - prev.y;
          prev.x = e.clientX;
          prev.y = e.clientY;
          movedDist += Math.hypot(dx, dy);

          if (pointers.size >= 2) {
            const pts = [...pointers.values()];
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
            const mid = [(pts[0].x + pts[1].x) * 0.5, (pts[0].y + pts[1].y) * 0.5];
            if (prevPinchDist) {
              const scale = prevPinchDist / dist;
              this.cam.goalDist = Math.max(2.8, Math.min(19.5, this.cam.goalDist * scale));
            }
            if (prevPinchMid) {
              const mdx = mid[0] - prevPinchMid[0];
              const mdy = mid[1] - prevPinchMid[1];
              const panScale = this.cam.dist * 0.0016;
              const cosY = Math.cos(this.cam.yaw);
              const sinY = Math.sin(this.cam.yaw);
              this.cam.goalTarget[0] = Math.max(-7.5, Math.min(7.5, this.cam.goalTarget[0] - mdx * cosY * panScale));
              this.cam.goalTarget[2] = Math.max(-3.6, Math.min(3.6, this.cam.goalTarget[2] - (mdy * cosY - mdx * sinY * 0.3) * panScale));
            }
            prevPinchDist = dist;
            prevPinchMid = mid;
            return;
          }

          if (dragMode === "orbit") {
            this.cam.goalYaw -= dx * 0.0055;
            this.cam.goalPitch = Math.max(0.30, Math.min(1.48, this.cam.goalPitch + dy * 0.0045));
          } else {
            const panScale = this.cam.dist * 0.0014;
            const cosY = Math.cos(this.cam.yaw);
            const sinY = Math.sin(this.cam.yaw);
            this.cam.goalTarget[0] = Math.max(-7.5, Math.min(7.5, this.cam.goalTarget[0] - dx * cosY * panScale));
            this.cam.goalTarget[2] = Math.max(-3.6, Math.min(3.6, this.cam.goalTarget[2] - (dy * cosY - dx * sinY * 0.3) * panScale));
          }
          return;
        }

        const hit = this._raycastScreen(e.clientX, e.clientY);
        if (hit && this.callbacks.onHover) {
          this.callbacks.onHover(hit.lat, hit.lon);
        }
      });

      const handlePointerEnd = (e) => {
        if (!pointers.has(e.pointerId)) return;
        const endedBtn = pointers.get(e.pointerId).button;
        pointers.delete(e.pointerId);
        if (pointers.size < 2) {
          prevPinchDist = null;
          prevPinchMid = null;
        }
        if (pointers.size === 0 && !wasMultiTouch && movedDist < 7 && (endedBtn === 0 || e.pointerType === "touch")) {
          const hit = this._raycastScreen(e.clientX, e.clientY);
          if (hit) {
            if (this.quakeClickMode) {
              this.triggerEarthquake(hit.lat, hit.lon, this.quakeMag, this.quakeDepthKm);
            } else if (this.callbacks.onClick) {
              this.callbacks.onClick(hit.lat, hit.lon);
            }
          }
        }
      };

      this.canvas.addEventListener("pointerup", handlePointerEnd);
      this.canvas.addEventListener("pointercancel", handlePointerEnd);

      this.canvas.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          const factor = e.deltaY > 0 ? 1.09 : 0.91;
          this.cam.goalDist = Math.max(2.8, Math.min(19.5, this.cam.goalDist * factor));
        },
        { passive: false }
      );

      window.addEventListener("resize", () => this.resize());
    }

    _drawOverlay(timeSec, dt) {
      const ctx = this.ctx2d;
      const w = this.overlay.width;
      const h = this.overlay.height;
      const dpr = this.dpr;
      ctx.clearRect(0, 0, w, h);
      if (!this.vpMatrix) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      const cw = this.cssWidth;
      const ch = this.cssHeight;

      if (this.showWind && Math.abs(this.geoTimeMy) < 5.0 && this.particles && this.particles.length) {
        const isWindFocus = this.activeLayer === "wind" || this.activeLayer === "ai_res";
        const activeCount = isWindFocus ? this.particles.length : 175;
        const lift = isWindFocus ? 0.034 : 0.026;
        const basePeakAlpha = isWindFocus ? 0.74 : 0.36;

        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        const strokeSmoothSlice = (pts, startIdx, endIdx) => {
          if (endIdx - startIdx < 1) return;
          ctx.beginPath();
          ctx.moveTo(pts[startIdx].x, pts[startIdx].y);
          if (endIdx - startIdx === 1) {
            ctx.lineTo(pts[endIdx].x, pts[endIdx].y);
          } else {
            for (let k = startIdx + 1; k < endIdx; k++) {
              const mx = (pts[k].x + pts[k + 1].x) * 0.5;
              const my = (pts[k].y + pts[k + 1].y) * 0.5;
              ctx.quadraticCurveTo(pts[k].x, pts[k].y, mx, my);
            }
            ctx.lineTo(pts[endIdx].x, pts[endIdx].y);
          }
          ctx.stroke();
        };

        for (let i = 0; i < activeCount; i++) {
          const p = this.particles[i];
          this._advanceWindParticle(p, dt, false);
          if (p.pts.length < 3) continue;

          // Tüm 3D dünya noktalarını kameranın güncel VP matrisiyle projekte et (döndürürken sıfır dağılma!)
          const proj = [];
          let valid = true;
          for (let k = 0; k < p.pts.length; k++) {
            const pt = p.pts[k];
            const scr = projectToScreen(
              lonToX(pt.lon),
              pt.h * this.exag + lift,
              latToZ(pt.lat),
              this.vpMatrix,
              cw,
              ch
            );
            if (!scr) {
              valid = false;
              break;
            }
            proj.push(scr);
          }
          // Mevcut anlık baş noktasını da pürüzsüz ekle
          if (valid && !p.dying) {
            const headScr = projectToScreen(
              lonToX(p.lon),
              p.smoothH * this.exag + lift,
              latToZ(p.lat),
              this.vpMatrix,
              cw,
              ch
            );
            if (headScr) proj.push(headScr);
          }
          if (!valid || proj.length < 3) continue;

          // Ekran dışı hızlı eleme
          const lastPt = proj[proj.length - 1];
          if (lastPt.x < -40 || lastPt.x > cw + 40 || lastPt.y < -40 || lastPt.y > ch + 40) continue;

          // Yumuşak doğuş / sönümleme eğrisi
          const fadeIn = Math.min(1, p.age / 0.55);
          const fadeOut = Math.min(1, (p.maxAge - p.age) / 0.75);
          const env = Math.max(0, Math.min(fadeIn, fadeOut));
          if (env < 0.03) continue;

          const spdNorm = Math.max(0, Math.min(1, (p.speed - 1.5) / 4.8));
          const peakAlpha = env * basePeakAlpha * (0.72 + spdNorm * 0.35);

          // Rüzgar hızına göre meteorolojik tonlama (Windy / nullschool estetiği)
          let rCol = 232, gCol = 244, bCol = 252;
          if (isWindFocus) {
            if (p.speed >= 4.8) {
              rCol = 254; gCol = 240; bCol = 152; // Güçlü rüzgar koridoru (sıcak altın-beyaz)
            } else if (p.speed >= 3.1) {
              rCol = 116; gCol = 238; bCol = 206; // Orta-yüksek akış (ferah nane-turkuaz)
            } else {
              rCol = 214; gCol = 234; bCol = 248; // Sakin esinti (ince sis beyazı)
            }
          }

          const n = proj.length - 1;
          const cut1 = Math.max(1, Math.floor(n * 0.42));
          const cut2 = Math.max(cut1, Math.floor(n * 0.76));

          // Kuyruk (ince & saydam) -> Gövde (orta) -> Baş (parlak ve tok)
          ctx.lineWidth = isWindFocus ? 0.85 : 0.65;
          ctx.strokeStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${(peakAlpha * 0.20).toFixed(3)})`;
          strokeSmoothSlice(proj, 0, cut1);

          ctx.lineWidth = isWindFocus ? 1.45 : 1.05;
          ctx.strokeStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${(peakAlpha * 0.56).toFixed(3)})`;
          strokeSmoothSlice(proj, Math.max(0, cut1 - 1), cut2);

          ctx.lineWidth = isWindFocus ? 2.05 : 1.45;
          ctx.strokeStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${peakAlpha.toFixed(3)})`;
          strokeSmoothSlice(proj, Math.max(0, cut2 - 1), n);

          if (isWindFocus && p.speed >= 3.6 && !p.dying) {
            ctx.fillStyle = `rgba(255, 255, 255, ${(peakAlpha * 0.92).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(lastPt.x, lastPt.y, 1.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // 2) AKTİF 3D YAĞMUR DAMLALARI, SIÇRAMA HALKALARI VE ŞİMŞEK
      if (this.rain.active && this.rain.intensity > 0.01 && this.rainDrops.length) {
        const dropCount = Math.floor(140 + this.rain.intensity * (this.rainDrops.length - 140));
        const speedMul = 0.72 + this.rain.intensity * 0.95;

        // Yerel fırtına hücresi bulut halesi
        if (this.rain.localized) {
          const cx = lonToX(this.rain.centerLon);
          const cz = latToZ(this.rain.centerLat);
          const cScr = projectToScreen(cx, 0.95, cz, this.vpMatrix, cw, ch);
          if (cScr) {
            const radPx = Math.max(60, Math.min(260, (1800 / Math.max(3, this.cam.dist)) * 0.78));
            const grad = ctx.createRadialGradient(cScr.x, cScr.y, radPx * 0.1, cScr.x, cScr.y, radPx);
            grad.addColorStop(0, `rgba(15, 23, 42, ${(0.42 * this.rain.intensity).toFixed(3)})`);
            grad.addColorStop(0.6, `rgba(30, 41, 59, ${(0.22 * this.rain.intensity).toFixed(3)})`);
            grad.addColorStop(1, "rgba(15, 23, 42, 0)");
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(cScr.x, cScr.y, radPx, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        ctx.lineCap = "round";
        ctx.lineWidth = 1.05 + this.rain.intensity * 0.65;
        ctx.strokeStyle = `rgba(186, 230, 253, ${(0.34 + this.rain.intensity * 0.44).toFixed(3)})`;
        ctx.beginPath();

        for (let i = 0; i < dropCount; i++) {
          const d = this.rainDrops[i];
          const wv = this._sampleWindUV(d.lat, d.lon);
          const driftLon = wv.inDomain ? wv.u * 0.018 * dt : -0.025 * dt;
          const driftLat = wv.inDomain ? wv.v * 0.014 * dt : -0.015 * dt;
          d.lon += driftLon;
          d.lat += driftLat;
          d.y -= d.speed * speedMul * dt;

          const surfY = Math.max(0, this._sampleBaseElevNorm(d.lat, d.lon)) * this.exag;
          if (d.y <= surfY) {
            if (this.rainSplashes.length < 130 && Math.random() < 0.35 + this.rain.intensity * 0.45) {
              this.rainSplashes.push({ lat: d.lat, lon: d.lon, y: surfY + 0.008, age: 0, maxAge: 0.28 + Math.random() * 0.14 });
            }
            this._respawnRainDrop(d, false);
            continue;
          }

          const wx = lonToX(d.lon);
          const wz = latToZ(d.lat);
          const slantX = (wv.inDomain ? wv.u : -1.5) * 0.014;
          const slantZ = -(wv.inDomain ? wv.v : -1.0) * 0.012;
          const pHead = projectToScreen(wx, d.y, wz, this.vpMatrix, cw, ch);
          const pTail = projectToScreen(wx - slantX, d.y + d.len * (0.75 + this.rain.intensity * 0.6), wz - slantZ, this.vpMatrix, cw, ch);
          if (!pHead || !pTail) continue;
          if (pHead.x < -20 || pHead.x > cw + 20 || pHead.y < -20 || pHead.y > ch + 20) continue;
          ctx.moveTo(pTail.x, pTail.y);
          ctx.lineTo(pHead.x, pHead.y);
        }
        ctx.stroke();

        // Yağmur damlası zemin sıçrama halkaları
        for (let i = this.rainSplashes.length - 1; i >= 0; i--) {
          const sp = this.rainSplashes[i];
          sp.age += dt;
          if (sp.age >= sp.maxAge) {
            this.rainSplashes.splice(i, 1);
            continue;
          }
          const t = sp.age / sp.maxAge;
          const scr = projectToScreen(lonToX(sp.lon), sp.y, latToZ(sp.lat), this.vpMatrix, cw, ch);
          if (!scr) continue;
          ctx.strokeStyle = `rgba(186, 230, 253, ${((1 - t) * 0.55).toFixed(3)})`;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.ellipse(scr.x, scr.y, 2 + t * 7.5, 1 + t * 3.8, 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Şiddetli fırtınada çatallı 3D şimşek
        if (this.lightningFlash > 0.14 && this.lightningBolt) {
          ctx.save();
          ctx.strokeStyle = `rgba(224, 242, 254, ${Math.min(1, this.lightningFlash * 1.15).toFixed(3)})`;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          let started = false;
          for (const seg of this.lightningBolt) {
            const p = projectToScreen(seg[0], seg[1], seg[2], this.vpMatrix, cw, ch);
            if (!p) continue;
            if (!started) { ctx.moveTo(p.x, p.y); started = true; }
            else ctx.lineTo(p.x, p.y);
          }
          ctx.stroke();
          ctx.restore();
        }
      }

      // 3) JEOLOJİK ZAMAN — TEKTONİK LEVHA HAREKET OKLARI VE DÖNEM ETİKETLERİ
      const isDeepGeo = Math.abs(this.geoTimeMy) > 0.7;
      if (isDeepGeo) {
        const evalDisp = window.EarthSim?.evaluateGeoDisplacement;
        const plates = [
          { label: "AVRASYA LEVHASI (Sabit)", lat: 41.75, lon: 34.8, vx: 0, vz: 0, w: [0, 0, 1], color: "#94a3b8" },
          { label: "← ANADOLU MİKROLEVHASI (~2.4 cm/yıl)", lat: 38.95, lon: 33.4, vx: -1.35, vz: 0.34, w: [1, 0, 0], color: "#fbbf24" },
          { label: "↑ ARAP LEVHASI (~1.8 cm/yıl)", lat: 36.85, lon: 40.3, vx: 0.12, vz: -1.15, w: [0, 1, 0], color: "#fb7185" },
          { label: "↑ AFRİKA LEVHASI", lat: 35.85, lon: 30.8, vx: 0.0, vz: -0.75, w: [0, 0, 0], color: "#60a5fa" }
        ];

        for (const pl of plates) {
          const d = evalDisp ? evalDisp(this.geoTimeMy, pl.w[0], pl.w[1], pl.w[2]) : { dx: 0, dz: 0 };
          const wx = lonToX(pl.lon) + d.dx;
          const wz = latToZ(pl.lat) + d.dz;
          const wy = 0.32;
          const p0 = projectToScreen(wx, wy, wz, this.vpMatrix, cw, ch);
          if (!p0) continue;

          if (Math.hypot(pl.vx, pl.vz) > 0.1) {
            const p1 = projectToScreen(wx + pl.vx * 0.78, wy, wz + pl.vz * 0.78, this.vpMatrix, cw, ch);
            if (p1) {
              ctx.strokeStyle = pl.color;
              ctx.lineWidth = 2.6;
              ctx.beginPath();
              ctx.moveTo(p0.x, p0.y);
              ctx.lineTo(p1.x, p1.y);
              ctx.stroke();

              const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
              ctx.fillStyle = pl.color;
              ctx.beginPath();
              ctx.moveTo(p1.x, p1.y);
              ctx.lineTo(p1.x - Math.cos(ang - 0.45) * 9, p1.y - Math.sin(ang - 0.45) * 9);
              ctx.lineTo(p1.x - Math.cos(ang + 0.45) * 9, p1.y - Math.sin(ang + 0.45) * 9);
              ctx.closePath();
              ctx.fill();
            }
          }

          ctx.font = "700 12px 'IBM Plex Sans', system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = "rgba(5, 12, 24, 0.92)";
          ctx.strokeText(pl.label, p0.x, p0.y - 10);
          ctx.fillStyle = pl.color;
          ctx.fillText(pl.label, p0.x, p0.y - 10);
        }

        if (this.geoTimeMy <= -20) {
          const tScr = projectToScreen(lonToX(33.5), 0.12, latToZ(38.2), this.vpMatrix, cw, ch);
          if (tScr) {
            ctx.font = "700 13px 'IBM Plex Mono', monospace";
            ctx.textAlign = "center";
            ctx.lineWidth = 3.5;
            ctx.strokeStyle = "rgba(5, 12, 24, 0.9)";
            ctx.strokeText("TETİS OKYANUSU", tScr.x, tScr.y + 24);
            ctx.fillStyle = "#7dd3fc";
            ctx.fillText("TETİS OKYANUSU", tScr.x, tScr.y + 24);
          }
        }
      }

      // 4) AKTİF FAY HATLARI (Kalın 2D-projekte çizgi + KAF/DAF etiketleri)
      if ((this.showFaults || this.quake.active) && Math.abs(this.geoTimeMy) < 2.0 && window.EarthSim?.FAULT_LINES) {
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (const fl of window.EarthSim.FAULT_LINES) {
          const pts = fl.points;
          if (!pts || pts.length < 2) continue;
          const [r, g, b, a] = fl.color;
          ctx.strokeStyle = `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${(a * 0.85).toFixed(2)})`;
          ctx.lineWidth = fl.id === "kaf" || fl.id === "daf" ? 2.4 : 1.7;
          ctx.setLineDash(fl.id === "hellenic_cyprus" ? [6, 5] : []);
          ctx.beginPath();
          let started = false;
          let midScr = null;
          const midIdx = Math.floor(pts.length * 0.5);
          for (let i = 0; i < pts.length; i++) {
            const [lat, lon] = pts[i];
            const wy = Math.max(0.008, this._sampleBaseElevNorm(lat, lon) * this.exag + 0.015);
            const scr = projectToScreen(lonToX(lon), wy, latToZ(lat), this.vpMatrix, cw, ch);
            if (!scr) { started = false; continue; }
            if (i === midIdx) midScr = scr;
            if (!started) { ctx.moveTo(scr.x, scr.y); started = true; }
            else ctx.lineTo(scr.x, scr.y);
          }
          ctx.stroke();
          if (midScr && (fl.id === "kaf" || fl.id === "daf")) {
            ctx.setLineDash([]);
            ctx.font = "700 11px 'IBM Plex Mono', monospace";
            ctx.textAlign = "center";
            ctx.lineWidth = 3;
            ctx.strokeStyle = "rgba(5, 12, 24, 0.9)";
            const shortLbl = fl.id === "kaf" ? "KAF" : "DAF";
            ctx.strokeText(shortLbl, midScr.x, midScr.y - 6);
            ctx.fillStyle = fl.id === "kaf" ? "#fda4af" : "#fdba74";
            ctx.fillText(shortLbl, midScr.x, midScr.y - 6);
          }
        }
        ctx.restore();
      }

      // 5) İL VE ZİRVE ETİKETLERİ (Modern Dönemde, 3D Şehir Bloklarının Üzerinde)
      if (this.showLabels && !isDeepGeo) {
        const majorPlates = new Set([34, 6, 35, 7, 1, 16, 42, 61, 53, 55, 25, 21, 63, 27, 17, 58, 38, 65, 48, 31, 36, 22, 57, 44]);
        const candidates = [];
        const cityLabelLift = this.showCities ? 0.185 : 0.022;

        for (const pv of this.provinces) {
          if (this.cam.dist > 7.8 && !majorPlates.has(pv.id)) continue;
          const wx = lonToX(pv.lon);
          const wz = latToZ(pv.lat);
          const wy = Math.max(0.01, this._sampleBaseElevNorm(pv.lat, pv.lon) * this.exag + cityLabelLift);
          const scr = projectToScreen(wx, wy, wz, this.vpMatrix, cw, ch);
          if (scr && scr.x > 30 && scr.x < cw - 30 && scr.y > 40 && scr.y < ch - 40) {
            candidates.push({ text: pv.name, x: scr.x, y: scr.y, priority: majorPlates.has(pv.id) ? 2 : 1, type: "city" });
          }
        }

        const peaks = [
          { text: "▲ Ağrı Dağı (5137m)", lat: 39.702, lon: 44.298 },
          { text: "▲ Kaçkarlar (3932m)", lat: 40.835, lon: 41.160 },
          { text: "▲ Erciyes (3917m)", lat: 38.532, lon: 35.447 },
          { text: "▲ Cilo (4135m)", lat: 37.485, lon: 44.000 }
        ];
        for (const pk of peaks) {
          const wx = lonToX(pk.lon);
          const wz = latToZ(pk.lat);
          const wy = Math.max(0.02, this._sampleBaseElevNorm(pk.lat, pk.lon) * this.exag + 0.032);
          const scr = projectToScreen(wx, wy, wz, this.vpMatrix, cw, ch);
          if (scr && scr.x > 30 && scr.x < cw - 30 && scr.y > 40 && scr.y < ch - 40) {
            candidates.push({ text: pk.text, x: scr.x, y: scr.y, priority: 3, type: "peak" });
          }
        }

        candidates.sort((a, b) => b.priority - a.priority);
        const placed = [];
        ctx.font = "600 12px 'IBM Plex Sans', system-ui, sans-serif";
        ctx.textAlign = "center";

        for (const lb of candidates) {
          const bw = lb.text.length * 6.2 + 12;
          const bh = 17;
          let overlap = false;
          for (const pl of placed) {
            if (Math.abs(lb.x - pl.x) < (bw + pl.w) * 0.5 && Math.abs(lb.y - pl.y) < (bh + pl.h) * 0.55) {
              overlap = true;
              break;
            }
          }
          if (overlap) continue;
          placed.push({ x: lb.x, y: lb.y, w: bw, h: bh });

          if (lb.type === "city" && !this.showCities) {
            ctx.fillStyle = "#f8fafc";
            ctx.beginPath();
            ctx.arc(lb.x, lb.y, 2.3, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.lineWidth = 3;
          ctx.strokeStyle = "rgba(5, 12, 24, 0.88)";
          ctx.strokeText(lb.text, lb.x, lb.y - 5);
          ctx.fillStyle = lb.type === "peak" ? "#fde68a" : "#f1f5f9";
          ctx.fillText(lb.text, lb.x, lb.y - 5);
        }
      }

      // 6) AKTİF DEPREM MERKEZ ÜSSÜ VE 3D-PROJEKTE P/S ŞOK DALGASI HALKALARI
      if (this.quake.active) {
        const magNorm = Math.max(0.08, Math.min(1, (this.quake.mag - 4.0) / 4.5));
        const pRad = this.quake.elapsed * 1.65;
        const sRad = this.quake.elapsed * 0.92;
        const fade = Math.max(0, 1 - this.quake.elapsed / this.quake.duration);

        const drawWorldRing = (radWorld, strokeStyle, lineW, dashed) => {
          if (radWorld < 0.04 || radWorld > 11.5) return;
          ctx.save();
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lineW;
          if (dashed) ctx.setLineDash([6, 5]);
          ctx.beginPath();
          const segs = 64;
          let started = false;
          for (let i = 0; i <= segs; i++) {
            const ang = (i / segs) * Math.PI * 2;
            const rx = this.quake.epiX + Math.cos(ang) * radWorld;
            const rz = this.quake.epiZ + Math.sin(ang) * radWorld;
            const rLat = zToLat(rz);
            const rLon = xToLon(rx);
            const ry = Math.max(0.015, this._sampleBaseElevNorm(rLat, rLon) * this.exag + 0.028);
            const p = projectToScreen(rx, ry, rz, this.vpMatrix, cw, ch);
            if (!p) { started = false; continue; }
            if (!started) { ctx.moveTo(p.x, p.y); started = true; }
            else ctx.lineTo(p.x, p.y);
          }
          ctx.stroke();
          ctx.restore();
        };

        drawWorldRing(pRad, `rgba(96, 165, 250, ${(0.72 * fade).toFixed(3)})`, 2.0, true);
        drawWorldRing(sRad, `rgba(251, 113, 133, ${(0.92 * fade).toFixed(3)})`, 2.8 + magNorm * 1.8, false);
        if (sRad > 0.35) {
          drawWorldRing(sRad - 0.24, `rgba(251, 191, 36, ${(0.55 * fade).toFixed(3)})`, 1.8, false);
        }

        const wy = Math.max(0.02, this._sampleBaseElevNorm(this.quake.lat, this.quake.lon) * this.exag + 0.06);
        const qScr = projectToScreen(this.quake.epiX, wy, this.quake.epiZ, this.vpMatrix, cw, ch);
        if (qScr) {
          const pulseR = 10 + (Math.sin(timeSec * 11.0) * 0.5 + 0.5) * 14;
          ctx.strokeStyle = "#fb7185";
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(qScr.x, qScr.y, pulseR, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = "#e11d48";
          ctx.beginPath();
          ctx.arc(qScr.x, qScr.y, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.6;
          ctx.stroke();

          const pKm = Math.round(pRad * 111);
          const sKm = Math.round(sRad * 111);
          const txt = `Mw ${this.quake.mag.toFixed(1)} · P: ${pKm} km · S: ${sKm} km`;
          ctx.font = "700 12px 'IBM Plex Mono', monospace";
          ctx.textAlign = "center";
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = "rgba(5, 12, 24, 0.94)";
          ctx.strokeText(txt, qScr.x, qScr.y - 16);
          ctx.fillStyle = "#fda4af";
          ctx.fillText(txt, qScr.x, qScr.y - 16);
        }
      }

      const drawBeacon = (marker, mainCol, labelTxt) => {
        if (!marker || isDeepGeo) return;
        const wx = lonToX(marker.lon);
        const wz = latToZ(marker.lat);
        const wyBase = Math.max(0.0, this._sampleBaseElevNorm(marker.lat, marker.lon) * this.exag);
        const wyTop = wyBase + 0.34;

        const pBase = projectToScreen(wx, wyBase, wz, this.vpMatrix, cw, ch);
        const pTop = projectToScreen(wx, wyTop, wz, this.vpMatrix, cw, ch);
        if (!pBase || !pTop) return;

        const pulse = 8 + Math.sin(timeSec * 4.5) * 4;
        ctx.strokeStyle = mainCol;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pBase.x, pBase.y, pulse, 0, Math.PI * 2);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(pBase.x, pBase.y);
        ctx.lineTo(pTop.x, pTop.y);
        ctx.strokeStyle = mainCol;
        ctx.lineWidth = 2.4;
        ctx.stroke();

        ctx.fillStyle = mainCol;
        ctx.beginPath();
        ctx.arc(pTop.x, pTop.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.6;
        ctx.stroke();

        if (labelTxt) {
          ctx.font = "700 12px 'IBM Plex Sans', system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.strokeStyle = "rgba(5,12,24,0.9)";
          ctx.lineWidth = 3.2;
          ctx.strokeText(labelTxt, pTop.x, pTop.y - 10);
          ctx.fillStyle = "#ffffff";
          ctx.fillText(labelTxt, pTop.x, pTop.y - 10);
        }
      };

      drawBeacon(this.selectedMarker, "#38bdf8", "1. Nokta");
      drawBeacon(this.compareMarker, "#f59e0b", "2. Nokta");

      ctx.restore();
    }

    _animate(now) {
      requestAnimationFrame(this._animate);
      const dt = Math.min(0.05, Math.max(0.004, (now - (this._lastFrameTime || now)) * 0.001));
      this._lastFrameTime = now;
      if (this.paused || this.tabHidden || !this.gl) return;

      const timeSec = (now - this._startTime) * 0.001;

      // 1) Yağmur zemin doygunluğu ve fırtına şimşek güncellemesi
      if (this.rain.active && this.rain.intensity > 0.01) {
        this.rain.accum = Math.min(1.0, this.rain.accum + dt * (0.14 + this.rain.intensity * 0.34));
        if (this.rain.intensity >= 0.68 && !this.prefersReduced) {
          this._nextLightningCooldown -= dt;
          if (this._nextLightningCooldown <= 0) {
            this.lightningFlash = 0.85 + Math.random() * 0.2;
            this._nextLightningCooldown = 2.2 + Math.random() * (4.6 - this.rain.intensity * 2.2);
            const bLat = this.rain.localized
              ? this.rain.centerLat + (Math.random() - 0.5) * 1.4
              : 37.0 + Math.random() * 4.2;
            const bLon = this.rain.localized
              ? this.rain.centerLon + (Math.random() - 0.5) * 1.8
              : 27.5 + Math.random() * 14.0;
            const bx = lonToX(bLon);
            const bz = latToZ(bLat);
            const surfY = Math.max(0, this._sampleBaseElevNorm(bLat, bLon)) * this.exag;
            const topY = surfY + 1.45;
            const bolt = [];
            for (let s = 0; s <= 7; s++) {
              const frac = s / 7;
              const jit = s === 0 || s === 7 ? 0 : (Math.random() - 0.5) * 0.22;
              bolt.push([bx + jit, topY * (1 - frac) + surfY * frac, bz + jit * 0.7]);
            }
            this.lightningBolt = bolt;
          }
        }
      } else {
        this.rain.accum = Math.max(0.0, this.rain.accum - dt * 0.14);
      }
      if (this.lightningFlash > 0) {
        this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.4);
      }

      // 2) Deprem dalgası zamanlayıcı ve sönümlü kamera sarsıntısı
      let shakeX = 0, shakeY = 0;
      if (this.quake.active) {
        this.quake.elapsed += dt;
        if (this.quake.elapsed >= this.quake.duration) {
          this.quake.active = false;
        } else if (!this.prefersReduced) {
          const magNorm = Math.max(0.05, Math.min(1, (this.quake.mag - 4.0) / 4.5));
          const env = Math.exp(-this.quake.elapsed * 0.95) * magNorm * magNorm;
          const amp = 0.085 * env;
          shakeX = Math.sin(timeSec * 52.0) * amp;
          shakeY = Math.cos(timeSec * 61.0) * amp * 0.75;
        }
      }

      // 3) Hızlandırılmış Jeolojik Zaman (Orojenez & Kıta Kayması)
      if (this.geoPlaying) {
        this.geoTimeMy += this.geoSpeedMyPerSec * dt;
        if (this.geoTimeMy >= 25.0) {
          this.geoTimeMy = 25.0;
          this.geoPlaying = false;
        }
        if (!this._lastGeoEmit || now - this._lastGeoEmit > 75 || !this.geoPlaying) {
          this._lastGeoEmit = now;
          if (this.callbacks.onGeoTimeUpdate) {
            this.callbacks.onGeoTimeUpdate(this.geoTimeMy, this.geoPlaying);
          }
        }
      }

      const lerp = 0.14;
      this.cam.yaw += (this.cam.goalYaw - this.cam.yaw) * lerp;
      this.cam.pitch += (this.cam.goalPitch - this.cam.pitch) * lerp;
      this.cam.dist += (this.cam.goalDist - this.cam.dist) * lerp;
      for (let i = 0; i < 3; i++) {
        this.cam.target[i] += (this.cam.goalTarget[i] - this.cam.target[i]) * lerp;
      }

      const cosP = Math.cos(this.cam.pitch);
      const eye = [
        this.cam.target[0] + Math.sin(this.cam.yaw) * cosP * this.cam.dist + shakeX,
        this.cam.target[1] + Math.sin(this.cam.pitch) * this.cam.dist + shakeY,
        this.cam.target[2] + Math.cos(this.cam.yaw) * cosP * this.cam.dist
      ];
      const lookTarget = [this.cam.target[0] + shakeX * 0.4, this.cam.target[1] + shakeY * 0.4, this.cam.target[2]];

      const aspect = (this.canvas.width || 1) / (this.canvas.height || 1);
      const proj = mat4Perspective((39 * Math.PI) / 180, aspect, 0.25, 65.0);
      const view = mat4LookAt(eye, lookTarget, [0, 1, 0]);
      this.vpMatrix = mat4Mul(proj, view);
      this.invVPMatrix = mat4Invert(this.vpMatrix);

      const gl = this.gl;
      const lt = this.locTerrain;
      const lc = this.locCity;
      const ll = this.locLine;

      const rainActiveVal = this.rain.active ? this.rain.intensity : 0.0;
      const rainCenterX = lonToX(this.rain.centerLon);
      const rainCenterZ = latToZ(this.rain.centerLat);
      const quakeAct = this.quake.active ? 1.0 : 0.0;

      const stormSkyDim = 1.0 - rainActiveVal * 0.32;
      const flashSky = this.lightningFlash * 0.09;
      gl.clearColor(
        0.025 * stormSkyDim + flashSky,
        0.06 * stormSkyDim + flashSky * 1.1,
        0.12 * stormSkyDim + flashSky * 1.4,
        1.0
      );
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      const bindAttr = (buf, loc, size) => {
        if (loc < 0 || !buf) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      };
      const disableAttrs = (locs) => {
        for (const loc of locs) {
          if (loc >= 0) gl.disableVertexAttribArray(loc);
        }
      };

      // PASS 1: 3D ARAZİ TOPOĞRAFYASI
      gl.useProgram(this.progTerrain);
      gl.uniformMatrix4fv(lt.uVP, false, this.vpMatrix);
      gl.uniform1f(lt.uExag, this.exag);
      gl.uniform3fv(lt.uEye, eye);
      gl.uniform3fv(lt.uSunDir, this.sunDir);
      gl.uniform1f(lt.uTime, timeSec);
      gl.uniform1f(lt.uIsNaturalElev, this.activeLayer === "elev" ? 1.0 : 0.0);
      gl.uniform1f(lt.uGeoTime, this.geoTimeMy);
      gl.uniform4f(lt.uRain, rainActiveVal, this.rain.accum, rainCenterX, rainCenterZ);
      gl.uniform1f(lt.uRainRadius, this.rain.radiusWorld);
      gl.uniform1f(lt.uLightning, this.lightningFlash);
      gl.uniform4f(lt.uQuake, this.quake.epiX, this.quake.epiZ, this.quake.mag, this.quake.elapsed);
      gl.uniform1f(lt.uQuakeActive, quakeAct);

      bindAttr(this.bufPos, lt.aPos, 3);
      bindAttr(this.bufNorm, lt.aNormal, 3);
      bindAttr(this.bufColor, lt.aColor, 3);
      bindAttr(this.bufMeta, lt.aMeta, 4);
      bindAttr(this.bufTectonic, lt.aTectonic, 4);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufIdx);
      gl.drawElements(gl.TRIANGLES, this.indexCount, this.indexType || gl.UNSIGNED_SHORT, 0);
      disableAttrs([lt.aPos, lt.aNormal, lt.aColor, lt.aMeta, lt.aTectonic]);

      // PASS 2: 81 İL MERKEZİ 3D ŞEHİR BLOKLARI
      if (this.showCities && this.cityVertexCount > 0 && Math.abs(this.geoTimeMy) < 6.4) {
        gl.useProgram(this.progCity);
        gl.uniformMatrix4fv(lc.uVP, false, this.vpMatrix);
        gl.uniform1f(lc.uExag, this.exag);
        gl.uniform3fv(lc.uEye, eye);
        gl.uniform3fv(lc.uSunDir, this.sunDir);
        gl.uniform1f(lc.uTime, timeSec);
        gl.uniform1f(lc.uGeoTime, this.geoTimeMy);
        gl.uniform4f(lc.uRain, rainActiveVal, this.rain.accum, rainCenterX, rainCenterZ);
        gl.uniform1f(lc.uRainRadius, this.rain.radiusWorld);
        gl.uniform1f(lc.uLightning, this.lightningFlash);
        gl.uniform4f(lc.uQuake, this.quake.epiX, this.quake.epiZ, this.quake.mag, this.quake.elapsed);
        gl.uniform1f(lc.uQuakeActive, quakeAct);

        bindAttr(this.bufCityLocalPos, lc.aLocalPos, 3);
        bindAttr(this.bufCityCenters, lc.aCenter, 3);
        bindAttr(this.bufCityNormals, lc.aNormal, 3);
        bindAttr(this.bufCityColors, lc.aColor, 3);
        bindAttr(this.bufCityTectonics, lc.aTectonic, 4);
        bindAttr(this.bufCityInfos, lc.aCityInfo, 4);

        gl.drawArrays(gl.TRIANGLES, 0, this.cityVertexCount);
        disableAttrs([lc.aLocalPos, lc.aCenter, lc.aNormal, lc.aColor, lc.aTectonic, lc.aCityInfo]);
      }

      // PASS 3: SINIRLAR, AKTİF FAY HATLARI VE 3D KESİT ÇİZGİSİ
      gl.useProgram(this.progLine);
      gl.uniformMatrix4fv(ll.uVP, false, this.vpMatrix);
      gl.uniform1f(ll.uExag, this.exag);

      gl.enableVertexAttribArray(ll.aLinePos);
      const borderAlpha = Math.max(0, 1 - Math.abs(this.geoTimeMy) / 0.9) * 0.46;
      if (borderAlpha > 0.02) {
        gl.uniform4f(ll.uLineColor, 0.85, 0.94, 1.0, borderAlpha);
        for (const strip of this.borderStrips) {
          gl.bindBuffer(gl.ARRAY_BUFFER, strip.buf);
          gl.vertexAttribPointer(ll.aLinePos, 3, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.LINE_STRIP, 0, strip.count);
        }
      }

      // Aktif Türkiye Fay Hatları (KAF · DAF · Ege Grabenleri · Helenik-Kıbrıs Yayı)
      if ((this.showFaults || this.quake.active) && Math.abs(this.geoTimeMy) < 2.0 && this.faultStrips?.length) {
        const pulseA = this.quake.active ? 0.78 + 0.22 * Math.sin(timeSec * 8.0) : 1.0;
        for (const fs of this.faultStrips) {
          gl.uniform4f(ll.uLineColor, fs.color[0], fs.color[1], fs.color[2], fs.color[3] * pulseA);
          gl.bindBuffer(gl.ARRAY_BUFFER, fs.buf);
          gl.vertexAttribPointer(ll.aLinePos, 3, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.LINE_STRIP, 0, fs.count);
        }
      }

      // Kıyaslama modunda iki nokta arası 3D topoğrafik kesit hattı
      if (this.bufTransect && this.transectCount >= 2 && Math.abs(this.geoTimeMy) < 0.7) {
        gl.uniform4f(ll.uLineColor, 0.98, 0.75, 0.14, 0.95);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.bufTransect);
        gl.vertexAttribPointer(ll.aLinePos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.LINE_STRIP, 0, this.transectCount);
      }
      gl.disableVertexAttribArray(ll.aLinePos);

      this._drawOverlay(timeSec, dt);
    }
  }

  window.TurkeyTerrain3D = TurkeyTerrain3D;
})();
