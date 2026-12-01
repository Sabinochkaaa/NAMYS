export class ApiError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

async function handle(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error');
  return data;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (path.startsWith('/api/admin')) headers['x-namys'] = '1';
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
    referrerPolicy: 'no-referrer',
  });
  return handle(res);
}

export async function uploadFile(path: string, file: Blob, name: string, headers: Record<string, string>) {
  const fd = new FormData();
  fd.append('file', file, name);
  const res = await fetch(path, { method: 'POST', body: fd, headers, credentials: 'same-origin' });
  return handle(res);
}

export function solvePow(challenge: string, difficulty: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./pow.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { resolve(e.data.nonce); w.terminate(); };
    w.onerror = (e) => { reject(e); w.terminate(); };
    w.postMessage({ challenge, difficulty });
  });
}

export interface PublicConfig {
  pilotMode: boolean;
  keys: { reports: string | null; contacts: string | null };
  maxFileMb: number;
  maxFiles: number;
  telegram: boolean;
  hero?: { video: boolean; image: boolean };
}
