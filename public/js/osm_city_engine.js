/**
 * TÜR·3D İKLİM AI — Overture Maps PMTiles v3 + OpenFreeMap MVT + Uydu Kontur 3D Şehir & Yol Motoru
 * - Sıfır dış kütüphane ile saf JS Mapbox Vector Tile (MVT v2 / Protobuf) ve PMTiles v3 istemcisi
 * - Overture Maps Global Buildings (OSM + Microsoft ML + Google Open Buildings + 3D building_part) gerçek bina poligonları
 * - Köşe koruyucu Visvalingam–Whyatt / RDP sadeleştirme + Türk kırma çatısı (hip), cami kubbesi (dome) ve minare külahı (pyramid)
 * - Haritalanmamış yapılar için BFS + Minimum-Alan OBB uydu çatı konturu ve gerçek taç yarıçaplı 3D ağaçlar
 * - Gerçek OSM otoyol, bulvar, cadde, sokak, köprü ve demiryolu ağı + Türkçe yer/cadde etiketleri
 */
(function () {
  const DEFAULT_TILE_TEMPLATE = "https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf";
  const TILEJSON_URL = "https://tiles.openfreemap.org/planet";
  const OVERTURE_STAC_URL = "https://stac.overturemaps.org/catalog.json";
  const OVERTURE_DEFAULT_RELEASE = "2026-11-18.0";
  const WANTED_LAYERS = new Set([
    "building",
    "building_part",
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

  // Overture Maps Global Buildings PMTiles v3 (OSM + Microsoft ML + Google Open Buildings) saf JS istemcisi
  const ovState = {
    url: null,
    header: null,
    rootDir: null,
    initPromise: null,
    leafCache: new Map(), // "off:len" -> decoded entries
    tileCache: new Map()  // "z/x/y" -> building layer | null
  };
  const PMTILES_TZ = [
    0, 1, 5, 21, 85, 341, 1365, 5461, 21845, 87381, 349525, 1398101,
    5592405, 22369621, 89478485, 357913941, 1431655765
  ];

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

  // =========================================================================
  // 1B. SAF JS OVERTURE MAPS BUILDINGS PMTILES v3 OKUYUCU (SIFIR KÜTÜPHANE)
  //     OSM + Microsoft ML Building Footprints + Google Open Buildings birleşik gerçek bina poligonları!
  // =========================================================================
  async function gunzipBytes(u8) {
    if (typeof DecompressionStream !== "undefined") {
      try {
        const ds = new DecompressionStream("gzip");
        const stream = new Blob([u8]).stream().pipeThrough(ds);
        const ab = await new Response(stream).arrayBuffer();
        return new Uint8Array(ab);
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function zxyToPmTileId(z, x, y) {
    if (z <= 0) return 0;
    let d = 0;
    let tx = x;
    let ty = y;
    const n = 1 << z;
    for (let s = n >>> 1; s > 0; s >>>= 1) {
      const rx = (tx & s) > 0 ? 1 : 0;
      const ry = (ty & s) > 0 ? 1 : 0;
      d += s * s * ((3 * rx) ^ ry);
      if (ry === 0) {
        if (rx === 1) {
          tx = s - 1 - tx;
          ty = s - 1 - ty;
        }
        const tmp = tx;
        tx = ty;
        ty = tmp;
      }
    }
    return PMTILES_TZ[z] + d;
  }

  function decodePmDirectory(u8) {
    if (!u8 || !u8.length) return [];
    let i = 0;
    const end = u8.length;
    const readV = () => {
      let v = 0;
      let mult = 1;
      let g = 0;
      while (i < end && g < 10) {
        const b = u8[i++];
        v += (b & 127) * mult;
        if (!(b & 128)) break;
        mult *= 128;
        g++;
      }
      return v;
    };
    const count = readV();
    const entries = new Array(count);
    let lastId = 0;
    for (let k = 0; k < count; k++) {
      lastId += readV();
      entries[k] = { tileId: lastId, runLen: 0, len: 0, off: 0 };
    }
    for (let k = 0; k < count; k++) entries[k].runLen = readV();
    for (let k = 0; k < count; k++) entries[k].len = readV();
    for (let k = 0; k < count; k++) {
      const tmp = readV();
      entries[k].off = tmp === 0 && k > 0 ? entries[k - 1].off + entries[k - 1].len : tmp - 1;
    }
    return entries;
  }

  function findPmEntry(entries, tileId) {
    let lo = 0;
    let hi = entries.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const e = entries[mid];
      if (tileId < e.tileId) {
        hi = mid - 1;
      } else if (tileId > e.tileId) {
        if (e.runLen > 0 && tileId < e.tileId + e.runLen) return e;
        if (e.runLen === 0 && (mid + 1 === entries.length || tileId < entries[mid + 1].tileId)) return e;
        lo = mid + 1;
      } else {
        return e;
      }
    }
    if (hi >= 0) {
      const e = entries[hi];
      if (e.runLen === 0 || tileId < e.tileId + e.runLen) return e;
    }
    return null;
  }

  async function fetchPmRange(url, off, len, timeoutMs = 5500) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=${off}-${off + len - 1}` },
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok && res.status !== 206) return null;
      return new Uint8Array(await res.arrayBuffer());
    } catch (_) {
      clearTimeout(timer);
      return null;
    }
  }

  function readUint64LE(dv, offset) {
    const lo = dv.getUint32(offset, true);
    const hi = dv.getUint32(offset + 4, true);
    return hi * 4294967296 + lo;
  }

  async function initOverturePmTiles() {
    if (ovState.header && ovState.rootDir) return true;
    if (ovState.initPromise) return ovState.initPromise;
    if (typeof DecompressionStream === "undefined") return false;

    ovState.initPromise = (async () => {
      let release = OVERTURE_DEFAULT_RELEASE;
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2800);
        const res = await fetch(OVERTURE_STAC_URL, { signal: ctrl.signal });
        clearTimeout(t);
        if (res.ok) {
          const cat = await res.json();
          if (cat && typeof cat.latest === "string" && cat.latest.length >= 8) {
            release = cat.latest;
          }
        }
      } catch (_) {}

      const url = `https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/${release}/buildings.pmtiles`;
      // Tek Range isteğiyle hem 127 baytlık başlığı hem de kök dizini (16 KB) indir
      const initBuf = await fetchPmRange(url, 0, 16384, 5500);
      if (!initBuf || initBuf.length < 127) {
        ovState.initPromise = null;
        return false;
      }
      if (initBuf[0] !== 0x50 || initBuf[1] !== 0x4d || initBuf[7] !== 3) {
        ovState.initPromise = null;
        return false;
      }
      const dv = new DataView(initBuf.buffer, initBuf.byteOffset, initBuf.byteLength);
      const header = {
        rootOff: readUint64LE(dv, 8),
        rootLen: readUint64LE(dv, 16),
        leafOff: readUint64LE(dv, 40),
        dataOff: readUint64LE(dv, 56),
        internalComp: initBuf[97],
        tileComp: initBuf[98],
        minZoom: initBuf[100],
        maxZoom: initBuf[101]
      };
      let rootRaw;
      if (header.rootOff + header.rootLen <= initBuf.length) {
        rootRaw = initBuf.subarray(header.rootOff, header.rootOff + header.rootLen);
      } else {
        rootRaw = await fetchPmRange(url, header.rootOff, header.rootLen, 5500);
      }
      if (!rootRaw) {
        ovState.initPromise = null;
        return false;
      }
      const rootBytes = header.internalComp === 2 ? await gunzipBytes(rootRaw) : rootRaw;
      if (!rootBytes) {
        ovState.initPromise = null;
        return false;
      }
      ovState.url = url;
      ovState.header = header;
      ovState.rootDir = decodePmDirectory(rootBytes);
      return ovState.rootDir.length > 0;
    })();
    return ovState.initPromise;
  }

  async function fetchOvertureBuildingTile(z, tx, ty) {
    if (z < 13 || z > 14) return null;
    const key = `${z}/${tx}/${ty}`;
    if (ovState.tileCache.has(key)) return ovState.tileCache.get(key);
    try {
      const ok = await initOverturePmTiles();
      if (!ok) return null;
      const hdr = ovState.header;
      if (z < hdr.minZoom || z > hdr.maxZoom) return null;

      const tileId = zxyToPmTileId(z, tx, ty);
      let dir = ovState.rootDir;
      let tileRaw = null;
      for (let depth = 0; depth < 3; depth++) {
        const entry = findPmEntry(dir, tileId);
        if (!entry) break;
        if (entry.runLen > 0) {
          tileRaw = await fetchPmRange(ovState.url, hdr.dataOff + entry.off, entry.len, 6000);
          break;
        }
        const leafKey = `${entry.off}:${entry.len}`;
        if (ovState.leafCache.has(leafKey)) {
          dir = ovState.leafCache.get(leafKey);
        } else {
          const leafRaw = await fetchPmRange(ovState.url, hdr.leafOff + entry.off, entry.len, 5500);
          if (!leafRaw) break;
          const leafBytes = hdr.internalComp === 2 ? await gunzipBytes(leafRaw) : leafRaw;
          if (!leafBytes) break;
          dir = decodePmDirectory(leafBytes);
          if (ovState.leafCache.size >= 64) {
            ovState.leafCache.delete(ovState.leafCache.keys().next().value);
          }
          ovState.leafCache.set(leafKey, dir);
        }
      }

      let ovPack = null;
      if (tileRaw && tileRaw.length) {
        const unzipped = hdr.tileComp === 2 ? await gunzipBytes(tileRaw) : tileRaw;
        if (unzipped && unzipped.length) {
          const ab = unzipped.buffer.slice(unzipped.byteOffset, unzipped.byteOffset + unzipped.byteLength);
          const layers = decodeMVT(ab);
          const bldg = layers.building && layers.building.features.length ? layers.building : null;
          const parts = layers.building_part && layers.building_part.features.length ? layers.building_part : null;
          if (bldg || parts) {
            ovPack = { building: bldg, buildingParts: parts };
          }
        }
      }

      if (ovState.tileCache.size >= MAX_TILE_CACHE) {
        ovState.tileCache.delete(ovState.tileCache.keys().next().value);
      }
      ovState.tileCache.set(key, ovPack);
      return ovPack;
    } catch (_) {
      return null;
    }
  }

  /**
   * Belirli bir dikdörtgen karo aralığındaki [minTx..maxTx, minTy..maxTy] OpenFreeMap + Overture Maps
   * vektör karolarını paralel çeker (Overture: OSM + Microsoft ML + Google Open Buildings gerçek poligonları + 3D building_part).
   */
  async function fetchOsmTilesInRect(z, minTx, maxTx, minTy, maxTy) {
    const coords = [];
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        coords.push([tx, ty]);
      }
    }
    const wantOverture = z >= 13 && z <= 14;
    const [ofmResults, ovResults] = await Promise.all([
      Promise.all(coords.map(([tx, ty]) => fetchSingleTile(z, tx, ty))),
      wantOverture
        ? Promise.all(coords.map(([tx, ty]) => fetchOvertureBuildingTile(z, tx, ty)))
        : Promise.resolve(coords.map(() => null))
    ]);

    const merged = [];
    const n = Math.pow(2, z);
    for (let i = 0; i < coords.length; i++) {
      const [tx, ty] = coords[i];
      const base = ofmResults[i];
      const ovPack = ovResults[i];
      if (base) {
        if (ovPack) {
          merged.push({
            ...base,
            overtureBuildings: ovPack.building || null,
            overtureBuildingParts: ovPack.buildingParts || null
          });
        } else {
          merged.push(base);
        }
      } else if (ovPack) {
        merged.push({
          z,
          tx,
          ty,
          n,
          layers: {},
          overtureBuildings: ovPack.building || null,
          overtureBuildingParts: ovPack.buildingParts || null
        });
      }
    }
    return merged;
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

  function perpDistSq(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-12) {
      const ex = p[0] - a[0], ey = p[1] - a[1];
      return ex * ex + ey * ey;
    }
    const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq, 0, 1);
    const px = a[0] + t * dx;
    const py = a[1] + t * dy;
    const ex = p[0] - px, ey = p[1] - py;
    return ex * ex + ey * ey;
  }

  /**
   * Gerçek Ramer–Douglas–Peucker (RDP) poligon sadeleştirme:
   * Eski sabit indeks atlaması yerine gerçek bina köşelerini (L, U, T, avlu ve kubbe duvarlarını) %100 korur!
   */
  function simplifyRing(ring, maxPts = 16, tolPx = 0.65) {
    let pts = ring;
    if (pts.length >= 2) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (first[0] === last[0] && first[1] === last[1]) {
        pts = pts.slice(0, -1);
      }
    }
    const clean = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const prev = clean[clean.length - 1];
      if (!prev || Math.abs(p[0] - prev[0]) + Math.abs(p[1] - prev[1]) > 0.35) {
        clean.push(p);
      }
    }
    if (clean.length <= 3) return clean;

    // 1) Eşdoğrusal ara noktaları (180° düz duvar üzerindeki gereksiz düğümleri) temizle
    const noCollinear = [];
    const m = clean.length;
    const colTolSq = tolPx * tolPx;
    for (let i = 0; i < m; i++) {
      const prev = clean[(i - 1 + m) % m];
      const curr = clean[i];
      const next = clean[(i + 1) % m];
      if (perpDistSq(curr, prev, next) >= colTolSq * 0.25) {
        noCollinear.push(curr);
      }
    }
    const work = noCollinear.length >= 3 ? noCollinear : clean;
    if (work.length <= maxPts) return work;

    // 2) Kapalı halka için gerçek köşe önem puanına göre en kritik maxPts köşeyi koru (Visvalingam-Whyatt / RDP)
    const cur = work.slice();
    while (cur.length > maxPts && cur.length > 3) {
      let minScore = Infinity;
      let minIdx = 0;
      const len = cur.length;
      for (let i = 0; i < len; i++) {
        const a = cur[(i - 1 + len) % len];
        const b = cur[i];
        const c = cur[(i + 1) % len];
        // Üçgen alanı ne kadar küçükse o nokta düz duvara o kadar yakındır; gerçek 90° köşeler yüksek alana sahiptir!
        const triArea = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
        if (triArea < minScore) {
          minScore = triArea;
          minIdx = i;
        }
      }
      cur.splice(minIdx, 1);
    }
    return cur;
  }

  // =========================================================================
  // 4. GERÇEK 3D OSM BİNA + 3D YOL/KÖPRÜ MESH ÜRETİCİ
  // =========================================================================
  function createCollector(initVerts = 8192) {
    let cap = initVerts;
    let count = 0;
    let localPos = new Float32Array(cap * 3);
    let centers = new Float32Array(cap * 3);
    let normals = new Float32Array(cap * 3);
    let colors = new Float32Array(cap * 3);
    let tectonics = new Float32Array(cap * 4);
    let cityInfos = new Float32Array(cap * 4);

    const grow = () => {
      const nextCap = cap * 2;
      const growArr = (oldArr, stride) => {
        const next = new Float32Array(nextCap * stride);
        next.set(oldArr);
        return next;
      };
      localPos = growArr(localPos, 3);
      centers = growArr(centers, 3);
      normals = growArr(normals, 3);
      colors = growArr(colors, 3);
      tectonics = growArr(tectonics, 4);
      cityInfos = growArr(cityInfos, 4);
      cap = nextCap;
    };

    const pushVert = (lx, ly, lz, cx, cy, cz, nx, ny, nz, r, g, b, tec, lat, lon, hNorm, tier) => {
      if (count >= cap) grow();
      const i3 = count * 3;
      const i4 = count * 4;
      localPos[i3] = lx; localPos[i3 + 1] = ly; localPos[i3 + 2] = lz;
      centers[i3] = cx; centers[i3 + 1] = cy; centers[i3 + 2] = cz;
      normals[i3] = nx; normals[i3 + 1] = ny; normals[i3 + 2] = nz;
      colors[i3] = r; colors[i3 + 1] = g; colors[i3 + 2] = b;
      tectonics[i4] = tec[0]; tectonics[i4 + 1] = tec[1]; tectonics[i4 + 2] = tec[2]; tectonics[i4 + 3] = tec[3];
      cityInfos[i4] = lat; cityInfos[i4 + 1] = lon; cityInfos[i4 + 2] = hNorm; cityInfos[i4 + 3] = tier;
      count++;
    };

    const finish = () => ({
      localPos: localPos.slice(0, count * 3),
      centers: centers.slice(0, count * 3),
      normals: normals.slice(0, count * 3),
      colors: colors.slice(0, count * 3),
      tectonics: tectonics.slice(0, count * 4),
      cityInfos: cityInfos.slice(0, count * 4),
      vertexCount: count
    });

    return {
      pushVert,
      finish,
      vertexCount: () => count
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

  const COS8 = [1, 0.7071068, 0, -0.7071068, -1, -0.7071068, 0, 0.7071068];
  const SIN8 = [0, 0.7071068, 1, 0.7071068, 0, -0.7071068, -1, -0.7071068];

  function parseCssHexColor(str) {
    if (typeof str !== "string") return null;
    const m = str.trim().match(/^#([0-9a-f]{6})$/i);
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  }

  /**
   * Gerçek mimari oranlı dikey yükseklik eğrisi (1 km yatay = 0.0090 dünya birimi):
   * - Alçak/orta katlı konutlar haritada net okunur (~2.7x ölçek)
   * - Anıtsal kubbe, cami ve gökdelenlerde yumuşak sıkıştırma uygulanarak kuleleşme önlenir.
   */
  function metersToBuildingY(m) {
    if (!m || m <= 0) return 0;
    const low = Math.min(m, 22) * 0.000026;
    const mid = Math.max(0, Math.min(m, 65) - 22) * 0.000016;
    const hi = Math.max(0, m - 65) * 0.000011;
    return low + mid + hi;
  }

  function isConvexQuad(pts) {
    if (!pts || pts.length !== 4) return false;
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) & 3];
      const c = pts[(i + 2) & 3];
      const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cr) < 1e-12) return false;
      const s = cr > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
    return true;
  }

  /**
   * 4 köşeli gerçek bina poligonu üzerine uzun eksene paralel yatay mahyalı
   * otantik 4 eğimli Türk kırma çatısı (hip roof) üretir.
   * Mahya uzunluğu gerçek mimari oranla (L - W) hesaplanır.
   */
  function pushRidgeHipRoof3D(col, pts4, cx, cy, cz, cLat, cLon, tec, yTop, ridgeDelta, roofCol, tier) {
    const p0 = pts4[0], p1 = pts4[1], p2 = pts4[2], p3 = pts4[3];
    const len01 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const len12 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    // Uzun kenar çifti (a0->a1 ve a3->a2) boyunca mahya hattını yerleştir
    let a0, a1, a2, a3, lenLong, lenShort;
    if (len01 >= len12) {
      a0 = p0; a1 = p1; a2 = p2; a3 = p3;
      lenLong = len01; lenShort = len12;
    } else {
      a0 = p1; a1 = p2; a2 = p3; a3 = p0;
      lenLong = len12; lenShort = len01;
    }
    const endA = [(a0[0] + a3[0]) * 0.5, (a0[1] + a3[1]) * 0.5];
    const endB = [(a1[0] + a2[0]) * 0.5, (a1[1] + a2[1]) * 0.5];
    const inset = clamp((lenShort * 0.5) / Math.max(1e-7, lenLong), 0.14, 0.44);
    const rA = [endA[0] + (endB[0] - endA[0]) * inset, endA[1] + (endB[1] - endA[1]) * inset];
    const rB = [endB[0] + (endA[0] - endB[0]) * inset, endB[1] + (endA[1] - endB[1]) * inset];
    const effRidge = clamp(ridgeDelta, 0.000025, Math.max(0.000045, lenShort * 0.48));
    const yPeak = yTop + effRidge;
    const [rr, rg, rb] = roofCol;
    const rrHi = Math.min(1, rr * 1.07), rgHi = Math.min(1, rg * 1.06), rbHi = Math.min(1, rb * 1.05);

    const pushSlopeTri = (va, ya, vb, yb, vc, yc, hiC) => {
      const ux = vb[0] - va[0], uy = yb - ya, uz = vb[1] - va[1];
      const vx = vc[0] - va[0], vy = yc - ya, vz = vc[1] - va[1];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      col.pushVert(va[0], ya, va[1], cx, cy, cz, nx, ny, nz, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(vb[0], yb, vb[1], cx, cy, cz, nx, ny, nz, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(vc[0], yc, vc[1], cx, cy, cz, nx, ny, nz, hiC ? rrHi : rr, hiC ? rgHi : rg, hiC ? rbHi : rb, tec, cLat, cLon, 1.0, tier);
    };

    // 2 uzun yan yüzey (yamuk -> 2 üçgen)
    pushSlopeTri(a0, yTop, a1, yTop, rB, yPeak, true);
    pushSlopeTri(a0, yTop, rB, yPeak, rA, yPeak, true);
    pushSlopeTri(a2, yTop, a3, yTop, rA, yPeak, true);
    pushSlopeTri(a2, yTop, rA, yPeak, rB, yPeak, true);
    // 2 kısa kırma uç üçgen
    pushSlopeTri(a3, yTop, a0, yTop, rA, yPeak, true);
    pushSlopeTri(a1, yTop, a2, yTop, rB, yPeak, true);
  }

  /**
   * Minare külahı, kümbet, türbe ve piramit çatılar (roof_shape === "pyramidal"/"cone") için 3D külah/piramit çatı.
   */
  function pushPyramidalRoof3D(col, localPts, cx, cy, cz, cLat, cLon, tec, yTop, apexDelta, roofCol, tier) {
    const nPts = localPts.length;
    if (nPts < 3) return;
    const yApex = yTop + apexDelta;
    const [rr, rg, rb] = roofCol;
    const rHi = Math.min(1, rr * 1.10), gHi = Math.min(1, rg * 1.10), bHi = Math.min(1, rb * 1.10);
    for (let k = 0; k < nPts; k++) {
      const a = localPts[k];
      const b = localPts[(k + 1) % nPts];
      const ux = b[0] - a[0], uz = b[1] - a[1];
      const vx = -a[0], vy = apexDelta, vz = -a[1];
      let nx = -uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy;
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      col.pushVert(a[0], yTop, a[1], cx, cy, cz, nx, ny, nz, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(b[0], yTop, b[1], cx, cy, cz, nx, ny, nz, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(0, yApex, 0, cx, cy, cz, nx, ny, nz, rHi, gHi, bHi, tec, cLat, cLon, 1.0, tier);
    }
  }

  /**
   * Cami / tarihi kubbeli yapılar (roof_shape === "dome") için 3 kademeli yarım küre Osmanlı kubbesi üretir.
   * Kubbe yüksekliği her zaman yatay yarıçapla orantılı tutularak (0.45..0.92 * r0) silindirleşme engellenir.
   */
  function pushDomeRoof3D(col, localPts, cx, cy, cz, cLat, cLon, tec, yTop, domeH, roofCol, tier) {
    let minDist = 1e9;
    let sumDist = 0;
    for (let i = 0; i < localPts.length; i++) {
      const d = Math.hypot(localPts[i][0], localPts[i][1]);
      sumDist += d;
      if (d < minDist) minDist = d;
    }
    const avgDist = sumDist / Math.max(1, localPts.length);
    const r0 = clamp(minDist * 0.80 + avgDist * 0.16, 0.000032, 0.00042);
    const effH = clamp(domeH, r0 * 0.48, r0 * 0.92);
    // 3 yarım küre kademesi: 0° -> 32° -> 64° -> 90° (tepe)
    const r1 = r0 * 0.848;
    const y1 = yTop + effH * 0.530;
    const r2 = r0 * 0.438;
    const y2 = yTop + effH * 0.898;
    const yApex = yTop + effH;
    const [rr, rg, rb] = roofCol;
    const rMid = Math.min(1, rr * 1.07), gMid = Math.min(1, rg * 1.07), bMid = Math.min(1, rb * 1.07);
    const rHi = Math.min(1, rr * 1.15), gHi = Math.min(1, rg * 1.15), bHi = Math.min(1, rb * 1.15);

    const pushBand = (ra, ya, rb_, yb, ca, cb_, nyRatio) => {
      for (let i = 0; i < 8; i++) {
        const ni = (i + 1) & 7;
        const nx = (COS8[i] + COS8[ni]) * 0.5;
        const nz = (SIN8[i] + SIN8[ni]) * 0.5;
        const nl = Math.hypot(nx, nyRatio, nz) || 1;
        const unx = nx / nl, uny = nyRatio / nl, unz = nz / nl;
        const x0a = COS8[i] * ra, z0a = SIN8[i] * ra;
        const x0b = COS8[ni] * ra, z0b = SIN8[ni] * ra;
        const x1a = COS8[i] * rb_, z1a = SIN8[i] * rb_;
        const x1b = COS8[ni] * rb_, z1b = SIN8[ni] * rb_;
        col.pushVert(x0a, ya, z0a, cx, cy, cz, unx, uny, unz, ca[0], ca[1], ca[2], tec, cLat, cLon, 1.0, tier);
        col.pushVert(x0b, ya, z0b, cx, cy, cz, unx, uny, unz, ca[0], ca[1], ca[2], tec, cLat, cLon, 1.0, tier);
        col.pushVert(x1b, yb, z1b, cx, cy, cz, unx, uny, unz, cb_[0], cb_[1], cb_[2], tec, cLat, cLon, 1.0, tier);

        col.pushVert(x0a, ya, z0a, cx, cy, cz, unx, uny, unz, ca[0], ca[1], ca[2], tec, cLat, cLon, 1.0, tier);
        col.pushVert(x1b, yb, z1b, cx, cy, cz, unx, uny, unz, cb_[0], cb_[1], cb_[2], tec, cLat, cLon, 1.0, tier);
        col.pushVert(x1a, yb, z1a, cx, cy, cz, unx, uny, unz, cb_[0], cb_[1], cb_[2], tec, cLat, cLon, 1.0, tier);
      }
    };

    pushBand(r0, yTop, r1, y1, [rr, rg, rb], [rMid, gMid, bMid], 0.36);
    pushBand(r1, y1, r2, y2, [rMid, gMid, bMid], [rHi, gHi, bHi], 0.85);
    for (let i = 0; i < 8; i++) {
      const ni = (i + 1) & 7;
      const nx = (COS8[i] + COS8[ni]) * 0.5;
      const nz = (SIN8[i] + SIN8[ni]) * 0.5;
      const nl = Math.hypot(nx * 0.35, 0.94, nz * 0.35) || 1;
      col.pushVert(COS8[i] * r2, y2, SIN8[i] * r2, cx, cy, cz, (nx * 0.35) / nl, 0.94 / nl, (nz * 0.35) / nl, rHi, gHi, bHi, tec, cLat, cLon, 1.0, tier);
      col.pushVert(COS8[ni] * r2, y2, SIN8[ni] * r2, cx, cy, cz, (nx * 0.35) / nl, 0.94 / nl, (nz * 0.35) / nl, rHi, gHi, bHi, tec, cLat, cLon, 1.0, tier);
      col.pushVert(0, yApex, 0, cx, cy, cz, 0, 1, 0, rHi, gHi, bHi, tec, cLat, cLon, 1.0, tier);
    }
  }

  /**
   * Tek ortak gerçek poligon bina ekstrüzyonu (Overture Maps, OpenFreeMap OSM ve uydu kontur poligonları için).
   */
  function extrudeBuildingPolygon(col, localPts, cx, cy, cz, cLat, cLon, tec, yBot, yTop, wallCol, roofCol, tier, roofMode, roofH) {
    const nPts = localPts.length;
    if (nPts < 3) return;
    const [wr, wg, wb] = wallCol;
    for (let k = 0; k < nPts; k++) {
      const p0 = localPts[k];
      const p1 = localPts[(k + 1) % nPts];
      const ex = p1[0] - p0[0];
      const ez = p1[1] - p0[1];
      const elen = Math.hypot(ex, ez);
      if (elen < 1e-7) continue;
      const nx = ez / elen;
      const nz = -ex / elen;
      col.pushVert(p0[0], yBot, p0[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 0.0, tier);
      col.pushVert(p1[0], yBot, p1[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 0.0, tier);
      col.pushVert(p1[0], yTop, p1[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 1.0, tier);

      col.pushVert(p0[0], yBot, p0[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 0.0, tier);
      col.pushVert(p1[0], yTop, p1[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(p0[0], yTop, p0[1], cx, cy, cz, nx, 0, nz, wr, wg, wb, tec, cLat, cLon, 1.0, tier);
    }

    if (roofMode === "hip" && nPts === 4 && isConvexQuad(localPts)) {
      pushRidgeHipRoof3D(col, localPts, cx, cy, cz, cLat, cLon, tec, yTop, roofH || 0.00014, roofCol, tier);
      return;
    }

    if (roofMode === "pyramid") {
      pushPyramidalRoof3D(col, localPts, cx, cy, cz, cLat, cLon, tec, yTop, roofH || 0.00020, roofCol, tier);
      return;
    }

    const roofTris = triangulatePolygon2D(localPts);
    const [rr, rg, rb] = roofCol;
    for (let ti = 0; ti < roofTris.length; ti++) {
      const t = roofTris[ti];
      const pa = localPts[t[0]];
      const pb = localPts[t[1]];
      const pc = localPts[t[2]];
      col.pushVert(pa[0], yTop, pa[1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(pb[0], yTop, pb[1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
      col.pushVert(pc[0], yTop, pc[1], cx, cy, cz, 0, 1, 0, rr, rg, rb, tec, cLat, cLon, 1.0, tier);
    }

    if (roofMode === "dome") {
      pushDomeRoof3D(col, localPts, cx, cy, cz, cLat, cLon, tec, yTop, roofH || 0.00024, roofCol, tier);
    }
  }

  // Minimum-Area OBB açıları (0°, 7.5°, ..., 82.5° -> hem dikdörtgen hem L-şekli gerçek duvar açısını yakalar)
  const OBB_ANGLES = [];
  for (let ai = 0; ai < 12; ai++) {
    const a = (ai * Math.PI) / 24;
    OBB_ANGLES.push([Math.cos(a), Math.sin(a)]);
  }

  /**
   * Gerçek Bilgisayarlı Görü Çatı Segmentasyonu & Kontur Çıkarımı:
   * Hem OSM hem Overture'da bulunmayan yeni/kırsal yapılarda uydu görüntüsündeki gerçek çatı piksellerini
   * BFS ile bölütler, Minimum-Alan OBB + 2x2 PCA ile yapının gerçek duvar açısını bulur ve dikdörtgen ya da
   * gerçek kanat kalınlıklı 6 köşeli L-bina ayak izi çıkarır.
   */
  function traceSatelliteRoofPolygon(imgData, imgW, imgH, seedPx, seedPy, sr, sg, sb, stepPx, occMask, noBuildMask, OCC_N, roadAngRad = null) {
    const seedLum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
    const maxCells = 84;
    const maxRadPx = stepPx * 9;
    const visited = new Set();
    const queue = [[seedPx, seedPy]];
    visited.add(seedPy * imgW + seedPx);
    const blob = [];

    let sumX = 0, sumY = 0;
    let sumR = 0, sumG = 0, sumB = 0;
    let minX = seedPx, maxX = seedPx, minY = seedPy, maxY = seedPy;

    let head = 0;
    while (head < queue.length && blob.length < maxCells) {
      const [px, py] = queue[head++];
      const idx = (py * imgW + px) * 4;
      const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
      blob.push([px, py]);
      sumX += px; sumY += py;
      sumR += r; sumG += g; sumB += b;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;

      const nbs = [
        [px + stepPx, py],
        [px - stepPx, py],
        [px, py + stepPx],
        [px, py - stepPx]
      ];
      for (let k = 0; k < 4; k++) {
        const nx = nbs[k][0], ny = nbs[k][1];
        if (nx < 3 || nx >= imgW - 3 || ny < 3 || ny >= imgH - 3) continue;
        if (Math.abs(nx - seedPx) > maxRadPx || Math.abs(ny - seedPy) > maxRadPx) continue;
        const nKey = ny * imgW + nx;
        if (visited.has(nKey)) continue;
        const gx = Math.floor((nx / imgW) * OCC_N);
        const gy = Math.floor((ny / imgH) * OCC_N);
        const oIdx = gy * OCC_N + gx;
        if (occMask[oIdx] !== 0 || noBuildMask[oIdx] !== 0) continue;

        const ni = nKey * 4;
        const nr = imgData[ni], ng = imgData[ni + 1], nb = imgData[ni + 2];
        const nLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        if (nLum < 52 || (nb > nr + 8 && nb > ng + 4) || (ng > nr + 3.2 && ng > nb + 5.2)) continue;
        const cDiff = Math.abs(nr - sr) + Math.abs(ng - sg) + Math.abs(nb - sb);
        if (cDiff > 44 || Math.abs(nLum - seedLum) > 26) continue;

        visited.add(nKey);
        queue.push([nx, ny]);
      }
    }

    if (blob.length < 3 || blob.length >= maxCells) return null;

    const cnt = blob.length;
    const meanX = sumX / cnt;
    const meanY = sumY / cnt;

    // 2x2 PCA açısı + Minimum-Alan OBB seçimi (simetrik L-şekillerinin 45° kaymasını önler!)
    let cxx = 0, cxy = 0, cyy = 0;
    const rel = new Array(cnt);
    for (let i = 0; i < cnt; i++) {
      const dx = blob[i][0] - meanX;
      const dy = blob[i][1] - meanY;
      rel[i] = [dx, dy];
      cxx += dx * dx;
      cxy += dx * dy;
      cyy += dy * dy;
    }
    const thetaPCA = Math.abs(cxx - cyy) + Math.abs(2 * cxy) > 1e-4 ? 0.5 * Math.atan2(2 * cxy, cxx - cyy) : 0;
    const candDirs = [[Math.cos(thetaPCA), Math.sin(thetaPCA)]];
    if (roadAngRad !== null && isFinite(roadAngRad)) {
      candDirs.push([Math.cos(roadAngRad), Math.sin(roadAngRad)]);
    }
    for (let ai = 0; ai < OBB_ANGLES.length; ai++) candDirs.push(OBB_ANGLES[ai]);

    let bestArea = Infinity;
    let cosT = 1, sinT = 0;
    let uMin = 0, uMax = 0, vMin = 0, vMax = 0;

    for (let ci = 0; ci < candDirs.length; ci++) {
      const cA = candDirs[ci][0];
      const sA = candDirs[ci][1];
      let loU = 1e9, hiU = -1e9, loV = 1e9, hiV = -1e9;
      for (let i = 0; i < cnt; i++) {
        const dx = rel[i][0], dy = rel[i][1];
        const pu = dx * cA + dy * sA;
        const pv = -dx * sA + dy * cA;
        if (pu < loU) loU = pu;
        if (pu > hiU) hiU = pu;
        if (pv < loV) loV = pv;
        if (pv > hiV) hiV = pv;
      }
      const area = (hiU - loU + stepPx) * (hiV - loV + stepPx);
      if (area < bestArea) {
        bestArea = area;
        cosT = cA; sinT = sA;
        uMin = loU; uMax = hiU; vMin = loV; vMax = hiV;
      }
    }

    const proj = new Array(cnt);
    for (let i = 0; i < cnt; i++) {
      const dx = rel[i][0], dy = rel[i][1];
      proj[i] = [dx * cosT + dy * sinT, -dx * sinT + dy * cosT];
    }

    const pad = stepPx * 0.55;
    uMin -= pad; uMax += pad;
    vMin -= pad; vMax += pad;
    const wU = uMax - uMin;
    const wV = vMax - vMin;
    if (wU < stepPx * 1.1 || wV < stepPx * 1.1) return null;
    if (Math.max(wU, wV) / Math.min(wU, wV) > 7.5) return null;

    const blobAreaPx2 = cnt * stepPx * stepPx;
    const obbAreaPx2 = wU * wV;
    const fillRatio = clamp(blobAreaPx2 / Math.max(1, obbAreaPx2), 0, 1);

    const toPxPt = (pu, pv) => [
      clamp(meanX + pu * cosT - pv * sinT, 1, imgW - 2),
      clamp(meanY + pu * sinT + pv * cosT, 1, imgH - 2)
    ];

    let polyPx = null;
    // L / iç bükey çatı: Minimum-Alan OBB çerçevesinde 2x2 çeyrek analizinden gerçek kanat kalınlıklı 6 köşeli L-poligonu!
    if (fillRatio < 0.74 && cnt >= 6) {
      const uMid = (uMin + uMax) * 0.5;
      const vMid = (vMin + vMax) * 0.5;
      const qCnt = [0, 0, 0, 0]; // 0:BL(u<,v<), 1:BR(u>=,v<), 2:TR(u>=,v>=), 3:TL(u<,v>=)
      for (let i = 0; i < cnt; i++) {
        const qi = (proj[i][1] >= vMid ? (proj[i][0] >= uMid ? 2 : 3) : (proj[i][0] >= uMid ? 1 : 0));
        qCnt[qi]++;
      }
      const minQ = Math.min(qCnt[0], qCnt[1], qCnt[2], qCnt[3]);
      const emptyQ = qCnt.indexOf(minQ);
      if (minQ <= Math.max(0, Math.floor(cnt * 0.06)) && qCnt.filter((c) => c > 0).length === 3) {
        let uCut = uMid;
        let vCut = vMid;
        if (emptyQ === 0) {
          let uEdge = 1e9, vEdge = 1e9;
          for (let i = 0; i < cnt; i++) {
            if (proj[i][1] < vMid && proj[i][0] < uEdge) uEdge = proj[i][0];
            if (proj[i][0] < uMid && proj[i][1] < vEdge) vEdge = proj[i][1];
          }
          if (uEdge < 1e8) uCut = uEdge - pad;
          if (vEdge < 1e8) vCut = vEdge - pad;
        } else if (emptyQ === 1) {
          let uEdge = -1e9, vEdge = 1e9;
          for (let i = 0; i < cnt; i++) {
            if (proj[i][1] < vMid && proj[i][0] > uEdge) uEdge = proj[i][0];
            if (proj[i][0] >= uMid && proj[i][1] < vEdge) vEdge = proj[i][1];
          }
          if (uEdge > -1e8) uCut = uEdge + pad;
          if (vEdge < 1e8) vCut = vEdge - pad;
        } else if (emptyQ === 2) {
          let uEdge = -1e9, vEdge = -1e9;
          for (let i = 0; i < cnt; i++) {
            if (proj[i][1] >= vMid && proj[i][0] > uEdge) uEdge = proj[i][0];
            if (proj[i][0] >= uMid && proj[i][1] > vEdge) vEdge = proj[i][1];
          }
          if (uEdge > -1e8) uCut = uEdge + pad;
          if (vEdge > -1e8) vCut = vEdge + pad;
        } else {
          let uEdge = 1e9, vEdge = -1e9;
          for (let i = 0; i < cnt; i++) {
            if (proj[i][1] >= vMid && proj[i][0] < uEdge) uEdge = proj[i][0];
            if (proj[i][0] < uMid && proj[i][1] > vEdge) vEdge = proj[i][1];
          }
          if (uEdge < 1e8) uCut = uEdge - pad;
          if (vEdge > -1e8) vCut = vEdge + pad;
        }
        uCut = clamp(uCut, uMin + 0.24 * wU, uMax - 0.24 * wU);
        vCut = clamp(vCut, vMin + 0.24 * wV, vMax - 0.24 * wV);

        const lPtsUV =
          emptyQ === 0
            ? [[uCut, vMin], [uMax, vMin], [uMax, vMax], [uMin, vMax], [uMin, vCut], [uCut, vCut]]
            : emptyQ === 1
              ? [[uMin, vMin], [uCut, vMin], [uCut, vCut], [uMax, vCut], [uMax, vMax], [uMin, vMax]]
              : emptyQ === 2
                ? [[uMin, vMin], [uMax, vMin], [uMax, vCut], [uCut, vCut], [uCut, vMax], [uMin, vMax]]
                : [[uMin, vMin], [uMax, vMin], [uMax, vMax], [uCut, vMax], [uCut, vCut], [uMin, vCut]];
        polyPx = lPtsUV.map(([pu, pv]) => toPxPt(pu, pv));
      }
    }

    if (!polyPx) {
      polyPx = [
        toPxPt(uMin, vMin),
        toPxPt(uMax, vMin),
        toPxPt(uMax, vMax),
        toPxPt(uMin, vMax)
      ];
    }

    return {
      polyPx,
      cxPx: meanX,
      cyPx: meanY,
      minX: Math.max(0, minX - stepPx),
      maxX: Math.min(imgW - 1, maxX + stepPx),
      minY: Math.max(0, minY - stepPx),
      maxY: Math.min(imgH - 1, maxY + stepPx),
      areaPx2: blobAreaPx2,
      avgRgb: [sumR / cnt, sumG / cnt, sumB / cnt]
    };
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
      return val === 32767 ? null : ((val / 10) * Math.PI) / 180;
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

    const buildingCol = createCollector(z >= 14 ? 65536 : 16384);
    const roadCol = createCollector(16384);
    const propCol = createCollector(16384);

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
    // A) GERÇEK BİNA AYAK İZLERİ (Overture Maps OSM+Microsoft ML+Google Open Buildings + 3D building_part + OpenFreeMap OSM)
    //    Gerçek L/U/T/avlu/kubbe/minare geometrileri + köşe koruyucu RDP/VW sadeleştirme + Türk kırma çatısı & kubbe!
    // -----------------------------------------------------------------------
    const candidates = [];
    const ovCentroidMap = new Map();
    let builtBuildingCount = 0;
    let overtureBuildingCount = 0;
    let synthBuildingCount = 0;
    const maxBuildings = ultraClose ? 6500 : z >= 14 ? 6500 : 2400;
    const maxBuildingVerts = ultraClose ? 255000 : z >= 14 ? 250000 : 112000;

    if (z >= 13 && safeTiles.length) {
      // Hangi ana binaların gerçek 3D alt parçaları (kubbe, minare, kademeli kanat) var?
      const parentIdsWithParts = new Set();
      for (const tile of safeTiles) {
        const bp = tile.overtureBuildingParts;
        if (!bp || !bp.features.length) continue;
        for (let fi = 0; fi < bp.features.length; fi++) {
          const bid = bp.features[fi].props?.building_id;
          if (bid) parentIdsWithParts.add(bid);
        }
      }

      const pushVectorLayer = (tile, layer, sourceKind) => {
        if (!layer || !layer.features.length) return;
        const ext = layer.extent || 4096;
        const n = tile.n;
        const isPart = sourceKind === "ov_part";
        const isOverture = sourceKind === "ov_bldg" || isPart;
        const minAreaM2 = isPart ? 3.5 : 8.0;

        for (let fi = 0; fi < layer.features.length; fi++) {
          const feat = layer.features[fi];
          const props = feat.props || {};
          if (props.is_underground === true) continue;
          if (sourceKind === "ov_bldg" && props.has_parts === true && props.id && parentIdsWithParts.has(props.id)) {
            continue;
          }

          const numH = Number(props.height) || Number(props.render_height) || 0;
          const numFloors = Number(props.num_floors) || 0;
          const rawH = numH >= 2.5 ? numH : (numFloors > 0 ? numFloors * 3.15 : 0);
          const minH = Number(props.min_height) || Number(props.render_min_height) || 0;
          const roofShape = String(props.roof_shape || "").toLowerCase();
          const roofHVal = Number(props.roof_height) || 0;
          const ovWallCol = parseCssHexColor(props.facade_color);
          const ovRoofCol = parseCssHexColor(props.roof_color);
          const bClass = String(props.class || props.subtype || "").toLowerCase();
          const singleRing = feat.geom.length === 1;

          for (let ri = 0; ri < feat.geom.length; ri++) {
            const rawRing = feat.geom[ri];
            if (rawRing.length < 3) continue;

            // MVT ekran koordinatlarında dış halka > 0; tek halkalı binalarda yön hatasına karşı mutlak değer al
            let area2 = 0;
            for (let k = 0; k < rawRing.length; k++) {
              const p = rawRing[k];
              const q = rawRing[(k + 1) % rawRing.length];
              area2 += p[0] * q[1] - q[0] * p[1];
            }
            const effArea2 = singleRing ? Math.abs(area2) : area2;
            if (effArea2 <= 0.35) continue;

            const areaPx = effArea2 * 0.5;
            const mPerPx = (1870 * Math.pow(2, 14 - z)) / ext;
            const areaM2 = areaPx * mPerPx * mPerPx;
            if (areaM2 < minAreaM2) continue;

            // Köşe koruyucu Visvalingam-Whyatt / RDP sadeleştirme (L/U/T ve avlu köşelerini tam korur)
            const maxRingPts = isPart ? 18 : areaM2 < 160 ? 10 : areaM2 < 800 ? 18 : 26;
            const ring = simplifyRing(rawRing, maxRingPts, 0.55);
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
            if (spanPx < (isPart ? 0.45 : 0.85)) continue;

            // OpenFreeMap OSM binalarını Overture ile merkez bazlı birleştir (çift çizimi önle, yükseklik yükselt)
            const kx = Math.round(cxTile * 420);
            const ky = Math.round(cyTile * 420);
            if (sourceKind === "ofm") {
              let dup = null;
              for (let dy = -1; dy <= 1 && !dup; dy++) {
                for (let dx = -1; dx <= 1 && !dup; dx++) {
                  dup = ovCentroidMap.get(`${kx + dx},${ky + dy}`) || null;
                }
              }
              if (dup) {
                if (rawH >= 3.0 && !dup.hasExplicitH) {
                  dup.hMeters = clamp(rawH, 4.0, dup.areaM2 < 110 ? 36.0 : 220.0);
                  dup.hasExplicitH = true;
                }
                continue;
              }
            }

            const u0 = (tile.tx + minPx / ext - txOrigin) * invSpan;
            const u1 = (tile.tx + maxPx / ext - txOrigin) * invSpan;
            const v0 = (tile.ty + minPy / ext - tyOrigin) * invSpan;
            const v1 = (tile.ty + maxPy / ext - tyOrigin) * invSpan;

            const ctxBits = urbanCtxMask[clamp(Math.floor(vPatch * OCC_N), 0, OCC_N - 1) * OCC_N + clamp(Math.floor(uPatch * OCC_N), 0, OCC_N - 1)];
            const inUrbanZone = (ctxBits & 1) !== 0;
            const hashSeed = Math.abs(Math.sin(cxTile * 4123.7 + cyTile * 7919.3));
            const hasExplicitH = rawH >= 3.0;
            let hMeters;
            if (hasExplicitH) {
              hMeters = clamp(rawH, 3.6, isPart ? 220.0 : areaM2 < 110 ? 40.0 : 220.0);
            } else if (bClass === "mosque" || bClass === "religious" || bClass === "cathedral") {
              hMeters = 11.5 + hashSeed * 7.5;
            } else if (bClass === "industrial" || bClass === "warehouse" || bClass === "agricultural" || bClass === "barn") {
              hMeters = 6.8 + hashSeed * 5.2;
            } else if (bClass === "house" || bClass === "detached" || bClass === "shed" || bClass === "garage" || bClass === "hut") {
              hMeters = 5.0 + hashSeed * 4.2;
            } else if (areaM2 > 2200) {
              hMeters = 14.0 + hashSeed * 15.0;
            } else if (areaM2 > 600) {
              hMeters = inUrbanZone ? 12.0 + hashSeed * 12.0 : 8.5 + hashSeed * 6.0;
            } else if (areaM2 > 180) {
              hMeters = inUrbanZone ? 9.5 + hashSeed * 9.5 : 6.8 + hashSeed * 5.0;
            } else {
              hMeters = inUrbanZone ? 7.2 + hashSeed * 6.0 : 5.2 + hashSeed * 4.0;
            }

            // Kamera odağına yakın tüm binalar + anıtsal 3D parçalar eksiksiz modellensin
            const distFocus = Math.hypot(uPatch - uFocus, vPatch - vFocus);
            const prio =
              -distFocus * 920 +
              Math.min(80, hMeters) * 4.5 +
              Math.sqrt(areaM2) * 2.0 -
              rEdge * 22 +
              (isPart ? 160 : 0) +
              (hasExplicitH ? 24 : 0);

            const cand = {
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
              hasExplicitH,
              minH,
              roofShape,
              roofHVal,
              ovWallCol,
              ovRoofCol,
              isPart,
              isOverture,
              prio,
              hashSeed
            };
            candidates.push(cand);
            if (sourceKind === "ov_bldg") {
              const cKey = `${kx},${ky}`;
              if (!ovCentroidMap.has(cKey)) ovCentroidMap.set(cKey, cand);
            }
          }
        }
      };

      for (const tile of safeTiles) {
        if (tile.overtureBuildingParts) pushVectorLayer(tile, tile.overtureBuildingParts, "ov_part");
        if (tile.overtureBuildings) pushVectorLayer(tile, tile.overtureBuildings, "ov_bldg");
      }
      for (const tile of safeTiles) {
        if (tile.layers.building) pushVectorLayer(tile, tile.layers.building, "ofm");
      }

      candidates.sort((a, b) => b.prio - a.prio);
      const selected = candidates.slice(0, maxBuildings);

      for (let bi = 0; bi < selected.length; bi++) {
        if (buildingCol.vertexCount() > maxBuildingVerts) break;
        const b = selected[bi];
        if ((b.u1 - b.u0) * OCC_N > 5 || (b.v1 - b.v0) * OCC_N > 5) {
          rasterizeRingMask(b.tile, b.ext, b.ring, occMask, 1, false);
        } else {
          markOccBox(b.u0, b.v0, b.u1, b.v1, 1);
        }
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

        const baseLift = b.minH > 1.5 ? clamp(metersToBuildingY(b.minH), 0, 0.0028) : 0;
        const bh = clamp(metersToBuildingY(b.hMeters), 0.00018, 0.0046);
        const yTop = Math.max(baseLift + 0.00012, bh);
        const slopeDrop = Math.max(0, cy - minCornerY) * 2.4;
        const yBot = baseLift > 0 ? baseLift : -Math.max(0.0012, slopeDrop + 0.0007);

        const satRgb = sampleSatRgb(b.uPatch, b.vPatch);
        const warmSatRoof = satRgb && satRgb[0] > satRgb[2] + 6;
        let isTerracotta = false;
        let wallCol, roofCol, tier;
        const isTallTower =
          !b.isPart &&
          ((b.hMeters >= 68 && !warmSatRoof) ||
            (b.hMeters >= 44 && b.areaM2 < 2400 && !warmSatRoof) ||
            (b.hMeters >= 30 && b.areaM2 < 750 && !warmSatRoof && b.hashSeed > 0.62));
        if (isTallTower) {
          tier = 4.2;
          const shade = 0.86 + b.hashSeed * 0.24;
          wallCol = [clamp(0.46 * shade, 0, 1), clamp(0.64 * shade, 0, 1), clamp(0.80 * shade, 0, 1)];
          roofCol = [clamp(0.36 * shade, 0, 1), clamp(0.46 * shade, 0, 1), clamp(0.56 * shade, 0, 1)];
        } else if (satRgb) {
          const [sr, sg, sb] = satRgb;
          const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
          isTerracotta = sr > sg + 9 && sr > sb + 14 && lum > 62 && lum < 210;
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

        if (b.ovWallCol) {
          wallCol = [
            clamp(b.ovWallCol[0] * 0.65 + wallCol[0] * 0.35, 0.18, 0.96),
            clamp(b.ovWallCol[1] * 0.65 + wallCol[1] * 0.35, 0.18, 0.96),
            clamp(b.ovWallCol[2] * 0.65 + wallCol[2] * 0.35, 0.18, 0.96)
          ];
        }
        if (b.ovRoofCol) {
          roofCol = [
            clamp(b.ovRoofCol[0] * 0.72 + roofCol[0] * 0.28, 0.16, 0.95),
            clamp(b.ovRoofCol[1] * 0.72 + roofCol[1] * 0.28, 0.16, 0.95),
            clamp(b.ovRoofCol[2] * 0.72 + roofCol[2] * 0.28, 0.16, 0.95)
          ];
        }

        let roofMode = "flat";
        let roofH = 0;
        let yEaves = yTop;
        if (b.roofShape === "dome" || b.roofShape === "onion") {
          roofMode = "dome";
        } else if (b.roofShape === "pyramidal" || b.roofShape === "cone" || b.roofShape === "skillion") {
          roofMode = "pyramid";
        } else if (
          localPts.length === 4 &&
          isConvexQuad(localPts) &&
          (b.roofShape === "hipped" ||
            b.roofShape === "gabled" ||
            b.roofShape === "half-hipped" ||
            (isTerracotta && b.areaM2 < 320 && b.hMeters <= 16 && !b.isPart))
        ) {
          roofMode = "hip";
        }

        if (roofMode !== "flat") {
          if (b.roofHVal > 0 && b.hMeters > b.roofHVal + 1.5) {
            roofH = clamp(metersToBuildingY(b.hMeters) - metersToBuildingY(b.hMeters - b.roofHVal), 0.000045, 0.00065);
            yEaves = Math.max(baseLift + 0.00008, yTop - roofH);
          } else if (roofMode === "dome") {
            if (baseLift > 0) {
              const spanY = Math.max(0.00012, yTop - baseLift);
              yEaves = baseLift + spanY * 0.28;
              roofH = spanY * 0.72;
            } else {
              roofH = clamp(Math.min(bh * 0.44, Math.sqrt(b.areaM2) * 0.000008), 0.00007, 0.00034);
            }
          } else if (roofMode === "pyramid") {
            roofH = clamp(Math.min(bh * 0.36, Math.sqrt(b.areaM2) * 0.000010), 0.00006, 0.00032);
          } else {
            roofH = clamp(Math.min(bh * 0.32, Math.sqrt(b.areaM2) * 0.0000065), 0.000045, 0.00015);
          }
        }

        extrudeBuildingPolygon(
          buildingCol,
          localPts,
          cx,
          cy,
          cz,
          cLat,
          cLon,
          tec,
          yBot,
          yEaves,
          wallCol,
          roofCol,
          tier,
          roofMode,
          roofH
        );
        builtBuildingCount++;
        if (b.isOverture) overtureBuildingCount++;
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
      const maxSynthBuildings = ultraClose ? 2200 : z >= 14 ? 2200 : 1200;
      const traceStep = ultraClose ? 2 : 1;

      for (let si = 0; si < satCandidates.length && synthBuildingCount < maxSynthBuildings; si++) {
        if (buildingCol.vertexCount() > maxBuildingVerts - 64) break;
        const sc = satCandidates[si];
        if (isOcc(sc.u, sc.v) !== 0) continue;

        // Gelişigüzel kutu yerine uydu görüntüsündeki gerçek çatı piksellerini BFS + Minimum-Alan OBB ile konturla!
        const roadAng = getRoadAngleRad(sc.u, sc.v);
        const traced = traceSatelliteRoofPolygon(
          imgData,
          imgW,
          imgH,
          sc.px,
          sc.py,
          sc.sr,
          sc.sg,
          sc.sb,
          traceStep,
          occMask,
          noBuildMask,
          OCC_N,
          roadAng
        );
        if (!traced || traced.polyPx.length < 3) continue;

        const areaEstM2 = traced.areaPx2 * mPerPxSat * mPerPxSat;
        if (areaEstM2 < 24 || areaEstM2 > 2400) {
          markOccCell(sc.u, sc.v, 1);
          continue;
        }

        // Gerçek çıkarılan çatı sınırını doluluk maskesine işle
        markOccBox(traced.minX / imgW, traced.minY / imgH, traced.maxX / imgW, traced.maxY / imgH, 1);

        const [cLon, cLat] = tileToLonLat(
          txOrigin + (traced.cxPx / imgW) * tileSpan,
          tyOrigin + (traced.cyPx / imgH) * tileSpan,
          nRef
        );
        const cx = lonToX(cLon);
        const cz = latToZ(cLat);
        const cy = Math.max(0.0, sampleSurfaceY(cLat, cLon));
        const elevM = (cy / 0.088) * 1000.0;
        const tec = computeTec ? computeTec(cLat, cLon, elevM) : [1, 0, 0, 0.5];

        const localPts = [];
        let minCornerY = cy;
        for (let k = 0; k < traced.polyPx.length; k++) {
          const [pLon, pLat] = tileToLonLat(
            txOrigin + (traced.polyPx[k][0] / imgW) * tileSpan,
            tyOrigin + (traced.polyPx[k][1] / imgH) * tileSpan,
            nRef
          );
          const wx = lonToX(pLon);
          const wz = latToZ(pLat);
          const py = Math.max(0.0, sampleSurfaceY(pLat, pLon));
          if (py < minCornerY) minCornerY = py;
          localPts.push([wx - cx, wz - cz]);
        }
        if (polygonSignedAreaXZ(localPts) < 0) localPts.reverse();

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

        const yTop = clamp(metersToBuildingY(hMeters), 0.00017, 0.0014);
        const slopeDrop = Math.max(0, cy - minCornerY) * 2.2;
        const yBot = -Math.max(0.0011, slopeDrop + 0.0006);

        const [ar, ag, ab] = traced.avgRgb;
        const aLum = 0.299 * ar + 0.587 * ag + 0.114 * ab;
        let wallCol, roofCol, tier, roofMode, roofH;
        if (sc.kind === 1) {
          tier = 5.2;
          roofMode = localPts.length === 4 && areaEstM2 < 320 && isConvexQuad(localPts) ? "hip" : "flat";
          roofH = roofMode === "hip" ? clamp(Math.min(yTop * 0.32, Math.sqrt(areaEstM2) * 0.0000065), 0.000045, 0.00014) : 0;
          const wTone = clamp(0.76 + (aLum / 255) * 0.16, 0.72, 0.92);
          wallCol = [wTone, wTone * 0.94, wTone * 0.85];
          roofCol = [
            clamp((ar / 255) * 0.52 + 0.40, 0.56, 0.86),
            clamp((ag / 255) * 0.42 + 0.18, 0.28, 0.48),
            clamp((ab / 255) * 0.36 + 0.12, 0.18, 0.34)
          ];
        } else {
          tier = 5.6;
          roofMode = "flat";
          roofH = 0;
          const wTone = clamp(0.70 + (aLum / 255) * 0.22, 0.66, 0.93);
          wallCol = [wTone, wTone * 0.98, wTone * 0.94];
          roofCol = [
            clamp((ar / 255) * 0.58 + 0.28, 0.44, 0.88),
            clamp((ag / 255) * 0.58 + 0.27, 0.44, 0.88),
            clamp((ab / 255) * 0.58 + 0.26, 0.44, 0.88)
          ];
        }

        extrudeBuildingPolygon(
          buildingCol,
          localPts,
          cx,
          cy,
          cz,
          cLat,
          cLon,
          tec,
          yBot,
          yTop,
          wallCol,
          roofCol,
          tier,
          roofMode,
          roofH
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
      // Uydu görüntüsündeki gerçek yeşil ağaç tacı yarıçapını ölç (geniş çınar / küçük fidan ayrımı)
      const measureCanopyScale = (u, v) => {
        if (!imgData || !imgW || !imgH) return 1.0;
        const px0 = clamp(Math.floor(u * imgW), 5, imgW - 6);
        const py0 = clamp(Math.floor(v * imgH), 5, imgH - 6);
        const c0 = (py0 * imgW + px0) * 4;
        const lum0 = 0.299 * imgData[c0] + 0.587 * imgData[c0 + 1] + 0.114 * imgData[c0 + 2];
        const maxSteps = ultraClose ? 4 : 3;
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        let spanSum = 0;
        for (let d = 0; d < 4; d++) {
          let reach = 0.6;
          for (let st = 1; st <= maxSteps; st++) {
            const x = px0 + dirs[d][0] * st;
            const y = py0 + dirs[d][1] * st;
            const idx = (y * imgW + x) * 4;
            const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (g >= r + 1.2 && g >= b + 5.0 && lum <= 162 && Math.abs(lum - lum0) < 38) {
              reach = st + 0.35;
            } else {
              break;
            }
          }
          spanSum += reach;
        }
        const avgReach = spanSum * 0.25;
        return clamp(0.68 + avgReach * (ultraClose ? 0.20 : 0.28), 0.72, 1.48);
      };

      const tryPlantTree = (u, v, speciesHint, satRgbOverride = null, canopyScale = 1.0) => {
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

        const hScale = clamp(0.84 + (canopyScale - 1.0) * 0.45 + 0.16, 0.80, 1.28);
        const hMeters = (species === 1 ? (8.5 + seed2 * 8.0) : (6.5 + seed2 * 7.0)) * hScale;
        const heightW = clamp((hMeters / 1000.0) * 0.025 * treeScale, 0.00014, 0.00046);
        const radiusW = (species === 1 ? (0.000026 + seed * 0.000022) : (0.000044 + seed * 0.000040)) * treeScale * canopyScale;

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
              const canopyScale = measureCanopyScale(u, v);
              tryPlantTree(u, v, isDarkPine ? 1 : 0, rgb, canopyScale);
            }
          }
        }
      }

      // 3) 3D Bulvar, Cadde & Köprü Aydınlatma Direkleri
      const lampH = 0.00024 * (ultraClose ? 0.92 : 1.0);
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
              ...buildingCol.finish(),
              buildingCount: builtBuildingCount,
              overtureBuildingCount,
              synthBuildingCount
            }
          : null,
      roadMesh:
        roadCol.vertexCount() > 0
          ? {
              ...roadCol.finish(),
              roadSegCount
            }
          : null,
      propMesh:
        propCol.vertexCount() > 0
          ? {
              ...propCol.finish(),
              treeCount,
              lampCount
            }
          : null,
      labels: balancedLabels,
      stats: {
        zoom: z,
        buildingCount: builtBuildingCount,
        overtureBuildingCount,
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
