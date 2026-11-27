import { Page, Parameters, Schedules, Section, usePipeline } from '@dashagent/dashboard';

/** How the pipeline works and when it runs: its parameters (saved as one change you can undo) and its schedules. */
export function SettingsPage() {
  const hasParameters = (usePipeline().data?.parameters.length ?? 0) > 0;
  return (
    <Page title="Settings" description="How the work is done, and when it runs on its own.">
      {hasParameters && (
        <Section title="Preferences" description="Saving updates the instructions to match, as one change you can undo.">
          <Parameters />
        </Section>
      )}
      <Section title="Schedules" description="The app runs these on its own, once you turn them on there.">
        <Schedules />
      </Section>
    </Page>
  );
}
