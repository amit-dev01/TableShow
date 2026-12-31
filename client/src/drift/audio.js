// Layered Web Audio engine for Nightline Drift (Prompt 46).
// Starts cleanly after first user gesture; includes RPM engine harmonics, filtered drift screech,
// rain noise ambience, boost burst, and pitch-varied crash impacts.

export class DriftAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engineGain = null;
    this.engineOsc1 = null;
    this.engineOsc2 = null;
    this.engineFilter = null;
    this.screechGain = null;
    this.screechFilter = null;
    this.rainGain = null;
    this.windGain = null;
    this.started = false;
    this.muted = false;
    this.lastHitAt = 0;
    this.lastBoost = 0;
  }

  start() {
    if (this.started || typeof window === 'undefined') return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.42;
    master.connect(ctx.destination);
    this.master = master;

    // 1. Engine loop: dual detuned saw/triangle through lowpass filter modulated by speed & boost.
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 340;
    engFilter.Q.value = 2.0;

    const engGain = ctx.createGain();
    engGain.gain.value = 0.0;
    engFilter.connect(engGain);
    engGain.connect(master);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 62;
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 124;
    osc1.connect(engFilter);
    osc2.connect(engFilter);
    osc1.start();
    osc2.start();

    this.engineFilter = engFilter;
    this.engineGain = engGain;
    this.engineOsc1 = osc1;
    this.engineOsc2 = osc2;

    // Shared white noise buffer for rain, screech, and crash bursts.
    const len = ctx.sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = noiseBuf;

    // 2. Rain ambience loop (soft bandpass noise).
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = noiseBuf;
    rainSrc.loop = true;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 1850;
    rainFilter.Q.value = 0.45;
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.0;
    rainSrc.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(master);
    rainSrc.start();
    this.rainGain = rainGain;

    // 2b. Wind / snow ambience loop (low-passed noise, rises in storms and snow).
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    windSrc.playbackRate.value = 0.7;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.7;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.0;
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    windSrc.start();
    this.windGain = windGain;

    // 3. Tyre drift screech loop.
    const scrSrc = ctx.createBufferSource();
    scrSrc.buffer = noiseBuf;
    scrSrc.loop = true;
    const scrFilter = ctx.createBiquadFilter();
    scrFilter.type = 'bandpass';
    scrFilter.frequency.value = 1350;
    scrFilter.Q.value = 7.5;
    const scrGain = ctx.createGain();
    scrGain.gain.value = 0.0;
    scrSrc.connect(scrFilter);
    scrFilter.connect(scrGain);
    scrGain.connect(master);
    scrSrc.start();
    this.screechFilter = scrFilter;
    this.screechGain = scrGain;

    this.started = true;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.05);
    }
  }

  playImpact(strength = 0.5) {
    if (!this.started || this.muted || !this.ctx || !this.noiseBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const pitchVar = 0.95 + Math.random() * 0.10; // ±5% pitch variation (Prompt 43/46)

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = pitchVar;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(620 * pitchVar, now);
    filter.frequency.exponentialRampToValueAtTime(110, now + 0.28);

    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.6, 0.22 + strength * 0.45), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 0.36);

    // Subtle bass thump
    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(105 * pitchVar, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.32 * strength, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    thump.connect(tg);
    tg.connect(this.master);
    thump.start(now);
    thump.stop(now + 0.22);
  }

  playBoost() {
    if (!this.started || this.muted || !this.ctx || !this.noiseBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(2200, now + 0.25);
    filter.frequency.exponentialRampToValueAtTime(520, now + 0.8);
    filter.Q.value = 1.6;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.85);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 0.9);
  }

  // Prompt 29: rolling thunder one-shot, delayed to match the lightning distance.
  playThunder(delay = 0.4, strength = 0.8) {
    if (!this.started || this.muted || !this.ctx || !this.noiseBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + Math.max(0, delay);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.55 + Math.random() * 0.2;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(260, now);
    filter.frequency.exponentialRampToValueAtTime(70, now + 1.8);
    filter.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.34 * strength, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.4);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 2.5);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(46, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 1.4);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.22 * strength, now + 0.2);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
    sub.connect(sg);
    sg.connect(this.master);
    sub.start(now);
    sub.stop(now + 1.9);
  }

  update(heroCar, rainOn, enabled, env = {}) {
    if (!this.started || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.ctx.state === 'suspended' && enabled) {
      this.ctx.resume().catch(() => {});
    }
    this.setMuted(!enabled);
    if (!enabled) return;

    const speed = heroCar ? Math.min(60, heroCar.sp || 0) : 0;
    const speedNorm = speed / 48;
    const rpm = heroCar && typeof heroCar.rpm === 'number' ? heroCar.rpm : (0.16 + speedNorm * 0.8);
    const gear = heroCar && typeof heroCar.gr === 'number' ? Math.max(1, heroCar.gr) : 1;
    const boosting = heroCar && (heroCar.bt || 0) > 0;
    const slipAbs = heroCar ? Math.abs(heroCar.sl || 0) : 0;
    const drifting = heroCar && (!!heroCar.dr || (slipAbs > 0.19 && speed > 10));
    const kerb = heroCar && heroCar.sf === 2 && speed > 6;

    // Engine RPM harmonics tied directly to real 5-gear RPM + subtle kerb resonance.
    const baseHz = 54 + rpm * 126 + gear * 5.5 + (boosting ? 26 : 0) + (kerb ? Math.sin(now * 62) * 4 : 0);
    this.engineOsc1.frequency.setTargetAtTime(baseHz, now, 0.045);
    this.engineOsc2.frequency.setTargetAtTime(baseHz * 1.985, now, 0.045);
    this.engineFilter.frequency.setTargetAtTime(280 + rpm * 980 + (boosting ? 560 : 0), now, 0.06);
    this.engineGain.gain.setTargetAtTime(0.055 + rpm * 0.135 + (boosting ? 0.04 : 0), now, 0.06);

    // Prompt 46: layered ambience — rain, storm, snow-muted rain and wind bed.
    const storm = env.storm || 0;
    const snow = !!env.snow;
    const rainLevel = rainOn && !snow ? 0.07 + storm * 0.10 : 0.0;
    this.rainGain.gain.setTargetAtTime(rainLevel, now, 0.2);
    if (this.windGain) {
      const windLevel = rainOn ? (snow ? 0.075 + storm * 0.03 : 0.018 + storm * 0.045) : 0.0;
      this.windGain.gain.setTargetAtTime(windLevel, now, 0.25);
    }

    // Drift tyre screech modulated by real slip angle.
    const screechAmt = drifting && speed > 9 ? Math.min(1, Math.max(0.25, (slipAbs - 0.10) * 2.2)) : 0;
    this.screechGain.gain.setTargetAtTime(screechAmt * (0.065 + speedNorm * 0.09), now, 0.05);
    this.screechFilter.frequency.setTargetAtTime(1160 + rpm * 460 + screechAmt * 220, now, 0.08);

    // Trigger one-shot boost / hit effects cleanly.
    if (heroCar) {
      if ((heroCar.bt || 0) > 0.15 && this.lastBoost <= 0.15) this.playBoost();
      this.lastBoost = heroCar.bt || 0;
      if (heroCar.ha && heroCar.ha !== this.lastHitAt) {
        if (this.lastHitAt > 0) this.playImpact(heroCar.hs || 0.45);
        this.lastHitAt = heroCar.ha;
      }
    }
  }

  dispose() {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.started = false;
  }
}
