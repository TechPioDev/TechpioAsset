/**
 * A request as a printable page (v3.27) - the phone's version of the web's
 * /requests/:id/print. The system print dialog then prints it or saves it as
 * a PDF to share. Every value from the server is escaped: a business reason is
 * free text typed by a person, and this string becomes HTML.
 */

interface Named {
  email: string;
  profile: { firstName: string; lastName: string } | null;
}

export interface PrintableRequest {
  requestNumber: string;
  type: string;
  status: string;
  priority: string;
  businessReason: string;
  createdAt: string;
  requiredBy: string | null;
  requester: Named | null;
  beneficiary?: Named | null;
  office?: { name: string } | null;
  department?: { name: string } | null;
  currency?: string | null;
  items: {
    id: string;
    description: string;
    quantity: number;
    preferredSpec?: string | null;
    estimatedCost?: string | null;
    fulfilledAsset?: { assetTag: string; name: string } | null;
  }[];
  approvals: {
    id: string;
    stepName: string;
    decision: string;
    decidedAt: string | null;
    comment: string | null;
    approver: { profile: { firstName: string; lastName: string } | null } | null;
  }[];
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const label = (v: string) => v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');
const name = (p: Named | null | undefined) =>
  p ? (p.profile ? `${p.profile.firstName} ${p.profile.lastName}` : p.email) : '—';
const date = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString('en-IN') : '—');

export function requestPrintHtml(r: PrintableRequest, generatedOn: Date = new Date()): string {
  const e = escapeHtml;
  // The API leaves cost out for callers without cost access; a column of blanks
  // would read as redaction, so it appears only when some item carries a figure.
  const showCost = r.items.some((i) => Number(i.estimatedCost) > 0);
  const facts: [string, string][] = [
    ['Type', label(r.type)],
    ['Priority', label(r.priority)],
    ['Raised by', name(r.requester)],
    ['For', name(r.beneficiary ?? r.requester)],
    ['Office', r.office?.name ?? '—'],
    ['Department', r.department?.name ?? '—'],
    ['Raised on', date(r.createdAt)],
    ['Needed by', date(r.requiredBy)],
  ];
  const items = r.items
    .map(
      (i) =>
        `<tr><td>${e(i.description)}${i.preferredSpec ? `<div class="sub">${e(i.preferredSpec)}</div>` : ''}</td>` +
        `<td class="n">${e(i.quantity)}</td>` +
        (showCost
          ? `<td class="n">${Number(i.estimatedCost) > 0 ? `${e(r.currency ?? '')} ${e(i.estimatedCost)}` : '—'}</td>`
          : '') +
        `<td>${i.fulfilledAsset ? `${e(i.fulfilledAsset.assetTag)} — ${e(i.fulfilledAsset.name)}` : '—'}</td></tr>`,
    )
    .join('');
  const approvals = r.approvals
    .map(
      (a) =>
        `<tr><td>${e(a.stepName)}</td><td>${e(label(a.decision))}</td>` +
        `<td>${e(a.approver?.profile ? `${a.approver.profile.firstName} ${a.approver.profile.lastName}` : '—')}</td>` +
        `<td>${e(date(a.decidedAt))}</td><td>${e(a.comment ?? '')}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${e(r.requestNumber)}</title><style>
body{font-family:-apple-system,Roboto,Arial,sans-serif;color:#0f172a;margin:32px;font-size:12px}
h1{font-size:22px;margin:0}.muted{color:#64748b}.pill{display:inline-block;border:1px solid #cbd5e1;border-radius:999px;padding:2px 10px;font-weight:600}
dl{display:grid;grid-template-columns:repeat(4,1fr);gap:10px 16px;margin:18px 0}dt{color:#64748b;font-size:10px;text-transform:uppercase;letter-spacing:.05em}dd{margin:2px 0 0;font-weight:600}
h2{font-size:13px;margin:22px 0 6px}p{white-space:pre-wrap;margin:0}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #e2e8f0;padding:6px 4px;text-align:left;vertical-align:top}
th{font-size:10px;text-transform:uppercase;color:#64748b}.n{text-align:right}.sub{color:#64748b;font-size:11px}
</style></head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-start"><div><h1>${e(r.requestNumber)}</h1><div class="muted">PioAssets · generated ${e(generatedOn.toLocaleDateString('en-IN'))}</div></div><span class="pill">${e(label(r.status))}</span></div>
<dl>${facts.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl>
<h2>Business reason</h2><p>${e(r.businessReason)}</p>
${r.items.length ? `<h2>Items</h2><table><thead><tr><th>Item</th><th class="n">Qty</th>${showCost ? '<th class="n">Est. cost</th>' : ''}<th>Fulfilled with</th></tr></thead><tbody>${items}</tbody></table>` : ''}
${r.approvals.length ? `<h2>Approvals</h2><table><thead><tr><th>Step</th><th>Decision</th><th>By</th><th>On</th><th>Note</th></tr></thead><tbody>${approvals}</tbody></table>` : ''}
</body></html>`;
}
