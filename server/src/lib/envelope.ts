import crypto from 'node:crypto';
import sodium from 'libsodium-wrappers-sumo';

export async function sodiumReady() {
  await sodium.ready;
  return sodium;
}

/**
 * Конверт-шифрование файла: случайный ключ AES-256-GCM, ключ запечатывается
 * публичным ключом организации (crypto_box_seal). После записи сервер не может
 * прочитать файл: расшифровка — только в браузере сотрудника, знающего пароль ключа.
 * Формат шифротекста совместим с WebCrypto: ciphertext || tag(16).
 */
export function encryptForOrg(data: Buffer, orgPublicKeyB64: string, name: string) {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(data), c.final(), c.getAuthTag()]);
  const pk = sodium.from_base64(orgPublicKeyB64, sodium.base64_variants.ORIGINAL);
  const keySealed = sodium.to_base64(sodium.crypto_box_seal(key, pk), sodium.base64_variants.ORIGINAL);
  const nameCt = sodium.to_base64(sodium.crypto_box_seal(sodium.from_string(name.slice(0, 200)), pk), sodium.base64_variants.ORIGINAL);
  key.fill(0);
  return { ct, iv: iv.toString('base64'), keySealed, nameCt };
}

export function isValidPublicKey(b64: string) {
  try {
    return sodium.from_base64(b64, sodium.base64_variants.ORIGINAL).length === sodium.crypto_box_PUBLICKEYBYTES;
  } catch {
    return false;
  }
}
