// review:unreviewed

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { env } from '#/env';

const formatVersion = 'v1';
const algorithm = 'aes-256-gcm';
const keyBytes = 32;
const ivBytes = 12;
const authTagBytes = 16;
// A fixed, product-neutral salt: changing it re-keys every stored ciphertext.
const hkdfSalt = 'data-encryption';

/** Comma-separated `DATA_ENCRYPTION_KEY`: the first key encrypts and any key decrypts, which allows a rotation. */
const dataKeys = env.DATA_ENCRYPTION_KEY.split(',')
  .map((key) => key.trim())
  .filter(Boolean);

/** Whether a rotation is under way: stored values may still be encrypted under a key after the first. */
export const listsOlderDataKeys = dataKeys.length > 1;

const encode = (value: Buffer) => value.toString('base64url');
const decode = (value: string) => Buffer.from(value, 'base64url');

const deriveKey = (dataKey: string, purpose: string): Buffer => {
  const secret = Buffer.from(dataKey, 'utf8');
  const salt = Buffer.from(hkdfSalt, 'utf8');
  const info = Buffer.from(purpose, 'utf8');
  return Buffer.from(hkdfSync('sha256', secret, salt, info, keyBytes));
};

const firstDataKey = (): string => {
  const [first] = dataKeys;
  if (!first) throw new Error('DATA_ENCRYPTION_KEY lists no key');
  return first;
};

/**
 * Encrypts with AES-256-GCM under the first data key and a key per `purpose`: a value of one purpose never decrypts as another.
 * @returns `v1:<iv>:<ciphertext>:<tag>`, base64url parts.
 */
export const encryptData = (plaintext: string, purpose: string): string => {
  const iv = randomBytes(ivBytes);
  const cipher = createCipheriv(algorithm, deriveKey(firstDataKey(), purpose), iv, { authTagLength: authTagBytes });
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [formatVersion, encode(iv), encode(ciphertext), encode(authTag)].join(':');
};

/** The plaintext and the position of the data key that decrypts the value; none when no listed key does. */
const openData = (encryptedValue: string, purpose: string): { plaintext: string; keyIndex: number } | undefined => {
  const [version, encodedIv, encodedCiphertext, encodedAuthTag, ...extra] = encryptedValue.split(':');
  if (version !== formatVersion || !encodedIv || !encodedCiphertext || !encodedAuthTag || extra.length) {
    throw new Error('Invalid encrypted data format');
  }

  for (const [keyIndex, dataKey] of dataKeys.entries()) {
    try {
      const decipher = createDecipheriv(algorithm, deriveKey(dataKey, purpose), decode(encodedIv), { authTagLength: authTagBytes });
      decipher.setAuthTag(decode(encodedAuthTag));
      const plaintext = Buffer.concat([decipher.update(decode(encodedCiphertext)), decipher.final()]).toString('utf8');
      return { plaintext, keyIndex };
    } catch {
      // The tag check failed under this key: the next one may have encrypted the value.
    }
  }
  return undefined;
};

/**
 * Reverses `encryptData` for the same `purpose`, under whichever listed data key encrypted the value.
 * @throws When the value is not of this format, or was encrypted for another purpose or with a key that is not listed, or altered.
 */
export const decryptData = (encryptedValue: string, purpose: string): string => {
  const opened = openData(encryptedValue, purpose);
  if (!opened) throw new Error('No listed data key decrypts the value');
  return opened.plaintext;
};

/**
 * Encrypts a stored value again under the first data key.
 * @returns The new value, or null when the first key already decrypts it.
 * @throws As `decryptData` does.
 */
export const reencryptData = (encryptedValue: string, purpose: string): string | null => {
  const opened = openData(encryptedValue, purpose);
  if (!opened) throw new Error('No listed data key decrypts the value');
  return opened.keyIndex === 0 ? null : encryptData(opened.plaintext, purpose);
};
