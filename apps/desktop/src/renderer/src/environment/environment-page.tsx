import { Building2, KeyRound, Server, Wrench } from 'lucide-react';
import { useState } from 'react';
import { ServiceDown } from '@/components/ui/service-down';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useServiceRunning } from '@/lib/data';
import { DataScope } from '@/lib/data-scope';
import { CompanySection } from './company-section';
import { KeysSection } from './keys-section';
import { McpSection } from './mcp-section';
import { ToolsSection } from './tools-section';

type Section = 'keys' | 'company' | 'mcp' | 'tools';

// Kept for the session, so coming back to Environment opens the section the user left.
let lastSection: Section = 'keys';

/** The Environment page (M2 task 13): what every pipeline shares. Keys, company basics, MCP servers and tools. */
export function EnvironmentPage() {
  return (
    <DataScope>
      <Environment />
    </DataScope>
  );
}

function Environment() {
  const service = useServiceRunning();
  const [section, setSection] = useState<Section>(lastSection);
  // A key name another section asked to add (an MCP test that named a missing key).
  const [keyDraft, setKeyDraft] = useState<string | null>(null);

  const open = (next: Section) => {
    lastSection = next;
    setSection(next);
  };

  if (!service.running) {
    return (
      <ServiceDown service={service}>
        Keys, company basics, MCP servers and tools are kept by it. Restart it to see them again.
      </ServiceDown>
    );
  }

  return (
    <Tabs value={section} onValueChange={(value) => open(value as Section)} className="px-6 pt-5 pb-16">
      <TabsList aria-label="Environment">
        <TabsTrigger value="keys">
          <KeyRound strokeWidth={1.75} aria-hidden />
          Keys
        </TabsTrigger>
        <TabsTrigger value="company">
          <Building2 strokeWidth={1.75} aria-hidden />
          Company
        </TabsTrigger>
        <TabsTrigger value="mcp">
          <Server strokeWidth={1.75} aria-hidden />
          MCP servers
        </TabsTrigger>
        <TabsTrigger value="tools">
          <Wrench strokeWidth={1.75} aria-hidden />
          Tools
        </TabsTrigger>
      </TabsList>

      <TabsContent value="keys" className="mt-6 outline-none">
        <KeysSection draft={keyDraft} onDraftUsed={() => setKeyDraft(null)} />
      </TabsContent>
      <TabsContent value="company" className="mt-6 outline-none">
        <CompanySection />
      </TabsContent>
      <TabsContent value="mcp" className="mt-6 outline-none">
        <McpSection
          onAddKey={(name) => {
            setKeyDraft(name);
            open('keys');
          }}
        />
      </TabsContent>
      <TabsContent value="tools" className="mt-6 outline-none">
        <ToolsSection />
      </TabsContent>
    </Tabs>
  );
}
