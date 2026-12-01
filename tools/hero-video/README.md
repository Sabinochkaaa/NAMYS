# Видео первого экрана

`scene.html` — 3D-сцена «Весы правосудия» на three.js (латунные весы, библиотека, стопка книг,
конверт с сургучной печатью, лучи из окна, пыль, глубина резкости). Всё смоделировано кодом,
сторонних ассетов нет. Цикл 10 секунд, бесшовный.

Пересобрать видео:

```bash
cd tools/hero-video
ln -sfn ../../node_modules/three three
python3 -m http.server 8765 &
python3 render_all.py              # 300 кадров 1920×1080 в frames/
ffmpeg -framerate 30 -i frames/f%04d.png \
  -vf "eq=contrast=1.06:saturation=1.06,vignette=PI/5,noise=alls=5:allf=t,format=yuv420p" \
  -c:v libx264 -preset veryfast -crf 24 -movflags +faststart -an ../../web/public/media/hero.mp4
ffmpeg -i frames/f0000.png -vf "eq=contrast=1.06:saturation=1.06,vignette=PI/5" -q:v 4 ../../web/public/media/hero.jpg
```

Требуется: Node-зависимости проекта, Python 3 + Playwright, Chrome, ffmpeg.
