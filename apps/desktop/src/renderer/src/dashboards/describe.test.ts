import { describe, expect, it } from 'vitest';
import { runtimeFixRequest } from './describe';

describe('runtimeFixRequest', () => {
  it('keeps the message and the dashboard’s own frames, without the runtime’s or the token', () => {
    const app = 'dashboard://a5bf29/_app/app.js?b=1519';
    const runtime = 'dashboard://a5bf29/_app/runtime.js';
    const request = runtimeFixRequest({
      message: 'Render test: the Boom component threw',
      stack: `Error: Render test\n    at Boom (${app}:61:11)\n    at ts (${runtime}:103:49244)`,
      componentStack: `at Boom (${app}:61:11)\n    at section (<anonymous>)\n    at pO (${runtime}:104:75465)\n    at ErrorsPage (${app}:64:59)`,
    });
    expect(request).toBe(
      [
        'The dashboard hit an error while it ran. Find the cause in dashboard/ and fix it:\nRender test: the Boom component threw',
        'In these components, innermost first:\nat Boom (app.js:61:11)\nat ErrorsPage (app.js:64:59)',
        "Called from (the compiled bundle, so line numbers don't match the source):\nat Boom (app.js:61:11)",
      ].join('\n\n'),
    );
  });
});
