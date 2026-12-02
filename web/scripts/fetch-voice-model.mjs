// Скачивает официальную модель распознавания Vosk (русская, small) при сборке Docker-образа
// и упаковывает её в web/dist/models/vosk-ru.tar.gz — в формат, который ждёт vosk-browser.
// Модель лежит на нашем сервере: браузер пользователя не обращается к сторонним сайтам.
// Если скачать не удалось, сборка не падает — голосовой помощник покажет «модель не установлена».
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import JSZip from 'jszip';

const URL_ = process.env.VOSK_MODEL_URL ?? 'https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip';
const OUT = path.resolve(import.meta.dirname, process.argv[2] ?? '../dist/models/vosk-ru.tar.gz');
const NEED = ['am/final.mdl', 'conf/model.conf', 'graph/HCLr.fst', 'graph/Gr.fst', 'ivector/final.ie'];

/** Минимальный ustar-архив (только обычные файлы и каталоги) */
function tar(entries) {
  const blocks = [];
  const header = (name, size, type) => {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100, 'utf8');
    h.write(type === '5' ? '0000755\0' : '0000644\0', 100);
    h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(size.toString(8).padStart(11, '0') + '\0', 124);
    h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136);
    h.write('        ', 148);
    h.write(type, 156);
    h.write('ustar\0', 257); h.write('00', 263);
    let sum = 0; for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    return h;
  };
  for (const e of entries) {
    if (e.dir) { blocks.push(header(e.name, 0, '5')); continue; }
    blocks.push(header(e.name, e.data.length, '0'), e.data);
    const pad = (512 - (e.data.length % 512)) % 512;
    if (pad) blocks.push(Buffer.alloc(pad));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

try {
  console.log(`голосовая модель: скачиваю ${URL_}`);
  const res = await fetch(URL_);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
  const entries = [];
  for (const [name, f] of Object.entries(zip.files).sort(([a], [b]) => a.localeCompare(b))) {
    if (name.length > 99) throw new Error(`слишком длинное имя: ${name}`);
    entries.push(f.dir ? { name, dir: true } : { name, data: await f.async('nodebuffer') });
  }
  for (const n of NEED) if (!entries.some((e) => e.name.endsWith('/' + n))) throw new Error(`в архиве нет ${n}`);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, zlib.gzipSync(tar(entries), { level: 9 }));
  console.log(`голосовая модель → ${OUT} (${(fs.statSync(OUT).size / 1e6).toFixed(1)} МБ)`);
} catch (e) {
  console.warn(`голосовая модель не установлена: ${e.message}. Помощник покажет это пользователю.`);
}
