import { describe, expect, it } from 'vitest';
import { APP_ID, appUserModelId, isTestInstance, notificationTitle, TEST_APP_ID } from './identity';

describe('the app id Windows ties toasts to', () => {
  it("is the installed app's when packaged, and none in development or on other systems", () => {
    expect(appUserModelId({ platform: 'win32', packaged: true, test: false })).toBe(APP_ID);
    expect(appUserModelId({ platform: 'win32', packaged: false, test: false })).toBeNull();
    expect(appUserModelId({ platform: 'darwin', packaged: true, test: true })).toBeNull();
  });

  it("is the test id for a test instance, so its toasts can't start the installed app", () => {
    expect(appUserModelId({ platform: 'win32', packaged: true, test: true })).toBe(TEST_APP_ID);
    expect(TEST_APP_ID).not.toBe(APP_ID);
  });

  it('comes from DASHAGENT_TEST_INSTANCE=1 only, and marks the notification titles', () => {
    expect(isTestInstance({ DASHAGENT_TEST_INSTANCE: '1' })).toBe(true);
    expect(isTestInstance({ DASHAGENT_TEST_INSTANCE: 'true' })).toBe(false);
    expect(isTestInstance({})).toBe(false);
    expect(notificationTitle('Waiting for your approval', true)).toBe('Waiting for your approval · Dashagent test');
    expect(notificationTitle('Waiting for your approval', false)).toBe('Waiting for your approval');
  });
});
