/**
 * TÜR-3D İKLİM AI — Mistral Timestral-5M Arka Plan Web Worker'ı
 * 3D harita 60 FPS akıcılığını hiç kesmeden arka planda gerçek Timestral-5M
 * 21-kantilli olasılıksal zaman serisi çıkarımını çalıştırır.
 */
/* global importScripts, self */
importScripts("timestral_engine.js");

self.onmessage = async function (e) {
  const { id, baseUrl, variateSeries, predictionLength } = e.data;
  try {
    await self.TimestralEngine.loadTimestralModel(baseUrl || "../");
    const t0 = performance.now();
    const res = await self.TimestralEngine.forecastMultivariate(variateSeries, predictionLength);
    const elapsedMs = Math.round(performance.now() - t0);
    self.postMessage(
      {
        id,
        ok: true,
        modelId: res.modelId,
        quantileLevels: res.quantileLevels,
        quantiles: res.quantiles,
        R: res.R,
        H: res.H,
        Q: res.Q,
        elapsedMs
      },
      [res.quantiles.buffer]
    );
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
