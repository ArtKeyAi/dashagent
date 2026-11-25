// Lists changelog headings that don't match "## <version> - <date>". Reads the file it is given; writes nothing.
import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? 'CHANGELOG.md';
const bad = readFileSync(file, 'utf8')
  .split('\n')
  .filter((line) => line.startsWith('## ') && !/^## \d+\.\d+\.\d+ - \d{4}-\d{2}-\d{2}$/.test(line));
console.log(bad.length ? bad.join('\n') : 'All headings match.');
