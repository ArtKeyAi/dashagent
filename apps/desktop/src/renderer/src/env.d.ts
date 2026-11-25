import type { DashagentBridge } from '@dashagent/types';

declare global {
  interface Window {
    dashagent: DashagentBridge;
  }
}
