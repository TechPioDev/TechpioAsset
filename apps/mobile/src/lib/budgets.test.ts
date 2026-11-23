import { describe, expect, it } from 'vitest';
import { barShare, sortBudgets, utilisationTone, type BudgetRow } from './budgets';

const row = (name: string, utilisationPercent: number): BudgetRow => ({
  id: name,
  name,
  periodStart: '2026-04-01',
  periodEnd: '2027-03-31',
  currency: 'INR',
  amount: '100000',
  committed: String(utilisationPercent * 1000),
  remaining: String(100000 - utilisationPercent * 1000),
  utilisationPercent,
  costCentre: { id: 'cc', code: 'IT', name: 'IT' },
});

describe('the budget report', () => {
  it('colours by how much is used, at the web thresholds', () => {
    expect(utilisationTone(0)).toBe('success');
    expect(utilisationTone(74)).toBe('success');
    expect(utilisationTone(75)).toBe('warning');
    expect(utilisationTone(89)).toBe('warning');
    expect(utilisationTone(90)).toBe('critical');
    expect(utilisationTone(140)).toBe('critical');
  });

  it('puts the fullest budget first, then by name', () => {
    expect(sortBudgets([row('B', 10), row('A', 95), row('C', 10)]).map((r) => r.name)).toEqual([
      'A',
      'B',
      'C',
    ]);
  });

  it('never draws a bar past full, or below empty', () => {
    expect(barShare(40)).toBe(0.4);
    expect(barShare(130)).toBe(1);
    expect(barShare(-5)).toBe(0);
  });
});
