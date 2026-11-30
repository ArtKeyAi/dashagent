import type { RestartCheck, UpdateSettings, UpdateStatus } from '@dashagent/types';
import type { DemoContext, Handler } from './backend';

/**
 * Development only: Dashagent's own updates (M8), in memory, walking every phase. Demo: 0.9.1 is available with short
 * notes; Download runs for a few seconds, then Restart asks first (2 runs and 1 import are going), and Restart anyway
 * "installs" it. Worst: a long prerelease version, very long notes, a 3.4 GB download that fails at 63% with a long
 * error, then Try again. Empty: a build without a server (`unsupported`).
 */

const NOTES = `### Faster runs
- Steps that wait on the same agent now share one session, so a five-step run starts about **40% sooner**.
- The run panel keeps its scroll position while a step streams.

### Fixes
- A schedule that fired while the computer slept now runs once, not twice.
- Export keeps the suite's icon. See [the changelog](https://example.com/changelog) for the rest.`;

const WORST_NOTES = `## Everything in 10.12.3-beta.27

${Array.from({ length: 40 }, (_, index) => `- Change ${index + 1}: ${'a fairly long sentence about what changed and why it matters to people who run suites every day '.repeat((index % 3) + 1)}`).join('\n')}

| Area | Before | After |
|---|---|---|
| Startup | 4.2 s | 1.9 s |
| A very long column heading that keeps going | ${'x'.repeat(120)} | done |

\`\`\`
${'C:\\Users\\someone-with-a-very-long-name\\AppData\\Local\\Programs\\Dashagent\\resources\\orchestrator\\'.repeat(3)}
\`\`\`

<script>alert('raw HTML is never rendered')</script> <img src="https://example.com/tracker.png" alt="tracker">

${'Unbrokenwordthatgoesonandonwithoutanyspaceatallsoitmustwrapsomewhere'.repeat(6)}`;

const LONG_ERROR =
  'Couldn’t reach the update server. Check your connection and try again. net::ERR_CONNECTION_RESET while reading https://updates.example.com/updates/beta/Dashagent-Setup-10.12.3-beta.27-x64.exe (attempt 3 of 3, after 1,284,931,072 of 3,650,722,201 bytes) '.repeat(
    3,
  );

export function updatesDemo(context: DemoContext, _handlers: Record<string, Handler>): Record<string, Handler> {
  const { fixture } = context;
  const worst = fixture === 'worst';
  const settings: UpdateSettings = { autoCheck: true, channel: worst ? 'beta' : 'stable' };
  const found = worst
    ? { version: '10.12.3-beta.27+build.20261130.4417', notes: WORST_NOTES, bytes: 3_650_722_201 }
    : { version: '0.9.1', notes: NOTES, bytes: 148_372_480 };
  let status: UpdateStatus = {
    phase: fixture === 'empty' ? 'unsupported' : 'available',
    currentVersion: worst ? '10.12.2-beta.26+build.20261101.3990' : '0.9.0',
    version: fixture === 'empty' ? null : found.version,
    notes: fixture === 'empty' ? null : found.notes,
    bytes: fixture === 'empty' ? null : found.bytes,
    percent: null,
    manualUrl: null,
    message: fixture === 'empty' ? "Updates and the marketplace aren't set up in this build." : null,
    lastChecked: fixture === 'empty' ? null : Date.now() - 12 * 60_000,
    settings,
  };
  let busy: RestartCheck = { runs: 2, imports: 1 };
  let timer: ReturnType<typeof setInterval> | undefined;

  const set = (patch: Partial<UpdateStatus>) => {
    status = { ...status, ...patch };
    context.emit({ name: 'app.updates', payload: status });
    return status;
  };

  const check = async () => {
    if (status.phase === 'unsupported' || status.phase === 'downloading' || status.phase === 'ready') return status;
    set({ phase: 'checking', message: null });
    await context.sleep(900);
    // A demo that was just "installed" is up to date; otherwise the same update is found again.
    if (status.currentVersion === found.version) return set({ phase: 'idle', version: null, notes: null, bytes: null, lastChecked: Date.now() });
    return set({ phase: 'available', ...found, percent: null, lastChecked: Date.now() });
  };

  return {
    'app.updates': async () => {
      await context.sleep(120);
      return status;
    },
    'app.updatesCheck': () => check(),
    'app.updatesDownload': async () => {
      if (status.phase !== 'available' && status.phase !== 'error') throw new Error("There's no update to download. Check for updates first.");
      clearInterval(timer);
      set({ phase: 'downloading', percent: 0, message: null });
      timer = setInterval(() => {
        const percent = Math.min(100, (status.percent ?? 0) + (worst ? 3 : 7));
        if (worst && percent >= 63) {
          clearInterval(timer);
          set({ phase: 'error', percent: null, message: LONG_ERROR });
        } else if (percent >= 100) {
          clearInterval(timer);
          set({ phase: 'ready', percent: 100 });
        } else set({ percent });
      }, 300);
      return status;
    },
    'app.updatesInstall': async ({ force }: { force?: boolean }) => {
      if (status.phase !== 'ready') throw new Error('No update is downloaded yet.');
      if (!force && busy.runs + busy.imports > 0) return { busy };
      busy = { runs: 0, imports: 0 };
      await context.sleep(600);
      set({ phase: 'idle', currentVersion: found.version, version: null, notes: null, bytes: null, percent: null, lastChecked: Date.now() });
      return { busy: null };
    },
    'app.updatesSetSettings': async (patch: Partial<UpdateSettings>) => {
      const channelChanged = patch.channel !== undefined && patch.channel !== status.settings.channel;
      set({ settings: { ...status.settings, ...patch } });
      if (channelChanged && !['unsupported', 'downloading', 'ready'].includes(status.phase)) {
        set({ phase: 'idle', version: null, notes: null, bytes: null, percent: null });
        void check();
      }
      return status;
    },
  };
}
