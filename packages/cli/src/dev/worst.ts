import type { CollectionSpec } from '@dashagent/suite';
import type { InputField, RecordFields } from '@dashagent/types';

/**
 * The `worst` data choice: rows generated from each collection's field types, to break a layout before a person does.
 * Long and unbreakable text, right-to-left, emoji, one letter, huge, negative and zero numbers, missing optional
 * fields, and many rows. Every row passes the collection's own field check.
 */

export const WORST_ROWS = 200;

const LONG =
  'A very long value that keeps going well past where a column, a card title or a badge expects it to stop, so it has to wrap or truncate somewhere sensible instead of pushing everything else off the page';
const UNBREAKABLE = 'Supercalifragilisticexpialidocious-with-no-spaces-at-all_https://example.com/a/really/long/path/that/never/breaks/0123456789abcdef';
const TEXTS = [
  LONG,
  UNBREAKABLE,
  'مرحبا بالعالم: نص من اليمين إلى اليسار مع رقم 42',
  'שלום עולם, טקסט מימין לשמאל',
  'Emoji everywhere 🚀🔥✅🧪 👩🏽‍💻👨‍👩‍👧‍👦 🇯🇵',
  'A',
  'Ünïcödé façade — naïve “quotes” and ‘apostrophes’ … 日本語のテキスト 中文 한국어',
  '   leading and trailing spaces   ',
  '<b>not html</b> & "quotes" \\ back\\slash',
  'x'.repeat(1000),
];
const NUMBERS = [0, -1, 1_000_000_000_000, -987_654_321.123, 0.000001, Number.MAX_SAFE_INTEGER, 42, -0.5, 99_999.99, 1];

const longText = (index: number) =>
  `${TEXTS[index % TEXTS.length]}\n\n${`${LONG}. `.repeat(12)}\n\n- a list item\n- ${UNBREAKABLE}\n\n# A heading inside the text\n${'Line '.repeat(200)}`;

function valueOf(field: InputField, index: number, key: boolean): string | number | boolean {
  switch (field.type) {
    case 'text':
      // A key's value names the row, so it stays unique (and under the 500-character id limit).
      return key ? `${index}-${TEXTS[index % TEXTS.length]!}`.slice(0, 300) : TEXTS[index % TEXTS.length]!;
    case 'longText':
      return longText(index);
    case 'number':
      return key ? (index % 2 === 0 ? index * 1_000_003 : -index) : NUMBERS[index % NUMBERS.length]!;
    case 'toggle':
      return index % 2 === 0;
    case 'choice':
      return field.options[index % Math.max(1, field.options.length)] ?? '';
  }
}

/** `count` rows for the collection. Optional fields are left out of every third row. */
export function worstRows(spec: CollectionSpec, count = WORST_ROWS): RecordFields[] {
  const rows: RecordFields[] = [];
  for (let index = 0; index < count; index++) {
    const fields: RecordFields = {};
    for (const field of spec.fields) {
      const key = field.id === spec.key;
      if (!key && !field.required && index % 3 === 2) continue;
      if (field.type === 'choice' && field.options.length === 0) continue;
      fields[field.id] = valueOf(field, index, key);
    }
    rows.push(fields);
  }
  return rows;
}
