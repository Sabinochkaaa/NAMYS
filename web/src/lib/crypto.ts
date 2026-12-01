import sodium from 'libsodium-wrappers-sumo';
import { WORDS } from './words';

/*
 * Криптография NAMYS (выполняется в браузере):
 *  - заявитель: из кода и фразы через Argon2id выводятся 64 байта:
 *      [0..32)  — seed пары ключей X25519 (ответы проверяющего шифруются этим ключом);
 *      [32..64) — authSecret, его Argon2id-хеш хранится на сервере для входа.
 *    Сервер не видит ни фразу, ни приватный ключ заявителя.
 *  - текст обращения, переписка: crypto_box_seal на публичный ключ организации;
 *  - приватный ключ организации хранится на сервере зашифрованным паролем
 *    и расшифровывается только в браузере сотрудника.
 */

const V = () => sodium.base64_variants.ORIGINAL;
export const ready = () => sodium.ready;
export const toB64 = (u: Uint8Array) => sodium.to_base64(u, V());
export const fromB64 = (s: string) => sodium.from_base64(s, V());

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // без 0/O, 1/I

function randomIndex(n: number) {
  // равномерная выборка без смещения
  const lim = 256 - (256 % n);
  const b = new Uint8Array(1);
  do crypto.getRandomValues(b); while (b[0] >= lim);
  return b[0] % n;
}

export function generateCode() {
  const group = () => Array.from({ length: 4 }, () => ALPHABET[randomIndex(ALPHABET.length)]).join('');
  return `NMS-${group()}-${group()}-${group()}`;
}

export function generatePhrase() {
  return Array.from({ length: 6 }, () => WORDS[randomIndex(WORDS.length)]).join(' ');
}

export function normalizeCode(s: string) {
  const raw = s.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^NMS/, '');
  if (raw.length !== 12) return s.trim().toUpperCase();
  return `NMS-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function normalizePhrase(s: string) {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-zәғқңөұүһі]+/g, ' ').trim();
}

export interface ReporterKeys { publicKey: Uint8Array; privateKey: Uint8Array; authSecret: string }

export async function deriveReporter(code: string, phrase: string): Promise<ReporterKeys> {
  await sodium.ready;
  const salt = sodium.crypto_generichash(sodium.crypto_pwhash_SALTBYTES, `namys-v1:${code}`, null);
  const out = sodium.crypto_pwhash(
    64, normalizePhrase(phrase), salt,
    sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE, sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
  const kp = sodium.crypto_box_seed_keypair(out.slice(0, 32));
  const authSecret = sodium.to_hex(out.slice(32, 64));
  out.fill(0);
  return { publicKey: kp.publicKey, privateKey: kp.privateKey, authSecret };
}

export function sealJson(data: unknown, publicKeyB64: string) {
  return toB64(sodium.crypto_box_seal(sodium.from_string(JSON.stringify(data)), fromB64(publicKeyB64)));
}

export function openJson<T = any>(ctB64: string, publicKey: Uint8Array, privateKey: Uint8Array): T | null {
  try {
    return JSON.parse(sodium.to_string(sodium.crypto_box_seal_open(fromB64(ctB64), publicKey, privateKey)));
  } catch {
    return null;
  }
}

export function openText(ctB64: string, publicKey: Uint8Array, privateKey: Uint8Array): string | null {
  try {
    return sodium.to_string(sodium.crypto_box_seal_open(fromB64(ctB64), publicKey, privateKey));
  } catch {
    return null;
  }
}

// ---------- ключи организации ----------
const ORG_OPS = 3;
const ORG_MEM = 128 * 1024 * 1024;

export interface OrgKeyRow {
  purpose: 'reports' | 'contacts'; public_key: string; enc_private_key: string;
  kdf_salt: string; kdf_nonce: string; kdf_ops: number; kdf_mem: number;
}

export async function createOrgKey(purpose: 'reports' | 'contacts', passphrase: string) {
  await sodium.ready;
  const kp = sodium.crypto_box_keypair();
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const key = sodium.crypto_pwhash(32, passphrase, salt, ORG_OPS, ORG_MEM, sodium.crypto_pwhash_ALG_ARGON2ID13);
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const enc = sodium.crypto_secretbox_easy(kp.privateKey, nonce, key);
  key.fill(0);
  kp.privateKey.fill(0);
  return {
    purpose, publicKey: toB64(kp.publicKey), encPrivateKey: toB64(enc),
    kdfSalt: toB64(salt), kdfNonce: toB64(nonce), kdfOps: ORG_OPS, kdfMem: ORG_MEM,
  };
}

export interface UnlockedKey { publicKey: Uint8Array; privateKey: Uint8Array; publicKeyB64: string }

export async function unlockOrgKey(row: OrgKeyRow, passphrase: string): Promise<UnlockedKey | null> {
  await sodium.ready;
  const key = sodium.crypto_pwhash(32, passphrase, fromB64(row.kdf_salt), row.kdf_ops, row.kdf_mem, sodium.crypto_pwhash_ALG_ARGON2ID13);
  try {
    const sk = sodium.crypto_secretbox_open_easy(fromB64(row.enc_private_key), fromB64(row.kdf_nonce), key);
    return { publicKey: fromB64(row.public_key), privateKey: sk, publicKeyB64: row.public_key };
  } catch {
    return null;
  } finally {
    key.fill(0);
  }
}

/** Расшифровка файла: ключ AES запечатан ключом организации, сам файл — AES-256-GCM. */
export async function decryptFile(data: ArrayBuffer, keySealedB64: string, ivB64: string, org: UnlockedKey) {
  const raw = sodium.crypto_box_seal_open(fromB64(keySealedB64), org.publicKey, org.privateKey);
  const key = await crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['decrypt']);
  raw.fill(0);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(ivB64) as BufferSource }, key, data);
}

export function sealText(text: string, publicKeyB64: string) {
  return toB64(sodium.crypto_box_seal(sodium.from_string(text), fromB64(publicKeyB64)));
}

/** Смена пароля ключа: приватный ключ перешифровывается в браузере, сама пара ключей не меняется. */
export async function rewrapOrgKey(key: UnlockedKey, purpose: 'reports' | 'contacts', newPassphrase: string) {
  await sodium.ready;
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const k = sodium.crypto_pwhash(32, newPassphrase, salt, ORG_OPS, ORG_MEM, sodium.crypto_pwhash_ALG_ARGON2ID13);
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const enc = sodium.crypto_secretbox_easy(key.privateKey, nonce, k);
  k.fill(0);
  return { purpose, publicKey: key.publicKeyB64, encPrivateKey: toB64(enc), kdfSalt: toB64(salt), kdfNonce: toB64(nonce), kdfOps: ORG_OPS, kdfMem: ORG_MEM };
}
