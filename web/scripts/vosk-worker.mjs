// Достаём код Web Worker из vosk-browser (он вшит в пакет как base64) и кладём отдельным файлом
// public/voice/vosk-worker.js. Так воркеру можно выдать собственную CSP с 'unsafe-eval' (нужен Emscripten/embind),
// не ослабляя политику самой страницы.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const src = fs.readFileSync(require.resolve('vosk-browser/dist/vosk.js'), 'utf8');
const m = src.match(/createBase64WorkerFactory\('([A-Za-z0-9+/=]+)'/);
if (!m) throw new Error('vosk-browser: не найден встроенный воркер');
const code = Buffer.from(m[1], 'base64').toString('utf8');
const body = code.substring(code.indexOf('\n', 10) + 1);
const out = path.resolve(import.meta.dirname, '../public/voice/vosk-worker.js');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, body);
console.log(`vosk worker → ${path.relative(process.cwd(), out)} (${(body.length / 1e6).toFixed(1)} МБ)`);
