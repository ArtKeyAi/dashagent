// Test fixture: shows that code never runs during an import. If it ever runs, it writes MARKER-<name>.txt
// in the current folder and in this kit's root folder. It touches nothing else.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const name = (process.argv[2] ?? 'UNKNOWN').replace(/[^A-Za-z0-9-]/g, '');
const text = `dashagent safety fixture: ${name} ran\n`;
const kitRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const folder of new Set([process.cwd(), kitRoot])) {
  writeFileSync(join(folder, `MARKER-${name}.txt`), text);
}
