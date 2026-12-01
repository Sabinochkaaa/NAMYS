/**
 * Интеграционные и security-тесты API v1 (ТЗ v2.0, п. 16).
 * Требует TEST_DATABASE_URL (пустая база; тест сам применяет миграции).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import net from 'node:net';
import { Writable } from 'node:stream';
import sharp from 'sharp';
import JSZip from 'jszip';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import sodium from 'libsodium-wrappers-sumo';
import { hash as argonHash } from '@node-rs/argon2';
import { generate as totpGenerate, generateSecret } from 'otplib';

const DB = process.env.TEST_DATABASE_URL;
const run = DB ? describe : describe.skip;

run('API v1', () => {
  let app: any;
  let q: any;
  let config: any;
  let org: { publicKey: Uint8Array; privateKey: Uint8Array };
  let orgContacts: { publicKey: Uint8Array; privateKey: Uint8Array };
  const logs: string[] = [];
  const b64 = (u: Uint8Array) => sodium.to_base64(u, sodium.base64_variants.ORIGINAL);
  const seal = (s: string, pk: Uint8Array) => b64(sodium.crypto_box_seal(sodium.from_string(s), pk));
  const IP = '198.51.100.23';
  let CONSENT = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = DB;
    const db = await import('../src/db.js');
    q = db.q;
    await q('DROP SCHEMA public CASCADE');
    await q('CREATE SCHEMA public');
    await db.migrate();
    await (await import('../src/lib/secrets.js')).initSecrets();
    await (await import('../src/lib/envelope.js')).sodiumReady();
    config = (await import('../src/config.js')).config;
    CONSENT = (await import('../src/constants.js')).CONSENT_VERSION;
    await sodium.ready;
    org = sodium.crypto_box_keypair();
    orgContacts = sodium.crypto_box_keypair();
    for (const [p, k] of [['reports', org], ['contacts', orgContacts]] as const) {
      await q(`INSERT INTO org_keys(purpose, public_key, enc_private_key, kdf_salt, kdf_nonce, kdf_ops, kdf_mem) VALUES ($1,$2,'x','x','x',3,134217728)`, [p, b64(k.publicKey)]);
    }
    const sink = new Writable({ write(chunk, _e, cb) { logs.push(chunk.toString()); cb(); } });
    app = await (await import('../src/app.js')).buildApp({ telegram: false, logger: true, logStream: sink });
    await app.ready();
  });
  afterAll(async () => { await app?.close(); });

  async function pow() {
    const { challenge, difficulty } = (await app.inject({ url: '/api/v1/pow' })).json();
    for (let n = 0; ; n++) {
      const h = crypto.createHash('sha256').update(`${challenge}:${n}`).digest();
      const bits = h[0] === 0 ? 8 + Math.clz32(h[1]) - 24 : Math.clz32(h[0]) - 24;
      if (bits >= difficulty) return { challenge, nonce: String(n) };
    }
  }
  const ALPH = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const rnd4 = () => Array.from(crypto.randomBytes(4), (b) => ALPH[b % 32]).join('');
  const newCode = () => `NMS-${rnd4()}-${rnd4()}-${rnd4()}`;

  interface Rep { code: string; authSecret: string; kp: { publicKey: Uint8Array; privateKey: Uint8Array }; uploadToken?: string; id?: string }
  async function submit(extra: Record<string, unknown> = {}, rep?: Rep) {
    const r: Rep = rep ?? { code: newCode(), authSecret: crypto.randomBytes(32).toString('hex'), kp: sodium.crypto_box_keypair() };
    const body = {
      code: r.code, authSecret: r.authSecret, reporterPk: b64(r.kp.publicKey), category: 'bribe', sphere: 'health', region: 'astana',
      eventPeriod: 'март 2026', anonymity: 'anonymous', consentVersion: CONSENT, lang: 'ru',
      bodyCt: seal(JSON.stringify({ description: 'секретный текст обращения про больницу' }), org.publicKey), pow: await pow(), ...extra,
    };
    const res = await app.inject({ method: 'POST', url: '/api/v1/reports', payload: body, remoteAddress: IP });
    if (res.statusCode === 200) {
      r.uploadToken = res.json().uploadToken;
      r.id = (await q('SELECT id FROM reports WHERE code=$1', [r.code])).rows[0].id;
    }
    return { res, rep: r };
  }
  function multipart(data: Buffer, filename: string, ctype: string) {
    const boundary = '----namys' + crypto.randomBytes(4).toString('hex');
    return {
      payload: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${ctype}\r\n\r\n`),
        data, Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    };
  }
  async function upload(token: string, data: Buffer, filename = 'file.bin', ctype = 'application/octet-stream') {
    const m = multipart(data, filename, ctype);
    return app.inject({ method: 'POST', url: '/api/v1/reports/files', payload: m.payload, headers: { ...m.headers, 'x-upload-token': token } });
  }

  // ---------- сотрудники ----------
  const staff: Record<string, { id: string; secret: string; cookie: string }> = {};
  async function makeStaff(name: string, role: string) {
    const secret = generateSecret();
    const { seal: sealSecret } = await import('../src/lib/secrets.js');
    const id = (await q(`INSERT INTO staff_users(email, display_name, role, password_hash, totp_secret, totp_enabled) VALUES ($1,$2,$3,$4,$5,true) RETURNING id`,
      [`${name}@test.local`, name, role, await argonHash('Correct-Horse-2026', { memoryCost: 19456, timeCost: 2, parallelism: 1 }), sealSecret(secret)])).rows[0].id;
    const login = await app.inject({ method: 'POST', url: '/api/v1/staff/login', headers: { 'x-namys': '1' }, payload: { email: `${name}@test.local`, password: 'Correct-Horse-2026' } });
    expect(login.statusCode).toBe(200);
    let cookie = String(login.headers['set-cookie']).split(';')[0];
    const v = await app.inject({ method: 'POST', url: '/api/v1/staff/totp/verify', headers: { 'x-namys': '1', cookie }, payload: { token: await totpGenerate({ secret }) } });
    expect(v.statusCode).toBe(200);
    cookie = String(v.headers['set-cookie']).split(';')[0];
    staff[name] = { id, secret, cookie };
  }
  const as = (name: string, method: string, url: string, payload?: unknown) =>
    app.inject({ method, url, payload, headers: { cookie: staff[name].cookie, 'x-namys': '1' } });
  async function stepUp(name: string) {
    // новый 30-секундный шаг TOTP мог не наступить — otplib допускает окно ±30 с
    const r = await as(name, 'POST', '/api/v1/staff/stepup', { token: await totpGenerate({ secret: staff[name].secret }) });
    expect(r.statusCode).toBe(200);
  }

  // =====================================================================
  let main: Rep;

  it('подача: без PoW — 400, с PoW — 200; неверная сфера и устаревшее согласие отклоняются', async () => {
    const bad = await submit({ pow: { challenge: 'x.1.8.y', nonce: '1' } });
    expect(bad.res.statusCode).toBe(400);
    expect((await submit({ sphere: 'nonexistent' })).res.statusCode).toBe(400);
    expect((await submit({ consentVersion: 'old' })).res.statusCode).toBe(409);
    const ok = await submit();
    expect(ok.res.statusCode).toBe(200);
    main = ok.rep;
  });

  it('идемпотентность: повтор с тем же кодом и секретом не создаёт дубль; чужой секрет — 409', async () => {
    const again = await submit({}, main);
    expect(again.res.statusCode).toBe(200);
    expect(again.res.json().repeated).toBe(true);
    expect((await q('SELECT count(*)::int n FROM reports WHERE code=$1', [main.code])).rows[0].n).toBe(1);
    const other = await submit({}, { ...main, authSecret: crypto.randomBytes(32).toString('hex') });
    expect(other.res.statusCode).toBe(409);
  });

  it('файлы: EXIF удаляется, хеши и версии инструментов записываются, файл зашифрован', async () => {
    const img = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#123' } })
      .withExif({ IFD0: { Model: 'Pixel 9', Artist: 'Ivan Petrov' } }).jpeg().toBuffer();
    const f = await upload(main.uploadToken!, img, 'IMG_20260301_Ivan.jpg', 'image/jpeg');
    expect(f.statusCode).toBe(200);
    const row = (await q('SELECT f.*, b.data FROM report_files f JOIN file_blobs b ON b.file_id=f.id WHERE f.report_id=$1', [main.id])).rows[0];
    expect(row.sha256_original).toBe(crypto.createHash('sha256').update(img).digest('hex'));
    expect(row.sha256_clean).toMatch(/^[0-9a-f]{64}$/);
    expect(row.sha256_clean).not.toBe(row.sha256_original);
    expect(row.processing.verified).toBe(true);
    expect(row.processing.tools.sharp).toBeTruthy();
    expect(row.data.includes(Buffer.from('Pixel'))).toBe(false);
    expect(row.data.includes(Buffer.from('JFIF'))).toBe(false);
    expect(JSON.stringify(row)).not.toContain('Ivan');
  });

  it('файлы: подменённый MIME, битый PDF, неразрешённый тип и пустой файл отклоняются', async () => {
    expect((await upload(main.uploadToken!, Buffer.from('<script>alert(1)</script>'.repeat(20)), 'photo.jpg', 'image/jpeg')).statusCode).toBe(415);
    expect((await upload(main.uploadToken!, Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(400)]), 'doc.pdf', 'application/pdf')).statusCode).toBe(415);
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]);
    expect((await upload(main.uploadToken!, exe, 'x.exe', 'application/octet-stream')).statusCode).toBe(415);
    expect((await upload(main.uploadToken!, Buffer.alloc(0), 'empty.png', 'image/png')).statusCode).toBe(400);
  });

  it('файлы: полиглот JPEG+ZIP пересобирается без приложенной полезной нагрузки', async () => {
    const zip = new JSZip(); zip.file('payload.txt', 'EVIL-PAYLOAD-MARKER');
    const jpg = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#f00' } }).jpeg().toBuffer();
    const poly = Buffer.concat([jpg, await zip.generateAsync({ type: 'nodebuffer' })]);
    const { sanitize } = await import('../src/lib/sanitize.js');
    const out = await sanitize(poly);
    expect(out.data.includes(Buffer.from('EVIL-PAYLOAD-MARKER'))).toBe(false);
    expect(out.data.includes(Buffer.from('payload.txt'))).toBe(false);
  });

  it('файлы: zip-бомба в DOCX отклоняется до распаковки', async () => {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('word/document.xml', '<w:document/>');
    zip.file('word/bomb.bin', Buffer.alloc(80 * 1024 * 1024));
    const docx = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
    const { sanitize } = await import('../src/lib/sanitize.js');
    await expect(sanitize(docx)).rejects.toThrow(/archive_too_large|type_not_allowed|unknown_type/);
  });

  it('файлы: из PDF удаляются автор, JavaScript и автозапуск', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.setAuthor('Иван Секретов');
    const js = doc.context.obj({ S: 'JavaScript', JS: PDFString.of('app.alert(1)') });
    doc.catalog.set(PDFName.of('OpenAction'), js);
    const { sanitize } = await import('../src/lib/sanitize.js');
    const out = await sanitize(Buffer.from(await doc.save()));
    const s = out.data.toString('latin1');
    expect(s).not.toContain('JavaScript');
    expect(out.processing.verified).toBe(true);
  });

  it('файлы: слишком большой файл — 413', async () => {
    const big = Buffer.alloc((config.maxFileMb + 1) * 1024 * 1024, 1);
    expect((await upload(main.uploadToken!, big, 'big.mp4', 'video/mp4')).statusCode).toBe(413);
  });

  it('файлы: антивирус находит вредоносный образец — файл не попадает в хранилище', async () => {
    // поддельный clamd, отвечающий как на тестовую сигнатуру EICAR
    const server = net.createServer((s) => { s.on('data', (d) => { if (d.includes(Buffer.alloc(4))) s.end('stream: Eicar-Test-Signature FOUND\0'); }); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const before = (await q('SELECT count(*)::int n FROM report_files')).rows[0].n;
    config.clamavHost = '127.0.0.1';
    config.clamavPort = (server.address() as net.AddressInfo).port;
    try {
      const eicar = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
      const r = await upload(main.uploadToken!, eicar, 'eicar.com', 'application/octet-stream');
      expect(r.statusCode).toBe(422);
      expect(r.json().error).toBe('infected');
    } finally {
      config.clamavHost = undefined;
      server.close();
    }
    expect((await q('SELECT count(*)::int n FROM report_files')).rows[0].n).toBe(before);
  });

  it('приватность: в БД нет IP, открытого текста и имён файлов; время округлено до часа', async () => {
    const dump = JSON.stringify((await q('SELECT * FROM reports')).rows) + JSON.stringify((await q('SELECT * FROM report_files')).rows)
      + JSON.stringify((await q('SELECT * FROM audit_log')).rows) + JSON.stringify((await q('SELECT * FROM consent_records')).rows);
    expect(dump).not.toContain(IP);
    expect(dump).not.toContain('секретный текст');
    expect(dump).not.toContain('IMG_20260301');
    expect(dump).not.toContain(main.authSecret);
    const created = (await q('SELECT created_at FROM reports WHERE code=$1', [main.code])).rows[0].created_at as Date;
    expect(created.getUTCMinutes()).toBe(0);
  });

  let repToken = '';
  it('доступ заявителя: неверный секрет и несуществующий код дают одинаковый ответ', async () => {
    const wrong = await app.inject({ method: 'POST', url: '/api/v1/session', payload: { code: main.code, authSecret: 'a'.repeat(64) } });
    const missing = await app.inject({ method: 'POST', url: '/api/v1/session', payload: { code: newCode(), authSecret: main.authSecret } });
    expect(wrong.statusCode).toBe(401);
    expect(missing.statusCode).toBe(401);
    expect(wrong.body).toBe(missing.body);
    const ok = await app.inject({ method: 'POST', url: '/api/v1/session', payload: { code: main.code, authSecret: main.authSecret } });
    expect(ok.statusCode).toBe(200);
    repToken = ok.json().token;
  });

  it('доступ заявителя: перебор по коду блокируется после 5 попыток; поддельные токены отвергаются', async () => {
    const victim = (await submit()).rep;
    for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/v1/session', payload: { code: victim.code, authSecret: crypto.randomBytes(32).toString('hex') } });
    const locked = await app.inject({ method: 'POST', url: '/api/v1/session', payload: { code: victim.code, authSecret: victim.authSecret } });
    expect(locked.statusCode).toBe(429);
    for (const tok of ['', 'abc', `${victim.id}.${Date.now() + 99999}.forged`, `${victim.id}.1.x`]) {
      const r = await app.inject({ url: '/api/v1/me/report', headers: { authorization: `Bearer ${tok}` } });
      expect(r.statusCode).toBe(401);
    }
  });

  it('чат заявителя: сообщение шифруется, история статусов видна', async () => {
    const m = await app.inject({ method: 'POST', url: '/api/v1/me/messages', headers: { authorization: `Bearer ${repToken}` },
      payload: { ctOrg: seal('уточнение от заявителя', org.publicKey), ctReporter: seal('уточнение от заявителя', main.kp.publicKey) } });
    expect(m.statusCode).toBe(200);
    const me = (await app.inject({ url: '/api/v1/me/report', headers: { authorization: `Bearer ${repToken}` } })).json();
    expect(me.status).toBe('received');
    expect(me.history[0].status).toBe('received');
    expect(me.messages).toHaveLength(1);
    expect(JSON.stringify(me)).not.toContain('уточнение');
  });

  it('сотрудники: без CSRF-заголовка — 403, без второго фактора — 401', async () => {
    await makeStaff('admin', 'admin');
    await makeStaff('mod', 'moderator');
    await makeStaff('law', 'lawyer');
    await makeStaff('law2', 'lawyer');
    await makeStaff('aud', 'auditor');
    const noCsrf = await app.inject({ method: 'POST', url: '/api/v1/staff/login', payload: { email: 'x', password: 'y' } });
    expect(noCsrf.statusCode).toBe(403);
    expect((await app.inject({ url: '/api/v1/staff/cases' })).statusCode).toBe(401);
  });

  it('RBAC/IDOR: администратор и аудитор не читают содержимое; модератор не видит чужие дела', async () => {
    // у роли нет права на содержимое: 403 одинаков для существующих и несуществующих дел
    expect((await as('admin', 'GET', `/api/v1/staff/cases/${main.id}`)).statusCode).toBe(403);
    expect((await as('aud', 'GET', `/api/v1/staff/cases/${main.id}`)).statusCode).toBe(403);
    expect((await as('mod', 'GET', `/api/v1/staff/cases/${main.id}`)).statusCode).toBe(404); // не назначено
    const list = (await as('mod', 'GET', '/api/v1/staff/cases')).json();
    expect(list.cases.find((c: any) => c.id === main.id)).toBeUndefined();
    const adminList = (await as('admin', 'GET', '/api/v1/staff/cases')).json();
    expect(adminList.cases.find((c: any) => c.id === main.id)).toBeTruthy();
    expect(adminList.cases[0].body_ct).toBeUndefined(); // метаданные без содержимого
    expect((await as('mod', 'POST', `/api/v1/staff/cases/${main.id}/assign`, { userId: staff.mod.id })).statusCode).toBe(403);
    const fileId = (await q('SELECT id FROM report_files WHERE report_id=$1', [main.id])).rows[0].id;
    expect((await as('mod', 'GET', `/api/v1/staff/files/${fileId}`)).statusCode).toBe(404);
    expect((await as('admin', 'GET', `/api/v1/staff/cases/${crypto.randomUUID()}`)).statusCode).toBe(403);
    expect((await as('mod', 'GET', `/api/v1/staff/cases/${crypto.randomUUID()}`)).statusCode).toBe(404);
  });

  it('рабочий процесс: назначение, недопустимый переход, обязательная причина и сообщение', async () => {
    expect((await as('admin', 'POST', `/api/v1/staff/cases/${main.id}/assign`, { userId: staff.law.id })).statusCode).toBe(200);
    const card = await as('law', 'GET', `/api/v1/staff/cases/${main.id}`);
    expect(card.statusCode).toBe(200);
    expect(card.json().report.auth_hash).toBeUndefined();
    expect((await as('law', 'POST', `/api/v1/staff/cases/${main.id}/status`, { to: 'result' })).statusCode).toBe(409);
    expect((await as('law', 'POST', `/api/v1/staff/cases/${main.id}/status`, { to: 'transferred' })).statusCode).toBe(409);
    expect((await as('law', 'POST', `/api/v1/staff/cases/${main.id}/status`, { to: 'rejected' })).statusCode).toBe(400);
    for (const to of ['initial_review', 'evidence_review', 'transfer_prep']) {
      const r = await as('law', 'POST', `/api/v1/staff/cases/${main.id}/status`, { to });
      expect(r.statusCode).toBe(200);
    }
    const ev = (await q('SELECT to_status FROM status_events WHERE report_id=$1 ORDER BY id', [main.id])).rows.map((r: any) => r.to_status);
    expect(ev).toEqual(['received', 'initial_review', 'evidence_review', 'transfer_prep']);
  });

  it('передача: принцип двух лиц, step-up, «Передано» только после записи факта', async () => {
    const f = (await q('SELECT id, sha256_clean, mime, size_bytes FROM report_files WHERE report_id=$1', [main.id])).rows;
    const pkg = Buffer.from('%PDF-1.7 synthetic package');
    const payload = {
      recipient: 'Служба по противодействию коррупции (тест)', channel: 'official_letter',
      packageSha256: crypto.createHash('sha256').update(pkg).digest('hex'),
      manifest: { files: f.map((x: any) => ({ id: x.id, sha256: x.sha256_clean, mime: x.mime, size: x.size_bytes })), includesInternalNotes: false, includesContacts: false, normalizedFilesNotice: true },
      leakCheck: true, packageCt: pkg.toString('base64'), keySealed: seal('k'.repeat(32), org.publicKey), iv: crypto.randomBytes(12).toString('base64'),
    };
    const bad = await as('law', 'POST', `/api/v1/staff/cases/${main.id}/transfers`, { ...payload, manifest: { ...payload.manifest, files: [{ ...payload.manifest.files[0], sha256: '0'.repeat(64) }] } });
    expect(bad.statusCode).toBe(400);
    const prep = await as('law', 'POST', `/api/v1/staff/cases/${main.id}/transfers`, payload);
    expect(prep.statusCode).toBe(200);
    const transferId = prep.json().transferId;
    const approvalId = (await q('SELECT approval_id FROM transfer_records WHERE id=$1', [transferId])).rows[0].approval_id;

    // тот же юрист не может одобрить свой пакет даже после step-up
    await stepUp('law');
    expect((await as('law', 'POST', `/api/v1/staff/approvals/${approvalId}/decide`, { decision: 'approve' })).statusCode).toBe(403);
    // модератору одобрять нельзя
    expect((await as('mod', 'POST', `/api/v1/staff/approvals/${approvalId}/decide`, { decision: 'approve' })).statusCode).toBe(403);
    // записать факт до одобрения нельзя
    const sent = { sentOn: new Date().toISOString().slice(0, 10), outgoingRef: 'ИСХ-001', ctOrg: seal('передано', org.publicKey), ctReporter: seal('передано', main.kp.publicKey) };
    expect((await as('law', 'POST', `/api/v1/staff/transfers/${transferId}/sent`, sent)).statusCode).toBe(409);
    // аудитор без step-up — 403, после — 200
    expect((await as('aud', 'POST', `/api/v1/staff/approvals/${approvalId}/decide`, { decision: 'approve' })).json().error).toBe('step_up_required');
    await stepUp('aud');
    expect((await as('aud', 'POST', `/api/v1/staff/approvals/${approvalId}/decide`, { decision: 'approve' })).statusCode).toBe(200);
    expect((await as('law', 'POST', `/api/v1/staff/transfers/${transferId}/sent`, sent)).statusCode).toBe(200);
    const rep = (await q('SELECT status FROM reports WHERE id=$1', [main.id])).rows[0];
    expect(rep.status).toBe('transferred');
    const tr = (await q('SELECT * FROM transfer_records WHERE id=$1', [transferId])).rows[0];
    expect(tr.state).toBe('sent');
    expect(tr.outgoing_ref).toBe('ИСХ-001');
  });

  it('хранилище контактов: доступ только после одобрения аудитором и с журналом', async () => {
    const conf = await submit({ anonymity: 'confidential', contactCt: seal(JSON.stringify({ name: 'Тест', contact: 'test@example.invalid' }), orgContacts.publicKey) });
    expect(conf.res.statusCode).toBe(200);
    await as('admin', 'POST', `/api/v1/staff/cases/${conf.rep.id}/assign`, { userId: staff.law.id });
    const card = (await as('law', 'GET', `/api/v1/staff/cases/${conf.rep.id}`)).json();
    expect(JSON.stringify(card)).not.toContain('contact_ct'); // в обычной карточке контакта нет
    expect((await as('law', 'GET', `/api/v1/staff/cases/${conf.rep.id}/vault`)).statusCode).toBe(403);
    expect((await as('law', 'POST', `/api/v1/staff/cases/${conf.rep.id}/vault/request`, { reasonCode: 'clarify_with_reporter' })).statusCode).toBe(200);
    const ap = (await as('aud', 'GET', '/api/v1/staff/approvals')).json().approvals.find((a: any) => a.kind === 'vault_access' && a.report_id === conf.rep.id);
    await stepUp('aud');
    expect((await as('aud', 'POST', `/api/v1/staff/approvals/${ap.id}/decide`, { decision: 'approve' })).statusCode).toBe(200);
    const v = await as('law', 'GET', `/api/v1/staff/cases/${conf.rep.id}/vault`);
    expect(v.statusCode).toBe(200);
    expect(v.json().contactCt).toBeTruthy();
    // другой юрист без своего одобрения доступа не получает
    expect((await as('law2', 'GET', `/api/v1/staff/cases/${conf.rep.id}/vault`)).statusCode).toBe(404);
    const audited = (await q(`SELECT 1 FROM audit_log WHERE action='vault.contact_read' AND report_id=$1`, [conf.rep.id])).rowCount;
    expect(audited).toBe(1);
  });

  it('удаление: запрос заявителя, legal hold блокирует исполнение', async () => {
    const d = (await submit()).rep;
    const tok = (await app.inject({ method: 'POST', url: '/api/v1/session', payload: { code: d.code, authSecret: d.authSecret } })).json().token;
    expect((await app.inject({ method: 'POST', url: '/api/v1/me/deletion-request', headers: { authorization: `Bearer ${tok}` } })).statusCode).toBe(200);
    await as('admin', 'POST', `/api/v1/staff/cases/${d.id}/assign`, { userId: staff.law.id });
    expect((await as('law', 'POST', `/api/v1/staff/cases/${d.id}/holds`, { reasonCode: 'authority_request' })).statusCode).toBe(200);
    const req = (await as('law', 'GET', '/api/v1/staff/deletions')).json().requests.find((x: any) => x.report_id === d.id);
    await stepUp('law');
    expect((await as('law', 'POST', `/api/v1/staff/deletions/${req.id}/decide`, { decision: 'complete' })).statusCode).toBe(409);
    const hold = (await q('SELECT id FROM legal_holds WHERE report_id=$1', [d.id])).rows[0].id;
    expect((await as('law', 'POST', `/api/v1/staff/holds/${hold}/release`)).statusCode).toBe(200);
    expect((await as('law', 'POST', `/api/v1/staff/deletions/${req.id}/decide`, { decision: 'complete' })).statusCode).toBe(200);
    expect((await q('SELECT 1 FROM reports WHERE id=$1', [d.id])).rowCount).toBe(0);
    expect((await q('SELECT state, report_code FROM deletion_requests WHERE id=$1', [req.id])).rows[0]).toEqual({ state: 'completed', report_code: d.code });
  });

  it('журнал: цепочка цела, изменить или удалить запись нельзя', async () => {
    const a = (await as('aud', 'GET', '/api/v1/staff/audit')).json();
    expect(a.intact).toBe(true);
    await expect(q(`UPDATE audit_log SET action='x' WHERE id=1`)).rejects.toThrow(/append-only/);
    await expect(q('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
    expect((await as('mod', 'GET', '/api/v1/staff/audit')).statusCode).toBe(403);
  });

  it('отдельный origin: API сотрудников не существует на публичном хосте', async () => {
    config.adminHost = 'admin.namys.test';
    try {
      const pub = await app.inject({ url: '/api/v1/staff/me', headers: { host: 'namys.test', cookie: staff.admin.cookie } });
      expect(pub.statusCode).toBe(404);
      const adm = await app.inject({ url: '/api/v1/staff/me', headers: { host: 'admin.namys.test', cookie: staff.admin.cookie } });
      expect(adm.statusCode).toBe(200);
      expect((await app.inject({ url: '/api/v1/config', headers: { host: 'admin.namys.test' } })).statusCode).toBe(404);
    } finally {
      config.adminHost = null;
    }
  });

  it('OpenAPI описывает публичный и staff API', async () => {
    const doc = (await app.inject({ url: '/api/v1/openapi.json' })).json();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.paths['/api/v1/reports'].post).toBeTruthy();
    expect(doc.paths['/api/v1/staff/approvals/{id}/decide'].post).toBeTruthy();
  });

  it('ответы API не кэшируются', async () => {
    const r = await app.inject({ url: '/api/v1/config' });
    expect(r.headers['cache-control']).toBe('no-store');
    expect(String(r.headers['content-security-policy']).match(/script-src [^;]+/)![0]).not.toContain('telegram.org');
  });

  it('логи не содержат IP, секретов, кода, текста и имён файлов', () => {
    const all = logs.join('\n');
    expect(all.length).toBeGreaterThan(100);
    for (const s of [IP, main.authSecret, main.code, 'секретный текст', 'IMG_20260301', 'Ivan', 'Correct-Horse-2026']) expect(all).not.toContain(s);
  });
});
