import { GripVertical } from 'lucide-react';
import { Reorder, useAnimate, useDragControls, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { moved } from './ops';

/**
 * Drop and drag release settle on a spring (DESIGN.md: springs for drag). Motion's default layout transition is a
 * 0.45s tween, so it's set here: short and barely bouncy, because the row is small and the list is a tool. A spring
 * keeps its velocity when retargeted, so a row caught mid-flight carries on smoothly.
 */
const spring = { type: 'spring', duration: 0.35, bounce: 0.15 } as const;
/** Keyboard moves don't animate (DESIGN.md). */
const instant = { duration: 0 } as const;
/**
 * The dropped row's own way home. Motion's default here is a soft inertia bounce (stiffness 200, damping 40) that
 * takes most of a second; this one carries the release velocity and lands in about 300ms. Under reduced motion it
 * lands at once.
 */
const release = { bounceStiffness: 600, bounceDamping: 45 } as const;
const releaseReduced = { bounceStiffness: 1_000_000, bounceDamping: 10_000_000 } as const;

/**
 * A list you reorder by dragging a row's handle (its switch and buttons stay clickable), or with Alt+↑/↓ on any of its
 * controls. A screen reader hears where the row went. Under reduced motion the rows jump, and the moved one fades up
 * over 120ms instead.
 */
export function Sortable<T>({
  items,
  keyOf,
  nameOf,
  onChange,
  label,
  numberClass = 'pt-1.5',
  children,
}: {
  items: T[];
  keyOf: (item: T) => string;
  nameOf: (item: T) => string;
  onChange: (items: T[]) => void;
  label: string;
  /** Lines the row's number up with its first line of text. */
  numberClass?: string;
  children: (item: T, index: number) => ReactNode;
}) {
  const [keyboard, setKeyboard] = useState(false);
  const [said, setSaid] = useState('');

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length) return;
    setKeyboard(true);
    onChange(moved(items, from, to));
    setSaid(`Moved ${nameOf(items[from]!)} to position ${to + 1} of ${items.length}.`);
  };

  return (
    <>
      <Reorder.Group
        as="ol"
        axis="y"
        values={items}
        onReorder={(next) => {
          setKeyboard(false);
          onChange(next);
        }}
        aria-label={label}
        className="@container flex flex-col rounded-md border border-border"
      >
        {items.map((item, index) => (
          <SortableRow key={keyOf(item)} value={item} index={index} name={nameOf(item)} keyboard={keyboard} numberClass={numberClass} onPointer={() => setKeyboard(false)} onMove={move}>
            {children(item, index)}
          </SortableRow>
        ))}
      </Reorder.Group>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </>
  );
}

function SortableRow<T>({
  value,
  index,
  name,
  keyboard,
  onPointer,
  onMove,
  numberClass,
  children,
}: {
  value: T;
  index: number;
  name: string;
  keyboard: boolean;
  onPointer: () => void;
  onMove: (from: number, to: number) => void;
  numberClass: string;
  children: ReactNode;
}) {
  const controls = useDragControls();
  const reduce = useReducedMotion();
  const [scope, animate] = useAnimate<HTMLLIElement>();
  const [dragging, setDragging] = useState(false);
  const last = useRef(index);

  useEffect(() => {
    if (last.current !== index && reduce && !keyboard && !dragging && scope.current) {
      void animate(scope.current, { opacity: [0.4, 1] }, { duration: 0.12, ease: [0.23, 1, 0.32, 1] });
    }
    last.current = index;
  }, [index, reduce, keyboard, dragging, animate, scope]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    onMove(index, index + (event.key === 'ArrowUp' ? -1 : 1));
  };

  return (
    <Reorder.Item
      ref={scope}
      as="li"
      value={value}
      dragListener={false}
      dragControls={controls}
      transition={{ layout: keyboard ? instant : spring }}
      dragTransition={reduce ? releaseReduced : release}
      onDragStart={() => setDragging(true)}
      onDragEnd={() => setDragging(false)}
      onKeyDown={onKeyDown}
      className={cn(
        'relative flex min-h-12 items-center gap-2 border-b border-border bg-bg py-1.5 pr-2 pl-1 first:rounded-t-md last:rounded-b-md last:border-b-0',
        dragging && 'z-10 rounded-md border border-border-strong shadow-layer select-none',
      )}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`Move ${name}: drag, or Alt+Up and Alt+Down`}
            onPointerDown={(event) => {
              onPointer();
              controls.start(event);
            }}
            className="flex h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center self-start rounded-xs text-fg-tertiary hover:text-fg active:cursor-grabbing"
          >
            <GripVertical className="size-4" strokeWidth={1.75} aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent side="left">Drag, or Alt+↑ / Alt+↓</TooltipContent>
      </Tooltip>
      <span className={cn('w-5 shrink-0 self-start text-right text-caption text-fg-tertiary tabular-nums', numberClass)}>{index + 1}</span>
      {children}
    </Reorder.Item>
  );
}
