// review status:unreviewed

import { decryptData, encryptData } from '#/utils/data-encryption';

/** Derives the key of every stored TOTP secret: changing this value leaves them all unreadable. */
const totpSecretPurpose = 'auth:totp-secret:v1';

/** Encrypts a Base32 TOTP secret for storage, with a key derived from `DATA_ENCRYPTION_KEY` for this purpose alone. */
export const encryptTotpSecret = (secret: string): string => encryptData(secret, totpSecretPurpose);

/**
 * Decrypts a stored Base32 TOTP secret.
 * @throws When the value was altered or not encrypted by `encryptTotpSecret` under this key.
 */
export const decryptTotpSecret = (encryptedSecret: string): string => decryptData(encryptedSecret, totpSecretPurpose);
