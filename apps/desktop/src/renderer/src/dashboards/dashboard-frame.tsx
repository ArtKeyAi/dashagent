import type { EditJob, PipelineId, RunId, RunInfo } from '@dashagent/types';
import { parseCall, type SdkMethod } from '@dashagent/dashboard/protocol';
import { useEffect, useRef, useState } from 'react';
import { Button, cn, Spinner } from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage, listen } from '@/lib/data';
import { isAlwaysAsk } from '@/pipelines/describe';
import { frameEventFor, hello, keyEventFor, parseFrameMessage, type HostMessage } from './wire';

/** An error the dashboard's code reported: its message, and where it happened when the frame knows. */
export interface FrameError {
  message: string;
  stack: string | null;
  componentStack: string | null;
}

/** What the host lends the relay: the runs it already follows, and its approval sheet (M5b D11). */
export interface FrameHost {
  runs: () => RunInfo[] | null;
  openApprovals: (target: { runId: RunId; stepId: string }) => void;
}

/** The answer a dashboard gets when it tries to decide an always-ask gate. The kit shows it beside its button. */
export const DECIDE_IN_APP = "Approve this in the app's approval sheet.";

/** How long a frame may take to say it rendered before the host shows it anyway. */
const READY_TIMEOUT = 2500;
/** The cross-fade between an old build and a new one (DESIGN.md: state changes, 180ms). */
const FADE = 180;

/**
 * A pipeline's dashboard in a sandboxed iframe: scripts, and pop-ups that main sends to the user's browser (https only);
 * no same-origin, forms, downloads or top navigation. Main
 * mints the `dashboard://<token>/` URL; the frame talks to the app only over the MessageChannel port it gets on each
 * load. The renderer only carries messages: calls go to the orchestrator with this pipeline's id added (a frame never
 * names a pipeline), results and this pipeline's events come back.
 *
 * A new build (or Reload) loads a second frame underneath; once it says it rendered, it fades in over the old one and
 * the old one goes, so the dashboard never flashes empty or shifts.
 */
