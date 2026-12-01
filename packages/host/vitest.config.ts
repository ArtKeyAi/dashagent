import { defineConfig } from 'vitest/config';

// The script and build tests spawn real processes, which take seconds on a busy Windows machine; 5 s timed out under load.
export default defineConfig({ test: { testTimeout: 30_000 } });
