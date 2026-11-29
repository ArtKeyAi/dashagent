#!/usr/bin/env node
// The blog's sanity check (AGENTS.md, "Sanity check"). Usage: node helpers/blog-check.mjs <post-folder>. Prints JSON
// to DASHAGENT_OUTPUT when set, one line per check, and a RESULT: line. Exit 0 when everything passes.
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const dir = resolve(process.argv[2] ?? '');
const read = (f) => readFileSync(join(dir, f), 'utf8').replace(/^\uFEFF/, '');
if (!existsSync(join(dir, 'post.md'))) { console.log('RESULT: failed - no post.md in ' + (process.argv[2] ?? '?')); process.exit(1); }
const post = read('post.md');
const meta = existsSync(join(dir, 'meta.json')) ? JSON.parse(read('meta.json')) : {};
const checks = [];
const check = (name, ok, detail = '') => checks.push({ name, ok, detail });
check('No em or en dashes', !/[\u2013\u2014]/.test(post));
check('No H1 in the body', !post.split('\n').some((l) => /^# /.test(l)));
const mt = (meta.meta_title || '').length, md = (meta.meta_description || '').length;
check('Meta title up to 60', mt > 0 && mt <= 60, mt + ' characters');
check('Meta description 120 to 160', md >= 120 && md <= 160, md + ' characters');
if (existsSync(join(dir, 'visuals', 'post-before-visuals.md'))) {
  const refs = [...post.matchAll(/!\[[^\]]*\]\((images\/[^)\s]+)\)/g)].map((m) => m[1]);
  if (meta.cover_image) refs.push(meta.cover_image);
  const missing = refs.filter((r) => !existsSync(join(dir, r)));
  check('Images exist', !missing.length, missing.join(', '));
  const stripped = post.replace(/^[ \t]*!\[[^\]]*\]\(images\/[^)\s]+\)[ \t]*\r?\n(?:[ \t]*\r?\n)?/gm, '');
  check('Prose kept by visuals', stripped === read('visuals/post-before-visuals.md'));
}
const failed = checks.filter((c) => !c.ok);
if (process.env.DASHAGENT_OUTPUT) writeFileSync(process.env.DASHAGENT_OUTPUT, JSON.stringify({ ok: failed.length === 0, checks }));
for (const c of checks) console.log((c.ok ? 'PASS  ' : 'FAIL  ') + c.name + (c.detail ? '  (' + c.detail + ')' : ''));
console.log(failed.length ? 'RESULT: failed - ' + failed.map((c) => c.name).join(', ') : 'RESULT: ok - all ' + checks.length + ' checks pass');
process.exit(failed.length ? 1 : 0);
