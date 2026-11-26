import { describe, expect, it } from 'vitest';
import { cronOf, describeCron, whenError, whenOf, type When } from './schedule';

const when = (change: Partial<When>): When => ({ preset: 'daily', time: '09:00', day: 1, minute: '0', cron: '', ...change });

describe('the Propose form presets', () => {
  it('make a cron each, and read it back as the same preset', () => {
    const made = [
      [when({ preset: 'daily', time: '9:05' }), '5 9 * * *'],
      [when({ preset: 'weekdays', time: '18:30' }), '30 18 * * 1-5'],
      [when({ preset: 'weekly', time: '07:00', day: 0 }), '0 7 * * 0'],
      [when({ preset: 'hourly', minute: '15' }), '15 * * * *'],
      [when({ preset: 'cron', cron: ' 0  9 1 * * ' }), '0 9 1 * *'],
    ] as const;
    for (const [input, cron] of made) {
      expect(cronOf(input)).toBe(cron);
      expect(whenOf(cron).preset).toBe(input.preset);
    }
    expect(whenOf('0 9 * * 7')).toMatchObject({ preset: 'weekly', day: 0 });
  });

  it('refuse what makes no cron, and leave other crons as they are', () => {
    expect(whenError(when({ time: '25:00' }))).toBe('Enter a time, such as 09:00.');
    expect(whenError(when({ preset: 'hourly', minute: '60' }))).not.toBeNull();
    expect(whenError(when({ preset: 'cron', cron: '0 9 * *' }))).not.toBeNull();
    expect(cronOf(when({ time: 'soon' }))).toBe('');
    expect(describeCron('*/5 * * * *')).toBeNull();
    expect(describeCron('0 * * * *')).toBe('every hour, on the hour');
  });
});
