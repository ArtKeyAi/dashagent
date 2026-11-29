#!/usr/bin/env node
// Stands in for the Chrome render: writes a tiny JPEG at the target path. Usage: html-render.mjs <in.html> <out.jpg>
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const [input, out] = process.argv.slice(2);
if (!input || !existsSync(input) || !out) { console.log('RESULT: failed - usage: html-render.mjs <in.html> <out.jpg>, and the HTML must exist'); process.exit(2); }
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]));
console.log('RESULT: ok - rendered ' + out);
