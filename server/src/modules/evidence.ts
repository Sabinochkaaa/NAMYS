import type { FastifyRequest } from 'fastify';
import { q, tx } from '../db.js';
import { config } from '../config.js';
import { sanitize, sha256hex, RejectedFile } from '../lib/sanitize.js';
import { scan } from '../lib/clamav.js';
import { encryptForOrg } from '../lib/envelope.js';
import { storage } from '../lib/storage.js';
import { orgPublicKey } from './common.js';

/*
 * Evidence (ТЗ v2.0, п. 5.1): приём → проверка размера → антивирус по исходному потоку →
 * определение типа по сигнатуре → очистка метаданных → повторная проверка результата →
 * SHA-256 исходника и результата + версии инструментов → шифрование ключом организации → приватное хранилище.
 * Исходный файл не сохраняется (ADR-0004): сотрудники видят очищенную производную копию с отметкой об этом.
 */
export interface Accepted { status: number; error?: string; kind?: string; fileId?: string; sha256?: string; verified?: boolean }

export async function acceptFile(req: FastifyRequest, reportId: string, messageId: string | null, limit: number): Promise<Accepted> {
  const count = await q<{ n: string }>(
    messageId ? 'SELECT count(*) n FROM report_files WHERE message_id=$1' : 'SELECT count(*) n FROM report_files WHERE report_id=$1 AND message_id IS NULL',
    [messageId ?? reportId],
  );
  if (Number(count.rows[0].n) >= limit) return { status: 400, error: 'too_many_files' };
  const orgPk = await orgPublicKey('reports');
  if (!orgPk) return { status: 503, error: 'not_configured' };
  // без антивируса файлы принимаются только в тестовом режиме, и это видно в карточке («не проверен»)
  if (!config.pilotMode && !config.clamavHost) return { status: 503, error: 'scan_unavailable' };

  const part = await req.file({ limits: { fileSize: config.maxFileMb * 1024 * 1024, files: 1 } }).catch(() => null);
  if (!part) return { status: 400, error: 'no_file' };
  const raw = await part.toBuffer().catch(() => null);
  if (!raw || part.file.truncated) return { status: 413, error: 'file_too_large' };
  if (raw.length === 0) return { status: 400, error: 'empty_file' };

  const shaOriginal = sha256hex(raw);
  let scanStatus: 'clean' | 'skipped';
  try {
    scanStatus = await scan(raw);
  } catch (e) {
    raw.fill(0);
    return (e as Error).message === 'infected' ? { status: 422, error: 'infected' } : { status: 503, error: 'scan_unavailable' };
  }

  let clean;
  try {
    clean = await sanitize(raw);
  } catch (e) {
    if (e instanceof RejectedFile) return { status: 415, error: e.message };
    return { status: 415, error: 'file_broken' };
  } finally {
    raw.fill(0);
  }
  if (!clean.processing.verified) {
    clean.data.fill(0);
    return { status: 415, error: 'metadata_not_removed' };
  }
  const shaClean = sha256hex(clean.data);
  // Исходное имя файла часто выдаёт автора (ФИО, дата, модель телефона) — не сохраняем его вовсе.
  // Сотрудник видит нейтральное «материал-<8 символов хеша>.<расширение>»; объект хранится под случайным UUID.
  const ext = (clean.mime.split('/')[1] ?? 'bin').replace(/[^a-z0-9]/gi, '').replace('jpeg', 'jpg').replace(/^plain$/, 'txt').slice(0, 8) || 'bin';
  const enc = encryptForOrg(clean.data, orgPk, `материал-${shaClean.slice(0, 8)}.${ext}`);
  clean.data.fill(0);
  const id = await tx(async (c) => {
    const f = await c.query<{ id: string }>(
      `INSERT INTO report_files(report_id, message_id, kind, mime, size_bytes, key_sealed, iv, name_ct, scan_status, sha256_original, sha256_clean, processing)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [reportId, messageId, clean.kind, clean.mime, enc.ct.length - 16, enc.keySealed, enc.iv, enc.nameCt, scanStatus, shaOriginal, shaClean, clean.processing],
    );
    await storage.put(f.rows[0].id, enc.ct, c);
    return f.rows[0].id;
  });
  return { status: 200, kind: clean.kind, fileId: id, sha256: shaClean, verified: true };
}
