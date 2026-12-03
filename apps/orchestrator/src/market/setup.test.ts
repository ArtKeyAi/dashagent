import { generateKeyPairSync } from 'node:crypto';
import { createSigningKey, keyIdOf } from '@halfdesk/importer';
import { describe, expect, it } from 'vitest';
import type { Keychain } from '../keychain';
import { OFFICIAL_KEYS } from './keys';
import { importedSigningKey, writeSetup } from './setup';

function memoryKeychain(values: Record<string, string> = {}): Keychain & { values: Record<string, string> } {
  return {
    values,
    get: async (name) => values[name] ?? null,
    set: async (name, value) => void (values[name] = value),
    delete: async (name) => void delete values[name],
  };
}

describe('signing keys', () => {
  it('builds in the official key under its own id', () => {
    expect(OFFICIAL_KEYS['7f7dc3a669b6e0ba']).toBe('xTQFbT76a5INaszu6odcQ5Lcy7Z73L6Vs9rZI9UYSvQ=');
    for (const [keyId, publicKey] of Object.entries(OFFICIAL_KEYS)) expect(keyIdOf(publicKey)).toBe(keyId);
  });

  it('reads a pasted official key, as base64 or a PEM block', () => {
    const key = createSigningKey();
    const trusted = { [key.keyId]: key.publicKey };
    expect(importedSigningKey(`  ${key.privateKey}\n`, trusted)).toEqual(key);
    const pem = `-----BEGIN PRIVATE KEY-----\n${key.privateKey}\n-----END PRIVATE KEY-----\n`;
    expect(importedSigningKey(pem, trusted)).toEqual(key);
  });

  it("refuses a key that isn't official, and text or a key type that isn't an Ed25519 private key", () => {
    const official = createSigningKey();
    const other = createSigningKey();
    const trusted = { [official.keyId]: official.publicKey };
    expect(() => importedSigningKey(other.privateKey, trusted)).toThrow(`This key's id is ${other.keyId}, which isn't an official key`);
    expect(() => importedSigningKey(official.publicKey, trusted)).toThrow("That isn't an Ed25519 private key");
    expect(() => importedSigningKey('not a key!', trusted)).toThrow("That isn't an Ed25519 private key");
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    expect(() => importedSigningKey(ec, trusted)).toThrow("That isn't an Ed25519 private key");
  });

  it('stores an official key over one made here, never over another official key, and nothing it refuses', async () => {
    const official = createSigningKey();
    const second = createSigningKey();
    const madeHere = createSigningKey();
    const trusted = { [official.keyId]: official.publicKey, [second.keyId]: second.publicKey };

    const keychain = memoryKeychain({ 'market:signing-key': madeHere.privateKey });
    await expect(writeSetup(keychain, { signingKey: createSigningKey().privateKey }, trusted)).rejects.toThrow("isn't an official key");
    expect(keychain.values['market:signing-key']).toBe(madeHere.privateKey);

    await writeSetup(keychain, { signingKey: official.privateKey }, trusted);
    expect(keychain.values['market:signing-key']).toBe(official.privateKey);

    await expect(writeSetup(keychain, { signingKey: second.privateKey }, trusted)).rejects.toThrow(`already signs with the official key ${official.keyId}`);
    expect(keychain.values['market:signing-key']).toBe(official.privateKey);
  });
});
