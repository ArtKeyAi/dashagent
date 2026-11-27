import { describe, expect, it } from 'vitest';
import { testUsage } from './test-usage';

describe('injected usage readings (DASHAGENT_TEST_USAGE)', () => {
  const reading = JSON.stringify({ claude: [{ id: 'seven_day', label: 'Weekly limit', usedPercent: 100, resetsAt: null, kind: 'weekly' }] });

  it('are read only in a test instance', () => {
    expect(testUsage({ DASHAGENT_TEST_USAGE: reading })).toEqual({});
    expect(testUsage({ DASHAGENT_TEST_USAGE: reading, DASHAGENT_TEST_INSTANCE: 'true' })).toEqual({});
    expect(testUsage({ DASHAGENT_TEST_USAGE: reading, DASHAGENT_TEST_INSTANCE: '1' })).toEqual({
      claude: [{ id: 'seven_day', label: 'Weekly limit', usedPercent: 100, resetsAt: null, kind: 'weekly' }],
    });
    expect(testUsage({ DASHAGENT_TEST_USAGE: '{"claude": 5}', DASHAGENT_TEST_INSTANCE: '1' })).toEqual({});
  });
});
