import type pg from 'pg';
import { q } from '../db.js';

/**
 * Хранилище зашифрованных файлов. На пилоте — таблица file_blobs в Postgres (один сервис на Railway).
 * Файлы приходят сюда уже зашифрованными, поэтому драйвер можно заменить на MinIO/S3
 * в собственном дата-центре, не меняя остальной код: достаточно реализовать эти две функции.
 */
export interface BlobStorage {
  put(fileId: string, data: Buffer, client: pg.PoolClient): Promise<void>;
  get(fileId: string): Promise<Buffer | null>;
}

export const dbStorage: BlobStorage = {
  async put(fileId, data, client) {
    await client.query('INSERT INTO file_blobs(file_id, data) VALUES ($1,$2)', [fileId, data]);
  },
  async get(fileId) {
    const r = await q<{ data: Buffer }>('SELECT data FROM file_blobs WHERE file_id=$1', [fileId]);
    return r.rows[0]?.data ?? null;
  },
};

export const storage: BlobStorage = dbStorage;
