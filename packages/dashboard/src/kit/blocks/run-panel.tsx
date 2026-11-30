import { runElapsedMs, type BundleItem, type RunInfo } from '@dashagent/types';
import { Button, cn, Notice } from '@dashagent/ui';
import { Component, createRef, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { showApproval } from '../../react/actions';
import { useActions } from '../../react/actions-run';
import { useDashboard, useNow, useResource, useSuite } from '../../react/hooks';
import { isActive } from '../../react/live';
import { useActiveRuns } from '../../react/runs-live';
import { formatDuration } from '../format';
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from '../icons';
import { itemWord, outputItem, panelSummary, readable, runHeading, runStages, shownDone, type OutputBundle, type RunNames, type Stage } from '../run-stages';
import { Sheet } from '../sheet';
import { StatusMark } from '../status-mark';
import { BundleView } from './bundle-view';
import { Outputs } from './outputs';
import { errorMessage } from './util';

/**
 * M6d: the floating run panel at the bottom right of the dashboard. It shows only while runs go and for the minute
 * after they end: when a run starts it comes in with a row per run: what it is ("Write post · Best running shoes"), its
 * stages as the subagents take their turns, Review on a gate that waits for you (the app's approval sheet decides),
 * and at the end a link to what it made. When the last finished run's minute is up it leaves, so it never sits over the
 * page while nothing runs. It reads `useActiveRuns`, so it's the same after a page switch or a reload.
 */

// The panel's own state lives with the frame, not the component: a page that remounts it keeps it as it was.
const panel = { folded: false, shown: false, seen: new Set<string>() };

/** Nothing moves under reduced motion but opacity, and nothing moves at all for a keyboard action. */
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const fromKeyboard = () => typeof document !== 'undefined' && document.documentElement.dataset['modality'] === 'keyboard';

const LEAVE_MS = 150;
const NO_RUNS: RunInfo[] = [];
const FOLD_MS = 150;

// ---- Motion: parts that move when the layout changes ----------------------------------------------

type Measured = Map<string, { bottom: number; height: number }>;

function currentTransform(element: HTMLElement): { y: number; scale: number } {
  const value = getComputedStyle(element).transform;
  if (!value || value === 'none') return { y: 0, scale: 1 };
  const matrix = new DOMMatrixReadOnly(value);
  return { y: matrix.m42, scale: matrix.m22 || 1 };
}

const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const moves = new WeakMap<HTMLElement, Animation>();

/**
 * Carries a part from `from` home in 200ms, ease-out. A move of its own, so a row's fade (a CSS transition) runs on
 * untouched; a new move replaces the one in flight, from where the part is.
 */
function settle(element: HTMLElement, from: string) {
  moves.get(element)?.cancel();
  moves.set(element, element.animate([{ transform: from }, { transform: 'none' }], { duration: 200, easing: EASE_OUT }));
}

/**
 * Parts marked `data-flip` glide from where they were to where the new layout puts them (transform only, 200ms), so
 * nothing jumps when a row comes, leaves or grows. The panel hangs from its bottom edge, so parts are matched by
 * their bottom. `data-flip-scale` (the panel's surface) scales from its bottom instead, so its top edge travels
 * with the header. Measured mid-flight, a new change carries on from where things are: every move reverses.
 */
class Flip extends Component<{ instant: boolean; children: ReactNode }> {
  root = createRef<HTMLDivElement>();

  override getSnapshotBeforeUpdate(): Measured | null {
    const root = this.root.current;
    if (!root) return null;
    const measured: Measured = new Map();
    for (const element of root.querySelectorAll<HTMLElement>('[data-flip]')) {
      const rect = element.getBoundingClientRect();
      measured.set(element.dataset['flip']!, { bottom: rect.bottom, height: rect.height });
    }
    return measured;
  }

  override componentDidUpdate(_props: unknown, _state: unknown, measured: Measured | null) {
    const root = this.root.current;
    if (!root || !measured) return;
    const still = this.props.instant || reducedMotion();
    for (const element of root.querySelectorAll<HTMLElement>('[data-flip]')) {
      // A keyboard action, or reduced motion: everything lands at once.
      if (still) {
        moves.get(element)?.cancel();
        continue;
      }
      const before = measured.get(element.dataset['flip']!);
      if (!before) continue;
      const rect = element.getBoundingClientRect();
      const now = currentTransform(element);
      if (element.dataset['flipScale'] !== undefined) {
        const height = rect.height / now.scale;
        if (height > 0 && Math.abs(before.height - height) >= 0.5) settle(element, `scaleY(${before.height / height})`);
      } else {
        const delta = before.bottom - (rect.bottom - now.y);
        if (Math.abs(delta) >= 0.5) settle(element, `translateY(${delta}px)`);
      }
    }
  }

  override render() {
    return (
      <div ref={this.root} className="relative">
        {this.props.children}
      </div>
    );
  }
}

/** A list that keeps a removed item a moment longer, marked leaving, at the place it had, so it can fade out. */
function useLeaving(runs: readonly RunInfo[]): Array<{ run: RunInfo; leaving: boolean }> {
  const [previous, setPrevious] = useState(runs);
  const [leaving, setLeaving] = useState<Array<{ run: RunInfo; index: number }>>([]);
  if (previous !== runs) {
    const ids = new Set(runs.map((run) => run.id));
    const removed = previous.flatMap((run, index) => (ids.has(run.id) ? [] : [{ run, index }]));
    setPrevious(runs);
    if (removed.length > 0 || leaving.some((item) => ids.has(item.run.id))) {
      setLeaving([...leaving.filter((item) => !ids.has(item.run.id)), ...removed]);
    }
  }
  useEffect(() => {
    if (leaving.length === 0) return;
    const timer = setTimeout(() => setLeaving([]), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  const list = runs.map((run) => ({ run, leaving: false }));
  for (const item of [...leaving].sort((a, b) => a.index - b.index)) {
    list.splice(Math.min(item.index, list.length), 0, { run: item.run, leaving: true });
  }
  return list;
}

// ---- Outputs -----------------------------------------------------------------------------------

/** The bundles named in `outputs`, with their items, in one fetch that a folder change refreshes. */
function useOutputBundles(outputs: Readonly<Record<string, string>> | undefined, wanted: boolean): OutputBundle[] {
  const { call } = useDashboard();
  const names = Object.keys(outputs ?? {}).sort();
  const lists = useResource(
    wanted && names.length > 0 ? `run-panel:bundles:${names.join(',')}` : null,
    // A bundle that can't be read links nothing; the rest still do.
    () => Promise.all(names.map((name) => call('bundles.list', { name }).catch((): BundleItem[] => []))),
    ['files'],
  );
  return names.map((name, index) => ({ noun: outputs?.[name]?.trim() || readable(name), items: lists.data?.[index] ?? [] }));
}

type Opened = { kind: 'item'; item: BundleItem; noun: string } | { kind: 'files'; run: RunInfo; heading: string };

// ---- The panel ---------------------------------------------------------------------------------

/**
 * The run panel. Put it once in the App, beside the pages: `<RunPanel />`. Every prop is optional.
 * - `labels` names stages by subagent or action, in the field's words: `{ writer: 'Writing the draft' }`. Without
 *   one, a stage is the subagent's description.
 * - `outputs` names the bundles runs write, with the word for one item: `{ posts: 'post' }`. Without it, every bundle
 *   in `suite.yaml` counts, named by its title ("Posts" gives "post"). A finished run whose row, files or inputs match
 *   an item links to it ("Open post"); otherwise "Open files" shows the files it changed.
 * - `onOpen` opens the item your own way (a page of yours); by default it opens in a sheet with `BundleView`.
 */
export function RunPanel({
  labels,
  outputs,
  onOpen,
}: {
  labels?: Readonly<Record<string, string>>;
  outputs?: Readonly<Record<string, string>>;
  onOpen?: (item: BundleItem, run: RunInfo) => void;
}) {
  const active = useActiveRuns();
  const suite = useSuite().data;
  const actions = useActions().data;
  const live = active.data ?? NO_RUNS;

  // On screen while there are runs, and a moment after the last one goes, so it can fade away with that run in view.
  const showing = live.length > 0;
  const kept = useRef(live);
  if (showing) kept.current = live;
  const [present, setPresent] = useState(showing);
  if (showing && !present) setPresent(true);
  const exiting = present && !showing;
  useEffect(() => {
    if (!exiting) return;
    const timer = setTimeout(() => setPresent(false), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [exiting]);
  const runs = showing ? live : exiting ? kept.current : NO_RUNS;
  const going = runs.some(isActive);
  const now = useNow(going);
  const words = outputs ?? Object.fromEntries((suite?.bundles ?? []).map((bundle) => [bundle.name, itemWord(bundle.title, bundle.name)]));
  const bundles = useOutputBundles(words, runs.length > 0);
  const names: RunNames = { labels, agents: suite?.agents, actions, workflows: suite?.workflows };

  const [folded, setFoldedState] = useState(panel.folded);
  const [instant, setInstant] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  // It comes in each time it appears, but not when a page remounts it while it shows.
  const entering = !panel.shown;

  // A run that starts opens the panel, even one folded earlier.
  const fresh = runs.filter((run) => !panel.seen.has(run.id));
  const opening = fresh.some(isActive);
  const open = runs.length > 0 && (!folded || opening);
  const [bodyShown, setBodyShown] = useState(open);
  // Whether the body showed at the last commit: rows that come with the body come in with it, not on their own.
  const bodyWas = useRef(open);
  const rows = useLeaving(runs);

  // The body stays a moment after it folds, so it can fade away; its rows are the last it showed.
  const [closing, setClosing] = useState(false);
  const lastRows = useRef(rows);
  if (open) lastRows.current = rows;
  if (bodyShown !== open) {
    setBodyShown(open);
    // It fades away (opacity only under reduced motion); a keyboard fold is at once.
    setClosing(!open && !instant);
  }
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setClosing(false), FOLD_MS);
    return () => clearTimeout(timer);
  }, [closing]);

  const setFolded = (next: boolean) => {
    panel.folded = next;
    setFoldedState(next);
  };
  const toggle = () => {
    setInstant(fromKeyboard());
    setFolded(!folded);
  };

  useLayoutEffect(() => {
    if (opening && folded) setFolded(false);
    for (const run of runs) panel.seen.add(run.id);
    bodyWas.current = open;
    panel.shown = present;
  });
  // A keyboard fold happens at once; what comes after it moves again.
  useEffect(() => {
    if (instant) setInstant(false);
  }, [instant]);

  // While it shows, the page keeps room for it, so it never covers the last row: its height and 24px, at once. Pages read
  // it as `var(--run-panel-space)`; hidden, it takes none.
  const loaded = active.data !== undefined;
  useLayoutEffect(() => {
    const element = surface.current;
    if (!element) return;
    const root = document.documentElement;
    const apply = () => root.style.setProperty('--run-panel-space', `${element.offsetHeight + 24}px`);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--run-panel-space');
    };
  }, [loaded, present]);

  // At most half the frame: the rows scroll inside only once they'd pass it, so moving rows are never clipped.
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const fit = () => {
      element.style.overflowY = element.scrollHeight > element.clientHeight + 1 ? 'auto' : 'visible';
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });

  // An output opened from a finished run stays open after the panel leaves: one return shape, so it never remounts.
  const sheet = opened && (
    <Sheet
      open
      size="lg"
      onOpenChange={(next) => !next && setOpened(null)}
      title={opened.kind === 'item' ? readable(opened.noun) : 'Files'}
      description={opened.kind === 'files' ? opened.heading : undefined}
    >
      {opened.kind === 'item' ? <BundleView bundle={opened.item.bundle} item={opened.item.key} /> : <Outputs runId={opened.run.id} />}
    </Sheet>
  );

  const review = async (run: RunInfo, stage: Stage) => {
    if (!stage.gate) return;
    setError(null);
    await showApproval({ runId: run.id, stepId: stage.gate.stepId }).catch((cause: unknown) => setError(errorMessage(cause)));
  };

  const summary = panelSummary(runs);
  const shownRows = open ? rows : closing ? lastRows.current : [];
  const showBody = open || closing;

  return (
    <>
      {loaded && present && (
        <div
          role="region"
          aria-label="Runs"
          data-leaving={exiting || undefined}
          className={cn(
            'fixed right-6 bottom-6 z-30 w-[min(360px,calc(100vw-48px))] transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-opacity motion-reduce:duration-120',
            entering && 'starting:translate-y-2 starting:opacity-0 motion-reduce:starting:translate-y-0',
            'data-leaving:pointer-events-none data-leaving:translate-y-2 data-leaving:opacity-0 data-leaving:duration-150 motion-reduce:data-leaving:translate-y-0 motion-reduce:data-leaving:duration-120',
          )}
        >
          <Flip instant={instant}>
            {/* The panel's surface: scaled from its bottom when the panel grows or shrinks, so its height never animates. */}
            <div
              data-flip="surface"
              data-flip-scale=""
              aria-hidden
              className="pointer-events-none absolute inset-0 origin-bottom rounded-md border border-border bg-bg shadow-layer"
            />
            <div ref={surface} className="relative p-px">
              <div
                data-flip="header"
                className={cn(
                  'relative z-10 flex h-[38px] items-center gap-2 bg-bg',
                  open ? 'rounded-t-[7px] border-b border-border pr-1.5 pl-3' : 'rounded-[7px]',
                )}
              >
                {open ? (
                  <>
                    <h2 className="text-body font-medium text-fg">Runs</h2>
                    <span className="text-caption text-fg-tertiary tabular-nums">{runs.length}</span>
                    <Button variant="ghost" size="sm" className="ml-auto w-7 px-0" aria-label="Fold the runs" aria-expanded onClick={toggle}>
                      <ChevronDownIcon aria-hidden />
                    </Button>
                  </>
                ) : (
                  summary && (
                    <button
                      type="button"
                      aria-expanded={false}
                      aria-label={`${summary.text}. Show the runs`}
                      className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-[7px] pr-2.5 pl-3 text-left hover:bg-bg-muted"
                      onClick={toggle}
                    >
                      <StatusMark mark={summary.mark} />
                      <span className="min-w-0 flex-1 truncate text-body text-fg-secondary tabular-nums">{summary.text}</span>
                      <ChevronUpIcon aria-hidden className="size-4 shrink-0 text-fg-tertiary" />
                    </button>
                  )
                )}
              </div>
              {showBody && (
                <div
                  ref={body}
                  data-closing={!open || undefined}
                  className={cn(
                    'relative z-0 max-h-[calc(50vh-42px)] transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-opacity motion-reduce:duration-120',
                    !instant && 'starting:translate-y-2 starting:opacity-0 motion-reduce:starting:translate-y-0',
                    'data-closing:pointer-events-none data-closing:absolute data-closing:inset-x-px data-closing:bottom-px data-closing:translate-y-2 data-closing:opacity-0 data-closing:duration-150 motion-reduce:data-closing:translate-y-0 motion-reduce:data-closing:duration-120',
                    instant && 'transition-none',
                  )}
                >
                  <ol>
                    {shownRows.map(({ run, leaving }, index) => (
                      <RunRow
                        key={run.id}
                        run={run}
                        names={names}
                        bundles={bundles}
                        now={now}
                        leaving={leaving}
                        // Rows that came with the body come in with it: one entrance per container.
                        enter={bodyWas.current && !panel.seen.has(run.id)}
                        first={index === 0}
                        last={index === shownRows.length - 1}
                        layer={shownRows.length - index}
                        onReview={(stage) => void review(run, stage)}
                        onOpen={(match) => (match.kind === 'item' && onOpen ? onOpen(match.item, run) : setOpened(match))}
                      />
                    ))}
                  </ol>
                  {error && (
                    <Notice tone="failed" className="m-2">
                      Couldn’t open the approval: {error}
                    </Notice>
                  )}
                </div>
              )}
            </div>
          </Flip>
        </div>
      )}
      {sheet}
    </>
  );
}

function RunRow({
  run,
  names,
  bundles,
  now,
  leaving,
  enter,
  first,
  last,
  layer,
  onReview,
  onOpen,
}: {
  run: RunInfo;
  names: RunNames;
  bundles: readonly OutputBundle[];
  now: number;
  leaving: boolean;
  enter: boolean;
  first: boolean;
  last: boolean;
  layer: number;
  onReview: (stage: Stage) => void;
  onOpen: (opened: Opened) => void;
}) {
  const match = outputItem(run, bundles);
  const heading = runHeading(run, names, match?.item ?? null);
  const { done, current } = runStages(run, names);
  const ended = !isActive(run);
  // A failed run says why, as does a stopped one (a rejection reads as the decision it was).
  const failure = run.status === 'failed' || run.status === 'stopped' ? firstLine(run.steps.find((step) => step.status === 'failed')?.error ?? run.error) : null;
  const files = run.outputs.some((file) => file.exists);
  const elapsed = formatDuration(runElapsedMs(run, now));

  return (
    <li
      data-flip={`run:${run.id}`}
      data-leaving={leaving || undefined}
      // Upper rows paint over lower ones: a row that grows slides under the one above as it moves up.
      style={{ zIndex: layer }}
      className={cn(
        'relative bg-bg px-3 py-2.5 transition-opacity duration-180 ease-out motion-reduce:duration-120',
        !first && 'border-t border-border',
        last && 'rounded-b-[7px]',
        enter && 'starting:opacity-0',
        'data-leaving:pointer-events-none data-leaving:opacity-0 data-leaving:duration-150 motion-reduce:data-leaving:duration-120',
      )}
    >
      <div className="flex min-w-0 items-baseline gap-3">
        <p className="min-w-0 flex-1 truncate text-body font-medium text-fg" title={heading}>
          {heading}
        </p>
        <span className="shrink-0 text-caption text-fg-tertiary tabular-nums">{elapsed}</span>
      </div>
      {(done.length > 0 || current.length > 0) && (
        <ul aria-label="Stages" className="mt-1 flex flex-col gap-0.5 text-caption">
          {shownDone(done).map((stage) => (
            <li key={stage.key} className="flex min-h-5 min-w-0 items-center gap-1.5 text-fg-tertiary">
              <CheckIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate" title={stage.label}>
                {stage.label}
              </span>
            </li>
          ))}
          {current.map((stage) => (
            <li key={stage.key} className="flex min-h-5 min-w-0 items-center gap-1.5 text-fg-secondary">
              <StatusMark mark={stage.mark} />
              <span className="min-w-0 flex-1 truncate" title={stage.label === stage.mark.label ? stage.label : `${stage.label} · ${stage.mark.label}`}>
                {stage.label}
              </span>
              {/* Said once: a solo run's stage is named by its state ("Stopped"). */}
              {stage.label !== stage.mark.label && <span className="sr-only">{stage.mark.label}</span>}
              {stage.gate && (
                <Button size="sm" variant="secondary" className="-my-1 shrink-0" onClick={() => onReview(stage)}>
                  Review
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {failure && (
        <p className="mt-1 truncate text-caption text-fg-secondary" title={run.error ?? failure}>
          {failure}
        </p>
      )}
      {ended && (match || files) && (
        <button
          type="button"
          className="mt-1.5 text-caption text-fg underline underline-offset-2"
          onClick={() => onOpen(match ? { kind: 'item', item: match.item, noun: match.noun } : { kind: 'files', run, heading })}
        >
          Open {match ? match.noun : 'files'}
        </button>
      )}
    </li>
  );
}

const firstLine = (text: string | null | undefined) => text?.trim().split(/\r?\n/)[0] ?? null;
