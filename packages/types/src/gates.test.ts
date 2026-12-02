import { describe, expect, it } from 'vitest';
import { gatePayload } from './gates';
import { isDeclined, type RunInfo } from './suites';

const run = (over: Partial<RunInfo> = {}) => ({ kind: 'suite', action: null, inputs: {}, record: null, ...over }) as Pick<RunInfo, 'kind' | 'action' | 'inputs' | 'record'>;

describe('gate payload', () => {
  it("lists an action run's inputs: recipient, subject and a body snippet first, then the rest and the row", () => {
    const body = `Hi Dana,\n\n${'Thanks for the call. '.repeat(20)}`;
    const rows = gatePayload(
      { stepId: 'action:send-invoice#1' },
      run({ kind: 'action', action: { name: 'send-invoice' }, inputs: { invoice_id: 'INV-1001', body, subject: 'Invoice INV-1001', to: 'dana@northport.example', copy: false }, record: { collection: 'invoices', id: 'INV-1001' } }),
      [{ id: 'invoice_id', title: 'Invoice' }],
    );
    expect(rows.map((row) => row.label)).toEqual(['To', 'Subject', 'Body', 'Invoice', 'Copy', 'Record']);
    expect(rows[2]!.value).toMatch(/^Hi Dana, Thanks for the call\./);
    expect(rows[2]!.value.length).toBeLessThanOrEqual(160);
    expect(rows[2]!.value.endsWith('…')).toBe(true);
    expect(rows.at(-1)).toEqual({ label: 'Record', value: 'Invoices · INV-1001' });
  });

  it("uses the call's own inputs on an agent's action gate, and shows nothing for a tool gate", () => {
    const workflowRun = run({ inputs: { month: '2026-11' } });
    expect(gatePayload({ stepId: 'action:delete-contract#2', inputs: { contract: 'Apex Cloud MSA', note: '' } }, workflowRun)).toEqual([{ label: 'Contract', value: 'Apex Cloud MSA' }]);
    // An older record's agent call kept no inputs: the workflow's aren't the call's, so nothing is shown.
    expect(gatePayload({ stepId: 'action:delete-contract#2' }, workflowRun)).toEqual([]);
    expect(gatePayload({ stepId: 'agent:closer' }, workflowRun)).toEqual([{ label: 'Month', value: '2026-11' }]);
    expect(gatePayload({ stepId: 'mcp:gmail/send#1', inputs: { to: 'a@b.example' } }, workflowRun)).toEqual([]);
  });
});

describe('declined runs', () => {
  const gate = (state: 'approved' | 'rejected', decidedAt: number) => ({ state, decidedAt }) as RunInfo['gates'][number];
  const step = (startedAt: number) => ({ startedAt }) as RunInfo['steps'][number];
  it('reads a run you declined at a gate as declined, unless a later step failed on its own', () => {
    expect(isDeclined({ status: 'stopped', gates: [gate('rejected', 20)], steps: [step(10)] })).toBe(true);
    expect(isDeclined({ status: 'failed', gates: [gate('rejected', 20)], steps: [step(10)] })).toBe(true);
    expect(isDeclined({ status: 'failed', gates: [gate('rejected', 20)], steps: [step(10), step(30)] })).toBe(false);
    expect(isDeclined({ status: 'failed', gates: [gate('approved', 20)], steps: [] })).toBe(false);
    expect(isDeclined({ status: 'completed', gates: [gate('rejected', 20)], steps: [] })).toBe(false);
  });
});
