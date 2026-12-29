// review:unreviewed

import { afterEach, describe, expect, it, vi } from 'vitest';
import { decryptData, encryptData } from './data-encryption';

const purpose = 'test:data-encryption:v1';

describe('data encryption', () => {
  it('round trips plaintext through a versioned ciphertext envelope', () => {
    const encrypted = encryptData('JBSWY3DPEHPK3PXP', purpose);

    expect(encrypted).toMatch(/^v1:/);
    expect(decryptData(encrypted, purpose)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('uses a random IV for each encryption', () => {
    const first = encryptData('same plaintext', purpose);
    const second = encryptData('same plaintext', purpose);

    expect(first).not.toBe(second);
    expect(decryptData(first, purpose)).toBe('same plaintext');
    expect(decryptData(second, purpose)).toBe('same plaintext');
  });

  it('fails when the ciphertext is tampered with', () => {
    const encrypted = encryptData('sensitive', purpose);
    const parts = encrypted.split(':');
    parts[2] = Buffer.from('tampered', 'utf8').toString('base64url');

    expect(() => decryptData(parts.join(':'), purpose)).toThrow();
  });

  it('keeps purposes cryptographically separated', () => {
    const encrypted = encryptData('sensitive', purpose);

    expect(() => decryptData(encrypted, 'test:other-purpose:v1')).toThrow();
  });

  // The deployment CLI rotates the key in these three steps, a deploy after each.
  describe('a rotation of the key list', () => {
    const oldKey = 'old-data-encryption-key-of-32-chars-or-more';
    const newKey = 'new-data-encryption-key-of-32-chars-or-more';

    /** The module as a service loads it under a `DATA_ENCRYPTION_KEY` of `keys`. */
    const loadedWith = async (...keys: string[]) => {
      vi.stubEnv('DATA_ENCRYPTION_KEY', keys.join(','));
      vi.resetModules();
      return import('./data-encryption');
    };

    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    it('adds the new key last, which a machine with the old list still reads', async () => {
      const added = await loadedWith(oldKey, newKey);
      const written = added.encryptData('secret', purpose);

      expect((await loadedWith(oldKey)).decryptData(written, purpose)).toBe('secret');
    });

    it('moves the new key first, rewrites what the old key encrypted, and then reads without the old key', async () => {
      const stored = (await loadedWith(oldKey)).encryptData('secret', purpose);
      const promoted = await loadedWith(newKey, oldKey);
      expect(promoted.listsOlderDataKeys).toBe(true);
      expect(promoted.decryptData(stored, purpose)).toBe('secret');

      const rewritten = promoted.reencryptData(stored, purpose);
      expect(rewritten).not.toBeNull();
      expect(promoted.reencryptData(String(rewritten), purpose)).toBeNull();

      const dropped = await loadedWith(newKey);
      expect(dropped.listsOlderDataKeys).toBe(false);
      expect(dropped.decryptData(String(rewritten), purpose)).toBe('secret');
      // A value nobody rewrote is lost with the key: the CLI asks before it drops one.
      expect(() => dropped.decryptData(stored, purpose)).toThrow();
      expect(() => dropped.reencryptData(stored, purpose)).toThrow();
    });
  });
});
