/* Поиск и вырезание лица. Всё выполняется локально в браузере. */
(function (g) {
  'use strict';

  function withTimeout(p, ms) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { rej(new Error('timeout')); }, ms);
      p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
    });
  }

  var FaceTool = {
    _loading: null,

    loadLib: function () {
      if (this._loading) return this._loading;
      var cfg = g.APP_CONFIG.face, self = this;
      this._loading = new Promise(function (res, rej) {
        if (g.faceapi) return res(g.faceapi);
        var s = document.createElement('script');
        s.src = cfg.libUrl;
        s.async = true;
        s.onload = function () { g.faceapi ? res(g.faceapi) : rej(new Error('faceapi missing')); };
        s.onerror = function () { rej(new Error('Не удалось загрузить face-api')); };
        document.head.appendChild(s);
      }).then(function (fa) {
        return Promise.all([
          fa.nets.tinyFaceDetector.loadFromUri(cfg.modelUrl),
          fa.nets.faceLandmark68TinyNet.loadFromUri(cfg.modelUrl)
        ]).then(function () { return fa; });
      });
      this._loading.catch(function () { self._loading = null; });
      return this._loading;
    },

    /** Читает JPEG/PNG в canvas (не больше 1200px по длинной стороне) */
    readFile: function (file) {
      return new Promise(function (res, rej) {
        var url = URL.createObjectURL(file), img = new Image();
        img.onload = function () {
          var k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.naturalWidth * k));
          c.height = Math.max(1, Math.round(img.naturalHeight * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          URL.revokeObjectURL(url);
          res(c);
        };
        img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('Не удалось прочитать изображение')); };
        img.src = url;
      });
    },

    /** Ищет лицо: face-api.js → встроенный FaceDetector → центр кадра */
    detect: function (cv, onStatus) {
      var self = this;
      function say(t) { if (onStatus) onStatus(t); }
      say('Загружаем нейросеть распознавания лиц…');
      return withTimeout(self.loadLib(), 30000).then(function (fa) {
        say('Ищем лицо…');
        return fa.detectSingleFace(cv, new fa.TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.35 }))
          .withFaceLandmarks(true)
          .then(function (r) {
            if (!r) return null;
            var b = r.detection.box, lm = r.landmarks;
            function eye(pts) {
              var x = 0, y = 0, minX = Infinity, maxX = -Infinity;
              pts.forEach(function (p) { x += p.x; y += p.y; minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); });
              return { x: x / pts.length, y: y / pts.length, w: maxX - minX };
            }
            return { source: 'face-api', box: { x: b.x, y: b.y, w: b.width, h: b.height },
              eyes: [eye(lm.getLeftEye()), eye(lm.getRightEye())] };
          });
      }).catch(function (e) { console.warn('face-api:', e); return null; })
        .then(function (res) {
          if (res) return res;
          if (!('FaceDetector' in g)) return null;
          try {
            var fd = new g.FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
            return fd.detect(cv).then(function (faces) {
              if (!faces.length) return null;
              var b = faces[0].boundingBox;
              var eyes = (faces[0].landmarks || []).filter(function (l) { return l.type === 'eye'; })
                .map(function (l) { return { x: l.locations[0].x, y: l.locations[0].y, w: b.width * 0.2 }; });
              return { source: 'native', box: { x: b.x, y: b.y, w: b.width, h: b.height }, eyes: eyes.length === 2 ? eyes : null };
            }).catch(function () { return null; });
          } catch (e) { return null; }
        })
        .then(function (res) {
          if (res) return res;
          var s = Math.min(cv.width, cv.height) * 0.5;
          return { source: 'none', eyes: null,
            box: { x: (cv.width - s) / 2, y: Math.max(0, cv.height * 0.32 - s / 2), w: s, h: s } };
        });
    },

    /** Вырезает квадрат вокруг лица, считает цвет кожи и положение глаз */
    buildFace: function (src, det) {
      var b = det.box;
      var side = Math.max(b.w, b.h) * 1.7;
      var cx = b.x + b.w / 2, cy = b.y + b.h * 0.42;
      var sx = cx - side / 2, sy = cy - side / 2;
      var N = 320;
      var c = document.createElement('canvas');
      c.width = c.height = N;
      var x = c.getContext('2d');
      // рисуем по частям, чтобы корректно обрабатывать выход за края фото
      var ix0 = Math.max(0, sx), iy0 = Math.max(0, sy);
      var ix1 = Math.min(src.width, sx + side), iy1 = Math.min(src.height, sy + side);
      if (ix1 > ix0 && iy1 > iy0) {
        x.drawImage(src, ix0, iy0, ix1 - ix0, iy1 - iy0,
          (ix0 - sx) / side * N, (iy0 - sy) / side * N, (ix1 - ix0) / side * N, (iy1 - iy0) / side * N);
      }

      // цвет кожи — среднее по щекам
      var fy = ((b.y + b.h * 0.62) - sy) / side;
      var skin = [0, 0, 0], cnt = 0;
      [0.36, 0.64].forEach(function (fx) {
        try {
          var d = x.getImageData(Math.round(fx * N) - 8, Math.round(fy * N) - 8, 16, 16).data;
          for (var i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 200) continue;
            skin[0] += d[i]; skin[1] += d[i + 1]; skin[2] += d[i + 2]; cnt++;
          }
        } catch (e) { /* ignore */ }
      });
      if (cnt) skin = skin.map(function (v) { return Math.round(v / cnt); });
      else skin = [240, 200, 165];

      var eyes = det.eyes ? det.eyes.map(function (e) {
        return { x: (e.x - sx) / side, y: (e.y - sy) / side, w: e.w / side };
      }) : null;

      // автоматически выравниваем наклон головы по глазам
      var r = 0;
      if (eyes) {
        var L = eyes[0].x < eyes[1].x ? eyes[0] : eyes[1], R = eyes[0].x < eyes[1].x ? eyes[1] : eyes[0];
        r = -Math.atan2(R.y - L.y, R.x - L.x);
        r = Math.max(-0.5, Math.min(0.5, r));
      }

      return {
        img: c,
        eyes: eyes,
        source: det.source,
        skin: 'rgb(' + skin.join(',') + ')',
        lid: 'rgb(' + skin.map(function (v) { return Math.round(v * 0.88); }).join(',') + ')',
        adj: { x: 0, y: -4, s: 1, r: r },
        adj0: { x: 0, y: -4, s: 1, r: r }
      };
    }
  };

  g.FaceTool = FaceTool;
})(window);
