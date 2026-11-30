import { createSigningKey, keyIdOf, publicKeyOf, type TrustedKeys } from '@dashagent/importer';
import type { MarketSetup } from '@dashagent/types';
import type { Keychain } from '../keychain';

/**
 * Publishing setup (Settings → Publishing; only the owner publishes): the admin token and this machine's Ed25519
 * signing key, both only in the keychain. The private key is base64 PKCS#8 (64 characters), far under Windows' 1,280
 * per entry. The names can't be a stored key's (those are capitals). Never a chat tool: the token stays out of chats.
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

/**
 * Stores the token (null removes it; undefined leaves it), and makes a signing key when asked and there is none. An
 * existing key is never replaced: it may be the one built into the app.
 */
export async function writeSetup(keychain: Keychain, change: { token?: string | null; createSigningKey?: boolean }): Promise<void> {
  if (change.token === null) await keychain.delete(TOKEN).catch(() => {});
  else if (change.token !== undefined) await keychain.set(TOKEN, change.token.trim());
  if (change.createSigningKey && !(await keychain.get(SIGNING_KEY))) await keychain.set(SIGNING_KEY, createSigningKey().privateKey);
}
