/**
 * TÜR-3D İKLİM AI — Canlı 3D Uydu & Arazi Modülü (MapLibre GL JS + AWS Open Terrain)
 * İnternet bağlantısı varken dinamik olarak yüklenir; internet yoksa sorunsuzca
 * yerleşik WebGL 3D Kabartma Moduna geri döner.
 */
(function () {
  class LiveTerrainMap {
    constructor(containerId, outline, callbacks) {
      this.container = document.getElementById(containerId);
      this.outline = outline;
      this.callbacks = callbacks || {};
      this.map = null;
      this.loading = false;
      this.marker1 = null;
      this.marker2 = null;
    }

    async activate() {
      if (this.map) {
        this.map.resize();
        return true;
      }
      if (this.loading) return false;
      this.loading = true;

      try {
        await this._loadMapLibreAssets();
        this._createMap();
        this.loading = false;
        return true;
      } catch (err) {
        this.loading = false;
        console.warn("Canlı 3D harita yüklenemedi (Çevrimdışı ortam):", err);
        return false;
      }
    }

    _loadMapLibreAssets() {
      return new Promise((resolve, reject) => {
        if (window.maplibregl) {
          resolve();
          return;
        }
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css";
        document.head.appendChild(css);

        const script = document.createElement("script");
        script.src = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js";
        const timer = setTimeout(() => reject(new Error("Zaman aşımı")), 4500);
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
    }

    _createMap() {
      const style = {
        version: 8,
        sources: {
          satellite: {
            type: "raster",
            tiles: [
              "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            ],
            tileSize: 256,
            attribution: "Esri World Imagery"
          },
          terrainDem: {
            type: "raster-dem",
            tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
            encoding: "terrarium",
            tileSize: 256,
            maxzoom: 13
          }
        },
        layers: [
          {
            id: "sat-layer",
            type: "raster",
            source: "satellite"
          }
        ],
        terrain: {
          source: "terrainDem",
          exaggeration: 1.75
        }
      };

      this.map = new window.maplibregl.Map({
        container: this.container,
        style,
        center: [35.25, 39.0],
        zoom: 5.5,
        pitch: 56,
        bearing: 0,
        maxPitch: 78
      });

      this.map.addControl(new window.maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");

      this.map.on("load", () => {
        // Türkiye sınır çizgisi katmanı ekle
        const toLngLat = (ring) => [...ring.map(([lat, lon]) => [lon, lat]), [ring[0][1], ring[0][0]]];
        this.map.addSource("tr-border", {
          type: "geojson",
          data: {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                geometry: {
                  type: "MultiLineString",
                  coordinates: [toLngLat(this.outline.anatolia), toLngLat(this.outline.thrace)]
                }
              }
            ]
          }
        });
        this.map.addLayer({
          id: "tr-border-line",
          type: "line",
          source: "tr-border",
          paint: {
            "line-color": "#38bdf8",
            "line-width": 2.2,
            "line-opacity": 0.85
          }
        });
      });

      this.map.on("mousemove", (e) => {
        if (this.callbacks.onHover) {
          this.callbacks.onHover(e.lngLat.lat, e.lngLat.lng);
        }
      });

      this.map.on("click", (e) => {
        if (this.callbacks.onClick) {
          this.callbacks.onClick(e.lngLat.lat, e.lngLat.lng);
        }
      });
    }

    flyTo(lat, lon) {
      if (!this.map) return;
      this.map.flyTo({ center: [lon, lat], zoom: 8.5, pitch: 60, duration: 1400 });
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
  }

  window.LiveTerrainMap = LiveTerrainMap;
})();
