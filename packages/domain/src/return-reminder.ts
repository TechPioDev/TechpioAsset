/**
 * When a loan runs late, and what the custody card says about it (v3.28).
 *
 * The overdue reminder used to go out every day for as long as a loan was
 * late. A phone assigned with a return date nobody meant (5 June, a year after
 * purchase) produced 195 identical reminders to the same person. The first
 * week of a late return is worth a daily nudge; after that it is a known
 * situation, and a weekly one is enough.
 */

/** Days of daily reminders before they drop to weekly. */
export const OVERDUE_DAILY_FOR_DAYS = 7;
/** The gap between reminders once a loan is a week or more late. */
export const OVERDUE_WEEKLY_EVERY_DAYS = 7;

const DAY = 86_400_000;

/** Whole days past the due date; 0 on the day it falls due or before. */
export function daysOverdue(expectedReturnAt: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - expectedReturnAt.getTime()) / DAY));
}

/**
 * How far back to look for an earlier reminder before sending another:
 * 'today' in the first week (one a calendar day), then a rolling week.
 */
export function overdueReminderWindow(days: number): 'today' | number {
  return days < OVERDUE_DAILY_FOR_DAYS ? 'today' : OVERDUE_WEEKLY_EVERY_DAYS;
}

/** "5 Jun 2026" - the custody card and the date form use one spelling. */
export function formatReturnDate(d: Date): string {
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * The one line the custody card shows about the return date, and whether it
 * should read as a warning.
 */
export function returnDateLine(
  expectedReturnAt: string | Date | null | undefined,
  now: Date = new Date(),
): { text: string; overdue: boolean } {
  if (!expectedReturnAt) return { text: 'No return date', overdue: false };
  const due = new Date(expectedReturnAt);
  const late = daysOverdue(due, now);
  if (due.getTime() < now.getTime() && late > 0) {
    return {
      text: `Due back ${formatReturnDate(due)} - ${late} day${late === 1 ? '' : 's'} overdue`,
      overdue: true,
    };
  }
  return { text: `Due back ${formatReturnDate(due)}`, overdue: false };
}

/**
 * Checks a return date typed into the form (YYYY-MM-DD); null when it is fine.
 * A date in the past is refused: it would only start the overdue reminders.
 */
export function returnDateProblem(value: string, today: string): string | null {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(new Date(`${value}T00:00:00Z`).getTime())
  ) {
    return 'Choose a date, YYYY-MM-DD.';
  }
  if (value < today)
    return 'Choose today or a later date. A date in the past only starts the overdue reminders.';
  return null;
}
