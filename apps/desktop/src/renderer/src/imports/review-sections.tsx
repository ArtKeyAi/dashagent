import type { ImportReview, InputField, KeyInfo, KeyUse, ReviewFile, ReviewScript } from '@dashagent/types';
import { Check, ChevronRight, FileText } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, cn, formatBytes, formatCount, StatusDot } from '@dashagent/ui';
import { allNames, pipelineNames, usesOf } from '@/environment/key-uses';
import { call } from '@/lib/data';
import { formatPrice, gateKindLabel } from '@/pipelines/describe';
import { fieldTypeLabel, scriptKindLabel, tierLabel } from './describe';

/**
 * The review's sections, each shown only when it has something to say. Rows, not cards: a quiet list per section,
 * with the risky lines (hooks, programs that run on this computer, clashes) marked by the waiting dot.
 */

const FILES_SHOWN = 8;
/** A long list folds to its first few, unless that would hide only one or two. */
const folds = (count: number) => count > FILES_SHOWN + 2;

export function Section({ id, title, count, hint, children }: { id: string; title: string; count?: number; hint?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`review-${id}`} className="mt-10 min-w-0">
      <h2 id={`review-${id}`} tabIndex={-1} className="flex scroll-mt-5 items-baseline gap-2 text-title-sm text-fg outline-none">
        {title}
        {count !== undefined && <span className="text-caption font-normal text-fg-tertiary tabular-nums">{formatCount(count)}</span>}
      </h2>
      {hint && <p className="mt-0.5 max-w-[640px] text-caption text-fg-secondary">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Rows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="border-t border-border">
      {children}
    </ul>
  );
}

function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <li className={cn('min-w-0 border-b border-border py-3', className)}>{children}</li>;
}

function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('font-mono text-mono text-fg [overflow-wrap:anywhere]', className)}>{children}</span>;
}

/** A line that needs the reviewer's eye: the waiting dot, then the words. */
function Attention({ children }: { children: ReactNode }) {
  return (
    <p className="mt-1 flex items-center gap-2 text-caption text-fg">
      <StatusDot tone="waiting" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  );
}

function FoundIn({ files }: { files: string[] }) {
  if (files.length === 0) return null;
  return (
    <p className="mt-1 text-caption text-fg-tertiary [overflow-wrap:anywhere]">
      Found in <span className="font-mono">{files.join(', ')}</span>
    </p>
  );
}

/**
 * The exact command, as code. Long ones fold to six lines with a way to read them whole; nothing is cut from the
 * text itself, so selecting and copying always gets all of it.
 */
export function Command({ text, muted }: { text: string; muted?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && !open) setOverflows(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);

  return (
    <div className="mt-2 min-w-0">
      <pre
        className={cn(
          'rounded-sm border border-border bg-bg-subtle px-2.5 py-1.5 font-mono text-mono whitespace-pre-wrap select-text [overflow-wrap:anywhere]',
          muted ? 'text-fg-secondary' : 'text-fg',
        )}
      >
        {/* Folded to exactly six 20px lines inside the padding, so no half line peeks out. */}
        <div ref={box} className={cn(!open && 'max-h-30 overflow-hidden')}>
          {text || <span className="font-sans text-caption text-fg-tertiary">No command given</span>}
        </div>
      </pre>
      {(overflows || open) && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="mt-1 text-caption text-fg-secondary underline underline-offset-2 hover:text-fg"
        >
          {open ? 'Show less' : 'Show the whole command'}
        </button>
      )}
    </div>
  );
}

// ---- Sections ----

