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
  const WANTED_LAYERS = new Set([
    "building",
    "transportation",
    "transportation_name",
    "park",
    "place",
    "landcover",
    "landuse",
    "water"
  ]);

  let cachedTemplate = null;
  let templatePromise = null;
  const tileCache = new Map(); // "z/x/y" -> decoded layers | null
  const MAX_TILE_CACHE = 48;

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
   * Belirli bir dikdörtgen karo aralığındaki [minTx..maxTx, minTy..maxTy] OpenFreeMap karolarını paralel çeker.
   */
  async function fetchOsmTilesInRect(z, minTx, maxTx, minTy, maxTy) {
    const coords = [];
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        coords.push([tx, ty]);
      }
    }
    const results = await Promise.all(coords.map(([tx, ty]) => fetchSingleTile(z, tx, ty)));
    return results.filter(Boolean);
  }

  /**
   * 2x2 OpenFreeMap vektör karo bloğunu paralel çeker.
   * Bu 2x2 karo alanı, (z+1) çözünürlüğündeki 4x4 (1024x1024) ArcGIS uydu mozağiyle birebir örtüşür.
   */
  async function fetchOsmTileBlock(z, tx0, ty0) {
    return fetchOsmTilesInRect(z, tx0, tx0 + 1, ty0, ty0 + 1);
  }

  // =========================================================================
  // 2. GERÇEK OSM YOLLARINI 1024x1024 UYDU KAPLAMASINA YÜKSEK KESKİNLİKLE İŞLE
  // =========================================================================
  const ROAD_CANVAS_PASSES = [
    // [sınıf kümesi, dış kontur genişliği, dış renk, iç asfalt genişliği, iç renk, orta çizgi rengi]
    {
      classes: new Set(["path", "footway", "cycleway", "pedestrian"]),
      casingW: 0,
      casingCol: null,
      fillW: 1.0,
      fillCol: "rgba(186, 196, 208, 0.30)",
      centerCol: null
    },
    {
      classes: new Set(["track"]),
      casingW: 0,
      casingCol: null,
      fillW: 1.5,
      fillCol: "rgba(148, 128, 102, 0.50)",
      centerCol: null
    },
    {
      classes: new Set(["service"]),
      casingW: 0,
      casingCol: null,
      fillW: 1.6,
      fillCol: "rgba(30, 38, 50, 0.48)",
      centerCol: null
    },
    {
      classes: new Set(["minor", "minor_construction"]),
      casingW: 3.1,
      casingCol: "rgba(218, 226, 236, 0.26)",
      fillW: 2.1,
      fillCol: "rgba(26, 33, 45, 0.65)",
      centerCol: null
    },
    {
      classes: new Set(["tertiary", "tertiary_construction"]),
      casingW: 4.6,
      casingCol: "rgba(226, 232, 240, 0.34)",
      fillW: 3.2,
      fillCol: "rgba(22, 28, 39, 0.74)",
      centerCol: null
    },
    {
      classes: new Set(["secondary", "secondary_construction"]),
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

  function renderOsmRoadsToCanvas(ctx2d, tilesData, txOrigin, tyOrigin, size, z, tileSpan = 2.0) {
    if (!ctx2d || !tilesData || !tilesData.length) return;
    const widthScale = tileSpan <= 1.1 ? 1.18 : z >= 14 ? 1.0 : z === 13 ? 0.72 : 0.48;
    const tilePx = size / (tileSpan || 2.0);

    ctx2d.save();
    ctx2d.lineCap = "round";
    ctx2d.lineJoin = "round";

    // 1) Demiryolu / Metro / Tramvay hatları
    ctx2d.beginPath();
    for (const tile of tilesData) {
      const tr = tile.layers.transportation;
      if (!tr) continue;
      const ox = (tile.tx - txOrigin) * tilePx;
      const oy = (tile.ty - tyOrigin) * tilePx;
      const sc = tilePx / (tr.extent || 4096);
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

    // 2) Hiyerarşik karayolu ağı (patika -> köy yolu -> sokak -> cadde -> bulvar -> otoyol)
    for (const pass of ROAD_CANVAS_PASSES) {
      // Küçük patika/servis yollarını uzak z<=12 veya z<=13 görünümünde atlayarak gürültüyü önle
      if (z <= 12 && (pass.classes.has("service") || pass.classes.has("minor") || pass.classes.has("track") || pass.classes.has("path"))) continue;
      if (z <= 13 && pass.classes.has("path")) continue;

      const buildPath = () => {
        ctx2d.beginPath();
        let count = 0;
        for (const tile of tilesData) {
          const tr = tile.layers.transportation;
          if (!tr) continue;
          const ox = (tile.tx - txOrigin) * tilePx;
          const oy = (tile.ty - tyOrigin) * tilePx;
          const sc = tilePx / (tr.extent || 4096);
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
      const ox = (tile.tx - txOrigin) * tilePx;
      const oy = (tile.ty - tyOrigin) * tilePx;
      const sc = tilePx / (tr.extent || 4096);
      for (const f of tr.features) {
        if (f.props.brunnel !== "bridge" && f.props.class !== "bridge") continue;
        if (f.props.class === "path" || f.props.class === "footway" || f.props.class === "steps") continue;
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
      ctx2d.lineWidth = Math.max(2.6, 8.2 * widthScale);
      ctx2d.stroke();
      ctx2d.strokeStyle = "rgba(38, 49, 64, 0.94)";
      ctx2d.lineWidth = Math.max(1.8, 5.4 * widthScale);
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

  function pointInRing2D(px, py, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  // Önceden hesaplanmış 3 ve 5 köşeli çember açıları (ağaç gövdesi, yaprak tacı ve sokak lambası için sıfır GC)
  const COS3 = [1, -0.5, -0.5];
  const SIN3 = [0, 0.8660254, -0.8660254];
  const COS5 = [1, 0.309017, -0.809017, -0.809017, 0.309017];
  const SIN5 = [0, 0.9510565, 0.5877853, -0.5877853, -0.9510565];
  const COS5_ROT = [0.809017, -0.309017, -1, -0.309017, 0.809017];
  const SIN5_ROT = [0.5877853, 0.9510565, 0, -0.9510565, -0.5877853];

  function pushTree3D(col, cx, cy, cz, cLat, cLon, tec, heightW, radiusW, species, crownCol, seed) {
    // 1) 3 yüzlü hafif konik kahverengi ağaç gövdesi (tier = 8.15)
    const trunkR0 = radiusW * (species === 1 ? 0.24 : 0.19);
    const trunkR1 = radiusW * (species === 1 ? 0.12 : 0.10);
    const trunkTop = heightW * (species === 1 ? 0.30 : 0.42);
    const yBase = -0.00022; // Yamaçta köklerin havada kalmaması için hafif zemin gömülmesi
    const trCol = [0.32 + seed * 0.05, 0.21 + seed * 0.04, 0.13 + seed * 0.03];
    for (let i = 0; i < 3; i++) {
      const ni = (i + 1) % 3;
      const x0a = COS3[i] * trunkR0, z0a = SIN3[i] * trunkR0;
      const x0b = COS3[ni] * trunkR0, z0b = SIN3[ni] * trunkR0;
      const x1a = COS3[i] * trunkR1, z1a = SIN3[i] * trunkR1;
      const x1b = COS3[ni] * trunkR1, z1b = SIN3[ni] * trunkR1;
      const nx = (COS3[i] + COS3[ni]) * 0.5;
      const nz = (SIN3[i] + SIN3[ni]) * 0.5;
      const nl = Math.hypot(nx, nz) || 1;
      col.pushVert(x0a, yBase, z0a, cx, cy, cz, nx / nl, 0.12, nz / nl, trCol[0], trCol[1], trCol[2], tec, cLat, cLon, 0.0, 8.15);
      col.pushVert(x0b, yBase, z0b, cx, cy, cz, nx / nl, 0.12, nz / nl, trCol[0], trCol[1], trCol[2], tec, cLat, cLon, 0.0, 8.15);
      col.pushVert(x1b, trunkTop, z1b, cx, cy, cz, nx / nl, 0.12, nz / nl, trCol[0], trCol[1], trCol[2], tec, cLat, cLon, 0.30, 8.15);

      col.pushVert(x0a, yBase, z0a, cx, cy, cz, nx / nl, 0.12, nz / nl, trCol[0], trCol[1], trCol[2], tec, cLat, cLon, 0.0, 8.15);
      col.pushVert(x1b, trunkTop, z1b, cx, cy, cz, nx / nl, 0.12, nz / nl, trCol[0], trCol[1], trCol[2], tec, cLat, cLon, 0.30, 8.15);
      col.pushVert(x1a, trunkTop, z1a, cx, cy, cz, nx / nl, 0.12, nz / nl, trCol[0], trCol[1], trCol[2], tec, cLat, cLon, 0.30, 8.15);
    }

    const [cr, cg, cb] = crownCol;
    const darkCr = [cr * 0.74, cg * 0.78, cb * 0.78];
    const brightCr = [Math.min(1, cr * 1.16), Math.min(1, cg * 1.15), Math.min(1, cb * 1.10)];

    if (species === 1) {
      // 2a) İğne yapraklı Akdeniz Çamı / Servi (zarif ince iki katlı 5 yüzlü taç, tier = 8.75)
      const y1Bot = heightW * 0.22;
      const y1Top = heightW * 0.70;
      const r1 = radiusW * 0.96;
      for (let i = 0; i < 5; i++) {
        const ni = (i + 1) % 5;
        const nx = (COS5[i] + COS5[ni]) * 0.5;
        const nz = (SIN5[i] + SIN5[ni]) * 0.5;
        const nl = Math.hypot(nx, 0.52, nz) || 1;
        col.pushVert(COS5[i] * r1, y1Bot, SIN5[i] * r1, cx, cy, cz, nx / nl, 0.52 / nl, nz / nl, darkCr[0], darkCr[1], darkCr[2], tec, cLat, cLon, 0.35, 8.75);
        col.pushVert(COS5[ni] * r1, y1Bot, SIN5[ni] * r1, cx, cy, cz, nx / nl, 0.52 / nl, nz / nl, darkCr[0], darkCr[1], darkCr[2], tec, cLat, cLon, 0.35, 8.75);
        col.pushVert(0, y1Top, 0, cx, cy, cz, nx / nl, 0.52 / nl, nz / nl, cr, cg, cb, tec, cLat, cLon, 0.74, 8.75);
      }
      const y2Bot = heightW * 0.48;
      const y2Top = heightW;
      const r2 = radiusW * 0.66;
      for (let i = 0; i < 5; i++) {
        const ni = (i + 1) % 5;
        const nx = (COS5_ROT[i] + COS5_ROT[ni]) * 0.5;
        const nz = (SIN5_ROT[i] + SIN5_ROT[ni]) * 0.5;
        const nl = Math.hypot(nx, 0.58, nz) || 1;
        col.pushVert(COS5_ROT[i] * r2, y2Bot, SIN5_ROT[i] * r2, cx, cy, cz, nx / nl, 0.58 / nl, nz / nl, cr, cg, cb, tec, cLat, cLon, 0.62, 8.75);
        col.pushVert(COS5_ROT[ni] * r2, y2Bot, SIN5_ROT[ni] * r2, cx, cy, cz, nx / nl, 0.58 / nl, nz / nl, cr, cg, cb, tec, cLat, cLon, 0.62, 8.75);
        col.pushVert(0, y2Top, 0, cx, cy, cz, nx / nl, 0.58 / nl, nz / nl, brightCr[0], brightCr[1], brightCr[2], tec, cLat, cLon, 1.0, 8.75);
      }
    } else {
      // 2b) Geniş yapraklı Çınar / Park / Meşe Ağacı (yuvarlak organik kubbe taç, sivri koni DEĞİL! tier = 8.45)
      const yLo = heightW * 0.34;
      const yMid = heightW * 0.58;
      const yUp = heightW * 0.86;
      const yTop = heightW;
      const rMid = radiusW * 1.02;
      const rUp = radiusW * 0.66;
      for (let i = 0; i < 5; i++) {
        const ni = (i + 1) % 5;
        const nx = (COS5[i] + COS5[ni]) * 0.5;
        const nz = (SIN5[i] + SIN5[ni]) * 0.5;
        const nlLo = Math.hypot(nx, 0.35, nz) || 1;
        const nlMid = Math.hypot(nx, 0.45, nz) || 1;
        const nlUp = Math.hypot(nx, 0.88, nz) || 1;
        const mx0 = COS5[i] * rMid, mz0 = SIN5[i] * rMid;
        const mx1 = COS5[ni] * rMid, mz1 = SIN5[ni] * rMid;
        const ux0 = COS5[i] * rUp, uz0 = SIN5[i] * rUp;
        const ux1 = COS5[ni] * rUp, uz1 = SIN5[ni] * rUp;
        // Alt gölge çanağı
        col.pushVert(0, yLo, 0, cx, cy, cz, nx / nlLo, -0.35 / nlLo, nz / nlLo, darkCr[0], darkCr[1], darkCr[2], tec, cLat, cLon, 0.42, 8.45);
        col.pushVert(mx1, yMid, mz1, cx, cy, cz, nx / nlMid, 0.22 / nlMid, nz / nlMid, darkCr[0], darkCr[1], darkCr[2], tec, cLat, cLon, 0.62, 8.45);
        col.pushVert(mx0, yMid, mz0, cx, cy, cz, nx / nlMid, 0.22 / nlMid, nz / nlMid, darkCr[0], darkCr[1], darkCr[2], tec, cLat, cLon, 0.62, 8.45);
        // Orta dolgun yan yaprak kemeri
        col.pushVert(mx0, yMid, mz0, cx, cy, cz, nx / nlMid, 0.45 / nlMid, nz / nlMid, cr, cg, cb, tec, cLat, cLon, 0.65, 8.45);
        col.pushVert(mx1, yMid, mz1, cx, cy, cz, nx / nlMid, 0.45 / nlMid, nz / nlMid, cr, cg, cb, tec, cLat, cLon, 0.65, 8.45);
        col.pushVert(ux1, yUp, uz1, cx, cy, cz, nx / nlUp, 0.85 / nlUp, nz / nlUp, brightCr[0], brightCr[1], brightCr[2], tec, cLat, cLon, 0.88, 8.45);

        col.pushVert(mx0, yMid, mz0, cx, cy, cz, nx / nlMid, 0.45 / nlMid, nz / nlMid, cr, cg, cb, tec, cLat, cLon, 0.65, 8.45);
        col.pushVert(ux1, yUp, uz1, cx, cy, cz, nx / nlUp, 0.85 / nlUp, nz / nlUp, brightCr[0], brightCr[1], brightCr[2], tec, cLat, cLon, 0.88, 8.45);
        col.pushVert(ux0, yUp, uz0, cx, cy, cz, nx / nlUp, 0.85 / nlUp, nz / nlUp, brightCr[0], brightCr[1], brightCr[2], tec, cLat, cLon, 0.88, 8.45);
        // Üst yuvarlak tepe kapağı
        col.pushVert(ux0, yUp, uz0, cx, cy, cz, nx / nlUp, 0.92 / nlUp, nz / nlUp, brightCr[0], brightCr[1], brightCr[2], tec, cLat, cLon, 0.92, 8.45);
        col.pushVert(ux1, yUp, uz1, cx, cy, cz, nx / nlUp, 0.92 / nlUp, nz / nlUp, brightCr[0], brightCr[1], brightCr[2], tec, cLat, cLon, 0.92, 8.45);
        col.pushVert(0, yTop, 0, cx, cy, cz, 0, 1, 0, brightCr[0], brightCr[1], brightCr[2], tec, cLat, cLon, 1.0, 8.45);
      }
    }
  }

  function pushLamppost3D(col, cx, cy, cz, cLat, cLon, tec, heightW) {
    // İnce antrasit sokak direği (tier = 9.2) + tepede parlayan sıcak amber lamba başlığı (tier = 9.6)
    const rPole = 0.000010;
    const rLamp = 0.000032;
    const yBot = -0.00018;
    const yLamp = heightW;
    const yTop = heightW + 0.000068;
    for (let i = 0; i < 3; i++) {
      const ni = (i + 1) % 3;
      const nx = (COS3[i] + COS3[ni]) * 0.5;
      const nz = (SIN3[i] + SIN3[ni]) * 0.5;
      const nl = Math.hypot(nx, nz) || 1;
      col.pushVert(COS3[i] * rPole, yBot, SIN3[i] * rPole, cx, cy, cz, nx / nl, 0, nz / nl, 0.24, 0.27, 0.32, tec, cLat, cLon, 0.0, 9.2);
      col.pushVert(COS3[ni] * rPole, yBot, SIN3[ni] * rPole, cx, cy, cz, nx / nl, 0, nz / nl, 0.24, 0.27, 0.32, tec, cLat, cLon, 0.0, 9.2);
      col.pushVert(COS3[ni] * rPole * 0.7, yLamp, SIN3[ni] * rPole * 0.7, cx, cy, cz, nx / nl, 0, nz / nl, 0.28, 0.31, 0.36, tec, cLat, cLon, 0.9, 9.2);
      // Üst lamba feneri (gece sıcak altın amber parlar!)
      col.pushVert(COS3[i] * rLamp, yLamp, SIN3[i] * rLamp, cx, cy, cz, nx / nl, 0.4, nz / nl, 1.0, 0.86, 0.54, tec, cLat, cLon, 1.0, 9.6);
      col.pushVert(COS3[ni] * rLamp, yLamp, SIN3[ni] * rLamp, cx, cy, cz, nx / nl, 0.4, nz / nl, 1.0, 0.86, 0.54, tec, cLat, cLon, 1.0, 9.6);
      col.pushVert(0, yTop, 0, cx, cy, cz, 0, 1, 0, 1.0, 0.94, 0.74, tec, cLat, cLon, 1.0, 9.6);
    }
  }

  /**
   * Uydu görüntüsünden tespit edilen OSM dışı (haritalanmamış) ev/apartman/köy yapısı için
   * sokak açısına hizalı 3D bina (isteğe bağlı 4 eğimli kırma kiremit çatılı) üretir.
   */
  function pushSatHouse3D(col, cx, cy, cz, cLat, cLon, tec, halfW, halfD, cosA, sinA, yBot, yTop, wallCol, roofCol, tier, pitched) {
    // 4 köşe (CCW yerel XZ düzleminde)
    const c0x = -halfW * cosA - halfD * sinA, c0z = -halfW * sinA + halfD * cosA;
    const c1x = halfW * cosA - halfD * sinA, c1z = halfW * sinA + halfD * cosA;
    const c2x = halfW * cosA + halfD * sinA, c2z = halfW * sinA - halfD * cosA;
    const c3x = -halfW * cosA + halfD * sinA, c3z = -halfW * sinA - halfD * cosA;
    const pts = [[c0x, c0z], [c1x, c1z], [c2x, c2z], [c3x, c3z]];
    if (polygonSignedAreaXZ(pts) < 0) pts.reverse();

    const [wr, wg, wb] = wallCol;
    for (let k = 0; k < 4; k++) {
      const p0 = pts[k];
      const p1 = pts[(k + 1) & 3];
      const ex = p1[0] - p0[0];
      const ez = p1[1] - p0[1];
      const elen = Math.hypot(ex, ez) || 1;
      const nx = ez / elen;
      const nz = -ex / elen;
      col.pushVert(p0[0], yBot, p0[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 0.0, tier);
      col.pushVert(p1[0], yBot, p1[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 0.0, tier);
      col.pushVert(p1[0], yTop, p1[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 1.0, tier);

      col.pushVert(p0[0], yBot, p0[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 0.0, tier);
      col.pushVert(p1[0], yTop, p1[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(p0[0], yTop, p0[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 1.0, tier);
    }

    const [rr, rg, rb] = roofCol;
    if (pitched) {
      const ridgeH = yTop + Math.min(0.00024, Math.min(halfW, halfD) * 0.42);
      for (let k = 0; k < 4; k++) {
        const p0 = pts[k];
        const p1 = pts[(k + 1) & 3];
        const mx = (p0[0] + p1[0]) * 0.5;
        const mz = (p0[1] + p1[1]) * 0.5;
        const nl = Math.hypot(mx, ridgeH - yTop, mz) || 1;
        const rnx = (mx / nl) * 0.35;
        const rnz = (mz / nl) * 0.35;
        const rny = Math.sqrt(Math.max(0.2, 1 - rnx * rnx - rnz * rnz));
        col.pushVert(p0[0], yTop, p0[1], cx, cy, cz, rnx, rny, rnz, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
        col.pushVert(p1[0], yTop, p1[1], cx, cy, cz, rnx, rny, rnz, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
        col.pushVert(0, ridgeH, 0, cx, cy, cz, 0, 1, 0, Math.min(1, rr * 1.08), Math.min(1, rg * 1.06), Math.min(1, rb * 1.04), tec, cLat, cLon, 1.0, tier);
      }
    } else {
      col.pushVert(pts[0][0], yTop, pts[0][1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(pts[1][0], yTop, pts[1][1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(pts[2][0], yTop, pts[2][1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);

      col.pushVert(pts[0][0], yTop, pts[0][1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(pts[2][0], yTop, pts[2][1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(pts[3][0], yTop, pts[3][1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
    }
  }

  /**
   * Gerçek OpenFreeMap vektör karoları + 1024x1024 uydu hibrit motoru:
   *  - Odak öncelikli yoğun 3D OSM binaları (6.500'e kadar gerçek bina ayak izi + kat yüksekliği + uydu çatı rengi)
   *  - OSM'de haritalanmamış mahalle, ilçe ve köyler için uydu tabanlı kiremit/betonarme ev tamamlaması (sokak açısına hizalı + kırma çatılı)
   *  - Gerçek 3D WebGL otoyol, bulvar, cadde, mahalle sokağı, servis yolu, köy/arazi yolu, köprü ve raylı sistem şeritleri
   *  - Gerçek 3D ağaçlar (OSM park/orman/meyve bahçesi/zeytinlik/bağ/mezarlık + Anadolu iklimine uyarlı uydu yeşil örtüsü)
   *  - Gerçek 3D bulvar, cadde ve sokak aydınlatma direkleri
   *  - Gerçek Türkçe şehir/ilçe/köy/mahalle/cadde/sokak etiketleri
   */
  function buildRealOsmCityData(tilesData, rawSatCanvas, txOrigin, tyOrigin, z, bounds, sampleSurfaceY, lonToX, latToZ, computeTec, opts = {}) {
    const safeTiles = Array.isArray(tilesData) ? tilesData : [];
    if (!safeTiles.length && !rawSatCanvas) return null;
    const [lonW, lonE, latS, latN] = bounds;
    const tileSpan = opts.tileSpan || 2.0;
    const invSpan = 1.0 / tileSpan;
    const ultraClose = tileSpan <= 1.1;

    // Odak noktasının yama içindeki normalize (u, v) konumu
    const uFocus = opts.focusLon != null ? clamp((opts.focusLon - lonW) / Math.max(1e-6, lonE - lonW), 0.1, 0.9) : 0.5;
    const vFocus = opts.focusLat != null ? clamp((latN - opts.focusLat) / Math.max(1e-6, latN - latS), 0.1, 0.9) : 0.5;

    // Uydu piksellerinden gerçek bina çatı rengi, haritalanmamış ev ve ağaç örtüsü tespiti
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

    const samplePxLum = (px, py) => {
      const cxp = clamp(px, 0, imgW - 1);
      const cyp = clamp(py, 0, imgH - 1);
      const idx = (cyp * imgW + cxp) * 4;
      return 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
    };

    // 192x192 yüksek çözünürlüklü doluluk & bağlam maskeleri (hızlı + yüksek doğruluk)
    // occMask: 1=bina, 2=yol, 3=su, 4=ağaç
    // noBuildMask: 1=park/orman/tarla/mezarlık/su/yeşil (sahte bina kesinlikle yasak)
    // urbanCtxMask: bit1=OSM yerleşim landuse, bit2=sokak/yol yakını, bit4=mevcut OSM bina yakını
    const OCC_N = 192;
    const occMask = new Uint8Array(OCC_N * OCC_N);
    const noBuildMask = new Uint8Array(OCC_N * OCC_N);
    const urbanCtxMask = new Uint8Array(OCC_N * OCC_N);

    // 64x64 yerel sokak yönü haritası (derece * 10; 32767 = tanımsız) -> uydu evleri gerçek sokaklara paralel dizilir!
    const ANG_N = 64;
    const roadAngleGrid = new Int16Array(ANG_N * ANG_N);
    roadAngleGrid.fill(32767);

    const markOccCell = (u, v, code) => {
      const gx = Math.floor(u * OCC_N);
      const gy = Math.floor(v * OCC_N);
      if (gx >= 0 && gx < OCC_N && gy >= 0 && gy < OCC_N) {
        occMask[gy * OCC_N + gx] = code;
      }
    };
    const markOccBox = (u0, v0, u1, v1, code) => {
      const gx0 = clamp(Math.floor(u0 * OCC_N), 0, OCC_N - 1);
      const gx1 = clamp(Math.floor(u1 * OCC_N), 0, OCC_N - 1);
      const gy0 = clamp(Math.floor(v0 * OCC_N), 0, OCC_N - 1);
      const gy1 = clamp(Math.floor(v1 * OCC_N), 0, OCC_N - 1);
      for (let gy = gy0; gy <= gy1; gy++) {
        const row = gy * OCC_N;
        for (let gx = gx0; gx <= gx1; gx++) {
          occMask[row + gx] = code;
        }
      }
    };
    const markUrbanBrush = (u, v, radiusCells, bit) => {
      const cx = Math.floor(u * OCC_N);
      const cy = Math.floor(v * OCC_N);
      const x0 = Math.max(0, cx - radiusCells);
      const x1 = Math.min(OCC_N - 1, cx + radiusCells);
      const y0 = Math.max(0, cy - radiusCells);
      const y1 = Math.min(OCC_N - 1, cy + radiusCells);
      for (let gy = y0; gy <= y1; gy++) {
        const row = gy * OCC_N;
        for (let gx = x0; gx <= x1; gx++) {
          urbanCtxMask[row + gx] |= bit;
        }
      }
    };
    const recordRoadAngle = (u, v, angRad) => {
      let deg = ((angRad * 180) / Math.PI) % 90;
      if (deg < 0) deg += 90;
      const val = Math.round(deg * 10);
      const gx = Math.floor(u * ANG_N);
      const gy = Math.floor(v * ANG_N);
      for (let dy = -1; dy <= 1; dy++) {
        const ny = gy + dy;
        if (ny < 0 || ny >= ANG_N) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gx + dx;
          if (nx < 0 || nx >= ANG_N) continue;
          const idx = ny * ANG_N + nx;
          if (roadAngleGrid[idx] === 32767 || (dx === 0 && dy === 0)) {
            roadAngleGrid[idx] = val;
          }
        }
      }
    };
    const getRoadAngleRad = (u, v) => {
      const gx = clamp(Math.floor(u * ANG_N), 0, ANG_N - 1);
      const gy = clamp(Math.floor(v * ANG_N), 0, ANG_N - 1);
      const val = roadAngleGrid[gy * ANG_N + gx];
      return val === 32767 ? 0 : ((val / 10) * Math.PI) / 180;
    };
    const isOcc = (u, v) => {
      const gx = Math.floor(u * OCC_N);
      const gy = Math.floor(v * OCC_N);
      if (gx < 0 || gx >= OCC_N || gy < 0 || gy >= OCC_N) return 1;
      return occMask[gy * OCC_N + gx];
    };
    const rasterizeRingMask = (tile, ext, ring, targetArr, val, isBitwise = false) => {
      if (ring.length < 4) return;
      let minU = 1e9, maxU = -1e9, minV = 1e9, maxV = -1e9;
      const uvRing = [];
      for (let k = 0; k < ring.length; k++) {
        const u = (tile.tx + ring[k][0] / ext - txOrigin) * invSpan;
        const v = (tile.ty + ring[k][1] / ext - tyOrigin) * invSpan;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
        uvRing.push([u, v]);
      }
      if (maxU < 0 || minU > 1 || maxV < 0 || minV > 1) return;
      const gx0 = clamp(Math.floor(minU * OCC_N), 0, OCC_N - 1);
      const gx1 = clamp(Math.floor(maxU * OCC_N), 0, OCC_N - 1);
      const gy0 = clamp(Math.floor(minV * OCC_N), 0, OCC_N - 1);
      const gy1 = clamp(Math.floor(maxV * OCC_N), 0, OCC_N - 1);
      for (let gy = gy0; gy <= gy1; gy++) {
        const vc = (gy + 0.5) / OCC_N;
        const row = gy * OCC_N;
        for (let gx = gx0; gx <= gx1; gx++) {
          if (pointInRing2D((gx + 0.5) / OCC_N, vc, uvRing)) {
            if (isBitwise) targetArr[row + gx] |= val;
            else if (targetArr[row + gx] === 0) targetArr[row + gx] = val;
          }
        }
      }
    };

    const buildingCol = createCollector();
    const roadCol = createCollector();
    const propCol = createCollector();

    // -----------------------------------------------------------------------
    // 0) ÖN GEÇİŞ: OSM SU, DOĞAL ALAN VE YERLEŞİM (LANDUSE / LANDCOVER / PARK) MASKELERİ
    // -----------------------------------------------------------------------
    const URBAN_LANDUSE = new Set([
      "residential", "commercial", "industrial", "retail", "school",
      "hospital", "university", "college", "suburb", "neighbourhood",
      "quarter", "garages", "construction", "railway", "bus_station", "military"
    ]);
    const NATURAL_NO_BUILD_LANDUSE = new Set([
      "cemetery", "farmland", "farmyard", "forest", "orchard", "vineyard",
      "meadow", "grass", "recreation_ground", "village_green", "allotments",
      "quarry", "park", "pitch", "stadium", "track"
    ]);
    const vegSources = [];

    for (const tile of safeTiles) {
      const wl = tile.layers.water;
      if (wl && wl.features.length) {
        const ext = wl.extent || 4096;
        for (const f of wl.features) {
          for (const ring of f.geom) {
            rasterizeRingMask(tile, ext, ring, occMask, 3, false);
          }
        }
      }
      const lc = tile.layers.landcover;
      if (lc && lc.features.length) {
        const ext = lc.extent || 4096;
        for (const f of lc.features) {
          const cls = f.props.class || "";
          const sub = f.props.subclass || "";
          let vKind = null;
          if (cls === "wood" || sub === "forest" || sub === "wood") vKind = "forest";
          else if (sub === "orchard" || sub === "vineyard" || cls === "orchard") vKind = "orchard";
          else if (sub === "park" || sub === "garden" || sub === "scrub" || sub === "shrub" || sub === "meadow" || sub === "heath") vKind = "park";
          else if (cls === "grass" || sub === "grass" || sub === "grassland" || cls === "wetland") vKind = "grass";
          if (vKind) {
            vegSources.push({ tile, ext, geom: f.geom, kind: vKind });
            for (const ring of f.geom) rasterizeRingMask(tile, ext, ring, noBuildMask, 1, false);
          } else if (cls === "farmland" || cls === "sand" || cls === "rock" || cls === "ice") {
            for (const ring of f.geom) rasterizeRingMask(tile, ext, ring, noBuildMask, 1, false);
          }
        }
      }
      const lu = tile.layers.landuse;
      if (lu && lu.features.length) {
        const ext = lu.extent || 4096;
        for (const f of lu.features) {
          const cls = f.props.class || "";
          if (URBAN_LANDUSE.has(cls)) {
            const bit = cls === "industrial" || cls === "commercial" ? 9 : 1; // bit8 = ticari/sanayi
            for (const ring of f.geom) rasterizeRingMask(tile, ext, ring, urbanCtxMask, bit, true);
          } else if (NATURAL_NO_BUILD_LANDUSE.has(cls)) {
            for (const ring of f.geom) rasterizeRingMask(tile, ext, ring, noBuildMask, 1, false);
            if (cls === "cemetery") vegSources.push({ tile, ext, geom: f.geom, kind: "cemetery" });
            else if (cls === "orchard" || cls === "vineyard") vegSources.push({ tile, ext, geom: f.geom, kind: "orchard" });
            else if (cls === "forest") vegSources.push({ tile, ext, geom: f.geom, kind: "forest" });
            else if (cls === "recreation_ground" || cls === "village_green" || cls === "allotments" || cls === "park") {
              vegSources.push({ tile, ext, geom: f.geom, kind: "park" });
            }
          }
        }
      }
      const pk = tile.layers.park;
      if (pk && pk.features.length) {
        const ext = pk.extent || 4096;
        for (const f of pk.features) {
          vegSources.push({ tile, ext, geom: f.geom, kind: "park" });
          for (const ring of f.geom) rasterizeRingMask(tile, ext, ring, noBuildMask, 1, false);
        }
      }
    }

    // -----------------------------------------------------------------------
    // A) GERÇEK OSM BİNALARI (Odak öncelikli 6.500 binaya kadar tam kapsamlı 3D!)
    // -----------------------------------------------------------------------
    const candidates = [];
    let builtBuildingCount = 0;
    let synthBuildingCount = 0;
    const maxBuildings = ultraClose ? 6500 : z >= 14 ? 6500 : 2200;
    const maxBuildingVerts = ultraClose ? 255000 : z >= 14 ? 250000 : 108000;

    if (z >= 13 && safeTiles.length) {
      for (const tile of safeTiles) {
        const bl = tile.layers.building;
        if (!bl || !bl.features.length) continue;
        const ext = bl.extent || 4096;
        const n = tile.n;

        for (let fi = 0; fi < bl.features.length; fi++) {
          const feat = bl.features[fi];
          const rawH = Number(feat.props.render_height) || 0;
          const minH = Number(feat.props.render_min_height) || 0;
          const singleRing = feat.geom.length === 1;

          for (let ri = 0; ri < feat.geom.length; ri++) {
            const rawRing = feat.geom[ri];
            if (rawRing.length < 4) continue;

            // MVT ekran koordinatlarında dış halka > 0; tek halkalı binalarda yön hatasına karşı mutlak değer al
            let area2 = 0;
            for (let k = 0; k < rawRing.length; k++) {
              const p = rawRing[k];
              const q = rawRing[(k + 1) % rawRing.length];
              area2 += p[0] * q[1] - q[0] * p[1];
            }
            const effArea2 = singleRing ? Math.abs(area2) : area2;
            if (effArea2 <= 0.45) continue;

            const areaPx = effArea2 * 0.5;
            const mPerPx = (1870 * Math.pow(2, 14 - z)) / ext;
            const areaM2 = areaPx * mPerPx * mPerPx;
            if (areaM2 < 8) continue;

            const ring = simplifyRing(rawRing, areaM2 < 160 ? 6 : 10);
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
            const uPatch = (cxTile - txOrigin) * invSpan;
            const vPatch = (cyTile - tyOrigin) * invSpan;
            if (uPatch < 0.01 || uPatch > 0.99 || vPatch < 0.01 || vPatch > 0.99) continue;

            const rEdge = Math.hypot((uPatch - 0.5) * 2, (vPatch - 0.5) * 2);
            if (rEdge > 1.32) continue;

            const spanPx = Math.max(maxPx - minPx, maxPy - minPy);
            if (spanPx < 0.85) continue;

            const u0 = (tile.tx + minPx / ext - txOrigin) * invSpan;
            const u1 = (tile.tx + maxPx / ext - txOrigin) * invSpan;
            const v0 = (tile.ty + minPy / ext - tyOrigin) * invSpan;
            const v1 = (tile.ty + maxPy / ext - tyOrigin) * invSpan;

            const hashSeed = Math.abs(Math.sin(cxTile * 4123.7 + cyTile * 7919.3));
            const hMeters =
              rawH >= 3.0
                ? clamp(rawH, 4.0, areaM2 < 110 ? 36.0 : 220.0)
                : areaM2 > 2200
                  ? 15 + hashSeed * 16
                  : areaM2 > 600
                    ? 12 + hashSeed * 12
                    : areaM2 > 180
                      ? 9.5 + hashSeed * 10
                      : 6.2 + hashSeed * 5.2;

            // Kamera odağına yakın tüm binalar eksiksiz 3D olsun
            const distFocus = Math.hypot(uPatch - uFocus, vPatch - vFocus);
            const prio = -distFocus * 920 + Math.min(80, hMeters) * 4.5 + Math.sqrt(areaM2) * 2.0 - rEdge * 22;
            candidates.push({
              tile,
              ext,
              n,
              ring,
              cxTile,
              cyTile,
              uPatch,
              vPatch,
              u0,
              u1,
              v0,
              v1,
              areaM2,
              hMeters,
              minH,
              prio,
              hashSeed
            });
          }
        }
      }

      candidates.sort((a, b) => b.prio - a.prio);
      const selected = candidates.slice(0, maxBuildings);

      for (let bi = 0; bi < selected.length; bi++) {
        if (buildingCol.vertexCount() > maxBuildingVerts) break;
        const b = selected[bi];
        markOccBox(b.u0, b.v0, b.u1, b.v1, 1);
        markUrbanBrush(b.uPatch, b.vPatch, ultraClose ? 6 : 4, 4);

        const [cLon, cLat] = tileToLonLat(b.cxTile, b.cyTile, b.n);
        const cx = lonToX(cLon);
        const cz = latToZ(cLat);
        const cy = Math.max(0.0, sampleSurfaceY(cLat, cLon));

        const elevM = (cy / 0.088) * 1000.0;
        const tec = computeTec ? computeTec(cLat, cLon, elevM) : [1, 0, 0, 0.5];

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

        if (polygonSignedAreaXZ(localPts) < 0) localPts.reverse();

        const baseLift = b.minH > 1.5 ? clamp((b.minH / 1000.0) * 0.048, 0, 0.004) : 0;
        const bh = clamp((b.hMeters / 1000.0) * 0.048, 0.00046, 0.0105);
        const yTop = bh;
        const slopeDrop = Math.max(0, cy - minCornerY) * 2.4;
        const yBot = baseLift > 0 ? baseLift : -Math.max(0.0016, slopeDrop + 0.0009);

        const satRgb = sampleSatRgb(b.uPatch, b.vPatch);
        const warmSatRoof = satRgb && satRgb[0] > satRgb[2] + 6;
        let wallCol, roofCol, tier;
        const isTallTower =
          (b.hMeters >= 68 && !warmSatRoof) ||
          (b.hMeters >= 44 && b.areaM2 < 2400 && !warmSatRoof) ||
          (b.hMeters >= 30 && b.areaM2 < 750 && !warmSatRoof && b.hashSeed > 0.62);
        if (isTallTower) {
          tier = 4.2;
          const shade = 0.86 + b.hashSeed * 0.24;
          wallCol = [clamp(0.46 * shade, 0, 1), clamp(0.64 * shade, 0, 1), clamp(0.80 * shade, 0, 1)];
          roofCol = [clamp(0.36 * shade, 0, 1), clamp(0.46 * shade, 0, 1), clamp(0.56 * shade, 0, 1)];
        } else if (satRgb) {
          const [sr, sg, sb] = satRgb;
          const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
          const isTerracotta = sr > sg + 9 && sr > sb + 14 && lum > 62 && lum < 210;
          if (isTerracotta) {
            tier = 5.2;
            const wTone = clamp(0.76 + (lum / 255) * 0.16, 0.72, 0.92);
            wallCol = [wTone, wTone * 0.94, wTone * 0.85];
            roofCol = [
              clamp((sr / 255) * 0.52 + 0.40, 0.56, 0.86),
              clamp((sg / 255) * 0.42 + 0.18, 0.28, 0.48),
              clamp((sb / 255) * 0.36 + 0.12, 0.18, 0.34)
            ];
          } else {
            tier = 5.6;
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
        for (let k = 0; k < nPts; k++) {
          const p0 = localPts[k];
          const p1 = localPts[(k + 1) % nPts];
          const ex = p1[0] - p0[0];
          const ez = p1[1] - p0[1];
          const elen = Math.hypot(ex, ez);
          if (elen < 1e-7) continue;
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
        builtBuildingCount++;
      }
    }

    // -----------------------------------------------------------------------
    // B) GERÇEK 3D WEBGL KARAYOLU, BULVAR, MAHALLE SOKAĞI, KÖY YOLU, KÖPRÜ & RAYLI SİSTEM
    //    (Öncelikli geçiş: ana arterler -> sokaklar -> servis/köy yolları; TÜM yollar occMask'a işlenir)
    // -----------------------------------------------------------------------
    const roadScale = ultraClose ? 0.85 : z >= 14 ? 1.0 : z === 13 ? 1.45 : 2.15;
    const maxRoadVerts = 92000;
    let roadSegCount = 0;
    const lampCandidates = [];

    const getRoadStyle = (cls, isBridge) => {
      if (isBridge && cls !== "path" && cls !== "footway" && cls !== "steps") {
        return { pass: 0, halfW: 0.000068 * roadScale, lift: 0.00038, col: [0.46, 0.50, 0.58], tier: 7.6, lamps: true, ctxRad: 4 };
      }
      if (cls === "motorway" || cls === "trunk") {
        return { pass: 0, halfW: 0.000135 * roadScale, lift: 0.00028, col: [0.22, 0.24, 0.29], tier: 7.4, lamps: true, ctxRad: 3 };
      }
      if (cls === "primary" || cls === "primary_construction") {
        return { pass: 0, halfW: 0.000105 * roadScale, lift: 0.00024, col: [0.24, 0.27, 0.32], tier: 7.2, lamps: true, ctxRad: 5 };
      }
      if (cls === "secondary" || cls === "secondary_construction") {
        return { pass: 0, halfW: 0.000080 * roadScale, lift: 0.00020, col: [0.26, 0.29, 0.34], tier: 7.15, lamps: z >= 14, ctxRad: 5 };
      }
      if (cls === "rail" || cls === "transit") {
        return { pass: 0, halfW: 0.000054 * roadScale, lift: 0.00021, col: [0.42, 0.52, 0.64], tier: 7.8, lamps: false, ctxRad: 0 };
      }
      if ((cls === "tertiary" || cls === "tertiary_construction") && z >= 13) {
        return { pass: 1, halfW: 0.000062 * roadScale, lift: 0.00016, col: [0.27, 0.30, 0.35], tier: 7.1, lamps: z >= 14, ctxRad: 5 };
      }
      if ((cls === "minor" || cls === "minor_construction") && z >= 13) {
        return { pass: 1, halfW: 0.000045 * roadScale, lift: 0.00013, col: [0.29, 0.32, 0.37], tier: 7.08, lamps: ultraClose, ctxRad: 5 };
      }
      if (cls === "service" && z >= 14) {
        return { pass: 2, halfW: 0.000033 * roadScale, lift: 0.00011, col: [0.33, 0.36, 0.40], tier: 7.08, lamps: false, ctxRad: 4 };
      }
      if (cls === "track" && z >= 14) {
        return { pass: 2, halfW: 0.000034 * roadScale, lift: 0.00010, col: [0.46, 0.40, 0.33], tier: 7.02, lamps: false, ctxRad: 2 };
      }
      return null;
    };

    const roadJobsByPass = [[], [], []];
    const MASK_ONLY_PATHS = new Set(["path", "footway", "cycleway", "pedestrian", "steps", "service", "track", "minor"]);

    for (const tile of safeTiles) {
      const tr = tile.layers.transportation;
      if (!tr || !tr.features.length) continue;
      const ext = tr.extent || 4096;
      const n = tile.n;

      for (let fi = 0; fi < tr.features.length; fi++) {
        const feat = tr.features[fi];
        if (feat.props.brunnel === "tunnel") continue;
        const cls = feat.props.class || "";
        const isBridge = feat.props.brunnel === "bridge" || cls === "bridge";
        const style = getRoadStyle(cls, isBridge);

        if (!style && !MASK_ONLY_PATHS.has(cls)) continue;

        for (let li = 0; li < feat.geom.length; li++) {
          const line = feat.geom[li];
          if (line.length < 2) continue;

          // Yol maskeleme & sokak açısı kaydı (ağaçlar sokaklara çıkmasın, haritalanmamış evler sokaklara hizalansın)
          for (let k = 0; k < line.length - 1; k++) {
            const u0 = (tile.tx + line[k][0] / ext - txOrigin) * invSpan;
            const v0 = (tile.ty + line[k][1] / ext - tyOrigin) * invSpan;
            const u1 = (tile.tx + line[k + 1][0] / ext - txOrigin) * invSpan;
            const v1 = (tile.ty + line[k + 1][1] / ext - tyOrigin) * invSpan;
            if ((u0 < 0 && u1 < 0) || (u0 > 1 && u1 > 1) || (v0 < 0 && v1 < 0) || (v0 > 1 && v1 > 1)) continue;
            const steps = Math.max(2, Math.min(20, Math.ceil(Math.hypot(u1 - u0, v1 - v0) * OCC_N * 1.4)));
            const ang = Math.atan2(v1 - v0, u1 - u0);
            const ctxRad = style ? style.ctxRad : (cls === "minor" || cls === "service" ? 4 : 0);
            for (let s = 0; s <= steps; s++) {
              const t = s / steps;
              const uu = u0 + (u1 - u0) * t;
              const vv = v0 + (v1 - v0) * t;
              markOccCell(uu, vv, 2);
              if (ctxRad > 0 && (s % 2 === 0)) {
                markUrbanBrush(uu, vv, ultraClose ? Math.min(7, ctxRad + 2) : ctxRad, 2);
                recordRoadAngle(uu, vv, ang);
              }
            }
          }

          if (style) {
            roadJobsByPass[style.pass].push({ tile, ext, n, line, style });
          }
        }
      }
    }

    for (let passIdx = 0; passIdx < 3; passIdx++) {
      const jobs = roadJobsByPass[passIdx];
      for (let ji = 0; ji < jobs.length; ji++) {
        if (roadCol.vertexCount() > maxRoadVerts) break;
        const { tile, ext, n, line, style } = jobs[ji];
        const runs = [];
        let curRun = [];
        for (let k = 0; k < line.length; k++) {
          const txCoord = tile.tx + line[k][0] / ext;
          const tyCoord = tile.ty + line[k][1] / ext;
          const uPatch = (txCoord - txOrigin) * invSpan;
          const vPatch = (tyCoord - tyOrigin) * invSpan;
          const rEdge = Math.hypot((uPatch - 0.5) * 2, (vPatch - 0.5) * 2);
          if (uPatch < 0.01 || uPatch > 0.99 || vPatch < 0.01 || vPatch > 0.99 || rEdge > 1.30) {
            if (curRun.length >= 2) runs.push(curRun);
            curRun = [];
            continue;
          }
          const [lon, lat] = tileToLonLat(txCoord, tyCoord, n);
          const wx = lonToX(lon);
          const wz = latToZ(lat);
          const sy = Math.max(0.0, sampleSurfaceY(lat, lon));
          curRun.push({ wx, wz, sy, lat, lon, u: uPatch, v: vPatch });
        }
        if (curRun.length >= 2) runs.push(curRun);
        if (!runs.length) continue;

        const [cr, cg, cb] = style.col;

        for (let rIdx = 0; rIdx < runs.length; rIdx++) {
          const rawRun = runs[rIdx];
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
                  lon: sLon,
                  u: a.u + (b.u - a.u) * t,
                  v: a.v + (b.v - a.v) * t
                });
              }
            }
            wPts.push(b);
          }

          const mid = wPts[Math.floor(wPts.length / 2)];
          const tec = computeTec ? computeTec(mid.lat, mid.lon, (mid.sy / 0.088) * 1000) : [1, 0, 0, 0.5];
          let lampDistAcc = 0;
          const lampSpacing = style.tier < 7.12 ? 0.00095 : (ultraClose ? 0.00072 : 0.00105);

          for (let k = 0; k < wPts.length - 1; k++) {
            const p0 = wPts[k];
            const p1 = wPts[k + 1];
            const dx = p1.wx - p0.wx;
            const dz = p1.wz - p0.wz;
            const segLen = Math.hypot(dx, dz);
            if (segLen < 1e-6 || segLen > 0.022) continue;

            const nxPerp = -dz / segLen;
            const nzPerp = dx / segLen;
            const px = nxPerp * style.halfW;
            const pz = nzPerp * style.halfW;
            const lift = style.lift;

            roadCol.pushVert(px, lift, pz, p0.wx, p0.sy, p0.wz, 0, 1, 0, cr, cg, cb, tec, p0.lat, p0.lon, 0, style.tier);
            roadCol.pushVert(-px, lift, -pz, p0.wx, p0.sy, p0.wz, 0, 1, 0, cr, cg, cb, tec, p0.lat, p0.lon, 0, style.tier);
            roadCol.pushVert(-px, lift, -pz, p1.wx, p1.sy, p1.wz, 0, 1, 0, cr, cg, cb, tec, p1.lat, p1.lon, 0, style.tier);

            roadCol.pushVert(px, lift, pz, p0.wx, p0.sy, p0.wz, 0, 1, 0, cr, cg, cb, tec, p0.lat, p0.lon, 0, style.tier);
            roadCol.pushVert(-px, lift, -pz, p1.wx, p1.sy, p1.wz, 0, 1, 0, cr, cg, cb, tec, p1.lat, p1.lon, 0, style.tier);
            roadCol.pushVert(px, lift, pz, p1.wx, p1.sy, p1.wz, 0, 1, 0, cr, cg, cb, tec, p1.lat, p1.lon, 0, style.tier);
            roadSegCount++;

            if (z >= 14 && style.lamps && lampCandidates.length < 620) {
              lampDistAcc += segLen;
              if (lampDistAcc >= lampSpacing) {
                lampDistAcc = 0;
                const side = (lampCandidates.length & 1) ? 1 : -1;
                const off = style.halfW + 0.000038;
                lampCandidates.push({
                  wx: (p0.wx + p1.wx) * 0.5 + nxPerp * off * side,
                  wz: (p0.wz + p1.wz) * 0.5 + nzPerp * off * side,
                  sy: (p0.sy + p1.sy) * 0.5,
                  lat: (p0.lat + p1.lat) * 0.5,
                  lon: (p0.lon + p1.lon) * 0.5,
                  tec
                });
              }
            }
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // B2) HİBRİT UYDU ÇATI TAMAMLAMASI (TR GENELİ HARİTALANMAMIŞ EV, APARTMAN, SİTE & KÖY YAPILARI!)
    //     Gerçek uydu çözünürlüğüne (z16: ~1.85m/px, z15: ~3.7m/px, z14: ~7.4m/px) ölçekli çatı ve gölge tespiti
    // -----------------------------------------------------------------------
    if (imgData && z >= 13 && buildingCol.vertexCount() < maxBuildingVerts - 8000) {
      const patchWWorld = Math.abs(lonToX(lonE) - lonToX(lonW));
      const patchHWorld = Math.abs(latToZ(latS) - latToZ(latN));
      const mPerPxSat = (patchWWorld * 111195) / Math.max(1, imgW);
      // Gerçek ev/apartman boyutu 8-18m olduğu için adım ve gölge probu piksel/metre ölçeğine göre ayarlanır!
      const stepPx = ultraClose ? 5 : z >= 14 ? 3 : 3;
      const probeSpan = ultraClose ? 5 : z >= 14 ? 3 : 2;
      const cohStep = ultraClose ? 2 : 1;
      const satCandidates = [];

      for (let py = probeSpan + 4; py < imgH - probeSpan - 4; py += stepPx) {
        const v = py / imgH;
        const gy = Math.floor(v * OCC_N);
        const occRow = gy * OCC_N;
        for (let px = probeSpan + 4; px < imgW - probeSpan - 4; px += stepPx) {
          const u = px / imgW;
          const gx = Math.floor(u * OCC_N);
          const oIdx = occRow + gx;
          if (occMask[oIdx] !== 0 || noBuildMask[oIdx] !== 0) continue;

          const cIdx = (py * imgW + px) * 4;
          const sr = imgData[cIdx];
          const sg = imgData[cIdx + 1];
          const sb = imgData[cIdx + 2];
          const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;

          // Su, bitki örtüsü ve karanlık gölgeleri hızlı ele
          if (lum < 56 || lum > 246) continue;
          if (sb > sr + 8 && sb > sg + 4) continue;
          if (sg > sr + 3.2 && sg > sb + 5.2) continue;
          if (sg > sr + 1.5 && sg > sb + 8.0 && lum < 152) continue;

          // Ölçeğe uygun çatı tutarlılığı: en az 1 komşu piksel (z15'te ~3.7m) benzer çatı renginde olmalı
          const rIdx = (py * imgW + px + cohStep) * 4;
          const lIdx = (py * imgW + px - cohStep) * 4;
          const dIdx = ((py + cohStep) * imgW + px) * 4;
          const uIdx = ((py - cohStep) * imgW + px) * 4;
          const dR = Math.abs(imgData[rIdx] - sr) + Math.abs(imgData[rIdx + 1] - sg) + Math.abs(imgData[rIdx + 2] - sb);
          const dL = Math.abs(imgData[lIdx] - sr) + Math.abs(imgData[lIdx + 1] - sg) + Math.abs(imgData[lIdx + 2] - sb);
          const dD = Math.abs(imgData[dIdx] - sr) + Math.abs(imgData[dIdx + 1] - sg) + Math.abs(imgData[dIdx + 2] - sb);
          const dU = Math.abs(imgData[uIdx] - sr) + Math.abs(imgData[uIdx + 1] - sg) + Math.abs(imgData[uIdx + 2] - sb);
          if (Math.min(dR, dL) > 42 || Math.min(dD, dU) > 42) continue;

          // Yerel kenar kontrastı ve 3D bina gölgesi tespiti (gerçek yapılar ~9-12m yanında gölge/avlu kontrastı verir)
          const lN = samplePxLum(px, py - probeSpan);
          const lS = samplePxLum(px, py + probeSpan);
          const lW = samplePxLum(px - probeSpan, py);
          const lE = samplePxLum(px + probeSpan, py);
          const minNb = Math.min(lN, lS, lW, lE);
          const maxNb = Math.max(lN, lS, lW, lE);
          const avgEdge = (Math.abs(lum - lN) + Math.abs(lum - lS) + Math.abs(lum - lW) + Math.abs(lum - lE)) * 0.25;
          const darkShadow = lum - minNb;
          const hasTrueShadow = darkShadow >= 24 && minNb < 118;
          const hasUrbanShadow = darkShadow >= 12 && minNb < 156;

          const ctxBits = urbanCtxMask[oIdx];
          const inUrbanZone = (ctxBits & 1) !== 0;
          const isIndustrialZone = (ctxBits & 8) !== 0;
          const nearStreet = (ctxBits & 2) !== 0;
          const nearOsmBldg = (ctxBits & 4) !== 0;
          const hasUrbanCtx = ctxBits !== 0;

          const rgDiff = sr - sg;
          const gbDiff = sg - sb;
          const chroma = Math.max(sr, sg, sb) - Math.min(sr, sg, sb);

          // Kiremit çatı (kızıl-kiremit): Anadolu bozkır bej/sarı toprağını (gbDiff > rgDiff) kesinlikle dışlar!
          const isTerracotta =
            rgDiff >= 16 &&
            sr > sg * 1.14 &&
            rgDiff > gbDiff * 0.96 &&
            sr > sb + 22 &&
            lum >= 58 &&
            lum <= 212;

          // Parlak betonarme / beyaz / metal çatı (modern apartman, TOKİ, sanayi — nötr gri/beyaz, sarı toprak değil)
          const isBrightRoof = lum >= 142 && chroma <= 26 && Math.abs(sr - sb) <= 24;

          // Kent içi gri/taş/krem apartman çatısı (yalnızca OSM yerleşim/sokak bağlamı içinde)
          const isUrbanRoof = lum >= 78 && lum <= 222 && chroma <= 34 && (hasUrbanShadow || avgEdge >= 14);

          let kind = 0; // 1=kiremit ev, 2=modern/beton apartman/depo, 3=kent içi apartman çatısı
          if (isTerracotta && (hasUrbanCtx ? (avgEdge >= 7 || darkShadow >= 10) : hasTrueShadow)) {
            kind = 1;
          } else if (isBrightRoof && (hasUrbanCtx ? (hasUrbanShadow || avgEdge >= 10) : (hasTrueShadow && avgEdge >= 20 && maxNb - minNb >= 32))) {
            kind = 2;
          } else if (hasUrbanCtx && isUrbanRoof && (avgEdge >= 10 || darkShadow >= 13) && (inUrbanZone || nearStreet || nearOsmBldg)) {
            kind = 3;
          }
          if (!kind) continue;

          const distFocus = Math.hypot(u - uFocus, v - vFocus);
          const prio =
            -distFocus * 800 +
            (inUrbanZone ? 90 : 0) +
            (nearStreet ? 70 : 0) +
            (nearOsmBldg ? 50 : 0) +
            (kind === 1 ? 45 : kind === 2 ? 32 : 20) +
            Math.min(45, darkShadow);

          satCandidates.push({
            px,
            py,
            u,
            v,
            sr,
            sg,
            sb,
            lum,
            kind,
            inUrbanZone,
            isIndustrialZone,
            nearStreet,
            prio
          });
        }
      }

      satCandidates.sort((a, b) => b.prio - a.prio);
      const nRef = Math.pow(2, z);
      const maxSynthBuildings = ultraClose ? 3200 : z >= 14 ? 3600 : 1400;
      const probeStepPx = ultraClose ? 2.5 : z >= 14 ? 1.5 : 1.2;

      for (let si = 0; si < satCandidates.length && synthBuildingCount < maxSynthBuildings; si++) {
        if (buildingCol.vertexCount() > maxBuildingVerts - 48) break;
        const sc = satCandidates[si];
        if (isOcc(sc.u, sc.v) !== 0) continue;

        // En yakın sokağın açısına hizala
        const angRad = getRoadAngleRad(sc.u, sc.v);
        const cosA = Math.cos(angRad);
        const sinA = Math.sin(angRad);

        // Uydu görüntüsünde çatı kenarını lokal eksenler boyunca ölç (gerçek ev/apartman boyutu!)
        const measureHalfPx = (dxDir, dyDir) => {
          let steps = 1.0;
          for (let st = 1; st <= 4; st++) {
            const pPosX = clamp(Math.round(sc.px + dxDir * st * probeStepPx), 1, imgW - 2);
            const pPosY = clamp(Math.round(sc.py + dyDir * st * probeStepPx), 1, imgH - 2);
            const pNegX = clamp(Math.round(sc.px - dxDir * st * probeStepPx), 1, imgW - 2);
            const pNegY = clamp(Math.round(sc.py - dyDir * st * probeStepPx), 1, imgH - 2);
            const iP = (pPosY * imgW + pPosX) * 4;
            const iN = (pNegY * imgW + pNegX) * 4;
            const diffP = Math.abs(imgData[iP] - sc.sr) + Math.abs(imgData[iP + 1] - sc.sg) + Math.abs(imgData[iP + 2] - sc.sb);
            const diffN = Math.abs(imgData[iN] - sc.sr) + Math.abs(imgData[iN + 1] - sc.sg) + Math.abs(imgData[iN + 2] - sc.sb);
            if (diffP < 48 && diffN < 48 && isOcc(pPosX / imgW, pPosY / imgH) === 0 && isOcc(pNegX / imgW, pNegY / imgH) === 0) {
              steps = st + 0.45;
            } else {
              break;
            }
          }
          return steps * probeStepPx;
        };

        const halfPxW = measureHalfPx(cosA, sinA);
        const halfPxD = measureHalfPx(-sinA, cosA);
        const halfMetersW = clamp(halfPxW * mPerPxSat, 4.6, sc.isIndustrialZone ? 22.0 : 14.5);
        const halfMetersD = clamp(halfPxD * mPerPxSat, 4.2, sc.isIndustrialZone ? 18.0 : 12.5);
        const halfW = halfMetersW / 111195;
        const halfD = halfMetersD / 111195;
        const areaEstM2 = (halfMetersW * 2) * (halfMetersD * 2);

        // Kapladığı UV kutusunu doluluk maskesine işle (sık apartman bloklarının arasına komşu bina sığabilsin)
        const du = (Math.max(halfW, halfD) * 0.95) / Math.max(1e-6, patchWWorld);
        const dv = (Math.max(halfW, halfD) * 0.95) / Math.max(1e-6, patchHWorld);
        markOccBox(sc.u - du, sc.v - dv, sc.u + du, sc.v + dv, 1);

        const [cLon, cLat] = tileToLonLat(txOrigin + sc.u * tileSpan, tyOrigin + sc.v * tileSpan, nRef);
        const cx = lonToX(cLon);
        const cz = latToZ(cLat);
        const cy = Math.max(0.0, sampleSurfaceY(cLat, cLon));
        const elevM = (cy / 0.088) * 1000.0;
        const tec = computeTec ? computeTec(cLat, cLon, elevM) : [1, 0, 0, 0.5];

        const hSeed = Math.abs(Math.sin(sc.px * 19.37 + sc.py * 43.11));
        let hMeters;
        if (sc.isIndustrialZone || areaEstM2 > 550) {
          hMeters = 7.5 + hSeed * 5.5;
        } else if (sc.inUrbanZone && sc.kind === 2) {
          hMeters = 11.0 + hSeed * 12.0; // Modern kent apartmanı / TOKİ (4-7 kat)
        } else if (sc.inUrbanZone) {
          hMeters = 8.5 + hSeed * 8.5; // İlçe / mahalle apartmanı (3-5 kat)
        } else {
          hMeters = 5.5 + hSeed * 4.5; // Köy / müstakil Anadolu evi (2-3 kat)
        }

        const yTop = clamp((hMeters / 1000.0) * 0.048, 0.00042, 0.0042);
        const yBot = -0.0014;

        let wallCol, roofCol, tier, pitched;
        if (sc.kind === 1) {
          tier = 5.2;
          pitched = areaEstM2 < 320;
          const wTone = clamp(0.76 + (sc.lum / 255) * 0.16, 0.72, 0.92);
          wallCol = [wTone, wTone * 0.94, wTone * 0.85];
          roofCol = [
            clamp((sc.sr / 255) * 0.52 + 0.40, 0.56, 0.86),
            clamp((sc.sg / 255) * 0.42 + 0.18, 0.28, 0.48),
            clamp((sc.sb / 255) * 0.36 + 0.12, 0.18, 0.34)
          ];
        } else {
          tier = 5.6;
          pitched = false;
          const wTone = clamp(0.70 + (sc.lum / 255) * 0.22, 0.66, 0.93);
          wallCol = [wTone, wTone * 0.98, wTone * 0.94];
          roofCol = [
            clamp((sc.sr / 255) * 0.58 + 0.28, 0.44, 0.88),
            clamp((sc.sg / 255) * 0.58 + 0.27, 0.44, 0.88),
            clamp((sc.sb / 255) * 0.58 + 0.26, 0.44, 0.88)
          ];
        }

        pushSatHouse3D(
          buildingCol,
          cx,
          cy,
          cz,
          cLat,
          cLon,
          tec,
          halfW,
          halfD,
          cosA,
          sinA,
          yBot,
          yTop,
          wallCol,
          roofCol,
          tier,
          pitched
        );
        synthBuildingCount++;
        builtBuildingCount++;
      }
    }

    // -----------------------------------------------------------------------
    // C) GERÇEK 3D AĞAÇLAR (OSM Park/Orman/Bahçe/Zeytinlik/Mezarlık + Anadolu Uyarlı Uydu Yeşili) VE DİREKLER
    // -----------------------------------------------------------------------
    let treeCount = 0;
    let lampCount = 0;
    const maxTrees = ultraClose ? 3200 : z >= 14 ? 3400 : z === 13 ? 1400 : 0;
    const maxPropVerts = 195000;

    if (maxTrees > 0) {
      const treeScale = ultraClose ? 0.92 : z >= 14 ? 1.0 : 1.25;
      const tryPlantTree = (u, v, speciesHint, satRgbOverride = null) => {
        if (treeCount >= maxTrees || propCol.vertexCount() > maxPropVerts - 12000) return false;
        if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) return false;
        const rEdge = Math.hypot((u - 0.5) * 2, (v - 0.5) * 2);
        if (rEdge > 1.28) return false;
        if (isOcc(u, v) !== 0) return false;

        const rgb = satRgbOverride || sampleSatRgb(u, v);
        if (rgb) {
          const [sr, sg, sb] = rgb;
          if (sb > sr + 10 && sb > sg + 5) return false;
          if (sr < 30 && sg < 42 && sb < 52 && sg <= sr + 4) return false;
        }

        const nRef = Math.pow(2, z);
        const [lon, lat] = tileToLonLat(txOrigin + u * tileSpan, tyOrigin + v * tileSpan, nRef);
        const wx = lonToX(lon);
        const wz = latToZ(lat);
        const wy = Math.max(0.0, sampleSurfaceY(lat, lon));
        const elevM = (wy / 0.088) * 1000.0;
        const tec = computeTec ? computeTec(lat, lon, elevM) : [1, 0, 0, 0.5];

        const seed = Math.abs(Math.sin(u * 9137.3 + v * 6421.9));
        const seed2 = Math.abs(Math.cos(u * 5381.1 - v * 8191.7));
        const species = speciesHint >= 0 ? speciesHint : (elevM > 950 ? (seed > 0.45 ? 1 : 0) : (seed > 0.76 ? 1 : 0));

        const hMeters = species === 1 ? (8.5 + seed2 * 8.0) : (6.5 + seed2 * 7.0);
        const heightW = clamp((hMeters / 1000.0) * 0.040 * treeScale, 0.00024, 0.00064);
        const radiusW = (species === 1 ? (0.000028 + seed * 0.000026) : (0.000050 + seed * 0.000046)) * treeScale;

        let crownCol;
        if (species === 1) {
          crownCol = [0.10 + seed * 0.06, 0.24 + seed2 * 0.10, 0.12 + seed * 0.05];
        } else if (rgb && rgb[1] > rgb[0]) {
          crownCol = [
            clamp((rgb[0] / 255) * 0.40 + 0.10, 0.12, 0.28),
            clamp((rgb[1] / 255) * 0.46 + 0.18, 0.26, 0.46),
            clamp((rgb[2] / 255) * 0.34 + 0.07, 0.09, 0.22)
          ];
        } else {
          crownCol = [0.14 + seed * 0.08, 0.32 + seed2 * 0.12, 0.12 + seed * 0.05];
        }

        pushTree3D(propCol, wx, wy, wz, lat, lon, tec, heightW, radiusW, species, crownCol, seed);
        markOccCell(u, v, 4);
        treeCount++;
        return true;
      };

      // 1) Kaynak-1: Gerçek OSM Park, Orman, Bahçe, Meyvelik/Zeytinlik, Mezarlık ve Koruluk poligonları
      for (let vi = 0; vi < vegSources.length && treeCount < maxTrees * 0.65; vi++) {
        const vs = vegSources[vi];
        const stepUv =
          vs.kind === "forest"
            ? ultraClose ? 0.011 : 0.0072
            : vs.kind === "orchard"
              ? ultraClose ? 0.012 : 0.0082
              : vs.kind === "cemetery"
                ? ultraClose ? 0.013 : 0.0085
                : vs.kind === "park"
                  ? ultraClose ? 0.013 : 0.0088
                  : ultraClose ? 0.020 : 0.014;
        for (let ri = 0; ri < vs.geom.length; ri++) {
          const ring = vs.geom[ri];
          if (ring.length < 4) continue;
          let minU = 1e9, maxU = -1e9, minV = 1e9, maxV = -1e9;
          const uvRing = [];
          for (let k = 0; k < ring.length; k++) {
            const u = (vs.tile.tx + ring[k][0] / vs.ext - txOrigin) * invSpan;
            const v = (vs.tile.ty + ring[k][1] / vs.ext - tyOrigin) * invSpan;
            if (u < minU) minU = u;
            if (u > maxU) maxU = u;
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
            uvRing.push([u, v]);
          }
          if (maxU < 0.02 || minU > 0.98 || maxV < 0.02 || minV > 0.98) continue;
          const uStart = Math.max(0.03, minU);
          const uEnd = Math.min(0.97, maxU);
          const vStart = Math.max(0.03, minV);
          const vEnd = Math.min(0.97, maxV);
          for (let v = vStart; v <= vEnd; v += stepUv) {
            for (let u = uStart; u <= uEnd; u += stepUv) {
              if (treeCount >= maxTrees * 0.65) break;
              const jx = (Math.sin(u * 4321.7 + v * 7919.1) * 0.36) * stepUv;
              const jy = (Math.cos(u * 6133.3 - v * 3571.9) * 0.36) * stepUv;
              const pu = u + jx;
              const pv = v + jy;
              if (!pointInRing2D(pu, pv, uvRing)) continue;
              const spHint =
                vs.kind === "cemetery"
                  ? 1
                  : vs.kind === "orchard"
                    ? 0
                    : vs.kind === "forest"
                      ? -1
                      : (Math.sin(pu * 997 + pv * 613) > 0.72 ? 1 : 0);
              tryPlantTree(pu, pv, spHint);
            }
          }
        }
      }

      // 2) Kaynak-2: Anadolu / Akdeniz / Karadeniz Uyarlı Uydu Yeşil Örtü Tespiti (cadde ağaçları, bahçeler, kavaklıklar, zeytinlikler!)
      if (imgData && treeCount < maxTrees) {
        const gridN = ultraClose ? 88 : 98;
        const cellStep = 1.0 / gridN;
        for (let gy = 2; gy < gridN - 2 && treeCount < maxTrees; gy++) {
          for (let gx = 2; gx < gridN - 2 && treeCount < maxTrees; gx++) {
            const jx = Math.sin(gx * 127.1 + gy * 311.7) * 0.34;
            const jy = Math.cos(gx * 269.5 + gy * 183.3) * 0.34;
            const u = (gx + 0.5 + jx) * cellStep;
            const v = (gy + 0.5 + jy) * cellStep;
            if (isOcc(u, v) !== 0) continue;
            const rgb = sampleSatRgb(u, v);
            if (!rgb) continue;
            const [sr, sg, sb] = rgb;
            const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
            const greenLead = sg - Math.max(sr, sb * 0.96);

            // A) Gür yeşil taç (Karadeniz, Marmara, Ege, park/orman)
            const isLushTree = greenLead >= 4.4 && sg > sr + 3.8 && sg > sb + 6.0 && lum >= 20 && lum <= 156;
            // B) İç/Güneydoğu Anadolu kurak yaz zeytin/kavak/çam tacı (tozlu kırmızımsı ortamda yeşil > mavi + gölge kontrastı)
            let isDryClimateTree = false;
            if (!isLushTree && sg >= sr + 1.8 && sg >= sb + 8.5 && lum >= 24 && lum <= 144) {
              const px = clamp(Math.floor(u * imgW), 4, imgW - 5);
              const py = clamp(Math.floor(v * imgH), 4, imgH - 5);
              const lAround = (samplePxLum(px - 4, py) + samplePxLum(px + 4, py) + samplePxLum(px, py - 4) + samplePxLum(px, py + 4)) * 0.25;
              // Ağaç tacı çevresindeki kuru toprak/kaldırımdan belirgin daha koyudur
              if (lAround - lum >= 9.0 || (urbanCtxMask[Math.floor(v * OCC_N) * OCC_N + Math.floor(u * OCC_N)] !== 0 && lAround - lum >= 4.0)) {
                isDryClimateTree = true;
              }
            }

            if (isLushTree || isDryClimateTree) {
              const isDarkPine = lum < 56 && sg < 74;
              tryPlantTree(u, v, isDarkPine ? 1 : 0, rgb);
            }
          }
        }
      }

      // 3) 3D Bulvar, Cadde & Köprü Aydınlatma Direkleri
      const lampH = 0.00044 * (ultraClose ? 0.92 : 1.0);
      for (let li = 0; li < lampCandidates.length && propCol.vertexCount() < maxPropVerts; li++) {
        const lm = lampCandidates[li];
        pushLamppost3D(propCol, lm.wx, lm.sy, lm.wz, lm.lat, lm.lon, lm.tec, lampH);
        lampCount++;
      }
    }

    // -----------------------------------------------------------------------
    // D) GERÇEK TÜRKÇE ŞEHİR / İLÇE / KÖY / MAHALLE / CADDE / SOKAK ETİKETLERİ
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

    const PLACE_PRIO = {
      city: 112,
      town: 104,
      suburb: 98,
      village: 94,
      quarter: 82,
      neighbourhood: 76,
      hamlet: 72,
      isolated_dwelling: 64,
      city_block: 60
    };

    for (const tile of safeTiles) {
      const n = tile.n;
      const pl = tile.layers.place;
      if (pl) {
        const ext = pl.extent || 4096;
        for (const f of pl.features) {
          const nm = f.props["name:tr"] || f.props.name;
          const pt = f.geom?.[0]?.[0];
          if (!nm || !pt) continue;
          const cls = f.props.class || "";
          const prio = PLACE_PRIO[cls];
          if (!prio) continue;
          const [lon, lat] = tileToLonLat(tile.tx + pt[0] / ext, tile.ty + pt[1] / ext, n);
          addLabel(nm, lat, lon, "place", prio);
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
          else if (cls === "tertiary" && z >= 13) prio = 50;
          else if (cls === "minor" && z >= 14) prio = 42;
          else if (cls === "bridge") prio = 88;
          if (!prio) continue;
          const midPt = line[Math.floor(line.length / 2)];
          const [lon, lat] = tileToLonLat(tile.tx + midPt[0] / ext, tile.ty + midPt[1] / ext, n);
          addLabel(nm, lat, lon, "road", prio);
        }
      }
    }
    labels.sort((a, b) => b.prio - a.prio);
    const placeLabels = labels.filter((l) => l.kind === "place").slice(0, 12);
    const roadLabels = labels.filter((l) => l.kind === "road").slice(0, 14);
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
              buildingCount: builtBuildingCount,
              synthBuildingCount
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
      propMesh:
        propCol.vertexCount() > 0
          ? {
              localPos: new Float32Array(propCol.localPos),
              centers: new Float32Array(propCol.centers),
              normals: new Float32Array(propCol.normals),
              colors: new Float32Array(propCol.colors),
              tectonics: new Float32Array(propCol.tectonics),
              cityInfos: new Float32Array(propCol.cityInfos),
              vertexCount: propCol.vertexCount(),
              treeCount,
              lampCount
            }
          : null,
      labels: balancedLabels,
      stats: {
        zoom: z,
        buildingCount: builtBuildingCount,
        synthBuildingCount,
        roadSegCount,
        treeCount,
        lampCount
      }
    };
  }

  window.OsmCityEngine = {
    ll2tileFrac,
    tileToLonLat,
    decodeMVT,
    fetchOsmTilesInRect,
    fetchOsmTileBlock,
    renderOsmRoadsToCanvas,
    buildRealOsmCityData
  };
})();
