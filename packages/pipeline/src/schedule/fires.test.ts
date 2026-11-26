import { describe, expect, it } from 'vitest';
import { dueFires, fireAction, skipReason, usageHold, type NextFire } from './fires';

const MINUTE = 60_000;
/** Every 15 minutes from 0 (croner's `nextRun` is exclusive, like this). */
const every15: NextFire = (from) => (Math.floor(from / (15 * MINUTE)) + 1) * 15 * MINUTE;
const never: NextFire = () => null;
const at = (minutes: number) => minutes * MINUTE;

describe('schedule fires', () => {
  it('finds the next fire, and none for a cron that never fires', () => {
    expect(dueFires(every15, at(0), at(14))).toEqual({ count: 0, first: null, latest: null });
    expect(every15(at(15))).toBe(at(30));
    expect(dueFires(never, at(0), at(1_000))).toEqual({ count: 0, first: null, latest: null });
  });

  it('fires on time once a fire is due', () => {
    const due = dueFires(every15, at(0), at(15) + 5_000);
    expect(due).toEqual({ count: 1, first: at(15), latest: at(15) });
    expect(fireAction(due, at(15) + 5_000)).toBe('fire');
  });

  it('runs the latest missed fire once and counts the rest', () => {
    // Asleep from 06:00 to 07:01: 06:15, 06:30, 06:45 and 07:00 passed.
    const now = at(61);
    const due = dueFires(every15, at(0), now);
    expect(due).toEqual({ count: 4, first: at(15), latest: at(60) });
    expect(fireAction(due, now)).toBe('late');
    // Only a fire over two minutes late is missed.
    expect(fireAction(dueFires(every15, at(0), at(17)), at(17))).toBe('fire');
    expect(fireAction(dueFires(every15, at(0), at(17) + 1), at(17) + 1)).toBe('late');
  });

  it('caps the count of missed fires and still finds the latest', () => {
    const everyMinute: NextFire = (from) => (Math.floor(from / MINUTE) + 1) * MINUTE;
    const week = at(7 * 24 * 60);
    const due = dueFires(everyMinute, 0, week, 100, (now) => Math.floor(now / MINUTE) * MINUTE);
    expect(due).toEqual({ count: 100, first: at(1), latest: week });
  });

  it('skips a fire while the previous run is going, waiting or held', () => {
    const time = () => '14:05';
    expect(skipReason(null, time)).toBeNull();
    expect(skipReason({ number: 12, status: 'waiting', held: null }, time)).toBe('Run 12 is still waiting for you.');
    expect(skipReason({ number: 12, status: 'running', held: null }, time)).toBe('Run 12 is still going.');
    expect(skipReason({ number: 12, status: 'running', held: { until: 1 } }, time)).toBe('Run 12 is held until 14:05.');
    expect(skipReason({ number: 12, status: 'completed', held: null }, time)).toBeNull();
  });
});

describe('usageHold', () => {
  const window = (id: string, usedPercent: number, resetsAt: number | null) => ({ id, label: id, usedPercent, resetsAt });
  const now = at(100);

  it('holds while a window is used up and its reset is ahead, until the latest such reset', () => {
    expect(usageHold({ windows: [window('five_hour', 100, at(130)), window('seven_day', 100, at(500)), window('x', 40, at(900))], checkedAt: now }, now)).toEqual({
      until: at(500),
      windows: [window('five_hour', 100, at(130)), window('seven_day', 100, at(500))],
    });
  });

  it('holds nothing below 100 %, after the reset, or with no reading', () => {
    expect(usageHold({ windows: [window('five_hour', 99.9, at(130))], checkedAt: now }, now)).toBeNull();
    expect(usageHold({ windows: [window('five_hour', 100, at(90))], checkedAt: now }, now)).toBeNull();
    expect(usageHold(null, now)).toBeNull();
  });

  it('holds with no end when a used-up window gives no reset', () => {
    expect(usageHold({ windows: [window('five_hour', 100, at(130)), window('weekly', 100, null)], checkedAt: now }, now)?.until).toBeNull();
  });
});
