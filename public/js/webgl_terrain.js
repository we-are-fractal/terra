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
    if (!Number.isFinite(cw) || cw <= 0.0004) return null;
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    if (!Number.isFinite(ndcX) || !Number.isFinite(ndcY) || Math.abs(ndcX) > 4.0 || Math.abs(ndcY) > 4.0) {
      return null;
    }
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
      css: "linear-gradient(90deg, #1d4ed8, #0ea5e9, #10b981, #eab308, #f97316, #dc2626, #991b1b)",
      ticks: ["2°", "7°", "12°", "16°", "21°+"],
      stops: [
        [2, [0.16, 0.36, 0.82]],
        [6.5, [0.09, 0.62, 0.88]],
        [10.5, [0.16, 0.72, 0.56]],
        [14.0, [0.92, 0.76, 0.16]],
        [17.5, [0.96, 0.48, 0.12]],
        [20.5, [0.86, 0.18, 0.18]],
        [23.5, [0.58, 0.06, 0.14]]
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

  // Vertex Shader: Deniz, Göl, Eğim, Rakım + Levha Tektoniği + Gerçekçi Sonlu-Fay Sismik Mikro-Titreşim
  const VERT_SRC = `
    attribute vec3 aPos;
    attribute vec3 aNormal;
    attribute vec3 aColor;
    attribute vec4 aMeta;     // x: isSea (0/1), y: isLake (0/1), z: elev_m, w: slope_deg
    attribute vec4 aTectonic; // x: wAnatolia, y: wArabia, z: wEurasia, w: orogenyWeight
    attribute vec4 aSeismic;  // x: mmi (0..10.6), y: tS_sec, z: vs30_norm (0..1), w: liqScore (0..1)

    uniform mat4 uVP;
    uniform float uExag;
    uniform float uTime;
    uniform float uGeoTime;     // -65.0 .. +25.0 Milyon Yıl (0 = Günümüz)
    uniform vec4 uQuake;        // x: elapsedSec, y: mag, z: ruptureDurSec, w: hasEvent (0/1)
    uniform vec4 uQuakeOpts;    // x: showShakeMap, y: showSiteVs30, z: isPlaying, w: reserved

    varying vec3 vNormal;
    varying vec3 vColor;
    varying vec4 vMeta;
    varying vec3 vWorldPos;
    varying float vPaleoElev;
    varying vec4 vSeismic;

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
      float upliftScale = mix(1.0, 0.14 + 0.20 * (1.0 - aTectonic.w), pow(max(pastNorm, 0.0001), 0.72));
      upliftScale += futureNorm * (0.28 * aTectonic.w + 0.22 * aTectonic.y);

      float tethysDropM = smoothstep(8.0, 58.0, -t) * (860.0 * (0.52 + 0.48 * aTectonic.w));
      float paleoElevM = isSea > 0.5 ? aMeta.z : (aMeta.z * upliftScale - tethysDropM);

      float y = -0.008;
      if (isSea <= 0.5 && paleoElevM > 0.0) {
        y = (paleoElevM / 1000.0) * 0.088 * uExag;
      }

      vec3 wp = vec3(aPos.x + dx, y, aPos.z + dz);

      // 3) Fiziksel Ölçekli S-Dalgası & Yüzey Dalgası Mikro-Titreşimi (Jöle dalga yerine gerçekçi sismik titreme)
      if (uQuake.w > 0.5 && uQuakeOpts.z > 0.5 && isSea <= 0.5 && aSeismic.x > 4.2) {
        float dtS = uQuake.x - aSeismic.y;
        if (dtS > -0.5 && dtS < 85.0) {
          float softSoil = 1.0 - aSeismic.z;
          float codaDecay = 6.5 + uQuake.z * 0.42 + softSoil * 12.0;
          float env = smoothstep(-0.4, 1.6, dtS) * exp(-max(0.0, dtS) / codaDecay);
          float sev = smoothstep(4.2, 9.6, aSeismic.x);
          float amp = env * sev * (0.0022 + 0.0068 * sev) * (0.85 + softSoil * 0.45);
          // Yatay makaslama (S-dalgası baskın) + çok hafif düşey Rayleigh dalgalanması
          float ph = aPos.x * 18.0 + aPos.z * 16.0;
          wp.x += sin(uTime * 21.0 + ph) * amp * 0.95;
          wp.z += cos(uTime * 19.0 - ph * 0.85) * amp * 0.95;
          wp.y += sin(dtS * 4.5 - ph * 0.35) * amp * 0.55;
        }
      }

      float normScale = uExag * max(0.25, upliftScale);
      vec3 n = normalize(vec3(aNormal.x * normScale, aNormal.y, aNormal.z * normScale));
      vNormal = n;
      vColor = aColor;
      vMeta = aMeta;
      vWorldPos = wp;
      vPaleoElev = paleoElevM;
      vSeismic = aSeismic;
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
    varying vec4 vSeismic;

    uniform vec3 uEye;
    uniform vec3 uSunDir;
    uniform float uTime;
    uniform float uIsNaturalElev;
    uniform float uGeoTime;
    uniform vec4 uRain;         // x: intensity(0..1), y: accum(0..1), zw: stormCenterXZ
    uniform float uRainRadius;  // >50 = tüm Türkiye, aksi halde yerel fırtına yarıçapı
    uniform float uLightning;   // 0..1 şimşek parlaması
    uniform vec4 uQuake;        // x: elapsedSec, y: mag, z: ruptureDurSec, w: hasEvent
    uniform vec4 uQuakeOpts;    // x: showShakeMap, y: showSiteVs30, z: isPlaying, w: reserved
    uniform sampler2D uSatTex;      // Yakınlaşılan şehrin canlı 1024x1024 ArcGIS uydu + OSM yol dokusu (TEXTURE0)
    uniform vec4 uSatBounds;        // x: lonW, y: lonE, z: latS, w: latN
    uniform float uSatAlpha;        // 0..0.96 yakınlaştırma uydu harmanlama ağırlığı
    uniform sampler2D uSatWideTex;  // Geniş ufuk (~30km x 30km) 1024x1024 uydu arka planı (TEXTURE1)
    uniform vec4 uSatWideBounds;    // x: lonW, y: lonE, z: latS, w: latN
    uniform float uSatWideAlpha;    // 0..0.95 geniş uydu harmanlama ağırlığı
    uniform vec4 uAtmos;            // x: daylight (0.14..1.0), y: seasonMonth (1..12), z: drought (0..1), w: twilight (0..1)
    uniform vec4 uTsunami;          // xy: seaSrcXZ, z: radiusWorld, w: alpha (0..1)
    uniform vec4 uFire;             // xy: fireXZ, z: radiusWorld, w: intensity (0..1)

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    // Çift katmanlı canlı uydu görüntüsü (30km geniş ufuk + 3.8km ultra-HD şehir çekirdeği)
    vec4 sampleCitySatellite(vec2 worldXZ) {
      if (abs(uGeoTime) > 0.45) return vec4(0.0);
      if (uSatAlpha <= 0.01 && uSatWideAlpha <= 0.01) return vec4(0.0);
      float lon = worldXZ.x / 0.77769 + 35.25;
      float lat = 38.95 - worldXZ.y;
      vec3 col = vec3(0.0);
      float alpha = 0.0;

      if (uSatWideAlpha > 0.01) {
        float uw = (lon - uSatWideBounds.x) / max(0.001, uSatWideBounds.y - uSatWideBounds.x);
        float vw = (uSatWideBounds.w - lat) / max(0.001, uSatWideBounds.w - uSatWideBounds.z);
        if (uw > 0.005 && uw < 0.995 && vw > 0.005 && vw < 0.995) {
          float radW = length(vec2(uw - 0.5, vw - 0.5) * 2.0);
          float fW = (1.0 - smoothstep(0.68, 0.99, radW)) * uSatWideAlpha;
          if (fW > 0.005) {
            col = texture2D(uSatWideTex, vec2(uw, vw)).rgb;
            alpha = fW;
          }
        }
      }

      if (uSatAlpha > 0.01) {
        float u = (lon - uSatBounds.x) / max(0.001, uSatBounds.y - uSatBounds.x);
        float v = (uSatBounds.w - lat) / max(0.001, uSatBounds.w - uSatBounds.z);
        if (u > 0.005 && u < 0.995 && v > 0.005 && v < 0.995) {
          float rad = length(vec2(u - 0.5, v - 0.5) * 2.0);
          float fInner = (1.0 - smoothstep(0.72, 0.98, rad)) * uSatAlpha;
          if (fInner > 0.005) {
            vec3 hiRgb = texture2D(uSatTex, vec2(u, v)).rgb;
            float blendHi = alpha > 0.01 ? clamp(fInner / max(alpha, fInner), 0.0, 1.0) : 1.0;
            col = mix(col, hiRgb, blendHi);
            alpha = max(alpha, fInner);
          }
        }
      }

      return vec4(col, alpha);
    }

    // Resmi USGS / AFAD ShakeMap MMI Renk Paleti
    vec3 shakeMapColor(float mmi) {
      vec3 c4 = vec3(0.42, 0.82, 0.90); // IV: serin turkuaz
      vec3 c5 = vec3(0.38, 0.84, 0.56); // V: yumuşak yeşil
      vec3 c6 = vec3(0.95, 0.88, 0.26); // VI: sarı
      vec3 c7 = vec3(0.96, 0.60, 0.14); // VII: kehribar-turuncu
      vec3 c8 = vec3(0.92, 0.28, 0.14); // VIII: koyu turuncu-kırmızı
      vec3 c9 = vec3(0.76, 0.08, 0.14); // IX: kızıl
      vec3 c10 = vec3(0.46, 0.03, 0.12);// X+: bordo
      if (mmi < 5.0) return mix(c4, c5, clamp(mmi - 4.0, 0.0, 1.0));
      if (mmi < 6.0) return mix(c5, c6, clamp(mmi - 5.0, 0.0, 1.0));
      if (mmi < 7.0) return mix(c6, c7, clamp(mmi - 6.0, 0.0, 1.0));
      if (mmi < 8.0) return mix(c7, c8, clamp(mmi - 7.0, 0.0, 1.0));
      if (mmi < 9.0) return mix(c8, c9, clamp(mmi - 8.0, 0.0, 1.0));
      return mix(c9, c10, clamp(mmi - 9.0, 0.0, 1.0));
    }

    // TBDY 2018 Yerel Zemin Büyütme Haritası (VS30: yumuşak alüvyon -> sağlam kaya)
    vec3 vs30SiteColor(float vsNorm) {
      vec3 cSoft = vec3(0.86, 0.22, 0.30); // ZE/ZD: Alüvyon havza (yüksek büyütme)
      vec3 cMed  = vec3(0.92, 0.66, 0.22); // ZD-ZC: Orta zemin
      vec3 cStf  = vec3(0.34, 0.72, 0.56); // ZC: Sıkı zemin
      vec3 cRock = vec3(0.28, 0.44, 0.62); // ZB/ZA: Kaya
      if (vsNorm < 0.22) return mix(cSoft, cMed, vsNorm / 0.22);
      if (vsNorm < 0.52) return mix(cMed, cStf, (vsNorm - 0.22) / 0.30);
      return mix(cStf, cRock, clamp((vsNorm - 0.52) / 0.48, 0.0, 1.0));
    }

    void main() {
      float isSea = vMeta.x;
      float isLake = vMeta.y;
      float elevM = abs(uGeoTime) > 0.05 ? vPaleoElev : vMeta.z;
      float slopeDeg = vMeta.w;

      float daylight = clamp(uAtmos.x, 0.12, 1.0);
      float seasonMonth = uAtmos.y;
      float drought = clamp(uAtmos.z, 0.0, 1.0);
      float twilight = clamp(uAtmos.w, 0.0, 1.0);

      vec3 sunDir = normalize(uSunDir);
      vec3 fillDir = normalize(vec3(-uSunDir.x * 0.7, 0.55, -uSunDir.z * 0.6 + 0.35));
      vec3 viewDir = normalize(uEye - vWorldPos);
      vec3 sunTint = mix(mix(vec3(0.46, 0.62, 0.94), vec3(1.0, 0.99, 0.96), daylight), vec3(1.0, 0.62, 0.32), twilight * 0.76);

      // Yağmur maskesi
      float rainMask = 0.0;
      if (uRain.x > 0.005) {
        float safeRad = max(0.05, uRainRadius);
        rainMask = safeRad > 40.0
          ? 1.0
          : (1.0 - smoothstep(safeRad * 0.52, safeRad, length(vWorldPos.xz - uRain.zw)));
      }
      float localRain = uRain.x * rainMask;
      float localAccum = uRain.y * rainMask;
      vec4 satSample = (uIsNaturalElev > 0.5 && uQuakeOpts.y < 0.5) ? sampleCitySatellite(vWorldPos.xz) : vec4(0.0);

      // 1) DENİZ / TETİS OKYANUSU YÜZEYİ
      if (isSea > 0.52 || (abs(uGeoTime) > 0.2 && vPaleoElev <= 0.0)) {
        float depthVal = isSea > 0.52 ? -vMeta.z : clamp(-vPaleoElev * 1.4, 15.0, 1200.0);
        float depthFactor = clamp(depthVal / 1400.0, 0.0001, 1.0);
        vec3 shallowCol = abs(uGeoTime) > 8.0 ? vec3(0.10, 0.42, 0.56) : vec3(0.08, 0.34, 0.52);
        vec3 deepCol = vec3(0.035, 0.115, 0.235);
        vec3 seaBase = mix(shallowCol, deepCol, pow(depthFactor, 0.65));

        float shoreGlow = isSea > 0.52
          ? smoothstep(0.85, 0.52, isSea) * 0.09
          : smoothstep(-160.0, 0.0, vPaleoElev) * 0.11;
        float wave = sin(vWorldPos.x * 14.0 + uTime * 1.1) * cos(vWorldPos.z * 16.0 - uTime * 0.9) * (0.01 + localRain * 0.018);
        vec3 seaN = normalize(vec3(wave, 1.0, wave));
        vec3 halfV = normalize(sunDir + viewDir + vec3(0.0, 0.0001, 0.0));
        float spec = pow(max(dot(seaN, halfV), 0.0001), 64.0) * (0.22 + localRain * 0.14) * mix(0.28, 1.0, daylight);

        float vignette = clamp(1.05 - length(vWorldPos.xz) * 0.04, 0.62, 1.0);
        float stormDim = (1.0 - localRain * 0.22 + uLightning * rainMask * 0.45) * mix(0.26, 1.0, daylight);
        vec3 finalSea = ((seaBase + shoreGlow) * vignette * stormDim) * mix(vec3(0.75, 0.85, 1.0), sunTint, 0.55) + sunTint * spec;

        // Kıyı şehirlerine yakınlaşınca gerçek uydu kıyı şeridi & Boğaz/Körfez dokusu netleşir
        if (satSample.a > 0.01) {
          finalSea = mix(finalSea, satSample.rgb * stormDim + sunTint * (spec * 0.35), clamp(satSample.a * 0.96, 0.0, 0.96));
        }

        // Denizde yalnızca hissedilen bölge içi ince S-dalgası geçiş izi
        if (uQuake.w > 0.5 && uQuakeOpts.z > 0.5) {
          float dtSea = (uQuake.x - vSeismic.y) * 0.5;
          float seaPulse = exp(-(dtSea * dtSea)) * exp(-vSeismic.y * 0.032);
          finalSea += vec3(0.18, 0.38, 0.52) * seaPulse * 0.20;
        }

        // Denizaltı/kıyı depreminde yalnızca deniz hücreleri üzerinde ilerleyen 3D Tsunami dalga tepesi
        if (uTsunami.w > 0.01 && isSea > 0.55 && abs(uGeoTime) < 1.5) {
          float td = length(vWorldPos.xz - uTsunami.xy);
          float dCrest = (td - uTsunami.z) / 0.075;
          float dTrail = (td - max(0.0, uTsunami.z - 0.16)) / 0.10;
          float crest = exp(-(dCrest * dCrest));
          float trail = exp(-(dTrail * dTrail)) * 0.45;
          float foam = (crest + trail) * uTsunami.w;
          finalSea = mix(finalSea, vec3(0.45, 0.94, 0.98), clamp(foam * 0.78, 0.0, 0.82));
          finalSea += vec3(0.85, 0.98, 1.0) * crest * uTsunami.w * 0.32;
        }

        gl_FragColor = vec4(clamp(finalSea, 0.0, 1.8), 1.0);
        return;
      }

      // 2) İÇ GÖLLER (Kurak yaz / 2035 kuraklık senaryosunda sığ göl kıyısı tuz çekilmesi)
      if (isLake > 0.80 && slopeDeg < 3.8 && abs(uGeoTime) < 6.0) {
        vec3 halfV = normalize(sunDir + viewDir + vec3(0.0, 0.0001, 0.0));
        float spec = pow(max(dot(vec3(0.0, 1.0, 0.0), halfV), 0.0001), 52.0) * 0.28 * mix(0.25, 1.0, daylight);
        float rim = smoothstep(0.80, 0.98, isLake);
        vec3 shoreTint = vec3(0.22, 0.48, 0.62);
        vec3 lakeDeep = vec3(0.09, 0.39, 0.66);
        float dayDim = (1.0 - localRain * 0.18 + uLightning * rainMask * 0.4) * mix(0.28, 1.0, daylight);
        vec3 lakeCol = (mix(shoreTint, lakeDeep, rim) * dayDim) * mix(vec3(0.8, 0.88, 1.0), sunTint, 0.45) + sunTint * spec;
        if (drought > 0.08 && localAccum < 0.25) {
          float dryRim = (1.0 - smoothstep(0.04, 0.46 * drought + 0.08, rim)) * smoothstep(0.08, 0.55, drought);
          vec3 saltCrust = vec3(0.82, 0.78, 0.70) * mix(0.32, 0.95, daylight);
          lakeCol = mix(lakeCol, saltCrust, clamp(dryRim * 0.85, 0.0, 0.85));
        }
        if (satSample.a > 0.01) {
          lakeCol = mix(lakeCol, satSample.rgb * mix(0.32, 1.0, daylight), clamp(satSample.a * 0.84, 0.0, 0.84));
        }
        gl_FragColor = vec4(lakeCol, 1.0);
        return;
      }

      // 3) KARA TOPOĞRAFYASI
      vec3 baseCol = vColor;
      if (uIsNaturalElev > 0.5) {
        float rockBlend = smoothstep(14.0, 30.0, slopeDeg) * 0.58;
        vec3 rockCol = mix(vec3(0.50, 0.46, 0.42), vec3(0.64, 0.62, 0.60), clamp(elevM / 3200.0, 0.0, 1.0));
        baseCol = mix(baseCol, rockCol, rockBlend);

        // Mevsimsel Kar Sınırı (Ocak ~1280m -> Mayıs ~2850m -> Temmuz/Ağustos ~3450m + kuraklık kayması)
        float winterF = cos((seasonMonth - 1.3) * 0.5235988); // +1 Kış, -1 Yaz
        float snowLow = mix(3420.0, 1260.0, winterF * 0.5 + 0.5) + drought * 260.0;
        float snowHigh = snowLow + 760.0;
        float snowMask = smoothstep(snowLow, snowHigh, elevM) * (1.0 - 0.52 * smoothstep(26.0, 42.0, slopeDeg));
        // Sert kışta yüksek Anadolu platolarında hafif kırağı/kar tozu
        float frostMask = max(0.0, winterF - 0.45) * smoothstep(880.0, 1480.0, elevM) * 0.34;
        baseCol = mix(baseCol, vec3(0.94, 0.97, 1.0), clamp(snowMask + frostMask, 0.0, 0.96));

        // Yaz ve kuraklık senaryosunda step/otlak tonlarında hafif sararma
        float aridWarm = clamp(drought * 0.45 + max(0.0, -winterF - 0.2) * 0.14, 0.0, 0.45) * (1.0 - snowMask);
        baseCol = mix(baseCol, baseCol * vec3(1.06, 0.96, 0.80), aridWarm);

        float grain = (hash21(vWorldPos.xz * 42.0) - 0.5) * 0.03;
        baseCol += vec3(grain);

        // Yakınlaşılan şehrin canlı ArcGIS uydu görüntüsünü 3D kabartma üzerine giydir
        if (satSample.a > 0.01) {
          baseCol = mix(baseCol, satSample.rgb * 1.06, clamp(satSample.a, 0.0, 0.96));
        }
      }

      // 3a) İsteğe bağlı TBDY 2018 Zemin Büyütme (VS30) Katmanı
      if (uQuakeOpts.y > 0.5 && abs(uGeoTime) < 2.0) {
        vec3 vsCol = vs30SiteColor(vSeismic.z);
        baseCol = mix(baseCol, vsCol, 0.66);
      }

      // 3b) İlerleyen AFAD/USGS ShakeMap Şiddet Haritası & Sıvılaşma Havzaları (Işıklandırma öncesi harman -> 3D rölyef net kalır!)
      float waveFrontGlow = 0.0;
      if (uQuake.w > 0.5 && abs(uGeoTime) < 2.0) {
        float mmi = vSeismic.x;
        float dtS = uQuake.x - vSeismic.y;
        float arrived = smoothstep(-1.8, 2.2, dtS);

        if (uQuakeOpts.x > 0.5 && mmi > 3.85 && arrived > 0.01) {
          vec3 smCol = shakeMapColor(mmi);
          float smAlpha = smoothstep(3.85, 5.2, mmi) * (0.34 + 0.44 * smoothstep(5.0, 9.2, mmi)) * arrived;
          baseCol = mix(baseCol, smCol, clamp(smAlpha, 0.0, 0.78));

          // Alüvyon havzalarda sıvılaşma riski tarama deseni (vSeismic.w > 0.30)
          if (vSeismic.w > 0.30) {
            float hatch = smoothstep(0.35, 0.65, sin((vWorldPos.x + vWorldPos.z) * 58.0) * 0.5 + 0.5);
            float liqA = smoothstep(0.30, 0.85, vSeismic.w) * arrived * (0.28 + 0.30 * hatch);
            baseCol = mix(baseCol, vec3(0.18, 0.78, 0.96), clamp(liqA, 0.0, 0.58));
          }
        }

        // Aktif S-dalgası varış cephesi ince sismik parlama bandı (yalnızca hissedilen MMI IV+ bölgede!)
        if (uQuakeOpts.z > 0.5 && mmi > 3.9) {
          float dtNorm = dtS / 1.8;
          float frontBand = exp(-(dtNorm * dtNorm)) * smoothstep(3.9, 7.6, mmi);
          waveFrontGlow = frontBand * 0.30;
        }
      }

      // 3c) Aktif 3D Orman Yangını Yanık İzi & Kızgın Alev Cephesi
      vec3 fireEmissive = vec3(0.0);
      if (uFire.z > 0.005 && abs(uGeoTime) < 1.5) {
        vec2 df = vWorldPos.xz - uFire.xy;
        float ang = atan(df.y, df.x);
        float wobble = 1.0 + 0.22 * sin(ang * 3.0 + 1.1) + 0.14 * cos(ang * 5.0 - 0.7);
        float fDist = length(df) / max(0.008, uFire.z * wobble);
        if (fDist < 1.35) {
          float burnScar = 1.0 - smoothstep(0.76, 1.02, fDist);
          baseCol = mix(baseCol, vec3(0.10, 0.08, 0.07), burnScar * 0.82);
          float fNorm = (fDist - 0.92) / 0.15;
          float frontRing = exp(-(fNorm * fNorm));
          float flicker = 0.78 + 0.22 * sin(uTime * 11.0 + vWorldPos.x * 45.0 + vWorldPos.z * 38.0);
          fireEmissive = mix(vec3(0.95, 0.22, 0.04), vec3(1.0, 0.72, 0.16), flicker) * frontRing * uFire.w * 1.15;
          fireEmissive += vec3(0.78, 0.16, 0.02) * burnScar * uFire.w * 0.24 * flicker;
        }
      }

      // Aktif yağmurda kademeli yüzey ıslanması, doğal su birikintileri, Fresnel gökyüzü yansıması ve dik yamaç doygunluğu
      float wetness = 0.0;
      float puddleMask = 0.0;
      float rainRipple = 0.0;
      if (localRain > 0.005 || localAccum > 0.005) {
        wetness = clamp(localRain * 0.24 + localAccum * 0.96, 0.0, 1.0);
        // Islanan toprak/kaya/asfalt maviye boyanmaz; doğal olarak koyulaşıp parlaklaşır
        baseCol = mix(baseCol, baseCol * vec3(0.70, 0.73, 0.78), clamp(wetness * 0.72, 0.0, 0.72));

        // Organik çok-ölçekli su birikintisi deseni: hem ülke hem sokak ölçeğinde (localAccum > 0.24 sonrası yavaşça birikir!)
        float pN1 = sin(vWorldPos.x * 52.0 + cos(vWorldPos.z * 46.0) * 1.45) * 0.5 + 0.5;
        float pN2 = cos(vWorldPos.z * 116.0 - sin(vWorldPos.x * 102.0) * 1.30) * 0.5 + 0.5;
        float pN3 = sin(vWorldPos.x * 540.0 + cos(vWorldPos.z * 490.0) * 1.60) * 0.5 + 0.5;
        float pPatch = pN1 * 0.44 + pN2 * 0.30 + pN3 * 0.26;
        float flatBasin = 1.0 - smoothstep(1.2, 6.8, slopeDeg);
        float accumGrow = smoothstep(0.24, 0.96, localAccum);
        float pThresh = mix(1.02, 0.26, accumGrow);
        puddleMask = smoothstep(pThresh - 0.14, pThresh + 0.14, pPatch) * flatBasin * accumGrow;

        rainRipple = sin(vWorldPos.x * 460.0 + uTime * 11.5) * cos(vWorldPos.z * 460.0 - uTime * 9.8) * localRain;
        if (puddleMask > 0.005) {
          // Su birikintisi düz mavi değil, koyu ayna gibi yansıtıcı su tabakası oluşturur
          vec3 darkWater = baseCol * 0.38 + vec3(0.04, 0.10, 0.16) * mix(0.35, 1.0, daylight);
          baseCol = mix(baseCol, darkWater, puddleMask * 0.68);
        }

        float slideMask = smoothstep(18.0, 30.0, slopeDeg) * smoothstep(0.55, 0.98, localAccum);
        if (slideMask > 0.01) {
          float pulse = 0.65 + 0.35 * sin(uTime * 4.5);
          baseCol = mix(baseCol, vec3(0.84, 0.32, 0.24), slideMask * 0.32 * pulse);
        }
      }

      vec3 n = normalize(vNormal + vec3(0.0, 0.0001, 0.0));
      // Su birikintilerinde yüzey ayna gibi düzleşir ve yağmur damlası halkalarıyla titreşir
      vec3 reflN = puddleMask > 0.01
        ? normalize(mix(n, vec3(rainRipple * 0.045, 1.0, rainRipple * 0.045), clamp(puddleMask * 0.88, 0.0, 0.88)))
        : n;

      float sunDiff = max(dot(n, sunDir), 0.0);
      float skyFill = max(dot(n, fillDir), 0.0) * mix(0.16, 0.26, daylight);
      float ao = 1.0 - smoothstep(8.0, 34.0, slopeDeg) * 0.14;
      float ambBase = mix(0.11, 0.36, daylight);
      float sunWeight = mix(0.24, 0.68, daylight);
      float lighting = clamp((ambBase + sunDiff * sunWeight + skyFill) * ao, 0.10, 1.22);
      lighting *= (1.0 - localRain * 0.22);
      lighting += uLightning * rainMask * 0.52;

      vec3 halfV = normalize(sunDir + viewDir + vec3(0.0, 0.0001, 0.0));
      float specPow = mix(28.0, 136.0, clamp(wetness * 0.72 + puddleMask * 0.58, 0.0, 1.0));
      float specStr = (0.04 + wetness * 0.36 + puddleMask * 0.56) * mix(0.32, 1.0, daylight);
      float ndh = max(dot(reflN, halfV), 0.0001);
      float spec = pow(ndh, specPow) * specStr;

      vec3 litCol = baseCol * lighting * sunTint + sunTint * spec + fireEmissive;

      // Islanan yüzeyler ve su birikintilerinde gerçekçi Fresnel gökyüzü ve gece kent ışığı ayna yansıması
      if (wetness > 0.01 || puddleMask > 0.01) {
        float ndv = clamp(dot(reflN, viewDir), 0.0, 1.0);
        float fresnel = pow(max(1.0 - ndv, 0.0001), 2.6);
        vec3 stormSkyRefl = mix(
          mix(vec3(0.14, 0.22, 0.34), vec3(0.64, 0.76, 0.88), daylight),
          vec3(0.88, 0.54, 0.36),
          twilight * 0.62
        ) * (1.0 - localRain * 0.14 + uLightning * rainMask * 0.75);
        // Gece ıslanan sokak ve meydanlarda sıcak altın şehir ışığı yansıması
        float nightF = clamp(1.0 - daylight * 1.45, 0.0, 1.0);
        float urbanShimmer = sin(vWorldPos.x * 780.0 + vWorldPos.z * 720.0) * 0.5 + 0.5;
        vec3 nightWetGlow = vec3(0.96, 0.68, 0.28) * nightF * uSatAlpha * (0.20 + 0.55 * urbanShimmer) * (wetness * 0.40 + puddleMask * 0.65);
        float wetReflect = clamp(wetness * 0.28 + puddleMask * 0.74, 0.0, 0.88) * (0.26 + 0.74 * fresnel);
        litCol = mix(litCol, stormSkyRefl * (0.94 + rainRipple * 0.14) + nightWetGlow, wetReflect);
      }

      if (waveFrontGlow > 0.005) {
        litCol += vec3(1.0, 0.72, 0.36) * waveFrontGlow;
      }

      float camDist = length(uEye - vWorldPos);
      float haze = smoothstep(11.0, 24.0, camDist) * (0.22 + localRain * 0.16);
      vec3 dayFog = mix(vec3(0.08, 0.16, 0.28), vec3(0.07, 0.11, 0.17), localRain);
      vec3 duskFog = vec3(0.24, 0.15, 0.14);
      vec3 nightFog = vec3(0.02, 0.04, 0.09);
      vec3 fogCol = mix(mix(nightFog, dayFog, daylight), duskFog, twilight * 0.55);
      litCol = clamp(mix(litCol, fogCol, haze), 0.0, 1.8);

      gl_FragColor = vec4(litCol, 1.0);
    }
  `;

  // 81 İl Merkezi & Canlı Uydu 3D Şehirler Shader'ı (Multi-LOD Uzak->Yakın Detay + Prosedürel Cephe + Deprem Salınımı)
  const CITY_VERT = `
    attribute vec3 aLocalPos;
    attribute vec3 aCenter;
    attribute vec3 aNormal;
    attribute vec3 aColor;
    attribute vec4 aTectonic;
    attribute vec4 aCityInfo;    // x: lat, y: lon, z: heightNorm, w: tierCode (0.15=LOD0, 0.55=Anıt, 1.2/2.2/3.2=LOD1, 4.2/5.2/6.2=LOD2 Uydu)
    attribute vec4 aCitySeismic; // x: mmi, y: tS_sec, z: pgaG, w: vs30_norm

    uniform mat4 uVP;
    uniform vec3 uEye;
    uniform float uExag;
    uniform float uTime;
    uniform float uGeoTime;
    uniform vec4 uQuake;        // x: elapsedSec, y: mag, z: ruptureDurSec, w: hasEvent
    uniform vec4 uQuakeOpts;    // x: showShakeMap, y: showSiteVs30, z: isPlaying, w: reserved
    uniform vec4 uOsmBounds;    // x: lonW, y: lonE, z: latS, w: latN (gerçek OSM 3D yaması)
    uniform float uOsmActive;   // 1.0 iken OSM yaması içindeki sentetik LOD-1 küpler gizlenir

    varying vec3 vNormal;
    varying vec3 vColor;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    varying vec3 vMeta;         // x: stress, y: tierCode, z: camDist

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
      float upliftScale = mix(1.0, 0.14 + 0.20 * (1.0 - aTectonic.w), pow(max(pastNorm, 0.0001), 0.72));
      upliftScale += futureNorm * (0.28 * aTectonic.w + 0.22 * aTectonic.y);

      float baseElevM = (aCenter.y / 0.088) * 1000.0;
      float tethysDropM = smoothstep(8.0, 58.0, -t) * (860.0 * (0.52 + 0.48 * aTectonic.w));
      float paleoElevM = baseElevM * upliftScale - tethysDropM;

      float modernMask = 1.0 - smoothstep(1.5, 6.5, abs(t));
      float tier = aCityInfo.w;
      float isBridgeTier = step(7.55, tier) * step(tier, 7.70);
      float aboveSea = max(step(-5.0, paleoElevM), isBridgeTier);
      float visScale = modernMask * aboveSea;

      float groundY = max(0.0, (paleoElevM / 1000.0) * 0.088) * uExag;
      vec3 worldCenter = vec3(aCenter.x + dx, groundY, aCenter.z + dz);

      // Çoklu Detay Düzeyi (Multi-LOD): Uzak siluet -> İlçe yayılımı -> Gerçek OSM 3D binalar & yollar
      float camDist = length(uEye - worldCenter);
      vec3 lodScale = vec3(1.0);
      if (tier < 0.35) {
        // LOD-0 Uzak siluet: yakından yavaşça geri çekilerek detaylı binaların önünü açar
        float farW = smoothstep(2.2, 5.6, camDist);
        float distGrow = clamp(camDist / 10.5, 0.72, 1.18);
        lodScale = vec3(farW * distGrow);
      } else if (tier < 0.95) {
        // Simge mimari anıtlar: uzak/orta mesafede görünür, sokak düzeyinde gerçek OSM ayak izlerine yol açar
        float markS = mix(1.0, 0.85, smoothstep(3.2, 11.5, camDist));
        if (uOsmActive > 0.5) {
          float inLon = step(uOsmBounds.x, aCityInfo.y) * step(aCityInfo.y, uOsmBounds.y);
          float inLat = step(uOsmBounds.z, aCityInfo.x) * step(aCityInfo.x, uOsmBounds.w);
          markS *= mix(1.0, smoothstep(0.14, 0.42, camDist), inLon * inLat);
        }
        lodScale = vec3(markS);
      } else if (tier < 3.95) {
        // LOD-1 Sentetik ilçe yayılımı: gerçek OSM binaları yüklendiğinde yama ve yakın çevresindeki küpler temizce gizlenir
        float near1 = smoothstep(8.6, 3.6, camDist);
        if (uOsmActive > 0.5) {
          float pad = 0.045;
          float inLon = step(uOsmBounds.x - pad, aCityInfo.y) * step(aCityInfo.y, uOsmBounds.y + pad);
          float inLat = step(uOsmBounds.z - pad, aCityInfo.x) * step(aCityInfo.x, uOsmBounds.w + pad);
          near1 *= (1.0 - inLon * inLat) * smoothstep(0.55, 1.35, camDist);
        }
        lodScale = vec3(mix(0.55, 1.0, near1) * step(0.01, near1), near1, mix(0.55, 1.0, near1) * step(0.01, near1));
      } else if (tier < 5.95) {
        // LOD-2 GERÇEK OpenStreetMap 3D binaları (tam ayak izi korunur, yükseklik yumuşak yükselir)
        float nearOsm = smoothstep(3.2, 0.72, camDist);
        float on = step(0.01, nearOsm);
        lodScale = vec3(on, nearOsm, on);
      } else if (tier < 6.95) {
        // Yedek uydu pikselinden çıkarılan binalar (çevrimdışı veya orta zoomda)
        float near2 = smoothstep(5.6, 2.2, camDist);
        float on2 = step(0.01, near2);
        lodScale = vec3(mix(0.55, 1.0, near2) * on2, near2, mix(0.55, 1.0, near2) * on2);
      } else if (tier < 7.95) {
        // Gerçek OSM 3D karayolu, otoyol, bulvar, köprü ve demiryolu şeritleri
        float roadOn = step(camDist, 5.8);
        lodScale = vec3(roadOn);
      } else if (tier < 9.0) {
        // Gerçek 3D ağaçlar (geniş yapraklı çınar/park + iğne yapraklı çam/servi)
        float nearTree = smoothstep(2.9, 0.42, camDist);
        float tOn = step(0.01, nearTree);
        lodScale = vec3(tOn * (0.65 + 0.35 * nearTree), nearTree, tOn * (0.65 + 0.35 * nearTree));
      } else {
        // 3D bulvar ve köprü aydınlatma direkleri
        float lampOn = step(camDist, 0.95);
        lodScale = vec3(lampOn);
      }

      vec3 local = aLocalPos * lodScale * visScale;

      // 3D ağaç taçlarında hafif doğal rüzgâr salınımı (gövde toprağa sabit!)
      if (tier >= 8.3 && tier < 9.0 && lodScale.y > 0.05) {
        float breeze = 0.000046 * aCityInfo.z * lodScale.y;
        float ph = aCenter.x * 165.0 + aCenter.z * 142.0;
        local.x += sin(uTime * 1.9 + ph) * breeze;
        local.z += cos(uTime * 1.5 - ph * 0.7) * breeze * 0.85;
      }

      float stress = 0.0;
      if (uQuake.w > 0.5 && visScale > 0.05 && lodScale.y > 0.05 && tier < 6.95 && aCitySeismic.x > 4.2) {
        float dtS = uQuake.x - aCitySeismic.y;
        float arrived = smoothstep(-0.8, 1.6, dtS);
        float softSoil = 1.0 - aCitySeismic.w;
        float sev = smoothstep(4.8, 9.2, aCitySeismic.x);
        stress = arrived * sev;

        if (uQuakeOpts.z > 0.5 && dtS > -0.3 && dtS < 90.0) {
          float codaDur = 8.0 + uQuake.z * 0.45 + softSoil * 16.0;
          float env = arrived * exp(-max(0.0, dtS) / codaDur);
          float pgaClamped = clamp(aCitySeismic.z, 0.0, 1.35);
          float natFreq = mix(24.0, 11.5, clamp(aCityInfo.z * 0.55 + softSoil * 0.45, 0.0, 1.0));
          float swayScale = (tier >= 4.0 && tier < 5.95) ? 0.14 : 1.0;
          float swayAmp = env * (0.005 + 0.026 * sqrt(pgaClamped)) * aCityInfo.z * swayScale;
          local.x += sin(uTime * natFreq + aCityInfo.x * 13.0) * swayAmp;
          local.z += cos(uTime * (natFreq * 0.91) + aCityInfo.y * 17.0) * swayAmp;
        }
      }

      vec3 wp = worldCenter + local;
      vNormal = aNormal;
      vColor = aColor;
      vWorldPos = wp;
      vLocalPos = local;
      vMeta = vec3(stress, tier, camDist);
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
    varying vec3 vLocalPos;
    varying vec3 vMeta; // x: stress, y: tierCode, z: camDist

    uniform vec3 uEye;
    uniform vec3 uSunDir;
    uniform float uTime;
    uniform vec4 uRain;
    uniform float uRainRadius;
    uniform float uLightning;
    uniform vec4 uAtmos; // x: daylight, y: seasonMonth, z: drought, w: twilight

    float cHash(vec2 p) {
      p = fract(p * vec2(234.34, 435.345));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }

    void main() {
      float stress = vMeta.x;
      float tier = vMeta.y;
      float camDist = vMeta.z;

      float daylight = clamp(uAtmos.x, 0.12, 1.0);
      float seasonMonth = uAtmos.y;
      float twilight = clamp(uAtmos.w, 0.0, 1.0);
      float nightGlow = 1.0 - smoothstep(0.16, 0.64, daylight);

      vec3 sunDir = normalize(uSunDir);
      vec3 fillDir = normalize(vec3(-uSunDir.x * 0.6, 0.65, -uSunDir.z * 0.6 + 0.3));
      vec3 viewDir = normalize(uEye - vWorldPos);
      vec3 n = normalize(vNormal + vec3(0.0, 0.0001, 0.0));
      vec3 sunTint = mix(mix(vec3(0.46, 0.62, 0.94), vec3(1.0, 0.99, 0.96), daylight), vec3(1.0, 0.60, 0.30), twilight * 0.78);

      float rainMask = 0.0;
      if (uRain.x > 0.005 || uRain.y > 0.005) {
        float safeRad = max(0.05, uRainRadius);
        rainMask = safeRad > 40.0
          ? 1.0
          : (1.0 - smoothstep(safeRad * 0.52, safeRad, length(vWorldPos.xz - uRain.zw)));
      }
      float localRain = uRain.x * rainMask;
      float localAccum = uRain.y * rainMask;
      float wetness = clamp(localRain * 0.28 + localAccum * 0.95, 0.0, 1.0);

      vec3 skyReflCol = mix(
        mix(vec3(0.14, 0.22, 0.34), vec3(0.66, 0.78, 0.90), daylight),
        vec3(0.90, 0.56, 0.36),
        twilight * 0.62
      ) * (1.0 - localRain * 0.14 + uLightning * rainMask * 0.70);

      // 3D BULVAR & KÖPRÜ AYDINLATMA DİREĞİ (tier >= 9.0)
      if (tier >= 9.0) {
        bool isLantern = (tier >= 9.45);
        if (isLantern) {
          vec3 lampGlow = vec3(1.0, 0.82, 0.38) * (0.32 + nightGlow * 1.65);
          gl_FragColor = vec4(clamp(vColor * mix(0.45, 1.0, daylight) + lampGlow, 0.0, 1.8), 1.0);
          return;
        }
        float pDiff = max(dot(n, sunDir), 0.0);
        float pLight = clamp(mix(0.16, 0.40, daylight) + pDiff * mix(0.22, 0.56, daylight), 0.12, 1.1);
        vec3 pOut = vColor * pLight * sunTint + skyReflCol * (wetness * 0.26);
        gl_FragColor = vec4(clamp(pOut, 0.0, 1.8), 1.0);
        return;
      }

      // 3D GERÇEK AĞAÇLAR (Gövde 8.15, Geniş Yapraklı Çınar/Park 8.45, İğne Yapraklı Çam/Servi 8.75)
      if (tier >= 7.95) {
        bool isTrunk = (tier < 8.30);
        bool isBroadleaf = (tier >= 8.30 && tier < 8.62);
        vec3 tCol = vColor;
        if (!isTrunk) {
          float leafNoise = cHash(floor(vWorldPos.xz * 4200.0 + vLocalPos.y * 3000.0));
          tCol *= (0.86 + leafNoise * 0.28);
          // Mevsimsel yaprak dönüşümü: Sonbaharda (Ekim-Kasım) geniş yapraklılar altın/kızıl, kışın üst dallar kırağılı
          if (isBroadleaf) {
            float aD = (seasonMonth - 10.4) / 1.15;
            float autumnW = exp(-(aD * aD));
            vec3 autumnTone = mix(vec3(0.80, 0.54, 0.16), vec3(0.74, 0.30, 0.12), leafNoise);
            tCol = mix(tCol, autumnTone, autumnW * 0.72);
          }
          float winterF = cos((seasonMonth - 1.3) * 0.5235988);
          float snowTip = max(0.0, winterF - 0.58) * smoothstep(0.25, 0.85, n.y) * smoothstep(0.00018, 0.00065, vLocalPos.y);
          tCol = mix(tCol, vec3(0.90, 0.95, 0.99), clamp(snowTip * 1.45, 0.0, 0.75));
        }
        if (wetness > 0.01) {
          tCol *= mix(1.0, 0.78, wetness * 0.65);
        }
        float tDiff = max(dot(n, sunDir), 0.0);
        float tFill = max(dot(n, fillDir), 0.0) * mix(0.22, 0.36, daylight);
        float tLight = clamp(mix(0.16, 0.42, daylight) + tDiff * mix(0.24, 0.64, daylight) + tFill, 0.14, 1.20);
        tLight *= (1.0 - localRain * 0.18);
        tLight += uLightning * rainMask * 0.45;
        vec3 tHalf = normalize(sunDir + viewDir + vec3(0.0, 0.0001, 0.0));
        float tSpec = pow(max(dot(n, tHalf), 0.0001), mix(18.0, 56.0, wetness)) * (0.04 + wetness * 0.28) * mix(0.25, 1.0, daylight);
        vec3 tOut = tCol * tLight * sunTint + sunTint * tSpec;
        if (wetness > 0.05) {
          float tNdv = clamp(dot(n, viewDir), 0.0, 1.0);
          float tFres = pow(max(1.0 - tNdv, 0.0001), 3.0);
          tOut = mix(tOut, skyReflCol, wetness * tFres * 0.30);
        }
        gl_FragColor = vec4(clamp(tOut, 0.0, 1.8), 1.0);
        return;
      }

      // 3D GERÇEK OSM KARAYOLU, MAHALLE SOKAĞI, KÖY YOLU, OTOYOL, KÖPRÜ & RAYLI SİSTEM ŞERİDİ
      if (tier >= 6.95) {
        bool isTrack = (tier < 7.04);
        bool isMinor = (tier >= 7.04 && tier < 7.095);
        bool isMotorway = (tier >= 7.35 && tier < 7.52);
        bool isBridge = (tier >= 7.55 && tier < 7.72);
        bool isRail = (tier >= 7.75);
        float grain = (cHash(floor(vWorldPos.xz * 2400.0)) - 0.5) * (isTrack ? 0.08 : 0.05);
        vec3 roadCol = vColor + vec3(grain);
        if (isMotorway) {
          float stripe = smoothstep(0.65, 0.95, sin((vWorldPos.x + vWorldPos.z) * 1800.0) * 0.5 + 0.5);
          roadCol = mix(roadCol, vec3(0.76, 0.58, 0.22), stripe * 0.24);
        } else if (isRail) {
          float tie = step(0.5, fract((vWorldPos.x + vWorldPos.z) * 1400.0));
          roadCol = mix(roadCol * 0.68, vec3(0.66, 0.76, 0.88), tie * 0.35);
        }
        if (wetness > 0.01) {
          roadCol *= mix(1.0, isTrack ? 0.64 : 0.48, wetness * 0.88);
        }

        vec3 rEmissive = vec3(0.0);
        if (nightGlow > 0.01 && !isRail && !isTrack) {
          float lampWave = sin(vWorldPos.x * 920.0 + vWorldPos.z * 920.0) * 0.5 + 0.5;
          float lampPool = smoothstep(0.32, 0.98, lampWave);
          vec3 lampCol = isBridge ? vec3(1.0, 0.90, 0.72) : (isMotorway ? vec3(1.0, 0.74, 0.28) : vec3(1.0, 0.66, 0.26));
          float boost = (isBridge ? 0.62 : (isMotorway ? 0.84 : (isMinor ? 0.34 : 0.56))) * (1.0 + wetness * 0.95);
          rEmissive = lampCol * nightGlow * boost * (0.34 + 0.66 * lampPool);
        }

        float rDiff = max(dot(n, sunDir), 0.0);
        float rLight = clamp(mix(0.18, 0.48, daylight) + rDiff * mix(0.22, 0.58, daylight), 0.14, 1.15);
        rLight *= (1.0 - localRain * 0.18);
        rLight += uLightning * rainMask * 0.45;
        vec3 rHalf = normalize(sunDir + viewDir + vec3(0.0, 0.0001, 0.0));
        float rSpecPow = isTrack ? mix(16.0, 42.0, wetness) : mix(36.0, 140.0, wetness);
        float rSpec = pow(max(dot(n, rHalf), 0.0001), rSpecPow) * (isTrack ? (0.03 + wetness * 0.24) : (0.06 + wetness * 0.72)) * mix(0.36, 1.0, daylight);
        vec3 rOut = roadCol * rLight * sunTint + sunTint * rSpec + rEmissive;

        // Islak asfaltta gökyüzü, yağmur dalgası ve gece altın sokak lambası ayna yansıması (Fresnel)
        if (wetness > 0.01 && !isTrack) {
          float rNdv = clamp(dot(n, viewDir), 0.0, 1.0);
          float rFres = pow(max(1.0 - rNdv, 0.0001), 2.4);
          float rRip = sin(vWorldPos.x * 520.0 + uTime * 11.0) * cos(vWorldPos.z * 520.0 - uTime * 9.5) * localRain;
          float rReflW = clamp(wetness * (isMinor ? 0.58 : 0.78), 0.0, 0.80) * (0.30 + 0.70 * rFres);
          rOut = mix(rOut, skyReflCol * (0.96 + rRip * 0.14) + rEmissive * 0.65, rReflW);
        }

        gl_FragColor = vec4(clamp(rOut, 0.0, 1.8), 1.0);
        return;
      }

      bool isRealOsm = (tier >= 3.95 && tier < 5.95);
      // Bina tabanında doğal temas gölgesi (Ambient Occlusion)
      float baseAO = isRealOsm
        ? mix(0.76, 1.0, smoothstep(-0.0002, 0.0009, vLocalPos.y))
        : mix(0.68, 1.0, smoothstep(-0.002, 0.014, vLocalPos.y));

      // Yakınlaştıkça beliren prosedürel mimari cephe (kat çizgileri, cam/pencere ızgarası, çatı dokusu)
      float detailFade = isRealOsm ? smoothstep(2.4, 0.45, camDist) : smoothstep(6.2, 2.0, camDist);
      vec3 matCol = vColor;
      float extraSpec = 0.0;
      vec3 emissive = vec3(0.0);

      bool isGlass = (tier > 0.95 && tier < 1.8) || (tier > 3.95 && tier < 4.8);
      bool isLandmark = (tier >= 0.35 && tier < 0.95);

      if (detailFade > 0.02) {
        if (abs(n.y) < 0.52) {
          // Dikey bina cephesi: katlar & pencereler
          float uCoord = abs(n.x) > 0.5 ? vWorldPos.z : vWorldPos.x;
          float vCoord = max(0.0, vLocalPos.y);
          float uFreq = isRealOsm ? (isGlass ? 2600.0 : 2100.0) : (isGlass ? 420.0 : 340.0);
          float vFreq = isRealOsm ? (isGlass ? 2300.0 : 1950.0) : (isGlass ? 210.0 : 185.0);
          vec2 cell = vec2(uCoord * uFreq, vCoord * vFreq);
          vec2 fCell = fract(cell);
          vec2 idCell = floor(cell);
          float rnd = cHash(idCell + floor(vWorldPos.xz * (isRealOsm ? 180.0 : 20.0)));

          float winMask = step(0.16, fCell.x) * step(fCell.x, 0.84) * step(0.22, fCell.y) * step(fCell.y, 0.78);
          float floorBand = 1.0 - smoothstep(0.0, 0.14, abs(fCell.y - 0.06));

          if (isGlass) {
            vec3 glassTint = mix(vec3(0.22, 0.42, 0.58), vec3(0.56, 0.78, 0.92), clamp(0.4 + n.y * 0.4 + rnd * 0.3, 0.0, 1.0));
            vec3 warmGlow = rnd > 0.78 ? vec3(1.0, 0.88, 0.62) * 0.28 : vec3(0.0);
            vec3 fac = mix(matCol * 0.78, glassTint + warmGlow, winMask * 0.82);
            fac = mix(fac, matCol * 0.68, floorBand * 0.38);
            matCol = mix(matCol, fac, detailFade * 0.85);
            extraSpec = winMask * detailFade * 0.28;
            if (nightGlow > 0.01 && rnd > 0.36) {
              vec3 officeCol = rnd > 0.72 ? vec3(1.0, 0.86, 0.52) : vec3(0.76, 0.90, 1.0);
              emissive += officeCol * winMask * nightGlow * detailFade * (0.65 + 0.55 * rnd);
            }
          } else {
            vec3 darkWin = vec3(0.16, 0.22, 0.28);
            vec3 warmWin = vec3(0.95, 0.80, 0.48);
            vec3 winCol = rnd > 0.82 ? warmWin : darkWin;
            vec3 fac = mix(matCol, winCol, winMask * 0.62);
            fac *= (1.0 - floorBand * 0.14);
            matCol = mix(matCol, fac, detailFade * 0.78);
            extraSpec = winMask * detailFade * 0.08;
            if (nightGlow > 0.01 && rnd > 0.44) {
              vec3 homeCol = rnd > 0.78 ? vec3(1.0, 0.74, 0.32) : vec3(1.0, 0.86, 0.54);
              emissive += homeCol * winMask * nightGlow * detailFade * 0.92;
            }
          }
        } else if (n.y >= 0.85) {
          // Gerçek poligon çatı dokusu & mekanik çatı detayı
          float roofNoise = cHash(floor(vWorldPos.xz * (isRealOsm ? 1400.0 : 260.0)));
          matCol = mix(matCol, matCol * (0.88 + roofNoise * 0.16), detailFade * 0.55);
        }
      }

      // Islanan çatılar & cepheler koyulaşır ve yansıtıcı parlaklık kazanır
      bool isRoof = (n.y >= 0.80);
      if (wetness > 0.01) {
        matCol *= mix(1.0, isRoof ? 0.72 : 0.84, wetness * 0.75);
      }

      // Gece genel bakışta (81 il silueti & Boğaz/Çanakkale köprüleri + anıtlar) sıcak şehir ışıkları
      if (nightGlow > 0.01) {
        float urbanNoise = cHash(floor(vWorldPos.xz * (isRealOsm ? 280.0 : 42.0)));
        if (isLandmark) {
          vec3 markCol = vColor.r > 0.75 ? vec3(1.0, 0.42, 0.34) : vec3(1.0, 0.84, 0.46);
          emissive += markCol * nightGlow * 0.68;
        } else {
          float farMix = mix(0.28, 1.0, 1.0 - detailFade);
          vec3 cityNightCol = mix(vec3(1.0, 0.68, 0.26), vec3(1.0, 0.88, 0.58), urbanNoise);
          float heightGlow = smoothstep(-0.002, isRealOsm ? 0.004 : 0.045, vLocalPos.y);
          emissive += cityNightCol * nightGlow * farMix * (0.42 + 0.45 * heightGlow) * (0.65 + 0.35 * urbanNoise);
        }
      }

      float diff = max(dot(n, sunDir), 0.0);
      float fill = max(dot(n, fillDir), 0.0) * mix(0.18, 0.34, daylight);
      float light = clamp(mix(0.14, 0.42, daylight) + diff * mix(0.22, 0.64, daylight) + fill, 0.12, 1.24) * baseAO;
      light *= (1.0 - localRain * 0.18);
      light += uLightning * rainMask * 0.45;

      vec3 halfV = normalize(sunDir + viewDir + vec3(0.0, 0.0001, 0.0));
      float bSpecPow = mix(isGlass ? 54.0 : 34.0, 118.0, wetness * (isRoof ? 1.0 : 0.6));
      float spec = pow(max(dot(n, halfV), 0.0001), bSpecPow) * (0.08 + wetness * (isRoof ? 0.44 : 0.24) + (isLandmark ? 0.10 : 0.0) + extraSpec) * mix(0.25, 1.0, daylight);

      vec3 col = matCol * light * sunTint + sunTint * spec + emissive;
      if (wetness > 0.02 && (isRoof || isGlass)) {
        float bNdv = clamp(dot(n, viewDir), 0.0, 1.0);
        float bFres = pow(max(1.0 - bNdv, 0.0001), 2.5);
        float bRefl = wetness * (isRoof ? 0.54 : 0.36) * (0.26 + 0.74 * bFres);
        col = mix(col, skyReflCol, clamp(bRefl, 0.0, 0.62));
      }
      col = clamp(col, 0.0, 1.8);
      // Gerçekçi MMI hasar/gerilme göstergesi (VI kehribar -> VIII koyu turuncu -> IX+ kızıl)
      if (stress > 0.06) {
        vec3 midCol = vec3(0.96, 0.72, 0.18);
        vec3 hiCol  = vec3(0.88, 0.16, 0.20);
        vec3 quakeTint = mix(midCol, hiCol, smoothstep(0.28, 0.88, stress));
        col = mix(col, quakeTint, clamp(stress * 0.78, 0.0, 0.80));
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
      this.timeOfDay = 13.5;       // 0..24 saat (13:30 canlı öğleden sonra varsayılanı)
      this.dayCyclePlaying = false;
      this.dayCycleSpeed = 2.6;    // saat / saniye
      this.seasonMonth = 5;        // 1..12 (5 = Mayıs — doğal bahar/yaz kar sınırı)
      this.droughtLevel = 0.0;     // 0..1 (2035 senaryosu / yaz kuraklığı göl çekilmesi)
      this.scenarioDeltaTempC = 0.0;
      this.scenarioDeltaPrecipPct = 0;
      this.atmos = { daylight: 1.0, twilight: 0.0 };
      this.suitabilityFilter = null;
      this.bufTransect = null;
      this.transectCount = 0;

      // Aktif Doğa Simülasyonu Durumları (Yağmur · Deprem · Yangın · Jeolojik Zaman)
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

      this.liveQuakes = [];
      this.showLiveQuakes = false;

      this.fire = {
        active: false,
        extinguished: false,
        suppressedByRain: false,
        clickMode: false,
        lat: 36.86,
        lon: 31.46,
        name: "",
        radiusKm: 0.0,
        maxRadiusKm: 20.0,
        intensity: 0.0,
        burntHa: 0,
        spreadMPM: 0,
        fwi: 0,
        riskLabel: "",
        fuelType: "",
        windFromName: "KD",
        windMs: 4.0,
        blowToRad: 3.9,
        embers: [],
        smoke: []
      };

      this.quake = {
        active: false,       // Geriye dönük uyumluluk: olay yüklü mü?
        hasEvent: false,
        playing: false,
        lat: 37.288,
        lon: 37.043,
        epiX: 0,
        epiZ: 0,
        mag: 7.8,
        depthKm: 10,
        mechanism: "AUTO",
        elapsed: 0,
        maxSimSec: 180.0,
        timeScale: 5.0,      // 1x Gerçek Zamanlı · 5x Varsayılan · 15x Hızlı
        showShakeMap: true,
        showSiteVs30: false,
        showAftershocks: true,
        station: null,       // Canlı sismogramın izlediği istasyon { name, lat, lon, gm }
        impact: null
      };
      this.quakeClickMode = false;
      this.quakeMag = 7.4;
      this.quakeDepthKm = 12;
      this.quakeMechanism = "AUTO";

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
      this._contextLost = false;
      this._eventsBound = false;
      this._loopStarted = false;
      this._lastRenderedNow = 0;
      this._avgFrameMs = 8;

      this._animate = this._animate.bind(this);
      this._bootScene(0);
    }

    _acquireGLContext() {
      // Çift GPU'lu dizüstülerde (Intel + harici AMD/NVIDIA) "high-performance" PRIME geçişini tetikleyip
      // Linux'ta GPU çökmesine yol açabildiği için "low-power" / varsayılan bağlam tercih edilir.
      const candidates = [
        ["webgl", { antialias: true, alpha: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: false }],
        ["webgl", { antialias: false, alpha: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: false }],
        ["webgl2", { antialias: true, alpha: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: false }],
        ["webgl2", { antialias: false, alpha: false, failIfMajorPerformanceCaveat: false }],
        ["experimental-webgl", { antialias: false, alpha: false }]
      ];
      for (const [kind, opts] of candidates) {
        try {
          const ctx = this.canvas.getContext(kind, opts);
          if (ctx && !ctx.isContextLost()) {
            return ctx;
          }
        } catch (_) {}
      }
      return null;
    }

    _bootScene(attempt = 0) {
      this._initGL();
      if (!this.gl) {
        // Sayfa yenilemesinde tarayıcı önceki WebGL bağlamını serbest bırakırken kısa gecikmeli yeniden deneme
        if (attempt < 2) {
          setTimeout(() => this._bootScene(attempt + 1), attempt === 0 ? 220 : 600);
          return;
        }
        if (this.callbacks.onError) {
          this.callbacks.onError("Tarayıcınızda WebGL desteği bulunamadı; Uydu görünümünü kullanabilirsiniz.");
        }
        return;
      }

      this._buildTerrainMesh();
      this._buildCityBlocks();
      this._buildBorderLines();
      this._buildFaultLines();
      this._initWindParticles();
      this._initRainParticles();

      if (!this._eventsBound) {
        this._eventsBound = true;
        this._bindEvents();
        this.canvas.addEventListener("webglcontextlost", (e) => {
          e.preventDefault();
          this._contextLost = true;
        });
        this.canvas.addEventListener("webglcontextrestored", () => {
          this._contextLost = false;
          this._bootScene(0);
        });
        window.addEventListener("pagehide", () => {
          try {
            this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
          } catch (_) {}
        });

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
      }

      this.resize();
      this._updateAtmosphere();
      this.setLayer(this.activeLayer || "elev");

      if (!this._loopStarted) {
        this._loopStarted = true;
        this._startTime = performance.now();
        this._lastFrameTime = this._startTime;
        requestAnimationFrame(this._animate);
      }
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
      const gl = this._acquireGLContext();
      if (!gl) {
        this.gl = null;
        return;
      }
      this.gl = gl;
      this.isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
      this.hasUint32Idx = this.isWebGL2 || Boolean(gl.getExtension("OES_element_index_uint"));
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
        uQuakeOpts: gl.getUniformLocation(this.progTerrain, "uQuakeOpts"),
        uSatTex: gl.getUniformLocation(this.progTerrain, "uSatTex"),
        uSatBounds: gl.getUniformLocation(this.progTerrain, "uSatBounds"),
        uSatAlpha: gl.getUniformLocation(this.progTerrain, "uSatAlpha"),
        uSatWideTex: gl.getUniformLocation(this.progTerrain, "uSatWideTex"),
        uSatWideBounds: gl.getUniformLocation(this.progTerrain, "uSatWideBounds"),
        uSatWideAlpha: gl.getUniformLocation(this.progTerrain, "uSatWideAlpha"),
        uAtmos: gl.getUniformLocation(this.progTerrain, "uAtmos"),
        uTsunami: gl.getUniformLocation(this.progTerrain, "uTsunami"),
        uFire: gl.getUniformLocation(this.progTerrain, "uFire"),
        aPos: gl.getAttribLocation(this.progTerrain, "aPos"),
        aNormal: gl.getAttribLocation(this.progTerrain, "aNormal"),
        aColor: gl.getAttribLocation(this.progTerrain, "aColor"),
        aMeta: gl.getAttribLocation(this.progTerrain, "aMeta"),
        aTectonic: gl.getAttribLocation(this.progTerrain, "aTectonic"),
        aSeismic: gl.getAttribLocation(this.progTerrain, "aSeismic")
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
        uQuakeOpts: gl.getUniformLocation(this.progCity, "uQuakeOpts"),
        uAtmos: gl.getUniformLocation(this.progCity, "uAtmos"),
        uOsmBounds: gl.getUniformLocation(this.progCity, "uOsmBounds"),
        uOsmActive: gl.getUniformLocation(this.progCity, "uOsmActive"),
        aLocalPos: gl.getAttribLocation(this.progCity, "aLocalPos"),
        aCenter: gl.getAttribLocation(this.progCity, "aCenter"),
        aNormal: gl.getAttribLocation(this.progCity, "aNormal"),
        aColor: gl.getAttribLocation(this.progCity, "aColor"),
        aTectonic: gl.getAttribLocation(this.progCity, "aTectonic"),
        aCityInfo: gl.getAttribLocation(this.progCity, "aCityInfo"),
        aCitySeismic: gl.getAttribLocation(this.progCity, "aCitySeismic")
      };
      this.locLine = {
        uVP: gl.getUniformLocation(this.progLine, "uVP"),
        uExag: gl.getUniformLocation(this.progLine, "uExag"),
        uLineColor: gl.getUniformLocation(this.progLine, "uLineColor"),
        aLinePos: gl.getAttribLocation(this.progLine, "aLinePos")
      };

      // Canlı ArcGIS uydu + OSM yol kaplaması (TEXTURE0, 1024x1024 mipmap) ve gerçek OSM 3D bina/yol tamponları
      this.satTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.satTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
      this.satBounds = [0, 1, 0, 1];
      this.satAlpha = 0.0;
      this.satReadyKey = null;
      this.satActiveKey = null;
      this.satActiveCity = null;
      this.satBuildingCount = 0;
      this.osmRoadSegCount = 0;
      this.osmHasRealBuildings = false;
      this.osmZoomLoaded = 0;
      this.osmLabels = [];
      this.satCache = new Map();
      this.satInFlight = new Set();

      // Geniş ufuk (~30km x 30km) 1024x1024 ArcGIS uydu arka planı (TEXTURE1, mipmap)
      this.satWideTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.satWideTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
      this.satWideBounds = [0, 1, 0, 1];
      this.satWideAlpha = 0.0;
      this.satWideReadyKey = null;
      this.satWideActiveKey = null;
      this.satWideCache = new Map();
      this.satWideInFlight = new Set();
      this._satPendingKey = null;
      this._satPendingAt = 0;
      this._widePendingKey = null;
      this._widePendingAt = 0;

      this.satCityVertCount = 0;
      this.bufSatCityLocalPos = gl.createBuffer();
      this.bufSatCityCenters = gl.createBuffer();
      this.bufSatCityNormals = gl.createBuffer();
      this.bufSatCityColors = gl.createBuffer();
      this.bufSatCityTectonics = gl.createBuffer();
      this.bufSatCityInfos = gl.createBuffer();
      this.bufSatCitySeismic = gl.createBuffer();

      // Gerçek OSM 3D karayolu / bulvar / otoyol / köprü / raylı sistem şerit tamponları
      this.osmRoadVertCount = 0;
      this.bufOsmRoadLocalPos = gl.createBuffer();
      this.bufOsmRoadCenters = gl.createBuffer();
      this.bufOsmRoadNormals = gl.createBuffer();
      this.bufOsmRoadColors = gl.createBuffer();
      this.bufOsmRoadTectonics = gl.createBuffer();
      this.bufOsmRoadInfos = gl.createBuffer();
      this.bufOsmRoadSeismic = gl.createBuffer();

      // Gerçek 3D ağaçlar (çınar, çam, servi) ve 3D sokak aydınlatma direkleri tamponları
      this.osmPropVertCount = 0;
      this.osmTreeCount = 0;
      this.osmLampCount = 0;
      this.bufOsmPropLocalPos = gl.createBuffer();
      this.bufOsmPropCenters = gl.createBuffer();
      this.bufOsmPropNormals = gl.createBuffer();
      this.bufOsmPropColors = gl.createBuffer();
      this.bufOsmPropTectonics = gl.createBuffer();
      this.bufOsmPropInfos = gl.createBuffer();
      this.bufOsmPropSeismic = gl.createBuffer();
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

    /**
     * 340x160 3D arazi ağının (i00-i01-i10 / i01-i11-i10) üçgen düzlemiyle birebir örtüşen
     * barisentrik yüzey yüksekliği; 3D yol şeritleri ve gerçek OSM binaları eğimli yamaçlara tam oturur.
     */
    _sampleSurfaceElevNorm(lat, lon) {
      const { bbox, rows, cols, mask, elev } = this.grid;
      const rf = Math.max(0, Math.min(rows - 1, ((lat - bbox.lat_min) / (bbox.lat_max - bbox.lat_min)) * (rows - 1)));
      const cf = Math.max(0, Math.min(cols - 1, ((lon - bbox.lon_min) / (bbox.lon_max - bbox.lon_min)) * (cols - 1)));
      const r0 = Math.min(rows - 2, Math.floor(rf));
      const c0 = Math.min(cols - 2, Math.floor(cf));
      const r1 = r0 + 1;
      const c1 = c0 + 1;
      const dr = rf - r0;
      const dc = cf - c0;

      const nodeY = (r, c) => (mask[r][c] > 0 ? (Math.max(0, elev[r][c]) / 1000.0) * HEIGHT_UNIT : -0.008);
      const y00 = nodeY(r0, c0);
      const y01 = nodeY(r0, c1);
      const y10 = nodeY(r1, c0);
      const y11 = nodeY(r1, c1);

      if (dr + dc <= 1.0) {
        return y00 + dc * (y01 - y00) + dr * (y10 - y00);
      }
      return y11 + (1.0 - dc) * (y10 - y11) + (1.0 - dr) * (y01 - y11);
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
      this.seismicArr = new Float32Array(nVerts * 4);

      const baseYGrid = Array.from({ length: rows }, () => new Float32Array(cols));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          baseYGrid[r][c] = mask[r][c] > 0 ? (Math.max(0, elev[r][c]) / 1000.0) * HEIGHT_UNIT : -0.008;
        }
      }

      const computeTec = window.EarthSim?.computeTectonicWeights;
      const siteCache = window.EarthSim?.ensureVs30Cache ? window.EarthSim.ensureVs30Cache(this.grid) : null;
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
          metaArr[idx * 4 + 2] = elev[r][c];          // elev_m
          metaArr[idx * 4 + 3] = slope[r][c];         // slope_deg

          const tw = computeTec ? computeTec(lat, lon, elev[r][c]) : [1.0, 0.0, 0.0, 0.5];
          tecArr[idx * 4 + 0] = tw[0];
          tecArr[idx * 4 + 1] = tw[1];
          tecArr[idx * 4 + 2] = tw[2];
          tecArr[idx * 4 + 3] = tw[3];

          // Başlangıçta VS30 zemin sınıfı hazır olsun (deprem olmadan da Zemin Büyütme katmanı açılabilir!)
          this.seismicArr[idx * 4 + 0] = 0.0;
          this.seismicArr[idx * 4 + 1] = 0.0;
          this.seismicArr[idx * 4 + 2] = siteCache ? siteCache.vsNorm[idx] : 0.5;
          this.seismicArr[idx * 4 + 3] = 0.0;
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

      this.bufSeismic = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufSeismic);
      gl.bufferData(gl.ARRAY_BUFFER, this.seismicArr, gl.DYNAMIC_DRAW);

      this.bufIdx = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufIdx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    }

    _buildCityBlocks() {
      const gl = this.gl;
      this.cityVertexCount = 0;
      this.cityRanges = [];
      if (!window.EarthSim?.buildCityBlocksMesh || !this.provinces?.length) return;

      const mesh = window.EarthSim.buildCityBlocksMesh(
        this.provinces,
        (lat, lon) => this._sampleBaseElevNorm(lat, lon),
        lonToX,
        latToZ,
        this.grid
      );
      this.cityVertexCount = mesh.vertexCount;
      this.cityRanges = mesh.cityRanges || [];
      this.citySeismicArr = new Float32Array(this.cityVertexCount * 4);

      const makeBuf = (arr, usage = gl.STATIC_DRAW) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, arr, usage);
        return b;
      };
      this.bufCityLocalPos = makeBuf(mesh.localPos);
      this.bufCityCenters = makeBuf(mesh.centers);
      this.bufCityNormals = makeBuf(mesh.normals);
      this.bufCityColors = makeBuf(mesh.colors);
      this.bufCityTectonics = makeBuf(mesh.tectonics);
      this.bufCityInfos = makeBuf(mesh.cityInfos);
      this.bufCitySeismic = makeBuf(this.citySeismicArr, gl.DYNAMIC_DRAW);
    }

    _syncSatCitySeismic() {
      const gl = this.gl;
      if (!gl || !this.bufSatCitySeismic || this.satCityVertCount <= 0) return;
      const arr = new Float32Array(this.satCityVertCount * 4);
      const imp = this.quake?.hasEvent ? this.quake.impact : null;
      const pvId = this.satActiveCity?.id;
      const c = imp?.perCity && pvId != null ? imp.perCity.get(pvId) : null;
      if (c) {
        const vsN = Math.max(0, Math.min(1, (c.vs30 - 150) / 1350));
        for (let i = 0; i < this.satCityVertCount; i++) {
          const p4 = i * 4;
          arr[p4 + 0] = c.mmi;
          arr[p4 + 1] = c.tS;
          arr[p4 + 2] = c.pgaG;
          arr[p4 + 3] = vsN;
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufSatCitySeismic);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
    }

    _applySatelliteCityEntry(key, entry) {
      const gl = this.gl;
      if (!gl || !entry) return;
      this.satReadyKey = key;
      this.satBounds = entry.bounds;
      this.satActiveCity = entry.city;
      this.satBuildingCount = entry.buildingMesh?.buildingCount || 0;
      this.osmRoadSegCount = entry.roadMesh?.roadSegCount || 0;
      this.osmTreeCount = entry.propMesh?.treeCount || 0;
      this.osmLampCount = entry.propMesh?.lampCount || 0;
      this.osmHasRealBuildings = Boolean(entry.isRealOsm && entry.buildingMesh?.vertexCount > 0);
      this.osmZoomLoaded = entry.osmZoom || 12;
      this.osmLabels = entry.labels || [];

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.satTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, entry.canvas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);

      const upload = (buf, data) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      };

      if (entry.buildingMesh && entry.buildingMesh.vertexCount > 0) {
        const m = entry.buildingMesh;
        this.satCityVertCount = m.vertexCount;
        upload(this.bufSatCityLocalPos, m.localPos);
        upload(this.bufSatCityCenters, m.centers);
        upload(this.bufSatCityNormals, m.normals);
        upload(this.bufSatCityColors, m.colors);
        upload(this.bufSatCityTectonics, m.tectonics);
        upload(this.bufSatCityInfos, m.cityInfos);
        this._syncSatCitySeismic();
      } else {
        this.satCityVertCount = 0;
      }

      if (entry.roadMesh && entry.roadMesh.vertexCount > 0) {
        const r = entry.roadMesh;
        this.osmRoadVertCount = r.vertexCount;
        upload(this.bufOsmRoadLocalPos, r.localPos);
        upload(this.bufOsmRoadCenters, r.centers);
        upload(this.bufOsmRoadNormals, r.normals);
        upload(this.bufOsmRoadColors, r.colors);
        upload(this.bufOsmRoadTectonics, r.tectonics);
        upload(this.bufOsmRoadInfos, r.cityInfos);
        upload(this.bufOsmRoadSeismic, new Float32Array(r.vertexCount * 4));
      } else {
        this.osmRoadVertCount = 0;
      }

      if (entry.propMesh && entry.propMesh.vertexCount > 0) {
        const pr = entry.propMesh;
        this.osmPropVertCount = pr.vertexCount;
        upload(this.bufOsmPropLocalPos, pr.localPos);
        upload(this.bufOsmPropCenters, pr.centers);
        upload(this.bufOsmPropNormals, pr.normals);
        upload(this.bufOsmPropColors, pr.colors);
        upload(this.bufOsmPropTectonics, pr.tectonics);
        upload(this.bufOsmPropInfos, pr.cityInfos);
        upload(this.bufOsmPropSeismic, new Float32Array(pr.vertexCount * 4));
      } else {
        this.osmPropVertCount = 0;
      }
    }

    _loadSatelliteCity(key, osmZ, satZ, sx0, sy0, txOrigin, tyOrigin, tileSpan, cityObj, focusLat, focusLon) {
      if (this.satInFlight.has(key)) return;
      this.satInFlight.add(key);

      // 4x4 (1024x1024) ArcGIS uydu mozaiğinin kesin enlem/boylam sınırları (satZ = 13, 14, 15 veya ultra-yakın 16!)
      const nSat = Math.pow(2, satZ);
      const satLon = (x) => (x / nSat) * 360 - 180;
      const satLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / nSat))) * 180) / Math.PI;
      const bounds = [satLon(sx0), satLon(sx0 + 4), satLat(sy0 + 4), satLat(sy0)];

      const rawSatCanvas = document.createElement("canvas");
      rawSatCanvas.width = 1024;
      rawSatCanvas.height = 1024;
      const rawCtx = rawSatCanvas.getContext("2d", { willReadFrequently: true });
      rawCtx.fillStyle = "#1a222c";
      rawCtx.fillRect(0, 0, 1024, 1024);

      const satJobs = [];
      let loadedSatTiles = 0;
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${satZ}/${sy0 + dy}/${sx0 + dx}`;
          satJobs.push(
            new Promise((resolve) => {
              const img = new Image();
              img.crossOrigin = "anonymous";
              img.onload = () => {
                rawCtx.drawImage(img, dx * 256, dy * 256, 256, 256);
                loadedSatTiles++;
                resolve();
              };
              img.onerror = () => resolve();
              img.src = url;
            })
          );
        }
      }

      const minTx = Math.floor(txOrigin);
      const maxTx = Math.floor(txOrigin + tileSpan - 0.0001);
      const minTy = Math.floor(tyOrigin);
      const maxTy = Math.floor(tyOrigin + tileSpan - 0.0001);
      const osmPromise = window.OsmCityEngine?.fetchOsmTilesInRect
        ? window.OsmCityEngine.fetchOsmTilesInRect(osmZ, minTx, maxTx, minTy, maxTy)
        : window.OsmCityEngine?.fetchOsmTileBlock
          ? window.OsmCityEngine.fetchOsmTileBlock(osmZ, minTx, minTy)
          : Promise.resolve([]);

      Promise.all([Promise.all(satJobs), osmPromise]).then(([, osmTiles]) => {
        this.satInFlight.delete(key);
        const hasSat = loadedSatTiles >= 8;
        const hasOsm = Array.isArray(osmTiles) && osmTiles.length > 0;
        if (!hasSat && !hasOsm) return;

        // Ham uydu kopyasını çatı rengi ve ağaç tespiti için koru; son kaplamaya gerçek OSM yollarını işle
        const displayCanvas = document.createElement("canvas");
        displayCanvas.width = 1024;
        displayCanvas.height = 1024;
        const dispCtx = displayCanvas.getContext("2d");
        dispCtx.drawImage(rawSatCanvas, 0, 0);

        if (hasOsm && window.OsmCityEngine?.renderOsmRoadsToCanvas) {
          window.OsmCityEngine.renderOsmRoadsToCanvas(dispCtx, osmTiles, txOrigin, tyOrigin, 1024, osmZ, tileSpan);
        }

        let buildingMesh = null;
        let roadMesh = null;
        let propMesh = null;
        let labels = [];
        let isRealOsm = false;

        if ((hasOsm || (hasSat && osmZ >= 13)) && window.OsmCityEngine?.buildRealOsmCityData) {
          const osmRes = window.OsmCityEngine.buildRealOsmCityData(
            hasOsm ? osmTiles : [],
            hasSat ? rawSatCanvas : null,
            txOrigin,
            tyOrigin,
            osmZ,
            bounds,
            (lat, lon) => this._sampleSurfaceElevNorm(lat, lon),
            lonToX,
            latToZ,
            window.EarthSim?.computeTectonicWeights || null,
            { tileSpan, focusLat, focusLon }
          );
          if (osmRes) {
            buildingMesh = osmRes.buildingMesh;
            roadMesh = osmRes.roadMesh;
            propMesh = osmRes.propMesh || null;
            labels = osmRes.labels || [];
            isRealOsm = Boolean(buildingMesh && buildingMesh.vertexCount > 0);
          }
        }

        // Çevrimdışı veya z=12 bölgesel görünümde yedek uydu-piksel 3D binaları üret
        if (!buildingMesh && hasSat && window.EarthSim?.buildSatelliteCityMesh) {
          buildingMesh = window.EarthSim.buildSatelliteCityMesh(
            rawSatCanvas,
            bounds,
            this.grid,
            (lat, lon) => this._sampleSurfaceElevNorm(lat, lon),
            lonToX,
            latToZ,
            cityObj
          );
        }

        const entry = {
          canvas: displayCanvas,
          bounds,
          buildingMesh,
          roadMesh,
          propMesh,
          labels,
          isRealOsm,
          osmZoom: osmZ,
          city: cityObj
        };
        if (this.satCache.size >= 12) {
          const oldest = this.satCache.keys().next().value;
          this.satCache.delete(oldest);
        }
        this.satCache.set(key, entry);
        if (this.satActiveKey === key) {
          this._applySatelliteCityEntry(key, entry);
        }
      });
    }

    _applyWideSatelliteEntry(key, entry) {
      if (!this.gl || !entry) return;
      const gl = this.gl;
      this.satWideBounds = entry.bounds;
      this.satWideReadyKey = key;

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.satWideTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, entry.canvas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.activeTexture(gl.TEXTURE0);
    }

    _loadWideSatelliteBackdrop(key, wideZ, wx0, wy0) {
      if (this.satWideInFlight.has(key)) return;
      this.satWideInFlight.add(key);

      const nW = Math.pow(2, wideZ);
      const tileLon = (x) => (x / nW) * 360 - 180;
      const tileLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / nW))) * 180) / Math.PI;
      const bounds = [tileLon(wx0), tileLon(wx0 + 4), tileLat(wy0 + 4), tileLat(wy0)];

      const canvas = document.createElement("canvas");
      canvas.width = 1024;
      canvas.height = 1024;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#182420";
      ctx.fillRect(0, 0, 1024, 1024);

      const jobs = [];
      let loaded = 0;
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${wideZ}/${wy0 + dy}/${wx0 + dx}`;
          jobs.push(
            new Promise((resolve) => {
              const img = new Image();
              img.crossOrigin = "anonymous";
              img.onload = () => {
                ctx.drawImage(img, dx * 256, dy * 256, 256, 256);
                loaded++;
                resolve();
              };
              img.onerror = () => resolve();
              img.src = url;
            })
          );
        }
      }

      Promise.all(jobs).then(() => {
        this.satWideInFlight.delete(key);
        if (loaded < 8) return;
        const entry = { canvas, bounds };
        if (this.satWideCache.size >= 12) {
          const oldest = this.satWideCache.keys().next().value;
          this.satWideCache.delete(oldest);
        }
        this.satWideCache.set(key, entry);
        if (this.satWideActiveKey === key) {
          this._applyWideSatelliteEntry(key, entry);
        }
      });
    }

    _updateWideSatelliteBackdrop(tLat, tLon, goalDist, nowMs) {
      // Yakınlaştırma mesafesine göre 5 kademeli canlı uydu ufku (240km -> 120km -> 60km -> 30km -> 15km)
      const wideZ = goalDist < 0.08 ? 13 : goalDist < 0.55 ? 12 : goalDist < 1.35 ? 11 : goalDist < 3.10 ? 10 : 9;
      const nW = Math.pow(2, wideZ);
      const fx = ((tLon + 180) / 360) * nW;
      const rad = (tLat * Math.PI) / 180;
      const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * nW;
      const wx0 = Math.floor(fx - 1.5);
      const wy0 = Math.floor(fy - 1.5);
      const wideKey = `wide_${wideZ}_${wx0}_${wy0}`;

      if (this.satWideActiveKey === wideKey) return;
      if (this.satWideCache.has(wideKey)) {
        this.satWideActiveKey = wideKey;
        this._widePendingKey = null;
        this._applyWideSatelliteEntry(wideKey, this.satWideCache.get(wideKey));
        return;
      }

      if (this.satWideReadyKey !== null) {
        if (this._widePendingKey !== wideKey) {
          this._widePendingKey = wideKey;
          this._widePendingAt = nowMs;
          return;
        }
        if (nowMs - this._widePendingAt < 100) return;
      }

      this._widePendingKey = null;
      this.satWideActiveKey = wideKey;
      this._loadWideSatelliteBackdrop(wideKey, wideZ, wx0, wy0);
    }

    _updateSatelliteCityDetail() {
      const effDist = Math.min(this.cam.dist, this.cam.goalDist);
      const isPresent = Math.abs(this.geoTimeMy) < 0.45;
      const wantWide = effDist < 7.6 && isPresent;
      const wantDetail = this.showCities && effDist < 5.6 && isPresent;

      const targetWideAlpha = wantWide && this.satWideReadyKey
        ? Math.max(0, Math.min(0.95, ((7.5 - this.cam.dist) / 2.2) * 0.95))
        : 0.0;
      const targetAlpha = wantDetail && this.satReadyKey
        ? Math.max(0, Math.min(0.96, ((5.55 - this.cam.dist) / 2.0) * 0.96))
        : 0.0;
      this.satWideAlpha += (targetWideAlpha - this.satWideAlpha) * 0.24;
      this.satAlpha += (targetAlpha - this.satAlpha) * 0.24;
      if (!wantWide && !wantDetail) return;

      const tLat = zToLat(this.cam.goalTarget[2]);
      const tLon = xToLon(this.cam.goalTarget[0]);
      if (tLat < 35.4 || tLat > 42.4 || tLon < 25.4 || tLon > 45.2) return;

      const nowMs = performance.now();

      if (wantWide) {
        this._updateWideSatelliteBackdrop(tLat, tLon, this.cam.goalDist, nowMs);
      }

      let nearest = null;
      let bestD = 1e9;
      for (const pv of this.provinces || []) {
        const d = Math.hypot((pv.lat - tLat) * 111.2, (pv.lon - tLon) * 86.0);
        if (d < bestD) {
          bestD = d;
          nearest = pv;
        }
      }
      const cityObj = nearest && bestD <= 32
        ? nearest
        : { id: nearest?.id || 0, name: nearest ? `${nearest.name} Çevresi` : "Seçili Bölge", isRemote: true };
      if (!this.satActiveCity || !wantDetail) {
        this.satActiveCity = cityObj;
      }

      if (!wantDetail) return;

      // 4 kademeli gerçek zamanlı şehir çözünürlüğü (daima tam zoomlanan noktaya hizalı!):
      //  - goalDist < 0.0155 -> ULTRA-YAKIN SOKAK: z=16 uydu (1.9km x 1.9km, 2x keskin!) + 6.000 gerçek 3D bina + 3.000 ağaç + sokak lambaları
      //  - goalDist < 1.15   -> ŞEHİR ÇEKİRDEĞİ: z=15 uydu (3.8km x 3.8km, ufka kadar eksiksiz!) + 6.000 gerçek 3D bina + 3.200 ağaç + yollar
      //  - goalDist < 2.85   -> İLÇE: z=14 uydu (7.6km) + 1.800 gerçek 3D bina + 1.200 ağaç + yollar
      //  - goalDist < 5.60   -> BÖLGESEL: z=13 uydu + otoyol/çevre yolu/köprü ağı
      let osmZ, satZ, sx0, sy0, txOrigin, tyOrigin, tileSpan, key;
      const rad = (tLat * Math.PI) / 180;
      const mercY = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;

      if (this.cam.goalDist < 0.0155) {
        osmZ = 14;
        satZ = 16;
        const n16 = 65536;
        const fx16 = ((tLon + 180) / 360) * n16;
        const fy16 = mercY * n16;
        sx0 = Math.floor(fx16 - 1.5);
        sy0 = Math.floor(fy16 - 1.5);
        txOrigin = sx0 / 4;
        tyOrigin = sy0 / 4;
        tileSpan = 1.0;
        key = `osm16_${sx0}_${sy0}`;
      } else {
        osmZ = this.cam.goalDist < 1.15 ? 14 : this.cam.goalDist < 2.85 ? 13 : 12;
        satZ = osmZ + 1;
        const n = Math.pow(2, osmZ);
        const fx = ((tLon + 180) / 360) * n;
        const fy = mercY * n;
        const tx0 = Math.floor(fx - 0.5);
        const ty0 = Math.floor(fy - 0.5);
        sx0 = tx0 * 2;
        sy0 = ty0 * 2;
        txOrigin = tx0;
        tyOrigin = ty0;
        tileSpan = 2.0;
        key = `osm_${osmZ}_${tx0}_${ty0}`;
      }

      if (this.satActiveKey === key) return;
      if (this.satCache.has(key)) {
        this.satActiveKey = key;
        this._satPendingKey = null;
        this._applySatelliteCityEntry(key, this.satCache.get(key));
        return;
      }

      if (this.satReadyKey !== null) {
        if (this._satPendingKey !== key) {
          this._satPendingKey = key;
          this._satPendingAt = nowMs;
          return;
        }
        if (nowMs - this._satPendingAt < 100) return;
      }

      this._satPendingKey = null;
      this.satActiveKey = key;
      this._loadSatelliteCity(key, osmZ, satZ, sx0, sy0, txOrigin, tyOrigin, tileSpan, cityObj, tLat, tLon);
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
      const dist = Math.max(0.009, this.cam?.dist || 6.0);
      const camLat = zToLat(this.cam?.target?.[2] ?? 0.06);
      const camLon = xToLon(this.cam?.target?.[0] ?? 0.0);
      const spanLat = Math.min(2.6, Math.max(0.0032, dist * 0.44));
      const spanLon = spanLat / COS_CENTER;

      if (this.rain.localized) {
        const dCamStorm = Math.hypot(
          lonToX(camLon) - lonToX(this.rain.centerLon),
          latToZ(camLat) - latToZ(this.rain.centerLat)
        );
        const nearStorm = dCamStorm <= this.rain.radiusWorld * 1.15;
        const cLat = nearStorm ? camLat : this.rain.centerLat;
        const cLon = nearStorm ? camLon : this.rain.centerLon;
        const maxR = nearStorm ? Math.min(spanLat * 1.15, this.rain.radiusWorld * 0.92) : Math.min(2.15, this.rain.radiusWorld * 0.92);
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * maxR;
        d.lat = cLat + Math.sin(ang) * rad;
        d.lon = cLon + (Math.cos(ang) * rad) / COS_CENTER;
      } else {
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * 1.18;
        d.lat = Math.max(35.3, Math.min(42.3, camLat + Math.sin(ang) * rad * spanLat));
        d.lon = Math.max(25.3, Math.min(45.2, camLon + Math.cos(ang) * rad * spanLon));
      }

      const surf = Math.max(0, this._sampleSurfaceElevNorm(d.lat, d.lon)) * this.exag;
      const colH = Math.max(0.0035, dist * (0.46 + Math.random() * 0.34));
      const top = surf + colH;
      d.y = randomY ? surf + Math.random() * colH : top;
      d.speed = Math.max(0.006, dist * (0.44 + Math.random() * 0.28));
      d.len = Math.max(0.00018, dist * (0.011 + Math.random() * 0.010));
      d.spawnDist = dist;
    }

    _initRainParticles() {
      this.rainDrops = [];
      this.rainSplashes = [];
      const count = 420;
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
      const dT = this.scenarioDeltaTempC || 0;
      const dP = this.scenarioDeltaPrecipPct || 0;
      const pMult = Math.max(0.4, 1 + dP / 100);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (mask[r][c] === 0) {
            this.colorArr[idx * 3 + 0] = 0.05;
            this.colorArr[idx * 3 + 1] = 0.14;
            this.colorArr[idx * 3 + 2] = 0.26;
          } else {
            let sampleVal = source2D[r][c];
            if (layerKey === "temp" && dT !== 0) {
              sampleVal += dT;
            } else if (layerKey === "precip" && dP !== 0) {
              sampleVal = Math.max(80, sampleVal * pMult);
            }
            let rgb = lerpColor(pal.stops, sampleVal);
            // Fiziki topoğrafya katmanında nemli orman kuşaklarına doğal yeşil, kurak havzalara step beji harmanla
            if (layerKey === "elev" && source2D[r][c] < 2100) {
              const effPrecip = Math.max(80, precip[r][c] * pMult);
              const effTemp = temp[r][c] + dT;
              const warmDryFactor = dT > 0 ? Math.max(0.55, 1 - dT * 0.11) : 1;
              const lush = Math.max(0, Math.min(1, (effPrecip - 580) / 1100)) * warmDryFactor;
              const arid = Math.max(0, Math.min(1, (430 + dT * 28 - effPrecip) / 180)) * (effTemp > 9 ? 1 : 0.45);
              const forestTint = [0.16, 0.44, 0.24];
              const steppeTint = [0.80, 0.71, 0.50];
              rgb = [
                rgb[0] * (1 - lush * 0.38) + forestTint[0] * (lush * 0.38),
                rgb[1] * (1 - lush * 0.38) + forestTint[1] * (lush * 0.38),
                rgb[2] * (1 - lush * 0.38) + forestTint[2] * (lush * 0.38)
              ];
              rgb = [
                rgb[0] * (1 - arid * 0.34) + steppeTint[0] * (arid * 0.34),
                rgb[1] * (1 - arid * 0.34) + steppeTint[1] * (arid * 0.34),
                rgb[2] * (1 - arid * 0.34) + steppeTint[2] * (arid * 0.34)
              ];
              if (dT > 0.05) {
                const heatTint = Math.min(0.24, (dT / 3.0) * (effTemp > 13 ? 0.24 : 0.12));
                const ochre = [0.83, 0.65, 0.42];
                rgb = [
                  rgb[0] * (1 - heatTint) + ochre[0] * heatTint,
                  rgb[1] * (1 - heatTint) + ochre[1] * heatTint,
                  rgb[2] * (1 - heatTint) + ochre[2] * heatTint
                ];
              }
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
        let legendPal = pal;
        if (dT !== 0 || dP !== 0) {
          const scenTags = [];
          if (dT !== 0) scenTags.push(`+${dT.toFixed(1)}°C`);
          if (dP !== 0) scenTags.push(`${dP > 0 ? "+" : ""}%${dP} yağış`);
          if (layerKey === "temp" || layerKey === "precip" || layerKey.startsWith("ai_")) {
            legendPal = { ...pal, title: `${pal.title} · 2035 (${scenTags.join(" ")})` };
          }
        }
        this.callbacks.onLegendChange(legendPal);
      }
    }

    setClimateScenario(deltaTempC = 0, deltaPrecipPct = 0, redraw = true) {
      this.scenarioDeltaTempC = Number(deltaTempC) || 0;
      this.scenarioDeltaPrecipPct = Number(deltaPrecipPct) || 0;
      if (redraw) this.setLayer(this.activeLayer);
    }

    setAiGrids(nextAiGrids) {
      this.aiGrids = nextAiGrids;
      this.setLayer(this.activeLayer);
    }

    setSuitabilityFilter(filterOrNull) {
      this.suitabilityFilter = filterOrNull && filterOrNull.active ? { ...filterOrNull } : null;
      this.setLayer(this.activeLayer);
    }

    _updateAtmosphere() {
      const h = ((this.timeOfDay % 24) + 24) % 24;
      const month = Math.max(1, Math.min(12, Number(this.seasonMonth) || 5));
      // 13:30 + Mayıs varsayılanında klasik canlı kartografik ışık açısını koru
      const isDefaultMidday = Math.abs(h - 13.5) < 0.25 && Math.abs(month - 5) <= 1;
      const seasonTilt = Math.cos(((month - 6.5) / 12) * Math.PI * 2); // -1 Kış .. +1 Yaz

      // Güneş yüksekliği (sinElev): -1 gece yarısı, 0 şafak/batım (~06:00 & ~19:00), +1 öğle
      const solarAngle = ((h - 12.5) / 12) * Math.PI;
      const sinElev = Math.cos(solarAngle) * (0.76 + seasonTilt * 0.14) + seasonTilt * 0.12;
      const elevDeg = Math.asin(Math.max(-1, Math.min(1, sinElev))) * (180 / Math.PI);

      // Gündüz parlaklığı (0.14 ayışığı gece -> 1.0 parlak gündüz) & altın saat sıcaklığı
      const dayT = Math.max(0, Math.min(1, (elevDeg + 8) / 26));
      const smoothDay = dayT * dayT * (3 - 2 * dayT);
      this.atmos.daylight = 0.14 + 0.86 * smoothDay;

      const twi = Math.exp(-Math.pow((elevDeg - 4.0) / 10.5, 2));
      this.atmos.twilight = Math.max(0, Math.min(1, twi));

      if (isDefaultMidday) {
        this.sunDir[0] = -0.56;
        this.sunDir[1] = 0.68;
        this.sunDir[2] = -0.47;
      } else if (elevDeg <= -2) {
        // Gece: hafif kuzey-batı ayışığı rölyefi (dağ siluetleri gece de 3D seçilsin)
        this.sunDir[0] = -0.48;
        this.sunDir[1] = 0.56;
        this.sunDir[2] = -0.52;
      } else {
        const clampedElev = Math.max(10, Math.min(76, elevDeg)) * (Math.PI / 180);
        // Doğu (+X) sabah -> Güney (+Z) öğle -> Batı (-X) akşam
        const azRad = ((h - 12.5) / 12) * Math.PI;
        const cosE = Math.cos(clampedElev);
        this.sunDir[0] = -Math.sin(azRad) * cosE;
        this.sunDir[1] = Math.sin(clampedElev);
        this.sunDir[2] = -Math.cos(azRad) * cosE * 0.72 - 0.18;
      }
    }

    setTimeOfDay(hour, autoCycle = null) {
      if (hour !== null && hour !== undefined) {
        this.timeOfDay = ((Number(hour) % 24) + 24) % 24;
      }
      if (autoCycle !== null) {
        this.dayCyclePlaying = Boolean(autoCycle);
      }
      this._updateAtmosphere();
      if (this.callbacks.onAtmosphereUpdate) {
        this.callbacks.onAtmosphereUpdate({
          timeOfDay: this.timeOfDay,
          dayCyclePlaying: this.dayCyclePlaying,
          seasonMonth: this.seasonMonth,
          daylight: this.atmos.daylight
        });
      }
    }

    setSeasonMonth(month) {
      this.seasonMonth = Math.max(1, Math.min(12, Math.round(Number(month) || 5)));
      this._updateAtmosphere();
      if (this.callbacks.onAtmosphereUpdate) {
        this.callbacks.onAtmosphereUpdate({
          timeOfDay: this.timeOfDay,
          dayCyclePlaying: this.dayCyclePlaying,
          seasonMonth: this.seasonMonth,
          daylight: this.atmos.daylight
        });
      }
    }

    setDroughtLevel(val) {
      this.droughtLevel = Math.max(0, Math.min(1, Number(val) || 0));
    }

    setSunSeason(seasonNorm) {
      // Geriye dönük uyumluluk (-1: Ocak Kış · 0: Mayıs · +1: Temmuz Yaz)
      this.sunSeason = Math.max(-1, Math.min(1, Number(seasonNorm) || 0));
      const mappedMonth = Math.round(4.5 + this.sunSeason * 3.0);
      this.setSeasonMonth(mappedMonth);
    }

    setLiveEarthquakes(events, show = true) {
      this.liveQuakes = Array.isArray(events) ? events : [];
      this.showLiveQuakes = Boolean(show && this.liveQuakes.length > 0);
    }

    setFireClickMode(on) {
      this.fire.clickMode = Boolean(on);
      if (this.fire.clickMode) this.quakeClickMode = false;
      this.canvas.style.cursor = this.fire.clickMode || this.quakeClickMode ? "crosshair" : "";
    }

    igniteFire(lat, lon, opts = {}) {
      const E = window.EarthSim;
      const haz = E?.computeFireHazardAt
        ? E.computeFireHazardAt(this.grid, lat, lon, {
            seasonMonth: this.seasonMonth,
            scenarioDeltaTempC: opts.scenarioDeltaTempC || 0,
            scenarioDeltaPrecipPct: opts.scenarioDeltaPrecipPct || 0,
            fuel: opts.fuel
          })
        : {
            lat, lon, isSea: false, fwi: 72, riskLabel: "Yüksek", fuelType: "Kızılçam",
            spreadMPM: 22, windMs: 4.5, windFromName: "KD", blowToRad: 3.9
          };
      if (haz.isSea) return null;

      this.fire.active = true;
      this.fire.extinguished = false;
      this.fire.suppressedByRain = false;
      this.fire.lat = lat;
      this.fire.lon = lon;
      this.fire.name = opts.name || `${lat.toFixed(2)}°K, ${lon.toFixed(2)}°D`;
      this.fire.radiusKm = 2.4;
      this.fire.maxRadiusKm = Math.max(10, Math.min(26, 9 + (haz.fwi / 100) * 16));
      this.fire.intensity = 0.88;
      this.fire.burntHa = 180;
      this.fire.spreadMPM = haz.spreadMPM;
      this.fire.fwi = haz.fwi;
      this.fire.riskLabel = haz.riskLabel;
      this.fire.fuelType = haz.fuelType;
      this.fire.windFromName = haz.windFromName;
      this.fire.windMs = haz.windMs;
      this.fire.blowToRad = haz.blowToRad;
      this.fire.embers = [];
      this.fire.smoke = [];

      // Başlangıç kıvılcım ve duman parçacıkları
      for (let i = 0; i < 42; i++) {
        this.fire.embers.push({
          ang: Math.random() * Math.PI * 2,
          radFrac: 0.55 + Math.random() * 0.50,
          h: Math.random() * 0.24,
          spd: 0.14 + Math.random() * 0.20,
          life: Math.random()
        });
      }
      for (let i = 0; i < 28; i++) {
        this.fire.smoke.push({
          age: Math.random() * 4.5,
          maxAge: 3.8 + Math.random() * 2.2,
          jitterX: (Math.random() - 0.5) * 0.08,
          jitterZ: (Math.random() - 0.5) * 0.08,
          size: 10 + Math.random() * 14
        });
      }
      if (this.callbacks.onFireTick) this.callbacks.onFireTick(this.fire);
      return this.fire;
    }

    clearFire() {
      this.fire.active = false;
      this.fire.extinguished = false;
      this.fire.suppressedByRain = false;
      this.fire.radiusKm = 0;
      this.fire.intensity = 0;
      this.fire.burntHa = 0;
      this.fire.embers = [];
      this.fire.smoke = [];
      if (this.callbacks.onFireTick) this.callbacks.onFireTick(this.fire);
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

    flyTo(lat, lon, zoomDist = 5.5, pitch = 0.80, yaw = null) {
      const x = lonToX(lon);
      const z = latToZ(lat);
      const clampedDist = Math.max(0.009, Math.min(19.5, Number(zoomDist) || 5.5));
      const surfY = Math.max(0, this._sampleSurfaceElevNorm(lat, lon)) * this.exag;
      const targetY = clampedDist < 3.6 ? surfY : surfY * 0.55;
      const jumpXZ = Math.hypot(x - this.cam.target[0], z - this.cam.target[2]);
      if (jumpXZ > 0.35 && clampedDist < 0.8 && this.cam.dist < 1.6) {
        this.cam.dist = Math.max(this.cam.dist, 1.85);
      }
      this.cam.goalTarget = [x, targetY, z];
      this.cam.goalDist = clampedDist;
      this.cam.goalPitch = Math.max(0.24, Math.min(1.48, pitch));
      if (yaw !== null && Number.isFinite(yaw)) {
        this.cam.goalYaw = yaw;
      }
    }

    flyToCityStreet(lat, lon, zoomDist = 0.038, pitch = 0.54, yaw = null) {
      this.flyTo(lat, lon, zoomDist, pitch, yaw);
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
      if (opts.intensity !== undefined && Number.isFinite(Number(opts.intensity))) {
        this.rain.intensity = Math.max(0, Math.min(1, Number(opts.intensity)));
      }
      if (opts.localized !== undefined) {
        this.rain.localized = Boolean(opts.localized);
        this.rain.radiusWorld = this.rain.localized ? 2.25 : 99.0;
      }
      if (Number.isFinite(opts.centerLat) && Number.isFinite(opts.centerLon)) {
        this.rain.centerLat = opts.centerLat;
        this.rain.centerLon = opts.centerLon;
      }
      if (this.rain.active) {
        for (let i = 0; i < this.rainDrops.length; i++) {
          this._respawnRainDrop(this.rainDrops[i], true);
        }
      } else {
        this.rainSplashes.length = 0;
        this.lightningFlash = 0;
        this.lightningBolt = null;
      }
    }

    setQuakeClickMode(on, mag = null, depthKm = null, mechanism = null) {
      this.quakeClickMode = Boolean(on);
      if (mag !== null) this.quakeMag = Math.max(4.0, Math.min(8.5, Number(mag)));
      if (depthKm !== null) this.quakeDepthKm = Math.max(5, Math.min(55, Number(depthKm)));
      if (mechanism !== null) this.quakeMechanism = mechanism || "AUTO";
      this.canvas.style.cursor = this.quakeClickMode ? "crosshair" : "";
    }

    setQuakeSpeed(timeScale) {
      this.quake.timeScale = Math.max(0.5, Math.min(30, Number(timeScale) || 5.0));
    }

    setQuakePlayback(playing, restartIfEnded = false) {
      if (!this.quake.hasEvent) return;
      if (playing && (restartIfEnded || this.quake.elapsed >= this.quake.maxSimSec - 0.5)) {
        this.quake.elapsed = 0.0;
      }
      this.quake.playing = Boolean(playing);
      if (this.callbacks.onQuakeTick) {
        this.callbacks.onQuakeTick(this.quake);
      }
    }

    setQuakeTime(sec) {
      if (!this.quake.hasEvent) return;
      this.quake.elapsed = Math.max(0, Math.min(this.quake.maxSimSec, Number(sec) || 0));
      if (this.callbacks.onQuakeTick) {
        this.callbacks.onQuakeTick(this.quake);
      }
    }

    setQuakeOverlays(opts = {}) {
      if (opts.showShakeMap !== undefined) this.quake.showShakeMap = Boolean(opts.showShakeMap);
      if (opts.showSiteVs30 !== undefined) this.quake.showSiteVs30 = Boolean(opts.showSiteVs30);
      if (opts.showAftershocks !== undefined) this.quake.showAftershocks = Boolean(opts.showAftershocks);
    }

    setQuakeStation(lat, lon, label = null) {
      if (!this.quake.hasEvent || !this.quake.impact?.rupture || !window.EarthSim) return null;
      const site = window.EarthSim.sampleTerrainSite(this.grid, lat, lon);
      const gm = window.EarthSim.computeGroundMotionAtSite(this.quake.impact.rupture, lat, lon, site);
      // En yakın il adını bul (etiket verilmediyse)
      let name = label;
      if (!name && this.provinces?.length) {
        let bestPv = null, bestD = Infinity;
        for (const pv of this.provinces) {
          const d = Math.hypot(pv.lat - lat, (pv.lon - lon) * COS_CENTER);
          if (d < bestD) { bestD = d; bestPv = pv; }
        }
        name = bestPv ? bestPv.name : `${lat.toFixed(2)}°K, ${lon.toFixed(2)}°D`;
      }
      this.quake.station = { name, lat, lon, gm };
      if (this.callbacks.onQuakeTick) {
        this.callbacks.onQuakeTick(this.quake);
      }
      return this.quake.station;
    }

    triggerEarthquake(lat, lon, mag = 7.4, depthKm = 12, opts = {}) {
      const m = Math.max(4.0, Math.min(8.5, Number(mag) || 7.4));
      const d = Math.max(5, Math.min(55, Number(depthKm) || 12));
      this.quakeMag = m;
      this.quakeDepthKm = d;
      if (opts.mechanism) this.quakeMechanism = opts.mechanism;

      const E = window.EarthSim;
      const impact = E?.computeEarthquakeImpact
        ? E.computeEarthquakeImpact(lat, lon, m, d, this.provinces, {
            grid: this.grid,
            faultId: opts.faultId || null,
            mechanism: opts.mechanism || this.quakeMechanism || "AUTO",
            ruptureLengthKm: opts.ruptureLengthKm || null,
            bilateralBias: opts.bilateralBias != null ? opts.bilateralBias : null,
            focusStation: opts.focusStation || null,
            note: opts.note || null
          })
        : null;

      // 1) 340x160 GPU ShakeMap + S-dalgası varış süresi + Sıvılaşma tamponunu güncelle
      if (impact?.rupture && E?.buildShakeMapAttributeArray && this.gl && this.bufSeismic) {
        E.buildShakeMapAttributeArray(this.grid, impact.rupture, this.seismicArr);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.bufSeismic);
        this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.seismicArr);
      }

      // 2) 81 İl 3D Şehir Blokları için gerçekçi per-city MMI, tS, PGA, VS30 tamponunu güncelle
      if (impact?.perCity && this.cityRanges?.length && this.gl && this.bufCitySeismic) {
        for (const rg of this.cityRanges) {
          const c = impact.perCity.get(rg.id);
          const mmi = c ? c.mmi : 1.0;
          const tS = c ? c.tS : 999.0;
          const pga = c ? c.pgaG : 0.0;
          const vsN = c ? Math.max(0, Math.min(1, (c.vs30 - 150) / 1350)) : 0.5;
          const endV = rg.startVert + rg.count;
          for (let v = rg.startVert; v < endV; v++) {
            const p4 = v * 4;
            this.citySeismicArr[p4 + 0] = mmi;
            this.citySeismicArr[p4 + 1] = tS;
            this.citySeismicArr[p4 + 2] = pga;
            this.citySeismicArr[p4 + 3] = vsN;
          }
        }
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.bufCitySeismic);
        this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.citySeismicArr);
      }

      const maxAfterSec = impact?.aftershocks?.length
        ? impact.aftershocks[impact.aftershocks.length - 1].triggerSec + 18
        : 120;
      const maxSimSec = Math.max(150, Math.min(240, maxAfterSec));

      this.quake.active = true;
      this.quake.hasEvent = true;
      this.quake.playing = true;
      this.quake.lat = impact ? impact.hypoLat : lat;
      this.quake.lon = impact ? impact.hypoLon : lon;
      this.quake.epiX = lonToX(this.quake.lon);
      this.quake.epiZ = latToZ(this.quake.lat);
      this.quake.mag = m;
      this.quake.depthKm = d;
      this.quake.elapsed = 0.0;
      this.quake.maxSimSec = maxSimSec;
      this.quake.impact = impact;
      this._syncSatCitySeismic();

      // İzlenen sismogram istasyonunu belirle (senaryo odak şehri veya en yakın/en çok etkilenen il)
      const stTarget = opts.stationTarget || impact?.focusStation || (impact?.topAffected?.[0]
        ? { name: impact.topAffected[0].name, lat: impact.topAffected[0].lat, lon: impact.topAffected[0].lon }
        : { name: "Merkez Üssü", lat: this.quake.lat, lon: this.quake.lon });
      this.setQuakeStation(stTarget.lat, stTarget.lon, stTarget.name);

      if (this.callbacks.onQuakeTriggered) {
        this.callbacks.onQuakeTriggered(impact, this.quake);
      }
      return impact;
    }

    clearEarthquake() {
      this.quake.active = false;
      this.quake.hasEvent = false;
      this.quake.playing = false;
      this.quake.elapsed = 0;
      this.quake.impact = null;
      this.quake.station = null;
      if (this.gl && this.bufSeismic && this.seismicArr) {
        // VS30 kanalını (z) koru, MMI ve sıvılaşmayı sıfırla
        for (let i = 0; i < this.seismicArr.length; i += 4) {
          this.seismicArr[i + 0] = 0.0;
          this.seismicArr[i + 1] = 0.0;
          this.seismicArr[i + 3] = 0.0;
        }
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.bufSeismic);
        this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.seismicArr);
      }
      if (this.gl && this.bufCitySeismic && this.citySeismicArr) {
        this.citySeismicArr.fill(0);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.bufCitySeismic);
        this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.citySeismicArr);
      }
      this._syncSatCitySeismic();
      if (this.callbacks.onQuakeTick) {
        this.callbacks.onQuakeTick(this.quake);
      }
    }

    stopEarthquake() {
      this.clearEarthquake();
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
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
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

    _sampleGeoSurface(wx, wz) {
      let lat = zToLat(wz);
      let lon = xToLon(wx);
      const tGeo = this.geoTimeMy || 0;
      if (Math.abs(tGeo) < 0.05 || !window.EarthSim?.evaluateGeoStateAt) {
        return { lat, lon, y: this._sampleSurfaceElevNorm(lat, lon) * this.exag };
      }
      // 2 sabit-nokta iterasyonu ile kaymış dünya (wx, wz) koordinatından alttaki tektonik bloğun (lat, lon) koordinatını çöz
      let gs = null;
      for (let it = 0; it < 2; it++) {
        const baseElevM = this._sampleBaseElevNorm(lat, lon) / HEIGHT_UNIT * 1000.0;
        gs = window.EarthSim.evaluateGeoStateAt(lat, lon, Math.max(0, baseElevM), 0, tGeo);
        lon = xToLon(wx - gs.dx);
        lat = zToLat(wz - gs.dz);
      }
      const baseElevFinal = this._sampleBaseElevNorm(lat, lon) / HEIGHT_UNIT * 1000.0;
      const isSeaNow = baseElevFinal <= 0.5;
      if (isSeaNow) return { lat, lon, y: -0.008 };
      gs = window.EarthSim.evaluateGeoStateAt(lat, lon, baseElevFinal, 0, tGeo);
      const y = gs.elevM > 0 ? (gs.elevM / 1000.0) * HEIGHT_UNIT * this.exag : -0.008;
      return { lat, lon, y };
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

      const maxH = 0.78 * this.exag;
      const minH = -0.04;
      if (Math.abs(dy) < 1e-5) return null;

      let tTop = (maxH - pNear[1]) / dy;
      let tBot = (minH - pNear[1]) / dy;
      let tStart = Math.max(0.0005, Math.min(tTop, tBot));
      let tEnd = Math.min(45.0, Math.max(tTop, tBot));
      if (tEnd <= tStart) return null;

      const steps = 56;
      const dt = (tEnd - tStart) / steps;
      let prevT = tStart;
      for (let s = 1; s <= steps; s++) {
        const t = tStart + s * dt;
        const wx = pNear[0] + dx * t;
        const wy = pNear[1] + dy * t;
        const wz = pNear[2] + dz * t;
        const surf = this._sampleGeoSurface(wx, wz);
        if (wy <= surf.y) {
          let lo = prevT, hi = t;
          for (let b = 0; b < 8; b++) {
            const mid = 0.5 * (lo + hi);
            const my = pNear[1] + dy * mid;
            const ms = this._sampleGeoSurface(pNear[0] + dx * mid, pNear[2] + dz * mid);
            if (my <= ms.y) hi = mid;
            else lo = mid;
          }
          const hitT = 0.5 * (lo + hi);
          const finalHit = this._sampleGeoSurface(pNear[0] + dx * hitT, pNear[2] + dz * hitT);
          return {
            lat: finalHit.lat,
            lon: finalHit.lon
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
              const oldDist = this.cam.goalDist;
              const newDist = Math.max(0.009, Math.min(19.5, oldDist * scale));
              if (scale < 0.995) {
                const hit = this._raycastScreen(mid[0], mid[1]);
                if (hit && hit.lat >= 35.2 && hit.lat <= 42.6 && hit.lon >= 25.0 && hit.lon <= 45.5) {
                  const hx = lonToX(hit.lon);
                  const hz = latToZ(hit.lat);
                  const pull = Math.min(0.45, (1 - newDist / oldDist) * 1.05);
                  this.cam.goalTarget[0] = Math.max(-7.5, Math.min(7.5, this.cam.goalTarget[0] + (hx - this.cam.goalTarget[0]) * pull));
                  this.cam.goalTarget[2] = Math.max(-3.6, Math.min(3.6, this.cam.goalTarget[2] + (hz - this.cam.goalTarget[2]) * pull));
                }
              }
              this.cam.goalDist = newDist;
            }
            if (prevPinchMid) {
              const mdx = mid[0] - prevPinchMid[0];
              const mdy = mid[1] - prevPinchMid[1];
              const panScale = this.cam.dist * 0.0016;
              const cosY = Math.cos(this.cam.yaw);
              const sinY = Math.sin(this.cam.yaw);
              this.cam.goalTarget[0] = Math.max(-7.5, Math.min(7.5, this.cam.goalTarget[0] - (mdx * cosY + mdy * sinY) * panScale));
              this.cam.goalTarget[2] = Math.max(-3.6, Math.min(3.6, this.cam.goalTarget[2] - (mdy * cosY - mdx * sinY) * panScale));
            }
            prevPinchDist = dist;
            prevPinchMid = mid;
            return;
          }

          if (dragMode === "orbit") {
            this.cam.goalYaw -= dx * 0.0055;
            this.cam.goalPitch = Math.max(0.24, Math.min(1.48, this.cam.goalPitch + dy * 0.0045));
          } else {
            const panScale = this.cam.dist * 0.0014;
            const cosY = Math.cos(this.cam.yaw);
            const sinY = Math.sin(this.cam.yaw);
            this.cam.goalTarget[0] = Math.max(-7.5, Math.min(7.5, this.cam.goalTarget[0] - (dx * cosY + dy * sinY) * panScale));
            this.cam.goalTarget[2] = Math.max(-3.6, Math.min(3.6, this.cam.goalTarget[2] - (dy * cosY - dx * sinY) * panScale));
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
              this.triggerEarthquake(hit.lat, hit.lon, this.quakeMag, this.quakeDepthKm, {
                mechanism: this.quakeMechanism
              });
            } else if (this.fire.clickMode) {
              if (this.callbacks.onFireClick) {
                this.callbacks.onFireClick(hit.lat, hit.lon);
              } else {
                this.igniteFire(hit.lat, hit.lon);
              }
            } else if (this.callbacks.onClick) {
              this.callbacks.onClick(hit.lat, hit.lon);
            }
          }
        }
      };

      this.canvas.addEventListener("pointerup", handlePointerEnd);
      this.canvas.addEventListener("pointercancel", handlePointerEnd);

      this.canvas.addEventListener("dblclick", (e) => {
        if (this.quakeClickMode || this.fire.clickMode) return;
        const hit = this._raycastScreen(e.clientX, e.clientY);
        if (!hit) return;
        const nextDist = this.cam.dist > 2.2 ? 0.85 : this.cam.dist > 0.32 ? 0.11 : Math.max(0.014, this.cam.dist * 0.40);
        this.flyTo(hit.lat, hit.lon, nextDist, 0.54);
      });

      this.canvas.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          const step = Math.min(0.28, Math.max(0.14, Math.abs(e.deltaY) * 0.0022));
          const factor = e.deltaY > 0 ? 1 / (1 - step) : 1 - step;
          const oldDist = this.cam.goalDist;
          const newDist = Math.max(0.009, Math.min(19.5, oldDist * factor));

          // İmleç odaklı gerçek zamanlı yakınlaştırma: fare nereye bakıyorsa doğrudan oraya zoomlar!
          if (e.deltaY < 0) {
            const hit = this._raycastScreen(e.clientX, e.clientY);
            if (hit && hit.lat >= 35.2 && hit.lat <= 42.6 && hit.lon >= 25.0 && hit.lon <= 45.5) {
              const hx = lonToX(hit.lon);
              const hz = latToZ(hit.lat);
              const hy = Math.max(0, this._sampleSurfaceElevNorm(hit.lat, hit.lon)) * this.exag;
              const pull = Math.min(0.65, (1 - newDist / oldDist) * 1.15);
              this.cam.goalTarget[0] = Math.max(-7.5, Math.min(7.5, this.cam.goalTarget[0] + (hx - this.cam.goalTarget[0]) * pull));
              this.cam.goalTarget[2] = Math.max(-3.6, Math.min(3.6, this.cam.goalTarget[2] + (hz - this.cam.goalTarget[2]) * pull));
              if (newDist < 3.8) {
                this.cam.goalTarget[1] = this.cam.goalTarget[1] + (hy - this.cam.goalTarget[1]) * pull;
              }
            }
            // Sokak/şehir içine inerken dik bakıştan hafifçe 3D perspektife yat
            if (newDist < 1.25 && this.cam.goalPitch > 0.68) {
              this.cam.goalPitch = Math.max(0.62, this.cam.goalPitch - 0.025);
            }
          }

          this.cam.goalDist = newDist;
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
        const baseWindCount = isWindFocus ? Math.min(this.particles.length, 210) : 135;
        const activeCount = this.rain.active ? Math.min(baseWindCount, 75) : baseWindCount;
        const lift = isWindFocus ? 0.034 : 0.026;
        const basePeakAlpha = isWindFocus ? 0.72 : 0.36;

        ctx.lineCap = "butt";
        ctx.lineJoin = "round";

        // 500+ ayrı Skia GPU çizim çağrısı yerine renk x kalınlık gruplarında toplu çizim (3-9 çağrı)
        const palette = isWindFocus
          ? ["254, 240, 152", "116, 238, 206", "214, 234, 248"]
          : ["232, 244, 252"];
        const buckets = palette.map(() => ({ tail: [], mid: [], head: [] }));
        const headDots = [];

        for (let i = 0; i < activeCount; i++) {
          const p = this.particles[i];
          this._advanceWindParticle(p, dt, false);
          if (p.pts.length < 3) continue;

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

          const lastPt = proj[proj.length - 1];
          if (lastPt.x < -40 || lastPt.x > cw + 40 || lastPt.y < -40 || lastPt.y > ch + 40) continue;

          const fadeIn = Math.min(1, p.age / 0.55);
          const fadeOut = Math.min(1, (p.maxAge - p.age) / 0.75);
          const env = Math.max(0, Math.min(fadeIn, fadeOut));
          if (env < 0.08) continue;

          const colIdx = !isWindFocus ? 0 : p.speed >= 4.8 ? 0 : p.speed >= 3.1 ? 1 : 2;
          const b = buckets[colIdx];
          const n = proj.length - 1;
          const cut1 = Math.max(1, Math.floor(n * 0.42));
          const cut2 = Math.max(cut1, Math.floor(n * 0.76));
          b.tail.push([proj, 0, cut1]);
          b.mid.push([proj, Math.max(0, cut1 - 1), cut2]);
          b.head.push([proj, Math.max(0, cut2 - 1), n]);

          if (isWindFocus && p.speed >= 3.6 && !p.dying) {
            headDots.push(lastPt);
          }
        }

        const strokeBatch = (list, width, colorStr) => {
          if (!list.length) return;
          ctx.lineWidth = width;
          ctx.strokeStyle = colorStr;
          ctx.beginPath();
          for (let j = 0; j < list.length; j++) {
            const [pts, sIdx, eIdx] = list[j];
            if (eIdx - sIdx < 1) continue;
            ctx.moveTo(pts[sIdx].x, pts[sIdx].y);
            for (let k = sIdx + 1; k <= eIdx; k++) {
              ctx.lineTo(pts[k].x, pts[k].y);
            }
          }
          ctx.stroke();
        };

        for (let ci = 0; ci < palette.length; ci++) {
          const rgb = palette[ci];
          const b = buckets[ci];
          strokeBatch(b.tail, isWindFocus ? 0.85 : 0.65, `rgba(${rgb}, ${(basePeakAlpha * 0.22).toFixed(3)})`);
          strokeBatch(b.mid, isWindFocus ? 1.4 : 1.05, `rgba(${rgb}, ${(basePeakAlpha * 0.52).toFixed(3)})`);
          strokeBatch(b.head, isWindFocus ? 1.95 : 1.4, `rgba(${rgb}, ${(basePeakAlpha * 0.88).toFixed(3)})`);
        }

        if (headDots.length) {
          ctx.fillStyle = `rgba(255, 255, 255, ${(basePeakAlpha * 0.85).toFixed(3)})`;
          ctx.beginPath();
          for (let j = 0; j < headDots.length; j++) {
            const pt = headDots[j];
            ctx.moveTo(pt.x + 1.2, pt.y);
            ctx.arc(pt.x, pt.y, 1.2, 0, Math.PI * 2);
          }
          ctx.fill();
        }
      }

      // 2) AKTİF 3D YAĞMUR DAMLALARI, SIÇRAMA HALKALARI VE ŞİMŞEK (Yakınlaştıkça belirginleşen kamera-odaklı damlalar)
      if (this.rain.active && this.rain.intensity > 0.01 && this.rainDrops.length) {
        const camDistNow = Math.max(0.009, this.cam.dist);
        const camLatNow = zToLat(this.cam.target[2]);
        const camLonNow = xToLon(this.cam.target[0]);
        // Uzaktan bakışta büyük çizgiler sahneyi kirletmez; haritaya yaklaştıkça (dist < 7.4) damlalar & sıçramalar canlı biçimde belirir!
        const zoomVis = Math.max(0.0, Math.min(1.0, (7.4 - camDistNow) / 4.8));

        // Yerel fırtına hücresi bulut halesi
        if (this.rain.localized && camDistNow > 0.65) {
          const cx = lonToX(this.rain.centerLon);
          const cz = latToZ(this.rain.centerLat);
          const cScr = projectToScreen(cx, 0.95, cz, this.vpMatrix, cw, ch);
          const radPx = Math.max(60, Math.min(240, (1800 / Math.max(3, camDistNow)) * 0.78));
          if (
            cScr &&
            Number.isFinite(cScr.x) &&
            Number.isFinite(cScr.y) &&
            cScr.x >= -radPx && cScr.x <= cw + radPx &&
            cScr.y >= -radPx && cScr.y <= ch + radPx
          ) {
            const grad = ctx.createRadialGradient(cScr.x, cScr.y, radPx * 0.1, cScr.x, cScr.y, radPx);
            grad.addColorStop(0, `rgba(15, 23, 42, ${(0.38 * this.rain.intensity).toFixed(3)})`);
            grad.addColorStop(0.6, `rgba(30, 41, 59, ${(0.20 * this.rain.intensity).toFixed(3)})`);
            grad.addColorStop(1, "rgba(15, 23, 42, 0)");
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(cScr.x, cScr.y, radPx, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        const inStormView =
          !this.rain.localized ||
          Math.hypot(lonToX(camLonNow) - lonToX(this.rain.centerLon), latToZ(camLatNow) - latToZ(this.rain.centerLat)) <=
            this.rain.radiusWorld * 1.35;

        if (zoomVis > 0.03 && inStormView) {
          const densityScale = 0.35 + 0.65 * zoomVis;
          const dropCount = Math.min(
            this.rainDrops.length,
            Math.floor((75 + this.rain.intensity * (this.rainDrops.length - 75)) * densityScale)
          );
          const speedMul = 0.75 + this.rain.intensity * 0.95;
          const maxSpanLat = Math.min(3.4, Math.max(0.006, camDistNow * 0.78));
          const driftScale = Math.max(0.0002, Math.min(0.018, camDistNow * 0.0024));
          const slantScale = Math.max(0.000035, Math.min(0.012, camDistNow * 0.0016));
          const dropAlpha = (0.24 + this.rain.intensity * 0.44) * zoomVis;

          ctx.lineCap = "round";
          ctx.lineWidth = (0.76 + this.rain.intensity * 0.36) * (0.76 + 0.34 * zoomVis);
          ctx.strokeStyle = `rgba(212, 240, 255, ${dropAlpha.toFixed(3)})`;
          ctx.beginPath();

          for (let i = 0; i < dropCount; i++) {
            const d = this.rainDrops[i];
            // Kamera yakınlaşıp uzaklaştığında damla hacmini ve boyutunu anında kameraya uydur
            if (
              !d.spawnDist ||
              d.spawnDist > camDistNow * 2.15 ||
              d.spawnDist < camDistNow * 0.42 ||
              Math.abs(d.lat - camLatNow) > maxSpanLat ||
              Math.abs(d.lon - camLonNow) > maxSpanLat / COS_CENTER
            ) {
              this._respawnRainDrop(d, true);
              continue;
            }

            const wv = this._sampleWindUV(d.lat, d.lon);
            d.lon += (wv.inDomain ? wv.u : -1.4) * driftScale * dt;
            d.lat += (wv.inDomain ? wv.v : -0.9) * driftScale * 0.82 * dt;
            d.y -= d.speed * speedMul * dt;

            const surfY = Math.max(0, this._sampleSurfaceElevNorm(d.lat, d.lon)) * this.exag;
            if (d.y <= surfY) {
              if (zoomVis > 0.25 && this.rainSplashes.length < 88 && Math.random() < (0.26 + this.rain.intensity * 0.38) * zoomVis) {
                this.rainSplashes.push({
                  lat: d.lat,
                  lon: d.lon,
                  y: surfY + Math.max(0.0003, camDistNow * 0.0025),
                  age: 0,
                  maxAge: 0.28 + Math.random() * 0.16
                });
              }
              this._respawnRainDrop(d, false);
              continue;
            }

            const wx = lonToX(d.lon);
            const wz = latToZ(d.lat);
            const slantX = (wv.inDomain ? wv.u : -1.4) * slantScale;
            const slantZ = -(wv.inDomain ? wv.v : -0.9) * slantScale * 0.85;
            const pHead = projectToScreen(wx, d.y, wz, this.vpMatrix, cw, ch);
            const pTail = projectToScreen(wx - slantX, d.y + d.len * (0.76 + this.rain.intensity * 0.48), wz - slantZ, this.vpMatrix, cw, ch);
            if (!pHead || !pTail) continue;
            if (pHead.x < -40 || pHead.x > cw + 40 || pHead.y < -40 || pHead.y > ch + 40) continue;
            if (pTail.x < -80 || pTail.x > cw + 80 || pTail.y < -80 || pTail.y > ch + 80) continue;
            if (Math.abs(pHead.x - pTail.x) > 90 || Math.abs(pHead.y - pTail.y) > 95) continue;
            ctx.moveTo(pTail.x, pTail.y);
            ctx.lineTo(pHead.x, pHead.y);
          }
          ctx.stroke();

          // Yağmur damlası zemin & çatı sıçrama halkaları (yakınlaşınca net su halkaları!)
          const splashBuckets = [[], [], []];
          for (let i = this.rainSplashes.length - 1; i >= 0; i--) {
            const sp = this.rainSplashes[i];
            sp.age += dt;
            if (sp.age >= sp.maxAge) {
              this.rainSplashes.splice(i, 1);
              continue;
            }
            const t = sp.age / sp.maxAge;
            const scr = projectToScreen(lonToX(sp.lon), sp.y, latToZ(sp.lat), this.vpMatrix, cw, ch);
            if (!scr || scr.x < -20 || scr.x > cw + 20 || scr.y < -20 || scr.y > ch + 20) continue;
            const bIdx = t < 0.34 ? 0 : t < 0.67 ? 1 : 2;
            const rScale = 0.7 + 0.55 * zoomVis;
            splashBuckets[bIdx].push({ x: scr.x, y: scr.y, rx: (1.6 + t * 6.8) * rScale, ry: (0.8 + t * 3.4) * rScale });
          }
          const bucketAlphas = [0.50 * zoomVis, 0.32 * zoomVis, 0.14 * zoomVis];
          ctx.lineWidth = 1.05;
          for (let b = 0; b < 3; b++) {
            const list = splashBuckets[b];
            if (!list.length) continue;
            ctx.strokeStyle = `rgba(186, 230, 253, ${bucketAlphas[b].toFixed(3)})`;
            ctx.beginPath();
            for (let j = 0; j < list.length; j++) {
              const s = list[j];
              ctx.moveTo(s.x + s.rx, s.y);
              ctx.ellipse(s.x, s.y, s.rx, s.ry, 0, 0, Math.PI * 2);
            }
            ctx.stroke();
          }
        } else if (this.rainSplashes.length) {
          this.rainSplashes.length = 0;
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
            if (!p || p.x < -120 || p.x > cw + 120 || p.y < -120 || p.y > ch + 120) continue;
            if (!started) { ctx.moveTo(p.x, p.y); started = true; }
            else ctx.lineTo(p.x, p.y);
          }
          if (started) ctx.stroke();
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

      // 4) MTA AKTİF FAY HATLARI (12 ana fay zonu + temiz kartografik etiketler)
      if ((this.showFaults || this.quake.hasEvent) && Math.abs(this.geoTimeMy) < 2.0 && window.EarthSim?.FAULT_LINES) {
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const activeFaultId = this.quake.hasEvent ? this.quake.impact?.faultId : null;
        for (const fl of window.EarthSim.FAULT_LINES) {
          const pts = fl.points;
          if (!pts || pts.length < 2) continue;
          const isMajor = fl.group === "kaf" || fl.group === "daf";
          const isRupturedFault = activeFaultId && fl.id === activeFaultId;
          const [r, g, b, a] = fl.color;
          const alpha = isRupturedFault ? 0.92 : this.quake.hasEvent ? a * 0.45 : a * 0.80;
          ctx.strokeStyle = `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha.toFixed(2)})`;
          ctx.lineWidth = isRupturedFault ? 2.6 : isMajor ? 2.0 : 1.35;
          ctx.setLineDash(fl.id === "hellenic_cyprus" ? [6, 5] : []);
          ctx.beginPath();
          let started = false;
          let midScr = null;
          const midIdx = Math.floor(pts.length * 0.5);
          for (let i = 0; i < pts.length; i++) {
            const [lat, lon] = pts[i];
            const wy = Math.max(0.008, this._sampleBaseElevNorm(lat, lon) * this.exag + 0.014);
            const scr = projectToScreen(lonToX(lon), wy, latToZ(lat), this.vpMatrix, cw, ch);
            if (!scr) { started = false; continue; }
            if (i === midIdx) midScr = scr;
            if (!started) { ctx.moveTo(scr.x, scr.y); started = true; }
            else ctx.lineTo(scr.x, scr.y);
          }
          ctx.stroke();
          if (midScr && (fl.id === "kaf_anatolia" || fl.id === "kaf_marmara" || fl.id === "daf_main" || fl.id === "gediz_graben" || fl.id === "hellenic_cyprus")) {
            ctx.setLineDash([]);
            ctx.font = "700 11px 'IBM Plex Mono', monospace";
            ctx.textAlign = "center";
            ctx.lineWidth = 3;
            ctx.strokeStyle = "rgba(5, 12, 24, 0.92)";
            const lbl =
              fl.id === "kaf_anatolia" ? "KAF" :
              fl.id === "kaf_marmara" ? "KAF (Marmara)" :
              fl.id === "daf_main" ? "DAF" :
              fl.id === "gediz_graben" ? "Gediz" : "Helenik Yayı";
            ctx.strokeText(lbl, midScr.x, midScr.y - 6);
            ctx.fillStyle = fl.group === "kaf" ? "#fda4af" : fl.group === "daf" ? "#fdba74" : fl.group === "yay" ? "#93c5fd" : "#fde68a";
            ctx.fillText(lbl, midScr.x, midScr.y - 6);
          }
        }
        ctx.restore();
      }

      // 5) İL VE ZİRVE ETİKETLERİ (Modern Dönemde, 3D Şehir Bloklarının Üzerinde — sokak düzeyinde OSM etiketlerine yer açar)
      if (this.showLabels && !isDeepGeo && (this.cam.dist >= 0.28 || !this.osmLabels?.length)) {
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

      // 6) GERÇEKÇİ SONLU-FAY KIRILMASI, P & ELİPTİK S DALGA CEPHELERİ, ARTÇI BULUTU & İSTASYON
      if (this.quake.hasEvent && this.quake.impact?.rupture && Math.abs(this.geoTimeMy) < 2.0) {
        const E = window.EarthSim;
        const rup = this.quake.impact.rupture;
        const tSec = this.quake.elapsed;
        const kmPerWorld = 111.195;
        const VP = E?.CRUST_VP || 6.10;
        const VS = E?.CRUST_VS || 3.50;
        const depthKm = rup.depthKm;

        // 6a) İlerleyen Sonlu-Fay Kırılma Hattı (Bilateral rupture crack + aktif kırılma ucu parlaması)
        const nodes = rup.nodes;
        const ignitedNodes = [];
        let rupturedKmNow = 0;

        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        for (let i = 0; i < nodes.length; i++) {
          const nd = nodes[i];
          if (tSec >= nd.igniteSec) {
            ignitedNodes.push(nd);
          }
        }

        // Kırılan segmentleri çiz (alt koyu kenar + parlak kırık çekirdeği)
        for (let i = 0; i < nodes.length - 1; i++) {
          const a = nodes[i];
          const b = nodes[i + 1];
          const tMin = Math.min(a.igniteSec, b.igniteSec);
          if (tSec < tMin) continue;
          const tMax = Math.max(a.igniteSec, b.igniteSec);
          const frac = tMax > tMin ? Math.min(1, (tSec - tMin) / (tMax - tMin)) : 1;
          const fromA = a.igniteSec <= b.igniteSec;
          const lat1 = fromA ? a.lat : b.lat;
          const lon1 = fromA ? a.lon : b.lon;
          const lat2 = fromA ? a.lat + (b.lat - a.lat) * frac : b.lat + (a.lat - b.lat) * frac;
          const lon2 = fromA ? a.lon + (b.lon - a.lon) * frac : b.lon + (a.lon - b.lon) * frac;

          const segKm = Math.hypot((lat2 - lat1) * kmPerWorld, (lon2 - lon1) * kmPerWorld * Math.cos(lat1 * Math.PI / 180));
          rupturedKmNow += segKm;

          const wy1 = Math.max(0.012, this._sampleBaseElevNorm(lat1, lon1) * this.exag + 0.022);
          const wy2 = Math.max(0.012, this._sampleBaseElevNorm(lat2, lon2) * this.exag + 0.022);
          const p1 = projectToScreen(lonToX(lon1), wy1, latToZ(lat1), this.vpMatrix, cw, ch);
          const p2 = projectToScreen(lonToX(lon2), wy2, latToZ(lat2), this.vpMatrix, cw, ch);
          if (!p1 || !p2) continue;

          const slipW = 2.0 + ((a.slipNorm + b.slipNorm) * 0.5) * 3.4;
          const age = tSec - tMin;
          const isHot = age < 8.0 && this.quake.playing;

          // Dış sıcak hale
          ctx.strokeStyle = isHot ? "rgba(251, 146, 60, 0.55)" : "rgba(225, 29, 72, 0.42)";
          ctx.lineWidth = slipW + 3.2;
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();

          // Keskin kırık çekirdeği
          ctx.strokeStyle = isHot ? "#fef08a" : "#fda4af";
          ctx.lineWidth = Math.max(1.6, slipW * 0.58);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();

          // Aktif ilerleyen kırılma ucu kıvılcımı
          if (frac > 0.05 && frac < 0.99 && this.quake.playing) {
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            ctx.arc(p2.x, p2.y, 4.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "#f59e0b";
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }

        // 6b) Kırık boyunca tektonik atım yönü okları (Sağ Yanal / Sol Yanal / Normal)
        if (rupturedKmNow > 25 && nodes.length >= 5) {
          const midN = nodes[Math.floor(nodes.length * 0.5)];
          const wyM = Math.max(0.015, this._sampleBaseElevNorm(midN.lat, midN.lon) * this.exag + 0.025);
          const pMid = projectToScreen(lonToX(midN.lon), wyM, latToZ(midN.lat), this.vpMatrix, cw, ch);
          const n2 = nodes[Math.min(nodes.length - 1, Math.floor(nodes.length * 0.5) + 1)];
          const pNext = projectToScreen(lonToX(n2.lon), wyM, latToZ(n2.lat), this.vpMatrix, cw, ch);
          if (pMid && pNext) {
            const dx = pNext.x - pMid.x;
            const dy = pNext.y - pMid.y;
            const dLen = Math.hypot(dx, dy) || 1;
            const tx = dx / dLen, ty = dy / dLen;
            const nx = -ty, ny = tx;
            const sign = rup.mechanism === "SS_LL" ? -1 : 1;
            if (rup.mechanism === "SS_RL" || rup.mechanism === "SS_LL") {
              const drawHalfArrow = (side, dir) => {
                const bx = pMid.x + nx * side * 11 - tx * dir * 13;
                const by = pMid.y + ny * side * 11 - ty * dir * 13;
                const ex = pMid.x + nx * side * 11 + tx * dir * 13;
                const ey = pMid.y + ny * side * 11 + ty * dir * 13;
                ctx.strokeStyle = "rgba(255, 255, 255, 0.88)";
                ctx.lineWidth = 1.8;
                ctx.beginPath();
                ctx.moveTo(bx, by);
                ctx.lineTo(ex, ey);
                ctx.lineTo(ex - tx * dir * 5.5 + nx * side * 3.5, ey - ty * dir * 5.5 + ny * side * 3.5);
                ctx.stroke();
              };
              drawHalfArrow(1, sign);
              drawHalfArrow(-1, -sign);
            }
          }
        }
        ctx.restore();

        // 6c) Gerçek Hızlı P-Dalgası (6.1 km/s, kesikli çelik mavi) & Sonlu-Fay Eliptik S-Dalgası Zarfı (3.5 km/s)
        // Dalga cepheleri depremin gerçek GMPE hissedilme yarıçapında (feltRadiusKm) fiziksel olarak söner — tüm Türkiye'yi taramaz!
        const feltKm = Math.max(45, this.quake.impact.feltRadiusKm || 240);
        if (tSec > 0.15) {
          // P-dalgası cephesi (hiposantrdan 6.1 km/s hızla yayılır, hissedilme bölgesi dışında söner)
          const pDistKm = Math.sqrt(Math.max(0, (tSec * VP) ** 2 - depthKm * depthKm));
          const pMaxKm = feltKm * 1.18;
          const pFadeStart = feltKm * 0.72;
          const pFade = pDistKm < pMaxKm
            ? Math.max(0, Math.min(1, 1 - Math.max(0, pDistKm - pFadeStart) / Math.max(25, pMaxKm - pFadeStart)))
            : 0;
          const pRadW = pDistKm / kmPerWorld;
          if (pFade > 0.03 && pRadW > 0.03) {
            ctx.save();
            ctx.strokeStyle = `rgba(96, 165, 250, ${(0.72 * pFade).toFixed(3)})`;
            ctx.lineWidth = 1.65;
            ctx.setLineDash([6, 5]);
            ctx.beginPath();
            let started = false;
            let labelPt = null;
            const segs = 72;
            for (let i = 0; i <= segs; i++) {
              const ang = (i / segs) * Math.PI * 2;
              const rx = this.quake.epiX + Math.cos(ang) * pRadW;
              const rz = this.quake.epiZ + Math.sin(ang) * pRadW;
              const rLat = zToLat(rz);
              const rLon = xToLon(rx);
              const ry = Math.max(0.014, this._sampleBaseElevNorm(rLat, rLon) * this.exag + 0.024);
              const p = projectToScreen(rx, ry, rz, this.vpMatrix, cw, ch);
              if (!p) { started = false; continue; }
              if (i === 54) labelPt = p;
              if (!started) { ctx.moveTo(p.x, p.y); started = true; }
              else ctx.lineTo(p.x, p.y);
            }
            ctx.stroke();
            if (pFade > 0.18 && labelPt && labelPt.x > 40 && labelPt.x < cw - 40 && labelPt.y > 40 && labelPt.y < ch - 40) {
              ctx.setLineDash([]);
              ctx.font = "700 11px 'IBM Plex Mono', monospace";
              ctx.textAlign = "center";
              ctx.lineWidth = 3;
              ctx.strokeStyle = `rgba(5, 12, 24, ${(0.92 * pFade).toFixed(3)})`;
              const pLbl = `P · ${Math.round(pDistKm)} km`;
              ctx.strokeText(pLbl, labelPt.x, labelPt.y - 6);
              ctx.fillStyle = `rgba(147, 197, 253, ${pFade.toFixed(3)})`;
              ctx.fillText(pLbl, labelPt.x, labelPt.y - 6);
            }
            ctx.restore();
          }

          // S-dalgası gerçek sonlu-fay dış zarfı (tüm ateşlenmiş segmentlerin 3.5 km/s birleşim zarfı -> hissedilme sınırında söner)
          if (ignitedNodes.length > 0) {
            let cx = 0, cz = 0;
            let maxNodeSKm = 0;
            const ignW = [];
            for (let k = 0; k < ignitedNodes.length; k++) {
              const nd = ignitedNodes[k];
              const dtN = tSec - nd.igniteSec;
              const sKm = Math.sqrt(Math.max(0, (dtN * VS) ** 2 - (depthKm * 0.72) ** 2));
              if (sKm > maxNodeSKm) maxNodeSKm = sKm;
              const rW = sKm / kmPerWorld;
              if (rW <= 0.015) continue;
              const wx = lonToX(nd.lon);
              const wz = latToZ(nd.lat);
              ignW.push({ x: wx, z: wz, r: rW });
              cx += wx;
              cz += wz;
            }
            const sMaxKm = feltKm * 1.06;
            const sFadeStart = feltKm * 0.62;
            const sFade = maxNodeSKm < sMaxKm
              ? Math.max(0, Math.min(1, 1 - Math.max(0, maxNodeSKm - sFadeStart) / Math.max(25, sMaxKm - sFadeStart)))
              : 0;

            if (ignW.length > 0 && sFade > 0.03) {
              cx /= ignW.length;
              cz /= ignW.length;
              const segs = 72;
              let maxR = 0;
              const envPts = [];
              for (let i = 0; i <= segs; i++) {
                const ang = (i / segs) * Math.PI * 2;
                const ux = Math.cos(ang);
                const uz = Math.sin(ang);
                let bestS = 0;
                for (let k = 0; k < ignW.length; k++) {
                  const ox = ignW[k].x - cx;
                  const oz = ignW[k].z - cz;
                  const b = ox * ux + oz * uz;
                  const cVal = ox * ox + oz * oz - ignW[k].r * ignW[k].r;
                  const disc = b * b - cVal;
                  if (disc >= 0) {
                    const sHit = b + Math.sqrt(disc);
                    if (sHit > bestS) bestS = sHit;
                  }
                }
                if (bestS > maxR) maxR = bestS;
                envPts.push([cx + ux * bestS, cz + uz * bestS]);
              }

              if (maxR > 0.03) {
                ctx.save();
                ctx.strokeStyle = `rgba(251, 113, 133, ${(0.88 * sFade).toFixed(3)})`;
                ctx.lineWidth = 2.1;
                ctx.beginPath();
                let started = false;
                let sLabelPt = null;
                for (let i = 0; i < envPts.length; i++) {
                  const rx = envPts[i][0];
                  const rz = envPts[i][1];
                  const rLat = zToLat(rz);
                  const rLon = xToLon(rx);
                  const ry = Math.max(0.014, this._sampleBaseElevNorm(rLat, rLon) * this.exag + 0.026);
                  const p = projectToScreen(rx, ry, rz, this.vpMatrix, cw, ch);
                  if (!p) { started = false; continue; }
                  if (i === 18) sLabelPt = p;
                  if (!started) { ctx.moveTo(p.x, p.y); started = true; }
                  else ctx.lineTo(p.x, p.y);
                }
                ctx.stroke();

                if (sFade > 0.18 && sLabelPt && sLabelPt.x > 40 && sLabelPt.x < cw - 40 && sLabelPt.y > 40 && sLabelPt.y < ch - 40) {
                  ctx.font = "700 11px 'IBM Plex Mono', monospace";
                  ctx.textAlign = "center";
                  ctx.lineWidth = 3;
                  ctx.strokeStyle = `rgba(5, 12, 24, ${(0.92 * sFade).toFixed(3)})`;
                  const sLbl = `S · ${Math.round(maxNodeSKm)} km`;
                  ctx.strokeText(sLbl, sLabelPt.x, sLabelPt.y + 14);
                  ctx.fillStyle = `rgba(253, 164, 175, ${sFade.toFixed(3)})`;
                  ctx.fillText(sLbl, sLabelPt.x, sLabelPt.y + 14);
                }
                ctx.restore();
              }
            }
          }
        }

        // 6d) Omori-Utsu / Båth Yasası Artçı Deprem Dizisi (Kırık boyunca artçı bulutu)
        if (this.quake.showAftershocks && this.quake.impact.aftershocks?.length) {
          ctx.save();
          for (const af of this.quake.impact.aftershocks) {
            if (tSec < af.triggerSec) continue;
            const age = tSec - af.triggerSec;
            const wyA = Math.max(0.014, this._sampleBaseElevNorm(af.lat, af.lon) * this.exag + 0.028);
            const pA = projectToScreen(lonToX(af.lon), wyA, latToZ(af.lat), this.vpMatrix, cw, ch);
            if (!pA) continue;
            const dotR = Math.max(2.4, (af.mag - 3.2) * 1.45);

            // Yeni tetiklenen artçıda ince genişleyen halka
            if (age < 7.0) {
              const frac = age / 7.0;
              ctx.strokeStyle = `rgba(251, 191, 36, ${(0.85 * (1 - frac)).toFixed(3)})`;
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(pA.x, pA.y, dotR + frac * 18, 0, Math.PI * 2);
              ctx.stroke();
            }

            ctx.fillStyle = af.mag >= 5.5 ? "rgba(249, 115, 22, 0.92)" : "rgba(251, 191, 36, 0.82)";
            ctx.beginPath();
            ctx.arc(pA.x, pA.y, dotR, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "rgba(11, 15, 20, 0.85)";
            ctx.lineWidth = 1.1;
            ctx.stroke();

            if (af.mag >= 5.4 && age < 22.0) {
              ctx.font = "700 10.5px 'IBM Plex Mono', monospace";
              ctx.textAlign = "center";
              ctx.lineWidth = 2.6;
              ctx.strokeStyle = "rgba(5, 12, 24, 0.9)";
              const tag = `M${af.mag.toFixed(1)}`;
              ctx.strokeText(tag, pA.x, pA.y - dotR - 4);
              ctx.fillStyle = "#fde68a";
              ctx.fillText(tag, pA.x, pA.y - dotR - 4);
            }
          }
          ctx.restore();
        }

        // 6e) Hiposantr / Merkez Üssü Yıldızı (USGS / AFAD standardı)
        const wyH = Math.max(0.02, this._sampleBaseElevNorm(this.quake.lat, this.quake.lon) * this.exag + 0.045);
        const qScr = projectToScreen(this.quake.epiX, wyH, this.quake.epiZ, this.vpMatrix, cw, ch);
        if (qScr) {
          ctx.save();
          // 5 köşeli USGS odak yıldızı
          ctx.beginPath();
          for (let i = 0; i < 10; i++) {
            const rad = i % 2 === 0 ? 8.5 : 3.8;
            const ang = (i * Math.PI) / 5 - Math.PI / 2;
            const sx = qScr.x + Math.cos(ang) * rad;
            const sy = qScr.y + Math.sin(ang) * rad;
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
          ctx.fillStyle = "#e11d48";
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.5;
          ctx.stroke();

          const totalRupInt = Math.round(rup.ruptureLengthKm);
          const shownRup = Math.min(totalRupInt, Math.round(rupturedKmNow));
          const txt = `★ Mw ${this.quake.mag.toFixed(1)} · T+${tSec.toFixed(1)}s · Kırık ${shownRup}/${totalRupInt} km`;
          ctx.font = "700 12px 'IBM Plex Mono', monospace";
          ctx.textAlign = "center";
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = "rgba(5, 12, 24, 0.94)";
          ctx.strokeText(txt, qScr.x, qScr.y - 14);
          ctx.fillStyle = "#ffffff";
          ctx.fillText(txt, qScr.x, qScr.y - 14);
          ctx.restore();
        }

        // 6f) Canlı Sismogram İstasyonu İşareti (Üçgen ▲)
        if (this.quake.station) {
          const st = this.quake.station;
          const wySt = Math.max(0.016, this._sampleBaseElevNorm(st.lat, st.lon) * this.exag + 0.04);
          const pSt = projectToScreen(lonToX(st.lon), wySt, latToZ(st.lat), this.vpMatrix, cw, ch);
          if (pSt) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(pSt.x, pSt.y - 8);
            ctx.lineTo(pSt.x - 6.5, pSt.y + 5);
            ctx.lineTo(pSt.x + 6.5, pSt.y + 5);
            ctx.closePath();
            ctx.fillStyle = "#10b981";
            ctx.fill();
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 1.5;
            ctx.stroke();

            const stLbl = `▲ ${st.name} (${st.gm.pgaG.toFixed(2)}g)`;
            ctx.font = "700 11px 'IBM Plex Mono', monospace";
            ctx.textAlign = "center";
            ctx.lineWidth = 3;
            ctx.strokeStyle = "rgba(5, 12, 24, 0.92)";
            ctx.strokeText(stLbl, pSt.x, pSt.y + 18);
            ctx.fillStyle = "#6ee7b7";
            ctx.fillText(stLbl, pSt.x, pSt.y + 18);
            ctx.restore();
          }
        }

        // 6g) Denizaltı/Kıyı Tsunami Kıyı Uyarı İşaretleri
        const tsu = this.quake.impact.tsunami;
        if (tsu?.active && tsu.coasts?.length) {
          ctx.save();
          for (let i = 0; i < Math.min(3, tsu.coasts.length); i++) {
            const c = tsu.coasts[i];
            const pC = projectToScreen(lonToX(c.lon), 0.032, latToZ(c.lat), this.vpMatrix, cw, ch);
            if (!pC) continue;
            const pulse = 5.5 + Math.sin(timeSec * 5.0 + i) * 2.5;
            ctx.strokeStyle = "rgba(56, 189, 248, 0.92)";
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.arc(pC.x, pC.y, pulse, 0, Math.PI * 2);
            ctx.stroke();

            ctx.fillStyle = "#22d3ee";
            ctx.beginPath();
            ctx.arc(pC.x, pC.y, 3.4, 0, Math.PI * 2);
            ctx.fill();

            const shortC = c.name.split(" ")[0].split("(")[0].trim();
            const tLbl = `~${c.waveM}m · ${c.etaMin}dk (${shortC})`;
            ctx.font = "700 10.5px 'IBM Plex Mono', monospace";
            ctx.textAlign = "center";
            ctx.lineWidth = 3;
            ctx.strokeStyle = "rgba(5, 12, 24, 0.92)";
            ctx.strokeText(tLbl, pC.x, pC.y - 9);
            ctx.fillStyle = "#67e8f9";
            ctx.fillText(tLbl, pC.x, pC.y - 9);
          }
          ctx.restore();
        }
      }

      // 7) CANLI TÜRKİYE DEPREMLERİ KATMANI (Son 72 Saat EMSC/USGS)
      if (this.showLiveQuakes && this.liveQuakes?.length && Math.abs(this.geoTimeMy) < 1.5) {
        ctx.save();
        for (let i = 0; i < this.liveQuakes.length; i++) {
          const ev = this.liveQuakes[i];
          const wyE = Math.max(0.015, this._sampleBaseElevNorm(ev.lat, ev.lon) * this.exag + 0.025);
          const pE = projectToScreen(lonToX(ev.lon), wyE, latToZ(ev.lat), this.vpMatrix, cw, ch);
          if (!pE || pE.x < 10 || pE.x > cw - 10 || pE.y < 10 || pE.y > ch - 10) continue;

          const rDot = Math.max(3.0, (ev.mag - 1.5) * 2.1);
          const col = ev.mag >= 4.5 ? "#fb7185" : ev.mag >= 3.5 ? "#fbbf24" : "#38bdf8";
          const pulse = rDot + 3 + ((timeSec * 1.4 + i * 0.37) % 1.0) * 9;
          const pAlpha = Math.max(0, 1 - ((timeSec * 1.4 + i * 0.37) % 1.0)) * 0.72;

          ctx.strokeStyle = ev.mag >= 4.5
            ? `rgba(251, 113, 133, ${pAlpha.toFixed(3)})`
            : `rgba(56, 189, 248, ${pAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(pE.x, pE.y, pulse, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(pE.x, pE.y, rDot, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "rgba(5, 12, 24, 0.9)";
          ctx.lineWidth = 1.2;
          ctx.stroke();

          if (ev.mag >= 3.4 || i < 4) {
            ctx.font = "700 10.5px 'IBM Plex Mono', monospace";
            ctx.textAlign = "center";
            ctx.lineWidth = 2.8;
            ctx.strokeStyle = "rgba(5, 12, 24, 0.92)";
            const tag = `M${ev.mag.toFixed(1)}`;
            ctx.strokeText(tag, pE.x, pE.y - rDot - 4);
            ctx.fillStyle = col;
            ctx.fillText(tag, pE.x, pE.y - rDot - 4);
          }
        }
        ctx.restore();
      }

      // 8) 3D ORMAN YANGINI ALEV KIVILCIMLARI, RÜZGAR YÖNLÜ DUMAN SÜTUNU & SÖNDÜRME ETİKETİ
      if ((this.fire.active || this.fire.extinguished) && this.fire.radiusKm > 0.2 && Math.abs(this.geoTimeMy) < 1.5) {
        const fx = lonToX(this.fire.lon);
        const fz = latToZ(this.fire.lat);
        const baseY = Math.max(0.012, this._sampleBaseElevNorm(this.fire.lat, this.fire.lon) * this.exag);
        const radW = this.fire.radiusKm / 111.195;
        const windDx = Math.sin(this.fire.blowToRad);
        const windDz = -Math.cos(this.fire.blowToRad);

        ctx.save();
        // 8a) Rüzgâr yönünde sürüklenen 3D duman / yağmur buharı bulutu
        for (const sm of this.fire.smoke) {
          const frac = sm.age / sm.maxAge;
          const drift = frac * (0.28 + this.fire.windMs * 0.048);
          const sx = fx + sm.jitterX + windDx * drift;
          const sz = fz + sm.jitterZ + windDz * drift;
          const sy = baseY + 0.03 + frac * 0.56;
          const pS = projectToScreen(sx, sy, sz, this.vpMatrix, cw, ch);
          if (!pS) continue;
          const pxRad = Math.max(5, (sm.size * (0.65 + frac * 1.65)) * (8.0 / Math.max(2.5, this.cam.dist)));
          const alpha = Math.sin(frac * Math.PI) * (this.fire.suppressedByRain ? 0.36 : 0.44) * Math.max(0.25, this.fire.intensity);
          const grad = ctx.createRadialGradient(pS.x, pS.y, pxRad * 0.1, pS.x, pS.y, pxRad);
          if (this.fire.suppressedByRain || this.fire.extinguished) {
            grad.addColorStop(0, `rgba(203, 213, 225, ${alpha.toFixed(3)})`);
            grad.addColorStop(1, "rgba(148, 163, 184, 0)");
          } else {
            grad.addColorStop(0, `rgba(42, 36, 34, ${(alpha * 1.15).toFixed(3)})`);
            grad.addColorStop(0.55, `rgba(82, 72, 68, ${(alpha * 0.68).toFixed(3)})`);
            grad.addColorStop(1, "rgba(71, 85, 105, 0)");
          }
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pS.x, pS.y, pxRad, 0, Math.PI * 2);
          ctx.fill();
        }

        // 8b) Yükselen 3D alev ve kor kıvılcımları
        if (this.fire.intensity > 0.04) {
          for (const em of this.fire.embers) {
            const r = radW * em.radFrac;
            const ex = fx + Math.cos(em.ang) * r + windDx * em.life * 0.08;
            const ez = fz + Math.sin(em.ang) * r + windDz * em.life * 0.08;
            const ey = baseY + 0.015 + em.h;
            const pEm = projectToScreen(ex, ey, ez, this.vpMatrix, cw, ch);
            if (!pEm) continue;
            const a = (1 - em.life) * this.fire.intensity;
            const rad = (1.6 + (1 - em.life) * 2.8) * (7.5 / Math.max(2.6, this.cam.dist));
            ctx.fillStyle = em.life < 0.45
              ? `rgba(254, 240, 138, ${a.toFixed(3)})`
              : `rgba(249, 115, 22, ${(a * 0.92).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(pEm.x, pEm.y, Math.max(1.2, Math.min(5.5, rad)), 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // 8c) Yangın telemetri rozeti
        const pCenter = projectToScreen(fx, baseY + 0.24, fz, this.vpMatrix, cw, ch);
        if (pCenter) {
          const statusTag = this.fire.extinguished
            ? "SÖNDÜRÜLDÜ (Yağış)"
            : this.fire.suppressedByRain
              ? `YAĞMUR SÖNDÜRÜYOR · ${this.fire.burntHa.toLocaleString("tr-TR")} ha`
              : `YANGIN · ${this.fire.burntHa.toLocaleString("tr-TR")} ha · ${this.fire.spreadMPM} m/dk`;
          ctx.font = "700 11.5px 'IBM Plex Mono', monospace";
          ctx.textAlign = "center";
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = "rgba(5, 12, 24, 0.94)";
          ctx.strokeText(statusTag, pCenter.x, pCenter.y - 8);
          ctx.fillStyle = this.fire.extinguished ? "#6ee7b7" : this.fire.suppressedByRain ? "#7dd3fc" : "#fdba74";
          ctx.fillText(statusTag, pCenter.x, pCenter.y - 8);
        }
        ctx.restore();
      }

      const drawBeacon = (marker, mainCol, labelTxt) => {
        if (!marker) return;
        const wx0 = lonToX(marker.lon);
        const wz0 = latToZ(marker.lat);
        const baseElevNorm = Math.max(0.0, this._sampleBaseElevNorm(marker.lat, marker.lon));
        let wx = wx0;
        let wz = wz0;
        let wyBase = baseElevNorm * this.exag;
        let geoSuffix = "";

        if (Math.abs(this.geoTimeMy) >= 0.35 && window.EarthSim?.evaluateGeoStateAt) {
          const baseElevM = marker.elev != null ? marker.elev : (baseElevNorm / HEIGHT_UNIT) * 1000.0;
          const gs = window.EarthSim.evaluateGeoStateAt(marker.lat, marker.lon, baseElevM, 0, this.geoTimeMy);
          wx = wx0 + gs.dx;
          wz = wz0 + gs.dz;
          wyBase = gs.elevM > 0 ? (gs.elevM / 1000.0) * HEIGHT_UNIT * this.exag : 0.004;
          const signT = gs.geoTimeMy > 0 ? "+" : "";
          geoSuffix = gs.isSubmerged ? ` · Su Altı (-${gs.seaDepthM}m)` : ` (${signT}${gs.geoTimeMy} My)`;

          // 0 My günümüz konumundan geleceğe/geçmişe kesikli tektonik kayma izi
          if (gs.driftKm >= 5) {
            const pOrig = projectToScreen(wx0, Math.max(0.01, baseElevNorm * this.exag * 0.5), wz0, this.vpMatrix, cw, ch);
            const pDest = projectToScreen(wx, wyBase, wz, this.vpMatrix, cw, ch);
            if (pOrig && pDest) {
              ctx.save();
              ctx.strokeStyle = "rgba(251, 191, 36, 0.72)";
              ctx.lineWidth = 1.6;
              ctx.setLineDash([4, 4]);
              ctx.beginPath();
              ctx.moveTo(pOrig.x, pOrig.y);
              ctx.lineTo(pDest.x, pDest.y);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.fillStyle = "rgba(251, 191, 36, 0.78)";
              ctx.beginPath();
              ctx.arc(pOrig.x, pOrig.y, 2.8, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }
        }

        const beaconH = Math.min(0.34, Math.max(0.0011, this.cam.dist * 0.055));
        const wyTop = wyBase + beaconH;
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
          const fullLbl = `${labelTxt}${geoSuffix}`;
          ctx.font = "700 12px 'IBM Plex Sans', system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.strokeStyle = "rgba(5,12,24,0.9)";
          ctx.lineWidth = 3.2;
          ctx.strokeText(fullLbl, pTop.x, pTop.y - 10);
          ctx.fillStyle = "#ffffff";
          ctx.fillText(fullLbl, pTop.x, pTop.y - 10);
        }
      };

      // 8b) GERÇEK OSM MAHALLE, BULVAR, CADDE VE KÖPRÜ ETİKETLERİ (Yakın şehir görünümünde çakışmasız)
      if (this.showLabels && this.showCities && this.cam.dist < 1.35 && Math.abs(this.geoTimeMy) < 0.45 && this.osmLabels?.length) {
        ctx.save();
        const placedBoxes = [];
        const liftY = Math.max(0.0025, this.cam.dist * 0.014);
        for (let i = 0; i < this.osmLabels.length; i++) {
          const lb = this.osmLabels[i];
          if (lb.kind === "road" && this.cam.dist > 0.72) continue;
          const sy = Math.max(0.0, this._sampleSurfaceElevNorm(lb.lat, lb.lon)) * this.exag + liftY;
          const p = projectToScreen(lonToX(lb.lon), sy, latToZ(lb.lat), this.vpMatrix, cw, ch);
          if (!p || p.x < 48 || p.x > cw - 48 || p.y < 54 || p.y > ch - 96) continue;

          const isPlace = lb.kind === "place";
          ctx.font = isPlace
            ? "700 11px 'IBM Plex Sans', system-ui, sans-serif"
            : "600 10px 'IBM Plex Sans', system-ui, sans-serif";
          const tw = ctx.measureText(lb.name).width;
          const bw = tw + (isPlace ? 10 : 12);
          const bh = isPlace ? 16 : 16;
          const x0 = p.x - bw * 0.5;
          const y0 = p.y - bh * 0.5;
          let collides = false;
          for (let j = 0; j < placedBoxes.length; j++) {
            const b = placedBoxes[j];
            if (x0 < b[2] + 6 && x0 + bw + 6 > b[0] && y0 < b[3] + 4 && y0 + bh + 4 > b[1]) {
              collides = true;
              break;
            }
          }
          if (collides) continue;
          placedBoxes.push([x0, y0, x0 + bw, y0 + bh]);

          ctx.textAlign = "center";
          if (isPlace) {
            ctx.lineWidth = 3.2;
            ctx.strokeStyle = "rgba(5, 11, 20, 0.92)";
            ctx.strokeText(lb.name, p.x, p.y + 3);
            ctx.fillStyle = "#f8fafc";
            ctx.fillText(lb.name, p.x, p.y + 3);
          } else {
            ctx.fillStyle = "rgba(11, 18, 28, 0.80)";
            ctx.strokeStyle = "rgba(251, 191, 36, 0.48)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(x0, y0, bw, bh, 4) : ctx.rect(x0, y0, bw, bh);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = "#fde68a";
            ctx.fillText(lb.name, p.x, p.y + 3.5);
          }
          if (placedBoxes.length >= 14) break;
        }
        ctx.restore();
      }

      drawBeacon(this.selectedMarker, "#38bdf8", "1. Nokta");
      drawBeacon(this.compareMarker, "#f59e0b", "2. Nokta");

      // Yakınlaştırma sırasında canlı uydu + gerçek OSM 3D detay rozeti (sol alt katman çubuğunun üstünde — sıfır çakışma)
      if (this.cam.dist < 7.2 && Math.abs(this.geoTimeMy) < 0.45 && (this.satActiveCity || this.satWideAlpha > 0.12)) {
        const localPlace = this.satActiveCity?.isRemote && this.osmLabels?.find((l) => l.kind === "place")?.name;
        const placeName = localPlace || this.satActiveCity?.name || "Canlı Bölge";
        let satTxt;
        if (this.showCities && this.osmHasRealBuildings && this.satBuildingCount > 0 && this.cam.dist < 3.4) {
          const treePart = this.osmTreeCount > 0 ? ` · ${this.osmTreeCount.toLocaleString("tr-TR")} ağaç` : "";
          const roadPart = this.osmRoadSegCount > 0 ? ` · ${this.osmRoadSegCount.toLocaleString("tr-TR")} yol` : "";
          satTxt = `Gerçek OSM 3D · ${placeName} (${this.satBuildingCount.toLocaleString("tr-TR")} bina${treePart}${roadPart})`;
        } else if (this.showCities && this.satAlpha > 0.12 && this.osmRoadSegCount > 0 && this.cam.dist < 5.6) {
          satTxt = `Uydu + OSM Yollar · ${placeName} (${this.osmRoadSegCount.toLocaleString("tr-TR")} yol · Yaklaşın: 3D Binalar)`;
        } else if (this.satWideAlpha > 0.12 || this.satAlpha > 0.12) {
          satTxt = `Canlı Uydu · ${placeName} (Yaklaştıkça 3D Binalar & Yollar)`;
        } else {
          satTxt = `Çok-Mahalleli 3D Detay · ${placeName}`;
        }
        const isRealActive = this.showCities && this.osmHasRealBuildings && this.cam.dist < 3.4;
        const isSatActive = this.satAlpha > 0.12 || this.satWideAlpha > 0.12;
        ctx.save();
        ctx.font = "600 11px 'IBM Plex Mono', monospace";
        const tw = ctx.measureText(satTxt).width;
        const bx = 16;
        const by = ch - 96;
        ctx.fillStyle = "rgba(10, 16, 24, 0.86)";
        ctx.strokeStyle = isRealActive
          ? "rgba(56, 189, 248, 0.65)"
          : isSatActive
            ? "rgba(52, 211, 153, 0.55)"
            : "rgba(148, 163, 184, 0.35)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(bx, by, tw + 22, 24, 99) : ctx.rect(bx, by, tw + 22, 24);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isRealActive ? "#7dd3fc" : isSatActive ? "#6ee7b7" : "#cbd5e1";
        ctx.textAlign = "left";
        ctx.fillText(satTxt, bx + 11, by + 15.5);
        ctx.restore();
      }

      ctx.restore();
    }

    _animate(now) {
      requestAnimationFrame(this._animate);
      if (this.paused || this.tabHidden || !this.gl || this._contextLost) return;

      // Adaptif kare hızı (termal kısma / tümleşik GPU çökmesini engeller):
      // Kamera dönerken akıcı 60 FPS; sabit kamerada 30 FPS; GPU ısınıp yavaşlarsa 18-20 FPS
      const camMoving =
        Math.abs(this.cam.goalYaw - this.cam.yaw) > 0.002 ||
        Math.abs(this.cam.goalPitch - this.cam.pitch) > 0.002 ||
        Math.abs(this.cam.goalDist - this.cam.dist) > 0.001 ||
        Math.abs(this.cam.goalTarget[0] - this.cam.target[0]) > 0.0004 ||
        Math.abs(this.cam.goalTarget[1] - this.cam.target[1]) > 0.0004 ||
        Math.abs(this.cam.goalTarget[2] - this.cam.target[2]) > 0.0004;
      const targetIntervalMs = camMoving ? 0 : this._avgFrameMs > 24 ? 54 : 33;
      if (this._lastRenderedNow && now - this._lastRenderedNow < targetIntervalMs) {
        return;
      }

      const frameStart = performance.now();
      const dt = Math.min(0.08, Math.max(0.004, (now - (this._lastRenderedNow || now)) * 0.001));
      this._lastRenderedNow = now;
      this._lastFrameTime = now;

      const timeSec = (now - this._startTime) * 0.001;

      // 0) Dinamik Gece / Gündüz Döngüsü
      if (this.dayCyclePlaying && !this.prefersReduced) {
        this.timeOfDay = (this.timeOfDay + dt * this.dayCycleSpeed) % 24;
        this._updateAtmosphere();
        if (!this._lastAtmosEmit || now - this._lastAtmosEmit > 120) {
          this._lastAtmosEmit = now;
          if (this.callbacks.onAtmosphereUpdate) {
            this.callbacks.onAtmosphereUpdate({
              timeOfDay: this.timeOfDay,
              dayCyclePlaying: this.dayCyclePlaying,
              seasonMonth: this.seasonMonth,
              daylight: this.atmos.daylight
            });
          }
        }
      }

      // 1) Yağmur kademeli ıslanma & su birikimi (yavaş ve gerçekçi birikir, yağmur durunca yavaşça kurur) ve şimşek
      if (this.rain.active && this.rain.intensity > 0.01) {
        this.rain.accum = Math.min(1.0, this.rain.accum + dt * (0.016 + this.rain.intensity * 0.038));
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
            if (this.callbacks.onLightning) this.callbacks.onLightning();
          }
        }
      } else {
        this.rain.accum = Math.max(0.0, this.rain.accum - dt * 0.032);
      }
      if (this.lightningFlash > 0) {
        this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.4);
      }

      // 1b) 3D Orman Yangını Yayılımı & Yağmur İle Canlı Söndürme Etkileşimi
      if (this.fire.active || this.fire.extinguished) {
        let rainHitsFire = false;
        if (this.rain.active && this.rain.intensity > 0.12) {
          if (!this.rain.localized) {
            rainHitsFire = true;
          } else {
            const dWorld = Math.hypot(
              lonToX(this.fire.lon) - lonToX(this.rain.centerLon),
              latToZ(this.fire.lat) - latToZ(this.rain.centerLat)
            );
            rainHitsFire = dWorld <= this.rain.radiusWorld * 1.08;
          }
        }
        this.fire.suppressedByRain = Boolean(this.fire.active && rainHitsFire);

        let fireJustExtinguished = false;
        if (this.fire.active) {
          if (rainHitsFire) {
            this.fire.intensity = Math.max(0, this.fire.intensity - dt * (0.14 + this.rain.intensity * 0.24));
            if (this.fire.intensity <= 0.03) {
              this.fire.active = false;
              this.fire.extinguished = true;
              this.fire.suppressedByRain = false;
              this.fire.intensity = 0;
              fireJustExtinguished = true;
            }
          } else {
            this.fire.intensity = Math.min(1.0, this.fire.intensity + dt * 0.18);
            const kmGrowthPerSec = (this.fire.spreadMPM / 22.0) * 0.55;
            if (this.fire.radiusKm < this.fire.maxRadiusKm) {
              this.fire.radiusKm = Math.min(this.fire.maxRadiusKm, this.fire.radiusKm + dt * kmGrowthPerSec);
            }
            this.fire.burntHa = Math.round(Math.PI * this.fire.radiusKm * this.fire.radiusKm * 42);
          }

          // Kıvılcım ve duman parçacıklarını ilerlet
          for (const em of this.fire.embers) {
            em.life += dt * (0.65 + em.spd);
            em.h += dt * (0.16 + em.spd * 0.55);
            if (em.life >= 1.0) {
              em.life = 0;
              em.h = 0;
              em.ang = Math.random() * Math.PI * 2;
              em.radFrac = 0.62 + Math.random() * 0.42;
            }
          }
        }
        for (const sm of this.fire.smoke) {
          sm.age += dt * (this.fire.active ? 1.0 : 0.65);
          if (sm.age >= sm.maxAge) {
            sm.age = 0;
            sm.jitterX = (Math.random() - 0.5) * 0.09;
            sm.jitterZ = (Math.random() - 0.5) * 0.09;
          }
        }
        if (fireJustExtinguished || !this._lastFireEmit || now - this._lastFireEmit > 160) {
          this._lastFireEmit = now;
          if (this.callbacks.onFireTick) this.callbacks.onFireTick(this.fire);
        }
      }

      // 2) Gerçek Zaman Ölçekli Deprem Saati & Ölçülü Sismik Mikro-Titreşim
      let shakeX = 0, shakeY = 0;
      let quakeAudioLevel = 0.0;
      if (this.quake.hasEvent && this.quake.playing) {
        this.quake.elapsed += dt * this.quake.timeScale;
        const rupDur = Math.max(8.0, this.quake.impact?.ruptureDurationSec || 25.0);
        if (this.quake.elapsed >= this.quake.maxSimSec) {
          this.quake.elapsed = this.quake.maxSimSec;
          this.quake.playing = false;
        } else {
          const magNorm = Math.max(0.05, Math.min(1, (this.quake.mag - 4.8) / 3.4));
          const env = Math.exp(-this.quake.elapsed / (rupDur * 0.85)) * magNorm;
          quakeAudioLevel = Math.max(0, Math.min(1, env * 1.15));
          if (!this.prefersReduced && this.quake.elapsed < rupDur + 8.0) {
            // Çok ölçülü, gerçekçi kamera mikro-titreşimi (yalnızca kırılma sırasında, mide bulandırıcı sallanma yok!)
            const amp = 0.011 * env;
            shakeX = Math.sin(timeSec * 44.0) * amp;
            shakeY = Math.cos(timeSec * 53.0) * amp * 0.65;
          }
        }
        if (!this._lastQuakeEmit || now - this._lastQuakeEmit > 50 || !this.quake.playing) {
          this._lastQuakeEmit = now;
          if (this.callbacks.onQuakeTick) {
            this.callbacks.onQuakeTick(this.quake);
          }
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

      // Ses motoruna canlı ortam düzeylerini bildir
      if (this.callbacks.onAudioLevels && (!this._lastAudioEmit || now - this._lastAudioEmit > 120)) {
        this._lastAudioEmit = now;
        this.callbacks.onAudioLevels({
          rainIntensity: this.rain.active ? this.rain.intensity : 0,
          quakeLevel: quakeAudioLevel,
          fireLevel: this.fire.active ? this.fire.intensity : 0
        });
      }

      const lerp = Math.min(0.50, 1.0 - Math.exp(-dt * 8.2));
      this.cam.yaw += (this.cam.goalYaw - this.cam.yaw) * lerp;
      this.cam.pitch += (this.cam.goalPitch - this.cam.pitch) * lerp;
      this.cam.dist += (this.cam.goalDist - this.cam.dist) * lerp;
      // Yakın şehir görünümünde kamera odağını arazi yüzeyinin tam üzerinde tut (yüksek şehirlerde yeraltına girmesin!)
      if (this.cam.dist < 3.8 && Math.abs(this.geoTimeMy) < 0.45) {
        const gLat = zToLat(this.cam.goalTarget[2]);
        const gLon = xToLon(this.cam.goalTarget[0]);
        if (gLat >= 35.4 && gLat <= 42.4 && gLon >= 25.4 && gLon <= 45.2) {
          const groundY = Math.max(0.0, this._sampleSurfaceElevNorm(gLat, gLon)) * this.exag;
          const blendW = Math.max(0, Math.min(1, (3.8 - this.cam.dist) / 1.8));
          this.cam.goalTarget[1] = this.cam.goalTarget[1] * (1 - blendW * 0.55) + groundY * (blendW * 0.55);
        }
      }
      for (let i = 0; i < 3; i++) {
        this.cam.target[i] += (this.cam.goalTarget[i] - this.cam.target[i]) * lerp;
      }
      if (this.cam.dist < 3.5 && Math.abs(this.geoTimeMy) < 0.45) {
        const cLat = zToLat(this.cam.target[2]);
        const cLon = xToLon(this.cam.target[0]);
        if (cLat >= 35.4 && cLat <= 42.4 && cLon >= 25.4 && cLon <= 45.2) {
          const curGroundY = Math.max(0.0, this._sampleSurfaceElevNorm(cLat, cLon)) * this.exag;
          if (this.cam.target[1] < curGroundY) {
            this.cam.target[1] = curGroundY;
          }
        }
      }

      // Yakınlaşılan şehrin canlı 1024x1024 uydu görüntüsünü ve gerçek OpenStreetMap 3D bina/yol ağını akıt
      this._updateSatelliteCityDetail();

      const cosP = Math.cos(this.cam.pitch);
      const eye = [
        this.cam.target[0] + Math.sin(this.cam.yaw) * cosP * this.cam.dist + shakeX,
        this.cam.target[1] + Math.sin(this.cam.pitch) * this.cam.dist + shakeY,
        this.cam.target[2] + Math.cos(this.cam.yaw) * cosP * this.cam.dist
      ];
      const lookTarget = [this.cam.target[0] + shakeX * 0.4, this.cam.target[1] + shakeY * 0.4, this.cam.target[2]];

      const aspect = (this.canvas.width || 1) / (this.canvas.height || 1);
      const nearPlane = Math.max(0.00035, Math.min(0.08, this.cam.dist * 0.032));
      const farPlane = Math.max(10.0, Math.min(65.0, this.cam.dist * 26.0 + 18.0));
      const proj = mat4Perspective((39 * Math.PI) / 180, aspect, nearPlane, farPlane);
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
      const qHas = this.quake.hasEvent ? 1.0 : 0.0;
      const qDur = this.quake.impact?.ruptureDurationSec || 20.0;
      const qShowSM = this.quake.showShakeMap ? 1.0 : 0.0;
      const qShowVs = this.quake.showSiteVs30 ? 1.0 : 0.0;
      const qPlay = this.quake.playing ? 1.0 : 0.0;

      // Tsunami deniz dalgası üniformu (yalnızca denizaltı/kıyı depremlerinde aktif)
      let tsuX = 0, tsuZ = 0, tsuRad = 0, tsuAlpha = 0;
      const tsu = this.quake.hasEvent ? this.quake.impact?.tsunami : null;
      if (tsu?.active && this.quake.elapsed > 0.5) {
        tsuX = lonToX(tsu.seaSourceLon);
        tsuZ = latToZ(tsu.seaSourceLat);
        // Görsel yayılım (Marmara/Ege boyunca net izlenebilir) + fiziksel ETA rozetleri
        const prog = Math.min(1.0, this.quake.elapsed / 115.0);
        tsuRad = 0.06 + prog * 2.15;
        tsuAlpha = Math.max(0, Math.min(1, (1 - Math.max(0, prog - 0.72) / 0.28) * 0.92));
      }

      // Yangın üniformu
      const fireX = lonToX(this.fire.lon);
      const fireZ = latToZ(this.fire.lat);
      const fireRadW = (this.fire.active || this.fire.extinguished) ? this.fire.radiusKm / 111.195 : 0.0;
      const fireInt = this.fire.active ? this.fire.intensity : 0.0;

      // Gökyüzü rengi: Gündüz / Altın Saat / Gece Ayışığı + Fırtına + Şimşek
      const dayF = this.atmos.daylight;
      const twiF = this.atmos.twilight;
      const stormSkyDim = (1.0 - rainActiveVal * 0.32) * (0.28 + 0.72 * dayF);
      const flashSky = this.lightningFlash * 0.09;
      const skyR = (0.025 + twiF * 0.14) * stormSkyDim + flashSky;
      const skyG = (0.060 + twiF * 0.06) * stormSkyDim + flashSky * 1.1;
      const skyB = (0.120 + twiF * 0.03) * stormSkyDim + flashSky * 1.4;
      gl.clearColor(skyR, skyG, skyB, 1.0);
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

      // PASS 1: 3D ARAZİ TOPOĞRAFYASI + CANLI UYDU & OSM YOL GİYDİRME + SHAKEMAP + VS30 + TSUNAMİ + YANGIN + MEVSİM/GECE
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
      gl.uniform4f(lt.uQuake, this.quake.elapsed, this.quake.mag, qDur, qHas);
      gl.uniform4f(lt.uQuakeOpts, qShowSM, qShowVs, qPlay, 0.0);
      gl.uniform4f(lt.uAtmos, dayF, this.seasonMonth, this.droughtLevel, twiF);
      gl.uniform4f(lt.uTsunami, tsuX, tsuZ, tsuRad, tsuAlpha);
      gl.uniform4f(lt.uFire, fireX, fireZ, fireRadW, fireInt);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.satTex);
      gl.uniform1i(lt.uSatTex, 0);
      gl.uniform4f(lt.uSatBounds, this.satBounds[0], this.satBounds[1], this.satBounds[2], this.satBounds[3]);
      gl.uniform1f(lt.uSatAlpha, this.satAlpha);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.satWideTex);
      gl.uniform1i(lt.uSatWideTex, 1);
      gl.uniform4f(lt.uSatWideBounds, this.satWideBounds[0], this.satWideBounds[1], this.satWideBounds[2], this.satWideBounds[3]);
      gl.uniform1f(lt.uSatWideAlpha, this.satWideAlpha);
      gl.activeTexture(gl.TEXTURE0);

      bindAttr(this.bufPos, lt.aPos, 3);
      bindAttr(this.bufNorm, lt.aNormal, 3);
      bindAttr(this.bufColor, lt.aColor, 3);
      bindAttr(this.bufMeta, lt.aMeta, 4);
      bindAttr(this.bufTectonic, lt.aTectonic, 4);
      bindAttr(this.bufSeismic, lt.aSeismic, 4);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufIdx);
      gl.drawElements(gl.TRIANGLES, this.indexCount, this.indexType || gl.UNSIGNED_SHORT, 0);
      disableAttrs([lt.aPos, lt.aNormal, lt.aColor, lt.aMeta, lt.aTectonic, lt.aSeismic]);

      // PASS 2: 81 İL MULTI-LOD 3D ŞEHİRLER + GERÇEK OSM 3D BİNALAR + GERÇEK 3D KARAYOLU / KÖPRÜ AĞI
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
        gl.uniform4f(lc.uQuake, this.quake.elapsed, this.quake.mag, qDur, qHas);
        gl.uniform4f(lc.uQuakeOpts, qShowSM, qShowVs, qPlay, 0.0);
        gl.uniform4f(lc.uAtmos, dayF, this.seasonMonth, this.droughtLevel, twiF);
        const osmActiveFlag = this.osmHasRealBuildings && this.cam.dist < 3.1 && Math.abs(this.geoTimeMy) < 0.45 ? 1.0 : 0.0;
        gl.uniform4f(lc.uOsmBounds, this.satBounds[0], this.satBounds[1], this.satBounds[2], this.satBounds[3]);
        gl.uniform1f(lc.uOsmActive, osmActiveFlag);

        // 2a) LOD-0 + Simge Anıtlar + LOD-1 Çok-Mahalleli Şehirler (Gerçek OSM 3D binalar sokak yakınlaşmasında yüklüyken tamamen geri çekilir!)
        if (!(this.osmHasRealBuildings && this.cam.dist < 1.35 && Math.abs(this.geoTimeMy) < 0.45)) {
          bindAttr(this.bufCityLocalPos, lc.aLocalPos, 3);
          bindAttr(this.bufCityCenters, lc.aCenter, 3);
          bindAttr(this.bufCityNormals, lc.aNormal, 3);
          bindAttr(this.bufCityColors, lc.aColor, 3);
          bindAttr(this.bufCityTectonics, lc.aTectonic, 4);
          bindAttr(this.bufCityInfos, lc.aCityInfo, 4);
          bindAttr(this.bufCitySeismic, lc.aCitySeismic, 4);
          gl.drawArrays(gl.TRIANGLES, 0, this.cityVertexCount);
        }

        // 2b) Gerçek 3D OSM Yol, Bulvar, Otoyol, Köprü ve Demiryolu Şeritleri (Z-fighting sıfır!)
        if (this.osmRoadVertCount > 0 && this.cam.dist < 5.8 && Math.abs(this.geoTimeMy) < 0.45) {
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(-1.5, -2.0);
          bindAttr(this.bufOsmRoadLocalPos, lc.aLocalPos, 3);
          bindAttr(this.bufOsmRoadCenters, lc.aCenter, 3);
          bindAttr(this.bufOsmRoadNormals, lc.aNormal, 3);
          bindAttr(this.bufOsmRoadColors, lc.aColor, 3);
          bindAttr(this.bufOsmRoadTectonics, lc.aTectonic, 4);
          bindAttr(this.bufOsmRoadInfos, lc.aCityInfo, 4);
          bindAttr(this.bufOsmRoadSeismic, lc.aCitySeismic, 4);
          gl.drawArrays(gl.TRIANGLES, 0, this.osmRoadVertCount);
          gl.disable(gl.POLYGON_OFFSET_FILL);
        }

        // 2c) LOD-2 Gerçek OpenStreetMap Extrude 3D Binalar (veya yedek uydu yapıları)
        if (this.satCityVertCount > 0 && this.cam.dist < 5.8 && Math.abs(this.geoTimeMy) < 0.45) {
          bindAttr(this.bufSatCityLocalPos, lc.aLocalPos, 3);
          bindAttr(this.bufSatCityCenters, lc.aCenter, 3);
          bindAttr(this.bufSatCityNormals, lc.aNormal, 3);
          bindAttr(this.bufSatCityColors, lc.aColor, 3);
          bindAttr(this.bufSatCityTectonics, lc.aTectonic, 4);
          bindAttr(this.bufSatCityInfos, lc.aCityInfo, 4);
          bindAttr(this.bufSatCitySeismic, lc.aCitySeismic, 4);
          gl.drawArrays(gl.TRIANGLES, 0, this.satCityVertCount);
        }

        // 2d) Gerçek 3D Ağaçlar (Çınar/Park & Çam/Servi) ve 3D Bulvar/Köprü Aydınlatma Direkleri
        if (this.osmPropVertCount > 0 && this.cam.dist < 3.1 && Math.abs(this.geoTimeMy) < 0.45) {
          bindAttr(this.bufOsmPropLocalPos, lc.aLocalPos, 3);
          bindAttr(this.bufOsmPropCenters, lc.aCenter, 3);
          bindAttr(this.bufOsmPropNormals, lc.aNormal, 3);
          bindAttr(this.bufOsmPropColors, lc.aColor, 3);
          bindAttr(this.bufOsmPropTectonics, lc.aTectonic, 4);
          bindAttr(this.bufOsmPropInfos, lc.aCityInfo, 4);
          bindAttr(this.bufOsmPropSeismic, lc.aCitySeismic, 4);
          gl.drawArrays(gl.TRIANGLES, 0, this.osmPropVertCount);
        }

        disableAttrs([lc.aLocalPos, lc.aCenter, lc.aNormal, lc.aColor, lc.aTectonic, lc.aCityInfo, lc.aCitySeismic]);
      }

      // PASS 3: SINIRLAR, AKTİF FAY HATLARI VE 3D KESİT ÇİZGİSİ
      gl.useProgram(this.progLine);
      gl.uniformMatrix4fv(ll.uVP, false, this.vpMatrix);
      gl.uniform1f(ll.uExag, this.exag);

      gl.enableVertexAttribArray(ll.aLinePos);
      const borderZoomFade = Math.max(0, Math.min(1, (this.cam.dist - 0.75) / 1.5));
      const borderAlpha = Math.max(0, 1 - Math.abs(this.geoTimeMy) / 0.9) * 0.46 * borderZoomFade;
      if (borderAlpha > 0.02) {
        gl.uniform4f(ll.uLineColor, 0.85, 0.94, 1.0, borderAlpha);
        for (const strip of this.borderStrips) {
          gl.bindBuffer(gl.ARRAY_BUFFER, strip.buf);
          gl.vertexAttribPointer(ll.aLinePos, 3, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.LINE_STRIP, 0, strip.count);
        }
      }

      // Aktif Türkiye Fay Hatları (3D derinlik çizgileri)
      if ((this.showFaults || this.quake.hasEvent) && Math.abs(this.geoTimeMy) < 2.0 && this.faultStrips?.length) {
        for (const fs of this.faultStrips) {
          gl.uniform4f(ll.uLineColor, fs.color[0], fs.color[1], fs.color[2], fs.color[3] * 0.55);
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

      const renderMs = performance.now() - frameStart;
      this._avgFrameMs = this._avgFrameMs * 0.85 + renderMs * 0.15;
    }
  }

  window.TurkeyTerrain3D = TurkeyTerrain3D;
})();
