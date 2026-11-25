import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Teach tailwind-merge our custom classes: the DESIGN.md type scale, so `text-caption` and `text-fg` don't cancel
// each other out, and the window drag utilities, so a later `drag` replaces a button's `no-drag`.
const twMerge = extendTailwindMerge<'app-region'>({
  extend: {
    classGroups: {
      'font-size': [{ text: ['display', 'title', 'title-sm', 'body', 'label', 'caption', 'mono'] }],
      'app-region': ['drag', 'no-drag'],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
