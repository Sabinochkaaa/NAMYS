/* Карикатурный чиновник: отрисовка + пружинная «ragdoll»-физика */
(function (g) {
  'use strict';

  var OUT = '#2b1b17', SKIN = '#ffcf9e', SKIN_D = '#eaa877', SHIRT = '#ffffff';
  var PAL = {
    male:   { suit: '#3047a1', suitD: '#22347c', lapel: '#1f2c66', tie: '#ff3b3b', tieD: '#c41f1f', pants: '#263a8a', shoe: '#1d1d24', hair: '#6b4426', btn: '#1b2350' },
    female: { suit: '#c2266f', suitD: '#9c1c58', lapel: '#86164a', tie: '#ffcc1a', tieD: '#e09a00', pants: '#c2266f', shoe: '#ff2d55', hair: '#4a2a17', btn: '#ffd23f' }
  };
  var RX = 88, RY = 102, NECK_Y = -200, ARM_L = 80, SH_X = 58, SH_Y = -196;
  var TAU = Math.PI * 2;

  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function fs(ctx, fill, lw) {
    ctx.fillStyle = fill; ctx.fill();
    if (lw !== 0) { ctx.lineWidth = lw || 4; ctx.strokeStyle = OUT; ctx.stroke(); }
  }
  function starPath(ctx, x, y, r, rot) {
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var rad = i % 2 ? r * 0.45 : r, a = (rot || 0) + i * Math.PI / 5 - Math.PI / 2;
      ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
    }
    ctx.closePath();
  }
  function bill(ctx, w, h) {
    rr(ctx, -w / 2, -h / 2, w, h, 3); fs(ctx, '#5cc97a', 2.5);
    ctx.strokeStyle = '#2f8f4a'; ctx.lineWidth = 1.5;
    rr(ctx, -w / 2 + 3, -h / 2 + 3, w - 6, h - 6, 2); ctx.stroke();
    ctx.fillStyle = '#1f6b35';
    ctx.font = 'bold ' + Math.round(Math.min(w, h) * 0.7) + 'px Arial';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('$', 0, 1);
  }
  function drawPaper(ctx, w, h) {
    rr(ctx, -w / 2, -h / 2, w, h, 6); fs(ctx, '#fffef6', 4);
    ctx.fillStyle = '#d61f26';
    ctx.font = 'bold ' + Math.round(w * 0.14) + 'px Arial';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('ПОВЕСТКА', 0, -h / 2 + h * 0.13);
    ctx.strokeStyle = '#b9b9c6'; ctx.lineWidth = 3;
    for (var i = 0; i < 6; i++) {
      var y = -h / 2 + h * 0.28 + i * h * 0.1;
      ctx.beginPath(); ctx.moveTo(-w * 0.38, y); ctx.lineTo(w * (i === 5 ? 0.05 : 0.38), y); ctx.stroke();
    }
    ctx.strokeStyle = '#2d5bd8'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(w * 0.22, h * 0.32, w * 0.14, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.arc(w * 0.22, h * 0.32, w * 0.09, 0, TAU); ctx.stroke();
  }
  function makeLobes() {
    var a = [];
    for (var i = 0; i < 12; i++) a.push(i % 2 ? 0.65 + Math.random() * 0.25 : 1 + Math.random() * 0.45);
    return a;
  }
  function drawSplat(ctx, s) {
    var tomato = s.type === 'tomato';
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.globalAlpha *= s.alpha == null ? 1 : s.alpha;
    // потёки
    if (s.drips) {
      ctx.fillStyle = tomato ? '#d8231a' : '#ffe9a8';
      var len = Math.min(1, (s.age || 0) / 1.5);
      s.drips.forEach(function (d) {
        rr(ctx, d.x - d.w / 2, 0, d.w, s.r * 0.6 + d.l * len, d.w / 2); ctx.fill();
      });
    }
    ctx.rotate(s.rot);
    ctx.beginPath();
    var n = s.lobes.length;
    for (var i = 0; i <= n; i++) {
      var a = i / n * TAU, r = s.r * s.lobes[i % n];
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fillStyle = tomato ? '#e8261b' : '#fffdf0';
    ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.stroke();
    if (tomato) {
      ctx.fillStyle = 'rgba(150,10,5,.45)';
      ctx.beginPath(); ctx.arc(s.r * 0.15, s.r * 0.1, s.r * 0.45, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffe680';
      for (var k = 0; k < 5; k++) {
        ctx.beginPath(); ctx.ellipse(Math.cos(k * 1.3) * s.r * 0.5, Math.sin(k * 1.9) * s.r * 0.45, 3, 1.8, k, 0, TAU); ctx.fill();
      }
    } else {
      ctx.beginPath(); ctx.arc(s.r * 0.1, -s.r * 0.05, s.r * 0.45, 0, TAU);
      ctx.fillStyle = '#ffb81f'; ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.beginPath(); ctx.arc(-s.r * 0.05, -s.r * 0.2, s.r * 0.12, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  function Spring(v, k, d) { this.v = v; this.t = v; this.vel = 0; this.k = k; this.d = d; }
  Spring.prototype.step = function (dt) {
    var h = dt / 2;
    for (var i = 0; i < 2; i++) {
      var a = (this.t - this.v) * this.k - this.vel * this.d;
      this.vel += a * h; this.v += this.vel * h;
    }
  };
  Spring.prototype.kick = function (x) { this.vel += x; };

  function Character(gender) {
    this.gender = gender === 'female' ? 'female' : 'male';
    this.face = null;
    this.x = 500; this.homeX = 500; this.ground = 620; this.vx = 0;
    this.minX = 260; this.maxX = 740;
    this.tilt = new Spring(0, 60, 7.5);
    this.headA = new Spring(0, 140, 9);
    this.armL = new Spring(0.14, 90, 7);
    this.armR = new Spring(-0.14, 90, 7);
    this.squash = new Spring(1, 260, 12);
    this.headSq = new Spring(1, 320, 11);
    this.t = Math.random() * 10;
    this.blink = 0; this.blinkT = 0; this.nextBlink = 1 + Math.random() * 2;
    this.lookDir = 0; this.lookQueue = []; this.lookStep = 0; this.lookCd = 2 + Math.random() * 3;
    this.pupil = 0;
    this.knocked = 0; this.fallDir = 1; this.stars = 0; this.paper = 0; this.cuffed = 0;
    this.catching = 0; this.flinch = 0; this.sweat = 0;
    this.tieCut = 0; this.jacketCut = 0; this.pocketMoney = 3;
    this.stains = [];
    this.bubble = null;
    this.env = { phase: 0, t: 0, next: 5 + Math.random() * 4 };
  }

  Character.prototype.busy = function () {
    return this.knocked > 0 || this.paper > 0 || this.catching > 0 || this.cuffed > 0 || this.flinch > 0;
  };

  Character.prototype.update = function (dt) {
    var self = this;
    this.t += dt;
    ['knocked', 'stars', 'paper', 'cuffed', 'catching', 'flinch', 'sweat'].forEach(function (k) {
      if (self[k] > 0) self[k] = Math.max(0, self[k] - dt);
    });
    var wasDown = this._wasDown;
    this._wasDown = this.knocked > 0;
    if (wasDown && !this._wasDown) { // встаёт
      this.squash.v = 0.75; this.squash.vel = 0;
      this.say('Я ещё вернусь!', 1.2);
    }

    // моргание
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) { this.blinkT = 0.16; this.nextBlink = 1.6 + Math.random() * 3.5; if (Math.random() < 0.2) this.nextBlink = 0.25; }
    if (this.blinkT > 0) this.blinkT -= dt;
    this.blink = this.blinkT > 0 ? Math.sin((1 - this.blinkT / 0.16) * Math.PI) : 0;
    if (this.knocked > 0) this.blink = 1;

    // нервно оглядывается
    if (!this.busy()) {
      this.lookCd -= dt;
      if (this.lookCd <= 0 && !this.lookQueue.length) {
        this.lookQueue = Math.random() < 0.5 ? [-1, 1, -1, 0] : [1, -1, 0];
        this.lookCd = 4 + Math.random() * 4;
        this.lookStep = 0;
      }
    }
    if (this.lookQueue.length) {
      this.lookStep -= dt;
      if (this.lookStep <= 0) {
        this.lookDir = this.lookQueue.shift();
        this.lookStep = 0.4 + Math.random() * 0.35;
        if (this.lookDir !== 0) this.sweat = Math.max(this.sweat, 1.4);
      }
    }
    if (this.busy()) { this.lookQueue = []; this.lookDir = 0; }
    this.pupil += ((this.lookDir) - this.pupil) * Math.min(1, dt * 14);

    // прячет конверт в карман
    var e = this.env;
    if (e.phase === 0) {
      if (!this.busy()) e.next -= dt;
      if (e.next <= 0 && !this.busy()) {
        e.phase = 1; e.t = 0;
        this.lookQueue = [1, -1, 0]; this.lookStep = 0;
      }
    } else {
      e.t += dt;
      if (this.busy()) { e.phase = 0; e.next = 4 + Math.random() * 4; }
      else if (e.phase === 1 && e.t > 0.9) { e.phase = 2; e.t = 0; }
      else if (e.phase === 2 && e.t > 0.5) { e.phase = 3; e.t = 0; }
      else if (e.phase === 3 && e.t > 0.5) { e.phase = 0; e.next = 7 + Math.random() * 7; }
    }

    // цели для рук
    var tl = 0.14 + Math.sin(this.t * 1.3) * 0.03, tr = -0.14 - Math.sin(this.t * 1.3 + 1) * 0.03;
    if (e.phase === 1 || e.phase === 2) tr = 1.15;
    if (this.flinch > 0) { tl = -0.45; tr = 0.45; }
    if (this.catching > 0) { tl = 2.7 + Math.sin(this.t * 14) * 0.35; tr = -2.7 + Math.sin(this.t * 14 + 1.5) * 0.35; }
    if (this.paper > 0) { tl = 1.9 + Math.sin(this.t * 18) * 0.8; tr = -1.9 - Math.sin(this.t * 17 + 1) * 0.8; }
    if (this.knocked > 0) { tl = 1.2 + Math.sin(this.t * 3) * 0.1; tr = -1.2; }
    if (this.cuffed > 0) { tl = -0.5; tr = 0.5; }
    this.armL.t = tl; this.armR.t = tr;

    this.tilt.t = this.knocked > 0 ? this.fallDir * 1.5 : Math.sin(this.t * 1.1) * 0.02;
    this.headA.t = this.knocked > 0 ? this.fallDir * 0.2 : this.lookDir * 0.15 + Math.sin(this.t * 0.9) * 0.03;

    [this.tilt, this.headA, this.armL, this.armR, this.squash, this.headSq].forEach(function (s) { s.step(dt); });
    if (Math.abs(this.tilt.v) > 1.75) { this.tilt.v = Math.sign(this.tilt.v) * 1.75; this.tilt.vel *= -0.3; }

    // смещение по полу
    this.vx += (this.homeX - this.x) * 6 * dt;
    this.vx *= Math.exp(-4 * dt);
    this.x += this.vx * dt;
    if (this.x < this.minX) { this.x = this.minX; this.vx = Math.abs(this.vx) * 0.3; }
    if (this.x > this.maxX) { this.x = this.maxX; this.vx = -Math.abs(this.vx) * 0.3; }

    this.stains.forEach(function (s) { s.age = (s.age || 0) + dt; });
    if (this.bubble) { this.bubble.t -= dt; if (this.bubble.t <= 0) this.bubble = null; }
  };

  // ---- реакции ----
  Character.prototype.impulse = function (dir, power) {
    this.tilt.kick(dir * power * 1.6);
    this.headA.kick(dir * power * 5);
    this.armL.kick(-dir * power * 4 + (Math.random() - 0.5) * power * 4);
    this.armR.kick(-dir * power * 4 + (Math.random() - 0.5) * power * 4);
    this.vx += dir * power * 90;
    this.squash.kick(-power * 0.6);
  };
  Character.prototype.knock = function (dir, dur) {
    this.knocked = Math.max(this.knocked, dur);
    this.fallDir = dir;
    this.tilt.kick(dir * 5);
  };
  Character.prototype.say = function (text, dur) {
    this.bubble = { text: text, t: dur || 1.8, dur: dur || 1.8 };
  };

  // ---- геометрия ----
  Character.prototype._frame = function () {
    var lift = Math.abs(Math.sin(this.tilt.v)) * 82;
    return { ox: this.x, oy: this.ground - lift, a: this.tilt.v, sx: 2 - this.squash.v, sy: this.squash.v };
  };
  Character.prototype.worldFromLocal = function (lx, ly) {
    var f = this._frame(), x = lx * f.sx, y = ly * f.sy, c = Math.cos(f.a), s = Math.sin(f.a);
    return { x: f.ox + x * c - y * s, y: f.oy + x * s + y * c };
  };
  Character.prototype.localFromWorld = function (wx, wy) {
    var f = this._frame(), dx = wx - f.ox, dy = wy - f.oy, c = Math.cos(f.a), s = Math.sin(f.a);
    return { x: (dx * c + dy * s) / f.sx, y: (-dx * s + dy * c) / f.sy };
  };
  /** точка в системе головы (0,0 — центр лица) → локальная система тела */
  Character.prototype.headToLocal = function (hx, hy) {
    var a = this.headA.v, c = Math.cos(a), s = Math.sin(a), y = hy - 100;
    return { x: hx * c - y * s, y: NECK_Y + hx * s + y * c };
  };
  Character.prototype.localToHead = function (lx, ly) {
    var a = this.headA.v, c = Math.cos(a), s = Math.sin(a), px = lx, py = ly - NECK_Y;
    return { x: px * c + py * s, y: -px * s + py * c + 100 };
  };
  Character.prototype.headWorld = function (hx, hy) {
    var l = this.headToLocal(hx || 0, hy || 0);
    return this.worldFromLocal(l.x, l.y);
  };
  Character.prototype.hand = function (side) {
    var a = side < 0 ? this.armL.v : this.armR.v;
    return { x: side * SH_X - ARM_L * Math.sin(a), y: SH_Y + ARM_L * Math.cos(a) };
  };
  Character.prototype.handWorld = function (side) {
    var h = this.hand(side); return this.worldFromLocal(h.x, h.y);
  };

  /** Куда попали: {part:'head'|'body', x, y} в системе этой части или null */
  Character.prototype.hitTest = function (wx, wy) {
    var l = this.localFromWorld(wx, wy);
    var h = this.localToHead(l.x, l.y);
    if ((h.x * h.x) / (RX * RX) + (h.y * h.y) / (RY * RY) <= 1.1) return { part: 'head', x: h.x, y: h.y };
    if (l.x > -72 && l.x < 72 && l.y > -218 && l.y < -70) return { part: 'body', x: l.x, y: l.y };
    if (l.x > -48 && l.x < 48 && l.y > -105 && l.y < 4) return { part: 'body', x: l.x, y: l.y };
    for (var s = -1; s <= 1; s += 2) {
      var hd = this.hand(s);
      var mx = (s * SH_X + hd.x) / 2, my = (SH_Y + hd.y) / 2;
      if (Math.hypot(l.x - mx, l.y - my) < 42) return { part: 'body', x: l.x, y: l.y };
    }
    return null;
  };

  Character.prototype.addStain = function (hit, type) {
    var s = { part: hit.part, x: hit.x, y: hit.y, type: type, r: 16 + Math.random() * 10,
      rot: Math.random() * TAU, lobes: makeLobes(), age: 0, drips: [] };
    var n = 1 + (Math.random() * 3 | 0);
    for (var i = 0; i < n; i++) s.drips.push({ x: (Math.random() - 0.5) * s.r * 1.2, w: 5 + Math.random() * 5, l: 10 + Math.random() * 25 });
    this.stains.push(s);
    if (this.stains.length > 40) this.stains.shift();
  };

  /** Ножницы: что отрезали */
  Character.prototype.cutAt = function (wx, wy) {
    var l = this.localFromWorld(wx, wy);
    var onTie = Math.abs(l.x) < 26 && l.y > -215 && l.y < -95;
    var res = null;
    if (onTie && this.tieCut < 3) { this.tieCut++; res = 'tie'; }
    else if (!onTie && this.jacketCut < 3) { this.jacketCut++; res = 'jacket'; }
    else if (this.tieCut < 3) { this.tieCut++; res = 'tie'; }
    else if (this.jacketCut < 3) { this.jacketCut++; res = 'jacket'; }
    else if (this.pocketMoney > 0) { this.pocketMoney--; res = 'money'; }
    else res = 'shirt';
    return { kind: res, pearls: this.gender === 'female' && res === 'tie' && this.tieCut === 1,
      color: res === 'tie' ? PAL[this.gender].tie : res === 'jacket' ? PAL[this.gender].suit : SHIRT };
  };

  Character.prototype._expr = function () {
    if (this.knocked > 0 || this.stars > 0) return 'dizzy';
    if (this.flinch > 0) return 'pain';
    if (this.paper > 0 || this.cuffed > 0 || this.catching > 0) return 'scared';
    if (this.lookDir !== 0 || this.env.phase) return 'nervous';
    return 'smug';
  };

  // ---------------- ОТРИСОВКА ----------------
  Character.prototype.draw = function (ctx) {
    var f = this._frame();
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.2)';
    var st = Math.sin(this.tilt.v);
    ctx.beginPath();
    ctx.ellipse(this.x + st * 170, this.ground + 6, 85 + Math.abs(st) * 170, 14, 0, 0, TAU);
    ctx.fill();
    ctx.translate(f.ox, f.oy);
    ctx.rotate(f.a);
    ctx.scale(f.sx, f.sy);
    this.drawLocal(ctx);
    ctx.restore();
  };

  Character.prototype.drawLocal = function (ctx) {
    var P = PAL[this.gender];
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    this._legs(ctx, P);
    rr(ctx, -15, -226, 30, 40, 10); fs(ctx, SKIN);
    this._torso(ctx, P);
    this.stains.forEach(function (s) { if (s.part === 'body') drawSplat(ctx, s); });
    var hl = this.hand(-1), hr = this.hand(1);
    this._briefcase(ctx, hl.x, hl.y);
    this._arm(ctx, -SH_X, SH_Y, this.armL.v, this.jacketCut >= 2 ? SHIRT : P.suit);
    this._arm(ctx, SH_X, SH_Y, this.armR.v, this.jacketCut >= 3 ? SHIRT : P.suit);
    var e = this.env;
    if (e.phase === 1 || e.phase === 2) {
      var sc = e.phase === 2 ? Math.max(0, 1 - e.t / 0.5) : Math.min(1, e.t / 0.25);
      this._envelope(ctx, hr.x, hr.y, sc);
    }
    if (this.cuffed > 0) this._cuffs(ctx, hl, hr);
    this._head(ctx, P);
  };

  Character.prototype._legs = function (ctx, P) {
    if (this.gender === 'male') {
      rr(ctx, -44, -104, 40, 96, 12); fs(ctx, P.pants);
      rr(ctx, 4, -104, 40, 96, 12); fs(ctx, P.pants);
      ctx.beginPath(); ctx.ellipse(-28, -6, 29, 12, 0, 0, TAU); fs(ctx, P.shoe);
      ctx.beginPath(); ctx.ellipse(28, -6, 29, 12, 0, 0, TAU); fs(ctx, P.shoe);
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      ctx.beginPath(); ctx.ellipse(-34, -10, 8, 3, -0.2, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(22, -10, 8, 3, -0.2, 0, TAU); ctx.fill();
    } else {
      rr(ctx, -32, -74, 20, 66, 9); fs(ctx, SKIN);
      rr(ctx, 12, -74, 20, 66, 9); fs(ctx, SKIN);
      [-1, 1].forEach(function (s) {
        rr(ctx, s * 22 - 3 + s * 12, -10, 6, 12, 2); fs(ctx, P.shoe, 3);
        ctx.beginPath(); ctx.ellipse(s * 22 - s * 2, -7, 21, 9, 0, 0, TAU); fs(ctx, P.shoe);
      });
      ctx.beginPath();
      ctx.moveTo(-54, -108); ctx.lineTo(54, -108); ctx.lineTo(64, -60);
      ctx.quadraticCurveTo(0, -50, -64, -60); ctx.closePath();
      fs(ctx, P.suit);
    }
  };

  Character.prototype._torso = function (ctx, P) {
    var male = this.gender === 'male';
    var hemY = male ? -78 : -98;
    ctx.beginPath();
    ctx.moveTo(-50, -216);
    ctx.quadraticCurveTo(-76, -210, -71, -160);
    ctx.lineTo(-65, hemY);
    if (this.jacketCut >= 1) {
      var n = 9;
      for (var i = 0; i <= n; i++) ctx.lineTo(-65 + 130 * i / n, hemY - 16 + (i % 2 ? -11 : 6));
    } else {
      ctx.quadraticCurveTo(0, hemY + 12, 65, hemY);
    }
    ctx.lineTo(71, -160);
    ctx.quadraticCurveTo(76, -210, 50, -216);
    ctx.closePath();
    fs(ctx, P.suit);

    // дыры в пиджаке
    function hole(x, y, r) {
      ctx.beginPath();
      for (var i = 0; i <= 12; i++) {
        var a = i / 12 * TAU, rad = r * (i % 2 ? 0.65 : 1);
        ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
      }
      ctx.closePath(); fs(ctx, SHIRT, 2.5);
    }
    if (this.jacketCut >= 2) hole(-42, -150, 15);
    if (this.jacketCut >= 3) { hole(44, -118, 17); hole(-30, -104, 10); }

    // рубашка
    ctx.beginPath(); ctx.moveTo(-27, -216); ctx.lineTo(27, -216); ctx.lineTo(0, -136); ctx.closePath();
    fs(ctx, SHIRT, 3);
    // лацканы
    ctx.beginPath(); ctx.moveTo(-27, -216); ctx.lineTo(-4, -146); ctx.lineTo(-22, -158); ctx.lineTo(-40, -148); ctx.lineTo(-46, -208); ctx.closePath();
    fs(ctx, P.lapel, 3);
    ctx.beginPath(); ctx.moveTo(27, -216); ctx.lineTo(4, -146); ctx.lineTo(22, -158); ctx.lineTo(40, -148); ctx.lineTo(46, -208); ctx.closePath();
    fs(ctx, P.lapel, 3);
    // центр и пуговицы
    ctx.strokeStyle = P.suitD; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, -136); ctx.lineTo(0, hemY + (this.jacketCut ? -14 : 8)); ctx.stroke();
    [-124, -102].forEach(function (y) {
      if (y > hemY - 10) return;
      ctx.beginPath(); ctx.arc(0, y, 5, 0, TAU); fs(ctx, P.btn, 2);
    });

    // карман с купюрами (снизу слева)
    for (var b = 0; b < this.pocketMoney; b++) {
      ctx.save(); ctx.translate(-46 + b * 9, -122 - b * 3); ctx.rotate(-0.25 + b * 0.2);
      bill(ctx, 18, 30); ctx.restore();
    }
    rr(ctx, -58, -114, 40, 10, 3); fs(ctx, P.suitD, 3);
    // нагрудный карман с купюрой
    ctx.save(); ctx.translate(40, -184); ctx.rotate(0.25); bill(ctx, 16, 26); ctx.restore();
    rr(ctx, 26, -176, 30, 8, 3); fs(ctx, P.suitD, 3);

    // галстук / шарф
    rr(ctx, -10, -214, 20, 18, 4); fs(ctx, P.tie, 3);
    if (this.tieCut < 3) {
      var by = [-104, -134, -160, -184][this.tieCut];
      var w = 7 + 7 * Math.min(1, (by + 196) / 72);
      ctx.beginPath(); ctx.moveTo(-7, -196); ctx.lineTo(7, -196);
      if (this.tieCut === 0) {
        ctx.lineTo(14, -122); ctx.lineTo(0, -104); ctx.lineTo(-14, -122);
      } else {
        ctx.lineTo(w, by); ctx.lineTo(w * 0.4, by + 6); ctx.lineTo(-w * 0.2, by - 3); ctx.lineTo(-w * 0.7, by + 5); ctx.lineTo(-w, by);
      }
      ctx.closePath(); fs(ctx, P.tie, 3);
      ctx.save(); ctx.clip();
      ctx.strokeStyle = P.tieD; ctx.lineWidth = 4;
      for (var yy = -190; yy < -100; yy += 16) { ctx.beginPath(); ctx.moveTo(-16, yy); ctx.lineTo(16, yy + 10); ctx.stroke(); }
      ctx.restore();
    }
    // жемчуг (у чиновницы)
    if (!male && this.tieCut === 0) {
      for (var p = 0; p < 9; p++) {
        var a = Math.PI * (0.15 + 0.7 * p / 8);
        ctx.beginPath(); ctx.arc(Math.cos(a) * -24, -214 + Math.sin(a) * 18, 4.5, 0, TAU); fs(ctx, '#fffaf0', 1.5);
      }
    }
  };

  Character.prototype._arm = function (ctx, sx, sy, a, sleeve) {
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(a);
    rr(ctx, -13, -8, 26, 72, 12); fs(ctx, sleeve);
    rr(ctx, -11, 60, 22, 10, 4); fs(ctx, SHIRT, 3);
    ctx.beginPath(); ctx.arc(0, ARM_L, 13, 0, TAU); fs(ctx, SKIN);
    ctx.restore();
  };

  Character.prototype._briefcase = function (ctx, hx, hy) {
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(Math.max(-0.6, Math.min(0.6, -this.armL.vel * 0.03)) - this.tilt.v * 0.3);
    ctx.lineWidth = 6; ctx.strokeStyle = OUT;
    ctx.beginPath(); ctx.moveTo(-12, 16); ctx.lineTo(-12, 4); ctx.quadraticCurveTo(0, -8, 12, 4); ctx.lineTo(12, 16); ctx.stroke();
    for (var i = 0; i < 3; i++) {
      ctx.save(); ctx.translate(-20 + i * 16, 10); ctx.rotate(-0.25 + i * 0.25); bill(ctx, 14, 24); ctx.restore();
    }
    rr(ctx, -38, 14, 76, 50, 8); fs(ctx, '#8a4b22');
    ctx.strokeStyle = '#6a3815'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-38, 30); ctx.lineTo(38, 30); ctx.stroke();
    rr(ctx, -8, 24, 16, 12, 3); fs(ctx, '#ffd23f', 2.5);
    ctx.restore();
  };

  Character.prototype._envelope = function (ctx, x, y, sc) {
    if (sc <= 0) return;
    ctx.save(); ctx.translate(x - 6, y - 4); ctx.rotate(-0.3); ctx.scale(sc, sc);
    rr(ctx, -22, -14, 44, 28, 3); fs(ctx, '#fff3cc', 3);
    ctx.beginPath(); ctx.moveTo(-22, -14); ctx.lineTo(0, 4); ctx.lineTo(22, -14);
    ctx.strokeStyle = OUT; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.fillStyle = '#1f8f4a'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('$$$', 0, 8);
    ctx.restore();
  };

  Character.prototype._cuffs = function (ctx, hl, hr) {
    ctx.strokeStyle = '#59606b'; ctx.lineWidth = 4;
    var n = 6;
    for (var i = 0; i <= n; i++) {
      var k = i / n, x = hl.x + (hr.x - hl.x) * k, y = hl.y + (hr.y - hl.y) * k + Math.sin(k * Math.PI) * 10;
      ctx.beginPath(); ctx.ellipse(x, y, 5, 3.5, i % 2 ? 0 : Math.PI / 2, 0, TAU); ctx.stroke();
    }
    [hl, hr].forEach(function (h) {
      ctx.beginPath(); ctx.arc(h.x, h.y - 6, 13, 0, TAU);
      ctx.lineWidth = 9; ctx.strokeStyle = OUT; ctx.stroke();
      ctx.lineWidth = 6; ctx.strokeStyle = '#c4ccd6'; ctx.stroke();
    });
  };

  Character.prototype._head = function (ctx, P) {
    var f = this.face, female = this.gender === 'female';
    ctx.save();
    ctx.translate(0, NECK_Y);
    ctx.rotate(this.headA.v);
    ctx.translate(0, -100);
    var hs = this.headSq.v;
    ctx.scale(2 - hs, hs);

    if (female) { // волосы сзади
      ctx.beginPath();
      ctx.moveTo(-102, 70);
      ctx.quadraticCurveTo(-128, -95, 0, -124);
      ctx.quadraticCurveTo(128, -95, 102, 70);
      ctx.quadraticCurveTo(112, 98, 80, 98);
      ctx.lineTo(-80, 98);
      ctx.quadraticCurveTo(-112, 98, -102, 70);
      ctx.closePath();
      fs(ctx, P.hair, 5);
    }
    if (!f) {
      ctx.beginPath(); ctx.arc(-RX + 2, 6, 17, 0, TAU); fs(ctx, SKIN);
      ctx.beginPath(); ctx.arc(RX - 2, 6, 17, 0, TAU); fs(ctx, SKIN);
    }

    ctx.beginPath(); ctx.ellipse(0, 0, RX, RY, 0, 0, TAU);
    if (f) {
      ctx.save(); ctx.clip();
      ctx.fillStyle = f.skin; ctx.fill();
      this._photo(ctx, f);
      ctx.restore();
      ctx.beginPath(); ctx.ellipse(0, 0, RX, RY, 0, 0, TAU);
      ctx.lineWidth = 5; ctx.strokeStyle = OUT; ctx.stroke();
      if (this.flinch > 0) this._painMarks(ctx);
    } else {
      fs(ctx, SKIN, 5);
      this._cartoonFace(ctx, P);
      if (female) {
        ctx.beginPath();
        ctx.moveTo(-92, -6);
        ctx.quadraticCurveTo(-96, -110, 0, -108);
        ctx.quadraticCurveTo(96, -110, 92, -6);
        ctx.quadraticCurveTo(74, -60, 32, -56);
        ctx.quadraticCurveTo(0, -74, -26, -50);
        ctx.quadraticCurveTo(-64, -64, -92, -6);
        ctx.closePath();
        fs(ctx, P.hair, 5);
      } else {
        ctx.beginPath(); ctx.ellipse(-82, -8, 14, 30, 0.15, 0, TAU); fs(ctx, P.hair, 4);
        ctx.beginPath(); ctx.ellipse(82, -8, 14, 30, -0.15, 0, TAU); fs(ctx, P.hair, 4);
        ctx.strokeStyle = P.hair; ctx.lineWidth = 7;
        ctx.beginPath(); ctx.moveTo(-80, -28); ctx.quadraticCurveTo(-20, -128, 72, -56); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-82, -14); ctx.quadraticCurveTo(-10, -122, 80, -38); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-76, -44); ctx.quadraticCurveTo(-30, -116, 44, -90); ctx.stroke();
      }
    }
    if (female) {
      ctx.beginPath(); ctx.arc(-RX + 4, 40, 9, 0, TAU); fs(ctx, '#ffd23f', 3);
      ctx.beginPath(); ctx.arc(RX - 4, 40, 9, 0, TAU); fs(ctx, '#ffd23f', 3);
    }

    // пятна на голове
    this.stains.forEach(function (s) { if (s.part === 'head') drawSplat(ctx, s); });

    // пот
    if (this.sweat > 0 || this._expr() === 'scared') {
      var dy = (this.t * 70) % 40;
      ctx.save(); ctx.globalAlpha = 0.9; ctx.translate(RX - 8, -46 + dy);
      ctx.beginPath(); ctx.moveTo(0, -12); ctx.quadraticCurveTo(10, 4, 0, 8); ctx.quadraticCurveTo(-10, 4, 0, -12);
      fs(ctx, '#8fdcff', 2.5); ctx.restore();
    }

    // повестка на лице
    if (this.paper > 0) {
      ctx.save();
      var drop = this.paper < 0.35 ? (0.35 - this.paper) * 900 : 0;
      ctx.translate(Math.sin(this.t * 20) * 2, 10 + drop);
      ctx.rotate(-0.12 + drop * 0.002);
      drawPaper(ctx, 150, 196);
      ctx.restore();
    }

    // звёздочки над головой
    if (this.stars > 0) {
      var k = Math.min(1, this.stars / 0.4);
      for (var i = 0; i < 5; i++) {
        var a = this.t * 4 + i * TAU / 5;
        ctx.save(); ctx.globalAlpha = k;
        starPath(ctx, Math.cos(a) * 92, -RY - 14 + Math.sin(a) * 18, 14, this.t * 3);
        fs(ctx, '#ffe23f', 3);
        ctx.restore();
      }
    }
    ctx.restore();
  };

  Character.prototype._photo = function (ctx, f) {
    var a = f.adj, S = 270 * a.s;
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(a.r);
    ctx.drawImage(f.img, -S / 2, -S / 2, S, S);
    if (f.eyes && this.blink > 0.05) {
      var b = this.blink;
      f.eyes.forEach(function (e) {
        var ex = (e.x - 0.5) * S, ey = (e.y - 0.5) * S, ew = Math.max(8, e.w * S);
        ctx.beginPath(); ctx.ellipse(ex, ey - ew * 0.12 * (1 - b), ew * 0.68, Math.max(1, ew * 0.42 * b), 0, 0, TAU);
        ctx.fillStyle = f.lid; ctx.fill();
        if (b > 0.6) {
          ctx.beginPath(); ctx.moveTo(ex - ew * 0.6, ey + ew * 0.05); ctx.quadraticCurveTo(ex, ey + ew * 0.3, ex + ew * 0.6, ey + ew * 0.05);
          ctx.strokeStyle = 'rgba(40,25,20,.75)'; ctx.lineWidth = 3; ctx.stroke();
        }
      });
    }
    ctx.restore();
    // мультяшный объём поверх фото
    var gr = ctx.createRadialGradient(-25, -35, 20, 0, 0, RY * 1.1);
    gr.addColorStop(0, 'rgba(255,255,255,0.10)');
    gr.addColorStop(1, 'rgba(0,0,0,0.18)');
    ctx.fillStyle = gr;
    ctx.fillRect(-RX, -RY, RX * 2, RY * 2);
  };

  Character.prototype._painMarks = function (ctx) {
    ctx.strokeStyle = '#ff2d2d'; ctx.lineWidth = 5;
    var x = 62, y = -78;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (d) {
      ctx.beginPath(); ctx.moveTo(x + d[0] * 5, y + d[1] * 5); ctx.quadraticCurveTo(x + d[0] * 6, y + d[1] * 14, x + d[0] * 15, y + d[1] * 15); ctx.stroke();
    });
  };

  Character.prototype._cartoonFace = function (ctx, P) {
    var ex = this._expr(), female = this.gender === 'female';
    // румянец
    ctx.fillStyle = 'rgba(255,90,110,.28)';
    ctx.beginPath(); ctx.ellipse(-52, 34, 18, 11, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(52, 34, 18, 11, 0, 0, TAU); ctx.fill();

    var self = this;
    [-1, 1].forEach(function (s) {
      var x = s * 32, y = -8;
      ctx.lineWidth = 4; ctx.strokeStyle = OUT;
      if (ex === 'dizzy') {
        ctx.beginPath();
        for (var i = 0; i < 30; i++) {
          var a = i * 0.6 + self.t * 6 * s, r = i * 0.55;
          ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        }
        ctx.stroke();
        return;
      }
      if (ex === 'pain') {
        ctx.beginPath(); ctx.moveTo(x - s * 14, y - 12); ctx.lineTo(x + s * 10, y); ctx.lineTo(x - s * 14, y + 12); ctx.stroke();
        return;
      }
      var ry = ex === 'scared' ? 26 : 23;
      ctx.beginPath(); ctx.ellipse(x, y, 19, ry, 0, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill();
      var pr = ex === 'scared' ? 6 : 9;
      ctx.beginPath(); ctx.arc(x + self.pupil * 8, y + 3, pr, 0, TAU); ctx.fillStyle = OUT; ctx.fill();
      ctx.beginPath(); ctx.arc(x + self.pupil * 8 - 3, y, 2.5, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill();
      var lid = Math.max(self.blink, ex === 'smug' ? 0.4 : ex === 'nervous' ? 0.15 : 0);
      if (lid > 0.02) {
        ctx.save();
        ctx.beginPath(); ctx.ellipse(x, y, 19, ry, 0, 0, TAU); ctx.clip();
        ctx.fillStyle = SKIN; ctx.fillRect(x - 22, y - ry - 2, 44, ry * 2 * lid + 2);
        ctx.beginPath(); ctx.moveTo(x - 20, y - ry + ry * 2 * lid); ctx.lineTo(x + 20, y - ry + ry * 2 * lid);
        ctx.lineWidth = 3; ctx.stroke();
        ctx.restore();
      }
      ctx.beginPath(); ctx.ellipse(x, y, 19, ry, 0, 0, TAU); ctx.lineWidth = 3.5; ctx.stroke();
    });

    // брови
    ctx.strokeStyle = female ? P.hair : '#4a2d18'; ctx.lineWidth = 6;
    var bw = { smug: [-4, 6], nervous: [6, -6], scared: [10, -10], pain: [-8, 8], dizzy: [0, 0] }[ex];
    [-1, 1].forEach(function (s) {
      var lift = ex === 'smug' && s === 1 ? -8 : 0;
      ctx.beginPath();
      ctx.moveTo(s * 14, -40 + lift + bw[0] * -1);
      ctx.lineTo(s * 48, -40 + lift + bw[1] * -1);
      ctx.stroke();
    });

    // нос
    ctx.beginPath(); ctx.ellipse(0, 22, 14, 11, 0, 0, TAU); fs(ctx, SKIN_D, 3);

    // усы
    if (!female) {
      ctx.fillStyle = '#4a2d18';
      ctx.beginPath();
      ctx.moveTo(0, 36);
      ctx.quadraticCurveTo(-18, 30, -34, 44); ctx.quadraticCurveTo(-18, 40, 0, 44);
      ctx.quadraticCurveTo(18, 40, 34, 44); ctx.quadraticCurveTo(18, 30, 0, 36);
      ctx.fill();
    }

    // рот
    var lip = female ? '#e0144c' : OUT;
    ctx.lineWidth = female ? 6 : 4.5; ctx.strokeStyle = lip;
    var my = 62;
    ctx.beginPath();
    if (ex === 'smug') { ctx.moveTo(-22, my - 2); ctx.quadraticCurveTo(2, my + 12, 26, my - 10); ctx.stroke(); }
    else if (ex === 'nervous') {
      ctx.moveTo(-22, my);
      for (var i = 1; i <= 6; i++) ctx.lineTo(-22 + i * 7.3, my + (i % 2 ? -4 : 4));
      ctx.stroke();
    } else if (ex === 'scared') { ctx.ellipse(0, my + 2, 12, 15, 0, 0, TAU); ctx.fillStyle = '#7a1020'; ctx.fill(); ctx.stroke(); }
    else if (ex === 'pain') {
      rr(ctx, -22, my - 8, 44, 18, 6); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
      ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-22, my + 1); ctx.lineTo(22, my + 1); ctx.stroke();
    } else {
      ctx.ellipse(0, my + 2, 16, 10, 0.2, 0, TAU); ctx.fillStyle = '#7a1020'; ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(6, my + 8, 7, 5, 0, 0, TAU); ctx.fillStyle = '#ff6b8a'; ctx.fill();
    }
  };

  g.CharacterKit = {
    Character: Character, Spring: Spring, rr: rr, fs: fs, starPath: starPath, bill: bill,
    drawPaper: drawPaper, drawSplat: drawSplat, makeLobes: makeLobes, PAL: PAL, OUT: OUT, RX: RX, RY: RY
  };
})(window);
