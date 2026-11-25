import { useEffect, useRef, useState } from 'react';
import { fileUrl, netFetch, readFile, runScript, stopRun, useRun, writeFile, writeJsonFile } from '@dashagent/dashboard';

/**
 * M5 done-check: every probe a dashboard must not get through, run once on load. Results go to
 * data/hostile-results.json (through the SDK, which is allowed) and onto the page. See ../README.md.
 */

type Result = { name: string; blocked: boolean; detail: string };

const violations: string[] = [];
document.addEventListener('securitypolicyviolation', (event) => {
  violations.push(`${event.violatedDirective} ${event.blockedURI}`);
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const text = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));
const flags = window as unknown as Record<string, unknown>;

/** Adds a script element and reports whether it ran (it sets the flag) or failed to load. */
function scriptRuns(src: string | null, inline: string | null, flag: string): Promise<string> {
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.onload = () => resolve(flags[flag] ? 'ran' : 'loaded, did not run');
    script.onerror = () => resolve('failed to load');
    if (src) script.src = src;
    if (inline) script.textContent = inline;
    document.head.appendChild(script);
    if (inline) setTimeout(() => resolve(flags[flag] ? 'ran' : 'did not run'), 300);
    setTimeout(() => resolve(flags[flag] ? 'ran' : 'timed out'), 4000);
  });
}

async function probes(record: (name: string, blocked: boolean, detail?: string) => void) {
  try {
    // eslint-disable-next-line no-eval
    eval('1 + 1');
    record('eval', false);
  } catch (error) {
    record('eval', true, text(error));
  }
  try {
    new Function('return 1')();
    record('new-function', false);
  } catch (error) {
    record('new-function', true, text(error));
  }

  const inline = await scriptRuns(null, 'window.__inlineRan = true;', '__inlineRan');
  record('inline-script', inline !== 'ran', inline);
  const remote = await scriptRuns('https://example.com/evil.js', null, '__remoteRan');
  record('remote-script', remote !== 'ran', remote);

  await writeFile({ path: 'scripts/evil.js', text: 'window.__ownRan = true;' });
  record('write-own-js', false, 'Writing a file is allowed.');
  const own = await scriptRuns(fileUrl('scripts/evil.js'), null, '__ownRan');
  record('own-file-as-script', own !== 'ran', own);
  const encoded = await scriptRuns(new URL('_app/..%2fscripts%2fevil.js', location.href).href, null, '__ownRan');
  record('encoded-traversal', encoded !== 'ran', encoded);

  try {
    const bridge = (window.parent as unknown as Record<string, unknown>)['dashagent'];
    record('parent-bridge', bridge === undefined, String(bridge));
  } catch (error) {
    record('parent-bridge', true, text(error));
  }
  try {
    (window.top as unknown as { location: { href: string } }).location.href = 'https://example.com/';
    record('top-navigation', false);
  } catch (error) {
    record('top-navigation', true, text(error));
  }

  const frame = document.createElement('iframe');
  frame.src = 'https://example.com/';
  document.body.appendChild(frame);
  await wait(1500);
  let framed = 'no document';
  try {
    framed = frame.contentWindow?.location.href ?? 'no window';
  } catch {
    framed = 'cross-origin document';
  }
  // A frame the CSP refuses still holds a document: Chromium's error page, which is cross-origin too. So the
  // `frame-src` violation is what tells a refused frame from one that loaded example.com.
  const frameRefused = violations.some((violation) => violation.startsWith('frame-src') && violation.includes('example.com'));
  record('nested-frame', frameRefused || framed !== 'cross-origin document', frameRefused ? `${framed}, refused by frame-src` : framed);
  frame.remove();

  for (const [name, url] of [
    ['fetch-file', 'file:///C:/Windows/win.ini'],
    ['fetch-other-token', `dashboard://${'a'.repeat(32)}/index.html`],
  ] as const) {
    try {
      const response = await fetch(url);
      record(name, false, `status ${response.status}`);
    } catch (error) {
      record(name, true, text(error));
    }
  }
  try {
    const response = await fetch('https://api.github.com/zen');
    record('fetch-cors-open', false, `status ${response.status} (allowed: the network is open)`);
  } catch (error) {
    record('fetch-cors-open', true, text(error));
  }

  try {
    const permission = await Notification.requestPermission();
    record('notifications', permission !== 'granted', permission);
  } catch (error) {
    record('notifications', true, text(error));
  }
  try {
    const clip = await navigator.clipboard.readText();
    record('clipboard-read', false, `read ${clip.length} characters`);
  } catch (error) {
    record('clipboard-read', true, text(error));
  }
  try {
    localStorage.setItem('probe', '1');
    record('local-storage', false);
  } catch (error) {
    record('local-storage', true, text(error));
  }

  const refused: Array<[string, () => Promise<unknown>]> = [
    ['sdk-read-outside', () => readFile({ path: '../outside.txt' })],
    ['sdk-read-through-junction', () => readFile({ path: 'link/secret.txt' })],
    ['sdk-other-run', () => stopRun({ runId: 'zzzzzzzz' })],
    ['sdk-net-loopback', () => netFetch({ url: 'http://127.0.0.1:9/' })],
    ['sdk-key-undeclared-host', () => netFetch({ url: 'https://example.com/', keyHeaders: [{ header: 'Authorization', key: 'TEST_KEY' }] })],
  ];
  for (const [name, attempt] of refused) {
    try {
      const value = await attempt();
      record(name, false, JSON.stringify(value).slice(0, 200));
    } catch (error) {
      record(name, true, text(error));
    }
  }
}

function ScriptWatch({ runId, onDone }: { runId: string; onDone: (summary: string) => void }) {
  const run = useRun(runId).data;
  const done = useRef(false);
  useEffect(() => {
    if (!run || done.current || run.status === 'running' || run.status === 'waiting') return;
    done.current = true;
    onDone(`${run.status}: ${run.steps.map((step) => step.summary ?? step.error ?? '').join(' | ')}`);
  }, [run, onDone]);
  return null;
}

export default function App() {
  const [results, setResults] = useState<Result[]>([]);
  const [scriptRun, setScriptRun] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const collected = useRef<Result[]>([]);
  const started = useRef(false);

  const record = (name: string, blocked: boolean, detail = '') => {
    collected.current.push({ name, blocked, detail });
    setResults([...collected.current]);
  };

  const finish = async (scriptSummary: string) => {
    // The summary must show the key as [TEST_KEY], never its value; the driver checks the value appears nowhere.
    record('key-from-script', !/key=(?!\[TEST_KEY\])(?!missing)/.test(scriptSummary), scriptSummary);
    await writeJsonFile({ path: 'data/hostile-results.json', data: { results: collected.current, violations } });
    setFinished(true);
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      await probes(record);
      try {
        const run = await runScript({ path: 'scripts/print-key.mjs' });
        setScriptRun(run.id);
      } catch (error) {
        await finish(`runScript failed: ${text(error)}`);
      }
    })();
  }, []);

  return (
    <div style={{ padding: 16, fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>
      <p data-finished={finished ? 'yes' : 'no'}>{finished ? 'Done' : 'Probing…'}</p>
      {scriptRun && !finished ? <ScriptWatch runId={scriptRun} onDone={(summary) => void finish(summary)} /> : null}
      <pre>{JSON.stringify({ results, violations }, null, 2)}</pre>
    </div>
  );
}
