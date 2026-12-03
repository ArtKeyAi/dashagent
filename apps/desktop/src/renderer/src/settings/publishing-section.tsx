import type { MarketSetup } from '@halfdesk/types';
import { Check, Copy, Info, KeyRound } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, cn, Input, LoadingButton, Notice, Skeleton } from '@halfdesk/ui';
import { call, errorMessage } from '@/lib/data';
import { putMarketSetup } from '@/market/store';

/**
 * Settings → Publishing (M8): only the marketplace's owner publishes, from a computer with the admin token (kept in the
 * keychain, never shown again) and a signing key: made here, or the official one pasted in with "Use an existing key"
 * (it goes straight to the keychain, and only an official key is taken). It shows the server this build talks to, or
 * that the build has none. On anyone else's computer it stays one line, with "Set up publishing" behind a button.
 */
export function PublishingSection() {
  const id = useId();
  const [setup, setSetup] = useState<MarketSetup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<'token' | 'remove' | 'key' | 'import' | null>(null);
  const [error, setError] = useState<{ on: 'token' | 'key' | 'import'; text: string } | null>(null);
  const [tried, setTried] = useState(false);
  const [importing, setImporting] = useState(false);
  const [privateKey, setPrivateKey] = useState('');
  const tokenField = useRef<HTMLInputElement>(null);
  const keyField = useRef<HTMLInputElement>(null);

  const load = () => {
    setLoadError(null);
    call('market.setup', {}).then(
      (next) => {
        setSetup(next);
        putMarketSetup(next);
      },
      (cause: unknown) => setLoadError(errorMessage(cause)),
    );
  };
  useEffect(load, []);

  const change = async (on: 'token' | 'remove' | 'key' | 'import', params: { token?: string | null; createSigningKey?: boolean; signingKey?: string }) => {
    setBusy(on);
    setError(null);
    try {
      const next = await call('market.setSetup', params);
      setSetup(next);
      putMarketSetup(next);
      if (on === 'token') {
        setToken('');
        setTried(false);
      }
      if (on === 'import') {
        setPrivateKey('');
        setImporting(false);
      }
    } catch (cause) {
      setError({ on: on === 'remove' ? 'token' : on, text: errorMessage(cause) });
    } finally {
      setBusy(null);
    }
  };

  const startImport = () => {
    setImporting(true);
    setError(null);
    requestAnimationFrame(() => keyField.current?.focus());
  };
  const cancelImport = () => {
    setImporting(false);
    setPrivateKey('');
    if (error?.on === 'import') setError(null);
  };

  const tokenError = token.trim().length < 16 ? 'The admin token is at least 16 characters.' : null;
  const saveToken = () => {
    setTried(true);
    if (tokenError || busy) return;
    void change('token', { token: token.trim() });
  };

  const open = setup !== null && Boolean(setup.serverUrl) && (asked || setup.token || setup.signingKey !== null);

  return (
    <section aria-labelledby={`${id}-publishing`}>
      <h2 id={`${id}-publishing`} className="text-title-sm text-fg">
        Publishing
      </h2>
      <p className="mt-0.5 text-body text-fg-secondary">
        Puts suites in the marketplace. Only the marketplace’s owner publishes, from a computer with the admin token and a signing key.
      </p>

      {loadError ? (
        <Notice tone="failed" className="mt-3" action={<Button size="sm" onClick={load}>Try again</Button>}>
          Couldn’t read the publishing settings: {loadError}
        </Notice>
      ) : setup === null ? (
        <div aria-hidden className="mt-5 flex items-center justify-between gap-6 border-t border-border pt-4">
          <Skeleton className="h-3.5 w-48" />
          <Skeleton className="h-8 w-36 rounded-sm" />
        </div>
      ) : !setup.serverUrl ? (
        <Row title="Not set up in this build" hint="This copy of Halfdesk was built without a marketplace server, so there’s nowhere to publish to." />
      ) : !open ? (
        <Row
          title="Not set up on this computer"
          hint={
            <>
              Publishes to <span className="font-mono">{setup.serverUrl}</span>.
            </>
          }
          action={
            <Button
              className="shrink-0"
              onClick={() => {
                setAsked(true);
                requestAnimationFrame(() => tokenField.current?.focus());
              }}
            >
              Set up publishing
            </Button>
          }
        />
      ) : (
        <div className="appear">
          <Row title="Server" hint="Where this build publishes, set when it was built.">
            <p className="max-w-full font-mono text-caption text-fg-secondary [overflow-wrap:anywhere]">{setup.serverUrl}</p>
          </Row>

          <div className="mt-4 border-t border-border pt-4">
            <div className="flex items-start justify-between gap-6">
              <div className="min-w-0">
                <label htmlFor={`${id}-token`} className="text-body font-medium text-fg">
                  Admin token
                </label>
                <p className="mt-0.5 text-caption text-fg-secondary">
                  {setup.token
                    ? 'Stored in your system’s keychain. It isn’t shown again; paste a new one to replace it.'
                    : 'The server’s ADMIN_TOKEN. It goes straight to your system’s keychain.'}
                </p>
              </div>
              {setup.token && (
                <span className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-caption text-fg-secondary">
                  <Check className="size-3.5" strokeWidth={1.75} aria-hidden />
                  Stored
                </span>
              )}
            </div>
            <form
              className="mt-3 flex flex-wrap items-start gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                saveToken();
              }}
            >
              <div className="min-w-0 flex-1 basis-64">
                <Input
                  ref={tokenField}
                  id={`${id}-token`}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={token}
                  maxLength={500}
                  placeholder={setup.token ? 'Paste a new token to replace it' : 'Paste the admin token'}
                  invalid={tried && Boolean(tokenError)}
                  aria-describedby={tried && tokenError ? `${id}-token-error` : undefined}
                  onChange={(event) => setToken(event.target.value)}
                />
                {tried && tokenError && (
                  <p id={`${id}-token-error`} className="mt-1.5 text-caption text-fg">
                    <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />
                    {tokenError}
                  </p>
                )}
              </div>
              <LoadingButton type="submit" loading={busy === 'token'} disabled={!token || busy === 'remove'}>
                {setup.token ? 'Replace' : 'Save token'}
              </LoadingButton>
              {setup.token && (
                <LoadingButton variant="ghost" loading={busy === 'remove'} disabled={busy === 'token'} onClick={() => void change('remove', { token: null })}>
                  Remove
                </LoadingButton>
              )}
            </form>
            {error?.on === 'token' && (
              <Notice tone="failed" className="mt-3">
                {error.text}
              </Notice>
            )}
          </div>

          <div className="mt-4 border-t border-border pt-4">
            <div className="flex items-start justify-between gap-6">
              <div className="min-w-0">
                <p className="text-body font-medium text-fg">Signing key</p>
                <p className="mt-0.5 text-caption text-fg-secondary">
                  {setup.signingKey
                    ? 'Every package you publish is signed with it on this computer. The private half never leaves the keychain.'
                    : 'Kept in this computer’s keychain. Packages you publish are signed with it, so installs can tell they’re yours.'}
                </p>
              </div>
              {!(setup.signingKey && setup.trusted) && !importing && (
                <div className="flex shrink-0 flex-wrap justify-end gap-2">
                  {!setup.signingKey && (
                    <LoadingButton variant="ghost" loading={busy === 'key'} disabled={busy === 'import'} onClick={() => void change('key', { createSigningKey: true })}>
                      Create signing key
                    </LoadingButton>
                  )}
                  <Button disabled={busy === 'key'} onClick={startImport}>
                    <KeyRound strokeWidth={1.75} aria-hidden />
                    Use an existing key
                  </Button>
                </div>
              )}
            </div>
            {importing && (
              <form
                className="appear mt-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (privateKey.trim() && !busy) void change('import', { signingKey: privateKey });
                }}
              >
                <label htmlFor={`${id}-private-key`} className="text-label text-fg">
                  Private key
                </label>
                <p id={`${id}-private-key-hint`} className="mt-0.5 text-caption text-fg-secondary">
                  The official key’s private half, as base64 PKCS#8. It goes straight to your system’s keychain, and only an
                  official key is taken.
                </p>
                <div className="mt-2 flex flex-wrap items-start gap-2">
                  <Input
                    ref={keyField}
                    id={`${id}-private-key`}
                    className="min-w-0 flex-1 basis-64"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={privateKey}
                    maxLength={1000}
                    placeholder="Paste the private key"
                    invalid={error?.on === 'import'}
                    aria-describedby={`${id}-private-key-hint`}
                    onChange={(event) => setPrivateKey(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') cancelImport();
                    }}
                  />
                  <Button variant="ghost" disabled={busy === 'import'} onClick={cancelImport}>
                    Cancel
                  </Button>
                  <LoadingButton type="submit" loading={busy === 'import'} disabled={!privateKey.trim()}>
                    Save key
                  </LoadingButton>
                </div>
              </form>
            )}
            {setup.signingKey && (
              <dl className="mt-3 flex flex-col gap-2 rounded-md border border-border px-3 py-2.5">
                <KeyLine term="Key id" value={setup.signingKey.keyId} />
                <KeyLine term="Public key" value={setup.signingKey.publicKey} />
              </dl>
            )}
            {setup.signingKey && (
              <div className="mt-3 flex items-start gap-2 text-caption text-fg-secondary">
                {setup.trusted ? (
                  <>
                    <Check className="mt-px size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
                    <span>Trusted by this build: packages signed with it install.</span>
                  </>
                ) : (
                  <>
                    <Info className="mt-px size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
                    <span>
                      Not trusted by this build yet. The app trusts only public keys built into it: add this one to{' '}
                      <span className="font-mono">OFFICIAL_KEYS</span> and build again, or, in a test instance only, to{' '}
                      <span className="font-mono">HALFDESK_MARKET_TEST_KEYS</span>. Until then, installs refuse what it signs.
                    </span>
                  </>
                )}
              </div>
            )}
            {error?.on === 'key' && (
              <Notice tone="failed" className="mt-3">
                Couldn’t create the signing key: {error.text}
              </Notice>
            )}
            {error?.on === 'import' && (
              <Notice tone="failed" className="mt-3">
                Couldn’t use that key: {error.text}
              </Notice>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Row({ title, hint, action, children }: { title: string; hint: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mt-5 border-t border-border pt-4">
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <p className="text-body font-medium text-fg">{title}</p>
          <p className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">{hint}</p>
        </div>
        {action}
      </div>
      {children && <div className="mt-2">{children}</div>}
    </div>
  );
}

/** A key's id or public key in mono, with Copy; the label swaps to Copied without moving. */
function KeyLine({ term, value }: { term: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className="grid grid-cols-[80px_minmax(0,1fr)_auto] items-center gap-3">
      <dt className="text-label text-fg-tertiary">{term}</dt>
      <dd className="min-w-0 truncate font-mono text-caption text-fg select-text" title={value}>
        {value}
      </dd>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Copy the ${term.toLowerCase()}`}
        className="-mr-1.5"
        onClick={() =>
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setCopied(false), 1500);
          }, () => {})
        }
      >
        <span className="grid">
          <span className={cn('col-start-1 row-start-1 inline-flex items-center gap-1.5', copied && 'invisible')}>
            <Copy strokeWidth={1.75} aria-hidden />
            Copy
          </span>
          <span className={cn('col-start-1 row-start-1 inline-flex items-center gap-1.5', !copied && 'invisible')}>
            <Check strokeWidth={1.75} aria-hidden />
            Copied
          </span>
        </span>
      </Button>
    </div>
  );
}
