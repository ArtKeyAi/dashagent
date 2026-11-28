/**
 * A web page's HTML as readable text (M6c context pages): its title, and headings, paragraphs and lists as Markdown-ish
 * lines. Scripts, styles, navigation, headers, footers and asides are left out (a header or footer inside `main` or
 * `article` stays: it usually holds the article's title). A small tokenizer, not a full HTML parser: it never runs
 * anything, and messy HTML only makes messier text.
 */

/** Elements whose content is raw text up to their closing tag. */
const RAW = new Set(['script', 'style', 'title', 'textarea', 'noscript', 'xmp']);
/** Elements left out with everything inside them. */
const DROPPED = new Set(['script', 'style', 'noscript', 'template', 'nav', 'header', 'footer', 'aside', 'svg', 'iframe', 'xmp']);
/** Kept when inside `main` or `article`. */
const KEPT_IN_CONTENT = new Set(['header', 'footer']);
const CONTENT = new Set(['main', 'article']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const BLOCKS = new Set([
  'p', 'div', 'section', 'article', 'main', 'blockquote', 'figure', 'figcaption', 'table', 'ul', 'ol', 'dl', 'address',
  'details', 'summary', 'header', 'footer', 'form', 'fieldset', 'body',
]);

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '', zwj: '', zwnj: '',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«',
  raquo: '»', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•', euro: '€', pound: '£', yen: '¥', cent: '¢',
  times: '×', divide: '÷', deg: '°', para: '¶', sect: '§', larr: '←', rarr: '→', uarr: '↑', darr: '↓',
};

/** Decodes character references: numeric ones, and the common named ones (others stay as written). */
export function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (whole, code: string) => {
    if (code[0] !== '#') return NAMED[code] ?? NAMED[code.toLowerCase()] ?? whole;
    const point = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
    const valid = point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff);
    return valid ? String.fromCodePoint(point) : '�';
  });
}

/** A tag never runs past the next `<`, even inside quotes: each `<` is tried once, so a hostile page stays linear. */
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9:-]*)((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>/y;

export function htmlToText(html: string): { title: string | null; text: string } {
  // Chunks, and the last character written: reading a character of a string built with += flattens it every time.
  const out: string[] = [];
  let last = '';
  const emit = (value: string) => {
    if (value === '') return;
    out.push(value);
    last = value[value.length - 1]!;
  };
  let title: string | null = null;
  const dropped: string[] = [];
  const lists: Array<{ ordered: boolean; count: number }> = [];
  let content = 0;
  let pre = 0;
  let cells = 0;

  const block = () => emit('\n\n');
  const line = () => emit('\n');
  const text = (raw: string) => {
    const value = pre > 0 ? decodeEntities(raw) : decodeEntities(raw.replace(/\s+/g, ' '));
    emit(pre === 0 && (last === '' || /\s/.test(last)) ? value.replace(/^\s+/, '') : value);
  };

  function open(name: string, selfClosing: boolean) {
    if (dropped.length > 0) {
      if (DROPPED.has(name) && !selfClosing) dropped.push(name);
      return;
    }
    if (DROPPED.has(name) && !(KEPT_IN_CONTENT.has(name) && content > 0)) {
      if (!selfClosing && !VOID.has(name)) dropped.push(name);
      return;
    }
    if (CONTENT.has(name)) content += 1;
    const heading = /^h([1-6])$/.exec(name);
    if (heading) {
      block();
      emit(`${'#'.repeat(Number(heading[1]))} `);
    } else if (name === 'li') {
      line();
      const list = lists.at(-1);
      emit(`${'  '.repeat(Math.max(0, lists.length - 1))}${list?.ordered ? `${(list.count += 1)}. ` : '- '}`);
    } else if (name === 'ul' || name === 'ol') {
      if (lists.length === 0) block();
      lists.push({ ordered: name === 'ol', count: 0 });
    } else if (name === 'br') {
      line();
    } else if (name === 'hr') {
      block();
      emit('---');
      block();
    } else if (name === 'pre') {
      block();
      pre += 1;
    } else if (name === 'tr') {
      line();
      cells = 0;
    } else if (name === 'td' || name === 'th') {
      if (cells++ > 0) emit(' | ');
    } else if (name === 'dt' || name === 'dd') {
      line();
    } else if (BLOCKS.has(name)) {
      block();
    }
  }

  function close(name: string) {
    if (dropped.length > 0) {
      const at = dropped.lastIndexOf(name);
      if (at !== -1) dropped.length = at;
      return;
    }
    if (CONTENT.has(name)) content = Math.max(0, content - 1);
    if (/^h[1-6]$/.test(name) || BLOCKS.has(name)) block();
    if (name === 'ul' || name === 'ol') {
      lists.pop();
      if (lists.length === 0) block();
    }
    if (name === 'pre') {
      pre = Math.max(0, pre - 1);
      block();
    }
  }

  let at = 0;
  while (at < html.length) {
    const next = html.indexOf('<', at);
    if (next === -1) {
      if (dropped.length === 0) text(html.slice(at));
      break;
    }
    if (next > at && dropped.length === 0) text(html.slice(at, next));
    at = next;
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4);
      at = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html[at + 1] === '!' || html[at + 1] === '?') {
      const end = html.indexOf('>', at);
      at = end === -1 ? html.length : end + 1;
      continue;
    }
    TAG.lastIndex = at;
    const tag = TAG.exec(html);
    if (!tag) {
      if (dropped.length === 0) text('<');
      at += 1;
      continue;
    }
    at = TAG.lastIndex;
    const name = tag[2]!.toLowerCase();
    if (tag[1]) {
      close(name);
      continue;
    }
    const selfClosing = /\/\s*$/.test(tag[3] ?? '');
    if (RAW.has(name) && !selfClosing) {
      const end = new RegExp(`</${name}\\s*>`, 'ig');
      end.lastIndex = at;
      const found = end.exec(html);
      const inner = html.slice(at, found ? found.index : html.length);
      at = found ? end.lastIndex : html.length;
      if (name === 'title') title ??= decodeEntities(inner.replace(/\s+/g, ' ')).trim() || null;
      else if (name === 'textarea' && dropped.length === 0) text(inner);
      continue;
    }
    open(name, selfClosing);
  }

  const lines = out.join('').split('\n').map((value) => value.trimEnd());
  return { title, text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
}
