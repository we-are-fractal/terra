/**
 * TÜR·3D İKLİM AI — Gerçek OpenStreetMap (OpenFreeMap MVT) + Uydu Tabanlı 3D Şehir & Yol Motoru
 * - Sıfır dış kütüphane ile saf JS Mapbox Vector Tile (MVT v2 / Protobuf) çözücü
 * - Gerçek OSM bina ayak izleri (poligon kulak-kesme triangülasyonu + gerçek kat yüksekliği + uydu çatı rengi)
 * - Gerçek OSM otoyol, bulvar, cadde, sokak, köprü ve demiryolu ağı (hem 1024x1024 uydu kaplamasında hem 3D WebGL şeritleri olarak)
 * - Gerçek Türkçe cadde/bulvar/köprü/mahalle etiketleri
 */
(function () {
  const DEFAULT_TILE_TEMPLATE = "https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf";
  const TILEJSON_URL = "https://tiles.openfreemap.org/planet";
  const WANTED_LAYERS = new Set(["building", "transportation", "transportation_name", "park", "place"]);

  let cachedTemplate = null;
  let templatePromise = null;
  const tileCache = new Map(); // "z/x/y" -> decoded layers | null
  const MAX_TILE_CACHE = 32;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function ll2tileFrac(lat, lon, z) {
    const n = Math.pow(2, z);
    const fx = ((lon + 180) / 360) * n;
    const rad = (lat * Math.PI) / 180;
    const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
    return { fx, fy, n };
  }

  function tileToLonLat(tileX, tileY, n) {
    const lon = (tileX / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * tileY) / n))) * 180) / Math.PI;
    return [lon, lat];
  }

  // =========================================================================
  // 1. SAF JS MAPBOX VECTOR TILE (MVT v2 / PROTOBUF) ÇÖZÜCÜ
  // =========================================================================
  const textDecoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;

  function decodeUtf8(u8, start, end) {
    if (textDecoder) return textDecoder.decode(u8.subarray(start, end));
    let s = "";
    for (let i = start; i < end; i++) s += String.fromCharCode(u8[i]);
    return s;
  }

  function decodeMVT(arrayBuffer) {
    const u8 = new Uint8Array(arrayBuffer);
    const lenTotal = u8.length;
    if (!lenTotal) return {};

    const readVarint = (p) => {
      let val = 0;
      let mult = 1;
      let guard = 0;
      while (p.i < p.end && guard < 10) {
        const b = u8[p.i++];
        val += (b & 0x7f) * mult;
        if ((b & 0x80) === 0) break;
        mult *= 128;
        guard++;
      }
      return val;
    };

    const skipField = (p, wt) => {
      if (wt === 0) readVarint(p);
      else if (wt === 1) p.i += 8;
      else if (wt === 2) {
        const l = readVarint(p);
        p.i += l;
      } else if (wt === 5) p.i += 4;
      else p.i = p.end;
    };

    const readStr = (p) => {
      const l = readVarint(p);
      const start = p.i;
      const end = Math.min(p.end, start + l);
      p.i = end;
      return decodeUtf8(u8, start, end);
    };

    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const readValue = (start, end) => {
      const p = { i: start, end };
      while (p.i < p.end) {
        const tag = readVarint(p);
        const fn = tag >>> 3;
        const wt = tag & 7;
        if (fn === 1 && wt === 2) return readStr(p);
        if (fn === 2 && wt === 5 && p.i + 4 <= p.end) {
          const v = dv.getFloat32(p.i, true);
          p.i += 4;
          return v;
        }
        if (fn === 3 && wt === 1 && p.i + 8 <= p.end) {
          const v = dv.getFloat64(p.i, true);
          p.i += 8;
          return v;
        }
        if ((fn === 4 || fn === 5) && wt === 0) return readVarint(p);
        if (fn === 6 && wt === 0) {
          const v = readVarint(p);
          return (v >>> 1) ^ -(v & 1);
        }
        if (fn === 7 && wt === 0) return readVarint(p) !== 0;
        skipField(p, wt);
      }
      return null;
    };

    const decodeGeometry = (geomInts) => {
      const parts = [];
      let cur = null;
      let x = 0;
      let y = 0;
      let i = 0;
      const n = geomInts.length;
      while (i < n) {
        const cmdInt = geomInts[i++];
        const cmd = cmdInt & 7;
        const cnt = cmdInt >>> 3;
        if (cmd === 1) {
          for (let k = 0; k < cnt && i + 1 < n; k++) {
            const dx = geomInts[i++];
            const dy = geomInts[i++];
            x += (dx >>> 1) ^ -(dx & 1);
            y += (dy >>> 1) ^ -(dy & 1);
            if (cur && cur.length) parts.push(cur);
            cur = [[x, y]];
          }
        } else if (cmd === 2) {
          for (let k = 0; k < cnt && i + 1 < n; k++) {
            const dx = geomInts[i++];
            const dy = geomInts[i++];
            x += (dx >>> 1) ^ -(dx & 1);
            y += (dy >>> 1) ^ -(dy & 1);
            if (cur) cur.push([x, y]);
          }
        } else if (cmd === 7) {
          if (cur && cur.length) {
            parts.push(cur);
            cur = null;
          }
        } else {
          break;
        }
      }
      if (cur && cur.length) parts.push(cur);
      return parts;
    };

    const layers = {};
    const root = { i: 0, end: lenTotal };
    while (root.i < root.end) {
      const tag = readVarint(root);
      const fn = tag >>> 3;
      const wt = tag & 7;
      if (fn === 3 && wt === 2) {
        const lLen = readVarint(root);
        const lEnd = Math.min(root.end, root.i + lLen);
        const lp = { i: root.i, end: lEnd };
        root.i = lEnd;

        let name = "";
        let extent = 4096;
        const keys = [];
        const values = [];
        const rawFeats = [];

        while (lp.i < lp.end) {
          const lt = readVarint(lp);
          const lfn = lt >>> 3;
          const lwt = lt & 7;
          if (lfn === 1 && lwt === 2) {
            name = readStr(lp);
          } else if (lfn === 2 && lwt === 2) {
            const fl = readVarint(lp);
            rawFeats.push([lp.i, Math.min(lp.end, lp.i + fl)]);
            lp.i = Math.min(lp.end, lp.i + fl);
          } else if (lfn === 3 && lwt === 2) {
            keys.push(readStr(lp));
          } else if (lfn === 4 && lwt === 2) {
            const vl = readVarint(lp);
            const ve = Math.min(lp.end, lp.i + vl);
            values.push(readValue(lp.i, ve));
            lp.i = ve;
          } else if (lfn === 5 && lwt === 0) {
            extent = readVarint(lp) || 4096;
          } else {
            skipField(lp, lwt);
          }
        }

        if (!WANTED_LAYERS.has(name)) continue;

        const features = [];
        for (let fIdx = 0; fIdx < rawFeats.length; fIdx++) {
          const fp = { i: rawFeats[fIdx][0], end: rawFeats[fIdx][1] };
          let fType = 0;
          const tags = [];
          const geomInts = [];
          while (fp.i < fp.end) {
            const ft = readVarint(fp);
            const ffn = ft >>> 3;
            const fwt = ft & 7;
            if (ffn === 2 && fwt === 2) {
              const tl = readVarint(fp);
              const te = Math.min(fp.end, fp.i + tl);
              while (fp.i < te) tags.push(readVarint(fp));
            } else if (ffn === 3 && fwt === 0) {
              fType = readVarint(fp);
            } else if (ffn === 4 && fwt === 2) {
              const gl = readVarint(fp);
              const ge = Math.min(fp.end, fp.i + gl);
              while (fp.i < ge) geomInts.push(readVarint(fp));
            } else {
              skipField(fp, fwt);
            }
          }
          const props = {};
          for (let k = 0; k + 1 < tags.length; k += 2) {
            const kName = keys[tags[k]];
            if (kName !== undefined) props[kName] = values[tags[k + 1]];
          }
          features.push({ type: fType, props, geom: decodeGeometry(geomInts) });
        }
        layers[name] = { extent, features };
      } else {
        skipField(root, wt);
      }
    }
    return layers;
  }

  async function getTileTemplate() {
    if (cachedTemplate) return cachedTemplate;
    if (templatePromise) return templatePromise;
    templatePromise = (async () => {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 3500);
        const res = await fetch(TILEJSON_URL, { signal: ctrl.signal });
        clearTimeout(t);
        if (res.ok) {
          const tj = await res.json();
          if (Array.isArray(tj.tiles) && tj.tiles[0]) {
            cachedTemplate = tj.tiles[0];
            return cachedTemplate;
          }
        }
      } catch (_) {}
      cachedTemplate = DEFAULT_TILE_TEMPLATE;
      return cachedTemplate;
    })();
    return templatePromise;
  }

  async function fetchSingleTile(z, tx, ty) {
    const key = `${z}/${tx}/${ty}`;
    if (tileCache.has(key)) return tileCache.get(key);
    try {
      const tpl = await getTileTemplate();
      const url = tpl.replace("{z}", String(z)).replace("{x}", String(tx)).replace("{y}", String(ty));
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5500);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      const ab = await res.arrayBuffer();
      const layers = decodeMVT(ab);
      const entry = { z, tx, ty, n: Math.pow(2, z), layers };
      if (tileCache.size >= MAX_TILE_CACHE) {
        const oldest = tileCache.keys().next().value;
        tileCache.delete(oldest);
      }
      tileCache.set(key, entry);
      return entry;
    } catch (_) {
      return null;
    }
  }

  /**
   * 2x2 OpenFreeMap vektör karo bloğunu paralel çeker.
   * Bu 2x2 karo alanı, (z+1) çözünürlüğündeki 4x4 (1024x1024) ArcGIS uydu mozağiyle birebir örtüşür.
   */
  async function fetchOsmTileBlock(z, tx0, ty0) {
    const coords = [
      [tx0, ty0],
      [tx0 + 1, ty0],
      [tx0, ty0 + 1],
      [tx0 + 1, ty0 + 1]
    ];
    const results = await Promise.all(coords.map(([tx, ty]) => fetchSingleTile(z, tx, ty)));
    return results.filter(Boolean);
  }

  // =========================================================================
  // 2. GERÇEK OSM YOLLARINI 1024x1024 UYDU KAPLAMASINA YÜKSEK KESKİNLİKLE İŞLE
  // =========================================================================
  const ROAD_CANVAS_PASSES = [
    // [sınıf kümesi, dış kontur genişliği, dış renk, iç asfalt genişliği, iç renk, orta çizgi rengi]
    {
      classes: new Set(["service"]),
      casingW: 0,
      casingCol: null,
      fillW: 1.5,
      fillCol: "rgba(30, 38, 50, 0.44)",
      centerCol: null
    },
    {
      classes: new Set(["minor", "minor_construction"]),
      casingW: 3.1,
      casingCol: "rgba(218, 226, 236, 0.24)",
      fillW: 2.1,
      fillCol: "rgba(26, 33, 45, 0.62)",
      centerCol: null
    },
    {
      classes: new Set(["tertiary"]),
      casingW: 4.6,
      casingCol: "rgba(226, 232, 240, 0.34)",
      fillW: 3.2,
      fillCol: "rgba(22, 28, 39, 0.74)",
      centerCol: null
    },
    {
      classes: new Set(["secondary"]),
      casingW: 6.2,
      casingCol: "rgba(241, 245, 249, 0.44)",
      fillW: 4.4,
      fillCol: "rgba(18, 24, 34, 0.82)",
      centerCol: "rgba(253, 224, 138, 0.42)"
    },
    {
      classes: new Set(["primary", "primary_construction"]),
      casingW: 8.2,
      casingCol: "rgba(251, 191, 36, 0.56)",
      fillW: 5.8,
      fillCol: "rgba(16, 22, 32, 0.88)",
      centerCol: "rgba(254, 240, 138, 0.65)"
    },
    {
      classes: new Set(["trunk", "motorway"]),
      casingW: 10.6,
      casingCol: "rgba(245, 158, 11, 0.78)",
      fillW: 7.4,
      fillCol: "rgba(15, 21, 32, 0.94)",
      centerCol: "rgba(255, 251, 235, 0.78)"
    }
  ];

  function renderOsmRoadsToCanvas(ctx2d, tilesData, tx0, ty0, size, z) {
    if (!ctx2d || !tilesData || !tilesData.length) return;
    const widthScale = z >= 14 ? 1.0 : z === 13 ? 0.72 : 0.48;
    const halfSize = size * 0.5;

    ctx2d.save();
    ctx2d.lineCap = "round";
    ctx2d.lineJoin = "round";

    // 1) Demiryolu / Metro / Tramvay hatları
    ctx2d.beginPath();
    for (const tile of tilesData) {
      const tr = tile.layers.transportation;
      if (!tr) continue;
      const ox = (tile.tx - tx0) * halfSize;
      const oy = (tile.ty - ty0) * halfSize;
      const sc = halfSize / (tr.extent || 4096);
      for (const f of tr.features) {
        const cls = f.props.class;
        if (cls !== "rail" && cls !== "transit") continue;
        for (const line of f.geom) {
          if (line.length < 2) continue;
          ctx2d.moveTo(ox + line[0][0] * sc, oy + line[0][1] * sc);
          for (let i = 1; i < line.length; i++) {
            ctx2d.lineTo(ox + line[i][0] * sc, oy + line[i][1] * sc);
          }
        }
      }
    }
    ctx2d.strokeStyle = "rgba(30, 41, 59, 0.78)";
    ctx2d.lineWidth = Math.max(1.6, 3.0 * widthScale);
    ctx2d.stroke();
    ctx2d.setLineDash([5 * widthScale, 5 * widthScale]);
    ctx2d.strokeStyle = "rgba(186, 212, 238, 0.65)";
    ctx2d.lineWidth = Math.max(1.0, 1.4 * widthScale);
    ctx2d.stroke();
    ctx2d.setLineDash([]);

    // 2) Hiyerarşik karayolu ağı (sokak -> cadde -> bulvar -> otoyol)
    for (const pass of ROAD_CANVAS_PASSES) {
      // Küçük sokakları z=12 bölgesel görünümde atlayarak gürültüyü önle
      if (z <= 12 && (pass.classes.has("service") || pass.classes.has("minor"))) continue;

      const buildPath = () => {
        ctx2d.beginPath();
        let count = 0;
        for (const tile of tilesData) {
          const tr = tile.layers.transportation;
          if (!tr) continue;
          const ox = (tile.tx - tx0) * halfSize;
          const oy = (tile.ty - ty0) * halfSize;
          const sc = halfSize / (tr.extent || 4096);
          for (const f of tr.features) {
            if (!pass.classes.has(f.props.class)) continue;
            if (f.props.brunnel === "tunnel") continue;
            for (const line of f.geom) {
              if (line.length < 2) continue;
              ctx2d.moveTo(ox + line[0][0] * sc, oy + line[0][1] * sc);
              for (let i = 1; i < line.length; i++) {
                ctx2d.lineTo(ox + line[i][0] * sc, oy + line[i][1] * sc);
              }
              count++;
            }
          }
        }
        return count;
      };

      const drawn = buildPath();
      if (!drawn) continue;

      if (pass.casingW > 0 && pass.casingCol) {
        ctx2d.strokeStyle = pass.casingCol;
        ctx2d.lineWidth = Math.max(1.2, pass.casingW * widthScale);
        ctx2d.stroke();
      }
      ctx2d.strokeStyle = pass.fillCol;
      ctx2d.lineWidth = Math.max(0.9, pass.fillW * widthScale);
      ctx2d.stroke();

      if (pass.centerCol && widthScale >= 0.65) {
        ctx2d.setLineDash([6 * widthScale, 5 * widthScale]);
        ctx2d.strokeStyle = pass.centerCol;
        ctx2d.lineWidth = Math.max(0.8, 1.15 * widthScale);
        ctx2d.stroke();
        ctx2d.setLineDash([]);
      }
    }

    // 3) Köprü tabliyeleri (Boğaz, Haliç, nehir ve kavşak köprüleri net öne çıkar)
    ctx2d.beginPath();
    let bridgeCount = 0;
    for (const tile of tilesData) {
      const tr = tile.layers.transportation;
      if (!tr) continue;
      const ox = (tile.tx - tx0) * halfSize;
      const oy = (tile.ty - ty0) * halfSize;
      const sc = halfSize / (tr.extent || 4096);
      for (const f of tr.features) {
        if (f.props.brunnel !== "bridge" && f.props.class !== "bridge") continue;
        if (f.props.class === "path") continue;
        for (const line of f.geom) {
          if (line.length < 2) continue;
          ctx2d.moveTo(ox + line[0][0] * sc, oy + line[0][1] * sc);
          for (let i = 1; i < line.length; i++) {
            ctx2d.lineTo(ox + line[i][0] * sc, oy + line[i][1] * sc);
          }
          bridgeCount++;
        }
      }
    }
    if (bridgeCount > 0) {
      ctx2d.strokeStyle = "rgba(226, 232, 240, 0.85)";
      ctx2d.lineWidth = Math.max(2.6, 8.8 * widthScale);
      ctx2d.stroke();
      ctx2d.strokeStyle = "rgba(38, 49, 64, 0.94)";
      ctx2d.lineWidth = Math.max(1.8, 5.8 * widthScale);
      ctx2d.stroke();
    }

    ctx2d.restore();
  }

  // =========================================================================
  // 3. POLİGON KULAK-KESME (EAR-CLIPPING) TRİANGÜLASYONU
  // =========================================================================
  function polygonSignedAreaXZ(pts) {
    let a = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % n];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a * 0.5;
  }

  function pointInTriangle2D(px, py, ax, ay, bx, by, cx, cy) {
    const v0x = cx - ax, v0y = cy - ay;
    const v1x = bx - ax, v1y = by - ay;
    const v2x = px - ax, v2y = py - ay;
    const dot00 = v0x * v0x + v0y * v0y;
    const dot01 = v0x * v1x + v0y * v1y;
    const dot02 = v0x * v2x + v0y * v2y;
    const dot11 = v1x * v1x + v1y * v1y;
    const dot12 = v1x * v2x + v1y * v2y;
    const denom = dot00 * dot11 - dot01 * dot01;
    if (Math.abs(denom) < 1e-14) return false;
    const inv = 1 / denom;
    const u = (dot11 * dot02 - dot01 * dot12) * inv;
    const v = (dot00 * dot12 - dot01 * dot02) * inv;
    return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
  }

  function triangulatePolygon2D(pts) {
    const n = pts.length;
    if (n < 3) return [];
    if (n === 3) return [[0, 1, 2]];

    // CCW sıraya garantile (signedArea > 0)
    const idx = [];
    for (let i = 0; i < n; i++) idx.push(i);
    if (polygonSignedAreaXZ(pts) < 0) idx.reverse();

    const tris = [];
    let guard = n * n + 8;
    while (idx.length > 3 && guard-- > 0) {
      let earFound = false;
      const m = idx.length;
      for (let i = 0; i < m; i++) {
        const iPrev = idx[(i - 1 + m) % m];
        const iCurr = idx[i];
        const iNext = idx[(i + 1) % m];
        const a = pts[iPrev], b = pts[iCurr], c = pts[iNext];
        const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (cross <= 1e-12) continue;

        let contains = false;
        for (let j = 0; j < m; j++) {
          const ij = idx[j];
          if (ij === iPrev || ij === iCurr || ij === iNext) continue;
          const p = pts[ij];
          if (pointInTriangle2D(p[0], p[1], a[0], a[1], b[0], b[1], c[0], c[1])) {
            contains = true;
            break;
          }
        }
        if (!contains) {
          tris.push([iPrev, iCurr, iNext]);
          idx.splice(i, 1);
          earFound = true;
          break;
        }
      }
      if (!earFound) break;
    }
    if (idx.length === 3) {
      tris.push([idx[0], idx[1], idx[2]]);
    } else if (idx.length > 3) {
      // Dejenere poligon için güvenli fan yedeği
      for (let i = 1; i + 1 < idx.length; i++) {
        tris.push([idx[0], idx[i], idx[i + 1]]);
      }
    }
    return tris;
  }

  function simplifyRing(ring, maxPts = 12) {
    // Tekrarlı son köşeyi temizle
    let pts = ring;
    if (pts.length >= 2) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (first[0] === last[0] && first[1] === last[1]) {
        pts = pts.slice(0, -1);
      }
    }
    // Çok yakın ardışık noktaları atla
    const clean = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const prev = clean[clean.length - 1];
      if (!prev || Math.abs(p[0] - prev[0]) + Math.abs(p[1] - prev[1]) > 0.5) {
        clean.push(p);
      }
    }
    if (clean.length <= maxPts) return clean;
    const out = [];
    const step = clean.length / maxPts;
    for (let i = 0; i < maxPts; i++) {
      out.push(clean[Math.floor(i * step)]);
    }
    return out;
  }

  // =========================================================================
  // 4. GERÇEK 3D OSM BİNA + 3D YOL/KÖPRÜ MESH ÜRETİCİ
  // =========================================================================
  function createCollector() {
    const localPos = [];
    const centers = [];
    const normals = [];
    const colors = [];
    const tectonics = [];
    const cityInfos = [];

    const pushVert = (lx, ly, lz, cx, cy, cz, nx, ny, nz, r, g, b, tec, lat, lon, hNorm, tier) => {
      localPos.push(lx, ly, lz);
      centers.push(cx, cy, cz);
      normals.push(nx, ny, nz);
      colors.push(r, g, b);
      tectonics.push(tec[0], tec[1], tec[2], tec[3]);
      cityInfos.push(lat, lon, hNorm, tier);
    };

    return {
      localPos,
      centers,
      normals,
      colors,
      tectonics,
      cityInfos,
      pushVert,
      vertexCount: () => localPos.length / 3
    };
  }

  /**
   * Gerçek OpenFreeMap vektör karolarından:
   *  - Extrude edilmiş gerçek 3D OSM binaları (gerçek poligon ayak izi + gerçek yükseklik + uydu çatı rengi)
   *  - Gerçek 3D WebGL karayolu, bulvar, otoyol, köprü ve raylı sistem şeritleri
   *  - Gerçek Türkçe cadde/bulvar/köprü/mahalle etiketleri
   * üretir.
   */
  function buildRealOsmCityData(tilesData, rawSatCanvas, tx0, ty0, z, bounds, sampleSurfaceY, lonToX, latToZ, computeTec) {
    if (!tilesData || !tilesData.length) return null;
    const [lonW, lonE, latS, latN] = bounds;

    // Uydu piksellerinden gerçek bina çatı rengini örneklemek için ham uydu görüntüsünü oku
    let imgData = null;
    let imgW = 0;
    let imgH = 0;
    if (rawSatCanvas) {
      try {
        imgW = rawSatCanvas.width;
        imgH = rawSatCanvas.height;
        imgData = rawSatCanvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, imgW, imgH).data;
      } catch (_) {
        imgData = null;
      }
    }

    const sampleSatRgb = (u, v) => {
      if (!imgData || !imgW || !imgH) return null;
      const px = clamp(Math.floor(u * imgW), 1, imgW - 2);
      const py = clamp(Math.floor(v * imgH), 1, imgH - 2);
      let r = 0, g = 0, b = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const idx = ((py + dy) * imgW + (px + dx)) * 4;
          r += imgData[idx];
          g += imgData[idx + 1];
          b += imgData[idx + 2];
        }
      }
      return [r / 9, g / 9, b / 9];
    };

    const buildingCol = createCollector();
    const roadCol = createCollector();

    // -----------------------------------------------------------------------
    // A) GERÇEK OSM BİNALARI (z >= 13, özellikle z=14'te binlerce gerçek bina)
    // -----------------------------------------------------------------------
    const candidates = [];
    const halfPx = 0.5;
    if (z >= 13) {
      for (const tile of tilesData) {
        const bl = tile.layers.building;
        if (!bl || !bl.features.length) continue;
        const ext = bl.extent || 4096;
        const n = tile.n;

        for (let fi = 0; fi < bl.features.length; fi++) {
          const feat = bl.features[fi];
          if (feat.props.hide_3d) continue;
          const rawH = Number(feat.props.render_height) || 0;
          const minH = Number(feat.props.render_min_height) || 0;

          for (let ri = 0; ri < feat.geom.length; ri++) {
            const rawRing = feat.geom[ri];
            if (rawRing.length < 4) continue;

            // MVT ekran koordinatlarında (y aşağı) dış halka saat yönünde (signedArea > 0); iç boşluklar (avlu) < 0
            let area2 = 0;
            for (let k = 0; k < rawRing.length; k++) {
              const p = rawRing[k];
              const q = rawRing[(k + 1) % rawRing.length];
              area2 += p[0] * q[1] - q[0] * p[1];
            }
            if (area2 <= 2.0) continue; // Avlu boşluğu veya çok minik gürültü

            const ring = simplifyRing(rawRing, 11);
            if (ring.length < 3) continue;

            let sumX = 0, sumY = 0;
            let minPx = 1e9, maxPx = -1e9, minPy = 1e9, maxPy = -1e9;
            for (let k = 0; k < ring.length; k++) {
              const rx = ring[k][0], ry = ring[k][1];
              sumX += rx;
              sumY += ry;
              if (rx < minPx) minPx = rx;
              if (rx > maxPx) maxPx = rx;
              if (ry < minPy) minPy = ry;
              if (ry > maxPy) maxPy = ry;
            }
            const cxTile = tile.tx + sumX / ring.length / ext;
            const cyTile = tile.ty + sumY / ring.length / ext;
            const uPatch = (cxTile - tx0) * halfPx;
            const vPatch = (cyTile - ty0) * halfPx;
            if (uPatch < 0.04 || uPatch > 0.96 || vPatch < 0.04 || vPatch > 0.96) continue;

            // Yumuşak dairesel uydu yamasının en dış köşelerini kes
            const rEdge = Math.hypot((uPatch - 0.5) * 2, (vPatch - 0.5) * 2);
            if (rEdge > 0.94) continue;

            const spanPx = Math.max(maxPx - minPx, maxPy - minPy);
            if (spanPx < 2.2) continue;

            const areaPx = area2 * 0.5;
            // Gerçek m² tahminî (z=14'te 1 karo ≈ 1870m -> 4096px, 1px ≈ 0.456m)
            const mPerPx = (1870 * Math.pow(2, 14 - z)) / ext;
            const areaM2 = areaPx * mPerPx * mPerPx;
            if (areaM2 < 36) continue;

            // OSM'de yükseklik etiketi yoksa taban alanı + merkeze yakınlığa göre gerçekçi Türk şehir kat tahmini
            const hashSeed = Math.abs(Math.sin(cxTile * 4123.7 + cyTile * 7919.3));
            const rawClampedH = rawH >= 3.0
              ? clamp(rawH, 4.0, areaM2 < 110 ? 36.0 : 220.0)
              : areaM2 > 2200
                ? 15 + hashSeed * 16
                : areaM2 > 600
                  ? 12 + hashSeed * 12
                  : areaM2 > 180
                    ? 9.5 + hashSeed * 10
                    : 6.5 + hashSeed * 5.5;
            const hMeters = rawClampedH;

            const prio = hMeters * 22 + Math.sqrt(areaM2) * 5.2 - rEdge * 110;
            candidates.push({
              tile,
              ext,
              n,
              ring,
              cxTile,
              cyTile,
              uPatch,
              vPatch,
              areaM2,
              hMeters,
              minH,
              prio,
              hashSeed
            });
          }
        }
      }

      // En yüksek öncelikli ~2100 gerçek binayı seç (Intel Haswell GPU için ideal vertex bütçesi)
      candidates.sort((a, b) => b.prio - a.prio);
      const maxBuildings = z >= 14 ? 2100 : 850;
      const maxBuildingVerts = 126000;
      const selected = candidates.slice(0, maxBuildings);

      for (let bi = 0; bi < selected.length; bi++) {
        if (buildingCol.vertexCount() > maxBuildingVerts) break;
        const b = selected[bi];
        const [cLon, cLat] = tileToLonLat(b.cxTile, b.cyTile, b.n);
        const cx = lonToX(cLon);
        const cz = latToZ(cLat);
        // Gerçek OSM bina ayak izleri daima karadadır; kaba 3km DEM deniz maskesi kıyı yarımadalarını (Eminönü/Karaköy/Kordon) yutmasın!
        const cy = Math.max(0.0, sampleSurfaceY(cLat, cLon));

        const elevM = (cy / 0.088) * 1000.0;
        const tec = computeTec ? computeTec(cLat, cLon, elevM) : [1, 0, 0, 0.5];

        // Gerçek poligon köşelerini yerel (dx, dz) koordinatlara çevir ve yamaç temel derinliğini ölç
        const localPts = [];
        let minCornerY = cy;
        for (let k = 0; k < b.ring.length; k++) {
          const [pLon, pLat] = tileToLonLat(b.tile.tx + b.ring[k][0] / b.ext, b.tile.ty + b.ring[k][1] / b.ext, b.n);
          const wx = lonToX(pLon);
          const wz = latToZ(pLat);
          const py = Math.max(0.0, sampleSurfaceY(pLat, pLon));
          if (py < minCornerY) minCornerY = py;
          localPts.push([wx - cx, wz - cz]);
        }

        // CCW normal yönü için sırala (yerel X sağa, Z aşağı)
        if (polygonSignedAreaXZ(localPts) < 0) localPts.reverse();

        // Mimari olarak okunabilir gerçek orantılı yükseklik (12m->0.00058, 30m->0.00144, 180m->0.00864)
        const baseLift = b.minH > 1.5 ? clamp((b.minH / 1000.0) * 0.048, 0, 0.004) : 0;
        const bh = clamp((b.hMeters / 1000.0) * 0.048, 0.00048, 0.0105);
        const yTop = bh;
        // Yamaçta bina köşesinin havada kalmaması için temel eteği aşağı gömülür
        const slopeDrop = Math.max(0, cy - minCornerY) * 2.4;
        const yBot = baseLift > 0 ? baseLift : -Math.max(0.0016, slopeDrop + 0.0009);

        // Uydu görüntüsünden çatı rengini örnekle -> gerçek Türk şehir dokusu
        const satRgb = sampleSatRgb(b.uPatch, b.vPatch);
        let wallCol, roofCol, tier;
        const isTallTower = b.hMeters >= 34 || (b.hMeters >= 24 && b.areaM2 < 900 && b.hashSeed > 0.55);
        if (isTallTower) {
          tier = 4.2; // Cam giydirme kule / gökdelen
          const shade = 0.86 + b.hashSeed * 0.24;
          wallCol = [clamp(0.46 * shade, 0, 1), clamp(0.64 * shade, 0, 1), clamp(0.80 * shade, 0, 1)];
          roofCol = [clamp(0.36 * shade, 0, 1), clamp(0.46 * shade, 0, 1), clamp(0.56 * shade, 0, 1)];
        } else if (satRgb) {
          const [sr, sg, sb] = satRgb;
          const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
          const isTerracotta = sr > sg + 9 && sr > sb + 14 && lum > 62 && lum < 210;
          if (isTerracotta) {
            tier = 5.2; // Kiremit çatılı Türk konut / tarihi yapı
            const wTone = clamp(0.76 + (lum / 255) * 0.16, 0.72, 0.92);
            wallCol = [wTone, wTone * 0.94, wTone * 0.85];
            roofCol = [
              clamp((sr / 255) * 0.52 + 0.40, 0.56, 0.86),
              clamp((sg / 255) * 0.42 + 0.18, 0.28, 0.48),
              clamp((sb / 255) * 0.36 + 0.12, 0.18, 0.34)
            ];
          } else {
            tier = 5.6; // Modern apartman / ticari / kamu binası
            const wTone = clamp(0.68 + (lum / 255) * 0.24, 0.64, 0.92);
            wallCol = [wTone, wTone * 0.98, wTone * 0.94];
            roofCol = [
              clamp((sr / 255) * 0.58 + 0.28, 0.42, 0.88),
              clamp((sg / 255) * 0.58 + 0.27, 0.42, 0.88),
              clamp((sb / 255) * 0.58 + 0.26, 0.42, 0.88)
            ];
          }
        } else {
          tier = 5.2;
          const wTone = 0.74 + b.hashSeed * 0.16;
          wallCol = [wTone, wTone * 0.96, wTone * 0.90];
          roofCol = [0.70, 0.42, 0.30];
        }

        const nPts = localPts.length;
        // 1) Dikey dış duvarlar (her poligon kenarı için 2 üçgen)
        for (let k = 0; k < nPts; k++) {
          const p0 = localPts[k];
          const p1 = localPts[(k + 1) % nPts];
          const ex = p1[0] - p0[0];
          const ez = p1[1] - p0[1];
          const elen = Math.hypot(ex, ez);
          if (elen < 1e-7) continue;
          // CCW (X sağ, Z aşağı) -> dış normal = (ez, 0, -ex) / len
          const nx = ez / elen;
          const nz = -ex / elen;
          const [wr, wg, wb] = wallCol;
          buildingCol.pushVert(p0[0], yBot, p0[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 0.0, tier);
          buildingCol.pushVert(p1[0], yBot, p1[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 0.0, tier);
          buildingCol.pushVert(p1[0], yTop, p1[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 1.0, tier);

          buildingCol.pushVert(p0[0], yBot, p0[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 0.0, tier);
          buildingCol.pushVert(p1[0], yTop, p1[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 1.0, tier);
          buildingCol.pushVert(p0[0], yTop, p0[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 1.0, tier);
        }

        // 2) Gerçek poligon çatı yüzeyi (kulak-kesme üçgenleri)
        const roofTris = triangulatePolygon2D(localPts);
        const [rr, rg, rb] = roofCol;
        for (let ti = 0; ti < roofTris.length; ti++) {
          const t = roofTris[ti];
          const pa = localPts[t[0]];
          const pb = localPts[t[1]];
          const pc = localPts[t[2]];
          buildingCol.pushVert(pa[0], yTop, pa[1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
          buildingCol.pushVert(pb[0], yTop, pb[1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
          buildingCol.pushVert(pc[0], yTop, pc[1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
        }
      }
    }

    // -----------------------------------------------------------------------
    // B) GERÇEK 3D WEBGL KARAYOLU, BULVAR, OTOYOL, KÖPRÜ VE RAYLI SİSTEM ŞERİTLERİ
    // -----------------------------------------------------------------------
    const roadScale = z >= 14 ? 1.0 : z === 13 ? 1.45 : 2.15;
    const maxRoadVerts = 54000;
    let roadSegCount = 0;

    const ALLOWED_3D_ROAD_CLASSES = new Set([
      "motorway",
      "trunk",
      "primary",
      "secondary",
      "tertiary",
      "rail",
      "transit",
      "bridge"
    ]);

    const getRoadStyle = (cls, isBridge) => {
      if (!ALLOWED_3D_ROAD_CLASSES.has(cls)) return null;
      if (isBridge) {
        return { halfW: 0.000068 * roadScale, lift: 0.00038, col: [0.46, 0.50, 0.58], tier: 7.6 };
      }
      if (cls === "motorway" || cls === "trunk") {
        return { halfW: 0.000135 * roadScale, lift: 0.00028, col: [0.22, 0.24, 0.29], tier: 7.4 };
      }
      if (cls === "primary") {
        return { halfW: 0.000105 * roadScale, lift: 0.00024, col: [0.24, 0.27, 0.32], tier: 7.2 };
      }
      if (cls === "secondary") {
        return { halfW: 0.000080 * roadScale, lift: 0.00020, col: [0.26, 0.29, 0.34], tier: 7.15 };
      }
      if (cls === "tertiary" && z >= 13) {
        return { halfW: 0.000062 * roadScale, lift: 0.00016, col: [0.27, 0.30, 0.35], tier: 7.1 };
      }
      if (cls === "rail" || cls === "transit") {
        return { halfW: 0.000054 * roadScale, lift: 0.00021, col: [0.42, 0.52, 0.64], tier: 7.8 };
      }
      return null;
    };

    for (const tile of tilesData) {
      if (roadCol.vertexCount() > maxRoadVerts) break;
      const tr = tile.layers.transportation;
      if (!tr || !tr.features.length) continue;
      const ext = tr.extent || 4096;
      const n = tile.n;

      for (let fi = 0; fi < tr.features.length; fi++) {
        if (roadCol.vertexCount() > maxRoadVerts) break;
        const feat = tr.features[fi];
        if (feat.props.brunnel === "tunnel") continue;
        const cls = feat.props.class;
        const isBridge = feat.props.brunnel === "bridge" || cls === "bridge";
        const style = getRoadStyle(cls, isBridge);
        if (!style) continue;

        for (let li = 0; li < feat.geom.length; li++) {
          const line = feat.geom[li];
          if (line.length < 2) continue;

          // Dairesel şehir çekirdeği (rEdge <= 0.87) dışında kalan kısımlarda poliline'ı böl -> sıfır kenar oku/kiriş!
          const runs = [];
          let curRun = [];
          for (let k = 0; k < line.length; k++) {
            const txCoord = tile.tx + line[k][0] / ext;
            const tyCoord = tile.ty + line[k][1] / ext;
            const uPatch = (txCoord - tx0) * halfPx;
            const vPatch = (tyCoord - ty0) * halfPx;
            const rEdge = Math.hypot((uPatch - 0.5) * 2, (vPatch - 0.5) * 2);
            if (uPatch < 0.03 || uPatch > 0.97 || vPatch < 0.03 || vPatch > 0.97 || rEdge > 0.87) {
              if (curRun.length >= 2) runs.push(curRun);
              curRun = [];
              continue;
            }
            const [lon, lat] = tileToLonLat(txCoord, tyCoord, n);
            const wx = lonToX(lon);
            const wz = latToZ(lat);
            const sy = Math.max(0.0, sampleSurfaceY(lat, lon));
            curRun.push({ wx, wz, sy, lat, lon });
          }
          if (curRun.length >= 2) runs.push(curRun);
          if (!runs.length) continue;

          const [cr, cg, cb] = style.col;

          for (let rIdx = 0; rIdx < runs.length; rIdx++) {
            const rawRun = runs[rIdx];
            // Uzun yol parçalarını arazi üçgen kıvrımlarına birebir yapıştırmak için 300m alt parçalarına böl
            const wPts = [rawRun[0]];
            for (let k = 0; k < rawRun.length - 1; k++) {
              const a = rawRun[k];
              const b = rawRun[k + 1];
              const sl = Math.hypot(b.wx - a.wx, b.wz - a.wz);
              if (sl > 0.0028 && sl < 0.022) {
                const subs = Math.min(6, Math.ceil(sl / 0.0026));
                for (let s = 1; s < subs; s++) {
                  const t = s / subs;
                  const sLat = a.lat + (b.lat - a.lat) * t;
                  const sLon = a.lon + (b.lon - a.lon) * t;
                  wPts.push({
                    wx: lonToX(sLon),
                    wz: latToZ(sLat),
                    sy: Math.max(0.0, sampleSurfaceY(sLat, sLon)),
                    lat: sLat,
                    lon: sLon
                  });
                }
              }
              wPts.push(b);
            }

            const mid = wPts[Math.floor(wPts.length / 2)];
            const tec = computeTec ? computeTec(mid.lat, mid.lon, (mid.sy / 0.088) * 1000) : [1, 0, 0, 0.5];

            for (let k = 0; k < wPts.length - 1; k++) {
              const p0 = wPts[k];
              const p1 = wPts[k + 1];
              const dx = p1.wx - p0.wx;
              const dz = p1.wz - p0.wz;
              const segLen = Math.hypot(dx, dz);
              if (segLen < 1e-6 || segLen > 0.022) continue;

              const px = (-dz / segLen) * style.halfW;
              const pz = (dx / segLen) * style.halfW;
              const lift = style.lift;

              // Her köşe kendi exact terrain yüksekliğini aCenter.y'de taşır -> uExag ile birebir yapışık!
              roadCol.pushVert(px, lift, pz, p0.wx, p0.sy, p0.wz, 0, 1, 0, cr, cg, cb, tec, p0.lat, p0.lon, 0, style.tier);
              roadCol.pushVert(-px, lift, -pz, p0.wx, p0.sy, p0.wz, 0, 1, 0, cr, cg, cb, tec, p0.lat, p0.lon, 0, style.tier);
              roadCol.pushVert(-px, lift, -pz, p1.wx, p1.sy, p1.wz, 0, 1, 0, cr, cg, cb, tec, p1.lat, p1.lon, 0, style.tier);

              roadCol.pushVert(px, lift, pz, p0.wx, p0.sy, p0.wz, 0, 1, 0, cr, cg, cb, tec, p0.lat, p0.lon, 0, style.tier);
              roadCol.pushVert(-px, lift, -pz, p1.wx, p1.sy, p1.wz, 0, 1, 0, cr, cg, cb, tec, p1.lat, p1.lon, 0, style.tier);
              roadCol.pushVert(px, lift, pz, p1.wx, p1.sy, p1.wz, 0, 1, 0, cr, cg, cb, tec, p1.lat, p1.lon, 0, style.tier);
              roadSegCount++;
            }
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // C) GERÇEK TÜRKÇE CADDE / BULVAR / KÖPRÜ / MAHALLE ETİKETLERİ
    // -----------------------------------------------------------------------
    const labels = [];
    const seenLabels = new Set();
    const addLabel = (name, lat, lon, kind, prio) => {
      const clean = String(name || "").trim();
      if (!clean || clean.length < 3 || clean.length > 36) return;
      if (lat < latS || lat > latN || lon < lonW || lon > lonE) return;
      const normKey = clean.toLocaleLowerCase("tr-TR");
      if (seenLabels.has(normKey)) return;
      seenLabels.add(normKey);
      labels.push({ name: clean, lat, lon, kind, prio });
    };

    for (const tile of tilesData) {
      const n = tile.n;
      const pl = tile.layers.place;
      if (pl) {
        const ext = pl.extent || 4096;
        for (const f of pl.features) {
          const nm = f.props["name:tr"] || f.props.name;
          const pt = f.geom?.[0]?.[0];
          if (!nm || !pt) continue;
          const cls = f.props.class || "";
          if (!["suburb", "quarter", "neighbourhood", "town", "city_block"].includes(cls)) continue;
          const [lon, lat] = tileToLonLat(tile.tx + pt[0] / ext, tile.ty + pt[1] / ext, n);
          addLabel(nm, lat, lon, "place", cls === "suburb" || cls === "town" ? 100 : 75);
        }
      }
      const tn = tile.layers.transportation_name;
      if (tn) {
        const ext = tn.extent || 4096;
        for (const f of tn.features) {
          const nm = f.props["name:tr"] || f.props.name;
          const line = f.geom?.[0];
          if (!nm || !line || !line.length) continue;
          const cls = f.props.class || "";
          let prio = 0;
          if (cls === "motorway" || cls === "trunk") prio = 92;
          else if (cls === "primary") prio = 80;
          else if (cls === "secondary") prio = 64;
          else if (cls === "tertiary" && z >= 14) prio = 46;
          else if (cls === "bridge") prio = 88;
          if (!prio) continue;
          const midPt = line[Math.floor(line.length / 2)];
          const [lon, lat] = tileToLonLat(tile.tx + midPt[0] / ext, tile.ty + midPt[1] / ext, n);
          addLabel(nm, lat, lon, "road", prio);
        }
      }
    }
    labels.sort((a, b) => b.prio - a.prio);
    const placeLabels = labels.filter((l) => l.kind === "place").slice(0, 10);
    const roadLabels = labels.filter((l) => l.kind === "road").slice(0, 12);
    const balancedLabels = [...placeLabels, ...roadLabels];

    return {
      buildingMesh:
        buildingCol.vertexCount() > 0
          ? {
              localPos: new Float32Array(buildingCol.localPos),
              centers: new Float32Array(buildingCol.centers),
              normals: new Float32Array(buildingCol.normals),
              colors: new Float32Array(buildingCol.colors),
              tectonics: new Float32Array(buildingCol.tectonics),
              cityInfos: new Float32Array(buildingCol.cityInfos),
              vertexCount: buildingCol.vertexCount(),
              buildingCount: Math.min(candidates.length, z >= 14 ? 2100 : 850)
            }
          : null,
      roadMesh:
        roadCol.vertexCount() > 0
          ? {
              localPos: new Float32Array(roadCol.localPos),
              centers: new Float32Array(roadCol.centers),
              normals: new Float32Array(roadCol.normals),
              colors: new Float32Array(roadCol.colors),
              tectonics: new Float32Array(roadCol.tectonics),
              cityInfos: new Float32Array(roadCol.cityInfos),
              vertexCount: roadCol.vertexCount(),
              roadSegCount
            }
          : null,
      labels: balancedLabels,
      stats: {
        zoom: z,
        buildingCount: buildingCol.vertexCount() > 0 ? Math.min(candidates.length, z >= 14 ? 2100 : 850) : 0,
        roadSegCount
      }
    };
  }

  window.OsmCityEngine = {
    ll2tileFrac,
    tileToLonLat,
    decodeMVT,
    fetchOsmTileBlock,
    renderOsmRoadsToCanvas,
    buildRealOsmCityData
  };
})();
