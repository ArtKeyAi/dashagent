import { describe, expect, it } from 'vitest';
import { suiteArg, suiteFromArgv } from './suite-launch';

describe('the suite launch argument', () => {
  it('finds the suite anywhere in argv, as a second launch gets it with Chromium switches around it', () => {
    // What `second-instance` gave in the M6e spike.
    const argv = ['C:\\Halfdesk\\Halfdesk.exe', '--suite=abcd1234', '--allow-file-access-from-files', '--source-app-id'];
    expect(suiteFromArgv(argv)).toBe('abcd1234');
    expect(suiteFromArgv(['Halfdesk.exe', '--hidden', suiteArg('z9y8x7w6')])).toBe('z9y8x7w6');
  });

  it('ignores a launch with no suite, or with an id that is not one', () => {
    expect(suiteFromArgv(['Halfdesk.exe', '--hidden'])).toBeNull();
    expect(suiteFromArgv(['Halfdesk.exe', '--suite=../../etc'])).toBeNull();
    expect(suiteFromArgv(['Halfdesk.exe', '--suite=ABCD1234'])).toBeNull();
    expect(suiteFromArgv(['Halfdesk.exe', '--suite'])).toBeNull();
  });
});
