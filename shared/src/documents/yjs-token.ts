// review:unreviewed

import { createPrivateKey, createPublicKey, hkdfSync, type KeyObject, sign, verify } from 'node:crypto';
import { z } from 'zod';
import { appConfig } from '../config-builder/app-config.ts';
import { parseJson } from '../utils/parse-json.ts';

const delimiter = '.';
const signatureBytes = 64;
/** DER prefix that wraps a raw 32-byte Ed25519 seed as a PKCS#8 private key (RFC 8410). */
const pkcs8Ed25519Prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
/** HKDF info label, so the key material yields this signing key and no other. */
const keyDerivationInfo = 'yjs-token-ed25519';

const yjsTokenPayloadSchema = z.object({
  userId: z.string(),
  entityType: z.enum(appConfig.productEntityTypes),
  entityId: z.string(),
  tenantId: z.string(),
  organizationId: z.string(),
  /** Expiry in epoch milliseconds. */
  exp: z.number(),
});

export type YjsTokenPayload = z.infer<typeof yjsTokenPayloadSchema>;

/** `expired` is routine; the others mean a key mismatch or tampering, `malformed` also a dropped product type. */
export type VerifyYjsTokenResult = { ok: true; payload: YjsTokenPayload } | { ok: false; reason: 'malformed' | 'bad_signature' | 'expired' };

/** The Ed25519 signing key derived by HKDF-SHA256 from key material: any string of at least 32 characters. */
export function yjsTokenSigningKey(material: string): KeyObject {
  const seed = Buffer.from(hkdfSync('sha256', material, '', keyDerivationInfo, 32));
  return createPrivateKey({ key: Buffer.concat([pkcs8Ed25519Prefix, seed]), format: 'der', type: 'pkcs8' });
}

/** The public half of {@link yjsTokenSigningKey}, as base64url of its raw 32 bytes: the value the relay is given. */
export function yjsTokenPublicKey(material: string): string {
  const { x } = createPublicKey(yjsTokenSigningKey(material)).export({ format: 'jwk' });
  if (!x) throw new Error('Ed25519 public key export carried no key bytes');
  return x;
}

/** The verification key from its base64url raw form; throws for a value that is not an Ed25519 public key. */
export function yjsTokenVerifyKey(publicKey: string): KeyObject {
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' });
}

/** Signs a token proving one user may edit one entity; the relay holds the public key alone and can never mint one. */
export function signYjsToken(params: Omit<YjsTokenPayload, 'exp'>, signingKey: KeyObject, ttlMs: number): string {
  const payload: YjsTokenPayload = { ...params, exp: Date.now() + ttlMs };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = sign(null, Buffer.from(payloadB64), signingKey).toString('base64url');
  return `${payloadB64}${delimiter}${signature}`;
}

/** Verify and decode a Yjs token signed by {@link signYjsToken}, with the public key only. */
export function verifyYjsToken(token: string, verifyKey: KeyObject): VerifyYjsTokenResult {
  const delimiterIndex = token.lastIndexOf(delimiter);
  if (delimiterIndex === -1) return { ok: false, reason: 'malformed' };

  const payloadB64 = token.slice(0, delimiterIndex);
  const signature = Buffer.from(token.slice(delimiterIndex + 1), 'base64url');
  if (signature.length !== signatureBytes) return { ok: false, reason: 'bad_signature' };
  if (!verify(null, Buffer.from(payloadB64), verifyKey, signature)) return { ok: false, reason: 'bad_signature' };

  const parsed = yjsTokenPayloadSchema.safeParse(parseJson(Buffer.from(payloadB64, 'base64url').toString('utf8')));
  if (!parsed.success) return { ok: false, reason: 'malformed' };

  const payload = parsed.data;
  if (Date.now() > payload.exp) return { ok: false, reason: 'expired' };
  return { ok: true, payload };
}
