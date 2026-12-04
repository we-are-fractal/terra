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
   * Gerçek OpenFreeMap vektör karolarından:
   *  - Odak öncelikli yoğun 3D OSM binaları (6.000'e kadar gerçek bina ayak izi + kat yüksekliği + uydu çatı rengi)
   *  - Gerçek 3D WebGL karayolu, bulvar, otoyol, köprü ve raylı sistem şeritleri
   *  - Gerçek 3D ağaçlar (OSM park/orman/mezarlık + uydu yeşil örtü tespiti: Çınar/Geniş Yapraklı + Çam/Servi)
   *  - Gerçek 3D bulvar aydınlatma direkleri
   *  - Gerçek Türkçe cadde/bulvar/köprü/mahalle etiketleri
   * üretir.
   */
  function buildRealOsmCityData(tilesData, rawSatCanvas, txOrigin, tyOrigin, z, bounds, sampleSurfaceY, lonToX, latToZ, computeTec, opts = {}) {
    if (!tilesData || !tilesData.length) return null;
    const [lonW, lonE, latS, latN] = bounds;
    const tileSpan = opts.tileSpan || 2.0;
    const invSpan = 1.0 / tileSpan;
    const ultraClose = tileSpan <= 1.1;

    // Odak noktasının yama içindeki normalize (u, v) konumu
    const uFocus = opts.focusLon != null ? clamp((opts.focusLon - lonW) / Math.max(1e-6, lonE - lonW), 0.1, 0.9) : 0.5;
    const vFocus = opts.focusLat != null ? clamp((latN - opts.focusLat) / Math.max(1e-6, latN - latS), 0.1, 0.9) : 0.5;

    // Uydu piksellerinden gerçek bina çatı rengi & ağaç örtüsü tespiti için ham uydu görüntüsünü oku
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

    // 160x160 doluluk haritası (1=bina, 2=yol, 3=su, 4=ağaç -> ağaçlar binaların/yolların/denizin içine asla çıkmaz)
    const OCC_N = 160;
    const occMask = new Uint8Array(OCC_N * OCC_N);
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
    const isOcc = (u, v) => {
      const gx = Math.floor(u * OCC_N);
      const gy = Math.floor(v * OCC_N);
      if (gx < 0 || gx >= OCC_N || gy < 0 || gy >= OCC_N) return 1;
      return occMask[gy * OCC_N + gx];
    };

    const buildingCol = createCollector();
    const roadCol = createCollector();
    const propCol = createCollector();

    // -----------------------------------------------------------------------
    // A) GERÇEK OSM BİNALARI (Odak öncelikli 6.000 binaya kadar yoğun 3D!)
    // -----------------------------------------------------------------------
    const candidates = [];
    let builtBuildingCount = 0;
    if (z >= 13) {
      for (const tile of tilesData) {
        const bl = tile.layers.building;
        if (!bl || !bl.features.length) continue;
        const ext = bl.extent || 4096;
        const n = tile.n;

        for (let fi = 0; fi < bl.features.length; fi++) {
          const feat = bl.features[fi];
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
            if (area2 <= 0.8) continue;

            const areaPx = area2 * 0.5;
            const mPerPx = (1870 * Math.pow(2, 14 - z)) / ext;
            const areaM2 = areaPx * mPerPx * mPerPx;
            if (areaM2 < 12) continue;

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
            if (uPatch < 0.02 || uPatch > 0.98 || vPatch < 0.02 || vPatch > 0.98) continue;

            const rEdge = Math.hypot((uPatch - 0.5) * 2, (vPatch - 0.5) * 2);
            if (rEdge > 1.08) continue;

            const spanPx = Math.max(maxPx - minPx, maxPy - minPy);
            if (spanPx < 1.35) continue;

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
                      : 6.5 + hashSeed * 5.5;

            // Kamera odağına yakın tüm binalar eksiksiz 3D olsun (uzak gökdelenler yakındaki evleri ezmesin!)
            const distFocus = Math.hypot(uPatch - uFocus, vPatch - vFocus);
            const prio = -distFocus * 920 + Math.min(80, hMeters) * 4.5 + Math.sqrt(areaM2) * 2.0 - rEdge * 35;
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
      const maxBuildings = ultraClose ? 6000 : z >= 14 ? 6000 : 1800;
      const maxBuildingVerts = ultraClose ? 250000 : z >= 14 ? 245000 : 98000;
      const selected = candidates.slice(0, maxBuildings);

      for (let bi = 0; bi < selected.length; bi++) {
        if (buildingCol.vertexCount() > maxBuildingVerts) break;
        const b = selected[bi];
        markOccBox(b.u0, b.v0, b.u1, b.v1, 1);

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
        // Tarihi cami/kubbe/saray gibi geniş veya sıcak taş yapılar mavi cam gökdelen olarak boyanmasın!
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
    // B) GERÇEK 3D WEBGL KARAYOLU, BULVAR, OTOYOL, KÖPRÜ VE RAYLI SİSTEM + 3D AYDINLATMA DİREKLERİ
    // -----------------------------------------------------------------------
    const roadScale = ultraClose ? 0.85 : z >= 14 ? 1.0 : z === 13 ? 1.45 : 2.15;
    const maxRoadVerts = 54000;
    let roadSegCount = 0;
    const lampCandidates = [];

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
        return { halfW: 0.000068 * roadScale, lift: 0.00038, col: [0.46, 0.50, 0.58], tier: 7.6, lamps: true };
      }
      if (cls === "motorway" || cls === "trunk") {
        return { halfW: 0.000135 * roadScale, lift: 0.00028, col: [0.22, 0.24, 0.29], tier: 7.4, lamps: true };
      }
      if (cls === "primary") {
        return { halfW: 0.000105 * roadScale, lift: 0.00024, col: [0.24, 0.27, 0.32], tier: 7.2, lamps: true };
      }
      if (cls === "secondary") {
        return { halfW: 0.000080 * roadScale, lift: 0.00020, col: [0.26, 0.29, 0.34], tier: 7.15, lamps: z >= 14 };
      }
      if (cls === "tertiary" && z >= 13) {
        return { halfW: 0.000062 * roadScale, lift: 0.00016, col: [0.27, 0.30, 0.35], tier: 7.1, lamps: ultraClose };
      }
      if (cls === "rail" || cls === "transit") {
        return { halfW: 0.000054 * roadScale, lift: 0.00021, col: [0.42, 0.52, 0.64], tier: 7.8, lamps: false };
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

          const runs = [];
          let curRun = [];
          for (let k = 0; k < line.length; k++) {
            const txCoord = tile.tx + line[k][0] / ext;
            const tyCoord = tile.ty + line[k][1] / ext;
            const uPatch = (txCoord - txOrigin) * invSpan;
            const vPatch = (tyCoord - tyOrigin) * invSpan;
            const rEdge = Math.hypot((uPatch - 0.5) * 2, (vPatch - 0.5) * 2);
            if (uPatch < 0.02 || uPatch > 0.98 || vPatch < 0.02 || vPatch > 0.98 || rEdge > 1.04) {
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
            const lampSpacing = ultraClose ? 0.00072 : 0.00105;

            for (let k = 0; k < wPts.length - 1; k++) {
              const p0 = wPts[k];
              const p1 = wPts[k + 1];
              const dx = p1.wx - p0.wx;
              const dz = p1.wz - p0.wz;
              const segLen = Math.hypot(dx, dz);
              if (segLen < 1e-6 || segLen > 0.022) continue;

              // Doluluk maskesine yolu işaretle (ağaçlar asfaltın ortasına çıkmasın)
              markOccCell(p0.u, p0.v, 2);
              markOccCell((p0.u + p1.u) * 0.5, (p0.v + p1.v) * 0.5, 2);
              markOccCell(p1.u, p1.v, 2);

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

              // Bulvar ve köprü kenarlarına 3D sokak aydınlatma direği yerleştir
              if (z >= 14 && style.lamps && lampCandidates.length < 520) {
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
    }

    // -----------------------------------------------------------------------
    // C) GERÇEK 3D AĞAÇLAR (OSM Park/Orman/Mezarlık + Uydu Yeşil Örtü Tespiti) VE 3D KENT DONATILARI
    // -----------------------------------------------------------------------
    let treeCount = 0;
    let lampCount = 0;
    const maxTrees = ultraClose ? 3000 : z >= 14 ? 3200 : z === 13 ? 1200 : 0;
    const maxPropVerts = 185000;

    if (maxTrees > 0) {
      // 1) OSM Su poligonlarını doluluk haritasına (code = 3) işle -> su üstünde ağaç çıkmaz
      for (const tile of tilesData) {
        const wl = tile.layers.water;
        if (!wl || !wl.features.length) continue;
        const ext = wl.extent || 4096;
        for (let fi = 0; fi < wl.features.length; fi++) {
          const feat = wl.features[fi];
          for (let ri = 0; ri < feat.geom.length; ri++) {
            const ring = feat.geom[ri];
            if (ring.length < 4) continue;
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
            if (maxU < 0 || minU > 1 || maxV < 0 || minV > 1) continue;
            const gx0 = clamp(Math.floor(minU * OCC_N), 0, OCC_N - 1);
            const gx1 = clamp(Math.floor(maxU * OCC_N), 0, OCC_N - 1);
            const gy0 = clamp(Math.floor(minV * OCC_N), 0, OCC_N - 1);
            const gy1 = clamp(Math.floor(maxV * OCC_N), 0, OCC_N - 1);
            for (let gy = gy0; gy <= gy1; gy++) {
              const vc = (gy + 0.5) / OCC_N;
              const row = gy * OCC_N;
              for (let gx = gx0; gx <= gx1; gx++) {
                if (occMask[row + gx] === 0 && pointInRing2D((gx + 0.5) / OCC_N, vc, uvRing)) {
                  occMask[row + gx] = 3;
                }
              }
            }
          }
        }
      }

      const treeScale = ultraClose ? 0.92 : z >= 14 ? 1.0 : 1.25;
      const tryPlantTree = (u, v, speciesHint, satRgbOverride = null) => {
        if (treeCount >= maxTrees || propCol.vertexCount() > maxPropVerts - 12000) return false;
        if (u < 0.03 || u > 0.97 || v < 0.03 || v > 0.97) return false;
        const rEdge = Math.hypot((u - 0.5) * 2, (v - 0.5) * 2);
        if (rEdge > 1.04) return false;
        if (isOcc(u, v) !== 0) return false;

        const rgb = satRgbOverride || sampleSatRgb(u, v);
        if (rgb) {
          const [sr, sg, sb] = rgb;
          // Koyu deniz / boğaz suyunu kesinlikle ele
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
        // Tür seçimi: 1 = Çam / Servi (iğne yapraklı), 0 = Çınar / Meşe / Park Ağacı (yuvarlak kubbe taç)
        const species = speciesHint >= 0 ? speciesHint : (elevM > 950 ? (seed > 0.45 ? 1 : 0) : (seed > 0.76 ? 1 : 0));

        // Gerçek ölçekli yükseklik (1.5-3 katlı ağaç) ve GERÇEK yatay metre cinsinden taç yarıçapı (5-10m)!
        const hMeters = species === 1 ? (8.5 + seed2 * 8.0) : (6.5 + seed2 * 7.0);
        const heightW = clamp((hMeters / 1000.0) * 0.040 * treeScale, 0.00024, 0.00064);
        const radiusW = (species === 1 ? (0.000028 + seed * 0.000026) : (0.000050 + seed * 0.000046)) * treeScale;

        // Yaprak rengi: doğal koyu zeytin, çınar ve Akdeniz çamı tonları (neon yapay yeşilden uzak!)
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

      // 2) Kaynak-1: Gerçek OSM Park, Orman, Bahçe, Mezarlık ve Koruluk poligonlarına ağaç dik
      const vegSources = [];
      for (const tile of tilesData) {
        const lc = tile.layers.landcover;
        if (lc) {
          const ext = lc.extent || 4096;
          for (const f of lc.features) {
            const cls = f.props.class || "";
            const sub = f.props.subclass || "";
            if (cls === "wood" || sub === "forest" || sub === "wood") {
              vegSources.push({ tile, ext, geom: f.geom, kind: "forest" });
            } else if (sub === "park" || sub === "garden" || sub === "scrub" || sub === "meadow") {
              vegSources.push({ tile, ext, geom: f.geom, kind: "park" });
            } else if (cls === "grass" || sub === "grass" || sub === "grassland") {
              vegSources.push({ tile, ext, geom: f.geom, kind: "grass" });
            }
          }
        }
        const lu = tile.layers.landuse;
        if (lu) {
          const ext = lu.extent || 4096;
          for (const f of lu.features) {
            const cls = f.props.class || "";
            if (cls === "cemetery") {
              vegSources.push({ tile, ext, geom: f.geom, kind: "cemetery" });
            }
          }
        }
        const pk = tile.layers.park;
        if (pk) {
          const ext = pk.extent || 4096;
          for (const f of pk.features) {
            vegSources.push({ tile, ext, geom: f.geom, kind: "park" });
          }
        }
      }

      for (let vi = 0; vi < vegSources.length && treeCount < maxTrees * 0.65; vi++) {
        const vs = vegSources[vi];
        const stepUv =
          vs.kind === "forest"
            ? ultraClose ? 0.011 : 0.0072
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
          if (maxU < 0.03 || minU > 0.97 || maxV < 0.03 || minV > 0.97) continue;
          const uStart = Math.max(0.04, minU);
          const uEnd = Math.min(0.96, maxU);
          const vStart = Math.max(0.04, minV);
          const vEnd = Math.min(0.96, maxV);
          for (let v = vStart; v <= vEnd; v += stepUv) {
            for (let u = uStart; u <= uEnd; u += stepUv) {
              if (treeCount >= maxTrees * 0.65) break;
              const jx = (Math.sin(u * 4321.7 + v * 7919.1) * 0.36) * stepUv;
              const jy = (Math.cos(u * 6133.3 - v * 3571.9) * 0.36) * stepUv;
              const pu = u + jx;
              const pv = v + jy;
              if (!pointInRing2D(pu, pv, uvRing)) continue;
              const spHint = vs.kind === "cemetery" ? 1 : vs.kind === "forest" ? -1 : (Math.sin(pu * 997 + pv * 613) > 0.72 ? 1 : 0);
              tryPlantTree(pu, pv, spHint);
            }
          }
        }
      }

      // 3) Kaynak-2: Gerçek Uydu Görüntüsünden Yeşil Ağaç Örtüsü Tespiti (cadde ağaçları, bahçeler, korular, yamaç ormanları!)
      if (imgData && treeCount < maxTrees) {
        const gridN = ultraClose ? 82 : 94;
        const cellStep = 1.0 / gridN;
        for (let gy = 3; gy < gridN - 3 && treeCount < maxTrees; gy++) {
          for (let gx = 3; gx < gridN - 3 && treeCount < maxTrees; gx++) {
            const jx = Math.sin(gx * 127.1 + gy * 311.7) * 0.34;
            const jy = Math.cos(gx * 269.5 + gy * 183.3) * 0.34;
            const u = (gx + 0.5 + jx) * cellStep;
            const v = (gy + 0.5 + jy) * cellStep;
            if (isOcc(u, v) !== 0) continue;
            const rgb = sampleSatRgb(u, v);
            if (!rgb) continue;
            const [sr, sg, sb] = rgb;
            const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
            // Gerçek ağaç tacı yeşili: yeşil kanal kırmızı ve maviden belirgin üstün + makul parlaklık (su/toprak hariç)
            const greenLead = sg - Math.max(sr, sb * 0.96);
            if (greenLead >= 5.2 && sg > sr + 4.5 && sg > sb + 6.5 && lum >= 22 && lum <= 146) {
              const isDarkPine = lum < 56 && sg < 74;
              tryPlantTree(u, v, isDarkPine ? 1 : 0, rgb);
            }
          }
        }
      }

      // 4) 3D Bulvar & Köprü Aydınlatma Direkleri
      const lampH = 0.00044 * (ultraClose ? 0.92 : 1.0);
      for (let li = 0; li < lampCandidates.length && propCol.vertexCount() < maxPropVerts; li++) {
        const lm = lampCandidates[li];
        pushLamppost3D(propCol, lm.wx, lm.sy, lm.wz, lm.lat, lm.lon, lm.tec, lampH);
        lampCount++;
      }
    }

    // -----------------------------------------------------------------------
    // D) GERÇEK TÜRKÇE CADDE / BULVAR / KÖPRÜ / MAHALLE ETİKETLERİ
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
          else if ((cls === "tertiary" || (ultraClose && cls === "minor")) && z >= 14) prio = 46;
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
              buildingCount: builtBuildingCount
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
