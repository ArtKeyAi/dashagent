import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { MarketSignature } from '@dashagent/types';

/**
 * M8: marketplace package signatures. The publisher signs on their own machine (the private key stays in its
 * keychain); the server only stores and checks the signature; the installing app trusts only the public keys built
 * into it. The signed message binds the slug, the version and the `.dsuite` file's sha256, so a package can't be
 * swapped for another suite's or an older version's. Ed25519 through Node's own crypto: no dependency.
 */

const CONTEXT = 'dashagent-suite/1';

export interface PackageClaim {
  slug: string;
  version: string;
  /** The `.dsuite` file's sha256, hex. */
  sha256: string;
}

export interface SigningKey {
  keyId: string;
  /** Base64 of the raw 32-byte public key. */
  publicKey: string;
  /** Base64 of the PKCS#8 DER private key. Secret: keychain only. */
  privateKey: string;
}

/** Trusted public keys by key id (base64 of the raw 32 bytes). */
export type TrustedKeys = Readonly<Record<string, string>>;

export function signedMessage({ slug, version, sha256 }: PackageClaim): Buffer {
  return Buffer.from(`${CONTEXT}\n${slug}\n${version}\n${sha256}`, 'utf8');
}

/** The first 16 hex characters of the sha256 of the raw public key. */
export function keyIdOf(publicKey: string): string {
  return createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex').slice(0, 16);
}

export function createSigningKey(): SigningKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64');
  return { keyId: keyIdOf(raw), publicKey: raw, privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') };
}

/** The public half of a stored private key, so the keychain needs to hold only the private key. */
export function publicKeyOf(privateKey: string): string {
  const key = createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  return Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x!, 'base64url').toString('base64');
}

export function signPackage(claim: PackageClaim, privateKey: string): MarketSignature {
  const key = createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  return { keyId: keyIdOf(publicKeyOf(privateKey)), signature: sign(null, signedMessage(claim), key).toString('base64') };
}

/** True only when a trusted key with the signature's id signed exactly this slug, version and file. */
export function verifyPackage(claim: PackageClaim, signature: MarketSignature, trusted: TrustedKeys): boolean {
  const publicKey = trusted[signature.keyId];
  if (!publicKey || keyIdOf(publicKey) !== signature.keyId) return false;
  try {
    const raw = Buffer.from(publicKey, 'base64');
    if (raw.length !== 32) return false;
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
    return verify(null, signedMessage(claim), key, Buffer.from(signature.signature, 'base64'));
  } catch {
    return false;
  }
}

/** A file's sha256, hex, read as a stream (a package can be large). */
export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}