export function ChangesSection({ merge }: { merge: NonNullable<ImportReview['merge']> }) {
  const groups: Array<{ label: string; paths: string[] }> = [
    { label: 'Changed in the source, applied', paths: merge.updated },
    { label: 'Added', paths: merge.added },
    { label: 'Removed', paths: merge.removed },
  ];
  return (
    <Section id="changes" title="What changed" hint="Your edits since the last import stay. The source’s changes land where you didn’t edit.">
      <Rows label="Changes">
        {merge.clashes.map((path) => (
          <Row key={`clash-${path}`}>
            <Mono>{path}</Mono>
            <Attention>Changed here and in the source. Your version is kept.</Attention>
          </Row>
        ))}
        {groups.map(
          (group) =>
            group.paths.length > 0 && (
              <Row key={group.label}>
                <p className="text-caption text-fg-secondary">
                  {group.label} <span className="text-fg-tertiary tabular-nums">{formatCount(group.paths.length)}</span>
                </p>
                <PathList paths={group.paths} />
              </Row>
            ),
        )}
      </Rows>
    </Section>
  );
}

function PathList({ paths }: { paths: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all || !folds(paths.length) ? paths : paths.slice(0, FILES_SHOWN);
  return (
    <>
      <ul className="mt-1 flex flex-col gap-0.5">
        {shown.map((path) => (
          <li key={path} className="font-mono text-mono text-fg [overflow-wrap:anywhere]">
            {path}
          </li>
        ))}
      </ul>
      {folds(paths.length) && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1 text-caption text-fg-secondary underline underline-offset-2 hover:text-fg">
          {all ? 'Show fewer' : `Show all ${formatCount(paths.length)}`}
        </button>
      )}
    </>
  );
}

