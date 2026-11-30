import type { Effort, ModelInfo } from '@dashagent/types';
import { ChevronDown } from 'lucide-react';
import { Select as SelectPrimitive } from 'radix-ui';
import { cn, Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, useInstant } from '@dashagent/ui';
import { effortName } from './models';

const AUTO = 'auto';

/**
 * The thinking level beside a model pick (M6f): Automatic (the default: the work decides), then only the levels the
 * picked model offers, weakest first. It isn't there when the model has no levels, or the model itself is Automatic.
 *
 * `ghost` is a quiet "Thinking · High" under or beside the model's picker; `field` is a select for a labelled field
 * (the Create and import choosers).
 */
export function EffortPicker({
  model,
  value,
  onChange,
  variant = 'ghost',
  id,
  label,
  disabled,
  className,
}: {
  /** The picked model, from its agent's list; null for Automatic or a model the agent doesn't list now. */
  model: ModelInfo | null;
  value: Effort | null | undefined;
  onChange: (effort: Effort | null) => void;
  variant?: 'ghost' | 'field';
  id?: string;
  /** What the level is for, for screen readers: "Thinking for UI code". */
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const instant = useInstant();
  const efforts = model?.efforts ?? [];
  if (!model || efforts.length === 0) return null;
  const current = value ?? null;
  // A saved level the model no longer offers still shows, so the choice is never silently replaced.
  const stale = current !== null && !efforts.includes(current);
  const text = current ? effortName(current) : 'Automatic';

  return (
    <Select value={current ?? AUTO} onValueChange={(next) => onChange(next === AUTO ? null : next)} disabled={disabled}>
      {variant === 'field' ? (
        <SelectTrigger id={id} aria-label={label ? `${label}: ${text}` : undefined} className={className} {...instant.trigger}>
          <SelectPrimitive.Value>{text}</SelectPrimitive.Value>
        </SelectTrigger>
      ) : (
        <SelectPrimitive.Trigger
          id={id}
          aria-label={`${label ?? 'Thinking'}: ${text}`}
          title={`Thinking: ${text}`}
          className={cn(
            'pressable flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-sm px-2 text-body transition-colors duration-120 ease-out enabled:hover:bg-bg-muted disabled:text-fg-disabled data-[state=open]:bg-bg-emphasis',
            className,
          )}
          {...instant.trigger}
        >
          <span className="shrink-0 text-fg-tertiary">Thinking</span>
          <span className={cn('truncate', stale ? 'text-fg-secondary' : 'text-fg')}>
            <SelectPrimitive.Value>{text}</SelectPrimitive.Value>
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        </SelectPrimitive.Trigger>
      )}
      <SelectContent instant={instant.instant} className="min-w-44" {...instant.content}>
        <SelectItem value={AUTO} description="Set by the work it does">
          Automatic
        </SelectItem>
        <SelectSeparator />
        {efforts.map((effort) => (
          <SelectItem key={effort} value={effort} description={effort === model.defaultEffort ? `${model.label}’s default` : undefined}>
            {effortName(effort)}
          </SelectItem>
        ))}
        {stale && (
          <SelectItem value={current} description={`${model.label} doesn’t offer it now`}>
            {effortName(current)}
          </SelectItem>
        )}
      </SelectContent>
    </Select>
  );
}
