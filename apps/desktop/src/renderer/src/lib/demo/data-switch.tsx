import { dataModes, setDataMode, useDataMode } from '../data';

/**
 * Development only: picks the data the Agents and Environment pages show. Plain chrome at the bottom centre,
 * outside the design under test. Switching is instant.
 */
export default function DataSwitch() {
  const mode = useDataMode();
  return (
    <div
      role="radiogroup"
      aria-label="Development data"
      className="no-drag fixed bottom-3 left-[calc(50%+120px)] z-40 flex -translate-x-1/2 items-center gap-0.5 rounded-sm border border-border bg-bg-muted p-0.5 font-sans text-caption shadow-layer"
    >
      <span className="px-2 text-fg-tertiary">Dev data</span>
      {dataModes.map((item) => (
        <button
          key={item.value}
          type="button"
          role="radio"
          aria-checked={mode === item.value}
          onClick={() => setDataMode(item.value)}
          className={
            mode === item.value
              ? 'h-6 rounded-xs bg-bg px-2 text-fg shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
              : 'h-6 rounded-xs px-2 text-fg-secondary hover:text-fg'
          }
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
