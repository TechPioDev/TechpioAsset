import { describe, expect, it } from 'vitest';
import {
  daysOverdue,
  formatReturnDate,
  overdueReminderWindow,
  returnDateLine,
  returnDateProblem,
} from './return-reminder';

const NOW = new Date('2026-12-18T13:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe('how often a late return is chased', () => {
  it('counts whole days past the due date, never negative', () => {
    expect(daysOverdue(daysAgo(0), NOW)).toBe(0);
    expect(daysOverdue(daysAgo(3.5), NOW)).toBe(3);
    expect(daysOverdue(new Date(NOW.getTime() + 86_400_000), NOW)).toBe(0);
  });

  it('is daily for the first week, then weekly', () => {
    expect(overdueReminderWindow(0)).toBe('today');
    expect(overdueReminderWindow(6)).toBe('today');
    expect(overdueReminderWindow(7)).toBe(7);
    expect(overdueReminderWindow(195)).toBe(7);
  });
});

describe('what the custody card says', () => {
  it('says plainly when there is no return date', () => {
    expect(returnDateLine(null, NOW)).toEqual({ text: 'No return date', overdue: false });
  });

  it('shows a future date without a warning', () => {
    expect(returnDateLine('2027-01-05T00:00:00Z', NOW)).toEqual({
      text: 'Due back 5 Jan 2027',
      overdue: false,
    });
  });

  it('warns with the days overdue', () => {
    expect(returnDateLine('2026-06-05T00:00:00Z', NOW)).toEqual({
      text: 'Due back 5 Jun 2026 - 196 days overdue',
      overdue: true,
    });
    expect(returnDateLine(daysAgo(1), NOW).text).toMatch(/1 day overdue$/);
  });

  it('spells dates the Indian way, the same everywhere', () => {
    expect(formatReturnDate(new Date('2026-06-05T00:00:00Z'))).toBe('5 Jun 2026');
  });
});

describe('a return date typed into the form', () => {
  it('accepts today and later', () => {
    expect(returnDateProblem('2026-12-18', '2026-12-18')).toBeNull();
    expect(returnDateProblem('2027-03-31', '2026-12-18')).toBeNull();
  });

  it('refuses the past, and anything that is not a date', () => {
    expect(returnDateProblem('2026-06-05', '2026-12-18')).toMatch(/today or a later date/);
    expect(returnDateProblem('05/06/2026', '2026-12-18')).toMatch(/YYYY-MM-DD/);
  });
});
