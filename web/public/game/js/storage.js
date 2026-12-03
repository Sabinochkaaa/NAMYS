/* Статистика: нормализация ФИО + репозитории (localStorage сейчас, сервер — потом) */
(function (g) {
  'use strict';

  function capWord(w) {
    return w.split('-').map(function (p) { return p ? p.charAt(0).toUpperCase() + p.slice(1) : p; }).join('-');
  }

  /**
   * Приводит ФИО к единому виду:
   *  «  иванов   и.и. » → «Иванов И.И.»
   *  «И. И. ИВАНОВ»     → «Иванов И.И.»
   *  «петров-водкин к» → «Петров-Водкин К.»
   */
  function normalizeName(raw) {
    var s = String(raw || '').toLowerCase()
      .replace(/[^a-zа-яё\s.\-']/g, ' ')
      .replace(/\./g, '. ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) return '';
    var words = [], inits = [];
    s.split(' ').forEach(function (t) {
      var bare = t.replace(/\./g, '').replace(/^[-']+|[-']+$/g, '');
      if (!bare) return;
      if (bare.length === 1) inits.push(bare.toUpperCase() + '.');
      else words.push(capWord(bare));
    });
    var out = words.join(' ');
    if (inits.length) out = (out ? out + ' ' : '') + inits.join('');
    return out.slice(0, 80);
  }

  /** Ключ для сравнения: регистр и «ё» не важны */
  function nameKey(raw) {
    return normalizeName(raw).toLowerCase().replace(/ё/g, 'е');
  }

  function scoreOf(p) { return (p.picks || 0) * 5 + (p.punishments || 0); }

  function levelOf(score) {
    var L = g.LEVELS, idx = 0;
    for (var i = 0; i < L.length; i++) if (score >= L[i].min) idx = i;
    var next = L[idx + 1];
    var progress = next ? (score - L[idx].min) / (next.min - L[idx].min) : 1;
    return { index: idx, level: L[idx], next: next || null, progress: Math.max(0, Math.min(1, progress)) };
  }

  function favoriteTool(p) {
    var best = null, n = 0;
    Object.keys(p.tools || {}).forEach(function (k) { if (p.tools[k] > n) { n = p.tools[k]; best = k; } });
    return best;
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------- Интерфейс репозитория (все методы асинхронные) ----------
   *  list()                         → Promise<Person[]>
   *  get(name)                      → Promise<Person|null>
   *  recordPick(name, {avatar, gender}) → Promise<Person>
   *  recordPunishments(name, {toolId: count}) → Promise<Person>
   *  clear()                        → Promise<void>
   *  Person = { key, name, picks, punishments, tools:{}, avatar, gender, createdAt, updatedAt }
   */

  function LocalStatsRepository(ns) {
    this.ns = ns || 'nk_stats_v1';
    this.db = this._read();
  }
  LocalStatsRepository.prototype._read = function () {
    try {
      var d = JSON.parse(localStorage.getItem(this.ns));
      if (d && typeof d === 'object' && d.persons) return d;
    } catch (e) { /* повреждённые данные — начинаем заново */ }
    return { version: 1, persons: {} };
  };
  LocalStatsRepository.prototype._write = function () {
    try {
      localStorage.setItem(this.ns, JSON.stringify(this.db));
    } catch (e) {
      // Переполнение квоты: выбрасываем аватарки самых старых записей и пробуем ещё раз
      var list = Object.values(this.db.persons).sort(function (a, b) { return a.updatedAt - b.updatedAt; });
      for (var i = 0; i < list.length; i++) {
        if (list[i].avatar) {
          list[i].avatar = null;
          try { localStorage.setItem(this.ns, JSON.stringify(this.db)); return; } catch (e2) { /* дальше */ }
        }
      }
      console.warn('Не удалось сохранить статистику', e);
    }
  };
  LocalStatsRepository.prototype._ensure = function (name) {
    var key = nameKey(name);
    var p = this.db.persons[key];
    if (!p) {
      p = this.db.persons[key] = {
        key: key, name: normalizeName(name), picks: 0, punishments: 0, tools: {},
        avatar: null, gender: null, createdAt: Date.now(), updatedAt: Date.now()
      };
    }
    return p;
  };
  LocalStatsRepository.prototype.list = function () {
    var self = this;
    return Promise.resolve(Object.keys(self.db.persons).map(function (k) { return clone(self.db.persons[k]); }));
  };
  LocalStatsRepository.prototype.get = function (name) {
    var p = this.db.persons[nameKey(name)];
    return Promise.resolve(p ? clone(p) : null);
  };
  LocalStatsRepository.prototype.recordPick = function (name, opts) {
    opts = opts || {};
    var p = this._ensure(name);
    p.picks++;
    p.name = normalizeName(name);
    if (opts.avatar) p.avatar = opts.avatar;
    if (opts.gender) p.gender = opts.gender;
    p.updatedAt = Date.now();
    this._write();
    return Promise.resolve(clone(p));
  };
  LocalStatsRepository.prototype.recordPunishments = function (name, counts) {
    var p = this._ensure(name);
    Object.keys(counts || {}).forEach(function (k) {
      var n = counts[k] | 0;
      if (n <= 0) return;
      p.tools[k] = (p.tools[k] || 0) + n;
      p.punishments += n;
    });
    p.updatedAt = Date.now();
    this._write();
    return Promise.resolve(clone(p));
  };
  LocalStatsRepository.prototype.clear = function () {
    this.db = { version: 1, persons: {} };
    this._write();
    return Promise.resolve();
  };

  /**
   * Заготовка под общий сервер. Ожидаемый REST API:
   *   GET  {base}/persons                      → Person[]
   *   GET  {base}/persons/{key}                → Person | 404
   *   POST {base}/persons/{key}/picks          body: {name, avatar, gender} → Person
   *   POST {base}/persons/{key}/punishments    body: {name, counts:{tool:n}} → Person
   * Нормализация имён остаётся на клиенте (nameKey), сервер может продублировать её.
   */
  function RemoteStatsRepository(baseUrl) { this.base = String(baseUrl || '').replace(/\/$/, ''); }
  RemoteStatsRepository.prototype._req = function (path, body) {
    return fetch(this.base + path, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    } : undefined).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  };
  RemoteStatsRepository.prototype.list = function () { return this._req('/persons'); };
  RemoteStatsRepository.prototype.get = function (name) { return this._req('/persons/' + encodeURIComponent(nameKey(name))); };
  RemoteStatsRepository.prototype.recordPick = function (name, opts) {
    opts = opts || {};
    return this._req('/persons/' + encodeURIComponent(nameKey(name)) + '/picks',
      { name: normalizeName(name), avatar: opts.avatar || null, gender: opts.gender || null });
  };
  RemoteStatsRepository.prototype.recordPunishments = function (name, counts) {
    return this._req('/persons/' + encodeURIComponent(nameKey(name)) + '/punishments',
      { name: normalizeName(name), counts: counts });
  };
  RemoteStatsRepository.prototype.clear = function () { return Promise.reject(new Error('Очистка общего сервера не поддерживается')); };

  function createRepository(cfg) {
    cfg = cfg || {};
    if (cfg.type === 'remote') return new RemoteStatsRepository(cfg.baseUrl);
    return new LocalStatsRepository(cfg.namespace);
  }

  g.Stats = {
    normalizeName: normalizeName,
    nameKey: nameKey,
    scoreOf: scoreOf,
    levelOf: levelOf,
    favoriteTool: favoriteTool,
    createRepository: createRepository,
    LocalStatsRepository: LocalStatsRepository,
    RemoteStatsRepository: RemoteStatsRepository
  };
})(window);
