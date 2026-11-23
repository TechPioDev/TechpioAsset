import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@techpioasset/domain';
import {
  bulkGates,
  bulkOutcome,
  bulkStatusOptions,
  DESTRUCTIVE_STATUSES,
  toggleId,
} from './bulk-assets';

describe('acting on several assets', () => {
  it('opens each action only to its permission', () => {
    expect(bulkGates([])).toEqual({ any: false, status: false, returns: false, remove: false });
    expect(bulkGates([PERMISSIONS.ASSETS_RETURN])).toMatchObject({
      any: true,
      returns: true,
      status: false,
      remove: false,
    });
    expect(bulkGates([PERMISSIONS.ASSETS_UPDATE, PERMISSIONS.ASSETS_DELETE])).toMatchObject({
      status: true,
      remove: true,
      returns: false,
    });
  });

  it('adds and removes from the selection', () => {
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('offers only statuses a selected asset can move to by hand', () => {
    const rows = [
      { id: 'a', status: 'AVAILABLE' as const },
      { id: 'b', status: 'IN_USE' as const },
      { id: 'c', status: 'DISPOSED' as const },
    ];
    const fromAvailable = bulkStatusOptions(rows, ['a']);
    expect(fromAvailable).toContain('RETIRED');
    expect(fromAvailable).not.toContain('AVAILABLE');
    // Custody statuses are earned through Assign and Return, never declared.
    expect(fromAvailable).not.toContain('ASSIGNED');
    expect(fromAvailable).not.toContain('RETURNED');
    expect(bulkStatusOptions(rows, ['c'])).toEqual([]);
    expect(bulkStatusOptions(rows, [])).toEqual([]);
  });

  it('asks before taking assets out of service', () => {
    expect(DESTRUCTIVE_STATUSES.has('DISPOSED')).toBe(true);
    expect(DESTRUCTIVE_STATUSES.has('UNDER_REPAIR')).toBe(false);
  });

  it('says what happened, and why something was skipped', () => {
    const done = (n: number) => `${n} set to Retired`;
    expect(bulkOutcome({ succeeded: ['a', 'b'], failed: [] }, done, 'None changed.')).toEqual({
      tone: 'success',
      message: '2 set to Retired',
    });
    expect(
      bulkOutcome(
        { succeeded: [], failed: [{ id: 'a', reason: 'With a person.' }] },
        done,
        'None changed.',
      ),
    ).toEqual({
      tone: 'error',
      message: 'None changed. With a person.',
    });
    expect(
      bulkOutcome(
        { succeeded: ['a'], failed: [{ id: 'b', reason: 'With a person.' }] },
        done,
        'None changed.',
      ).message,
    ).toBe('1 set to Retired; 1 skipped. With a person.');
  });
});
