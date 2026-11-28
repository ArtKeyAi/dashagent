import { ServiceDown } from '@/components/ui/service-down';
import { useServiceRunning } from '@/lib/data';
import { DataScope } from '@/lib/data-scope';
import { ContextEditor } from './context-editor';

/**
 * The Context page (M6c): the app-wide context, what every agent should know about you and your work. Every pipeline's
 * steps, tasks and coordinators, both chats and the dashboard builder get it. A pipeline's own context, and each of its
 * steps', live in the pipeline's More → Context.
 */
export function ContextPage() {
  return (
    <DataScope>
      <AppContext />
    </DataScope>
  );
}

function AppContext() {
  const service = useServiceRunning();
  if (!service.running) {
    return <ServiceDown service={service}>Your context is kept by it. Restart it to see and change it again.</ServiceDown>;
  }
  return (
    <div className="px-6 pt-5 pb-16">
      <div className="flex max-w-[640px] flex-col gap-6">
        <header>
          <h2 className="text-title-sm text-fg">App-wide context</h2>
          <p className="mt-0.5 text-body text-fg-secondary">
            What every agent should know about you and your work. Shared by every pipeline, both chats and the dashboard builder. A pipeline’s own
            context is under More → Context on its dashboard.
          </p>
        </header>
        <ContextEditor scope={{ kind: 'app' }} page />
      </div>
    </div>
  );
}
