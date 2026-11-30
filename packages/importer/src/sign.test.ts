import { describe, expect, it } from 'vitest';
import { createSigningKey, keyIdOf, publicKeyOf, signPackage, verifyPackage } from './sign';

const claim = { slug: 'blog-writer', version: '1.2.0', sha256: 'a'.repeat(64) };

describe('package signatures', () => {
  const key = createSigningKey();
  const trusted = { [key.keyId]: key.publicKey };

  it('verifies a package signed by a trusted key, and only that exact slug, version and file', () => {
    const signature = signPackage(claim, key.privateKey);
    expect(signature.keyId).toBe(key.keyId);
    expect(publicKeyOf(key.privateKey)).toBe(key.publicKey);
    expect(keyIdOf(key.publicKey)).toBe(key.keyId);
    expect(verifyPackage(claim, signature, trusted)).toBe(true);
    expect(verifyPackage({ ...claim, sha256: 'b'.repeat(64) }, signature, trusted)).toBe(false);
    expect(verifyPackage({ ...claim, version: '1.1.0' }, signature, trusted)).toBe(false);
    expect(verifyPackage({ ...claim, slug: 'other' }, signature, trusted)).toBe(false);
  });

  it('refuses an unknown key, and a trusted id paired with another key', () => {
    const other = createSigningKey();
    const signature = signPackage(claim, other.privateKey);
    expect(verifyPackage(claim, signature, trusted)).toBe(false);
    expect(verifyPackage(claim, signature, { [other.keyId]: key.publicKey })).toBe(false);
    expect(verifyPackage(claim, { ...signature, signature: 'A'.repeat(86) + '==' }, { [other.keyId]: other.publicKey })).toBe(false);
  });
});
