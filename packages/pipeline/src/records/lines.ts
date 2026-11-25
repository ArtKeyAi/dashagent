import type { ZodError } from 'zod';

/** A file's non-blank lines with their 1-based numbers, without a BOM or a trailing `\r`. */
export function textLines(text: string): Array<{ line: number; text: string }> {
  return text
    .replace(/^﻿/, '')
    .split('\n')
    .map((raw, index) => ({ line: index + 1, text: raw.endsWith('\r') ? raw.slice(0, -1) : raw }))
    .filter((entry) => entry.text.trim() !== '');
}

/** The first problem zod found, with where it is. */
export function issueText(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid.';
  return issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message;
}
