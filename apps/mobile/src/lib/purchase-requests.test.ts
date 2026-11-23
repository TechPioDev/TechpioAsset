import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@techpioasset/domain';
import {
  buildPrPayload,
  emptyPrDraft,
  prActions,
  prEstimate,
  prPersonName,
  validatePrDraft,
  type PrDraft,
} from './purchase-requests';

const P = PERMISSIONS;
const pr = (status: string, requesterId = 'req', convertedPoId: string | null = null) => ({
  status,
  convertedPoId,
  requester: { id: requesterId },
});
const me = (id: string, ...permissions: string[]) => ({ id, permissions });

describe('prActions', () => {
  it('lets the requester submit a draft, and send a rejected one again', () => {
    expect(prActions(pr('DRAFT'), me('req')).submit).toBe('Submit for approval');
    expect(prActions(pr('REJECTED'), me('req')).submit).toBe('Revise and send again');
    expect(prActions(pr('DRAFT'), me('other')).submit).toBeNull();
    expect(prActions(pr('DRAFT'), me('other')).note).toBe('Waiting for the requester to submit.');
  });

  it('lets an approver decide, but never on their own request', () => {
    const approver = me('boss', P.PROCUREMENT_PR_APPROVE);
    expect(prActions(pr('SUBMITTED'), approver).decide).toBe(true);
    const own = prActions(pr('SUBMITTED', 'boss'), approver);
    expect(own.decide).toBe(false);
    expect(own.ownRequest).toBe(true);
    expect(prActions(pr('SUBMITTED'), me('x')).decide).toBe(false);
    expect(prActions(pr('SUBMITTED'), me('x')).note).toBe('Waiting for an approver.');
    expect(prActions(pr('APPROVED'), approver).decide).toBe(false);
  });

  it('offers convert only on an approved request, to someone allowed to', () => {
    expect(prActions(pr('APPROVED'), me('x', P.PROCUREMENT_PR_CONVERT)).convert).toBe(true);
    expect(prActions(pr('APPROVED'), me('x')).convert).toBe(false);
    expect(prActions(pr('SUBMITTED'), me('x', P.PROCUREMENT_PR_CONVERT)).convert).toBe(false);
  });

  it('links to the order once converted', () => {
    expect(prActions(pr('CONVERTED', 'req', 'po1'), me('x')).viewOrderId).toBe('po1');
    expect(prActions(pr('APPROVED', 'req', 'po1'), me('x')).viewOrderId).toBeNull();
  });

  it('shows nothing to someone signed out', () => {
    const a = prActions(pr('SUBMITTED'), null);
    expect(a.decide || a.convert || a.submit !== null).toBe(false);
  });
});

describe('the New purchase request form', () => {
  const draft = (over: Partial<PrDraft> = {}): PrDraft => ({
    justification: 'Two docking stations for the new desks',
    costCentreId: '',
    lines: [{ description: 'Docking station', quantity: '2', estimatedUnitPrice: '8999.50' }],
    ...over,
  });

  it('accepts a complete request and builds the web form body', () => {
    expect(validatePrDraft(draft())).toBeNull();
    expect(buildPrPayload(draft({ costCentreId: 'cc1' }))).toEqual({
      justification: 'Two docking stations for the new desks',
      costCentreId: 'cc1',
      lines: [{ description: 'Docking station', quantity: 2, estimatedUnitPrice: '8999.50' }],
    });
  });

  it('needs a real reason and at least one line', () => {
    expect(validatePrDraft(draft({ justification: 'short' }))).toMatch(/at least 10/);
    expect(validatePrDraft({ ...emptyPrDraft(), justification: 'A proper reason here' })).toMatch(
      /at least one line/,
    );
  });

  it('checks quantity and price per line, naming the line', () => {
    const bad = (line: Partial<PrDraft['lines'][number]>) =>
      validatePrDraft(
        draft({
          lines: [{ description: 'Mouse', quantity: '1', estimatedUnitPrice: '', ...line }],
        }),
      );
    expect(bad({ quantity: '0' })).toMatch(/^Line 1: quantity/);
    expect(bad({ quantity: '1.5' })).toMatch(/^Line 1: quantity/);
    expect(bad({ estimatedUnitPrice: '12,99' })).toMatch(/^Line 1: unit price/);
    expect(bad({})).toBeNull();
  });

  it('asks for a price on every line when a cost centre is charged', () => {
    expect(
      validatePrDraft(
        draft({
          costCentreId: 'cc1',
          lines: [{ description: 'Mouse', quantity: '1', estimatedUnitPrice: '' }],
        }),
      ),
    ).toMatch(/cost centre needs a unit price/);
  });

  it('ignores empty rows instead of sending them', () => {
    const d = draft({
      lines: [
        { description: 'Mouse', quantity: '3', estimatedUnitPrice: '499' },
        { description: '   ', quantity: '1', estimatedUnitPrice: '' },
      ],
    });
    expect(validatePrDraft(d)).toBeNull();
    expect(buildPrPayload(d).lines).toHaveLength(1);
    expect(prEstimate(d)).toBe(1497);
  });

  it('has no estimate until a line carries a price', () => {
    expect(
      prEstimate(
        draft({ lines: [{ description: 'Mouse', quantity: '1', estimatedUnitPrice: '' }] }),
      ),
    ).toBeNull();
    expect(prEstimate(draft())).toBe(17999);
  });

  it('names a person, or falls back to the address', () => {
    expect(prPersonName({ email: 'a@b.c', profile: { firstName: 'Asha', lastName: 'Rao' } })).toBe(
      'Asha Rao',
    );
    expect(prPersonName({ email: 'a@b.c', profile: null })).toBe('a@b.c');
    expect(prPersonName(null)).toBe('—');
  });
});
