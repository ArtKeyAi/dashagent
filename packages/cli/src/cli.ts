import { main } from './main';

// The bin's entry (bundled to dist/cli.mjs). A long-running command (dev) keeps the process alive itself.
process.exitCode = await main(process.argv.slice(2));
