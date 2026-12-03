/* Игровая сцена: кабинет, камера (зум/панорама), инструменты, частицы */
(function (g) {
  'use strict';

  var K = g.CharacterKit, rr = K.rr, fs = K.fs, OUT = K.OUT, TAU = Math.PI * 2;
  var FLOOR = 640;
  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[Math.random() * arr.length | 0]; }
  function ease(t) { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }

  function Game(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.char = null;
    this.effects = []; this.parts = []; this.wallStains = [];
    this.cam = { x: 500, y: 380, z: 1 };
    this.shake = 0;
    this.tool = 'money';
    this.hits = 0;
    this.onHit = null;
    this.jail = null; this.stamp = null;
    this.running = false;
    this.ptrs = new Map();
    this.pinch = null;
    this.throwToggle = false;
    this.time = 0;
    this.W = 1; this.H = 1; this.dpr = 1;
    this._loop = this._loop.bind(this);
    this._bindInput();
    var self = this;
    if (g.ResizeObserver) new ResizeObserver(function () { self.resize(); }).observe(canvas);
    g.addEventListener('resize', function () { self.resize(); });
  }

  Game.prototype.start = function (gender, face) {
    this.char = new K.Character(gender);
    this.char.face = face;
    this.effects = []; this.parts = []; this.wallStains = [];
    this.jail = null; this.stamp = null;
    this.hits = 0;
    this.cam = { x: 500, y: 380, z: 1 };
    this.resize();
    if (!this.running) { this.running = true; this._last = performance.now(); requestAnimationFrame(this._loop); }
  };
  Game.prototype.stop = function () { this.running = false; };

  Game.prototype.resize = function () {
    var r = this.cv.getBoundingClientRect();
    this.dpr = Math.min(2, g.devicePixelRatio || 1);
    this.W = Math.max(1, r.width); this.H = Math.max(1, r.height);
    this.cv.width = Math.round(this.W * this.dpr);
    this.cv.height = Math.round(this.H * this.dpr);
    this._clampCam();
  };
  Game.prototype.baseScale = function () { return Math.min(this.W / (this.W < this.H ? 400 : 560), this.H / 780); };
  Game.prototype.scale = function () { return this.baseScale() * this.cam.z; };
  Game.prototype.toWorld = function (px, py) {
    var S = this.scale();
    return { x: (px - this.W / 2) / S + this.cam.x, y: (py - this.H / 2) / S + this.cam.y };
  };
  Game.prototype._clampCam = function () {
    var c = this.cam;
    if (c.z <= 1.001) { c.z = 1; c.x = 500; c.y = 380; return; }
    var S = this.scale(), hw = this.W / 2 / S, hh = this.H / 2 / S;
    var minX = -150, maxX = 1150, minY = -60, maxY = 760;
    c.x = (maxX - minX) <= hw * 2 ? 500 : clamp(c.x, minX + hw, maxX - hw);
    c.y = (maxY - minY) <= hh * 2 ? 380 : clamp(c.y, minY + hh, maxY - hh);
  };
  Game.prototype.zoomAt = function (px, py, z) {
    var before = this.toWorld(px, py);
    this.cam.z = clamp(z, 1, 4);
    var S = this.scale();
    this.cam.x = before.x - (px - this.W / 2) / S;
    this.cam.y = before.y - (py - this.H / 2) / S;
    this._clampCam();
  };
  Game.prototype.zoomBy = function (k) { this.zoomAt(this.W / 2, this.H / 2, this.cam.z * k); };
  Game.prototype.resetZoom = function () { this.cam.z = 1; this._clampCam(); };

  Game.prototype._bindInput = function () {
    var self = this, cv = this.cv;
    function pos(e) { var r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    cv.addEventListener('pointerdown', function (e) {
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      var p = pos(e);
      self.ptrs.set(e.pointerId, { x: p.x, y: p.y, sx: p.x, sy: p.y, moved: false });
      if (self.ptrs.size === 2) {
        var a = Array.from(self.ptrs.values());
        self.pinch = { d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1, z: self.cam.z,
          mx: (a[0].x + a[1].x) / 2, my: (a[0].y + a[1].y) / 2 };
        a.forEach(function (q) { q.moved = true; });
      }
    });
    cv.addEventListener('pointermove', function (e) {
      var q = self.ptrs.get(e.pointerId);
      if (!q) return;
      var p = pos(e), dx = p.x - q.x, dy = p.y - q.y;
      q.x = p.x; q.y = p.y;
      if (self.ptrs.size >= 2 && self.pinch) {
        var a = Array.from(self.ptrs.values());
        var d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
        var mx = (a[0].x + a[1].x) / 2, my = (a[0].y + a[1].y) / 2;
        self.zoomAt(mx, my, self.pinch.z * d / self.pinch.d);
        if (self.cam.z > 1) {
          var S = self.scale();
          self.cam.x -= (mx - self.pinch.mx) / S; self.cam.y -= (my - self.pinch.my) / S;
          self._clampCam();
        }
        self.pinch.mx = mx; self.pinch.my = my;
        return;
      }
      if (!q.moved && Math.hypot(p.x - q.sx, p.y - q.sy) > 10) q.moved = true;
      if (q.moved && self.cam.z > 1) {
        var S2 = self.scale();
        self.cam.x -= dx / S2; self.cam.y -= dy / S2;
        self._clampCam();
      }
    });
    function up(e) {
      var q = self.ptrs.get(e.pointerId);
      if (!q) return;
      var single = self.ptrs.size === 1 && !self.pinch;
      self.ptrs.delete(e.pointerId);
      if (single && !q.moved && e.type === 'pointerup') {
        var w = self.toWorld(q.x, q.y);
        self.useTool(self.tool, w.x, w.y);
      }
      if (self.ptrs.size === 0) self.pinch = null;
    }
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      var p = pos(e);
      self.zoomAt(p.x, p.y, self.cam.z * Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
  };

  Game.prototype.registerHit = function (tool) {
    this.hits++;
    if (this.onHit) this.onHit(tool, this.hits);
  };

  Game.prototype.spawn = function (p) {
    this.parts.push(Object.assign({ t: 0, life: 2, rot: 0, vr: 0, g: 900, vx: 0, vy: 0 }, p));
    if (this.parts.length > 450) this.parts.splice(0, this.parts.length - 450);
  };
  Game.prototype.burstBills = function (x, y, n, dir) {
    for (var i = 0; i < n; i++) {
      this.spawn({ type: 'bill', x: x + rnd(-20, 20), y: y + rnd(-20, 20), vx: rnd(-280, 280) + dir * 90, vy: rnd(-560, -180),
        rot: rnd(0, 6), vr: rnd(-9, 9), life: rnd(2.6, 4), g: 430, drag: 1.6, ph: rnd(0, 6), catchable: true });
    }
  };
  Game.prototype.burstStars = function (x, y, n) {
    for (var i = 0; i < n; i++) {
      var a = rnd(0, TAU), v = rnd(200, 520);
      this.spawn({ type: 'star', x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 150, rot: rnd(0, 6), vr: rnd(-8, 8), life: rnd(0.6, 1.1), g: 500, r: rnd(8, 15) });
    }
  };
  Game.prototype.burstJuice = function (x, y, type, n) {
    for (var i = 0; i < n; i++) {
      var a = rnd(0, TAU), v = rnd(120, 420);
      this.spawn({ type: 'juice', x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, life: rnd(0.5, 1), g: 1100,
        r: rnd(3, 7), color: type === 'tomato' ? pick(['#e8261b', '#ff4b33', '#c9150c']) : pick(['#fffdf0', '#ffc21f', '#ffe68a']) });
    }
  };
  Game.prototype.textPop = function (x, y, text, color) {
    this.spawn({ type: 'txt', x: x, y: y, vy: -60, g: 0, life: 0.9, text: text, color: color || '#ffe23f', rot: rnd(-0.2, 0.2) });
  };

  // ---------------- ИНСТРУМЕНТЫ ----------------
  Game.prototype.useTool = function (id, wx, wy) {
    var c = this.char;
    if (!c) return;
    if (this.effects.length > 24) return;
    var dir = wx < c.x ? 1 : -1;
    var fx = null;
    switch (id) {
      case 'money': fx = this._fxMoney(dir); break;
      case 'scissors': fx = this._fxScissors(wx, wy, dir); break;
      case 'bat': fx = this._fxBat(dir); break;
      case 'throw': fx = this._fxThrow(wx, wy); break;
      case 'gavel': fx = this._fxGavel(); break;
      case 'cuffs': fx = this._fxCuffs(); break;
      case 'subpoena': fx = this._fxSubpoena(dir); break;
    }
    if (fx) this.effects.push(fx);
  };

  Game.prototype._fxMoney = function (dir) {
    var G = this, c = this.char, hit = false;
    return {
      t: 0, dur: 0.6,
      update: function (dt) {
        this.t += dt;
        if (!hit && this.t >= 0.22) {
          hit = true;
          var h = c.headWorld(0, 10);
          Sfx.slap(); Sfx.cash();
          c.impulse(dir, 1.1); c.catching = 1.8;
          c.say(pick(PHRASES.money));
          G.burstBills(h.x, h.y, 26, dir);
          G.textPop(h.x - dir * 60, h.y - 40, 'ХЛОП!', '#7dff9a');
          G.shake = Math.max(G.shake, 0.15);
          G.registerHit('money');
        }
        return this.t < this.dur;
      },
      draw: function (ctx) {
        var h = c.headWorld(0, 10), x, y, rot, al = 1;
        if (this.t < 0.22) {
          var k = ease(this.t / 0.22);
          x = lerp(h.x - dir * 480, h.x - dir * 50, k); y = lerp(h.y - 140, h.y, k); rot = -dir * (1 - k) * 1.2;
        } else {
          var k2 = (this.t - 0.22) / 0.38;
          x = h.x - dir * (50 + k2 * 220); y = h.y - k2 * 60; rot = dir * k2 * 1.5; al = 1 - k2;
        }
        ctx.save(); ctx.globalAlpha = clamp(al, 0, 1); ctx.translate(x, y); ctx.rotate(rot + Math.PI / 2);
        for (var i = 3; i >= 0; i--) { rr(ctx, -56 + i * 3, -26 - i * 4, 112, 52, 6); fs(ctx, i ? '#3fae5c' : '#5cc97a', 3); }
        rr(ctx, -12, -30, 24, 60, 3); fs(ctx, '#ffd23f', 3);
        ctx.fillStyle = '#1f6b35'; ctx.font = 'bold 30px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('$', -32, 2); ctx.fillText('$', 32, 2);
        ctx.restore();
      }
    };
  };

  Game.prototype._fxScissors = function (wx, wy, dir) {
    var G = this, c = this.char, s1 = false, s2 = false;
    var tx = wx, ty = wy;
    if (!c.hitTest(wx, wy)) { var tp = c.worldFromLocal(0, -150); tx = tp.x; ty = tp.y; }
    return {
      t: 0, dur: 0.55,
      update: function (dt) {
        this.t += dt;
        if (!s1 && this.t > 0.1) { s1 = true; Sfx.snip(); }
        if (!s2 && this.t > 0.3) {
          s2 = true; Sfx.snip();
          var r = c.cutAt(tx, ty);
          c.flinch = 0.8; c.impulse(dir, 0.5);
          if (Math.random() < 0.7) c.say(pick(PHRASES.scissors));
          if (r.kind === 'money') G.burstBills(tx, ty, 8, dir);
          else {
            for (var i = 0; i < 6; i++) {
              G.spawn({ type: 'cloth', x: tx + rnd(-10, 10), y: ty + rnd(-10, 10), vx: rnd(-160, 160), vy: rnd(-300, -60),
                rot: rnd(0, 6), vr: rnd(-10, 10), life: 2.2, g: 800, w: rnd(10, 22), h: rnd(6, 14), color: r.color });
            }
          }
          if (r.pearls) {
            for (var p = 0; p < 9; p++) G.spawn({ type: 'pearl', x: tx + rnd(-25, 25), y: ty - 60, vx: rnd(-200, 200), vy: rnd(-260, -40), life: 3, g: 1200, bounce: 0.6 });
          }
          G.textPop(tx, ty - 30, 'ЧИК!', '#ffffff');
          G.registerHit('scissors');
        }
        return this.t < this.dur;
      },
      draw: function (ctx) {
        var ang = 0.5 * Math.abs(Math.cos(this.t * Math.PI / 0.2));
        var al = this.t > 0.42 ? 1 - (this.t - 0.42) / 0.13 : 1;
        ctx.save(); ctx.globalAlpha = clamp(al, 0, 1);
        ctx.translate(tx, ty); ctx.rotate(-0.7); ctx.scale(1.3, 1.3);
        [1, -1].forEach(function (s) {
          ctx.save(); ctx.rotate(s * ang);
          ctx.beginPath(); ctx.moveTo(0, -4 * s); ctx.lineTo(62, -2 * s); ctx.lineTo(66, 0); ctx.lineTo(0, 6 * s); ctx.closePath();
          fs(ctx, '#dfe6ee', 3);
          ctx.beginPath(); ctx.ellipse(-26, s * 12, 15, 10, s * 0.4, 0, TAU);
          ctx.lineWidth = 9; ctx.strokeStyle = OUT; ctx.stroke(); ctx.lineWidth = 6; ctx.strokeStyle = '#ff3b6b'; ctx.stroke();
          ctx.lineWidth = 7; ctx.strokeStyle = '#ff3b6b';
          ctx.beginPath(); ctx.moveTo(-12, s * 8); ctx.lineTo(0, 0); ctx.stroke();
          ctx.restore();
        });
        ctx.beginPath(); ctx.arc(0, 0, 4, 0, TAU); fs(ctx, '#ffd23f', 2);
        ctx.restore();
      }
    };
  };

  Game.prototype._fxBat = function (dir) {
    var G = this, c = this.char, hit = false;
    var h0 = c.headWorld(0, 0);
    var px = h0.x - dir * 232, py = h0.y + 62;
    var aHit = Math.atan2(232, 62) * dir;
    return {
      t: 0, dur: 0.7,
      update: function (dt) {
        this.t += dt;
        if (!hit && this.t >= 0.2) {
          hit = true;
          Sfx.bonk();
          c.impulse(dir, 3); c.knock(dir, 2.4); c.stars = 3.6;
          c.say(pick(PHRASES.bat), 1.6);
          G.burstStars(h0.x, h0.y, 14);
          G.textPop(h0.x, h0.y - 130, 'БАМ!', '#ffe23f');
          G.shake = Math.max(G.shake, 0.45);
          G.registerHit('bat');
        }
        return this.t < this.dur;
      },
      draw: function (ctx) {
        var a;
        if (this.t < 0.2) a = lerp(-0.7 * dir, aHit, ease(this.t / 0.2) * ease(this.t / 0.2));
        else a = lerp(aHit, aHit + dir * 0.6, ease((this.t - 0.2) / 0.3));
        var al = this.t > 0.45 ? 1 - (this.t - 0.45) / 0.25 : 1;
        ctx.save(); ctx.globalAlpha = clamp(al, 0, 1);
        ctx.translate(px, py); ctx.rotate(a);
        ctx.beginPath();
        ctx.moveTo(-7, 10); ctx.lineTo(-9, -70); ctx.quadraticCurveTo(-24, -150, -21, -225);
        ctx.arc(0, -225, 21, Math.PI, 0);
        ctx.quadraticCurveTo(24, -150, 9, -70); ctx.lineTo(7, 10); ctx.closePath();
        fs(ctx, '#e0a25c', 4);
        ctx.strokeStyle = 'rgba(120,60,20,.35)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-6, -150); ctx.lineTo(-10, -215); ctx.stroke();
        rr(ctx, -10, -30, 20, 44, 5); fs(ctx, '#2d2d38', 3);
        ctx.beginPath(); ctx.ellipse(0, 14, 13, 6, 0, 0, TAU); fs(ctx, '#2d2d38', 3);
        ctx.restore();
        if (this.t < 0.24 && this.t > 0.08) { // полосы движения
          ctx.save(); ctx.globalAlpha = 0.5; ctx.strokeStyle = '#fff'; ctx.lineWidth = 6;
          for (var i = 0; i < 3; i++) {
            ctx.beginPath(); ctx.arc(px, py, 170 + i * 30, -Math.PI / 2 + a - dir * 0.5, -Math.PI / 2 + a, dir < 0); ctx.stroke();
          }
          ctx.restore();
        }
      }
    };
  };

  Game.prototype._fxThrow = function (wx, wy) {
    var G = this, c = this.char;
    this.throwToggle = !this.throwToggle;
    var type = this.throwToggle ? 'tomato' : 'egg';
    var S = this.scale(), side = Math.random() < 0.5 ? -1 : 1;
    var sx = this.cam.x + side * (this.W / 2 / S) * 0.6, sy = this.cam.y + this.H / 2 / S + 80;
    var done = false, spin = rnd(-12, 12);
    return {
      t: 0, dur: 0.48,
      update: function (dt) {
        this.t += dt;
        if (!done && this.t >= this.dur) {
          done = true;
          var hit = c.hitTest(wx, wy);
          G.burstJuice(wx, wy, type, 16);
          if (hit) {
            c.addStain(hit, type);
            Sfx.splat();
            c.impulse(wx < c.x ? 1 : -1, 0.6); c.flinch = 0.5;
            if (Math.random() < 0.45) c.say(pick(PHRASES.throw));
            G.textPop(wx, wy - 30, 'ШМЯК!', type === 'tomato' ? '#ff6b5b' : '#fff3a0');
            G.registerHit('throw');
          } else {
            Sfx.splat(0.5);
            G.wallStains.push({ x: wx, y: wy, type: type, r: rnd(16, 26), rot: rnd(0, 6), lobes: K.makeLobes(), age: 0, life: 8,
              drips: wy < FLOOR - 30 ? [{ x: 0, w: 6, l: 30 }] : null });
            if (G.wallStains.length > 30) G.wallStains.shift();
          }
        }
        return this.t < this.dur;
      },
      draw: function (ctx) {
        var k = clamp(this.t / this.dur, 0, 1);
        var x = lerp(sx, wx, k), y = lerp(sy, wy, k) - 300 * 4 * k * (1 - k);
        var s = lerp(2.2, 1, k);
        ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.rotate(spin * this.t);
        if (type === 'tomato') {
          ctx.beginPath(); ctx.arc(0, 0, 20, 0, TAU); fs(ctx, '#e8261b', 3);
          ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.beginPath(); ctx.ellipse(-7, -7, 6, 4, -0.6, 0, TAU); ctx.fill();
          K.starPath(ctx, 0, -18, 9, 0); fs(ctx, '#2fae3c', 2);
        } else {
          ctx.beginPath(); ctx.ellipse(0, 0, 15, 20, 0, 0, TAU); fs(ctx, '#f3ead2', 3);
          ctx.fillStyle = 'rgba(120,140,60,.45)'; ctx.beginPath(); ctx.arc(4, 5, 4, 0, TAU); ctx.fill();
          ctx.beginPath(); ctx.arc(-5, -6, 3, 0, TAU); ctx.fill();
        }
        ctx.restore();
      }
    };
  };

  Game.prototype._fxGavel = function () {
    var G = this, c = this.char, hit = false;
    return {
      t: 0, dur: 0.95,
      update: function (dt) {
        this.t += dt;
        if (!hit && this.t >= 0.36) {
          hit = true;
          Sfx.knock(); Sfx.ding();
          c.headSq.v = 0.6; c.headSq.vel = 0;
          c.flinch = 0.7; c.impulse(Math.random() < 0.5 ? -1 : 1, 0.4);
          var ht = c.headWorld(0, -K.RY);
          G.burstStars(ht.x, ht.y, 6);
          G.stamp = { t: 0, dur: 2.6 };
          G.shake = Math.max(G.shake, 0.25);
          c.bubble = null;
          G.registerHit('gavel');
        }
        return this.t < this.dur;
      },
      draw: function (ctx) {
        var ht = c.headWorld(0, -K.RY);
        var px = ht.x + 150, py = ht.y - 36;
        var a;
        if (this.t < 0.26) a = lerp(-0.25, -0.95, ease(this.t / 0.26));
        else if (this.t < 0.36) a = lerp(-0.95, 0.02, (this.t - 0.26) / 0.1);
        else a = lerp(0.02, -0.4, ease((this.t - 0.36) / 0.4));
        var al = this.t > 0.7 ? 1 - (this.t - 0.7) / 0.25 : 1;
        ctx.save(); ctx.globalAlpha = clamp(al, 0, 1);
        ctx.translate(px, py); ctx.rotate(-a);
        rr(ctx, -150, -7, 150, 14, 7); fs(ctx, '#8a4b22', 3.5);
        rr(ctx, -172, -40, 48, 80, 10); fs(ctx, '#a35a26', 4);
        rr(ctx, -176, -44, 56, 14, 6); fs(ctx, '#ffd23f', 3);
        rr(ctx, -176, 30, 56, 14, 6); fs(ctx, '#ffd23f', 3);
        ctx.restore();
      }
    };
  };

  Game.prototype._fxCuffs = function () {
    var G = this, c = this.char, done = false;
    var S = this.scale(), sy = this.cam.y + this.H / 2 / S + 60;
    return {
      t: 0, dur: 0.4,
      update: function (dt) {
        this.t += dt;
        if (!done && this.t >= this.dur) {
          done = true;
          Sfx.clank();
          c.cuffed = 7.5;
          c.knocked = 0;
          if (G.jail && G.jail.t < G.jail.dur - 0.5) G.jail.dur = G.jail.t + 7.5;
          else G.jail = { t: 0, dur: 7.5, x: c.homeX, landed: false };
          c.say(pick(PHRASES.cuffs), 2);
          G.textPop(c.x, c.ground - 450, 'ПОПАЛСЯ!', '#9ad7ff');
          G.registerHit('cuffs');
        }
        return this.t < this.dur;
      },
      draw: function (ctx) {
        var k = ease(this.t / this.dur);
        [-1, 1].forEach(function (s) {
          var h = c.handWorld(s);
          var x = lerp(h.x + s * 200, h.x, k), y = lerp(sy, h.y, k);
          ctx.save(); ctx.translate(x, y); ctx.rotate(this.t * 14 * s);
          ctx.beginPath(); ctx.arc(0, 0, 16, 0, TAU);
          ctx.lineWidth = 10; ctx.strokeStyle = OUT; ctx.stroke(); ctx.lineWidth = 7; ctx.strokeStyle = '#c4ccd6'; ctx.stroke();
          ctx.restore();
        }, this);
      }
    };
  };

  Game.prototype._fxSubpoena = function (dir) {
    var G = this, c = this.char, done = false;
    var h0 = c.headWorld(0, 0), sx = h0.x - dir * 560, sy = h0.y - 320;
    Sfx.whoosh();
    return {
      t: 0, dur: 0.42,
      update: function (dt) {
        this.t += dt;
        if (!done && this.t >= this.dur) {
          done = true;
          Sfx.paper();
          c.paper = 2.6; c.impulse(dir, 0.8);
          c.say(pick(PHRASES.subpoena), 1.6);
          var h = c.headWorld(0, 0);
          G.textPop(h.x, h.y - 140, 'ШЛЁП!', '#ffffff');
          G.registerHit('subpoena');
        }
        return this.t < this.dur;
      },
      draw: function (ctx) {
        var h = c.headWorld(0, 0), k = ease(this.t / this.dur);
        var x = lerp(sx, h.x, k), y = lerp(sy, h.y, k) - Math.sin(k * Math.PI) * 60;
        ctx.save(); ctx.translate(x, y); ctx.rotate((1 - k) * 9 * dir); ctx.scale(lerp(0.5, 1, k), lerp(0.5, 1, k));
        K.drawPaper(ctx, 150, 196);
        ctx.restore();
      }
    };
  };

  // ---------------- ЦИКЛ ----------------
  Game.prototype._loop = function (now) {
    if (!this.running) return;
    var dt = Math.min(0.05, (now - this._last) / 1000 || 0.016);
    this._last = now;
    this.update(dt);
    this.render();
    requestAnimationFrame(this._loop);
  };

  Game.prototype.update = function (dt) {
    var c = this.char, G = this;
    this.time += dt;
    if (this.jail) {
      this.jail.t += dt;
      c.minX = this.jail.x - 95; c.maxX = this.jail.x + 95;
      if (!this.jail.landed && this.jail.t > 0.45) { this.jail.landed = true; Sfx.clank(); this.shake = Math.max(this.shake, 0.2); }
      if (this.jail.t >= this.jail.dur) { this.jail = null; c.minX = 260; c.maxX = 740; }
    }
    c.update(dt);
    this.effects = this.effects.filter(function (e) { return e.update(dt) !== false; });
    if (this.stamp) { this.stamp.t += dt; if (this.stamp.t > this.stamp.dur) this.stamp = null; }
    this.shake = Math.max(0, this.shake - dt);
    this.wallStains = this.wallStains.filter(function (s) { s.age += dt; s.alpha = clamp((s.life - s.age) / 1.5, 0, 1); return s.age < s.life; });

    var hands = c.catching > 0 ? [c.handWorld(-1), c.handWorld(1)] : null;
    var caught = 0;
    this.parts = this.parts.filter(function (p) {
      p.t += dt;
      p.vy += p.g * dt;
      if (p.drag) {
        p.vx *= Math.exp(-p.drag * dt);
        if (p.type === 'bill') { p.vy = Math.min(p.vy, 150); p.x += Math.sin(p.t * 6 + p.ph) * 70 * dt; }
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      if (p.y > FLOOR && p.type !== 'txt') {
        p.y = FLOOR; p.vy *= -(p.bounce || 0.25); p.vx *= 0.6; p.vr *= 0.5;
        if (p.type === 'bill') { p.vr = 0; p.vx = 0; p.catchable = false; }
      }
      if (hands && p.catchable && p.t > 0.35) {
        for (var i = 0; i < 2; i++) {
          if (Math.hypot(p.x - hands[i].x, p.y - hands[i].y) < 48) {
            caught++;
            G.spawn({ type: 'spark', x: p.x, y: p.y, life: 0.3, g: 0 });
            return false;
          }
        }
      }
      return p.t < p.life;
    });
    if (caught) { Sfx.pop(); if (Math.random() < 0.3) this.textPop(c.handWorld(1).x, c.handWorld(1).y - 30, '+$', '#7dff9a'); }
  };

  Game.prototype.render = function () {
    var ctx = this.ctx, S = this.scale(), d = this.dpr;
    var shx = this.shake > 0 ? rnd(-1, 1) * this.shake * 30 : 0, shy = this.shake > 0 ? rnd(-1, 1) * this.shake * 30 : 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#2a1a40'; ctx.fillRect(0, 0, this.cv.width, this.cv.height);
    ctx.setTransform(d * S, 0, 0, d * S, d * (this.W / 2 - this.cam.x * S + shx), d * (this.H / 2 - this.cam.y * S + shy));
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    this._background(ctx);
    this.wallStains.forEach(function (s) { K.drawSplat(ctx, s); });
    this.char.draw(ctx);
    if (this.jail) this._drawJail(ctx);
    this.effects.forEach(function (e) { e.draw(ctx); });
    this._drawParticles(ctx);
    if (this.stamp) this._drawStamp(ctx);
    if (this.char.bubble) this._drawBubble(ctx, this.char.bubble);
  };

  // ---------------- КАБИНЕТ ----------------
  Game.prototype._background = function (ctx) {
    var t = this.time;
    // обои
    ctx.fillStyle = '#ffcf5c'; ctx.fillRect(-2500, -1500, 6000, 2060);
    ctx.fillStyle = '#ffc23d';
    for (var x = -2500; x < 3500; x += 64) ctx.fillRect(x, -1500, 26, 2060);
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    for (var x2 = -2468; x2 < 3500; x2 += 64) for (var y2 = -40; y2 < 440; y2 += 70) {
      ctx.beginPath(); ctx.arc(x2 + 6, y2 + ((x2 / 64) % 2 ? 35 : 0), 5, 0, TAU); ctx.fill();
    }
    // панели
    ctx.fillStyle = '#a5541f'; ctx.fillRect(-2500, 430, 6000, 130);
    ctx.fillStyle = '#8c4419';
    for (var p = -2480; p < 3500; p += 160) { rr(ctx, p, 446, 140, 96, 8); ctx.fill(); }
    ctx.fillStyle = '#6e3412'; ctx.fillRect(-2500, 424, 6000, 12);
    // пол
    ctx.fillStyle = '#c0703a'; ctx.fillRect(-2500, 560, 6000, 2000);
    ctx.strokeStyle = 'rgba(90,40,10,.35)'; ctx.lineWidth = 3;
    for (var fy = 590; fy < 1600; fy += 34) { ctx.beginPath(); ctx.moveTo(-2500, fy); ctx.lineTo(3500, fy); ctx.stroke(); }
    for (var fx = -2500; fx < 3500; fx += 120) {
      for (var row = 0; row < 30; row++) {
        var yy = 560 + row * 34, off = (row % 2) * 60;
        ctx.beginPath(); ctx.moveTo(fx + off, yy); ctx.lineTo(fx + off, yy + 34); ctx.stroke();
      }
    }
    ctx.fillStyle = '#5a2a0e'; ctx.fillRect(-2500, 556, 6000, 10);
    // ковровая дорожка
    ctx.beginPath(); ctx.ellipse(500, 630, 300, 46, 0, 0, TAU); fs(ctx, '#d81e3a', 0);
    ctx.lineWidth = 8; ctx.strokeStyle = '#ffd23f'; ctx.stroke();

    // окно со шторами
    rr(ctx, -260, 90, 200, 260, 10); fs(ctx, '#9be7ff', 5);
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    ctx.beginPath(); ctx.arc(-200, 150, 22, 0, TAU); ctx.arc(-175, 150, 18, 0, TAU); ctx.fill();
    ctx.strokeStyle = OUT; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-160, 90); ctx.lineTo(-160, 350); ctx.moveTo(-260, 220); ctx.lineTo(-60, 220); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-290, 70); ctx.quadraticCurveTo(-240, 220, -280, 380); ctx.lineTo(-230, 380); ctx.quadraticCurveTo(-210, 220, -230, 70); ctx.closePath(); fs(ctx, '#b3124a', 4);
    ctx.beginPath(); ctx.moveTo(-30, 70); ctx.quadraticCurveTo(-80, 220, -40, 380); ctx.lineTo(-90, 380); ctx.quadraticCurveTo(-110, 220, -90, 70); ctx.closePath(); fs(ctx, '#b3124a', 4);

    // флаг (вымышленной республики)
    rr(ctx, 196, 110, 10, 452, 5); fs(ctx, '#d6a72c', 3);
    ctx.beginPath(); ctx.arc(201, 104, 12, 0, TAU); fs(ctx, '#ffd23f', 3);
    var cols = ['#2fbf71', '#ffffff', '#8e44ec'];
    for (var s = 0; s < 3; s++) {
      ctx.beginPath();
      var y0 = 124 + s * 34;
      ctx.moveTo(206, y0);
      for (var i = 0; i <= 12; i++) { var xx = 206 + i * 14; ctx.lineTo(xx, y0 + Math.sin(t * 3 - i * 0.5) * 6 * (i / 12)); }
      for (var j = 12; j >= 0; j--) { var xb = 206 + j * 14; ctx.lineTo(xb, y0 + 34 + Math.sin(t * 3 - j * 0.5) * 6 * (j / 12)); }
      ctx.closePath(); ctx.fillStyle = cols[s]; ctx.fill();
    }
    ctx.beginPath(); ctx.moveTo(206, 124);
    for (var i2 = 0; i2 <= 12; i2++) ctx.lineTo(206 + i2 * 14, 124 + Math.sin(t * 3 - i2 * 0.5) * 6 * (i2 / 12));
    for (var j2 = 12; j2 >= 0; j2--) ctx.lineTo(206 + j2 * 14, 226 + Math.sin(t * 3 - j2 * 0.5) * 6 * (j2 / 12));
    ctx.closePath(); ctx.lineWidth = 4; ctx.strokeStyle = OUT; ctx.stroke();
    K.starPath(ctx, 290, 175 + Math.sin(t * 3 - 6) * 3, 14, 0); fs(ctx, '#ffd23f', 2);

    // портрет начальства
    rr(ctx, 690, 70, 150, 186, 8); fs(ctx, '#e3a92b', 5);
    rr(ctx, 704, 84, 122, 158, 4); fs(ctx, '#3c5bb8', 3);
    ctx.beginPath(); ctx.ellipse(765, 220, 50, 30, 0, Math.PI, 0); fs(ctx, '#1d1d24', 3);
    ctx.beginPath(); ctx.ellipse(765, 160, 34, 40, 0, 0, TAU); fs(ctx, '#ffcf9e', 3);
    ctx.beginPath(); ctx.moveTo(731, 150); ctx.quadraticCurveTo(765, 100, 799, 150); ctx.quadraticCurveTo(765, 125, 731, 150); fs(ctx, '#8a8a8a', 3);
    ctx.lineWidth = 3; ctx.strokeStyle = OUT;
    ctx.beginPath(); ctx.arc(752, 162, 9, 0, TAU); ctx.moveTo(787, 162); ctx.arc(778, 162, 9, 0, TAU); ctx.moveTo(761, 162); ctx.lineTo(769, 162); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(752, 182); ctx.quadraticCurveTo(765, 190, 778, 180); ctx.stroke();
    rr(ctx, 725, 262, 80, 20, 4); fs(ctx, '#e3a92b', 3);
    ctx.fillStyle = OUT; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('НАЧАЛЬСТВО', 765, 272);

    // часы
    ctx.beginPath(); ctx.arc(500, 60, 34, 0, TAU); fs(ctx, '#fff', 5);
    ctx.strokeStyle = OUT; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(500, 60); ctx.lineTo(500 + Math.cos(t * 0.5 - Math.PI / 2) * 22, 60 + Math.sin(t * 0.5 - Math.PI / 2) * 22); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(500, 60); ctx.lineTo(500 + Math.cos(t * 0.05) * 14, 60 + Math.sin(t * 0.05) * 14); ctx.stroke();

    // сейф
    rr(ctx, 830, 400, 160, 162, 10); fs(ctx, '#7d8794', 5);
    rr(ctx, 846, 416, 128, 130, 6); fs(ctx, '#2b2b33', 4);
    for (var b = 0; b < 3; b++) { rr(ctx, 858 + b * 12, 500 - b * 26, 90, 22, 4); fs(ctx, b % 2 ? '#ffd23f' : '#5cc97a', 3); }
    ctx.save(); ctx.translate(830, 400); ctx.transform(1, 0.25, 0, 1, 0, 0);
    rr(ctx, -64, 0, 64, 162, 8); fs(ctx, '#98a2af', 5);
    ctx.beginPath(); ctx.arc(-32, 70, 16, 0, TAU); fs(ctx, '#d4dae2', 3);
    ctx.restore();
    ctx.fillStyle = OUT; ctx.font = 'bold 26px Arial'; ctx.textAlign = 'center'; ctx.fillText('$', 910, 450);

    // фикус
    rr(ctx, 30, 500, 60, 62, 8); fs(ctx, '#e25822', 4);
    [[-0.6, 70], [-0.2, 95], [0.25, 90], [0.7, 70], [0, 60]].forEach(function (l) {
      ctx.save(); ctx.translate(60, 505); ctx.rotate(l[0] + Math.sin(t * 1.5 + l[0]) * 0.04);
      ctx.beginPath(); ctx.ellipse(0, -l[1] / 2, 16, l[1] / 2, 0, 0, TAU); fs(ctx, '#2fae3c', 3);
      ctx.restore();
    });
  };

  Game.prototype._drawJail = function (ctx) {
    var j = this.jail, k;
    if (j.t < 0.45) k = ease(j.t / 0.45);
    else if (j.t > j.dur - 0.5) k = 1 - ease((j.t - (j.dur - 0.5)) / 0.5);
    else k = 1;
    var off = (1 - k) * -800, x0 = j.x - 175, x1 = j.x + 175;
    ctx.save(); ctx.translate(0, off);
    for (var x = x0 + 14; x < x1; x += 35) {
      rr(ctx, x - 6, 150, 12, 490, 6); fs(ctx, '#7d8794', 3);
      ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(x - 3, 156, 3, 470);
    }
    rr(ctx, x0 - 10, 124, x1 - x0 + 20, 34, 6); fs(ctx, '#4a4f5a', 4);
    rr(ctx, x0 - 10, 630, x1 - x0 + 20, 20, 6); fs(ctx, '#4a4f5a', 4);
    rr(ctx, j.x - 55, 96, 110, 40, 6); fs(ctx, '#ffd23f', 4);
    ctx.fillStyle = OUT; ctx.font = 'bold 24px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('СИЗО', j.x, 117);
    ctx.restore();
  };

  Game.prototype._drawParticles = function (ctx) {
    this.parts.forEach(function (p) {
      var al = clamp((p.life - p.t) / 0.5, 0, 1);
      ctx.save(); ctx.globalAlpha = al; ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      switch (p.type) {
        case 'bill': ctx.scale(Math.cos(p.t * 7 + p.ph), 1); K.bill(ctx, 36, 18); break;
        case 'star': K.starPath(ctx, 0, 0, p.r, 0); fs(ctx, '#ffe23f', 2.5); break;
        case 'cloth': rr(ctx, -p.w / 2, -p.h / 2, p.w, p.h, 2); fs(ctx, p.color, 2); break;
        case 'juice': ctx.beginPath(); ctx.arc(0, 0, p.r, 0, TAU); ctx.fillStyle = p.color; ctx.fill(); break;
        case 'pearl': ctx.beginPath(); ctx.arc(0, 0, 5, 0, TAU); fs(ctx, '#fffaf0', 1.5); break;
        case 'spark':
          ctx.globalAlpha = al * 0.9; K.starPath(ctx, 0, 0, 12 * (1 - p.t / p.life) + 4, p.t * 10); fs(ctx, '#fff6a0', 0); break;
        case 'txt':
          var sc = p.t < 0.12 ? lerp(2, 1, p.t / 0.12) : 1;
          ctx.scale(sc, sc);
          ctx.font = '900 40px "Arial Black", Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.lineWidth = 9; ctx.strokeStyle = OUT; ctx.strokeText(p.text, 0, 0);
          ctx.fillStyle = p.color; ctx.fillText(p.text, 0, 0);
          break;
      }
      ctx.restore();
    });
  };

  Game.prototype._drawStamp = function (ctx) {
    var s = this.stamp, c = this.char;
    var h = c.headWorld(0, -K.RY);
    var x = clamp(h.x, c.x - 140, c.x + 140), y = Math.min(h.y - 120, c.ground - 470);
    var sc = s.t < 0.18 ? lerp(2.6, 1, ease(s.t / 0.18)) : 1 + Math.sin(s.t * 6) * 0.02;
    var al = s.t > s.dur - 0.4 ? (s.dur - s.t) / 0.4 : 1;
    ctx.save(); ctx.globalAlpha = clamp(al, 0, 1);
    ctx.translate(x, y); ctx.rotate(-0.1); ctx.scale(sc, sc);
    rr(ctx, -165, -42, 330, 84, 14);
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fill();
    ctx.lineWidth = 8; ctx.strokeStyle = '#e0141e'; ctx.stroke();
    ctx.font = '900 58px "Arial Black", Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e0141e'; ctx.fillText('ВИНОВЕН!', 0, 4);
    ctx.restore();
  };

  Game.prototype._drawBubble = function (ctx, b) {
    var c = this.char;
    var h = c.headWorld(0, -K.RY);
    var al = clamp(b.t / 0.25, 0, 1) * clamp((b.dur - b.t) / 0.12 + 0.2, 0, 1);
    ctx.save();
    ctx.font = 'bold 24px "Segoe UI", Arial, sans-serif';
    var words = b.text.split(' '), lines = [], cur = '';
    words.forEach(function (w) {
      var test = cur ? cur + ' ' + w : w;
      if (ctx.measureText(test).width > 240 && cur) { lines.push(cur); cur = w; } else cur = test;
    });
    if (cur) lines.push(cur);
    var tw = 0; lines.forEach(function (l) { tw = Math.max(tw, ctx.measureText(l).width); });
    var bw = tw + 36, bh = lines.length * 30 + 20;
    var bx = clamp(h.x + 60, c.x - 60, c.x + 120), by = Math.min(h.y - 40, c.ground - 400) - bh;
    var S = this.scale(), vhw = this.W / 2 / S;
    bx = clamp(bx, this.cam.x - vhw + bw / 2 + 8, Math.max(this.cam.x - vhw + bw / 2 + 8, this.cam.x + vhw - bw / 2 - 8));
    ctx.globalAlpha = Math.min(1, al * 1.5);
    ctx.beginPath();
    rr(ctx, bx - bw / 2, by, bw, bh, 18);
    fs(ctx, '#ffffff', 4);
    var tx = bx - bw / 2 + 38, ty = by + bh;
    var tdx = h.x + 10 - tx, tdy = h.y - 6 - ty, tl = Math.hypot(tdx, tdy), tk = tl > 70 ? 70 / tl : 1;
    ctx.beginPath(); ctx.moveTo(tx - 14, ty - 2); ctx.lineTo(tx + tdx * tk, ty + tdy * tk); ctx.lineTo(tx + 14, ty - 2);
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = OUT; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillRect(tx - 12, ty - 8, 24, 8);
    ctx.fillStyle = OUT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    lines.forEach(function (l, i) { ctx.fillText(l, bx, by + 24 + i * 30); });
    ctx.restore();
  };

  g.Game = Game;
})(window);
