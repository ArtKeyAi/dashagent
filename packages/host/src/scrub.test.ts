import { expect, it } from 'vitest';
import { scrub } from './scrub';

it('scrubs every string in a value, longest secret first, and leaves values alone without secrets', () => {
  const secrets = [
    { value: 'abcdefgh-long-value', label: '[LONG]' },
    { value: 'abcdefgh', label: '[SHORT]' },
  ];
  expect(scrub({ a: ['x abcdefgh-long-value y', 3], 'abcdefgh': { b: 'abcdefgh!' }, c: null }, secrets)).toEqual({
    a: ['x [LONG] y', 3],
    '[SHORT]': { b: '[SHORT]!' },
    c: null,
  });
  const value = { a: 'abcdefgh' };
  expect(scrub(value, [])).toBe(value);
});
