// The CLI's version, set by scripts/build.mjs; in the repo's tests, a dev version. Its own module, so commands can read
// it without importing main.ts (which imports every command).
declare const __CLI_VERSION__: string;
export const VERSION = typeof __CLI_VERSION__ === 'string' ? __CLI_VERSION__ : '0.0.0-dev';
