import { config } from 'zod';

// The frame's CSP has no 'unsafe-eval'. zod probes `new Function` when its first object schema is built (at import of
// `@dashagent/types`), and the CSP reports that probe as a violation even though zod catches it. This must run before
// any schema exists, so the runtime imports this module first.
config({ jitless: true });
