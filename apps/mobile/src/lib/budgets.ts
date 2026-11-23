import type { Tone } from '@techpioasset/ui-tokens';

/**
 * The budget report on the phone (v3.27) - GET /budgets/report, as the web's
 * Budgets page shows it. Read only: setting up cost centres and budgets is a
 * Finance desk job and stays on the web.
 */
export interface BudgetRow {
  id: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  amount: string;
  committed: string;
  remaining: string;
  utilisationPercent: number;
  costCentre: { id: string; code: string; name: string };
}

export interface BudgetReport {
  on: string;
  rows: BudgetRow[];
  totals: { amount: string; committed: string; remaining: string };
}

/** Green under 75%, amber to 90%, red past it - the web's thresholds. */
export function utilisationTone(percent: number): Tone {
  if (percent >= 90) return 'critical';
  if (percent >= 75) return 'warning';
  return 'success';
}

/** Fullest first, so the budget about to run out is the one at the top. */
export function sortBudgets(rows: readonly BudgetRow[]): BudgetRow[] {
  return [...rows].sort(
    (a, b) => b.utilisationPercent - a.utilisationPercent || a.name.localeCompare(b.name),
  );
}

/** Bar width as a share, clamped: an overspent budget fills the bar, no more. */
export const barShare = (percent: number) => Math.max(0, Math.min(100, percent)) / 100;
