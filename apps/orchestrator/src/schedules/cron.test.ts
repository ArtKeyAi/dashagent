import { describe, expect, it } from 'vitest';
import { cronOf, cronProblem, previewFires } from './cron';

describe('next fires with croner', () => {
  const berlin = (iso: string) => Date.parse(iso);

  it('gives the next fire after a time, exclusive, in the schedule’s own zone', () => {
    const daily = cronOf('0 9 * * *', 'Europe/Berlin');
    expect(daily.next(berlin('2027-01-04T07:59:59Z'))).toBe(berlin('2027-01-04T08:00:00Z'));
    // Exactly on a fire: the next day's (so after firing at T, next(T) is the following one).
    expect(daily.next(berlin('2027-01-04T08:00:00Z'))).toBe(berlin('2027-01-05T08:00:00Z'));
    expect(daily.last(berlin('2027-01-05T07:00:00Z'))).toBe(berlin('2027-01-04T08:00:00Z'));
  });

  it('lists the next fires for the form, and says why a cron or zone is wrong', () => {
    expect(previewFires('*/15 * * * *', 'UTC', 3, berlin('2027-01-04T08:01:00Z'))).toEqual([
      berlin('2027-01-04T08:15:00Z'),
      berlin('2027-01-04T08:30:00Z'),
      berlin('2027-01-04T08:45:00Z'),
    ]);
    expect(previewFires('0 0 30 2 *', 'UTC', 3)).toEqual([]);
    expect(cronProblem('60 * * * *', 'UTC')).toMatch(/minute/);
    expect(cronProblem('0 30 2 * * *', 'UTC')).toMatch(/5-part/);
    expect(cronProblem('0 9 * * *', 'Mars/Phobos')).toMatch(/Mars\/Phobos/);
    expect(cronProblem('0 9 * * 1-5', 'Europe/Berlin')).toBeNull();
  });
});
