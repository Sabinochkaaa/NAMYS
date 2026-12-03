/* Экраны, загрузка фото, ФИО с подсказками, рейтинг */
(function (g) {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var K = g.CharacterKit;
  var repo = Stats.createRepository(APP_CONFIG.storage);
  var TOOL_BY_ID = {};
  TOOLS.forEach(function (t) { TOOL_BY_ID[t.id] = t; });

  var state = { gender: 'male', face: null, name: '', screen: 'start', cache: [] };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function plural(n, f) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return f[2];
    if (b > 1 && b < 5) return f[1];
    if (b === 1) return f[0];
    return f[2];
  }
  function refreshCache() { return repo.list().then(function (l) { state.cache = l || []; return state.cache; }).catch(function () { return state.cache; }); }

  // ---------- навигация ----------
  function show(screen) {
    state.screen = screen;
    $$('.screen').forEach(function (s) { s.classList.toggle('active', s.id === 'screen-' + screen); });
    $$('.tab').forEach(function (t) {
      var on = t.dataset.screen === screen || (screen === 'game' && t.dataset.screen === 'start');
      t.classList.toggle('active', on);
    });
    document.body.classList.toggle('in-game', screen === 'game');
    if (screen !== 'game') { game.stop(); flush(); }
    if (screen === 'start') startPreviewLoop();
    if (screen === 'rating') renderRating();
  }
  $$('.tab').forEach(function (t) {
    t.addEventListener('click', function () {
      Sfx.click();
      if (t.dataset.screen === 'start' && state.screen === 'game') return;
      show(t.dataset.screen);
    });
  });

  // ---------- звук ----------
  var soundBtn = $('#btn-sound');
  function syncSound() { soundBtn.textContent = Sfx.enabled ? '🔊' : '🔇'; soundBtn.title = Sfx.enabled ? 'Выключить звук' : 'Включить звук'; }
  soundBtn.addEventListener('click', function () { Sfx.setEnabled(!Sfx.enabled); syncSound(); Sfx.click(); });
  syncSound();

  // ---------- выбор персонажа + живые превью ----------
  var cardChars = {}, previewChar = null, previewRunning = false;
  $$('.card').forEach(function (card) {
    var gnd = card.dataset.gender;
    cardChars[gnd] = { ch: new K.Character(gnd), cv: card.querySelector('canvas') };
    card.addEventListener('click', function () {
      state.gender = gnd;
      $$('.card').forEach(function (c) { c.classList.toggle('selected', c === card); c.setAttribute('aria-pressed', c === card); });
      previewChar = makePreviewChar();
      Sfx.pop();
    });
  });
  function makePreviewChar() {
    var c = new K.Character(state.gender);
    c.face = state.face;
    return c;
  }
  previewChar = makePreviewChar();

  function drawCard(o) {
    var ctx = o.cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, o.cv.width, o.cv.height);
    ctx.setTransform(0.62, 0, 0, 0.62, o.cv.width / 2, o.cv.height - 22);
    o.ch.drawLocal(ctx);
  }
  var fp = $('#face-preview');
  function drawPreview() {
    var ctx = fp.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    var gr = ctx.createLinearGradient(0, 0, 0, fp.height);
    gr.addColorStop(0, '#ffe08a'); gr.addColorStop(1, '#ffb347');
    ctx.fillStyle = gr; ctx.fillRect(0, 0, fp.width, fp.height);
    ctx.setTransform(1.05, 0, 0, 1.05, fp.width / 2, fp.height / 2 + 300 * 1.05 - 10);
    previewChar.drawLocal(ctx);
  }
  function startPreviewLoop() {
    if (previewRunning) return;
    previewRunning = true;
    var last = performance.now();
    (function tick(now) {
      if (state.screen !== 'start') { previewRunning = false; return; }
      var dt = Math.min(0.05, (now - last) / 1000); last = now;
      Object.keys(cardChars).forEach(function (k) { cardChars[k].ch.update(dt); drawCard(cardChars[k]); });
      previewChar.update(dt);
      drawPreview();
      requestAnimationFrame(tick);
    })(last);
  }

  // ---------- загрузка фото ----------
  var fileInput = $('#file'), faceStatus = $('#face-status'), faceControls = $('#face-controls');
  var sliders = { x: $('#adj-x'), y: $('#adj-y'), s: $('#adj-s'), r: $('#adj-r') };
  function syncSliders() {
    if (!state.face) return;
    var a = state.face.adj;
    sliders.x.value = a.x; sliders.y.value = a.y; sliders.s.value = a.s; sliders.r.value = Math.round(a.r * 180 / Math.PI);
  }
  Object.keys(sliders).forEach(function (k) {
    sliders[k].addEventListener('input', function () {
      if (!state.face) return;
      var v = parseFloat(sliders[k].value);
      state.face.adj[k] = k === 'r' ? v * Math.PI / 180 : v;
    });
  });
  $('#adj-reset').addEventListener('click', function () {
    if (!state.face) return;
    state.face.adj = Object.assign({}, state.face.adj0);
    syncSliders();
  });
  $('#face-remove').addEventListener('click', function () {
    state.face = null; previewChar.face = null;
    faceControls.hidden = true; fileInput.value = '';
    faceStatus.textContent = 'Фото убрано. Будет мультяшное лицо.';
    faceStatus.className = 'hint';
  });
  fileInput.addEventListener('change', function () {
    var file = fileInput.files && fileInput.files[0];
    if (!file) return;
    if (!/^image\/(jpeg|png)$/.test(file.type)) {
      faceStatus.textContent = 'Нужен файл JPEG или PNG.'; faceStatus.className = 'hint error-text'; return;
    }
    faceStatus.className = 'hint loading';
    faceStatus.textContent = 'Читаем фото…';
    var src;
    FaceTool.readFile(file).then(function (cv) {
      src = cv;
      return FaceTool.detect(cv, function (t) { faceStatus.textContent = t; });
    }).then(function (det) {
      state.face = FaceTool.buildFace(src, det);
      previewChar.face = state.face;
      faceControls.hidden = false;
      syncSliders();
      faceStatus.className = 'hint ' + (det.source === 'none' ? 'warn-text' : 'ok-text');
      faceStatus.textContent = det.source === 'none'
        ? 'Лицо не нашлось автоматически — подстройте вручную ползунками.'
        : '✅ Лицо найдено и вырезано по овалу. Можно подправить.';
    }).catch(function (e) {
      console.error(e);
      faceStatus.className = 'hint error-text';
      faceStatus.textContent = 'Не удалось обработать фото: ' + e.message;
    });
  });

  // перетаскивание и масштаб лица прямо в превью
  (function () {
    var drag = null;
    function k() { return 1.05 * fp.getBoundingClientRect().width / fp.width; }
    fp.addEventListener('pointerdown', function (e) {
      if (!state.face) return;
      drag = { x: e.clientX, y: e.clientY, ax: state.face.adj.x, ay: state.face.adj.y };
      fp.setPointerCapture(e.pointerId);
    });
    fp.addEventListener('pointermove', function (e) {
      if (!drag || !state.face) return;
      state.face.adj.x = Math.max(-90, Math.min(90, drag.ax + (e.clientX - drag.x) / k()));
      state.face.adj.y = Math.max(-90, Math.min(90, drag.ay + (e.clientY - drag.y) / k()));
      syncSliders();
    });
    fp.addEventListener('pointerup', function () { drag = null; });
    fp.addEventListener('pointercancel', function () { drag = null; });
    fp.addEventListener('wheel', function (e) {
      if (!state.face) return;
      e.preventDefault();
      state.face.adj.s = Math.max(0.5, Math.min(2.2, state.face.adj.s * Math.exp(-e.deltaY * 0.001)));
      syncSliders();
    }, { passive: false });
  })();

  // ---------- ФИО ----------
  var fio = $('#fio'), sug = $('#suggest'), fioCount = $('#fio-count'), fioNorm = $('#fio-norm');
  var sugIndex = -1, sugItems = [];
  function personByName(name) {
    var key = Stats.nameKey(name);
    for (var i = 0; i < state.cache.length; i++) if (state.cache[i].key === key) return state.cache[i];
    return null;
  }
  function updateFioInfo() {
    var norm = Stats.normalizeName(fio.value);
    fioNorm.textContent = norm && norm !== fio.value.trim() ? 'Будет записан как: ' + norm : '';
    if (!norm) { fioCount.textContent = 'Введите ФИО, чтобы увидеть статистику'; fioCount.classList.remove('hot'); return; }
    var p = personByName(norm), n = p ? p.picks : 0;
    fioCount.textContent = n
      ? 'Этого персонажа выбирали уже ' + n + ' ' + plural(n, ['раз', 'раза', 'раз'])
      : 'Этого персонажа выбирали уже 0 раз — вы первый!';
    fioCount.classList.toggle('hot', n > 0);
  }
  function renderSuggest() {
    var q = Stats.nameKey(fio.value);
    sugItems = !q ? [] : state.cache
      .filter(function (p) { return p.key.indexOf(q) !== -1 && p.key !== q; })
      .sort(function (a, b) { return (a.key.indexOf(q) === 0 ? -1 : 0) - (b.key.indexOf(q) === 0 ? -1 : 0) || b.picks - a.picks; })
      .slice(0, 6);
    sugIndex = -1;
    if (!sugItems.length) { sug.hidden = true; sug.innerHTML = ''; return; }
    sug.innerHTML = sugItems.map(function (p, i) {
      return '<li role="option" data-i="' + i + '">' + esc(p.name) + '<span>' + p.picks + ' ' + plural(p.picks, ['выбор', 'выбора', 'выборов']) + '</span></li>';
    }).join('');
    sug.hidden = false;
  }
  function chooseSuggest(i) {
    var p = sugItems[i]; if (!p) return;
    fio.value = p.name;
    sug.hidden = true;
    updateFioInfo();
  }
  fio.addEventListener('input', function () { renderSuggest(); updateFioInfo(); $('#start-error').hidden = true; fio.classList.remove('invalid'); });
  fio.addEventListener('focus', function () { refreshCache().then(renderSuggest); });
  fio.addEventListener('blur', function () {
    setTimeout(function () { sug.hidden = true; }, 150);
    var norm = Stats.normalizeName(fio.value);
    if (norm) fio.value = norm;
    updateFioInfo();
  });
  fio.addEventListener('keydown', function (e) {
    if (sug.hidden) { if (e.key === 'Enter') startGame(); return; }
    if (e.key === 'ArrowDown') { sugIndex = Math.min(sugItems.length - 1, sugIndex + 1); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sugIndex = Math.max(-1, sugIndex - 1); e.preventDefault(); }
    else if (e.key === 'Enter') { if (sugIndex >= 0) { chooseSuggest(sugIndex); e.preventDefault(); return; } sug.hidden = true; startGame(); return; }
    else if (e.key === 'Escape') { sug.hidden = true; return; }
    $$('#suggest li').forEach(function (li, i) { li.classList.toggle('active', i === sugIndex); });
  });
  sug.addEventListener('mousedown', function (e) {
    var li = e.target.closest('li'); if (!li) return;
    e.preventDefault(); chooseSuggest(+li.dataset.i);
  });

  // ---------- аватарки ----------
  function renderAvatar(gender, face, size) {
    size = size || 96;
    var c = document.createElement('canvas'); c.width = c.height = size;
    var ctx = c.getContext('2d');
    ctx.fillStyle = gender === 'female' ? '#ffd1e8' : '#cfe0ff';
    ctx.fillRect(0, 0, size, size);
    var ch = new K.Character(gender); ch.face = face || null; ch.blink = 0;
    var s = size / 250;
    ctx.setTransform(s, 0, 0, s, size / 2, size * 0.56 + 300 * s);
    ch.drawLocal(ctx);
    return c;
  }
  var defaultAvatars = {};
  function avatarSrc(p) {
    if (p.avatar) return p.avatar;
    var gk = p.gender === 'female' ? 'female' : 'male';
    if (!defaultAvatars[gk]) defaultAvatars[gk] = renderAvatar(gk, null, 96).toDataURL('image/png');
    return defaultAvatars[gk];
  }

  // ---------- игра ----------
  var game = new Game($('#game'));
  g.__nk = { game: game, repo: repo }; // для отладки из консоли
  var pending = {}, flushTimer = null;
  function flush() {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    var counts = pending; pending = {};
    if (!state.name || !Object.keys(counts).length) return;
    repo.recordPunishments(state.name, counts).catch(function (e) { console.warn(e); });
  }
  game.onHit = function (tool, total) {
    var el = $('#hud-hits');
    el.textContent = total;
    var box = $('#hud-counter');
    box.classList.remove('pop'); void box.offsetWidth; box.classList.add('pop');
    pending[tool] = (pending[tool] || 0) + 1;
    if (!flushTimer) flushTimer = setTimeout(flush, 1200);
  };
  g.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', function () { if (document.hidden) flush(); });

  // панель инструментов
  var toolbar = $('#toolbar');
  function cursorFor(icon) {
    var svg = "<svg xmlns='http://www.w3.org/2000/svg' width='48' height='48'><text x='4' y='38' font-size='34'>" + icon + '</text></svg>';
    return 'url("data:image/svg+xml;utf8,' + encodeURIComponent(svg) + '") 20 24, crosshair';
  }
  TOOLS.forEach(function (t) {
    var b = document.createElement('button');
    b.className = 'tool' + (t.id === game.tool ? ' active' : '');
    b.dataset.tool = t.id;
    b.title = t.name + ' — ' + t.hint;
    b.innerHTML = '<span class="ti">' + t.icon + '</span><span class="tl">' + t.name + '</span>';
    b.addEventListener('click', function () {
      game.tool = t.id;
      $$('.tool').forEach(function (x) { x.classList.toggle('active', x === b); });
      $('#game').style.cursor = cursorFor(t.icon);
      Sfx.click();
    });
    toolbar.appendChild(b);
  });
  $('#game').style.cursor = cursorFor(TOOL_BY_ID[game.tool].icon);
  // горячие клавиши 1–7
  document.addEventListener('keydown', function (e) {
    if (state.screen !== 'game' || e.target.tagName === 'INPUT') return;
    var n = parseInt(e.key, 10);
    if (n >= 1 && n <= TOOLS.length) toolbar.children[n - 1].click();
  });

  $('#zoom-in').addEventListener('click', function () { game.zoomBy(1.3); });
  $('#zoom-out').addEventListener('click', function () { game.zoomBy(1 / 1.3); });
  $('#zoom-reset').addEventListener('click', function () { game.resetZoom(); });
  $('#btn-back').addEventListener('click', function () { Sfx.click(); show('start'); });

  function startGame() {
    var norm = Stats.normalizeName(fio.value);
    var err = $('#start-error');
    if (!norm || norm.replace(/[^a-zа-яё]/gi, '').length < 2) {
      err.textContent = 'Введите ФИО персонажа (шаг 3).';
      err.hidden = false; fio.classList.add('invalid'); fio.focus();
      return;
    }
    Sfx.ac(); Sfx.knock();
    fio.value = norm;
    state.name = norm;
    var avatar = $('#save-avatar').checked && state.face ? renderAvatar(state.gender, state.face, 96).toDataURL('image/jpeg', 0.82) : null;
    repo.recordPick(norm, { avatar: avatar, gender: state.gender }).then(refreshCache).then(updateFioInfo);
    $('#hud-name').textContent = norm;
    $('#hud-hits').textContent = '0';
    show('game');
    game.start(state.gender, state.face);
    var toast = $('#hint-toast');
    toast.classList.remove('hide'); void toast.offsetWidth;
    setTimeout(function () { toast.classList.add('hide'); }, 4500);
  }
  $('#btn-start').addEventListener('click', startGame);

  // ---------- рейтинг ----------
  var sortState = { key: 'score', dir: -1 };
  function levelBar(lv) {
    var segs = '';
    for (var i = 0; i < LEVELS.length; i++) {
      var fill = i < lv.index ? 1 : i === lv.index ? Math.max(0.12, lv.progress) : 0;
      segs += '<i><b style="width:' + Math.round(fill * 100) + '%;background:' + LEVELS[Math.min(i, lv.index)].color + '"></b></i>';
    }
    return '<div class="lvl"><div class="lvl-name">' + lv.level.icon + ' ' + esc(lv.level.name) + '</div><div class="lvl-bar">' + segs + '</div></div>';
  }
  function renderLevels() {
    $('#levels').innerHTML = LEVELS.map(function (l, i) {
      return '<div class="level-chip" style="--c:' + l.color + '"><b>' + (i + 1) + '</b> ' + l.icon + ' ' + esc(l.name) + '<small>от ' + l.min + ' очк.</small></div>';
    }).join('') + '<p class="hint center">Очки = выборы × 5 + наказания</p>';
  }
  function enrich(list) {
    var rows = list.map(function (p) {
      var score = Stats.scoreOf(p);
      return { p: p, score: score, lv: Stats.levelOf(score), fav: Stats.favoriteTool(p) };
    });
    rows.sort(function (a, b) { return b.score - a.score || b.p.punishments - a.p.punishments; });
    rows.forEach(function (r, i) { r.rank = i + 1; });
    return rows;
  }
  function renderRating() {
    renderLevels();
    refreshCache().then(function (list) {
      var rows = enrich(list);
      var medals = ['🥇', '🥈', '🥉'];
      $('#top10').innerHTML = rows.slice(0, 10).map(function (r, i) {
        return '<div class="top-card' + (i < 3 ? ' podium' : '') + '">' +
          '<div class="rank">' + (medals[i] || ('#' + (i + 1))) + '</div>' +
          '<img src="' + avatarSrc(r.p) + '" alt="">' +
          '<div class="tc-name">' + esc(r.p.name) + '</div>' +
          '<div class="tc-lvl" style="--c:' + r.lv.level.color + '">' + r.lv.level.icon + ' ' + esc(r.lv.level.name) + '</div>' +
          '<div class="tc-score">' + r.score + ' очк.</div></div>';
      }).join('') || '<p class="hint">Здесь появятся самые «наказанные» персонажи.</p>';

      var q = Stats.nameKey($('#search').value);
      var filtered = rows.filter(function (r) {
        if (!q) return true;
        var surname = r.p.key.split(' ')[0];
        return surname.indexOf(q) === 0 || r.p.key.indexOf(q) !== -1;
      });
      var k = sortState.key, d = sortState.dir;
      filtered.sort(function (a, b) {
        var va, vb;
        switch (k) {
          case 'name': return d * a.p.name.localeCompare(b.p.name, 'ru');
          case 'picks': va = a.p.picks; vb = b.p.picks; break;
          case 'punishments': va = a.p.punishments; vb = b.p.punishments; break;
          case 'fav': return d * String(a.fav ? TOOL_BY_ID[a.fav].name : 'я').localeCompare(b.fav ? TOOL_BY_ID[b.fav].name : 'я', 'ru');
          case 'rank': va = -a.rank; vb = -b.rank; break;
          default: va = a.score; vb = b.score;
        }
        return d * (va - vb);
      });
      $('#rating-body').innerHTML = filtered.map(function (r) {
        var fav = r.fav ? TOOL_BY_ID[r.fav] : null;
        return '<tr><td class="num">' + r.rank + '</td>' +
          '<td><img class="mini" src="' + avatarSrc(r.p) + '" alt=""></td>' +
          '<td class="nm">' + esc(r.p.name) + '</td>' +
          '<td class="num">' + r.p.picks + '</td>' +
          '<td class="num">' + r.p.punishments + '</td>' +
          '<td>' + (fav ? fav.icon + ' ' + esc(fav.name) + ' <small>×' + r.p.tools[r.fav] + '</small>' : '—') + '</td>' +
          '<td>' + levelBar(r.lv) + '<small class="pts">' + r.score + ' очк.</small></td></tr>';
      }).join('');
      $('#rating-empty').hidden = rows.length > 0;
      $$('.rating-table th[data-sort]').forEach(function (th) {
        th.classList.toggle('sorted', th.dataset.sort === k);
        th.dataset.dir = th.dataset.sort === k ? (d > 0 ? '▲' : '▼') : '';
      });
    });
  }
  $$('.rating-table th[data-sort]').forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.dataset.sort;
      if (sortState.key === key) sortState.dir *= -1;
      else { sortState.key = key; sortState.dir = (key === 'name' || key === 'fav' || key === 'rank') ? 1 : -1; }
      renderRating();
    });
  });
  $('#search').addEventListener('input', renderRating);
  $('#btn-clear').addEventListener('click', function () {
    if (!confirm('Удалить всю статистику на этом устройстве? Это нельзя отменить.')) return;
    repo.clear().then(function () { renderRating(); updateFioInfo(); }).catch(function (e) { alert(e.message); });
  });

  // старт
  refreshCache().then(updateFioInfo);
  startPreviewLoop();
})(window);
