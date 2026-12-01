import { sha256 } from '@noble/hashes/sha2.js';

// Поиск nonce для proof-of-work в отдельном потоке, чтобы не блокировать интерфейс
self.onmessage = (e: MessageEvent<{ challenge: string; difficulty: number }>) => {
  const { challenge, difficulty } = e.data;
  const enc = new TextEncoder();
  const fullBytes = Math.floor(difficulty / 8);
  const restMask = 0xff << (8 - (difficulty % 8)) & 0xff;
  for (let nonce = 0; nonce < 1e9; nonce++) {
    const h = sha256(enc.encode(`${challenge}:${nonce}`));
    let ok = true;
    for (let i = 0; i < fullBytes; i++) if (h[i] !== 0) { ok = false; break; }
    if (ok && restMask && (h[fullBytes] & restMask) !== 0) ok = false;
    if (ok) {
      (self as unknown as Worker).postMessage({ nonce: String(nonce) });
      return;
    }
  }
};
