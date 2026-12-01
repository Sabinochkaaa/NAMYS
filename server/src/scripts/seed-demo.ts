/*
 * Демо-данные ТОЛЬКО для локальной демонстрации и тестов (ТЗ v2.0, п. 10.3, 14).
 * Создаёт сотрудников всех ролей, ключи организации с известным демо-паролем и синтетические обращения.
 * Никаких реальных персональных данных. В production запуск запрещён.
 *
 *   APP_ENV=development npm run seed:demo -w server
 */
import sodium from 'libsodium-wrappers-sumo';
import { hash as argonHash } from '@node-rs/argon2';
import { generateSecret } from 'otplib';
import { config } from '../config.js';
import { migrate, pool, q, tx } from '../db.js';
import { initSecrets, seal } from '../lib/secrets.js';
import { addBusinessDays, CONSENT_VERSION } from '../constants.js';

export const DEMO = {
  password: 'Demo-Password-2026!',
  keyPassphrase: 'demo key passphrase namys',
  staff: [
    { email: 'admin@demo.namys.local', name: 'Админ Демо', role: 'admin' },
    { email: 'moderator@demo.namys.local', name: 'Модератор Демо', role: 'moderator' },
    { email: 'lawyer@demo.namys.local', name: 'Юрист Демо', role: 'lawyer' },
    { email: 'lawyer2@demo.namys.local', name: 'Юрист Второй', role: 'lawyer' },
    { email: 'auditor@demo.namys.local', name: 'Аудитор Демо', role: 'auditor' },
  ],
  reporter: { code: 'NMS-DEMA-CASE-2345', phrase: 'арбуз балкон вулкан гитара дельфин енот' },
};

const V = () => sodium.base64_variants.ORIGINAL;
const b64 = (u: Uint8Array) => sodium.to_base64(u, V());

function orgKey(purpose: string) {
  const kp = sodium.crypto_box_keypair();
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const ops = 3, mem = 128 * 1024 * 1024;
  const key = sodium.crypto_pwhash(32, DEMO.keyPassphrase, salt, ops, mem, sodium.crypto_pwhash_ALG_ARGON2ID13);
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  return { purpose, pk: b64(kp.publicKey), enc: b64(sodium.crypto_secretbox_easy(kp.privateKey, nonce, key)), salt: b64(salt), nonce: b64(nonce), ops, mem };
}

function normalizePhrase(s: string) {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-zәғқңөұүһі]+/g, ' ').trim();
}
function deriveReporter(code: string, phrase: string) {
  const salt = sodium.crypto_generichash(sodium.crypto_pwhash_SALTBYTES, `namys-v1:${code}`, null);
  const out = sodium.crypto_pwhash(64, normalizePhrase(phrase), salt, sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE, sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE, sodium.crypto_pwhash_ALG_ARGON2ID13);
  const kp = sodium.crypto_box_seed_keypair(out.slice(0, 32));
  return { pk: b64(kp.publicKey), authSecret: sodium.to_hex(out.slice(32, 64)) };
}
const sealJson = (v: unknown, pk: string) => b64(sodium.crypto_box_seal(sodium.from_string(JSON.stringify(v)), sodium.from_base64(pk, V())));
const sealStr = (v: string, pk: string) => b64(sodium.crypto_box_seal(sodium.from_string(v), sodium.from_base64(pk, V())));

const CASES = [
  { category: 'bribe', sphere: 'education', region: 'karaganda', status: 'received', desc: 'СИНТЕТИЧЕСКИЕ ДАННЫЕ. В вымышленной школе №0 при зачислении в первый класс родителям предлагают внести «добровольный взнос» наличными без квитанции.' },
  { category: 'extortion', sphere: 'health', region: 'turkestan', status: 'initial_review', desc: 'СИНТЕТИЧЕСКИЕ ДАННЫЕ. В вымышленной поликлинике за ускорение записи к специалисту просят оплату на личную карту сотрудника регистратуры.' },
  { category: 'procurement', sphere: 'akimat', region: 'astana', status: 'evidence_review', desc: 'СИНТЕТИЧЕСКИЕ ДАННЫЕ. Вымышленный тендер на ремонт двора выигрывает одна и та же компания с ценой выше рыночной; условия меняются за день до окончания приёма заявок.' },
  { category: 'abuse', sphere: 'police', region: 'unknown', status: 'need_info', desc: 'СИНТЕТИЧЕСКИЕ ДАННЫЕ. Вымышленный сотрудник при проверке документов намекает, что протокол можно «не составлять» за вознаграждение.', confidential: true },
];

