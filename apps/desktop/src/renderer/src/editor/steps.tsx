import type { GateKind, GateSpec, PipelineDetail, StepInput, Tier } from '@dashagent/types';
import { ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  cn,
  Field,
  Input,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dashagent/ui';
import { tierLabel, tiers } from '@/imports/describe';
import { call } from '@/lib/data';
import { formatPrice } from '@/pipelines/describe';
import { AGENT_NAME, type DraftStep } from './ops';
import { Sortable } from './sortable';

const gateWords: Record<GateKind, string> = { approval: 'Asks first', money: 'Spends money', publish: 'Publishes', send: 'Sends', delete: 'Deletes' };
export const gateKindOptions: Array<{ value: GateKind; label: string }> = [
  { value: 'approval', label: 'Needs your approval' },
  { value: 'money', label: 'Spends money' },
  { value: 'publish', label: 'Publishes' },
  { value: 'send', label: 'Sends a message' },
  { value: 'delete', label: 'Deletes' },
];

/** A gate as a quiet badge: no hue, because nothing waits yet. Its label and price are in the tooltip. */
export function GateBadge({ gate }: { gate: Pick<GateSpec, 'kind' | 'label' | 'cost'> }) {
  const detail = [gate.label, gate.cost ? formatPrice(gate.cost) : null].filter(Boolean).join(' · ');
  const badge = (
    <Badge className="gap-1">
      <ShieldCheck className="size-3" strokeWidth={1.75} aria-hidden />
      {gateWords[gate.kind]}
    </Badge>
  );
  if (!detail) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{badge}</TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-72 [overflow-wrap:anywhere]">
        {detail}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * A workflow's steps in order (drag a handle, or Alt+↑/↓), each with its switch and Remove. A turned off step stays
 * in the list, muted with "Off": runs skip it, and its gate still counts.
 */
export function StepList({ steps, onChange }: { steps: DraftStep[]; onChange: (steps: DraftStep[]) => void }) {
  const [said, setSaid] = useState('');
  return (
    <>
      <Sortable items={steps} keyOf={(step) => step.key} nameOf={nameOf} onChange={onChange} label="Steps">
        {(step) => (
          <StepContent
            step={step}
            onToggle={(enabled) => onChange(steps.map((s) => (s.key === step.key ? { ...s, enabled } : s)))}
            onRemove={() => {
              onChange(steps.filter((s) => s.key !== step.key));
              setSaid(`Removed ${nameOf(step)}. Discard brings it back.`);
            }}
          />
        )}
      </Sortable>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </>
  );
}

export const nameOf = (step: DraftStep) => (step.kind === 'existing' ? step.info.title : (step.step.agent ?? step.step.script ?? 'step'));

function StepContent({ step, onToggle, onRemove }: { step: DraftStep; onToggle: (enabled: boolean) => void; onRemove: () => void }) {
  const off = !step.enabled;
  const gate = step.kind === 'existing' ? step.info.gate : step.step.gate ? { kind: step.step.gate.kind, label: step.step.gate.label ?? null, cost: step.step.gate.cost ?? null } : null;
  const title = nameOf(step);
  const caption =
    step.kind === 'existing'
      ? [step.info.script ? `Script ${step.info.script}` : step.info.agent !== step.info.title ? step.info.agent : null, tierLabel(step.info.tier)].filter(Boolean).join(' · ')
      : [step.newAgent ? 'A new agent' : step.step.script ? 'Script' : 'Agent', step.step.tier ? tierLabel(step.step.tier) : null, 'Not saved yet'].filter(Boolean).join(' · ');
  return (
    <>
      <div className="min-w-0 flex-1 pl-1">
        <p className={cn('truncate text-body', off ? 'text-fg-tertiary' : 'text-fg')} title={title}>
          {title}
        </p>
        <p className="truncate text-caption text-fg-tertiary" title={caption}>
          {caption}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {gate && <GateBadge gate={gate} />}
        {off && <Badge>Off</Badge>}
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex h-8 items-center px-1.5">
            <Switch checked={step.enabled} onCheckedChange={onToggle} aria-label={`Run ${title}`} />
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">{step.enabled ? 'Turn off: runs skip it, its gate still counts' : 'Turn on'}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={`Remove ${title}`} className="w-7 px-0" onClick={onRemove}>
            <X strokeWidth={1.75} aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Remove step</TooltipContent>
      </Tooltip>
    </>
  );
}

// ---- Add step ----

type Source = 'agent' | 'script' | 'new';

interface StepForm {
  source: Source;
  agent: string;
  script: string;
  name: string;
  description: string;
  agentTier: Tier | 'none';
  instructions: string;
  tier: Tier | 'own';
  gate: boolean;
  gateKind: GateKind;
  gateLabel: string;
  cost: string;
  currency: string;
}

const blank: StepForm = {
  source: 'agent',
  agent: '',
  script: '',
  name: '',
  description: '',
  agentTier: 'none',
  instructions: '',
  tier: 'own',
  gate: false,
  gateKind: 'approval',
  gateLabel: '',
  cost: '',
  currency: 'USD',
};

/**
 * Add step, inline under the list: an existing agent, a script, or a new agent (its name, description, tier and
 * instructions), and an optional gate. Adding puts it in the draft; Save writes it.
 */
export function AddStep({ pipeline, onAdd, onCancel }: { pipeline: PipelineDetail; onAdd: (step: DraftStep) => void; onCancel: () => void }) {
  const [form, setForm] = useState<StepForm>({ ...blank, agent: pipeline.agents[0]?.name ?? '', source: pipeline.agents.length > 0 ? 'agent' : 'new' });
  const [tried, setTried] = useState(false);
  const scripts = useScripts(pipeline, form.source === 'script');
  const set = <K extends keyof StepForm>(key: K, value: StepForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const id = (name: string) => `add-step-${name}`;

  const problems: Partial<Record<keyof StepForm, string>> = {};
  if (form.source === 'agent' && !form.agent) problems.agent = 'Pick the agent that does this step.';
  if (form.source === 'script' && !form.script) problems.script = 'Pick a script.';
  if (form.source === 'new') {
    if (!AGENT_NAME.test(form.name)) problems.name = 'Use letters, digits, - and _, starting with a letter or digit.';
    else if (pipeline.agents.some((a) => a.name.toLowerCase() === form.name.toLowerCase())) problems.name = `There's already an agent called ${form.name}. Pick it under Existing agent.`;
    if (!form.instructions.trim()) problems.instructions = 'Say what the agent does: these are its instructions.';
  }
  if (form.gate) {
    if (form.cost.trim() && !(Number(form.cost) >= 0)) problems.cost = 'A price is a number, such as 0.10.';
    if (form.cost.trim() && !/^[A-Z]{3}$/.test(form.currency.trim().toUpperCase())) problems.currency = 'A three-letter code, such as USD.';
  }
  const shown = (key: keyof StepForm) => (tried ? (problems[key] ?? null) : null);

  const add = () => {
    setTried(true);
    if (Object.keys(problems).length > 0) return;
    const step: StepInput = {};
    if (form.source === 'agent') step.agent = form.agent;
    if (form.source === 'new') step.agent = form.name;
    if (form.source === 'script') step.script = form.script;
    if (form.source !== 'script' && form.tier !== 'own') step.tier = form.tier;
    if (form.gate) {
      step.gate = {
        kind: form.gateKind,
        label: form.gateLabel.trim() || null,
        cost: form.cost.trim() ? { amount: Number(form.cost), currency: form.currency.trim().toUpperCase(), per: null } : null,
      };
    }
    onAdd({
      key: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'new',
      step,
      enabled: true,
      ...(form.source === 'new'
        ? { newAgent: { description: form.description.trim() || null, tier: form.agentTier === 'none' ? null : form.agentTier, instructions: form.instructions } }
        : {}),
    });
  };

  return (
    <section aria-label="Add step" className="appear mt-3 rounded-md border border-border p-4">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-body font-medium text-fg">Add step</h4>
        <Segmented
          aria-label="What does the step"
          value={form.source}
          onValueChange={(value) => set('source', value)}
          options={[
            { value: 'agent', label: 'Existing agent' },
            { value: 'script', label: 'Script' },
            { value: 'new', label: 'New agent' },
          ]}
        />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4">
        {form.source === 'agent' && (
          <Field id={id('agent')} label="Agent" error={shown('agent')} className="col-span-2">
            <Select value={form.agent} onValueChange={(value) => set('agent', value)}>
              <SelectTrigger id={id('agent')} invalid={Boolean(shown('agent'))}>
                <SelectValue placeholder={pipeline.agents.length > 0 ? 'Pick an agent' : 'No agents yet: make a new one'} />
              </SelectTrigger>
              <SelectContent>
                {pipeline.agents.map((agent) => (
                  <SelectItem key={agent.name} value={agent.name} description={agent.description ?? undefined}>
                    {agent.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        {form.source === 'script' && (
          <Field id={id('script')} label="Script" hint="Named in pipeline.yaml’s scripts:, or a file under scripts/ or bin/." error={shown('script')} className="col-span-2">
            <Select value={form.script} onValueChange={(value) => set('script', value)}>
              <SelectTrigger id={id('script')} invalid={Boolean(shown('script'))}>
                <SelectValue placeholder={scripts === null ? 'Reading the folder…' : scripts.length > 0 ? 'Pick a script' : 'No scripts in this pipeline'} />
              </SelectTrigger>
              <SelectContent>
                {(scripts ?? []).map((script) => (
                  <SelectItem key={script.value} value={script.value} description={script.description}>
                    <span className="font-mono text-mono">{script.value}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        {form.source === 'new' && (
          <>
            <Field id={id('name')} label="Name" hint="Its file is agents/<name>.md." error={shown('name')}>
              <Input id={id('name')} value={form.name} invalid={Boolean(shown('name'))} onChange={(event) => set('name', event.target.value.trim())} className="font-mono" placeholder="link-checker" />
            </Field>
            <Field id={id('agent-tier')} label="Its tier" aside="Optional">
              <TierSelect id={id('agent-tier')} value={form.agentTier === 'none' ? null : form.agentTier} onChange={(tier) => set('agentTier', tier ?? 'none')} none="The pipeline’s default" />
            </Field>
            <Field id={id('description')} label="Description" aside="Optional" className="col-span-2">
              <Input id={id('description')} value={form.description} onChange={(event) => set('description', event.target.value)} placeholder="Checks every link in a draft before it’s published." />
            </Field>
            <Field id={id('instructions')} label="Instructions" error={shown('instructions')} className="col-span-2">
              <Textarea
                id={id('instructions')}
                value={form.instructions}
                invalid={Boolean(shown('instructions'))}
                onChange={(event) => set('instructions', event.target.value)}
                className="min-h-28 font-mono text-mono"
                placeholder="Open posts/draft.md and check each link…"
              />
            </Field>
          </>
        )}
        {form.source !== 'script' && (
          <Field id={id('tier')} label="Tier for this step" aside="Optional" className="col-span-2 max-w-[320px]">
            <TierSelect id={id('tier')} value={form.tier === 'own' ? null : form.tier} onChange={(tier) => set('tier', tier ?? 'own')} none="The agent’s own" />
          </Field>
        )}
      </div>

      <div className="mt-5 border-t border-border pt-4">
        <label className="flex items-center justify-between gap-3">
          <span>
            <span className="block text-body text-fg">Ask before it runs</span>
            <span className="block text-caption text-fg-tertiary">A gate: the run waits for your approval at this step.</span>
          </span>
          <Switch checked={form.gate} onCheckedChange={(on) => set('gate', on)} aria-label="Ask before it runs" />
        </label>
        {form.gate && (
          <div className="appear mt-4 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_96px_80px] gap-x-3 gap-y-4">
            <Field id={id('gate-kind')} label="Kind">
              <Select value={form.gateKind} onValueChange={(value) => set('gateKind', value as GateKind)}>
                <SelectTrigger id={id('gate-kind')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {gateKindOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id={id('gate-label')} label="Label" aside="Optional">
              <Input id={id('gate-label')} value={form.gateLabel} onChange={(event) => set('gateLabel', event.target.value)} placeholder="Publish the post" />
            </Field>
            <Field id={id('cost')} label="Price" aside="Optional" error={shown('cost')}>
              <Input id={id('cost')} inputMode="decimal" value={form.cost} invalid={Boolean(shown('cost'))} onChange={(event) => set('cost', event.target.value)} placeholder="0.10" className="tabular-nums" />
            </Field>
            <Field id={id('currency')} label="Currency" error={shown('currency')}>
              <Input id={id('currency')} value={form.currency} invalid={Boolean(shown('currency'))} maxLength={3} onChange={(event) => set('currency', event.target.value.toUpperCase())} className="uppercase" />
            </Field>
          </div>
        )}
      </div>

      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={add}>Add step</Button>
      </div>
    </section>
  );
}

export function TierSelect({ id, value, onChange, none }: { id: string; value: Tier | null; onChange: (tier: Tier | null) => void; none: string }) {
  return (
    <Select value={value ?? 'none'} onValueChange={(next) => onChange(next === 'none' ? null : (next as Tier))}>
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">{none}</SelectItem>
        {tiers.map((tier) => (
          <SelectItem key={tier.value} value={tier.value}>
            {tier.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The scripts a step can run: the named ones in `scripts:`, then files under `scripts/` and `bin/`. Read once. */
function useScripts(pipeline: PipelineDetail, wanted: boolean): Array<{ value: string; description?: string }> | null {
  const [files, setFiles] = useState<string[] | null>(null);
  useEffect(() => {
    if (!wanted || files) return;
    let live = true;
    call('pipelines.files', { pipelineId: pipeline.id }).then(
      (list) => live && setFiles(list.filter((f) => /^(scripts|bin)\//.test(f.path) && !f.readOnly).map((f) => f.path)),
      () => live && setFiles([]),
    );
    return () => {
      live = false;
    };
  }, [wanted, files, pipeline.id]);
  if (!wanted) return [];
  const named = (pipeline.declares.scripts ?? []).map((script) => ({ value: script.name, description: `${script.title} · ${script.path}` }));
  if (files === null) return named.length > 0 ? named : null;
  const declared = new Set((pipeline.declares.scripts ?? []).map((s) => s.path));
  return [...named, ...files.filter((path) => !declared.has(path)).map((path) => ({ value: path }))];
}
