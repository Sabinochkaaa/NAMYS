/*
 * Распознавание речи прямо на устройстве: Vosk (Kaldi) в WebAssembly + модель vosk-model-small-ru-0.22,
 * которая лежит на нашем сервере (/models/vosk-ru.tar.gz). Звук не покидает устройство — ни к нам, ни к третьим лицам.
 * Модель кэшируется библиотекой в IndexedDB «/vosk»; «Быстрый выход» удаляет этот кэш.
 */
import { onWipe } from './memory';

export const MODEL_URL = '/models/vosk-ru.tar.gz';

/*
 * iPhone/Safari запускают звук только по нажатию пользователя. Поэтому AudioContext создаётся
 * синхронно в обработчике нажатия (primeAudio), а распознавание потом использует этот же контекст.
 */
let shared: AudioContext | null = null;
export function primeAudio() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    shared ??= new AC();
    if (shared.state === 'suspended') void shared.resume();
    return shared;
  } catch { return null; }
}
export const audioSuspended = () => !!shared && shared.state !== 'running';
export const micSupported = () => !!navigator.mediaDevices?.getUserMedia;
type VoskModule = typeof import('vosk-browser');
type Model = Awaited<ReturnType<VoskModule['createModel']>>;
type Recognizer = InstanceType<Model['KaldiRecognizer']>;

let modelPromise: Promise<Model> | null = null;

/** Есть ли модель на сервере (в dev-сборке её может не быть) */
export async function modelAvailable() {
  try {
    const r = await fetch(MODEL_URL, { method: 'HEAD', cache: 'no-store' });
    return r.ok && Number(r.headers.get('content-length') ?? '1') > 1_000_000;
  } catch { return false; }
}

/*
 * Воркер Vosk берём отдельным файлом с нашего сервера, а не из blob: у файла своя CSP с 'unsafe-eval'
 * (нужно Emscripten), а страница остаётся со строгой политикой.
 */
const WORKER_URL = '/voice/vosk-worker.js';
export function loadModel() {
  modelPromise ??= import('vosk-browser').then((V) => {
    const Orig = window.Worker;
    window.Worker = class extends Orig {
      constructor(url: string | URL, opts?: WorkerOptions) { super(String(url).startsWith('blob:') ? WORKER_URL : url, opts); }
    } as typeof Worker;
    try { return V.createModel(new URL(MODEL_URL, location.origin).toString(), -1); } finally { window.Worker = Orig; }
  });
  modelPromise.catch(() => { modelPromise = null; });
  return modelPromise;
}

export interface Listener { stop(): void; feed(samples: Float32Array, rate: number): void; setGrammar(words: string[] | null): void }

/**
 * Запускает распознавание. onFinal — законченная фраза (строчными, без пунктуации), onPartial — промежуточный текст.
 * setGrammar(список фраз) — ограничить словарь (команды, категории, регионы): так распознавание намного точнее;
 * null — свободная диктовка. mic=false — без микрофона (для тестов: звук подаётся через feed()).
 */
export async function listen(onFinal: (text: string) => void, onPartial: (text: string) => void, muted: () => boolean, mic = true): Promise<Listener> {
  const model = await loadModel();
  let ctx: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let node: ScriptProcessorNode | null = null;
  const rate = mic ? (ctx = primeAudio() ?? new AudioContext()).sampleRate : 16000;
  const make = (grammar?: string[]) => {
    const r: Recognizer = grammar ? new model.KaldiRecognizer(rate, JSON.stringify([...grammar, '[unk]'])) : new model.KaldiRecognizer(rate);
    r.on('result', (m) => { if (active !== r) return; const text = (m as { result: { text: string } }).result.text?.replace(/\[unk\]/g, '').trim(); if (text && !muted()) onFinal(text); });
    r.on('partialresult', (m) => { if (active !== r) return; const p = (m as { result: { partial: string } }).result.partial; if (!muted()) onPartial(p ?? ''); });
    return r;
  };
  const free = make();
  let active: Recognizer = free;
  let limited: Recognizer | null = null;
  if (mic && ctx) {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 }, video: false });
    const src = ctx.createMediaStreamSource(stream);
    node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = (e) => { if (!muted()) { try { active.acceptWaveform(e.inputBuffer); } catch { /* noop */ } } };
    src.connect(node);
    node.connect(ctx.destination); // выход — тишина; без подключения ScriptProcessor не работает в Chrome
  }
  return {
    feed: (samples, r) => active.acceptWaveformFloat(samples, r),
    setGrammar: (words) => {
      if (limited) { try { limited.remove(); } catch { /* noop */ } limited = null; }
      if (words?.length) { limited = make(words.map(norm)); active = limited; } else active = free;
    },
    stop: () => {
      try { node?.disconnect(); } catch { /* noop */ }
      stream?.getTracks().forEach((t) => t.stop());
      if (ctx && ctx !== shared) ctx.close().catch(() => {});
      try { free.remove(); limited?.remove(); } catch { /* noop */ }
    },
  };
}

/** Удалить кэш модели с устройства */
export function forgetModel() {
  try { indexedDB.deleteDatabase('/vosk'); } catch { /* noop */ }
}
onWipe(forgetModel);

/* ---------------- разбор фраз ---------------- */
export const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const stem = (w: string) => (w.length > 5 ? w.slice(0, Math.max(4, w.length - 3)) : w);

/** Насколько фраза похожа на вариант: доля «корней» варианта, встретившихся во фразе */
export function score(phrase: string, option: string) {
  const ws = norm(phrase).split(' ');
  const os = norm(option).split(' ').filter((w) => w.length > 2 && !['область', 'город', 'обл'].includes(w));
  if (!os.length) return 0;
  let hit = 0;
  for (const o of os) if (ws.some((w) => w.startsWith(stem(o)) || stem(w) === stem(o))) hit++;
  return hit / os.length;
}

export function pick<T extends string>(phrase: string, options: Record<T, string[]>): T | null {
  let best: T | null = null, bestScore = 0;
  for (const [key, variants] of Object.entries(options) as [T, string[]][]) {
    for (const v of variants) {
      const s = score(phrase, v);
      if (s > bestScore) { bestScore = s; best = key; }
    }
  }
  return bestScore >= 0.5 ? best : null;
}

export const has = (phrase: string, ...words: string[]) => { const p = ` ${norm(phrase)} `; return words.some((w) => p.includes(` ${w}`)); };

// для автотестов: подать заранее записанный звук без микрофона
(window as unknown as { __namysVoice?: unknown }).__namysVoice = { listen, loadModel };
