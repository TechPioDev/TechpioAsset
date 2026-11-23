import { describe, expect, it } from 'vitest';
import {
  buildLicensePayload,
  emptyLicenseDraft,
  validateLicenseDraft,
  type LicenseDraft,
} from './license-entry';

const draft = (over: Partial<LicenseDraft> = {}): LicenseDraft => ({
  ...emptyLicenseDraft('2026-11-23'),
  name: 'Microsoft 365 Business',
  expiryDate: '2027-11-22',
  ...over,
});

describe('registering a licence', () => {
  it('defaults to INR, a subscription and ten seats per person', () => {
    const d = emptyLicenseDraft('2026-11-23');
    expect(d.costCurrency).toBe('INR');
    expect(d.subscriptionType).toBe('SUBSCRIPTION');
    expect(d.seatsPurchased).toBe('10');
    expect(d.unitOfAssignment).toBe('USER');
  });

  it('accepts a complete licence', () => {
    expect(validateLicenseDraft(draft())).toBeNull();
  });

  it('needs an expiry date unless the licence is perpetual', () => {
    expect(validateLicenseDraft(draft({ expiryDate: '' }))).toMatch(/expiry date/);
    expect(
      validateLicenseDraft(draft({ expiryDate: '', subscriptionType: 'PERPETUAL' })),
    ).toBeNull();
  });

  it('refuses dates that are not dates, or an expiry before the purchase', () => {
    expect(validateLicenseDraft(draft({ purchaseDate: '23/11/2026' }))).toMatch(/Purchase date/);
    expect(validateLicenseDraft(draft({ expiryDate: '2026-02-30x' }))).toMatch(/Expiry date/);
    expect(validateLicenseDraft(draft({ expiryDate: '2026-01-01' }))).toMatch(
      /before the purchase/,
    );
  });

  it('checks seats and cost', () => {
    expect(validateLicenseDraft(draft({ seatsPurchased: '2.5' }))).toMatch(/whole number/);
    expect(validateLicenseDraft(draft({ costAmount: '45,000' }))).toMatch(/Cost must be/);
    expect(validateLicenseDraft(draft({ costAmount: '45000.50' }))).toBeNull();
  });

  it('sends cost only for someone allowed to see it', () => {
    const d = draft({ costAmount: '45000', vendorId: 'v1', edition: ' E3 ' });
    expect(buildLicensePayload(d, true)).toMatchObject({
      costAmount: '45000',
      costCurrency: 'INR',
      vendorId: 'v1',
      edition: 'E3',
    });
    expect(buildLicensePayload(d, false)).not.toHaveProperty('costAmount');
    expect(buildLicensePayload(draft(), true)).not.toHaveProperty('costAmount');
    expect(buildLicensePayload(draft(), true)).toMatchObject({
      seatsPurchased: 10,
      expiryDate: '2027-11-22',
      notes: null,
    });
  });
});
