// review:unreviewed

import { decryptData, encryptData, reencryptData } from '#/utils/data-encryption';

/** Derives the key of every stored TOTP secret: changing this value makes them all unreadable. */
const totpSecretPurpose = 'auth:totp-secret:v1';

/** Encrypts a Base32 TOTP secret for storage, with a key derived from `DATA_ENCRYPTION_KEY` for this purpose alone. */
export const encryptTotpSecret = (secret: string): string => encryptData(secret, totpSecretPurpose);

/**
 * Decrypts a stored Base32 TOTP secret.
 * @throws When the value was altered or not encrypted by `encryptTotpSecret` under this key.
 */
export const decryptTotpSecret = (encryptedSecret: string): string => decryptData(encryptedSecret, totpSecretPurpose);

/**
 * Encrypts a stored TOTP secret again under the first data key.
 * @returns Null when the first key already decrypts it.
 * @throws When no listed data key decrypts it.
 */
export const reencryptTotpSecret = (encryptedSecret: string): string | null => reencryptData(encryptedSecret, totpSecretPurpose);
