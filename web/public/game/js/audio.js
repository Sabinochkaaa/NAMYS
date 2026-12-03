/* Синтезированные звуки (Web Audio) — без внешних файлов */
(function (g) {
  'use strict';

  var Sfx = {
    enabled: (localStorage.getItem('nk_sound') || 'on') === 'on',
    ctx: null, master: null, _nb: null,

    ac: function () {
      if (!this.enabled) return null;
      if (!this.ctx) {
        var AC = g.AudioContext || g.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.7;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    },
    setEnabled: function (v) {
      this.enabled = !!v;
      localStorage.setItem('nk_sound', v ? 'on' : 'off');
    },
    noiseBuf: function () {
      if (!this._nb) {
        var c = this.ctx, b = c.createBuffer(1, c.sampleRate, c.sampleRate), d = b.getChannelData(0);
        for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        this._nb = b;
      }
      return this._nb;
    },
    tone: function (o) {
      var c = this.ac(); if (!c) return;
      var d = o.d || 0.2, t = c.currentTime + (o.delay || 0);
      var os = c.createOscillator(), gn = c.createGain();
      os.type = o.type || 'sine';
      os.frequency.setValueAtTime(o.f || 440, t);
      if (o.f2) os.frequency.exponentialRampToValueAtTime(o.f2, t + d);
      gn.gain.setValueAtTime(0.0001, t);
      gn.gain.exponentialRampToValueAtTime(o.g || 0.3, t + 0.008);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + d);
      os.connect(gn); gn.connect(this.master);
      os.start(t); os.stop(t + d + 0.05);
    },
    noise: function (o) {
      var c = this.ac(); if (!c) return;
      var d = o.d || 0.2, t = c.currentTime + (o.delay || 0);
      var s = c.createBufferSource(), f = c.createBiquadFilter(), gn = c.createGain();
      s.buffer = this.noiseBuf();
      f.type = o.type || 'bandpass';
      f.frequency.setValueAtTime(o.f || 1000, t);
      if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, t + d);
      f.Q.value = o.q || 1;
      gn.gain.setValueAtTime(0.0001, t);
      gn.gain.exponentialRampToValueAtTime(o.g || 0.4, t + 0.005);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + d);
      s.connect(f); f.connect(gn); gn.connect(this.master);
      s.start(t, Math.random() * 0.5); s.stop(t + d + 0.05);
    },

    // ---- звуки инструментов ----
    slap: function () {
      this.noise({ d: 0.12, f: 1800, q: 0.7, g: 0.9 });
      this.noise({ d: 0.45, f: 5000, q: 0.8, g: 0.15, delay: 0.05 });
    },
    cash: function () {
      this.tone({ f: 1318, d: 0.09, type: 'square', g: 0.06, delay: 0.05 });
      this.tone({ f: 1760, d: 0.3, type: 'square', g: 0.06, delay: 0.13 });
    },
    snip: function () {
      this.noise({ d: 0.05, f: 6500, q: 4, g: 0.6 });
      this.tone({ f: 2400, f2: 1800, d: 0.04, type: 'triangle', g: 0.08 });
    },
    bonk: function () {
      this.tone({ f: 260, f2: 70, d: 0.28, g: 0.7 });
      this.noise({ d: 0.06, f: 900, q: 1, g: 0.6 });
      this.tone({ f: 180, f2: 620, d: 0.5, type: 'triangle', g: 0.18, delay: 0.12 });
    },
    splat: function (vol) {
      var k = vol || 1;
      this.noise({ d: 0.28, type: 'lowpass', f: 1400, f2: 180, g: 0.9 * k });
      this.tone({ f: 140, f2: 40, d: 0.18, g: 0.35 * k });
    },
    knock: function () {
      this.noise({ d: 0.12, f: 420, q: 5, g: 1 });
      this.tone({ f: 160, f2: 110, d: 0.12, g: 0.5 });
    },
    ding: function () {
      this.tone({ f: 880, d: 0.7, g: 0.18, delay: 0.12 });
      this.tone({ f: 1320, d: 0.6, g: 0.1, delay: 0.12 });
    },
    clank: function () {
      [920, 1370, 2110].forEach(function (f, i) {
        Sfx.tone({ f: f, d: 0.35, type: 'square', g: 0.05, delay: i * 0.01 });
      });
      this.noise({ d: 0.1, type: 'highpass', f: 3000, g: 0.4 });
    },
    whoosh: function () {
      this.noise({ d: 0.38, f: 350, f2: 2600, q: 1.5, g: 0.45 });
    },
    paper: function () {
      this.noise({ d: 0.09, f: 3200, q: 0.8, g: 0.7 });
      this.noise({ d: 0.2, f: 6000, q: 0.5, g: 0.15, delay: 0.05 });
    },
    pop: function () {
      this.tone({ f: 600, f2: 1100, d: 0.07, g: 0.12 });
    },
    click: function () {
      this.tone({ f: 720, d: 0.05, type: 'triangle', g: 0.12 });
    }
  };

  g.Sfx = Sfx;
})(window);