export function StepsSection({ review }: { review: ImportReview }) {
  if (review.runner === 'coordinator' || review.steps.length === 0) {
    return (
      <Section id="steps" title="Runs with a coordinator" hint="One agent leads and runs these agents as it sees fit, through the app.">
        {review.agents.length > 0 && (
          <Rows label="Agents">
            {review.agents.map((agent) => (
              <Row key={agent.name}>
                <Mono>{agent.name}</Mono>
                {agent.description && <p className="text-caption text-fg-secondary [overflow-wrap:anywhere]">{agent.description}</p>}
              </Row>
            ))}
          </Rows>
        )}
      </Section>
    );
  }
  return (
    <Section id="steps" title="Steps" count={review.steps.length} hint="In order. Each step runs as a fresh agent, on the model of its tier.">
      <ol aria-label="Steps" className="border-t border-border">
        {review.steps.map((step, index) => (
          <li key={step.id} className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] border-b border-border py-3">
            <span className="text-body text-fg-tertiary tabular-nums">{index + 1}</span>
            <div className="min-w-0">
              <div className="flex min-w-0 items-baseline justify-between gap-4">
                <span dir="auto" className="min-w-0 text-body font-medium text-fg [overflow-wrap:anywhere]">
                  {step.title}
                </span>
                <span className="shrink-0 text-caption text-fg-secondary">{tierLabel(step.tier)}</span>
              </div>
              <p className="mt-0.5 text-caption text-fg-tertiary [overflow-wrap:anywhere]">
                <span className="font-mono">agents/{step.agent}.md</span>
                {step.outputs.length > 0 && <> · writes {step.outputs.join(', ')}</>}
                {step.locks.length > 0 && <> · waits for {step.locks.join(', ')}</>}
              </p>
              {step.gate && (
                <p className="mt-1 text-caption text-fg-secondary [overflow-wrap:anywhere]">
                  {step.gate.kind === 'approval' ? 'Waits for your approval' : `Waits for your approval: ${gateKindLabel(step.gate.kind).toLowerCase()}`}
                  {step.gate.label?.trim() && (
                    <>
                      {' '}
                      · “<bdi>{step.gate.label.trim()}</bdi>”
                    </>
                  )}
                  {step.gate.kind !== 'approval' && <> · {step.gate.cost ? formatPrice(step.gate.cost) : 'no price declared'}</>}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function scriptLine(script: ReviewScript): ReactNode {
  if (script.kind === 'hook') {
    // Hooks run on Claude Code and Codex at run time; OpenCode and Antigravity don't run them (M4 runtime spike).
    return <Attention>Runs on {script.when ?? 'an agent event'} without asking, in every mode · Claude Code and Codex only</Attention>;
  }
  if (script.kind === 'mcpCommand') return <Attention>Starts on this computer when a step uses the server</Attention>;
  if (script.kind === 'plugin') return <Attention>The agent loads and runs it without asking, in every mode</Attention>;
  if (script.kind === 'inlineShell') {
    return <p className="mt-1 text-caption text-fg-secondary">Runs when an agent uses the command or skill it’s in.</p>;
  }
  if (script.kind === 'bin') return <p className="mt-1 text-caption text-fg-secondary">On every step’s PATH. A step’s agent can run it; in Manual it asks first.</p>;
  if (script.kind === 'shellStep') return <p className="mt-1 text-caption text-fg-secondary">A shell command the workflow runs as a step.</p>;
  return <p className="mt-1 text-caption text-fg-secondary">A step’s agent can run it; in Manual it asks first.</p>;
}

export function ScriptsSection({ scripts }: { scripts: ReviewScript[] }) {
  const hooks = scripts.filter((s) => s.kind === 'hook').length;
  return (
    <Section
      id="scripts"
      title="Scripts and hooks"
      count={scripts.length}
      hint={`Everything in it that runs a program, found by reading the files. None of it ran during the import.${hooks > 0 ? ' Hooks run on their own, whatever the mode.' : ''}`}
    >
      <Rows label="Scripts and hooks">
        {scripts.map((script, index) => (
          <Row key={`${script.path}-${index}`}>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
              <Mono className="min-w-0">{script.path}</Mono>
              <span className="text-caption text-fg-tertiary">{scriptKindLabel(script.kind)}</span>
              {(!script.declared || !script.kept) && (
                <span className="ml-auto flex shrink-0 gap-1.5">
                  {!script.declared && <Badge>Found, not declared</Badge>}
                  {!script.kept && <Badge>Left out</Badge>}
                </span>
              )}
            </div>
            {script.kept ? scriptLine(script) : <p className="mt-1 text-caption text-fg-secondary">Not copied into the pipeline, so it can’t run.</p>}
            <Command text={script.runs} muted={!script.kept} />
          </Row>
        ))}
      </Rows>
    </Section>
  );
}

/** `updateOf`: the pipeline an update changes, which doesn't count as another user of its own keys. */
export function KeysSection({ keys, updateOf }: { keys: ImportReview['keys']; updateOf: string | null }) {
  // The keychain as it is now, for which pipelines already use each key. Without it the rows just say less.
  const [saved, setSaved] = useState<KeyInfo[]>([]);
  useEffect(() => {
    let live = true;
    call('keys.list', {}).then(
      (list) => live && setSaved(list),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  return (
    <Section id="keys" title="Keys" count={keys.length} hint="Each step gets these as environment variables, from your keychain. Values are never written to the pipeline.">
      <Rows label="Keys">
        {keys.map((key) => (
          <Row key={key.name}>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
              <Mono>{key.name}</Mono>
              {key.title !== key.name && <span className="text-body text-fg-secondary [overflow-wrap:anywhere]">{key.title}</span>}
              <span className="ml-auto flex shrink-0 items-baseline gap-2">
                {!key.declared && <Badge>Found, not declared</Badge>}
                <span className="text-caption text-fg-tertiary">{key.required ? 'Required' : 'Optional'}</span>
              </span>
            </div>
            {key.description && (
              <p dir="auto" className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">
                {key.description}
              </p>
            )}
            <KeyState stored={key.stored} uses={usesOf(saved.find((item) => item.name === key.name), updateOf)} anySaved={saved.length > 0} />
            <FoundIn files={key.foundIn} />
          </Row>
        ))}
      </Rows>
    </Section>
  );
}

function KeyState({ stored, uses, anySaved }: { stored: boolean; uses: KeyUse[]; anySaved: boolean }) {
  if (!stored) {
    return (
      <p className="mt-1 text-caption text-fg-secondary">
        {anySaved ? 'Not in your keychain under this name. In Setup, link one of your saved keys or add a new one.' : 'Not in your keychain yet. You’ll add it in Setup.'}
      </p>
    );
  }
  return (
    <p className="mt-1 flex items-start gap-1.5 text-caption text-fg-secondary">
      <Check className="mt-px size-3.5 shrink-0 text-status-running" strokeWidth={2} aria-hidden />
      <span className="min-w-0 [overflow-wrap:anywhere]" title={uses.length > 0 ? allNames(uses) : undefined}>
        In your keychain{uses.length > 0 && `, also used by ${pipelineNames(uses)}`}. You’ll confirm it in Setup.
      </span>
    </p>
  );
}

export function DomainsSection({ domains }: { domains: ImportReview['domains'] }) {
  return (
    <Section id="domains" title="Domains" count={domains.length} hint="Where it says it connects. Shown for your review; the agents’ own network rules still apply.">
      <Rows label="Domains">
        {domains.map((domain) => (
          <Row key={domain.host}>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <Mono>{domain.host}</Mono>
              {domain.why && <span className="text-caption text-fg-secondary [overflow-wrap:anywhere]">{domain.why}</span>}
            </div>
            <FoundIn files={domain.foundIn} />
          </Row>
        ))}
      </Rows>
    </Section>
  );
}

export function PaidSection({ review }: { review: ImportReview }) {
  const stepTitle = (id: string | null) => review.steps.find((s) => s.id === id)?.title ?? id;
  return (
    <Section
      id="paid"
      title="Paid actions"
      count={review.paidActions.length}
      hint="Actions that spend money, publish, send or delete. Each waits for your approval, in every mode, unless you turn that off."
    >
      <Rows label="Paid actions">
        {review.paidActions.map((action, index) => (
          <Row key={`${action.label}-${index}`}>
            <div className="flex min-w-0 items-baseline justify-between gap-4">
              <span className="min-w-0 text-body text-fg [overflow-wrap:anywhere]">{action.label}</span>
              <span className="shrink-0 text-body text-fg tabular-nums">{action.cost ? formatPrice(action.cost) : <span className="text-fg-tertiary">No price declared</span>}</span>
            </div>
            <p className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">
              {gateKindLabel(action.kind)}
              {action.step && <> · in “{stepTitle(action.step)}”</>}
            </p>
          </Row>
        ))}
      </Rows>
    </Section>
  );
}

export function McpSection({ servers }: { servers: ImportReview['mcpServers'] }) {
  return (
    <Section id="mcp" title="MCP servers" count={servers.length} hint="Tools its agents can call. A server that runs on this computer starts when a step uses it.">
      <Rows label="MCP servers">
        {servers.map((server) => (
          <Row key={server.name}>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <Mono>{server.name}</Mono>
              <span className="text-caption text-fg-tertiary">{server.type === 'http' ? 'Remote' : 'Local program'}</span>
            </div>
            {server.type === 'http' ? (
              <p className="mt-1 text-caption text-fg-secondary [overflow-wrap:anywhere]">
                Connects to <span className="font-mono text-fg">{server.target}</span>
              </p>
            ) : (
              <>
                <Attention>Runs on this computer:</Attention>
                <Command text={server.target} />
              </>
            )}
            {server.keys.length > 0 && (
              <p className="mt-1 text-caption text-fg-tertiary [overflow-wrap:anywhere]">
                Uses <span className="font-mono">{server.keys.join(', ')}</span>
              </p>
            )}
          </Row>
        ))}
      </Rows>
    </Section>
  );
}

export function RequirementsSection({ requirements }: { requirements: ImportReview['requirements'] }) {
  const gpu = requirements.gpu === 'required' ? 'Needs a GPU.' : requirements.gpu === 'helps' ? 'Runs faster with a GPU.' : null;
  return (
    <Section id="requirements" title="Requirements">
      <dl className="flex flex-col gap-2 text-body">
        {requirements.tools.length > 0 && (
          <div className="flex min-w-0 gap-3">
            <dt className="w-24 shrink-0 text-fg-secondary">Tools</dt>
            <dd className="min-w-0 font-mono text-mono text-fg [overflow-wrap:anywhere]">{requirements.tools.join(', ')}</dd>
          </div>
        )}
        {gpu && (
          <div className="flex min-w-0 gap-3">
            <dt className="w-24 shrink-0 text-fg-secondary">GPU</dt>
            <dd className="min-w-0 text-fg">{gpu}</dd>
          </div>
        )}
        {requirements.notes && (
          <div className="flex min-w-0 gap-3">
            <dt className="w-24 shrink-0 text-fg-secondary">Notes</dt>
            <dd className="min-w-0 text-fg [overflow-wrap:anywhere]">{requirements.notes}</dd>
          </div>
        )}
      </dl>
    </Section>
  );
}

export function SkillsSection({ skills }: { skills: ImportReview['skills'] }) {
  return (
    <Section id="skills" title="Skills" count={skills.length} hint="Listed in every step’s prompt, so any agent can read them.">
      <Rows label="Skills">
        {skills.map((skill) => (
          <Row key={skill.path}>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <span className="text-body font-medium text-fg [overflow-wrap:anywhere]">{skill.name}</span>
              <span className="font-mono text-caption text-fg-tertiary [overflow-wrap:anywhere]">{skill.path}</span>
            </div>
            {skill.description && (
              <p dir="auto" className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">
                {skill.description}
              </p>
            )}
          </Row>
        ))}
      </Rows>
    </Section>
  );
}

function FieldRows({ label, fields }: { label: string; fields: InputField[] }) {
  return (
    <Rows label={label}>
      {fields.map((field) => (
        <Row key={field.id}>
          <div className="flex min-w-0 items-baseline justify-between gap-4">
            <span dir="auto" className="min-w-0 text-body text-fg [overflow-wrap:anywhere]">
              {field.title}
            </span>
            <span className="shrink-0 text-caption text-fg-tertiary">{field.required ? 'Required' : 'Optional'}</span>
          </div>
          <p className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">
            {fieldTypeLabel(field)}
            {field.default !== null && field.default !== '' && (
              <>
                {' '}
                · starts as {typeof field.default === 'boolean' ? (field.default ? 'on' : 'off') : String(field.default)}
              </>
            )}
          </p>
          {field.description && (
            <p dir="auto" className="mt-0.5 text-caption text-fg-tertiary [overflow-wrap:anywhere]">
              {field.description}
            </p>
          )}
        </Row>
      ))}
    </Rows>
  );
}

export function SetupSection({ review }: { review: ImportReview }) {
  return (
    <Section id="setup" title="Setup" count={review.setup.length} hint="Asked once, after you add it. Every step sees the answers.">
      <FieldRows label="Setup fields" fields={review.setup} />
    </Section>
  );
}

export function InputsSection({ inputs }: { inputs: InputField[] }) {
  return (
    <Section id="inputs" title="Asked on each run" count={inputs.length}>
      <FieldRows label="Run inputs" fields={inputs} />
    </Section>
  );
}

const fileGroups: Array<{ kind: ReviewFile['kind']; label: string }> = [
  { kind: 'pipeline', label: 'Pipeline' },
  { kind: 'agent', label: 'Agents' },
  { kind: 'copied', label: 'Copied from the source' },
  { kind: 'generated', label: 'Made for each agent' },
];

export function FilesSection({ files, onOpen }: { files: ReviewFile[]; onOpen: (path: string, instant: boolean) => void }) {
  return (
    <Section id="files" title="Files" count={files.length} hint="What the pipeline folder will hold. Open any of them to read it.">
      <div className="flex flex-col gap-5">
        {fileGroups.map(({ kind, label }) => {
          const group = files.filter((file) => file.kind === kind);
          return group.length > 0 && <FileGroup key={kind} label={label} files={group} onOpen={onOpen} />;
        })}
      </div>
    </Section>
  );
}

function FileGroup({ label, files, onOpen }: { label: string; files: ReviewFile[]; onOpen: (path: string, instant: boolean) => void }) {
  const [all, setAll] = useState(false);
  const shown = all || !folds(files.length) ? files : files.slice(0, FILES_SHOWN);
  return (
    <div className="min-w-0">
      <h3 className="mb-1 text-label text-fg-secondary">
        {label} <span className="font-normal text-fg-tertiary tabular-nums">{formatCount(files.length)}</span>
      </h3>
      <ul aria-label={label} className="flex flex-col">
        {shown.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              onClick={(event) => onOpen(file.path, event.detail === 0)}
              className="-mx-2 flex h-8 w-[calc(100%+16px)] min-w-0 items-center gap-2 rounded-sm px-2 text-left transition-colors duration-120 ease-out hover:bg-bg-muted"
            >
              <FileText className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
              <span className="min-w-0 flex-1 truncate font-mono text-mono text-fg" title={file.path}>
                {file.path}
              </span>
              <span className="shrink-0 text-caption text-fg-tertiary tabular-nums">{formatBytes(file.bytes)}</span>
              <ChevronRight className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {folds(files.length) && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1 text-caption text-fg-secondary underline underline-offset-2 hover:text-fg">
          {all ? 'Show fewer' : `Show all ${formatCount(files.length)}`}
        </button>
      )}
    </div>
  );
}

export function LeftOutSection({ review }: { review: ImportReview }) {
  const [all, setAll] = useState(false);
  // Removed secrets first: each is a file that is in the pipeline, changed.
  const rows = [
    ...review.secretsRemoved.map((secret, index) => ({
      key: `secret-${secret.path}-${index}`,
      path: secret.path,
      reason: (
        <>
          A secret was replaced by the reference <span className="font-mono text-fg">{'${'}{secret.name}{'}'}</span>
        </>
      ),
    })),
    ...review.skipped.map((file, index) => ({ key: `skip-${file.path}-${index}`, path: file.path, reason: file.reason })),
  ];
  const shown = all || !folds(rows.length) ? rows : rows.slice(0, FILES_SHOWN);
  return (
    <Section id="left-out" title="Left out" count={rows.length} hint="Kept out of the pipeline on the way in, so no secret is copied.">
      <Rows label="Left out">
        {shown.map((row) => (
          <Row key={row.key}>
            <Mono>{row.path}</Mono>
            <p className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">{row.reason}</p>
          </Row>
        ))}
      </Rows>
      {folds(rows.length) && (
        <button type="button" onClick={() => setAll(!all)} className="mt-2 text-caption text-fg-secondary underline underline-offset-2 hover:text-fg">
          {all ? 'Show fewer' : `Show all ${formatCount(rows.length)}`}
        </button>
      )}
    </Section>
  );
}

/** What a source's own dashboard can do, stated whole (M5). It's a risky row: the waiting dot. */
export const DASHBOARD_RISK =
  'Has a dashboard: code that runs in a sandbox, can use the network, can change any file in this pipeline (including hooks and scripts that run without asking), and can start runs and approve gates.';

export function DashboardSection() {
  return (
    <Section id="dashboard" title="Dashboard" hint="Once it’s added, the pipeline opens on this dashboard instead of its chat. The code is in dashboard/, listed under Files.">
      <Rows label="Dashboard">
        <Row>
          <Mono>dashboard/</Mono>
          <p className="mt-1 flex max-w-[640px] items-start gap-2 text-body text-fg">
            <StatusDot tone="waiting" className="mt-1.5" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{DASHBOARD_RISK}</span>
          </p>
        </Row>
      </Rows>
    </Section>
  );
}

export function NotesSection({ notes }: { notes: string[] }) {
  return (
    <Section id="notes" title="Notes" count={notes.length}>
      <Rows label="Notes">
        {notes.map((note, index) => (
          <Row key={index}>
            <p dir="auto" className="max-w-[640px] text-body text-fg [overflow-wrap:anywhere]">
              {note}
            </p>
          </Row>
        ))}
      </Rows>
    </Section>
  );
}
