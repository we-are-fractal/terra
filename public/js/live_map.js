/**
 * terra. — Canlı 3D Uydu, Sokak/Bina Katmanı ve İnteraktif Arazi/Parsel Çizim Modülü
 * - Esri World Imagery uydu + Esri Sokak/Yol ve Yerleşim etiketleri (Hibrit Sokak Görünümü)
 * - z=18.4 bina ve parsel düzeyine kadar 3D arazi yakınlaştırma
 * - Seçilen veya elle çizilen arazi sınırını (poligon) harita üzerinde 3D örtü olarak gösterme
 */
(function () {
  class LiveTerrainMap {
    constructor(containerId, outline, callbacks) {
      this.container = document.getElementById(containerId);
      this.outline = outline;
      this.callbacks = callbacks || {};
      this.map = null;
      this.mapLoaded = false;
      this.loading = false;
      this.marker1 = null;
      this.marker2 = null;
      this.resizeObserver = null;
      this.showStreetLabels = true;
      this.show3DBuildings = true;

      this.parcelRing = null;
      this.drawingMode = false;
      this.drawPoints = []; // [[lon, lat], ...]

      // Canlı RainViewer yağış radarı durumu
      this.radar = {
        active: false,
        playing: false,
        host: "",
        frames: [],
        idx: 0,
        timer: null,
        onStatus: null
      };
    }

    async activate() {
      if (this.map) {
        this.resize();
        return true;
      }
      if (this.loading) return false;
      this.loading = true;

      try {
        await this._loadMapLibreAssets();
        await this._createMap();
        this.loading = false;
        return true;
      } catch (err) {
        this.loading = false;
        console.warn("Canlı 3D harita yüklenemedi (Çevrimdışı ortam):", err);
        return false;
      }
    }

    resize() {
      if (!this.map) return;
      this.map.resize();
      requestAnimationFrame(() => {
        if (this.map) this.map.resize();
      });
    }

    _loadMapLibreAssets() {
      if (window.maplibregl && document.getElementById("maplibre-gl-css")) {
        return Promise.resolve();
      }

      const cssPromise = new Promise((resolve) => {
        if (document.getElementById("maplibre-gl-css")) {
          resolve();
          return;
        }
        const css = document.createElement("link");
        css.id = "maplibre-gl-css";
        css.rel = "stylesheet";
        css.href = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css";
        css.onload = () => resolve();
        css.onerror = () => resolve();
        document.head.appendChild(css);
      });

      const jsPromise = new Promise((resolve, reject) => {
        if (window.maplibregl) {
          resolve();
          return;
        }
        const script = document.createElement("script");
        script.src = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js";
        const timer = setTimeout(() => reject(new Error("Zaman aşımı")), 5500);
        script.onload = () => {
          clearTimeout(timer);
          resolve();
        };
        script.onerror = () => {
          clearTimeout(timer);
          reject(new Error("CDN erişilemedi"));
        };
        document.head.appendChild(script);
      });

      return Promise.all([cssPromise, jsPromise]);
    }

    _createMap() {
      return new Promise((resolve) => {
        const style = {
          version: 8,
          sources: {
            satellite: {
              type: "raster",
              tiles: [
                "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              ],
              tileSize: 256,
              maxzoom: 18,
              attribution: "Esri World Imagery"
            },
            streetsRef: {
              type: "raster",
              tiles: [
                "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}"
              ],
              tileSize: 256,
              maxzoom: 18
            },
            placesRef: {
              type: "raster",
              tiles: [
                "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"
              ],
              tileSize: 256,
              maxzoom: 18
            },
            terrainDem: {
              type: "raster-dem",
              tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
              encoding: "terrarium",
              tileSize: 256,
              maxzoom: 13,
              bounds: [25.0, 35.0, 45.5, 43.0],
              attribution: "Mapzen / AWS Terrain Tiles"
            }
          },
          layers: [
            {
              id: "solid-space-bg",
              type: "background",
              paint: { "background-color": "#06101f" }
            },
            {
              id: "sat-layer",
              type: "raster",
              source: "satellite",
              paint: { "raster-fade-duration": 150 }
            },
            {
              id: "streets-overlay",
              type: "raster",
              source: "streetsRef",
              paint: { "raster-opacity": 0.85 }
            },
            {
              id: "places-overlay",
              type: "raster",
              source: "placesRef",
              paint: { "raster-opacity": 0.92 }
            }
          ],
          sky: {
            "sky-color": "#0b1d36",
            "sky-horizon-blend": 0.45,
            "horizon-color": "#1c3f6e",
            "horizon-fog-blend": 0.5,
            "fog-color": "#081426",
            "fog-ground-blend": 0.35
          },
          terrain: {
            source: "terrainDem",
            exaggeration: 1.5
          }
        };

        this.map = new window.maplibregl.Map({
          container: this.container,
          style,
          center: [35.25, 39.0],
          zoom: 5.55,
          minZoom: 4.2,
          maxZoom: 18.4,
          pitch: 54,
          bearing: 0,
          maxPitch: 76,
          trackResize: true
        });

        this.map.addControl(new window.maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");

        if (window.ResizeObserver) {
          this.resizeObserver = new ResizeObserver(() => {
            if (this.map && !this.container.classList.contains("hidden")) {
              this.map.resize();
            }
          });
          this.resizeObserver.observe(this.container);
        }

        let resolved = false;
        const finishInit = () => {
          if (resolved) return;
          resolved = true;
          resolve();
        };
        setTimeout(finishInit, 1800);

        this.map.on("error", () => {
          // Geçici tile iptal veya çevrimdışı kesintilerde sessiz toparlanma
        });

        this.map.on("load", () => {
          this.mapLoaded = true;
          this.resize();
          this._setupVectorLayers();
          if (this.parcelRing) {
            this.setParcelPolygon(this.parcelRing);
          }
          finishInit();
        });

        this.map.on("mousemove", (e) => {
          if (this.callbacks.onHover) {
            this.callbacks.onHover(e.lngLat.lat, e.lngLat.lng);
          }
        });

        this.map.on("click", (e) => {
          if (this.drawingMode) {
            this.drawPoints.push([e.lngLat.lng, e.lngLat.lat]);
            this._refreshDrawLayer();
            this._emitDrawProgress();
            return;
          }
          if (this.callbacks.onClick) {
            this.callbacks.onClick(e.lngLat.lat, e.lngLat.lng);
          }
        });

        this.map.on("dblclick", (e) => {
          if (!this.drawingMode) return;
          e.preventDefault();
          if (this.drawPoints.length >= 3 && this.callbacks.onDrawFinishRequest) {
            this.callbacks.onDrawFinishRequest();
          }
        });

        this.resize();
      });
    }

    _setupVectorLayers() {
      const rawRings = this.outline.borders || [this.outline.anatolia, this.outline.thrace].filter(Boolean);
      const coords = rawRings
        .filter((r) => r && r.length >= 3)
        .map((ring) => [...ring.map(([lat, lon]) => [lon, lat]), [ring[0][1], ring[0][0]]]);

      if (coords.length) {
        this.map.addSource("tr-border", {
          type: "geojson",
          data: {
            type: "FeatureCollection",
            features: [{ type: "Feature", geometry: { type: "MultiLineString", coordinates: coords } }]
          }
        });
        this.map.addLayer({
          id: "tr-border-line",
          type: "line",
          source: "tr-border",
          paint: { "line-color": "#38bdf8", "line-width": 1.8, "line-opacity": 0.72 }
        });
      }

      // Arazi / Parsel Poligon Kaynağı
      this.map.addSource("parcel-source", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] }
      });

      this.map.addLayer({
        id: "parcel-fill",
        type: "fill",
        source: "parcel-source",
        filter: ["==", "$type", "Polygon"],
        paint: {
          "fill-color": "#10b981",
          "fill-opacity": 0.26
        }
      });

      this.map.addLayer({
        id: "parcel-outline",
        type: "line",
        source: "parcel-source",
        paint: {
          "line-color": "#34d399",
          "line-width": 3.0
        }
      });

      this.map.addLayer({
        id: "parcel-vertices",
        type: "circle",
        source: "parcel-source",
        filter: ["==", "$type", "Point"],
        paint: {
          "circle-radius": 5.5,
          "circle-color": "#fde047",
          "circle-stroke-color": "#06101f",
          "circle-stroke-width": 2
        }
      });

      // OpenFreeMap Gerçek OpenStreetMap 3D Binalar (zoom >= 13.5, ücretsiz/anahtarsız)
      try {
        this.map.addSource("openfreemap-buildings", {
          type: "vector",
          url: "https://tiles.openfreemap.org/planet",
          bounds: [25.0, 35.0, 45.5, 43.0],
          attribution: "© OpenStreetMap contributors · OpenFreeMap"
        });
        this.map.addLayer(
          {
            id: "osm-3d-buildings",
            source: "openfreemap-buildings",
            "source-layer": "building",
            type: "fill-extrusion",
            minzoom: 13.5,
            layout: {
              visibility: this.show3DBuildings ? "visible" : "none"
            },
            paint: {
              "fill-extrusion-color": [
                "interpolate",
                ["linear"],
                ["coalesce", ["get", "render_height"], 10],
                0, "#cbd5e1",
                25, "#94a3b8",
                65, "#7dd3fc"
              ],
              "fill-extrusion-height": [
                "interpolate",
                ["linear"],
                ["zoom"],
                13.5, 0,
                14.4, ["coalesce", ["get", "render_height"], 9]
              ],
              "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
              "fill-extrusion-opacity": 0.78
            }
          },
          "parcel-fill"
        );
      } catch (err) {
        console.warn("OpenFreeMap 3D bina katmanı eklenemedi:", err);
      }
    }

    setStreetLabelsVisible(visible) {
      this.showStreetLabels = visible;
      if (!this.map || !this.mapLoaded) return;
      const v = visible ? "visible" : "none";
      if (this.map.getLayer("streets-overlay")) this.map.setLayoutProperty("streets-overlay", "visibility", v);
      if (this.map.getLayer("places-overlay")) this.map.setLayoutProperty("places-overlay", "visibility", v);
    }

    set3DBuildingsVisible(visible) {
      this.show3DBuildings = Boolean(visible);
      if (!this.map || !this.mapLoaded) return;
      if (this.map.getLayer("osm-3d-buildings")) {
        this.map.setLayoutProperty("osm-3d-buildings", "visibility", this.show3DBuildings ? "visible" : "none");
      }
    }

    setParcelPolygon(ringLonLat) {
      this.parcelRing = ringLonLat;
      if (!this.map || !this.mapLoaded) return;
      const src = this.map.getSource("parcel-source");
      if (!src) return;
      if (!ringLonLat || ringLonLat.length < 3) {
        src.setData({ type: "FeatureCollection", features: [] });
        return;
      }
      const closed =
        ringLonLat[0][0] === ringLonLat[ringLonLat.length - 1][0] &&
        ringLonLat[0][1] === ringLonLat[ringLonLat.length - 1][1]
          ? ringLonLat
          : [...ringLonLat, ringLonLat[0]];

      const pointFeatures = closed.slice(0, -1).map((pt) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: pt }
      }));

      src.setData({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "Polygon", coordinates: [closed] }
          },
          ...pointFeatures
        ]
      });
    }

    _emitDrawProgress() {
      if (!this.callbacks.onDrawProgress) return;
      let liveStats = null;
      if (this.drawPoints.length >= 3 && window.SearchAndParcel) {
        liveStats = window.SearchAndParcel.computePolygonStats([...this.drawPoints, this.drawPoints[0]]);
      }
      this.callbacks.onDrawProgress(this.drawPoints.length, liveStats);
    }

    startDrawingParcel() {
      this.drawingMode = true;
      this.drawPoints = [];
      if (this.map) {
        this.map.getCanvas().style.cursor = "crosshair";
        this.map.doubleClickZoom?.disable();
      }
      this._refreshDrawLayer();
    }

    undoLastDrawPoint() {
      if (!this.drawingMode || !this.drawPoints.length) return;
      this.drawPoints.pop();
      this._refreshDrawLayer();
      this._emitDrawProgress();
    }

    cancelDrawingParcel() {
      this.drawingMode = false;
      this.drawPoints = [];
      if (this.map) {
        this.map.getCanvas().style.cursor = "";
        this.map.doubleClickZoom?.enable();
      }
      if (this.parcelRing) this.setParcelPolygon(this.parcelRing);
    }

    finishDrawingParcel() {
      this.drawingMode = false;
      if (this.map) {
        this.map.getCanvas().style.cursor = "";
        this.map.doubleClickZoom?.enable();
      }
      if (this.drawPoints.length < 3) {
        if (this.parcelRing) this.setParcelPolygon(this.parcelRing);
        return null;
      }
      const closed = [...this.drawPoints, this.drawPoints[0]];
      this.drawPoints = [];
      this.setParcelPolygon(closed);
      return closed;
    }

    _refreshDrawLayer() {
      if (!this.map || !this.mapLoaded) return;
      const src = this.map.getSource("parcel-source");
      if (!src) return;
      const feats = this.drawPoints.map((pt) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: pt }
      }));
      if (this.drawPoints.length >= 3) {
        feats.unshift({
          type: "Feature",
          geometry: { type: "Polygon", coordinates: [[...this.drawPoints, this.drawPoints[0]]] }
        });
      } else if (this.drawPoints.length === 2) {
        feats.unshift({
          type: "Feature",
          geometry: { type: "LineString", coordinates: this.drawPoints }
        });
      }
      src.setData({ type: "FeatureCollection", features: feats });
    }

    flyTo(lat, lon, zoom = 15.8) {
      if (!this.map) return;
      // Bina/sokak yakınlaşmasında aşırı abartılı DEM bina çatısını kaydırmasın diye yakın zoomda exaggeration yumuşatılır
      if (this.mapLoaded && this.map.getTerrain()) {
        this.map.setTerrain({ source: "terrainDem", exaggeration: zoom >= 14 ? 1.15 : 1.5 });
      }
      this.map.flyTo({
        center: [lon, lat],
        zoom,
        pitch: zoom >= 15 ? 52 : 56,
        duration: 1450
      });
    }

    setMarkers(m1, m2) {
      if (!this.map || !window.maplibregl) return;
      if (this.marker1) this.marker1.remove();
      if (this.marker2) this.marker2.remove();
      if (m1) {
        this.marker1 = new window.maplibregl.Marker({ color: "#38bdf8" })
          .setLngLat([m1.lon, m1.lat])
          .addTo(this.map);
      }
      if (m2) {
        this.marker2 = new window.maplibregl.Marker({ color: "#f59e0b" })
          .setLngLat([m2.lon, m2.lat])
          .addTo(this.map);
      }
    }

    _removeRadarLayer() {
      if (!this.map) return;
      if (this.map.getLayer("rain-radar-layer")) this.map.removeLayer("rain-radar-layer");
      if (this.map.getSource("rain-radar-src")) this.map.removeSource("rain-radar-src");
    }

    _applyRadarFrame(idx) {
      if (!this.map || !this.mapLoaded || !this.radar.frames.length) return;
      const n = this.radar.frames.length;
      this.radar.idx = ((idx % n) + n) % n;
      const frame = this.radar.frames[this.radar.idx];
      const tileUrl = `${this.radar.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`;

      this._removeRadarLayer();
      this.map.addSource("rain-radar-src", {
        type: "raster",
        tiles: [tileUrl],
        tileSize: 256,
        maxzoom: 7,
        attribution: "RainViewer"
      });
      const beforeId = this.map.getLayer("streets-overlay") ? "streets-overlay" : undefined;
      this.map.addLayer(
        {
          id: "rain-radar-layer",
          type: "raster",
          source: "rain-radar-src",
          paint: { "raster-opacity": 0.68, "raster-fade-duration": 0 }
        },
        beforeId
      );

      if (this.radar.onStatus) {
        const dt = new Date(frame.time * 1000);
        const timeStr = dt.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
        this.radar.onStatus({
          active: true,
          playing: this.radar.playing,
          label: `${timeStr} (${frame.kind === "nowcast" ? "Tahmin" : "Radar"})`
        });
      }
    }

    toggleRainRadarPlay() {
      if (!this.radar.active || !this.radar.frames.length) return false;
      this.radar.playing = !this.radar.playing;
      if (this.radar.timer) {
        clearInterval(this.radar.timer);
        this.radar.timer = null;
      }
      if (this.radar.playing) {
        this.radar.timer = setInterval(() => this._applyRadarFrame(this.radar.idx + 1), 850);
      }
      this._applyRadarFrame(this.radar.idx);
      return this.radar.playing;
    }

    async setRainRadarEnabled(on, onStatus = null) {
      this.radar.onStatus = onStatus || this.radar.onStatus;
      if (this.radar.timer) {
        clearInterval(this.radar.timer);
        this.radar.timer = null;
      }
      if (!on) {
        this.radar.active = false;
        this.radar.playing = false;
        this._removeRadarLayer();
        if (this.radar.onStatus) this.radar.onStatus({ active: false, playing: false, label: "" });
        return true;
      }

      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 4000);
        const res = await fetch("https://api.rainviewer.com/public/weather-maps.json", { signal: ctrl.signal });
        clearTimeout(t);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const past = (data.radar?.past || []).slice(-6).map((f) => ({ ...f, kind: "past" }));
        const nowcast = (data.radar?.nowcast || []).slice(0, 3).map((f) => ({ ...f, kind: "nowcast" }));
        const frames = [...past, ...nowcast];
        if (!frames.length) throw new Error("Radar karesi yok");

        this.radar.host = data.host || "https://tilecache.rainviewer.com";
        this.radar.frames = frames;
        this.radar.active = true;
        this.radar.playing = true;
        this._applyRadarFrame(Math.max(0, past.length - 1));
        this.radar.timer = setInterval(() => this._applyRadarFrame(this.radar.idx + 1), 850);
        return true;
      } catch (err) {
        this.radar.active = false;
        this.radar.playing = false;
        this._removeRadarLayer();
        if (this.radar.onStatus) this.radar.onStatus({ active: false, playing: false, label: "" });
        return false;
      }
    }
  }

  window.LiveTerrainMap = LiveTerrainMap;
})();
