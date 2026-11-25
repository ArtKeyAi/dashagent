import { ChangeHistory, Page, Parameters, Section } from '@dashagent/dashboard';

export function ParametersPage() {
  return (
    <Page
      title="Parameters"
      description="Settings that shape how this pipeline works. Saving updates its instructions to match, as one change you can undo."
    >
      <Parameters />
      <Section title="Changes to this pipeline" className="max-w-[640px]">
        <ChangeHistory />
      </Section>
    </Page>
  );
}
