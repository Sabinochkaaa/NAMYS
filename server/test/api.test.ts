/**
 * Сквозной тест API: подача → файл → вход по коду → переписка → удаление.
 * Требует TEST_DATABASE_URL (пустая база). В CI поднимается сервис postgres.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import sharp from 'sharp';
import sodium from 'libsodium-wrappers-sumo';

const DB = process.env.TEST_DATABASE_URL;
const run = DB ? describe : describe.skip;

run('API', () => {
  let app: any;
  let q: any;
  let org: { publicKey: Uint8Array; privateKey: Uint8Array };
  const b64 = (u: Uint8Array) => sodium.to_base64(u, sodium.base64_variants.ORIGINAL);
  const seal = (s: string, pk: Uint8Array) => b64(sodium.crypto_box_seal(sodium.from_string(s), pk));

  beforeAll(async () => {
    process.env.DATABASE_URL = DB;
    const db = await import('../src/db.js');
    q = db.q;
    await db.migrate();
    await (await import('../src/lib/secrets.js')).initSecrets();
    await (await import('../src/lib/envelope.js')).sodiumReady();
    await sodium.ready;
    org = sodium.crypto_box_keypair();
    await q(`INSERT INTO org_keys(purpose, public_key, enc_private_key, kdf_salt, kdf_nonce, kdf_ops, kdf_mem)
             VALUES ('reports',$1,'x','x','x',3,134217728) ON CONFLICT (purpose) DO UPDATE SET public_key=EXCLUDED.public_key`, [b64(org.publicKey)]);
    app = await (await import('../src/app.js')).buildApp({ telegram: false, logger: false });
    await app.ready();
  });
  afterAll(async () => { await app?.close(); });

  async function pow() {
    const { challenge, difficulty } = (await app.inject({ url: '/api/pow' })).json();
    for (let n = 0; ; n++) {
      const h = crypto.createHash('sha256').update(`${challenge}:${n}`).digest();
      const bits = h[0] === 0 ? 8 + Math.clz32(h[1]) - 24 : Math.clz32(h[0]) - 24;
      if (bits >= difficulty) return { challenge, nonce: String(n) };
    }
  }

  const code = `NMS-${'TEST'}-${'ABCD'}-${crypto.randomBytes(2).toString('hex').toUpperCase().replace(/[01OI]/g, '2').padEnd(4, '9').slice(0, 4)}`;
  const authSecret = crypto.randomBytes(32).toString('hex');
  const reporter = () => sodium.crypto_box_seed_keypair(sodium.crypto_generichash(32, authSecret, null));
  let token = '';

  it('принимает обращение с PoW и отвергает без него', async () => {
    const body = {
      code, authSecret, reporterPk: b64(reporter().publicKey), category: 'bribe', sphere: 'health', region: 'astana',
      eventPeriod: 'март 2026', anonymity: 'anonymous', lang: 'ru', bodyCt: seal(JSON.stringify({ description: 'секретный текст обращения' }), org.publicKey),
    };
    const bad = await app.inject({ method: 'POST', url: '/api/reports', payload: { ...body, pow: { challenge: 'x.1.8.y', nonce: '1' } } });
    expect(bad.statusCode).toBe(400);
    const res = await app.inject({ method: 'POST', url: '/api/reports', payload: { ...body, pow: await pow() }, remoteAddress: '198.51.100.23' });
    expect(res.statusCode).toBe(200);
    const up = res.json().uploadToken;

    const img = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#123' } })
      .withExif({ IFD0: { Model: 'Pixel 9' } }).jpeg().toBuffer();
    const boundary = '----namys';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="IMG_20260301_Ivan.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
      img, Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const f = await app.inject({ method: 'POST', url: '/api/reports/files', payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'x-upload-token': up } });
    expect(f.statusCode).toBe(200);
  });

  it('ничего не знает о заявителе', async () => {
    const dump = JSON.stringify((await q('SELECT * FROM reports WHERE code=$1', [code])).rows);
    expect(dump).not.toContain('198.51.100.23');
    expect(dump).not.toContain('секретный текст');
    const blob = (await q('SELECT b.data FROM file_blobs b JOIN report_files f ON f.id=b.file_id JOIN reports r ON r.id=f.report_id WHERE r.code=$1', [code])).rows[0].data as Buffer;
    expect(blob.includes(Buffer.from('Pixel'))).toBe(false);
    expect(blob.includes(Buffer.from('JFIF'))).toBe(false); // файл зашифрован
    const created = (await q('SELECT created_at FROM reports WHERE code=$1', [code])).rows[0].created_at as Date;
    expect(created.getUTCMinutes()).toBe(0); // время округлено до часа
  });

  it('пускает только с верной фразой', async () => {
    const wrong = await app.inject({ method: 'POST', url: '/api/session', payload: { code, authSecret: 'a'.repeat(64) } });
    expect(wrong.statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/api/session', payload: { code, authSecret } });
    expect(ok.statusCode).toBe(200);
    token = ok.json().token;
    const me = await app.inject({ url: '/api/me/report', headers: { authorization: `Bearer ${token}` } });
    expect(me.json().status).toBe('received');
    expect(me.json().files).toBe(1);
  });

  it('переписка шифруется для обеих сторон', async () => {
    const r = reporter();
    const res = await app.inject({
      method: 'POST', url: '/api/me/messages', headers: { authorization: `Bearer ${token}` },
      payload: { ctOrg: seal('есть аудиозапись', org.publicKey), ctReporter: seal('есть аудиозапись', r.publicKey) },
    });
    expect(res.statusCode).toBe(200);
    const m = (await app.inject({ url: '/api/me/report', headers: { authorization: `Bearer ${token}` } })).json().messages[0];
    const plain = sodium.to_string(sodium.crypto_box_seal_open(sodium.from_base64(m.ct_reporter, sodium.base64_variants.ORIGINAL), r.publicKey, r.privateKey));
    expect(plain).toBe('есть аудиозапись');
  });

  it('админка закрыта без 2FA и CSRF-заголовка', async () => {
    expect((await app.inject({ url: '/api/admin/reports' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/admin/login', payload: {} })).statusCode).toBe(403);
  });

  it('заявитель удаляет обращение вместе с файлами', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/me/delete', headers: { authorization: `Bearer ${token}` }, payload: {} });
    expect(res.statusCode).toBe(200);
    expect((await q('SELECT count(*)::int n FROM reports WHERE code=$1', [code])).rows[0].n).toBe(0);
    expect((await q('SELECT count(*)::int n FROM file_blobs')).rows[0].n).toBe(0);
  });

  it('журнал нельзя изменить', async () => {
    await q(`INSERT INTO audit_log(action, prev_hash, hash) VALUES ('test','x','y')`);
    await expect(q(`DELETE FROM audit_log`)).rejects.toThrow(/append-only/);
    await expect(q(`UPDATE audit_log SET action='z'`)).rejects.toThrow(/append-only/);
  });
});
