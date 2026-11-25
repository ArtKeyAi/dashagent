import { useState, type KeyboardEvent } from 'react';

const openKeys = new Set(['Enter', ' ', 'ArrowDown', 'ArrowUp']);

/**
 * Layers opened or closed from the keyboard appear and leave at once (DESIGN.md: keyboard actions don't animate).
 * Spread `trigger` on the trigger and `content` on the layer, and pass `instant` to the layer.
 */
export function useInstant() {
  const [instant, setInstant] = useState(false);
  return {
    instant,
    setInstant,
    trigger: {
      onPointerDown: () => setInstant(false),
      onKeyDown: (event: KeyboardEvent) => {
        if (openKeys.has(event.key)) setInstant(true);
      },
    },
    content: {
      onEscapeKeyDown: () => setInstant(true),
      onPointerDownOutside: () => setInstant(false),
    },
  };
}
