import { describe, expect, it } from 'vitest';
import { escapeHtml, requestPrintHtml, type PrintableRequest } from './request-print';

const base: PrintableRequest = {
  requestNumber: 'REQ-2026-018619',
  type: 'NEW_ASSET',
  status: 'MANAGER_APPROVAL_PENDING',
  priority: 'NORMAL',
  businessReason: 'Mouse for the new joiner',
  createdAt: '2026-11-10T06:00:00Z',
  requiredBy: null,
  requester: { email: 'admin@x.dev', profile: { firstName: 'Priya', lastName: 'Raman' } },
  currency: 'INR',
  items: [
    { id: 'i1', description: 'Mouse', quantity: 3, estimatedCost: null, fulfilledAsset: null },
  ],
  approvals: [],
};

describe('a request as a printable page', () => {
  it('escapes everything a person typed', () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'y'`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;',
    );
    const html = requestPrintHtml({ ...base, businessReason: '<img src=x onerror=alert(1)>' });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('carries the number, status, people and items', () => {
    const html = requestPrintHtml(base, new Date('2026-11-23T00:00:00Z'));
    expect(html).toContain('REQ-2026-018619');
    expect(html).toContain('Manager approval pending');
    expect(html).toContain('Priya Raman');
    expect(html).toContain('<td>Mouse</td>');
  });

  it('shows the cost column only when some item has a figure', () => {
    expect(requestPrintHtml(base)).not.toContain('Est. cost');
    const priced = requestPrintHtml({
      ...base,
      items: [{ ...base.items[0]!, estimatedCost: '499.00' }],
    });
    expect(priced).toContain('Est. cost');
    expect(priced).toContain('INR 499.00');
  });

  it('prints the approval trail with the reviewer note', () => {
    const html = requestPrintHtml({
      ...base,
      approvals: [
        {
          id: 'a1',
          stepName: 'Manager',
          decision: 'APPROVED',
          decidedAt: '2026-11-11T00:00:00Z',
          comment: 'Fine',
          approver: { profile: { firstName: 'Marcus', lastName: 'Bell' } },
        },
      ],
    });
    expect(html).toContain('Approvals');
    expect(html).toContain('Marcus Bell');
    expect(html).toContain('<td>Fine</td>');
  });
});
