import { TooltipProvider } from '@dashagent/ui';
import { useEffect, useState, type ReactNode } from 'react';
import type { Connection } from '../client';
import { activate, createDashboard } from './dashboard';
import { DashboardContext } from './hooks';

/** Connects hooks and actions to the host. The runtime puts it around a dashboard's `App`; dashboards don't add it. */
export function DashboardProvider({ connection, children }: { connection: Connection; children: ReactNode }) {
  const [dashboard] = useState(() => {
    const created = createDashboard(connection);
    activate(created);
    return created;
  });

  useEffect(() => {
    activate(dashboard);
    return () => activate(null);
  }, [dashboard]);

  return (
    <DashboardContext.Provider value={dashboard}>
      <TooltipProvider delayDuration={400}>{children}</TooltipProvider>
    </DashboardContext.Provider>
  );
}
