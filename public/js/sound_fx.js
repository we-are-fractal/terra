/**
 * TÜR·3D İKLİM AI — Sıfır-Varlık Prosedürel Web Audio Ortam Sesi Motoru
 * Harici ses dosyası indirmez (%100 çevrimdışı PWA uyumlu), varsayılan sessizdir.
 * - Yağmur: Pembe gürültü + bant geçiren filtre + gök gürültüsü şimşek vuruşu
 * - Deprem: Alçak geçiren sismik sub-bass uğultusu (35–95 Hz)
 * - Orman Yangını: İnce yüksek-frekanslı çıtırtı ve sıcak rüzgar uğultusu
 */
(function () {
  class ProceduralSoundEngine {
    constructor() {
      this.ctx = null;
      this.enabled = false;
      this.initialized = false;
      this.masterGain = null;
      this.rainGain = null;
      this.rainFilter = null;
      this.quakeGain = null;
      this.quakeOsc = null;
      this.fireGain = null;
      this.noiseBuffer = null;
      this.crackleBuffer = null;
    }

    isEnabled() {
      return this.enabled;
    }

    _ensureContext() {
      if (this.initialized) return Boolean(this.ctx);
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        const master = ctx.createGain();
        master.gain.value = 0.0;
        master.connect(ctx.destination);
        this.masterGain = master;

        // 3 saniyelik pürüzsüz pembe gürültü tamponu
        const sampleRate = ctx.sampleRate;
        const length = sampleRate * 3;
        const pinkBuf = ctx.createBuffer(1, length, sampleRate);
        const data = pinkBuf.getChannelData(0);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
          b6 = white * 0.115926;
        }
        this.noiseBuffer = pinkBuf;

        // 2.5 saniyelik yangın çıtırtı tamponu (seyrek impuls + düşük alev hışırtısı)
        const cLen = Math.floor(sampleRate * 2.5);
        const crackBuf = ctx.createBuffer(1, cLen, sampleRate);
        const cData = crackBuf.getChannelData(0);
        for (let i = 0; i < cLen; i++) {
          const r = Math.random();
          let v = (Math.random() * 2 - 1) * 0.04;
          if (r > 0.9965) v += (Math.random() * 2 - 1) * 0.72;
          else if (r > 0.991) v += (Math.random() * 2 - 1) * 0.25;
          cData[i] = v;
        }
        this.crackleBuffer = crackBuf;

        // 1) Yağmur kanalı
        const rainSrc = ctx.createBufferSource();
        rainSrc.buffer = pinkBuf;
        rainSrc.loop = true;
        const rainFilter = ctx.createBiquadFilter();
        rainFilter.type = "bandpass";
        rainFilter.frequency.value = 1150;
        rainFilter.Q.value = 0.65;
        const rainGain = ctx.createGain();
        rainGain.gain.value = 0.0;
        rainSrc.connect(rainFilter);
        rainFilter.connect(rainGain);
        rainGain.connect(master);
        rainSrc.start();
        this.rainFilter = rainFilter;
        this.rainGain = rainGain;

        // 2) Deprem sismik sub-bass kanalı
        const quakeSrc = ctx.createBufferSource();
        quakeSrc.buffer = pinkBuf;
        quakeSrc.loop = true;
        const quakeLP = ctx.createBiquadFilter();
        quakeLP.type = "lowpass";
        quakeLP.frequency.value = 78;
        quakeLP.Q.value = 2.2;
        const quakeGain = ctx.createGain();
        quakeGain.gain.value = 0.0;
        quakeSrc.connect(quakeLP);
        quakeLP.connect(quakeGain);
        quakeGain.connect(master);
        quakeSrc.start();

        const quakeOsc = ctx.createOscillator();
        quakeOsc.type = "sine";
        quakeOsc.frequency.value = 41;
        const oscGain = ctx.createGain();
        oscGain.gain.value = 0.28;
        quakeOsc.connect(oscGain);
        oscGain.connect(quakeGain);
        quakeOsc.start();
        this.quakeGain = quakeGain;
        this.quakeOsc = quakeOsc;

        // 3) Orman yangını çıtırtı kanalı
        const fireSrc = ctx.createBufferSource();
        fireSrc.buffer = crackBuf;
        fireSrc.loop = true;
        const fireBP = ctx.createBiquadFilter();
        fireBP.type = "bandpass";
        fireBP.frequency.value = 2400;
        fireBP.Q.value = 0.85;
        const fireGain = ctx.createGain();
        fireGain.gain.value = 0.0;
        fireSrc.connect(fireBP);
        fireBP.connect(fireGain);
        fireGain.connect(master);
        fireSrc.start();
        this.fireGain = fireGain;

        this.initialized = true;
        return true;
      } catch (err) {
        console.warn("Web Audio başlatılamadı:", err);
        return false;
      }
    }

    setEnabled(on) {
      this.enabled = Boolean(on);
      if (this.enabled) {
        if (!this._ensureContext()) {
          this.enabled = false;
          return false;
        }
        if (this.ctx.state === "suspended") {
          this.ctx.resume().catch(() => {});
        }
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.42, now, 0.12);
      } else if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.0, now, 0.10);
      }
      return this.enabled;
    }

    update(levels = {}) {
      if (!this.enabled || !this.ctx || !this.initialized) return;
      const now = this.ctx.currentTime;

      const rain = Math.max(0, Math.min(1, Number(levels.rainIntensity) || 0));
      const quake = Math.max(0, Math.min(1, Number(levels.quakeLevel) || 0));
      const fire = Math.max(0, Math.min(1, Number(levels.fireLevel) || 0));

      this.rainGain.gain.setTargetAtTime(rain * 0.45, now, 0.16);
      this.rainFilter.frequency.setTargetAtTime(750 + rain * 1250, now, 0.2);

      this.quakeGain.gain.setTargetAtTime(quake * 0.72, now, 0.12);
      this.quakeOsc.frequency.setTargetAtTime(36 + quake * 18, now, 0.15);

      this.fireGain.gain.setTargetAtTime(fire * 0.36, now, 0.18);
    }

    triggerThunder() {
      if (!this.enabled || !this.ctx || !this.noiseBuffer) return;
      try {
        const ctx = this.ctx;
        const now = ctx.currentTime;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.loop = true;

        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(420, now);
        lp.frequency.exponentialRampToValueAtTime(52, now + 2.2);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.68, now + 0.06);
        g.gain.exponentialRampToValueAtTime(0.001, now + 2.4);

        src.connect(lp);
        lp.connect(g);
        g.connect(this.masterGain);
        src.start(now);
        src.stop(now + 2.5);
      } catch (_) {}
    }

    triggerQuakePulse(mag = 7.0) {
      if (!this.enabled || !this.ctx || !this.noiseBuffer) return;
      try {
        const ctx = this.ctx;
        const now = ctx.currentTime;
        const strength = Math.max(0.25, Math.min(0.95, (mag - 4.0) / 4.2));
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.loop = true;

        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(110, now);
        lp.frequency.exponentialRampToValueAtTime(38, now + 1.8);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(strength * 0.75, now + 0.12);
        g.gain.exponentialRampToValueAtTime(0.001, now + 2.2);

        src.connect(lp);
        lp.connect(g);
        g.connect(this.masterGain);
        src.start(now);
        src.stop(now + 2.3);
      } catch (_) {}
    }
  }

  window.SoundFX = new ProceduralSoundEngine();
})();
