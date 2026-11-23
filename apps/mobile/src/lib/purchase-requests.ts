import { PERMISSIONS } from '@techpioasset/domain';
import type { Tone } from '@techpioasset/ui-tokens';

/**
 * Purchase requests on the phone (v3.27) - the web's /procurement Requests tab,
 * its detail page and its "New purchase request" form, on the same endpoints.
 *
 * Kept free of React so the rules that decide which button a person sees are
 * tested here, not discovered on a device.
 */

export interface PrPerson {
  id?: string;
  email: string;
  profile: { firstName: string; lastName: string } | null;
}

export interface PrRow {
  id: string;
  prNumber: string;
  status: string;
  justification: string;
  estimatedTotal: string | null;
  /** Null when raised without one; the company currency applies (INR here). */
  currency: string | null;
  createdAt: string;
  requester: PrPerson;
}

export interface PrDetail extends PrRow {
  neededBy: string | null;
  rejectedReason: string | null;
  convertedPoId: string | null;
  costCentre: { id: string; code: string; name: string } | null;
  committedAmount: string | null;
  committedAt: string | null;
  requester: PrPerson & { id: string };
  lines: {
    id: string;
    lineNumber: number;
    description: string;
    quantity: string;
    estimatedUnitPrice: string | null;
  }[];
}

/** Same colours as the web's PR_STATUS_TONE. */
export const PR_TONE: Record<string, Tone> = {
  DRAFT: 'neutral',
  SUBMITTED: 'progress',
  APPROVED: 'success',
  REJECTED: 'critical',
  CONVERTED: 'info',
  CANCELLED: 'neutral',
};

export const PR_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Waiting for approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CONVERTED: 'Ordered',
  CANCELLED: 'Cancelled',
};

export const prPersonName = (p: PrPerson | null | undefined): string =>
  p ? (p.profile ? `${p.profile.firstName} ${p.profile.lastName}` : p.email) : '—';

export interface PrActions {
  /** Requester sends a draft, or a rejected request again. */
  submit: 'Submit for approval' | 'Revise and send again' | null;
  /** An approver may decide; never the requester (separation of duties). */
  decide: boolean;
  /** The approver is the requester - shown instead of the buttons. */
  ownRequest: boolean;
  convert: boolean;
  viewOrderId: string | null;
  /** A sentence for whoever cannot act, so an empty card does not look broken. */
  note: string | null;
}

/**
 * Which actions this person gets on this request - the web page's rules.
 * The server enforces every one of them again; this only decides what is shown.
 */
export function prActions(
  pr: Pick<PrDetail, 'status' | 'convertedPoId'> & { requester: { id: string } },
  me: { id: string; permissions: readonly string[] } | null,
): PrActions {
  const has = (p: string) => Boolean(me?.permissions.includes(p));
  const isRequester = Boolean(me) && me!.id === pr.requester.id;
  const reopenable = pr.status === 'DRAFT' || pr.status === 'REJECTED';
  const mayDecide = has(PERMISSIONS.PROCUREMENT_PR_APPROVE) && pr.status === 'SUBMITTED';
  return {
    submit:
      reopenable && isRequester
        ? pr.status === 'REJECTED'
          ? 'Revise and send again'
          : 'Submit for approval'
        : null,
    decide: mayDecide && !isRequester,
    ownRequest: mayDecide && isRequester,
    convert: pr.status === 'APPROVED' && has(PERMISSIONS.PROCUREMENT_PR_CONVERT),
    viewOrderId: pr.status === 'CONVERTED' ? pr.convertedPoId : null,
    note:
      reopenable && !isRequester
        ? pr.status === 'REJECTED'
          ? 'Rejected. The requester can revise it and send it again.'
          : 'Waiting for the requester to submit.'
        : pr.status === 'SUBMITTED' && !mayDecide
          ? 'Waiting for an approver.'
          : null,
  };
}

// ── the New purchase request form ───────────────────────────────────────────

export interface PrLineDraft {
  description: string;
  quantity: string;
  estimatedUnitPrice: string;
}

export interface PrDraft {
  justification: string;
  costCentreId: string;
  lines: PrLineDraft[];
}

export const MAX_PR_LINES = 50;
export const emptyPrLine = (): PrLineDraft => ({
  description: '',
  quantity: '1',
  estimatedUnitPrice: '',
});
export const emptyPrDraft = (): PrDraft => ({
  justification: '',
  costCentreId: '',
  lines: [emptyPrLine()],
});

const MONEY = /^\d{1,12}(\.\d{1,2})?$/;

const usedLines = (draft: PrDraft) => draft.lines.filter((l) => l.description.trim().length > 0);

/** Quantity times unit price over the lines that have both; null when none do. */
export function prEstimate(draft: PrDraft): number | null {
  let total = 0;
  let any = false;
  for (const l of usedLines(draft)) {
    const qty = Number(l.quantity);
    if (!l.estimatedUnitPrice.trim() || !MONEY.test(l.estimatedUnitPrice.trim())) continue;
    if (!Number.isInteger(qty) || qty < 1) continue;
    total += qty * Number(l.estimatedUnitPrice.trim());
    any = true;
  }
  return any ? Math.round(total * 100) / 100 : null;
}

/** The first problem, in words the form can show; null when it can be sent. */
export function validatePrDraft(draft: PrDraft): string | null {
  if (draft.justification.trim().length < 10) {
    return 'Say why this is needed - at least 10 characters. Approvers read this first.';
  }
  const lines = usedLines(draft);
  if (lines.length === 0) return 'Add at least one line saying what to buy.';
  if (lines.length > MAX_PR_LINES) return `At most ${MAX_PR_LINES} lines on one request.`;
  for (const [i, l] of lines.entries()) {
    const n = i + 1;
    if (l.description.trim().length < 2) return `Line ${n}: describe what to buy.`;
    const qty = Number(l.quantity);
    if (!Number.isInteger(qty) || qty < 1)
      return `Line ${n}: quantity must be a whole number, 1 or more.`;
    const price = l.estimatedUnitPrice.trim();
    if (price && !MONEY.test(price)) return `Line ${n}: unit price must be a number, e.g. 1499.50.`;
    // Charging a cost centre holds the estimate against its budget, so the
    // server needs a price on every line; say so here rather than after a 422.
    if (draft.costCentreId && !price) {
      return `Line ${n}: a request charged to a cost centre needs a unit price on every line.`;
    }
  }
  return null;
}

/** POST /procurement/requests body - the same shape the web form sends. */
export function buildPrPayload(draft: PrDraft) {
  return {
    justification: draft.justification.trim(),
    ...(draft.costCentreId ? { costCentreId: draft.costCentreId } : {}),
    lines: usedLines(draft).map((l) => ({
      description: l.description.trim(),
      quantity: Number(l.quantity),
      estimatedUnitPrice: l.estimatedUnitPrice.trim() || null,
    })),
  };
}
