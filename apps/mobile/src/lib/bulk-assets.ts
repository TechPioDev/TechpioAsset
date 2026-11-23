import {
  manualStatusOptions,
  PERMISSIONS,
  type AssetStatus,
  type BulkActionResult,
} from '@techpioasset/domain';

/**
 * Acting on several assets at once from the phone's list (v3.27) - the web
 * list's selection bar: Record return, Set status, Delete. Each one calls the
 * same bulk endpoint the web does, and the server runs every asset through
 * the single-asset rules, so anything that cannot change is reported, not forced.
 */

/** Statuses that take an asset out of service; changing to one asks first. */
export const DESTRUCTIVE_STATUSES: ReadonlySet<string> = new Set([
  'RETIRED',
  'DISPOSED',
  'DONATED',
  'LOST',
  'STOLEN',
]);

export interface BulkGates {
  /** Any bulk action at all - only then does selecting make sense. */
  any: boolean;
  status: boolean;
  returns: boolean;
  remove: boolean;
}

/** The web's doors: assets:update, assets:return, assets:delete. */
export function bulkGates(permissions: readonly string[]): BulkGates {
  const status = permissions.includes(PERMISSIONS.ASSETS_UPDATE);
  const returns = permissions.includes(PERMISSIONS.ASSETS_RETURN);
  const remove = permissions.includes(PERMISSIONS.ASSETS_DELETE);
  return { any: status || returns || remove, status, returns, remove };
}

export const toggleId = (ids: readonly string[], id: string): string[] =>
  ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];

/**
 * Statuses worth offering: any that at least one selected asset can move to
 * by hand. Offering the rest is how "I changed it and nothing happened" happens.
 */
export function bulkStatusOptions(
  rows: readonly { id: string; status: AssetStatus }[],
  selected: readonly string[],
): AssetStatus[] {
  const out = new Set<AssetStatus>();
  for (const r of rows) {
    if (!selected.includes(r.id)) continue;
    for (const s of manualStatusOptions(r.status).slice(1)) out.add(s);
  }
  return [...out];
}

/** The toast after Set status or Delete - the same three registers as Return. */
export function bulkOutcome(
  result: BulkActionResult,
  done: (n: number) => string,
  nothing: string,
): { tone: 'success' | 'error' | 'info'; message: string } {
  const ok = result.succeeded.length;
  const skipped = result.failed.length;
  const why = result.failed[0]?.reason;
  if (skipped === 0) return { tone: 'success', message: done(ok) };
  if (ok === 0) {
    return {
      tone: 'error',
      message: `${nothing}${why ? ` ${why}` : ''}${skipped > 1 ? ` (${skipped} assets)` : ''}`,
    };
  }
  return { tone: 'info', message: `${done(ok)}; ${skipped} skipped.${why ? ` ${why}` : ''}` };
}