export function DashboardFrame({
  pipelineId,
  version,
  job,
  title,
  host,
  onError,
}: {
  pipelineId: PipelineId;
  /** Changes when the frame should load again: a new build id, or Reload. */
  version: string;
  /** The pipeline's edit job, handed to each frame with its port. */
  job: EditJob | null;
  title: string;
  host: FrameHost;
  onError: (error: FrameError) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [mountError, setMountError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [frames, setFrames] = useState<Array<{ key: number; src: string; shown: boolean }>>([]);
  const [broken, setBroken] = useState(false);
  const [retries, setRetries] = useState(0);
  // A frame that broke is remounted once on its own; if the new one breaks too, the host says so and offers Reload.
  const remounted = useRef<string | null>(null);
  const counter = useRef(0);
  const ports = useRef(new Set<MessagePort>());
  const jobRef = useRef(job);
  jobRef.current = job;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // Read through a ref by each call, so a new host object never reconnects a frame's port.
  const hostRef = useRef(host);
  hostRef.current = host;

  // Main mints a token per mount; it's forgotten when the page leaves. A mount that answers after we left is let go.
  useEffect(() => {
    let live = true;
    let mounted: string | null = null;
    setMountError(null);
    call('dashboards.mount', { pipelineId }).then(
      (result) => {
        if (!live) {
          void call('dashboards.unmount', { url: result.url }).catch(() => {});
          return;
        }
        mounted = result.url;
        setUrl(result.url);
      },
      (cause: unknown) => live && setMountError(errorMessage(cause)),
    );
    return () => {
      live = false;
      setUrl(null);
      setFrames([]);
      if (mounted) void call('dashboards.unmount', { url: mounted }).catch(() => {});
    };
  }, [pipelineId, attempt]);

  // Each new version is a new frame on top, hidden until it's ready.
  useEffect(() => {
    if (!url) return;
    counter.current += 1;
    const key = counter.current;
    setBroken(false);
    setFrames((current) => [...current.slice(-1), { key, src: versioned(url, key), shown: false }]);
  }, [url, version, retries]);

  // This pipeline's events go to every connected frame.
  useEffect(
    () =>
      listen((event) => {
        if (event.name !== 'dashboards.frame') return;
        const forFrame = frameEventFor(pipelineId, event.payload);
        if (!forFrame) return;
        const message: HostMessage = { type: 'event', event: forFrame };
        for (const port of ports.current) port.postMessage(message);
      }),
    [pipelineId],
  );

  const show = (key: number) => {
    setFrames((current) => current.map((frame) => (frame.key === key ? { ...frame, shown: true } : frame)));
    // The older frame goes once the new one has faded in over it.
    window.setTimeout(() => setFrames((current) => current.filter((frame) => frame.key >= key)), FADE + 40);
  };

  if (mountError) {
    return (
      <div className="flex h-full items-center justify-center px-6">
        <p className="max-w-[400px] text-center text-body text-fg-secondary [overflow-wrap:anywhere]">
          Couldn’t open the dashboard: {mountError}{' '}
          <button type="button" className="text-fg underline underline-offset-2" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      </div>
    );
  }

  const anyShown = frames.some((frame) => frame.shown);
  return (
    <div className="relative h-full w-full">
      {!anyShown && <FrameLoading />}
      {frames.map((frame, index) => (
        <FrameView
          key={frame.key}
          src={frame.src}
          title={title}
          pipelineId={pipelineId}
          shown={frame.shown}
          // Only the newest frame takes input; an outgoing one is inert while it fades.
          current={index === frames.length - 1}
          jobRef={jobRef}
          hostRef={hostRef}
          ports={ports.current}
          onReady={() => show(frame.key)}
          onError={(error) => onErrorRef.current(error)}
          onBroken={() => {
            if (remounted.current !== version) {
              remounted.current = version;
              setRetries((n) => n + 1);
            } else {
              setBroken(true);
            }
          }}
        />
      ))}
      {broken && (
        <div className="absolute inset-0 flex items-center justify-center bg-bg px-6 transition-opacity duration-180 ease-out starting:opacity-0">
          <div className="flex max-w-[400px] flex-col items-center text-center">
            <h2 className="text-title-sm text-fg">The dashboard left its page</h2>
            <p className="mt-1 text-body text-fg-secondary">Dashboards can’t navigate, so it was stopped. Reload it to start it again.</p>
            <Button className="mt-6" onClick={() => setRetries((n) => n + 1)}>
              Reload dashboard
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function versioned(url: string, version: number): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('v', String(version));
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Shown only if the first frame takes a moment, so a quick load doesn't flash a spinner. */
function FrameLoading() {
  return (
    <div
      aria-busy
      className="absolute inset-0 flex items-center justify-center gap-2 text-caption text-fg-tertiary transition-opacity delay-400 duration-180 ease-out starting:opacity-0"
    >
      <Spinner />
      Loading the dashboard
    </div>
  );
}

function FrameView({
  src,
  title,
  pipelineId,
  shown,
  current,
  jobRef,
  hostRef,
  ports,
  onReady,
  onError,
  onBroken,
}: {
  src: string;
  title: string;
  pipelineId: PipelineId;
  shown: boolean;
  current: boolean;
  jobRef: { current: EditJob | null };
  hostRef: { current: FrameHost };
  ports: Set<MessagePort>;
  onReady: () => void;
  onError: (error: FrameError) => void;
  onBroken: () => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ onReady, onError, onBroken });
  latest.current = { onReady, onError, onBroken };

  useEffect(() => {
    const iframe = ref.current;
    if (!iframe) return;
    let port: MessagePort | null = null;
    let readyTimer = 0;
    let ready = false;
    const markReady = () => {
      if (ready) return;
      ready = true;
      window.clearTimeout(readyTimer);
      latest.current.onReady();
    };

    const reply = (target: MessagePort, message: HostMessage) => {
      if (port === target) target.postMessage(message);
    };

    const onMessage = (target: MessagePort) => (event: MessageEvent) => {
      const message = parseFrameMessage(event.data);
      if (!message) return;
      switch (message.type) {
        case 'call': {
          const checked = parseCall(message);
          if (!checked.ok) {
            reply(target, { type: 'result', id: message.id, ok: false, error: { message: checked.message } });
            return;
          }
          relay(pipelineId, checked.method, checked.params, hostRef.current).then(
            (result) => reply(target, { type: 'result', id: message.id, ok: true, result }),
            (cause: unknown) => reply(target, { type: 'result', id: message.id, ok: false, error: { message: errorMessage(cause) } }),
          );
          return;
        }
        case 'key': {
          const init = keyEventFor(message.key, platform === 'darwin');
          if (init) window.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
          return;
        }
        case 'ready':
          markReady();
          return;
        case 'error':
          latest.current.onError({ message: message.message, stack: message.stack, componentStack: message.componentStack ?? null });
          return;
      }
    };

    // A frame loads once. A second load means it navigated (main blocks that, and Chromium shows an error page): it
    // gets no port, and the host says the dashboard stopped.
    let loads = 0;
    const onLoad = () => {
      loads += 1;
      if (port) {
        ports.delete(port);
        port.close();
        port = null;
      }
      if (loads > 1) {
        window.clearTimeout(readyTimer);
        latest.current.onBroken();
        return;
      }
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = onMessage(port);
      ports.add(port);
      // The frame's origin is opaque (sandboxed without same-origin), so '*' is the only target that reaches it.
      iframe.contentWindow?.postMessage(hello(jobRef.current), '*', [channel.port2]);
      window.clearTimeout(readyTimer);
      readyTimer = window.setTimeout(markReady, READY_TIMEOUT);
    };

    iframe.addEventListener('load', onLoad);
    return () => {
      iframe.removeEventListener('load', onLoad);
      window.clearTimeout(readyTimer);
      if (port) {
        ports.delete(port);
        port.close();
      }
    };
  }, [pipelineId, ports, jobRef, hostRef]);

  return (
    <iframe
      ref={ref}
      src={src}
      title={title}
      // No allow-same-origin, so the frame can't reach the app's storage, DOM or bridge. Pop-ups reach main's window-open
      // handler, which sends https to the user's browser and denies the rest (spike: frame.md).
      sandbox="allow-scripts allow-popups"
      // The kit's Copy buttons write to the clipboard; main grants dashboards that one permission and nothing else.
      allow="clipboard-write"
      referrerPolicy="no-referrer"
      inert={!current || undefined}
      className={cn(
        'absolute inset-0 size-full border-0 bg-bg transition-opacity duration-180 ease-out motion-reduce:duration-120',
        shown ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    />
  );
}

/**
 * Carries one checked SDK call. Opening or revealing a file is the host's job: the orchestrator resolves the path
 * inside the pipeline folder, then the app opens it. The approval sheet is the host's too (M5b D11):
 * - `approvals.show` opens it on a gate and answers `{}`;
 * - `runs.decide` on a money, publish, send or delete gate is never forwarded, approve or reject: the sheet opens on
 *   that gate and the frame's call fails with `DECIDE_IN_APP`. The orchestrator refuses it in code as well; this is
 *   where the user is shown the way. A gate the host can't look up is not forwarded either.
 * Everything else goes to the orchestrator as it is.
 */
async function relay(pipelineId: PipelineId, method: SdkMethod, params: unknown, host: FrameHost): Promise<unknown> {
  if (method === 'files.open' || method === 'files.reveal') {
    const { path } = params as { path: string };
    const resolved = await call('dashboards.filePath', { pipelineId, path });
    await call(method, { path: resolved.path });
    return {};
  }
  if (method === 'approvals.show') {
    const { runId, stepId } = params as { runId: RunId; stepId: string };
    host.openApprovals({ runId, stepId });
    return {};
  }
  if (method === 'runs.decide') {
    const { runId, stepId } = params as { runId: RunId; stepId: string };
    const known = host.runs()?.find((run) => run.id === runId);
    const gateIn = (run: RunInfo | undefined) => run?.gates.find((gate) => gate.stepId === stepId);
    // A gate newer than the host's copy is looked up afresh; a run that can't be read fails the call here.
    const run = known && gateIn(known) ? known : await call('runs.get', { runId });
    const gate = gateIn(run);
    if (run.pipelineId === pipelineId && gate && isAlwaysAsk(gate.spec.kind)) {
      host.openApprovals({ runId, stepId });
      throw new Error(DECIDE_IN_APP);
    }
  }
  return call('dashboards.call', { pipelineId, method, params });
}
