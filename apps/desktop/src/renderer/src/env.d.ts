import type { HalfdeskBridge } from '@halfdesk/types';

declare global {
  interface Window {
    halfdesk: HalfdeskBridge;
  }
}
