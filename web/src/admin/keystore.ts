import type { UnlockedKey } from '../lib/crypto';

/** Расшифрованные ключи организации живут только в памяти вкладки и стираются при выходе и простое. */
export const keystore: { reports: UnlockedKey | null; contacts: UnlockedKey | null } = { reports: null, contacts: null };

export function wipeKeys() {
  for (const k of ['reports', 'contacts'] as const) {
    keystore[k]?.privateKey.fill(0);
    keystore[k] = null;
  }
}
