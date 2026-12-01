import sodium from 'libsodium-wrappers-sumo';

/*
 * «Зашифрованная памятка» (ТЗ v2.0, п. 4.4): код и фраза шифруются паролем пользователя
 * (Argon2id → XSalsa20-Poly1305) прямо в браузере. Сервер файл не видит; открыть его можно на странице статуса.
 */
const FORMAT = 'namys-memo-1';
const V = () => sodium.base64_variants.ORIGINAL;

export async function makeMemo(code: string, phrase: string, password: string) {
  await sodium.ready;
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const key = sodium.crypto_pwhash(32, password, salt, sodium.crypto_pwhash_OPSLIMIT_MODERATE, sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE * 2, sodium.crypto_pwhash_ALG_ARGON2ID13);
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const ct = sodium.crypto_secretbox_easy(sodium.from_string(JSON.stringify({ code, phrase })), nonce, key);
  key.fill(0);
  return new Blob([JSON.stringify({ format: FORMAT, salt: sodium.to_base64(salt, V()), nonce: sodium.to_base64(nonce, V()), ct: sodium.to_base64(ct, V()) })], { type: 'application/octet-stream' });
}

export async function openMemo(file: File, password: string): Promise<{ code: string; phrase: string } | null> {
  await sodium.ready;
  try {
    const j = JSON.parse(await file.text());
    if (j.format !== FORMAT) return null;
    const key = sodium.crypto_pwhash(32, password, sodium.from_base64(j.salt, V()), sodium.crypto_pwhash_OPSLIMIT_MODERATE, sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE * 2, sodium.crypto_pwhash_ALG_ARGON2ID13);
    const pt = sodium.crypto_secretbox_open_easy(sodium.from_base64(j.ct, V()), sodium.from_base64(j.nonce, V()), key);
    key.fill(0);
    const v = JSON.parse(sodium.to_string(pt));
    return typeof v.code === 'string' && typeof v.phrase === 'string' ? v : null;
  } catch {
    return null;
  }
}
