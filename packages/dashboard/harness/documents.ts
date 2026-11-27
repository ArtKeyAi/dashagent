/**
 * The harness's documents (M6b): synthetic contracts for `Documents` and `TextDiff`, as a contract-review pipeline would
 * keep them. Demo data, and the worst case for break-ui (a thousand files, long names, deep folders).
 */

const msa = `# Master services agreement

Between **Acme Coffee Roasters Ltd** ("the Customer") and **Northwind Logistics plc** ("the Supplier").

## 1. Services

The Supplier shall provide the warehousing and delivery services described in Schedule 1, with reasonable skill and care.

## 2. Term and termination

This agreement starts on 1 January 2027 and continues for 24 months. Either party may terminate it on 90 days' written notice.

## 3. Limitation of liability

| Head of loss | Cap |
|---|---|
| Direct loss | 150% of the fees paid in the previous 12 months |
| Data loss | £250,000 |
| Indirect loss | Excluded |

## 4. Governing law

This agreement is governed by the law of England and Wales.
`;

const nda = `MUTUAL NON-DISCLOSURE AGREEMENT

1. Each party may disclose Confidential Information to the other for the purpose of evaluating a possible supply agreement.
2. The receiving party shall keep it confidential for 3 years from the date of disclosure.
3. This agreement does not oblige either party to enter into any further agreement.
`;

const playbook = `# Playbook: limitation of liability

- **Preferred:** cap at 100% of the annual fees.
- **Acceptable:** up to 150%, with data loss capped separately.
- **Escalate:** any uncapped indemnity.
`;

/** A clause before and after the agent's redline. */
export const clauseBefore =
  'The Supplier shall deliver the goods within 30 days of the order. Late delivery entitles the Customer to a credit of 5% of the order value per week, up to a maximum of 20%. The Customer may terminate on 90 days notice.';
export const clauseAfter =
  'The Supplier shall deliver the goods within 14 days of the order. Late delivery entitles the Customer to a credit of 5% of the order value per week, up to a maximum of 50%. Either party may terminate on 60 days written notice.';

/** A long contract (about `clauses` × 28 words), and the same with a few edits, for the 5,000-word TextDiff. */
export function longContract(clauses: number): { before: string; after: string } {
  const clause = (n: number) =>
    `${n}. The Supplier shall perform obligation ${n} in accordance with good industry practice and the service levels in Schedule ${(n % 7) + 1}, and shall notify the Customer within ${n + 2} business days of any failure.`;
  // Six clauses to a paragraph.
  const before = Array.from({ length: clauses }, (_, i) => clause(i + 1))
    .map((text, i) => (i % 6 === 5 ? `${text}\n\n` : `${text} `))
    .join('')
    .trimEnd();
  const after = before
    .replace('obligation 12 in accordance with good industry practice', 'obligation 12 with the skill and care of a leading provider')
    .replace('within 89 business days', 'within 5 business days')
    .replace('Schedule 3, and shall notify the Customer within 100 business days of any failure.', 'Schedule 3.')
    .concat('\n\n999. This clause was added in the redline: the Customer may audit the Supplier once a year on 30 days notice.');
  return { before, after };
}

export function demoDocuments(): Array<[string, string]> {
  return [
    ['contracts/acme-master-services-agreement.md', msa],
    ['contracts/globex-mutual-nda.txt', nda],
    ['contracts/initech-order-form-signed.pdf', '%PDF-1.7 (stand-in)'],
    ['contracts/playbook/limitation-of-liability.md', playbook],
    ['contracts/empty-draft.md', ''],
  ];
}

export function worstDocuments(): Array<[string, string]> {
  const files: Array<[string, string]> = [
    [`contracts/${'very-long-folder-name-for-a-client-matter/'.repeat(4)}${'a-contract-file-name-that-never-seems-to-end-'.repeat(4)}v12-final.md`, msa],
    ['contracts/日本/秘密保持契約書.md', '# 秘密保持契約書\n\n本契約は、甲と乙の間で締結される。'],
    ['contracts/عقد-التوريد.md', '# عقد التوريد\n\nيلتزم المورد بتسليم البضائع خلال ثلاثين يوما.'],
    ['contracts/huge-appendix.txt', `${'Appendix line with numbers 0123456789 and no breaks '.repeat(4000)}\n`],
  ];
  for (let i = 0; i < 1000; i++) files.push([`contracts/archive/${2020 + (i % 7)}/contract-${String(i).padStart(4, '0')}.md`, `# Contract ${i}\n\nArchived.\n`]);
  return files;
}
