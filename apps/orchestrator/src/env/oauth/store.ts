import { z } from 'zod';
import type { Keychain } from '../../keychain';

/**
 * A server's sign-in, kept only in the keychain under `mcp-oauth:<serverId>`. `issuer` (the authorization server
 * URL) is stamped by the SDK's `auth()` and kept unchanged, so a refresh goes back to the server that issued it.
 */
export const SignIn = z.object({
  client: z.object({
    client_id: z.string(),
    client_secret: z.string().optional(),
    token_endpoint_auth_method: z.string().optional(),
    issuer: z.string().optional(),
  }),
  tokens: z.object({
    access_token: z.string(),
    token_type: z.string(),
    refresh_token: z.string().optional(),
    scope: z.string().optional(),
    issuer: z.string().optional(),
  }),
  /** When the access token expires (ms), or null when the server didn't say. */
  expiresAt: z.number().nullable(),
  /** The RFC 8707 resource indicator the sign-in used, sent again on refresh. */
  resource: z.string().optional(),
});
export type SignIn = z.infer<typeof SignIn>;

/**
 * Windows Credential Manager holds at most 1,280 characters per entry (2,560 bytes of UTF-16), and a record with
 * JWT-sized tokens is longer. A long record is split: the main entry holds `{"parts":n}`, the parts `:1`…`:n`.
 */
export const PART_SIZE = 1000;

const entry = (serverId: string) => `mcp-oauth:${serverId}`;
const part = (serverId: string, index: number) => `${entry(serverId)}:${index + 1}`;
const Parts = z.object({ parts: z.number().int().positive() });

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function partCount(keychain: Keychain, serverId: string): Promise<number> {
  const head = await keychain.get(entry(serverId));
  const parts = head === null ? undefined : Parts.safeParse(parse(head));
  return parts?.success ? parts.data.parts : 0;
}

/** The stored sign-in, or null when there's none or it can't be read whole. */
export async function readSignIn(keychain: Keychain, serverId: string): Promise<SignIn | null> {
  const head = await keychain.get(entry(serverId));
  if (head === null) return null;
  let text = head;
  const parts = Parts.safeParse(parse(head));
  if (parts.success) {
    const values = await Promise.all(Array.from({ length: parts.data.parts }, (_, index) => keychain.get(part(serverId, index))));
    if (values.some((value) => value === null)) return null;
    text = values.join('');
  }
  const signIn = SignIn.safeParse(parse(text));
  return signIn.success ? signIn.data : null;
}

/** Stores the sign-in (only the fields above), replacing any earlier one and its leftover parts. */
export async function writeSignIn(keychain: Keychain, serverId: string, signIn: SignIn): Promise<void> {
  const text = JSON.stringify(SignIn.parse(signIn));
  const before = await partCount(keychain, serverId);
  const chunks = text.length <= PART_SIZE ? [] : Array.from({ length: Math.ceil(text.length / PART_SIZE) }, (_, index) => text.slice(index * PART_SIZE, (index + 1) * PART_SIZE));
  for (const [index, chunk] of chunks.entries()) await keychain.set(part(serverId, index), chunk);
  await keychain.set(entry(serverId), chunks.length ? JSON.stringify({ parts: chunks.length }) : text);
  for (let index = chunks.length; index < before; index++) await keychain.delete(part(serverId, index));
}

export async function deleteSignIn(keychain: Keychain, serverId: string): Promise<void> {
  const count = await partCount(keychain, serverId);
  for (let index = 0; index < count; index++) await keychain.delete(part(serverId, index));
  await keychain.delete(entry(serverId));
}
