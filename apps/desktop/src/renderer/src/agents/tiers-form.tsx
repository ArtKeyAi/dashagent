import type { AgentInfo, Tier, Tiers } from '@dashagent/types';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { Combobox } from '@/components/ui/combobox';
import { LoadingButton } from '@/components/ui/spinner';
import { call, errorMessage } from '@/lib/data';

const tierRows: Array<{ tier: Tier; label: string; hint: string }> = [
  { tier: 'strong', label: 'Strong', hint: 'Planning and hard steps' },
  { tier: 'standard', label: 'Standard', hint: 'Most steps' },
  { tier: 'fast', label: 'Fast', hint: 'Quick steps and tests' },
];

/** Which of the agent's models fills each tier. Pipelines ask for a tier, never a model. */
export function TiersForm({ agent, onDone }: { agent: AgentInfo; onDone: () => void }) {
  const [tiers, setTiers] = useState<Tiers>(agent.tiers ?? { strong: '', standard: '', fast: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const known = new Set(agent.models.map((model) => model.id));
  const complete = tierRows.every(({ tier }) => known.has(tiers[tier]));
  const changed = tierRows.some(({ tier }) => tiers[tier] !== agent.tiers?.[tier]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await call('agents.setTiers', { agentId: agent.id, tiers });
      onDone();
    } catch (cause) {
      setError(errorMessage(cause));
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (complete && changed) void save();
      }}
    >
      <h2 className="text-body font-medium text-fg">Models for {agent.name}</h2>
      <p className="text-caption text-fg-secondary">Pipeline steps ask for a tier. This is the model each tier runs on.</p>

      <div className="mt-4 flex flex-col gap-3">
        {tierRows.map(({ tier, label, hint }) => (
          <TierField
            key={tier}
            id={`tier-${agent.id}-${tier}`}
            label={label}
            hint={hint}
            agent={agent}
            value={tiers[tier]}
            known={known.has(tiers[tier])}
            onChange={(value) => setTiers((current) => ({ ...current, [tier]: value }))}
          />
        ))}
      </div>

      {error && (
        <Notice tone="failed" className="mt-3">
          Couldn't save: {error}
        </Notice>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <LoadingButton type="submit" variant="primary" size="sm" loading={saving} disabled={!complete || !changed}>
          Save models
        </LoadingButton>
      </div>
    </form>
  );
}

function TierField({
  id,
  label,
  hint,
  agent,
  value,
  known,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  agent: AgentInfo;
  value: string;
  known: boolean;
  onChange: (value: string) => void;
}) {
  // A saved model the agent no longer lists: say so, and show its id, instead of an empty picker.
  const missing = value !== '' && !known;
  return (
    <Field
      id={id}
      label={label}
      aside={hint}
      error={missing ? `${value} isn't in ${agent.name}'s list any more. Pick another model.` : null}
    >
      <Combobox
        id={id}
        value={known ? value : ''}
        onValueChange={onChange}
        invalid={missing}
        placeholder="Choose a model"
        searchLabel="Filter models"
        noun={['model', 'models']}
        options={agent.models.map((model) => ({ value: model.id, label: model.label, description: model.description }))}
      />
    </Field>
  );
}