async function main() {
  if (config.appEnv === 'production' || !config.pilotMode) {
    console.error('seed:demo запрещён в production и без PILOT_MODE');
    process.exit(1);
  }
  await sodium.ready;
  await migrate();
  await initSecrets();
  const existing = (await q<{ n: number }>('SELECT count(*)::int n FROM staff_users')).rows[0].n;
  if (existing > 0 && !process.argv.includes('--force')) {
    console.error('В базе уже есть сотрудники. Демо-данные создаются только в пустой базе (или --force для тестовой БД).');
    process.exit(1);
  }
  const keys = [orgKey('reports'), orgKey('contacts')];
  const totp: Record<string, string> = {};
  const ids: Record<string, string> = {};
  await tx(async (c) => {
    for (const k of keys) {
      await c.query(`INSERT INTO org_keys(purpose, public_key, enc_private_key, kdf_salt, kdf_nonce, kdf_ops, kdf_mem) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (purpose) DO NOTHING`,
        [k.purpose, k.pk, k.enc, k.salt, k.nonce, k.ops, k.mem]);
    }
    const pwd = await argonHash(DEMO.password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    for (const s of DEMO.staff) {
      totp[s.email] = generateSecret();
      const r = await c.query<{ id: string }>(
        `INSERT INTO staff_users(email, display_name, role, password_hash, totp_secret, totp_enabled) VALUES ($1,$2,$3,$4,$5,true)
         ON CONFLICT (email) DO UPDATE SET password_hash=EXCLUDED.password_hash, totp_secret=EXCLUDED.totp_secret, totp_enabled=true RETURNING id`,
        [s.email, s.name, s.role, pwd, seal(totp[s.email])],
      );
      ids[s.role === 'lawyer' && ids.lawyer ? 'lawyer2' : s.role] = r.rows[0].id;
    }
  });
  const pkReports = (await q('SELECT public_key FROM org_keys WHERE purpose=$1', ['reports'])).rows[0].public_key;
  const pkContacts = (await q('SELECT public_key FROM org_keys WHERE purpose=$1', ['contacts'])).rows[0].public_key;

  for (const [i, c] of CASES.entries()) {
    const code = [DEMO.reporter.code, 'NMS-DEMB-CASE-2346', 'NMS-DEMC-CASE-2347', 'NMS-DEMD-CASE-2348'][i];
    const phrase = i === 0 ? DEMO.reporter.phrase : 'синтетика тест демо пример образец макет';
    const rep = deriveReporter(code, phrase);
    const authHash = await argonHash(rep.authSecret, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    const assignee = i === 0 ? null : i === 1 ? ids.moderator : ids.lawyer;
    await tx(async (t) => {
      const r = await t.query<{ id: string }>(
        `INSERT INTO reports(code, auth_hash, reporter_pk, category, sphere, region, event_period, anonymity, lang, body_ct, status, assignee_id, consent_version, sla_due_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,'2026, осень',$7,'ru',$8,$9,$10,$11,$12, date_trunc('hour', now() - ($13 || ' days')::interval)) ON CONFLICT (code) DO NOTHING RETURNING id`,
        [code, authHash, rep.pk, c.category, c.sphere, c.region, c.confidential ? 'confidential' : 'anonymous',
          sealJson({ org: 'Вымышленная организация (демо)', city: 'Демо-город', description: c.desc, persons: '', links: [] }, pkReports),
          c.status, assignee, CONSENT_VERSION, addBusinessDays(new Date(Date.now() - (i + 1) * 2 * 86400_000), 3), String((i + 1) * 2)],
      );
      if (!r.rowCount) return;
      const id = r.rows[0].id;
      await t.query(`INSERT INTO status_events(report_id, from_status, to_status, actor_role) VALUES ($1,NULL,'received','system')`, [id]);
      if (c.status !== 'received') await t.query(`INSERT INTO status_events(report_id, from_status, to_status, actor_role) VALUES ($1,'received',$2,'demo')`, [id, c.status]);
      await t.query(`INSERT INTO consent_records(report_id, mode, consent_version, purpose, action) VALUES ($1,$2,$3,'report_processing','granted')`, [id, c.confidential ? 'confidential' : 'anonymous', CONSENT_VERSION]);
      if (c.confidential) await t.query('INSERT INTO report_contacts(report_id, contact_ct) VALUES ($1,$2)', [id, sealJson({ name: 'Демо Заявитель', contact: '+7 700 000 00 00 (вымышленный)' }, pkContacts)]);
      if (c.status === 'need_info') {
        const q1 = 'Уточните, пожалуйста, примерную дату и место (без указания своих данных).';
        await t.query(`INSERT INTO report_messages(report_id, author, kind, status, ct_org, ct_reporter, staff_id) VALUES ($1,'staff','status','need_info',$2,$3,$4)`,
          [id, sealStr(q1, pkReports), sealStr(q1, rep.pk), assignee]);
      }
    });
  }
  console.log('\n=== NAMYS: демо-данные созданы (СИНТЕТИКА, только для локальной демонстрации) ===');
  console.log(`Пароль всех сотрудников: ${DEMO.password}`);
  console.log(`Пароль ключей организации: ${DEMO.keyPassphrase}`);
  for (const s of DEMO.staff) console.log(`  ${s.role.padEnd(9)} ${s.email.padEnd(30)} TOTP-секрет: ${totp[s.email]}`);
  console.log(`Заявитель: код ${DEMO.reporter.code}, фраза «${DEMO.reporter.phrase}»`);
  if (process.env.SEED_JSON) console.log('SEED_JSON=' + JSON.stringify({ totp, ...DEMO }));
  await pool.end();
}

if (process.argv[1]?.includes('seed-demo')) main().catch((e) => { console.error(e); process.exit(1); });
