import { trackAbort } from './memory';

export class ApiError extends Error {
  constructor(public status: number, public code: string, public fields: string[] = []) { super(code); }
}

/** Все ответы API обрабатываются здесь: без стектрейсов и внутренних подробностей в интерфейсе */
async function handle(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? (res.status >= 500 ? 'server' : 'generic'), data.fields ?? []);
  return data;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; token?: string; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (path.startsWith('/api/v1/staff')) headers['x-namys'] = '1';
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'network');
  }
  return handle(res);
}

/** Загрузка с прогрессом и отменой (XHR даёт событие progress, fetch — нет) */
export function uploadFile(path: string, file: Blob, name: string, headers: Record<string, string>, onProgress?: (p: number) => void) {
  return new Promise<any>((resolve, reject) => {
    const ctrl = new AbortController();
    const untrack = trackAbort(ctrl);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      untrack();
      let data: any = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* noop */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(xhr.status, data.error ?? (xhr.status === 413 ? 'file_too_large' : 'generic')));
    };
    xhr.onerror = () => { untrack(); reject(new ApiError(0, 'network')); };
    xhr.onabort = () => { untrack(); reject(new ApiError(0, 'aborted')); };
    ctrl.signal.addEventListener('abort', () => xhr.abort());
    const fd = new FormData();
    fd.append('file', file, name);
    xhr.send(fd);
  });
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
  env: 'development' | 'staging' | 'production';
  keys: { reports: string | null; contacts: string | null };
  maxFileMb: number;
  maxFiles: number;
  maxMediaSeconds: number;
  telegram: boolean;
  avScan: boolean;
  consentVersion: string;
}
