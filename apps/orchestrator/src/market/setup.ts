import { createPrivateKey } from 'node:crypto';
import { createSigningKey, keyIdOf, publicKeyOf, type TrustedKeys } from '@halfdesk/importer';
import type { MarketSetup } from '@halfdesk/types';
import type { Keychain } from '../keychain';

/**
 * Publishing setup (Settings → Publishing; only the owner publishes): the admin token and this machine's Ed25519
 * signing key, both only in the keychain. The private key is base64 PKCS#8 (64 characters), far under Windows' 1,280
 * per entry. The names can't be a stored key's (those are capitals). Never a chat tool: the token stays out of chats,
 * and an existing key comes in only through Settings or the chat's secure card.
 */

const TOKEN = 'market:admin-token';
const SIGNING_KEY = 'market:signing-key';

export interface SigningKeyPair {
  keyId: string;
  publicKey: string;
  privateKey: string;
}

export async function signingKey(keychain: Keychain): Promise<SigningKeyPair | null> {
  const privateKey = await keychain.get(SIGNING_KEY);
  if (!privateKey) return null;
  const publicKey = publicKeyOf(privateKey);
  return { keyId: keyIdOf(publicKey), publicKey, privateKey };
}

/** The admin token, or a plain refusal when it isn't stored. */
export async function adminToken(keychain: Keychain): Promise<string> {
  const token = await keychain.get(TOKEN);
  if (!token) throw new Error("Publishing isn't set up: add the admin token in Settings → Publishing.");
  return token;
}

export async function readSetup(keychain: Keychain, serverUrl: string | null, trusted: TrustedKeys): Promise<MarketSetup> {
  const token = await keychain.get(TOKEN).catch(() => null);
  const key = await signingKey(keychain).catch(() => null);
  return {
    serverUrl,
    token: token !== null,
    signingKey: key ? { keyId: key.keyId, publicKey: key.publicKey } : null,
    trusted: key !== null && trusted[key.keyId] === key.publicKey,
  };
}

const NOT_A_KEY = "That isn't an Ed25519 private key. Paste the private key as base64 PKCS#8 (64 characters), or its PEM block.";

/**
 * "Use an existing key": a pasted private key (base64 PKCS#8, or the same as a PEM block), read and checked. Only an
 * official key is taken (`trusted`), so a typo or another key can't become the one this computer signs with.
 */
export function importedSigningKey(text: string, trusted: TrustedKeys): SigningKeyPair {
  const base64 = text.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error(NOT_A_KEY);
  let privateKey: string;
  try {
    const key = createPrivateKey({ key: Buffer.from(base64, 'base64'), format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyType !== 'ed25519') throw new Error(NOT_A_KEY);
    privateKey = key.export({ format: 'der', type: 'pkcs8' }).toString('base64');
  } catch {
    throw new Error(NOT_A_KEY);
  }
  const publicKey = publicKeyOf(privateKey);
  const keyId = keyIdOf(publicKey);
  if (trusted[keyId] !== publicKey) {
    throw new Error(`This key's id is ${keyId}, which isn't an official key this build trusts. Paste the official signing key.`);
  }
  return { keyId, publicKey, privateKey };
}

/**
 * Stores the token (null removes it; undefined leaves it); makes a signing key when asked and there is none; takes an
 * existing official key (`importedSigningKey`). A trusted key in the keychain is never replaced: it may be the only
 * copy of an official key's private half. An untrusted one (made here, never built in) gives way to an official one.
 */
export async function writeSetup(
  keychain: Keychain,
  change: { token?: string | null; createSigningKey?: boolean; signingKey?: string },
  trusted: TrustedKeys,
): Promise<void> {
  if (change.signingKey !== undefined) {
    const imported = importedSigningKey(change.signingKey, trusted);
    const stored = await signingKey(keychain);
    if (stored && stored.keyId !== imported.keyId && trusted[stored.keyId] === stored.publicKey) {
      throw new Error(`This computer already signs with the official key ${stored.keyId}. Publishing keeps it.`);
    }
    if (stored?.keyId !== imported.keyId) await keychain.set(SIGNING_KEY, imported.privateKey);
  }
  if (change.token === null) await keychain.delete(TOKEN).catch(() => {});
  else if (change.token !== undefined) await keychain.set(TOKEN, change.token.trim());
  if (change.createSigningKey && !(await keychain.get(SIGNING_KEY))) await keychain.set(SIGNING_KEY, createSigningKey().privateKey);
}
